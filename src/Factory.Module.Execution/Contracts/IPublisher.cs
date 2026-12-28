namespace Factory.Module.Execution.Contracts;

// The only part of the factory that writes outside this computer. It never forces a push and never decides
// anything. Workflow calls it only for a publication the owner started. Candidates is the factory's own
// repository for the project, which holds the commits.
public interface IPublisher
{
    // Whether the branch of the remote repository contains the commit. False when there is no such branch.
    Task<bool> ContainsAsync(string candidates, string repository, string branch, string sha,
        CancellationToken token = default);

    // Where the remote branch is. Null when there is no such branch.
    Task<string?> HeadAsync(string candidates, string repository, string branch, CancellationToken token = default);

    // Moves the remote branch forward to the commit. Returns why it was refused, or null. Repeating it changes
    // nothing.
    Task<string?> PushAsync(string candidates, string repository, string sha, string branch,
        CancellationToken token = default);

    // The open pull request from head into baseBranch.
    Task<PullRequest?> FindAsync(string candidates, string gitHubRepository, string head, string baseBranch,
        CancellationToken token = default);

    Task<PullRequest> ViewAsync(string candidates, string gitHubRepository, int number,
        CancellationToken token = default);

    Task<PullRequest> OpenAsync(string candidates, string gitHubRepository, string head, string baseBranch,
        string title, string body, CancellationToken token = default);
}

public sealed record PullRequest(int Number, string Url, PullRequestState State);

public enum PullRequestState { Open, Merged, Closed }

// Only for a GitHub CLI installed somewhere unusual.
public sealed record PublishingTools(string? GitHubExecutable = null);
