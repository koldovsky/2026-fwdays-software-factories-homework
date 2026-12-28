using Factory.Infrastructure.Messaging;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;

namespace Factory.Module.Workflow.Features.Tasks;

// An attempt's run ended. Git decided whether the work is finished, so only a finished one goes to the checks.
internal sealed class AgentRunEndedHandler(IProjectRegistry projects, IAgentRuns runs)
    : IEventHandler<AgentRunEnded, WorkflowDbContext>
{
    public async Task HandleAsync(WorkflowDbContext db, AgentRunEnded message, EventEnvelope envelope,
        CancellationToken cancellationToken)
    {
        if (envelope.Context.TaskId is not Guid taskId)
            return;
        var task = await db.LockFactoryTaskAsync(taskId, cancellationToken);
        if (task is { Stage: TaskStage.Classify, Classification.Classifier: { Outcome: "Pending" } classifier }
            && classifier.RunId == message.RunId)
        {
            var rating = await runs.GetAsync(message.RunId, cancellationToken);
            ClassificationRules.Complete(task, rating);
            // The local rating stands. Do not spend another call on the exhausted subscription to start writing.
            if (task.State == TaskState.Active && rating?.State == AgentRunState.QuotaExhausted)
                SubscriptionQuota.Refused(task, rating, (await projects.GetCurrentAsync(task.ProjectId, cancellationToken))?.Settings);
            return;
        }
        if (task is { Stage: TaskStage.AiReview, LatestAttempt: { } checkedAttempt } &&
            checkedAttempt.ReviewHistory?.Runs.LastOrDefault() is { Outcome: ReviewOutcome.Pending } review &&
            review.RunId == message.RunId)
        {
            var reviewer = await runs.GetAsync(message.RunId, cancellationToken)
                ?? throw new InvalidOperationException("The reviewer run is missing.");
            var author = await runs.GetAsync(task.AuthorAttempt!.Id, cancellationToken)
                ?? throw new InvalidOperationException("The checked writer run is missing.");
            ReviewFlow.Complete(task, review, reviewer, author,
                await projects.GetCurrentAsync(task.ProjectId, cancellationToken));
            return;
        }
        var attempt = task?.Attempts.SingleOrDefault(a => a.Id == message.RunId);
        if (task is null || attempt is not { RunState: null })
            return;

        var report = await runs.GetAsync(message.RunId, cancellationToken)
            ?? throw new InvalidOperationException("The ended run is missing.");
        attempt.RunState = report.State;
        attempt.Problems = [.. report.Problems];
        attempt.CommitSha = report.CommitSha;
        if (task.State != TaskState.Active || task.Stage != TaskStage.InProgress || task.LatestAttempt != attempt)
            return;

        switch (report.State)
        {
            case AgentRunState.Finished:
                var current = await projects.GetCurrentAsync(task.ProjectId, cancellationToken);
                if (current?.Settings.Source is not { } source ||
                    task.Kind == TaskKind.Code && source.Checks.Count == 0 && task.Plan?.Skeleton != true)
                {
                    task.Ask(TaskQuestionKind.Project, TaskMessages.NoProject);
                    break;
                }
                // The commit, the settings and both versions are fixed here, before anything judges it.
                var versions = task.Versions();
                attempt.VerificationVersionId = current.VersionId;
                attempt.RequirementsVersion = versions.RequirementsVersion;
                attempt.CheckerVersion = versions.CheckerVersion;
                task.Stage = TaskStage.Checks;
                break;
            case AgentRunState.QuotaExhausted:
                var project = await projects.GetCurrentAsync(task.ProjectId, cancellationToken);
                SubscriptionQuota.Refused(task, report, project?.Settings);
                break;
            case AgentRunState.Stopped:
                task.Ask(TaskQuestionKind.Run,
                    "The agent's run was stopped outside the task. Retry with another attempt, or stop the task?");
                break;
            default:
                // Unfinished, failed, out of time or lost: the next attempt continues in the same clone.
                task.NextAttempt(attempt.SinceSha, attempt.CheckFailure);
                break;
        }
    }
}

