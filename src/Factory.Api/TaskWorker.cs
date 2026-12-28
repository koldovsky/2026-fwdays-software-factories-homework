using Factory.Module.Workflow.Contracts;

namespace Factory.Api;

// Poll independently of slow checks. Each step has its own scope and a cross-controller claim in Workflow.
internal sealed class TaskWorker(IServiceScopeFactory scopes, IConfiguration configuration, ILogger<TaskWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var limit = configuration.GetValue("Factory:MaxParallelTasks", 3);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(limit);
        var working = new Dictionary<Guid, Task>();
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    foreach (var id in working.Where(pair => pair.Value.IsCompleted).Select(pair => pair.Key).ToArray())
                        working.Remove(id);
                    await using var scope = scopes.CreateAsyncScope();
                    var tasks = scope.ServiceProvider.GetRequiredService<IFactoryTasks>();
                    foreach (var id in await tasks.ScheduleAsync(limit, stoppingToken))
                        if (!working.ContainsKey(id))
                            working.Add(id, AdvanceAsync(id, stoppingToken));
                    if (!working.ContainsKey(Guid.Empty))
                        working.Add(Guid.Empty, AdvanceAsync(Guid.Empty, stoppingToken));
                }
                catch (Exception error) when (!stoppingToken.IsCancellationRequested)
                {
                    logger.LogError("Scheduling work failed ({ErrorType}). Will retry.", error.GetType().Name);
                }
                await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken);
            }
        }
        finally
        {
            await Task.WhenAll(working.Values);
        }
    }

    private async Task AdvanceAsync(Guid id, CancellationToken token)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            if (id == Guid.Empty)
                await scope.ServiceProvider.GetRequiredService<IPublications>().AdvanceAsync(token);
            else
                await scope.ServiceProvider.GetRequiredService<IFactoryTasks>().AdvanceAsync(id, token);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception error)
        {
            logger.LogError("Moving work {Id} on failed ({ErrorType}). Will retry.", id, error.GetType().Name);
        }
    }
}
