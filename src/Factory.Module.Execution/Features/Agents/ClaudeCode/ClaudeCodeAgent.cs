using System.Text.Json;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;

namespace Factory.Module.Execution.Features.Agents.ClaudeCode;

// Claude Code in print mode. https://code.claude.com/docs/en/headless
internal sealed class ClaudeCodeAgent(AgentExecutables executables, TaskUsers users) : ICodingAgent
{
    // The subscription's token from `claude setup-token`, for a machine where nobody can sign in.
    private const string SubscriptionToken = "CLAUDE_CODE_OAUTH_TOKEN";

    public string Name => "claude-code";
    public bool CanResume => true;

    public Task<AgentLaunch> PrepareAsync(AgentAssignment assignment, CancellationToken token)
    {
        var executable = Executable();

        // The task goes to standard input, so its text needs no quoting and may be long.
        List<string> arguments =
        [
            "-p", "Carry out the task given on standard input.",
            "--output-format", "stream-json", "--verbose",
            "--permission-mode", "bypassPermissions",
            // Only the project's settings and no tool servers: the owner's own hooks and servers stay out.
            "--setting-sources", "project", "--strict-mcp-config",
            // The factory chooses the conversation's ID, so that a run cut off can be resumed.
            .. assignment.ResumeSession is { } session
                ? new[] { "--resume", session } : ["--session-id", assignment.RunId.ToString("D")],
            "--append-system-prompt", assignment.Instructions
        ];
        if (assignment.Model != null)
            arguments.AddRange(["--model", assignment.Model]);
        if (assignment.Effort != null)
            arguments.AddRange(["--effort", assignment.Effort]);

        var environment = BaseEnvironment();
        // The controller may hold both credentials, because each project chooses its billing. An agent gets the
        // one its project chose. Claude Code bills an API key whenever it sees one.
        if (assignment.Billing == AgentBilling.ApiKey)
            environment["ANTHROPIC_API_KEY"] =
                Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY") is { } key && !string.IsNullOrWhiteSpace(key)
                    ? key : throw new InvalidOperationException("API billing needs ANTHROPIC_API_KEY in the controller.");
        else if (Environment.GetEnvironmentVariable(SubscriptionToken) is { } login && !string.IsNullOrWhiteSpace(login))
            environment[SubscriptionToken] = login;
        // A task's user has a home of its own, so there is no login there to fall back on.
        else if (users.Enabled)
            throw new InvalidOperationException($"Subscription billing here needs {SubscriptionToken} in the " +
                "controller. Run `claude setup-token` and give the controller the token.");

        return Task.FromResult(new AgentLaunch(executable, arguments, environment, assignment.Task));
    }

    // The control request that the Agent SDK opens a conversation with. Its reply names the account's models,
    // and no prompt follows it. The reply also describes the account, which is not kept.
    public async Task<IReadOnlyList<AgentModel>> ListModelsAsync(CancellationToken token)
    {
        var environment = BaseEnvironment();
        // With nonessential traffic off, the CLI names only its built-in aliases and none of the models the
        // service adds, so this one call allows it.
        environment.Remove("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC");
        environment["DISABLE_ERROR_REPORTING"] = "1";
        // Either credential can list. The saved login serves where the controller holds neither.
        foreach (var name in new[] { SubscriptionToken, "ANTHROPIC_API_KEY" })
            if (Environment.GetEnvironmentVariable(name) is { } secret && !string.IsNullOrWhiteSpace(secret))
            {
                environment[name] = secret;
                break;
            }
        var answer = await AgentQuery.RunAsync(new AgentLaunch(Executable(),
            ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
                "--setting-sources", "project", "--strict-mcp-config"], environment,
            "{\"type\":\"control_request\",\"request_id\":\"models\",\"request\":{\"subtype\":\"initialize\"}}\n"),
            token);

