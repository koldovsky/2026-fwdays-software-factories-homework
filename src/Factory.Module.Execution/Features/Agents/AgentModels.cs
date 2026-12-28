using Factory.Module.Execution.Contracts;
using Factory.Module.Execution.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Execution.Features.Agents;

internal sealed class AgentModels(ExecutionDbContext db, IEnumerable<ICodingAgent> agents) : IAgentModels
{
    public async Task<IReadOnlyList<AgentModelList>> ListAsync(CancellationToken token = default) =>
        (await db.AgentCatalogs.AsNoTracking().OrderBy(c => c.Agent).ToListAsync(token))
            .Select(c => new AgentModelList(c.Agent, c.Models, c.RefreshedAt)).ToList();

    public async Task<IReadOnlyList<AgentModelProblem>> RefreshAsync(CancellationToken token = default)
    {
        var problems = new List<AgentModelProblem>();
        foreach (var agent in agents)
        {
            AgentModel[] models;
            try
            {
                models = [.. await agent.ListModelsAsync(token)];
                if (models.Length == 0)
                    throw new InvalidOperationException("The CLI listed no models.");
            }
            catch (Exception error) when (!token.IsCancellationRequested)
            {
                problems.Add(new(agent.Name, error.Message));
                continue;
            }
            var saved = await db.AgentCatalogs.SingleOrDefaultAsync(c => c.Agent == agent.Name, token);
            if (saved == null)
                db.AgentCatalogs.Add(saved = new AgentCatalog { Agent = agent.Name, Models = models });
            saved.Models = models;
            saved.RefreshedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(token);
        }
        return problems;
    }
}
