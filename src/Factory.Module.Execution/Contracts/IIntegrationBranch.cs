namespace Factory.Module.Execution.Contracts;

// The branch that collects a project's accepted work. It lives in the factory's own repository for the project,
// beside the candidates, so the project's repository is never written to. Only the controller moves it.
public interface IIntegrationBranch
{
    // Where a new task starts: the project's base, the branch, or the two merged. Moves nothing.
    Task<StartPoint> StartAsync(IntegrationRequest request, CancellationToken token = default);

    // Moves the branch to a checked commit, or says what has to happen first. Repeating it changes nothing.
    Task<MergeResult> MergeAsync(IntegrationRequest request, string commitSha, CancellationToken token = default);
}

// Repository and Base are the project's current settings.
public sealed record IntegrationRequest(Guid ProjectId, Guid TaskId, string Repository, string Base,
    string DataDirectory)
{
    public const string Branch = "factory/work-in-progress";
    public static string RepositoryLock(Guid projectId) => $"factory.repository.{projectId:N}";
    public static string Candidates(string directory, Guid projectId) =>
        Path.Combine(Path.GetFullPath(directory), "projects", projectId.ToString("N"), "candidates.git");
}

// Repository holds Revision, to check it before an agent starts. Problem says why no task can start.
public sealed record StartPoint(string Repository, string Revision, string? Problem = null);

// Merged: the branch, or the base, holds the commit.
// Combined: newer work was accepted. Sha merges it with the commit and nothing has judged it. Onto is that work.
// Conflict: the commit cannot be merged with Onto without the author.
// Blocked: Problem says what the owner has to do.
public enum MergeOutcome { Merged, Combined, Conflict, Blocked }

public sealed record MergeResult(MergeOutcome Outcome, string? Sha = null, string? Onto = null,
    string? Problem = null);
