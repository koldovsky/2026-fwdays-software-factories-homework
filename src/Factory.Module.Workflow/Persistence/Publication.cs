using Factory.Module.Workflow.Contracts;

namespace Factory.Module.Workflow.Persistence;

// One pull request's life, from the owner's Publish to its merge or closing. A project has one active at a time.
internal sealed class Publication
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public required Guid ProjectId { get; init; }
    public required string DataDirectory { get; init; }
    // What the owner permitted. Changed settings do not carry the permission to another repository or branch.
    public required string Repository { get; init; }
    public required string GitHubRepository { get; init; }
    public required string Base { get; init; }
    public DateTimeOffset CreatedAt { get; private set; }
    public PublicationStatus State { get; set; } = PublicationStatus.Active;
    public PublicationStep Step { get; set; } = PublicationStep.Preparing;

    // The integration branch when the candidate was made. Another value later means new accepted work.
    public string? Tip { get; set; }
    // The commit being prepared: the integration branch, or its merge with a target branch that has moved.
    public string? CandidateSha { get; set; }
    // Fixed before the check, so that a restart does not judge the commit twice.
    public Guid CheckId { get; set; }
    public Guid? VerificationVersionId { get; set; }
    public string? HoldoutVersion { get; set; }
    public string? PlanListSha { get; set; }
    public string? EvidencePath { get; set; }

    public string? PublishedSha { get; set; }
    public int? PullRequestNumber { get; set; }
    public string? PullRequestUrl { get; set; }
    public DateTimeOffset? LookedAt { get; set; }

    // Set while the owner is asked something. At the Approval step it asks for the merge of CandidateSha.
    public Guid? QuestionId { get; private set; }
    public string? Prompt { get; private set; }
    public PublicationEvent[] History { get; private set; } = [];

    public void Record(string text) => History = [.. History, new(DateTimeOffset.UtcNow, text)];

    public void Ask(string prompt)
    {
        QuestionId = Guid.CreateVersion7();
        Prompt = prompt;
    }

    public void ClearQuestion()
    {
        QuestionId = null;
        Prompt = null;
    }

    // Anything prepared so far is out of date, and so is any question about it.
    public void StartOver(string why)
    {
        Record(why);
        ClearQuestion();
        Step = PublicationStep.Preparing;
    }

    public void Finish(PublicationStatus state, string why)
    {
        Record(why);
        ClearQuestion();
        State = state;
    }

    public TaskAnswer[] Answers() => QuestionId == null ? []
        : [Step == PublicationStep.Approval ? TaskAnswer.Approve : TaskAnswer.Retry, TaskAnswer.Stop];
}
