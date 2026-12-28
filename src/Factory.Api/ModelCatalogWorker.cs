using Factory.Module.Execution.Contracts;

namespace Factory.Api;

// Asks the agent CLIs for their models once at each start, so a new model needs no change to the controller.
internal sealed class ModelCatalogWorker(IServiceScopeFactory scopes, ILogger<ModelCatalogWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // The controller serves requests meanwhile, with the list saved at an earlier start.
        await Task.Yield();
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var models = scope.ServiceProvider.GetRequiredService<IAgentModels>();
            foreach (var problem in await models.RefreshAsync(stoppingToken))
                logger.LogWarning("Kept the last {Agent} model list. {Reason}", problem.Agent, problem.Reason);
        }
        catch (Exception error) when (!stoppingToken.IsCancellationRequested)
        {
            logger.LogError(error, "Could not save the model lists.");
        }
    }
}
