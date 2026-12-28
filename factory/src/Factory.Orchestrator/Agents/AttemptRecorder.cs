using System.Globalization;
using System.Text.Json;
using Factory.Model;
using Factory.Security;

namespace Factory.Agents;

/// <summary>What the agent's final <c>result</c> event said.</summary>
public sealed record AgentResultEvent(bool IsError, string? Subtype, string? Text, UsageTotals Usage, int? ApiErrorStatus = null);

/// <summary>Evidence in the stream that the subscription's usage limit refused the agent, and when it resets if known.</summary>
public sealed record UsageLimitSignal(string Evidence, DateTimeOffset? ResetsAt);

/// <summary>
/// Writes one attempt's output into its folder as it arrives: every stream-json line is redacted
/// and appended to events.jsonl; other stdout goes to stdout.log and stderr to stderr.log.
/// It commits the run folder after every agent turn, at most once per <see cref="CommitInterval"/>.
/// Each line is written with its own open-append-close: on Windows, git does not see a file grow
/// while another handle keeps it open, so a held-open log would be left out of the commits.
/// </summary>
public sealed class AttemptRecorder : IAgentEventSink
{
    public static readonly TimeSpan CommitInterval = TimeSpan.FromSeconds(2);

    private readonly string _stdoutPath;
    private readonly string _stderrPath;
    private readonly Redactor _redactor;
    private readonly StepControl _control;
    private readonly long _maxOutputTokens;
    private readonly Func<string, Task> _commit;
    private readonly IProgress<string>? _progress;
    private readonly Lock _writeLock = new();
    private DateTimeOffset _lastCommit = DateTimeOffset.MinValue;

    public AttemptRecorder(
        string attemptDir,
        Redactor redactor,
        StepControl control,
        long maxOutputTokens,
        Func<string, Task> commit,
        IProgress<string>? progress)
    {
        EventsPath = Path.Combine(attemptDir, "events.jsonl");
        _stdoutPath = Path.Combine(attemptDir, "stdout.log");
        _stderrPath = Path.Combine(attemptDir, "stderr.log");
        foreach (var path in new[] { EventsPath, _stdoutPath, _stderrPath })
        {
            File.AppendAllText(path, "", FileUtil.Utf8NoBom);
        }
        _redactor = redactor;
        _control = control;
        _maxOutputTokens = maxOutputTokens;
        _commit = commit;
        _progress = progress;
    }

    public string EventsPath { get; }
    public int EventCount { get; private set; }
    public int AssistantMessages { get; private set; }
    public long StreamedOutputTokens { get; private set; }
    public string? ClaudeCodeVersion { get; private set; }
    public string? SessionModel { get; private set; }
    public AgentResultEvent? Result { get; private set; }

    /// <summary>Set when the stream shows that the usage limit refused a request. See <see cref="OnUsageLimit"/>.</summary>
    public UsageLimitSignal? UsageLimit { get; private set; }

    /// <summary>The first non-empty stderr line, redacted. When Docker cannot start a container, this says why.</summary>
    public string? FirstStderrLine { get; private set; }

    private void AppendLine(string path, string line)
    {
        lock (_writeLock)
        {
            File.AppendAllText(path, line + "\n", FileUtil.Utf8NoBom);
        }
    }

    public async Task OnStdoutLineAsync(string line)
    {
        _control.Touch();
        if (string.IsNullOrWhiteSpace(line))
        {
            return;
        }
        var redacted = _redactor.Redact(line);
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(redacted);
        }
        catch (JsonException)
        {
            AppendLine(_stdoutPath, redacted);
            return;
        }

