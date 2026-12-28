namespace Factory.Module.Execution.Contracts;

// The models each agent CLI offers, as of the last time it answered.
public interface IAgentModels
{
    Task<IReadOnlyList<AgentModelList>> ListAsync(CancellationToken token = default);

    // Asks every CLI. No model is called. One that cannot answer keeps its last list and is returned with the reason.
    Task<IReadOnlyList<AgentModelProblem>> RefreshAsync(CancellationToken token = default);
}

public sealed record AgentModel(string Id, string Name);
public sealed record AgentModelList(string Agent, IReadOnlyList<AgentModel> Models, DateTimeOffset RefreshedAt);
public sealed record AgentModelProblem(string Agent, string Reason);
