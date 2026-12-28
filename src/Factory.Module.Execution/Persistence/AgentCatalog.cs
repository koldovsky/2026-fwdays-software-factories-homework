using Factory.Module.Execution.Contracts;

namespace Factory.Module.Execution.Persistence;

// One row per agent, replaced each time its CLI answers.
internal sealed class AgentCatalog
{
    public required string Agent { get; init; }
    public required AgentModel[] Models { get; set; }
    public DateTimeOffset RefreshedAt { get; set; }
}
