using Factory.Config;

namespace Factory.Agents;

/// <summary>Everything a runner needs to start one agent attempt.</summary>
public sealed record AgentInvocation(
    string RunId,
    string StepName,
    int Attempt,
    AgentConfig Agent,
    string Prompt,
    string WorkspaceDir,
    string InputDir)
{
    public string ContainerName => $"factory-{RunId}-{StepName}-{Attempt}";
}

/// <summary>What the runtime is, so runs can pin it.</summary>
/// <param name="Network">The Docker network agent containers join.</param>
/// <param name="Egress">The egress proxy and allowlist, when the network goes through one.</param>
public sealed record RuntimeInfo(string Image, string? ImageId, string? ClaudeCodeVersion, string? Network = null, EgressInfo? Egress = null);

public sealed record AgentRunResult(IReadOnlyList<string> Command, int ExitCode, DateTimeOffset StartedAt, DateTimeOffset EndedAt);

/// <summary>Receives the agent's output, line by line, as it arrives.</summary>
public interface IAgentEventSink
{
    Task OnStdoutLineAsync(string line);
    Task OnStderrLineAsync(string line);
}

/// <summary>Starts one agent process and streams its output. The orchestrator decides what the output means.</summary>
public interface IAgentRunner
{
    Task<RuntimeInfo> DescribeAsync(CancellationToken ct);

    /// <summary>Runs the agent until it exits or <paramref name="control"/> asks it to stop.</summary>
    Task<AgentRunResult> RunAsync(AgentInvocation invocation, IAgentEventSink sink, StepControl control);

    /// <summary>
    /// Removes what a run's earlier attempts left running, for example when their orchestrator stopped. Returns
    /// what it removed.
    /// </summary>
    Task<IReadOnlyList<string>> RemoveLeftoversAsync(string runId, CancellationToken ct) => Task.FromResult<IReadOnlyList<string>>([]);
}

/// <summary>
/// Stops an attempt for a reason: a wall-clock or idle timeout, a limit, or the operator.
/// The first reason wins.
/// </summary>
public sealed class StepControl : IDisposable
{
    public const string Cancelled = "cancelled";
    public const string WallClockTimeout = "wall_clock_timeout";
    public const string IdleTimeout = "idle_timeout";
    public const string OutputTokenLimit = "output_token_limit";

    /// <summary>The subscription's usage limit refused the agent's requests.</summary>
    public const string UsageLimit = "usage_limit";

    private readonly CancellationTokenSource _cts = new();
    private readonly CancellationTokenRegistration _outer;
    private long _lastActivityTicks;
    private string? _reason;

    public StepControl(CancellationToken outer)
    {
        StartedAt = DateTimeOffset.UtcNow;
        Touch();
        _outer = outer.Register(() => Stop(Cancelled));
    }

    public DateTimeOffset StartedAt { get; }
    public CancellationToken Token => _cts.Token;
    public string? StopReason => Volatile.Read(ref _reason);
    public DateTimeOffset LastActivity => new(Interlocked.Read(ref _lastActivityTicks), TimeSpan.Zero);

    public void Touch() => Interlocked.Exchange(ref _lastActivityTicks, DateTimeOffset.UtcNow.UtcTicks);

    public void Stop(string reason)
    {
        if (Interlocked.CompareExchange(ref _reason, reason, null) is null)
        {
            try
            {
                _cts.Cancel();
            }
            catch (ObjectDisposedException)
            {
                // The attempt already ended.
            }
        }
    }

    /// <summary>Checks the wall-clock and idle limits once a second until the attempt ends.</summary>
    public async Task WatchAsync(TimeSpan wallClock, TimeSpan idle, CancellationToken attemptEnded)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(attemptEnded).ConfigureAwait(false))
            {
                var now = DateTimeOffset.UtcNow;
                if (now - StartedAt > wallClock)
                {
                    Stop(WallClockTimeout);
                }
                else if (now - LastActivity > idle)
                {
                    Stop(IdleTimeout);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // The attempt ended.
        }
    }

    public void Dispose()
    {
        _outer.Dispose();
        _cts.Dispose();
    }
}
