using Factory.Module.Execution.Contracts;

namespace Factory.Module.Execution.Features.Agents;

// What differs between coding agents. Everything else about a run is the same for all of them.
// An implementation lives in its own folder, and nothing outside that folder depends on it.
internal interface ICodingAgent
{
    // The value a project's settings use to choose this agent.
    string Name { get; }

    // Whether a conversation that was cut off can be picked up again from what the agent saved.
    bool CanResume { get; }

    Task<AgentLaunch> PrepareAsync(AgentAssignment assignment, CancellationToken token);

    // What the installed CLI offers. No model is called.
    Task<IReadOnlyList<AgentModel>> ListModelsAsync(CancellationToken token);

    // One line of the agent's output. Null when it says nothing the factory uses, including when it cannot be read.
    AgentRecord? Read(ReadOnlyMemory<byte> line);
}

// Instructions are the factory's rules for every task. Task is the owner's text.
internal sealed record AgentAssignment(Guid RunId, string Instructions, string Task, string? Model,
    AgentBilling Billing, string? Effort, string? ResumeSession = null);

// The environment is complete: the agent inherits nothing else from the controller.
internal sealed record AgentLaunch(string Executable, IReadOnlyList<string> Arguments,
    IReadOnlyDictionary<string, string> Environment, string Input);

internal sealed record AgentRecord
{
    public string? SessionId { get; init; }
    public string? Model { get; init; }
    public IReadOnlyList<string>? Extensions { get; init; }
    // Short lines for a person watching.
    public IReadOnlyList<string> Activity { get; init; } = [];
    // A reply may arrive before the terminal event. Checkpoint it with the stream offset.
    public string? Reply { get; init; }
    public SubscriptionRefusal? Quota { get; init; }
    public AgentResult? Result { get; init; }
}

// The agent's own account of how it ended. It is recorded, and never decides the verdict on its work.
internal sealed record AgentResult(bool Succeeded, string? Message, decimal? CostUsd, long? InputTokens,
    long? OutputTokens, int? Turns);
