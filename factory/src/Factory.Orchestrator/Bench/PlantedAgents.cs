using Factory.Agents;
using Factory.Store;

namespace Factory.Bench;

/// <summary>
/// The agents of a planted run. The implementer's work is patches of the benchmark, and the fixer changes nothing, so
/// what the checks or the reviewers stop stays stopped. Every other role is the real agent. The run records no model
/// and no tokens for the two roles that no model played.
/// </summary>
internal sealed class PlantedAgents(IAgentRunner real, IReadOnlyList<string> patches) : IAgentRunner
{
    private const string Result = """{"type":"result","subtype":"success","is_error":false,"result":"The benchmark plays this role. It changes nothing more.","num_turns":0,"duration_ms":0,"total_cost_usd":0,"usage":{"input_tokens":0,"output_tokens":0}}""";

    public Task<RuntimeInfo> DescribeAsync(CancellationToken ct) => real.DescribeAsync(ct);

    public Task<IReadOnlyList<string>> RemoveLeftoversAsync(string runId, CancellationToken ct) => real.RemoveLeftoversAsync(runId, ct);

    public async Task<AgentRunResult> RunAsync(AgentInvocation invocation, IAgentEventSink sink, StepControl control)
    {
        if (invocation.Agent.Role is not ("implementer" or "fixer"))
        {
            return await real.RunAsync(invocation, sink, control).ConfigureAwait(false);
        }
        var started = DateTimeOffset.UtcNow;
        if (invocation.Agent.Role == "implementer")
        {
            await Git.RunAsync(invocation.WorkspaceDir, ["apply", "--whitespace=nowarn", .. patches]).ConfigureAwait(false);
        }
        await sink.OnStdoutLineAsync(Result).ConfigureAwait(false);
        return new AgentRunResult(["(planted)", .. patches.Select(p => Path.GetFileName(p))], 0, started, DateTimeOffset.UtcNow);
    }
}