        foreach (var line in answer.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            using var document = JsonDocument.Parse(line);
            var record = document.RootElement;
            if (Text(record, "type") != "control_response" ||
                !record.TryGetProperty("response", out var outer) || !outer.TryGetProperty("response", out var inner) ||
                !inner.TryGetProperty("models", out var models) || models.ValueKind != JsonValueKind.Array)
                continue;
            // "default" is the CLI's own choice, which a project gets by naming no model.
            return models.EnumerateArray()
                .Where(m => Text(m, "value") is { Length: > 0 } id && id != "default")
                .Select(m => new AgentModel(Text(m, "value")!, Text(m, "displayName") ?? Text(m, "value")!))
                .ToArray();
        }
        throw new InvalidOperationException("Claude Code did not list its models.");
    }

    private string Executable()
    {
        var executable = executables.ClaudeCode ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin",
            OperatingSystem.IsWindows() ? "claude.exe" : "claude");
        return Path.IsPathFullyQualified(executable) && File.Exists(executable) ? executable
            : throw new FileNotFoundException($"Claude Code was not found at '{executable}'.");
    }

    private static Dictionary<string, string> BaseEnvironment()
    {
        var environment = ProjectCommand.ToolEnvironment();
        environment["ENABLE_CLAUDEAI_MCP_SERVERS"] = "false";
        environment["CLAUDE_CODE_DISABLE_AUTO_MEMORY"] = "1";
        environment["CLAUDE_CODE_DISABLE_ARTIFACT"] = "1";
        environment["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] = "1";
        environment["DISABLE_AUTOUPDATER"] = "1";
        return environment;
    }

    public AgentRecord? Read(ReadOnlyMemory<byte> line)
    {
        try
        {
            using var document = JsonDocument.Parse(line);
            var record = document.RootElement;
            if (record.ValueKind != JsonValueKind.Object)
                return null;
            return Text(record, "type") switch
            {
                "system" when Text(record, "subtype") == "init" => new()
                {
                    SessionId = Text(record, "session_id"),
                    Model = Text(record, "model"),
                    Extensions = [.. Names(record, "mcp_servers"), .. Names(record, "plugins")]
                },
                "rate_limit_event" when record.TryGetProperty("rate_limit_info", out var info) &&
                    info.ValueKind == JsonValueKind.Object && Text(info, "status") == "rejected" =>
                    new() { Quota = new(Reset(Number(info, "resetsAt"))) },
                "assistant" => new()
                {
                    Activity = [.. Activity(record)],
                    Quota = Text(record, "error") == "rate_limit" ? new(null) : null
                },
                "result" => Terminal(record),
                // Tool results, retries and record types added by later versions.
                _ => null
            };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static DateTimeOffset? Reset(long? seconds) => seconds is > 0 and <= 253402300799
        ? DateTimeOffset.FromUnixTimeSeconds(seconds.Value) : null;

    // How Claude Code itself recognizes a limit message, such as "You've hit your session limit". Its reset time
    // is local text, so only a rate_limit_event gives one.
    private static readonly string[] Limits =
        ["You've hit your", "You've reached your", "You're out of usage credits", "You're out of extra usage",
         "Your org is out of usage"];

    private static AgentRecord Terminal(JsonElement record)
    {
        var result = Result(record);
        var exhausted = !result.Succeeded && result.Message is { } message &&
            Limits.Any(limit => message.StartsWith(limit, StringComparison.Ordinal));
        return new() { Result = result, Quota = exhausted ? new(null) : null };
    }

    private static AgentResult Result(JsonElement record)
    {
        // An API error ends a run with subtype "success", so both members matter.
        var succeeded = Text(record, "subtype") == "success" &&
            record.TryGetProperty("is_error", out var error) && error.ValueKind == JsonValueKind.False;
        var message = Text(record, "result") ?? (record.TryGetProperty("errors", out var errors) &&
            errors.ValueKind == JsonValueKind.Array ? string.Join("; ", errors.EnumerateArray()) : null) ??
            Text(record, "subtype");
        decimal? cost = record.TryGetProperty("total_cost_usd", out var total) &&
            total.ValueKind == JsonValueKind.Number && total.TryGetDecimal(out var value) ? value : null;

        long? input = null, output = null;
        if (record.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object)
        {
            foreach (var name in new[] { "input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens" })
                if (Number(usage, name) is long tokens)
                    input = (input ?? 0) + tokens;
            output = Number(usage, "output_tokens");
        }
        return new(succeeded, message, cost, input, output, (int?)Number(record, "num_turns"));
    }

    private static IEnumerable<string> Activity(JsonElement record)
    {
        if (!record.TryGetProperty("message", out var message) || message.ValueKind != JsonValueKind.Object ||
            !message.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.Array)
            yield break;
        foreach (var block in content.EnumerateArray().Where(b => b.ValueKind == JsonValueKind.Object))
        {
            var line = Text(block, "type") switch
            {
                "text" => Text(block, "text"),
                "tool_use" => $"{Text(block, "name")} {Target(block)}",
                _ => null
            };
            if (string.IsNullOrWhiteSpace(line))
                continue;
            line = line.ReplaceLineEndings(" ");
            yield return line.Length > 160 ? line[..160] + "..." : line;
        }

        static string? Target(JsonElement block) =>
            block.TryGetProperty("input", out var input) && input.ValueKind == JsonValueKind.Object
                ? Text(input, "file_path") ?? Text(input, "command") ?? Text(input, "pattern") : null;
    }

    private static string? Text(JsonElement record, string name) =>
        record.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() : null;

    private static long? Number(JsonElement record, string name) =>
        record.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetInt64(out var number) ? number : null;

    private static IEnumerable<string> Names(JsonElement record, string name) =>
        record.TryGetProperty(name, out var list) && list.ValueKind == JsonValueKind.Array
            ? list.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.Object)
                .Select(e => Text(e, "name")).OfType<string>().ToArray()
            : [];
}
