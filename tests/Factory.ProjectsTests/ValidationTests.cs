using Factory.Module.Projects;
using Factory.Module.Projects.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Factory.ProjectsTests;

public class ValidationTests
{
    [Fact]
    public async Task Reject_invalid_settings_before_writing()
    {
        await using var provider = new ServiceCollection().AddProjects(null).BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var projects = scope.ServiceProvider.GetRequiredService<IProjectRegistry>();
        await Assert.ThrowsAsync<ArgumentException>(() => projects.RegisterAsync(" ", new ProjectSettings(1)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => projects.RegisterAsync("Mock", new ProjectSettings(0)));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            projects.RegisterAsync("Mock", new ProjectSettings(1, (BillingMode)99)));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            projects.RegisterAsync("Mock", new ProjectSettings(1, Verification: (VerificationProfile)99)));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            projects.UpdateSettingsAsync(Guid.NewGuid(), Guid.NewGuid(),
                new ProjectSettings(1, OnQuotaExhaustion: (QuotaPolicy)99)));
    }

    [Fact]
    public async Task Reject_a_project_source_that_cannot_judge_a_commit()
    {
        await using var provider = new ServiceCollection().AddProjects(null).BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var projects = scope.ServiceProvider.GetRequiredService<IProjectRegistry>();
        var valid = new ProjectSource("https://example.invalid/shop", "main", "npm ci", ["npm test"]);
        foreach (var source in new[]
        {
            valid with { Repository = "relative/folder" },
            valid with { Repository = "https://token@example.invalid/shop" },
            valid with { Base = " " },
            valid with { Checks = ["npm test", ""] },
            valid with { Checks = ["npm run lint\nnpm test"] },
            valid with { Setup = " " },
            valid with { CommandTimeoutMinutes = 0 }
        })
            await Assert.ThrowsAnyAsync<ArgumentException>(() => projects.RegisterAsync("Mock",
                new ProjectSettings(1, Verification: VerificationProfile.ProjectCommandsV1, Source: source)));

        await Assert.ThrowsAsync<ArgumentException>(() => projects.RegisterAsync("Mock",
            new ProjectSettings(1, Verification: VerificationProfile.ProjectCommandsV1)));
        await Assert.ThrowsAsync<ArgumentException>(() => projects.RegisterAsync("Mock",
            new ProjectSettings(1, Source: valid)));
    }

    [Fact]
    public async Task Reject_agent_settings_that_could_not_be_passed_to_an_agent()
    {
        await using var provider = new ServiceCollection().AddProjects(null).BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var projects = scope.ServiceProvider.GetRequiredService<IProjectRegistry>();
        await Assert.ThrowsAsync<ArgumentException>(() => projects.RegisterAsync("Mock",
            new ProjectSettings(1, BillingMode.Api, Agent: new(Backup: new("codex")))));
        foreach (var agent in new[]
        {
            new AgentSettings(Name: " "),
            new AgentSettings(Model: ""),
            new AgentSettings(Model: "--dangerous"),
            new AgentSettings(Model: "two words"),
            new AgentSettings(TimeLimitMinutes: 0),
            new AgentSettings(Models: new(new("--option", "low"), new("middle", "medium"), new("big", "high"))),
            new AgentSettings(Models: new(new("small", "unknown"), new("middle", "medium"), new("big", "high"))),
            new AgentSettings(Models: new(null!, new("middle", "medium"), new("big", "high"))),
            new AgentSettings(Backup: new("claude-code")),
            new AgentSettings(Backup: new("codex", "--option")),
            new AgentSettings(Backup: new("codex", TimeLimitMinutes: 0)),
            new AgentSettings(Review: new("claude-code")),
            new AgentSettings(Review: new("codex", RoundLimit: 0)),
            new AgentSettings(Review: new("codex", Model: "--option")),
            new AgentSettings(Review: new("codex", FallbackModel: "other")),
            new AgentSettings(Model: "same", Review: new("codex", FallbackModel: "same"))
        })
            await Assert.ThrowsAnyAsync<ArgumentException>(() =>
                projects.RegisterAsync("Mock", new ProjectSettings(1, Agent: agent)));
    }
}
