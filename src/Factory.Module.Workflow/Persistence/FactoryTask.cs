using Factory.Module.Execution.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Features.Tasks;

namespace Factory.Module.Workflow.Persistence;

// A written task and its history. Kept apart from the rehearsal's WorkflowTask, which the real loop replaces.
internal sealed class FactoryTask
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public required Guid ProjectId { get; init; }
    public required Guid CreatedVersionId { get; init; }
    public required TaskKind Kind { get; init; }
    public bool RequireApproval { get; init; }
    public TaskClassification? Classification { get; set; }
    public required string Text { get; init; }
    public required string DataDirectory { get; init; }
    public DateTimeOffset CreatedAt { get; private set; }
    public TaskStage Stage { get; set; } = TaskStage.ToDo;
    public TaskState State { get; set; } = TaskState.Active;
    public bool Admitted { get; set; }
    // The task's place in its project's merge queue. Kept while a combination is judged, lost on a return to the author.
    public DateTimeOffset? MergeQueuedAt { get; set; }
    public SubscriptionCheckpoint? Quota { get; set; }
    // What the task's change is measured against. The checks passed on it before any agent worked. When newer work
    // was accepted while the task ran, it becomes that work.
    public string? BaseSha { get; set; }
    public string? BaselineEvidence { get; set; }
    // Attempts a person allowed beyond the project's limit.
    public int GrantedAttempts { get; set; }
    // Setup stores the proposed commands. Holdout stores only the digest of the proposed file.
    public string? Draft { get; set; }
    // The approved draft and the digest of its private file, fixed when the coding task is created.
    public Guid? HoldoutTaskId { get; init; }
    public string? HoldoutVersion { get; set; }
    public string? PlanKey { get; init; }
    public PlanStep? Plan { get; init; }
    // The commit that went onto the integration branch. Null until the task is merged.
    public string? MergedSha { get; set; }
    public List<TaskAttempt> Attempts { get; } = [];
    public List<TaskQuestion> Questions { get; } = [];

    public TaskAttempt? LatestAttempt => Attempts.MaxBy(a => a.Number);
    // The last attempt an agent worked on. Later ones may be merges the factory made of its commit.
    public TaskAttempt? AuthorAttempt => Attempts.Where(a => a.MergeOf == null).MaxBy(a => a.Number);
    public TaskQuestion? OpenQuestion => State == TaskState.WaitingForHuman ? Questions.MaxBy(q => q.Sequence) : null;

    public CheckVersions Versions() => Kind switch
    {
        TaskKind.Specification => CheckVersions.SpecificationV1,
        TaskKind.TaskList => CheckVersions.TaskListV1,
        _ => CheckVersions.ProjectCommands(HoldoutVersion)
    };

    public void ReadyToMerge()
    {
        var reasons = ApprovalReasons();
        if (reasons.Length == 0)
        {
            QueueMerge();
            return;
        }
        Stage = TaskStage.HumanReview;
        var next = Kind switch
        {
            TaskKind.Specification => "Approval starts task list drafting and review using project billing. ",
            TaskKind.TaskList => "Approval completes planning. No coding tasks will start automatically. ",
            _ => ""
        };
        Ask(TaskQuestionKind.Approval, next + $"Merge checked commit {LatestAttempt!.CommitSha} into " +
            $"{IntegrationRequest.Branch}? Reject with a comment to request changes.\n" +
            string.Join("\n", reasons.Select(reason => "- " + reason)));
    }

    public void QueueMerge()
    {
        Stage = TaskStage.Merge;
        Admitted = false;
        MergeQueuedAt ??= DateTimeOffset.UtcNow;
    }

    public string[] ApprovalReasons() =>
        [.. RequireApproval ? new[] { "Owner requested approval." } : Array.Empty<string>(),
         .. Classification?.ReviewReasons ?? [], .. LatestAttempt?.ReviewReasons ?? []];

    public void Ask(TaskQuestionKind kind, string prompt)
    {
        Questions.Add(new TaskQuestion { Kind = kind, Prompt = prompt, Sequence = Questions.Count });
        State = TaskState.WaitingForHuman;
        Admitted = false;
    }

    // The work must go beyond the given commit. A failed check travels with the attempts until a new verdict.
    public void NextAttempt(string sinceSha, string? checkFailure)
    {
        // The factory made this commit, so the author's clone has to take it in before building on it.
        if (LatestAttempt is { MergeOf: not null } merged && merged.CommitSha == sinceSha)
            checkFailure = TaskMessages.TakeIn(sinceSha) + checkFailure;
        Attempts.Add(new TaskAttempt
        {
            Number = (LatestAttempt?.Number ?? 0) + 1, SinceSha = sinceSha, CheckFailure = checkFailure
        });
        Stage = TaskStage.InProgress;
        MergeQueuedAt = null;
    }

    // A checked commit merged with newer accepted work. Nothing has judged the result, so it gets the checks and
    // the review again, without an agent. It is not the author's work and does not use up the limit.
    public void JudgeMerge(string mergeSha, string onto, Guid versionId, CheckVersions versions)
    {
        var previous = LatestAttempt!;
        Attempts.Add(new TaskAttempt
        {
            Number = previous.Number + 1, SinceSha = onto, MergeOf = previous.MergeOf ?? previous.CommitSha,
            CommitSha = mergeSha, VerificationVersionId = versionId,
            RequirementsVersion = versions.RequirementsVersion, CheckerVersion = versions.CheckerVersion
        });
        GrantedAttempts++;
        BaseSha = onto;
        Stage = TaskStage.Checks;
    }
}

// One commit and its judgement: what an agent run left, or a merge the factory made. A run has the attempt's ID.
internal sealed class TaskAttempt
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public Guid TaskId { get; init; }
    public required int Number { get; init; }
    public required string SinceSha { get; init; }
    public string? CheckFailure { get; init; }
    // The settings the agent was launched with.
    public Guid? ConfigurationVersionId { get; set; }
    public AuthorSelection? Selection { get; set; }
    public string[]? ReviewReasons { get; set; }
    // How the run ended. Null until then.
    public AgentRunState? RunState { get; set; }
    public string[] Problems { get; set; } = [];
    public string? CommitSha { get; set; }
    // Set when the factory made CommitSha by merging this commit of the author. No agent ran.
    public string? MergeOf { get; init; }
    // Names one judgement of the commit. A repeated judgement gets a new one.
    public Guid CheckId { get; set; } = Guid.CreateVersion7();
    public Guid? VerificationVersionId { get; set; }
    public string? RequirementsVersion { get; set; }
    public string? CheckerVersion { get; set; }
    public Verdict? Verdict { get; set; }
    public string? VerdictReason { get; set; }
    // A setup draft has no verification report, only this evidence file.
    public string? CheckEvidence { get; set; }
    public ReviewHistory? ReviewHistory { get; set; }
}

// Replaced as a unit under the task lock. Failed reviewer launches stay alongside the eventual verdict.
internal sealed record ReviewHistory(ReviewDetails[] Runs);

internal sealed class TaskQuestion
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public Guid TaskId { get; init; }
    public required int Sequence { get; init; }
    public required TaskQuestionKind Kind { get; init; }
    public required string Prompt { get; init; }
    public TaskAnswer? Answer { get; set; }
    public string? Comment { get; set; }
    public Guid? AnswerVersionId { get; set; }
    public DateTimeOffset? AnsweredAt { get; set; }
}
