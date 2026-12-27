using Factory.Module.Workflow.Contracts;

namespace Factory.Api;

// Moves tasks and publications on. Everything it does is recorded first, so a restarted controller carries on.
// One after the other, because both fetch into the same repository of the factory.
internal sealed class TaskWorker(IServiceScopeFactory scopes, ILogger<TaskWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<IFactoryTasks>().AdvanceAsync(stoppingToken);
                await scope.ServiceProvider.GetRequiredService<IPublications>().AdvanceAsync(stoppingToken);
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError("Moving tasks on failed ({ErrorType}). Will retry.", error.GetType().Name);
            }
            await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken);
        }
    }
}
