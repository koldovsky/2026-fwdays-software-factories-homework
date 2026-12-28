using System.Text.Json.Serialization;
using Factory.Infrastructure.Local;
using Factory.Infrastructure.Messaging;

namespace Factory.Module.Verification.Contracts;

public interface ISyntheticCheck
{
    CheckVersions Versions { get; }
    Task<CheckResult> RunAsync(string sourceDirectory, CancellationToken token = default);
}

public sealed record CheckResult(Verdict Verdict, string Reason, CommandResult? Build = null, CommandResult? Run = null)
{
    // Project commands only: what ran, and which committed files it changed.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<ProjectCommandResult>? Steps { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<HoldoutResult>? Holdouts { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? ModifiedFiles { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<CheckObservation>? Observations { get; init; }
}

public sealed record CheckObservation(string Case, Verdict Verdict, string Reason,
    byte[] Expected, byte[]? Actual = null, int? ExitCode = null);

// The setup and checks of one project settings version. The limit applies to each command.
public sealed record CheckCommands(string? Setup, IReadOnlyList<string> Checks, TimeSpan CommandTimeout)
{
    // Run every check even after one has failed, so that a person can see all of them at once.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool RunAll { get; init; }
}

// Judges any commit of a repository outside a task, such as the unchanged base of a project.
// It writes evidence files under DataDirectory. It records no task report and publishes no event.
public interface ICommitCheck
{
    Task<CommitCheckReport> CheckAsync(CommitCheckRequest request, CancellationToken token = default);
}

public sealed record CommitCheckRequest(Guid ProjectId, Guid ConfigurationVersionId, string Repository,
    string Revision, CheckCommands Commands, string DataDirectory);

// CommitSha is null when the revision could not be found.
public sealed record CommitCheckReport(string? CommitSha, CheckResult Result, string EvidencePath,
    string EvidenceSha256);

public interface ICandidateVerifier
{
    Task<ApprovedPlan> ReadApprovedPlanAsync(string repository, string listSha, CancellationToken token);
    Task<VerificationReport> VerifyAsync(LocalRepository repository, VerificationRequest request,
        CancellationToken token = default);
    // Checks a commit using project commands in a new clone or by reading planning documents from Git.
    Task<VerificationReport> VerifyCommitAsync(string repository, string dataDirectory, VerificationRequest request,
        CancellationToken token = default);
    // The project command that ended a failed check, read from intact evidence. Null when there is none.
    Task<ProjectCommandResult?> ReadFailureAsync(VerificationReport report, CancellationToken token = default);
    Task<string?> ReadFailedRequirementAsync(VerificationReport report, CancellationToken token = default);
    Task<VerificationReport?> FindAsync(Guid attemptId, CancellationToken token = default);
    Task<bool> EvidenceIntactAsync(VerificationReport report, CancellationToken token = default);
}

public sealed record CheckVersions(string RequirementsVersion, string CheckerVersion)
{
    public static CheckVersions TwoFileDotnetV1 { get; } = new("synthetic-output/v1", "two-file-dotnet/v1");
    public static CheckVersions Kbd01PublicV1 { get; } = new("kbd-01-public/v1", "kbd-01-utf8/v1");
    // The commands themselves belong to the project settings version recorded beside this label.
    public static CheckVersions ProjectCommandsV1 { get; } = new("project-settings/v1", "exit-code/v1");
    public static CheckVersions SpecificationV1 { get; } = new("project-brief/v1", "specification/v1");
    public static CheckVersions TaskListV2 { get; } = new("approved-specification/v1", "task-list/v2");
    public static CheckVersions ProjectCommands(string? holdoutVersion) => holdoutVersion == null
        ? ProjectCommandsV1 : new("project-settings/v1", $"exit-code/v1+holdout/v1/{holdoutVersion}");
}

// BaseSha tracks the integration base. The approved specification stays fixed across later merges.
// ModelVerdicts requires every listed task to accept or reject the project's default development model.
public sealed record PlanningInputs(string BaseSha, string? SpecificationSha = null, bool ModelVerdicts = false);

public sealed record ApprovedPlan(ApprovedPlan.Specification Spec, ApprovedPlan.TaskList List)
{
    public sealed record Specification(Requirement[] Requirements);
    public sealed record Requirement(string Id, string Text, Criterion[] Criteria);
    public sealed record Criterion(string Id, string Text);
    public sealed record TaskList(Item[] Tasks);
    public sealed record Item(string Id, string Title, string Instructions, string[] DependsOn,
        string[] Criteria, string Complexity, string Risk, string? DefaultModel = null, string? ModelReason = null);
}

public sealed record VerificationRequest(Guid ProjectId, Guid TaskId, Guid AttemptId,
    Guid ConfigurationVersionId, string CandidateSha, CheckVersions Versions)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public PlanningInputs? Plan { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ApprovedListSha { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CheckCommands? Commands { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? HoldoutVersion { get; init; }
}

public enum Verdict { Passed = 1, Failed, Inconclusive }

public sealed record VerificationReport(Guid AttemptId, Guid ProjectId, Guid TaskId, Guid ConfigurationVersionId,
    string CandidateSha, string RequirementsVersion, string CheckerVersion, Verdict Verdict, string Reason,
    DateTimeOffset RecordedAt, string EvidencePath, string EvidenceSha256);

public sealed record CandidateChecked(string CandidateSha, string RequirementsVersion, string CheckerVersion,
    Verdict Verdict) : IIntegrationEvent
{
    public static EventContract Contract { get; } = new("Verification", "CandidateChecked", 1);
}
