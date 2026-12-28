using Factory.Infrastructure.Local;
using Factory.Infrastructure.Persistence;
using Factory.Module.Execution.Contracts;
using Factory.Module.Execution.Features;
using Factory.Module.Execution.Features.Agents;
using Factory.Module.Execution.Features.Agents.ClaudeCode;
using Factory.Module.Execution.Features.Agents.Codex;
using Factory.Module.Execution.Features.StartAttempt;
using Factory.Module.Execution.Features.Cli;
using Factory.Module.Execution.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Factory.Module.Execution;

public static class ExecutionModule
{
    public static void RequireRehearsalWriter()
    {
        if (!File.Exists(ClaudeAdapter.Image))
            throw new InvalidOperationException("The offline repair requires the test host's Claude stand-in.");
    }

    public static IServiceCollection AddExecution(this IServiceCollection services, string? connectionString,
        AgentExecutables? executables = null, PublishingTools? publishing = null)
    {
        // Off unless the host registered its own before this.
        services.TryAddSingleton(TaskUsers.Off);
        return services.AddFactoryDbContext<ExecutionDbContext>(connectionString, ExecutionDbContext.Schema)
            .AddSingleton(executables ?? new AgentExecutables())
            .AddSingleton(publishing ?? new PublishingTools())
            .AddSingleton<IPublisher, GitHubPublisher>()
            // One line per supported agent.
            .AddSingleton<ICodingAgent, ClaudeCodeAgent>()
            .AddSingleton<ICodingAgent, CodexAgent>()
            .AddSingleton<AgentProcesses>()
            .AddScoped<IAgentRuns, AgentRuns>()
            .AddScoped<IAgentModels, AgentModels>()
            .AddSingleton<IIntegrationBranch, IntegrationBranch>()
            .AddSingleton<IImplementationWorkspace, ImplementationWorkspace>()
            .AddSingleton<IAgentRunner, MockAgentRunner>()
            .AddSingleton<IMockBillingProbe, MockBillingProbe>()
            .AddSingleton<IClaudePreflight, ClaudePreflight>()
            .AddScoped<CliRehearsal>()
            .AddScoped<ICliRehearsal>(p => p.GetRequiredService<CliRehearsal>())
            .AddScoped<IAttemptRegistry, StartAttemptHandler>()
            .AddScoped<IMockAttemptProcessor, MockAttemptProcessor>();
    }
}
