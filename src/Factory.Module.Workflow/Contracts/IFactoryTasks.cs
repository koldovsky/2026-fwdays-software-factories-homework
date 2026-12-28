using Factory.Module.Verification.Contracts;

namespace Factory.Module.Workflow.Contracts;

// A written task taken to a verified commit: the project's checks pass on the unchanged project, an agent does
// the work, the factory judges the exact commit, and a failure goes back to an agent until a limit is reached.
public interface IFactoryTasks
{
    // Code can inherit the public request of an approved Holdout task. Setup accepts optional notes.
    // Specification and TaskList take their input from the project's registered brief.
    // CreateTasks materializes the approved list. Only the controller queues FinalCheck.
    // The data directory holds clones, private drafts, logs and evidence.
    Task<Guid> CreateAsync(Guid projectId, TaskKind kind, string text, string dataDirectory,
        CancellationToken token = default, Guid? holdoutTaskId = null, bool requireApproval = false,
        TaskRating? rating = null);

    Task<TaskDetails?> GetAsync(Guid taskId, CancellationToken token = default);

    Task<HoldoutSuite?> InspectDraftAsync(Guid taskId, Guid questionId, CancellationToken token = default);

    Task<IReadOnlyList<TaskSummary>> ListAsync(CancellationToken token = default);

    // A comment goes to the next attempt. Rejecting a draft needs one.
    Task<AnswerResult> AnswerAsync(Guid taskId, Guid questionId, TaskAnswer answer, string? comment = null,
        CancellationToken token = default);

    // Stops the task and any agent working on it. False when the task is unknown, done, already cancelled or being
    // merged. A task queued behind another merge can still be cancelled.
    Task<bool> CancelAsync(Guid taskId, CancellationToken token = default);

    // Admission survives a restart. Advance each returned task in its own scope.
    Task<Guid[]> ScheduleAsync(int limit, CancellationToken token = default);
    Task AdvanceAsync(Guid taskId, CancellationToken token = default);
}

// Setup drafts project commands. Holdout drafts private checks for one public request.
public enum TaskKind { Code, Setup, Holdout, Specification, TaskList, CreateTasks, FinalCheck }

// Code and planning documents pass through Merge before Done. Drafts finish directly after approval.
public enum TaskStage { ToDo, InProgress, Checks, AiReview, HumanReview, Merge, Done, Classify }

public enum TaskRating { Low, Medium, High }
public sealed record TaskClassification(TaskRating Rating, string Source, string[] ReviewReasons,
    ClassifierRun? Classifier = null);
public sealed record ClassifierRun(Guid RunId, Guid VersionId, string Agent, string Model, string Effort,
    string Outcome = "Pending", decimal? CostUsd = null, long? InputTokens = null, long? OutputTokens = null);
// Source says why this model, where the project has a default development model. Null elsewhere.
public sealed record AuthorSelection(TaskRating Rating, string? Model, string? Effort, int FailedChecks,
    string? Source = null);

public enum TaskState { Active, WaitingForHuman, Cancelled, WaitingForReset }

// Approval and Disagreement take Approve or Reject. Failing takes Retry, Reject or DropFailing, which saves only
// the commands that passed. Commands asks before testing a skeleton. FinalApproval allows Approve or Retry.
// Quota offers waiting or an authorized switch. Reset takes confirmation. Stop answers any question.
public enum TaskAnswer { Retry, Stop, Approve, Reject, DropFailing, WaitForReset, SwitchProvider, ResetConfirmed }

// Why a task waits. Baseline: the checks fail before any work. Check: a commit could not be judged.
// Run: an attempt cannot start or was stopped. Project: the project's settings cannot be used.
// Approval: a draft or checked code awaits the owner. Failing: the project fails a drafted command.
// Setup: the agent found no command that could be a check.
// Review: no valid verdict. Disagreement: the last permitted round still has blocking comments.
// Merge: the commit cannot go onto the integration branch until the owner does something.
public enum TaskQuestionKind { Baseline, AttemptLimit, Check, Run, Project, Approval, Setup, Failing, Review, Disagreement, Merge, Commands, FinalApproval, Quota, Reset }

public sealed record SubscriptionCheckpoint(string Agent, DateTimeOffset? ResetsAt, string? ResumeWith = null,
    string? Author = null);

// Keys refer to the approved list. Reserved controller keys start with '$', outside the architect's ID alphabet.
// ModelObjection is why the architect rejected the default development model for this task.
public sealed record PlanStep(string ListSha, string[] DependsOn, string[] Criteria, TaskRating? Risk = null,
    bool Skeleton = false, string? ModelObjection = null);

public sealed record TaskSummary(Guid TaskId, Guid ProjectId, TaskKind Kind, string Title, TaskStage Stage,
    TaskState State, DateTimeOffset CreatedAt, string? PlanKey = null, Guid? QuestionId = null, bool Admitted = false);

// Holdout has no candidate. On a completed Code task CommitSha is the verified commit, and MergedInto names the
// branch of CandidateRepository that holds it.
public sealed record TaskDetails(Guid TaskId, Guid ProjectId, TaskKind Kind, string Text, TaskStage Stage,
    TaskState State, DateTimeOffset CreatedAt, string? BaseSha, string? BaselineEvidence, string? CommitSha,
    string? CandidateRepository, string Branch, TaskQuestionDetails? Question,
    IReadOnlyList<TaskAttemptDetails> Attempts, Guid? HoldoutTaskId = null, string? HoldoutVersion = null,
    string? MergedInto = null, bool RequireApproval = false, TaskClassification? Classification = null,
    string? PlanKey = null, PlanStep? Plan = null, string[]? WaitingFor = null,
    SubscriptionCheckpoint? Quota = null, bool Admitted = false);

public sealed record TaskQuestionDetails(Guid QuestionId, TaskQuestionKind Kind, string Prompt,
    IReadOnlyList<TaskAnswer> Answers);

// RunState is null until the attempt's agent run exists. CostUsd is the agent's own estimate. MergeOf marks a merge
// the factory made of that commit, which has no run.
public sealed record TaskAttemptDetails(Guid RunId, int Number, string? RunState, IReadOnlyList<string> Problems,
    string? CommitSha, string? Verdict, string? VerdictReason, string? EvidencePath, string? Model, decimal? CostUsd,
    long? InputTokens, long? OutputTokens, string? RunDirectory, string? Agent, IReadOnlyList<ReviewDetails> Reviews,
    string? MergeOf = null, string? SinceSha = null, string? EvidenceSha256 = null,
    AuthorSelection? Selection = null, string[]? ReviewReasons = null);

public enum ReviewOutcome { Pending, Accepted, ChangesRequested, Unavailable, Invalid, Stopped, QuotaExhausted }
public sealed record ReviewComment(bool Blocking, string Text);
public sealed record ReviewDetails(Guid RunId, Guid VersionId, int Round, string CommitSha, string Agent,
    string? Model, bool Fallback, ReviewOutcome Outcome, string? Summary = null, ReviewComment[]? Comments = null,
    decimal? CostUsd = null, long? InputTokens = null, long? OutputTokens = null);