        using (doc)
        {
            EventCount++;
            var at = DateTimeOffset.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            AppendLine(EventsPath, $"{{\"seq\":{EventCount},\"at\":\"{at}\",\"event\":{redacted}}}");

            var type = Str(doc.RootElement, "type");
            switch (type)
            {
                case "system" when Str(doc.RootElement, "subtype") == "init":
                    ClaudeCodeVersion = Str(doc.RootElement, "claude_code_version") ?? ClaudeCodeVersion;
                    SessionModel = Str(doc.RootElement, "model") ?? SessionModel;
                    _progress?.Report($"agent started ({SessionModel ?? "model unknown"})");
                    break;
                case "rate_limit_event":
                    OnRateLimit(doc.RootElement);
                    break;
                case "system" when Str(doc.RootElement, "subtype") == "api_retry":
                    OnApiRetry(doc.RootElement);
                    break;
                case "assistant":
                    if (Str(doc.RootElement, "error") is "rate_limit" or "billing_error" && UsageLimit is null)
                    {
                        // The turn ended on a refused request; the result follows. A plain rate limit is retried by
                        // Claude Code before this, so what is left is the usage limit.
                        UsageLimit = new UsageLimitSignal($"assistant error {Str(doc.RootElement, "error")}", null);
                    }
                    OnAssistant(doc.RootElement);
                    await CommitIfDueAsync("agent turn").ConfigureAwait(false);
                    break;
                case "result":
                    Result = ParseResult(doc.RootElement);
                    if (Result.ApiErrorStatus == 429 && UsageLimit is null)
                    {
                        UsageLimit = new UsageLimitSignal("result api_error_status 429", null);
                    }
                    _progress?.Report($"agent finished: {Result.Subtype ?? "result"}{(Result.IsError ? " (error)" : "")}");
                    await CommitIfDueAsync("agent result", force: true).ConfigureAwait(false);
                    break;
            }
        }
    }

    public Task OnStderrLineAsync(string line)
    {
        _control.Touch();
        var redacted = _redactor.Redact(line);
        if (FirstStderrLine is null && !string.IsNullOrWhiteSpace(redacted))
        {
            FirstStderrLine = redacted.Trim();
        }
        AppendLine(_stderrPath, redacted);
        return Task.CompletedTask;
    }

    /// <summary>
    /// rate_limit_event: status "rejected" means the limit refuses requests now. Claude Code may then wait hours for
    /// the reset; the factory stops the attempt instead, so the run pauses and frees its lease.
    /// </summary>
    private void OnRateLimit(JsonElement root)
    {
        if (!root.TryGetProperty("rate_limit_info", out var info) || Str(info, "status") != "rejected")
        {
            return;
        }
        var why = Str(info, "errorCode") is { } code ? $"rate_limit_event rejected ({code})" : "rate_limit_event rejected";
        OnUsageLimit(new UsageLimitSignal(why, EpochTime(info, "resetsAt")));
    }

    /// <summary>A retry that waits for the usage limit to reset carries resets_at. Other retries are Claude Code's own business.</summary>
    private void OnApiRetry(JsonElement root)
    {
        if (EpochTime(root, "resets_at") is { } resets)
        {
            OnUsageLimit(new UsageLimitSignal($"api_retry waits for the usage limit ({Str(root, "rate_limit_type") ?? "limit"})", resets));
        }
    }

    private void OnUsageLimit(UsageLimitSignal signal)
    {
        UsageLimit = signal with { ResetsAt = signal.ResetsAt ?? UsageLimit?.ResetsAt };
        _progress?.Report($"usage limit: {signal.Evidence}{(UsageLimit.ResetsAt is { } at ? $", resets at {at.ToLocalTime():yyyy-MM-dd HH:mm}" : "")}");
        _control.Stop(StepControl.UsageLimit);
    }

    /// <summary>A unix time in seconds (or milliseconds, if it is that large).</summary>
    private static DateTimeOffset? EpochTime(JsonElement e, string name)
    {
        if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty(name, out var v) || v.ValueKind != JsonValueKind.Number || !v.TryGetInt64(out var n) || n <= 0)
        {
            return null;
        }
        return n > 100_000_000_000 ? DateTimeOffset.FromUnixTimeMilliseconds(n) : DateTimeOffset.FromUnixTimeSeconds(n);
    }

    private void OnAssistant(JsonElement root)
    {
        AssistantMessages++;
        if (!root.TryGetProperty("message", out var message))
        {
            return;
        }
        if (message.TryGetProperty("usage", out var usage))
        {
            StreamedOutputTokens += Long(usage, "output_tokens");
            if (_maxOutputTokens > 0 && StreamedOutputTokens > _maxOutputTokens)
            {
                _control.Stop(StepControl.OutputTokenLimit);
            }
        }
        if (_progress is not null && message.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array)
        {
            foreach (var block in content.EnumerateArray())
            {
                var kind = Str(block, "type");
                if (kind == "tool_use")
                {
                    _progress.Report($"tool: {Str(block, "name")}");
                }
                else if (kind == "text" && Str(block, "text") is { Length: > 0 } text)
                {
                    var first = text.Split('\n', 2)[0];
                    _progress.Report("says: " + (first.Length > 100 ? first[..100] + "…" : first));
                }
            }
        }
    }

    internal static AgentResultEvent ParseResult(JsonElement root)
    {
        var usage = new UsageTotals
        {
            Turns = (int)Long(root, "num_turns"),
            DurationMs = Long(root, "duration_ms"),
        };
        if (root.TryGetProperty("total_cost_usd", out var cost) && cost.ValueKind == JsonValueKind.Number)
        {
            usage.CostUsd = cost.GetDecimal();
        }
        if (root.TryGetProperty("usage", out var u) && u.ValueKind == JsonValueKind.Object)
        {
            usage.InputTokens = Long(u, "input_tokens");
            usage.OutputTokens = Long(u, "output_tokens");
            usage.CacheReadTokens = Long(u, "cache_read_input_tokens");
            usage.CacheCreationTokens = Long(u, "cache_creation_input_tokens");
        }
        var isError = root.TryGetProperty("is_error", out var e) && e.ValueKind == JsonValueKind.True;
        int? apiStatus = root.TryGetProperty("api_error_status", out var s) && s.ValueKind == JsonValueKind.Number && s.TryGetInt32(out var status) ? status : null;
        return new AgentResultEvent(isError, Str(root, "subtype"), Str(root, "result"), usage, apiStatus);
    }

    private async Task CommitIfDueAsync(string what, bool force = false)
    {
        var now = DateTimeOffset.UtcNow;
        if (!force && now - _lastCommit < CommitInterval)
        {
            return;
        }
        _lastCommit = now;
        await _commit(what).ConfigureAwait(false);
    }

    private static string? Str(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static long Long(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) ? n : 0;
}
