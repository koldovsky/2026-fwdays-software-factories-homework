namespace Factory.Module.Projects.Contracts;

public interface IProjectRegistry
{
    Task<IReadOnlyList<ActiveProject>> ListAsync(CancellationToken cancellationToken = default);

    Task<ProjectConfiguration> RegisterAsync(string name, ProjectSettings settings,
        CancellationToken cancellationToken = default);

    Task<ProjectConfiguration> UpdateSettingsAsync(Guid projectId, Guid expectedVersionId,
        ProjectSettings settings, CancellationToken cancellationToken = default);

    Task ArchiveAsync(Guid projectId, Guid expectedVersionId, CancellationToken cancellationToken = default);

    // Returns null for unknown or archived projects. Use this read for new decisions.
    Task<ProjectConfiguration?> GetCurrentAsync(Guid projectId, CancellationToken cancellationToken = default);

    // Historical evidence remains available after archival.
    Task<ProjectConfiguration?> GetVersionAsync(Guid projectId, Guid versionId,
        CancellationToken cancellationToken = default);
}

public sealed record ActiveProject(Guid ProjectId, string Name, Guid VersionId, ProjectSource Source,
    AgentSettings Agent, BillingMode Billing, int AttemptLimit, QuotaPolicy OnQuotaExhaustion = QuotaPolicy.AskHuman);

public sealed record ProjectConfiguration(
    Guid ProjectId, Guid VersionId, int Revision, DateTimeOffset RecordedAt, ProjectSettings Settings);

public sealed record ProjectSettings(
    int AttemptLimit,
    BillingMode Billing = BillingMode.Subscription,
    QuotaPolicy OnQuotaExhaustion = QuotaPolicy.AskHuman,
    bool AllowSecondaryMockSubscription = false,
    VerificationProfile Verification = VerificationProfile.TwoFileDotnetV1,
    ProjectSource? Source = null,
    AgentSettings? Agent = null);

// Which coding agent works on the project's tasks. Model and time limit are passed to it as they are.
// A null model leaves the agent's own default. DevelopmentModel writes the code of a task whatever its rating,
// unless the architect rejected it for that task. The providers that may see the project's code are the ones
// named here: the author, the reviewer and the backup.
public sealed record AgentSettings(string Name = "claude-code", string? Model = null, int TimeLimitMinutes = 30,
    ReviewSettings? Review = null, ModelTable? Models = null, BackupSubscription? Backup = null,
    string? DevelopmentModel = null);

// Author permission is separate from sharing checked commits with a reviewer.
public sealed record BackupSubscription(string Name, string? Model = null, int TimeLimitMinutes = 30);

// Each model belongs to the project's selected provider. A null table preserves single-model projects.
public sealed record ModelTable(ModelChoice Low, ModelChoice Medium, ModelChoice High, bool AskModel = false);
public sealed record ModelChoice(string Model, string Effort);

// Only an explicitly named reviewer may receive a project's commits. Fallback runs on the author's provider.
// A reviewer on the author's own provider needs both models: FallbackModel reviews what Model wrote.
public sealed record ReviewSettings(string Agent, string? Model = null, string? FallbackModel = null,
    int RoundLimit = 3);

public sealed record ProjectBrief(string Description, string StatementOfWork, string Stack);

// Where a project lives and how to judge a commit of it. Required by, and only used with, ProjectCommandsV1.
// Setup and checks run through the system shell, so they can use any technology.
// A project with no checks is not set up yet: a setup task drafts them and the owner approves.
public sealed record ProjectSource(string Repository, string Base, string? Setup, IReadOnlyList<string> Checks,
    int CommandTimeoutMinutes = 30, ProjectBrief? Brief = null, string? GitHub = null)
{
    // The GitHub repository that pull requests go to, as owner/name. Set GitHub only where the address does not say
    // it, as with an SSH alias. Null means the factory cannot publish this project.
    public string? FindGitHubRepository()
    {
        if (GitHub != null)
            return GitHub;
        string[] prefixes = ["https://github.com/", "git@github.com:", "ssh://git@github.com/"];
        var prefix = prefixes.FirstOrDefault(p => Repository.StartsWith(p, StringComparison.OrdinalIgnoreCase));
        if (prefix == null)
            return null;
        var path = Repository[prefix.Length..].TrimEnd('/');
        path = path.EndsWith(".git", StringComparison.OrdinalIgnoreCase) ? path[..^4] : path;
        return IsGitHubName(path) ? path : null;
    }

    // Becomes a command-line value, so it may not look like an option.
    public static bool IsGitHubName(string value) => value.Split('/') is [var owner, var name] &&
        new[] { owner, name }.All(part => part.Length != 0 && part[0] != '-' &&
            part.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.'));

    // A record compares a list by reference. Unchanged settings must not create a new version.
    public bool Equals(ProjectSource? other) => other != null && Repository == other.Repository &&
        Base == other.Base && Setup == other.Setup && CommandTimeoutMinutes == other.CommandTimeoutMinutes &&
        Brief == other.Brief && GitHub == other.GitHub && Checks.SequenceEqual(other.Checks);

    public override int GetHashCode() => HashCode.Combine(Repository, Base, Setup, CommandTimeoutMinutes, Checks.Count, Brief);
}

public enum BillingMode { Subscription, Api }
public enum QuotaPolicy { AskHuman, WaitForReset, SwitchProvider, Stop }
public enum VerificationProfile { TwoFileDotnetV1, Kbd01PublicV1, ProjectCommandsV1 }

public sealed class ProjectVersionConflictException(Guid projectId)
    : InvalidOperationException($"Project {projectId} has changed. Reload the current configuration before editing.");