internal sealed class TaskCheckedHandler(ICandidateVerifier verifier, IProjectRegistry projects)
    : IEventHandler<CandidateChecked, WorkflowDbContext>
{
    public async Task HandleAsync(WorkflowDbContext db, CandidateChecked message, EventEnvelope envelope,
        CancellationToken cancellationToken)
    {
        var context = envelope.Context;
        if (context.TaskId is not Guid taskId)
            return;
        var task = await db.LockFactoryTaskAsync(taskId, cancellationToken);
        if (task is not { State: TaskState.Active, Stage: TaskStage.Checks } ||
            task.LatestAttempt is not { } attempt || attempt.CheckId != context.AttemptId)
            return;

        var report = await verifier.FindAsync(attempt.CheckId, cancellationToken);
        if (report is null || report.TaskId != taskId || report.ProjectId != task.ProjectId ||
            report.CandidateSha != attempt.CommitSha || message.CandidateSha != attempt.CommitSha ||
            report.ConfigurationVersionId != attempt.VerificationVersionId ||
            message.RequirementsVersion != attempt.RequirementsVersion ||
            message.CheckerVersion != attempt.CheckerVersion ||
            report.RequirementsVersion != attempt.RequirementsVersion ||
            report.CheckerVersion != attempt.CheckerVersion || report.Verdict != message.Verdict)
            throw new InvalidOperationException("Verdict does not match the recorded commit and report.");

        attempt.Verdict = report.Verdict;
        attempt.VerdictReason = report.Reason;
        if (report.Verdict == Verdict.Inconclusive || !await verifier.EvidenceIntactAsync(report, cancellationToken))
            task.Ask(TaskQuestionKind.Check,
                $"Commit {attempt.CommitSha} could not be judged ({report.Reason}). Evidence: {report.EvidencePath}. " +
                "Retry the check, or stop the task?");
        else if (task.Kind == TaskKind.FinalCheck)
        {
            task.Stage = TaskStage.HumanReview;
            if (report.Verdict == Verdict.Passed)
                task.Ask(TaskQuestionKind.FinalApproval,
                    $"Project commands and approved private checks passed on {attempt.CommitSha}. " +
                    "Inspect the combined diff and results. Approve this local result, retry after a repair task, or stop.");
            else
                task.Ask(TaskQuestionKind.Check, $"The combined project failed on {attempt.CommitSha} " +
                    $"({report.Reason}). Inspect Checks, merge a repair task and retry, or stop.");
        }
        else if (report.Verdict == Verdict.Passed)
        {
            var current = await projects.GetCurrentAsync(task.ProjectId, cancellationToken);
            if (current == null)
                task.Ask(TaskQuestionKind.Check, "Project unavailable. Restore the project and retry, or stop?");
            else if (current.Settings.Agent?.Review == null && task.Kind == TaskKind.Code)
                task.ReadyToMerge();
            else
                task.Stage = TaskStage.AiReview;
        }
        else if (task.Kind is TaskKind.Specification or TaskKind.TaskList)
            task.NextAttempt(attempt.CommitSha!, $"Document check failed on {attempt.CommitSha}. " +
                $"{report.Reason} Commit a correction on top of it.");
        else if (report.Reason == "HoldoutFailed")
        {
            var requirement = await verifier.ReadFailedRequirementAsync(report, cancellationToken);
            if (task.HoldoutVersion == null || string.IsNullOrWhiteSpace(requirement) ||
                !task.Text.Contains(requirement, StringComparison.Ordinal))
                task.Ask(TaskQuestionKind.Check, "Holdout evidence could not be verified. Retry or stop?");
            else
                task.NextAttempt(attempt.CommitSha!,
                    $"Commit {attempt.CommitSha} failed this requirement: {requirement}\nCommit a fix on top of it.");
        }
        else
        {
            var failure = await verifier.ReadFailureAsync(report, cancellationToken);
            task.NextAttempt(attempt.CommitSha!,
                TaskMessages.CheckFailed(attempt.CommitSha!, failure, report.Reason));
        }
    }
}
