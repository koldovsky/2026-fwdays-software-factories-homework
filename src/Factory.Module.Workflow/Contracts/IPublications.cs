namespace Factory.Module.Workflow.Contracts;

// Takes a project's accepted work to GitHub. The owner's Publish call permits one pull request: accepted work goes
// to it until it is merged or closed, and the target branch moves only to a commit the owner approved.
public interface IPublications
{
    // Returns the publication that is already going on, if there is one.
    Task<Guid> PublishAsync(Guid projectId, string dataDirectory, CancellationToken token = default);

    // The newest publication of each project.
    Task<IReadOnlyList<PublicationDetails>> ListAsync(CancellationToken token = default);

    Task<PublicationDetails?> GetAsync(Guid publicationId, CancellationToken token = default);

    // Approval takes Approve or Stop. A problem takes Retry or Stop.
    Task<AnswerResult> AnswerAsync(Guid publicationId, Guid questionId, TaskAnswer answer,
        CancellationToken token = default);

    // Ends the permission. The pull request stays as it is. False when nothing is being published or the target
    // branch is being moved.
    Task<bool> StopAsync(Guid publicationId, CancellationToken token = default);

    // Moves each publication one step on. Calling it again after a restart repeats nothing.
    Task AdvanceAsync(CancellationToken token = default);
}

public enum PublicationStatus { Active, Merged, Closed, Stopped }

// What the factory does next. At Approval it waits for the owner.
public enum PublicationStep { Preparing, Checking, Pushing, Approval, Merging }

public sealed record PublicationQuestion(Guid QuestionId, string Prompt, IReadOnlyList<TaskAnswer> Answers);

// CandidateSha is what is being prepared, PublishedSha what the pull request holds.
public sealed record PublicationDetails(Guid PublicationId, Guid ProjectId, PublicationStatus State,
    PublicationStep Step, string GitHubRepository, string Base, string? CandidateSha, string? PublishedSha,
    int? PullRequestNumber, string? PullRequestUrl, string? EvidencePath, PublicationQuestion? Question,
    IReadOnlyList<PublicationEvent> History, DateTimeOffset CreatedAt);

public sealed record PublicationEvent(DateTimeOffset At, string Text);
