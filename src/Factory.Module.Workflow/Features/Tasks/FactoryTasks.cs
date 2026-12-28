using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Workflow.Features.Tasks;

// What a person does with tasks. What the factory does with them is in TaskAdvance and the event handlers.
internal sealed class FactoryTasks(WorkflowDbContext db, IProjectRegistry projects, IAgentRuns runs,
    ICandidateVerifier verifier, TaskAdvance advance) : IFactoryTasks
{
    public async Task<Guid> CreateAsync(Guid projectId, TaskKind kind, string text, string dataDirectory,
        CancellationToken token, Guid? holdoutTaskId, bool requireApproval, TaskRating? rating)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(dataDirectory);
        if (rating.HasValue && !Enum.IsDefined(rating.Value))
            throw new ArgumentException("Unknown task rating.", nameof(rating));
        if (requireApproval && kind != TaskKind.Code)
            throw new ArgumentException("Only coding tasks have an optional approval setting.");
        if (!Enum.IsDefined(kind))
            throw new ArgumentException("Unknown task kind.", nameof(kind));
        string? version = null;
        if (holdoutTaskId is Guid draftId)
        {
            var draft = await db.FactoryTasks.AsNoTracking().SingleOrDefaultAsync(t => t.Id == draftId, token);
            if (kind != TaskKind.Code || draft is not { Kind: TaskKind.Holdout, Stage: TaskStage.Done, Plan: null,
                    Draft: not null } || draft.ProjectId != projectId || text != "" && text != draft.Text)
                throw new ArgumentException("Use an approved holdout for this project and the same request.");
            text = draft.Text;
            version = draft.Draft;
            if (await HoldoutSuite.LoadAsync(dataDirectory, version, token) == null)
                throw new ArgumentException("The approved holdout is missing or changed.");
        }
        if (kind is TaskKind.Code or TaskKind.Holdout)
            ArgumentException.ThrowIfNullOrWhiteSpace(text);
        var current = await projects.GetCurrentAsync(projectId, token)
            ?? throw new KeyNotFoundException($"No active project with ID {projectId}.");
        if (current.Settings is not { Source: not null, Verification: VerificationProfile.ProjectCommandsV1 })
            throw new ArgumentException("The project needs a repository.", nameof(projectId));
        if (kind == TaskKind.FinalCheck)
            throw new ArgumentException("Only the factory can schedule the final check.");
        if (kind == TaskKind.CreateTasks)
        {
            if (!string.IsNullOrWhiteSpace(text) || rating.HasValue)
                throw new ArgumentException("Create tasks takes only the approved list.");
            return await BuildPlan.CreateAsync(db, verifier, current, dataDirectory, token);
        }
        if (kind is TaskKind.Specification or TaskKind.TaskList)
        {
            if (current.Settings.Source.Brief == null || !string.IsNullOrWhiteSpace(text) || rating.HasValue)
                throw new ArgumentException("Planning uses the registered project brief and a fixed High rating.");
            return await StartPlanningAsync(current, kind, dataDirectory, token);
        }
        if (kind == TaskKind.Code && current.Settings.Source.Brief != null &&
            !await db.FactoryTasks.AnyAsync(t => t.ProjectId == projectId && t.Kind == TaskKind.TaskList &&
                t.Stage == TaskStage.Done && t.MergedSha != null, token))
            throw new ArgumentException("Approve and merge the specification and task list before coding.");
        if (kind == TaskKind.Code && current.Settings.Source.Checks.Count == 0)
            throw new ArgumentException("The project has no check commands yet. Create a Setup task first.",
                nameof(projectId));
        if (kind == TaskKind.Code && await db.FactoryTasks.AnyAsync(t => t.ProjectId == projectId &&
            t.Kind == TaskKind.Holdout && t.PlanKey != null && t.Stage != TaskStage.Done, token))
            throw new ArgumentException("Approve the plan's private checks before coding.");

        var task = new FactoryTask
        {
            ProjectId = projectId, CreatedVersionId = current.VersionId, Kind = kind, Text = text,
            RequireApproval = requireApproval,
            Classification = ClassificationRules.Rate(kind, text, rating),
            DataDirectory = Path.GetFullPath(dataDirectory), HoldoutTaskId = holdoutTaskId, HoldoutVersion = version
        };
        db.FactoryTasks.Add(task);
        await db.SaveChangesAsync(token);
        db.ChangeTracker.Clear();
        return task.Id;
    }

    // One plan per new project. A stopped document may be started again. The normal list is queued by MergeAsync.
    private async Task<Guid> StartPlanningAsync(ProjectConfiguration project, TaskKind kind, string dataDirectory,
        CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var key = $"factory.plan.{project.ProjectId:N}";
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", token);
        var documents = await db.FactoryTasks.AsNoTracking().Where(t => t.ProjectId == project.ProjectId &&
            (t.Kind == TaskKind.Specification || t.Kind == TaskKind.TaskList) && t.State != TaskState.Cancelled)
            .Select(t => new { t.Kind, t.MergedSha }).ToListAsync(token);
        if (documents.Any(t => t.Kind == kind))
            throw new ArgumentException("This planning task already exists.");
        if (kind == TaskKind.TaskList && !documents.Any(t => t.Kind == TaskKind.Specification && t.MergedSha != null))
            throw new ArgumentException("Approve and merge the specification first.");
        var task = Planning.Create(project, kind, dataDirectory);
        db.FactoryTasks.Add(task);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        db.ChangeTracker.Clear();
        return task.Id;
    }

    public async Task<TaskDetails?> GetAsync(Guid taskId, CancellationToken token)
    {
        var task = await db.FactoryTasks.AsNoTracking().Include(t => t.Attempts).Include(t => t.Questions)
            .AsSplitQuery().SingleOrDefaultAsync(t => t.Id == taskId, token);
        if (task == null)
            return null;

        var attempts = new List<TaskAttemptDetails>();
        AgentRunReport? run = null;
        foreach (var attempt in task.Attempts.OrderBy(a => a.Number))
        {
            var current = await runs.GetAsync(attempt.Id, token);
            run = current ?? run;
            var report = await verifier.FindAsync(attempt.CheckId, token);
            attempts.Add(new(attempt.Id, attempt.Number, current?.State.ToString(), current?.Problems ?? [],
                attempt.CommitSha ?? current?.CommitSha, attempt.Verdict?.ToString(),
                attempt.VerdictReason, report?.EvidencePath ?? attempt.CheckEvidence,
                current?.Model, current?.CostUsd, current?.InputTokens, current?.OutputTokens,
                current?.RunDirectory, current?.Agent, attempt.ReviewHistory?.Runs ?? [], attempt.MergeOf,
                attempt.SinceSha, report?.EvidenceSha256, attempt.Selection, attempt.ReviewReasons));
        }
        var question = task.OpenQuestion;
        var settings = question?.Kind == TaskQuestionKind.Quota
            ? (await projects.GetCurrentAsync(task.ProjectId, token))?.Settings : null;
        var prompt = question?.Prompt;
        if (question?.Kind == TaskQuestionKind.Quota && SubscriptionQuota.Alternative(task, settings) is { } alternative)
            prompt += $" You can switch to {alternative} for this task.";
        return new(task.Id, task.ProjectId, task.Kind, task.Text, task.Stage, task.State, task.CreatedAt,
            task.BaseSha, task.BaselineEvidence,
            task.Stage == TaskStage.Done ? task.LatestAttempt?.CommitSha : null,
            task.Kind == TaskKind.FinalCheck ? BuildPlan.Repository(task) :
                task.Kind == TaskKind.Holdout ? null : run?.CandidateRepository,
            task.Kind == TaskKind.FinalCheck ? IntegrationRequest.Branch : $"factory/{task.Id:N}",
            question == null ? null : new(question.Id, question.Kind, prompt!, Answers(task, question, settings)), attempts,
            task.HoldoutTaskId, task.Kind == TaskKind.Holdout ? task.Draft : task.HoldoutVersion,
            task.MergedSha == null ? null : IntegrationRequest.Branch, task.ApprovalReasons().Length > 0,
            task.Classification, task.PlanKey, task.Plan, await BuildPlan.WaitingAsync(db, task, token),
            task.Quota, task.Admitted && task.State == TaskState.Active && task.Stage != TaskStage.Done);
    }

    public async Task<HoldoutSuite?> InspectDraftAsync(Guid taskId, Guid questionId, CancellationToken token)
    {
        var task = await db.FactoryTasks.AsNoTracking().Include(t => t.Questions)
            .SingleOrDefaultAsync(t => t.Id == taskId, token);
        if (task is not { Kind: TaskKind.Holdout, Draft: not null, OpenQuestion.Kind: TaskQuestionKind.Approval }
            || task.OpenQuestion.Id != questionId)
            return null;
        return await HoldoutSuite.LoadAsync(task.DataDirectory, task.Draft, token);
    }

    public async Task<IReadOnlyList<TaskSummary>> ListAsync(CancellationToken token)
    {
        var tasks = await db.FactoryTasks.AsNoTracking().OrderBy(t => t.CreatedAt).ThenBy(t => t.Id)
            .Select(t => new { t.Id, t.ProjectId, t.Kind, t.Text, t.Stage, t.State, t.CreatedAt, t.PlanKey, t.Admitted,
                Question = t.State == TaskState.WaitingForHuman
                    ? t.Questions.OrderByDescending(q => q.Sequence).Select(q => (Guid?)q.Id).FirstOrDefault() : null })
            .ToListAsync(token);
        return tasks.Select(t => new TaskSummary(t.Id, t.ProjectId, t.Kind, Title(t.Text), t.Stage, t.State,
            t.CreatedAt, t.PlanKey, t.Question, t.Admitted && t.State == TaskState.Active && t.Stage != TaskStage.Done)).ToList();
    }

    private static TaskAnswer[] Answers(FactoryTask task, TaskQuestion question, ProjectSettings? settings)
        => question.Kind switch
    {
        TaskQuestionKind.Quota => SubscriptionQuota.Answers(task, settings),
        TaskQuestionKind.Reset => [TaskAnswer.ResetConfirmed, TaskAnswer.Stop],
        TaskQuestionKind.FinalApproval => [TaskAnswer.Approve, TaskAnswer.Retry, TaskAnswer.Stop],
        TaskQuestionKind.Approval or TaskQuestionKind.Disagreement or TaskQuestionKind.Commands =>
            [TaskAnswer.Approve, TaskAnswer.Reject, TaskAnswer.Stop],
        TaskQuestionKind.Failing when SetupDraft.FromJson(task.Draft!).Checks.Count > 0 =>
            [TaskAnswer.Retry, TaskAnswer.Reject, TaskAnswer.DropFailing, TaskAnswer.Stop],
        TaskQuestionKind.Failing => [TaskAnswer.Retry, TaskAnswer.Reject, TaskAnswer.Stop],
        _ => [TaskAnswer.Retry, TaskAnswer.Stop]
    };

    public async Task<AnswerResult> AnswerAsync(Guid taskId, Guid questionId, TaskAnswer answer, string? comment,
        CancellationToken token)
    {
        if (!Enum.IsDefined(answer))
            throw new ArgumentOutOfRangeException(nameof(answer));
        comment = string.IsNullOrWhiteSpace(comment) ? null : comment.Trim();
        if (answer == TaskAnswer.Reject && comment == null)
            throw new ArgumentException("Say in a comment what to change.", nameof(comment));
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var task = await db.LockFactoryTaskAsync(taskId, token);
        var question = task?.Questions.SingleOrDefault(q => q.Id == questionId);
        if (task is null || question is null)
            return AnswerResult.QuestionNotFound;
        if (question.Answer != null || task.OpenQuestion != question)
            return AnswerResult.AlreadyResolved;
        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        if (!Answers(task, question, current?.Settings).Contains(answer))
            return AnswerResult.AnswerNotAllowed;
        if (current is null && answer != TaskAnswer.Stop)
            return AnswerResult.ProjectInactive;

        question.Answer = answer;
        question.Comment = comment;
        question.AnswerVersionId = current?.VersionId;
        question.AnsweredAt = DateTimeOffset.UtcNow;
        if (answer == TaskAnswer.Stop)
            task.State = TaskState.Cancelled;
        else if (question.Kind is TaskQuestionKind.Quota or TaskQuestionKind.Reset)
            SubscriptionQuota.Resume(task, answer, current!.Settings);
        else if (task.Kind == TaskKind.FinalCheck)
        {
            var attempt = task.LatestAttempt;
            if (answer == TaskAnswer.Approve && attempt?.Verdict == Verdict.Passed &&
                attempt.VerificationVersionId == current!.VersionId &&
                await verifier.FindAsync(attempt.CheckId, token) is { } report &&
                await verifier.EvidenceIntactAsync(report, token) &&
                await BuildPlan.TipAsync(task, token) == attempt.CommitSha)
                task.Stage = TaskStage.Done;
            else
                task.Stage = TaskStage.ToDo; // Retry, or stale evidence. Always judge the current branch anew.
            task.State = TaskState.Active;
        }
        else if (answer == TaskAnswer.Approve && question.Kind == TaskQuestionKind.Commands)
        {
            task.State = TaskState.Active;
            task.Stage = TaskStage.Checks;
        }
        else if (answer is TaskAnswer.Approve or TaskAnswer.DropFailing)
        {
            if (task.Kind is TaskKind.Code or TaskKind.Specification or TaskKind.TaskList)
            {
                if (task.LatestAttempt?.Verdict != Verdict.Passed)
                    throw new InvalidOperationException("Only a checked commit can be approved.");
                if (task.Plan?.Skeleton == true && task.Draft != null)
                    question.AnswerVersionId = await SaveSetupAsync(task, current!, token);
            }
            else if (task.Kind == TaskKind.Holdout)
            {
                if (await HoldoutSuite.LoadAsync(task.DataDirectory, task.Draft!, token) is not { } suite)
                    throw new ArgumentException("The proposed holdout is missing or changed. Reject to redraft.");
                if (task.Plan != null)
                    await BuildPlan.AttachAsync(db, task, suite, token);
            }
            else
                question.AnswerVersionId = await SaveSetupAsync(task, current!, token);
            task.State = TaskState.Active;
            if (task.Kind is TaskKind.Setup or TaskKind.Holdout)
                task.Stage = TaskStage.Done;
            else
                task.QueueMerge();
        }
        else
            Resume(task, question, answer, comment);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        db.ChangeTracker.Clear();
        return AnswerResult.Applied;
    }

    // The projects module saves apart from this task. If the controller dies in between, approving again finds
    // the same commands already saved and adds no version.
    private async Task<Guid> SaveSetupAsync(FactoryTask task, ProjectConfiguration current, CancellationToken token)
    {
        var drafted = SetupDraft.FromJson(task.Draft!);
        var tried = await projects.GetVersionAsync(task.ProjectId, task.LatestAttempt!.VerificationVersionId!.Value,
            token);
        if (current.Settings.Source is not { } source || source.Repository != tried!.Settings.Source!.Repository ||
            source.Base != tried.Settings.Source.Base)
            throw new ArgumentException(
                "The project's repository or base changed since these commands ran. Reject to draft them again.");
        var saved = await projects.UpdateSettingsAsync(task.ProjectId, current.VersionId, current.Settings with
        {
            Source = source with { Setup = drafted.Setup, Checks = drafted.Checks }
        }, token);
        return saved.VersionId;
    }

    private static void Resume(FactoryTask task, TaskQuestion question, TaskAnswer answer, string? comment)
    {
        var kind = question.Kind;
        task.State = TaskState.Active;
        var latest = task.LatestAttempt;
        if (answer == TaskAnswer.Reject || kind == TaskQuestionKind.Setup)
        {
            // A person asked for this attempt, so it does not use up the limit.
            task.Draft = null;
            task.GrantedAttempts++;
            if (task.Kind is TaskKind.Code or TaskKind.Specification or TaskKind.TaskList)
                task.NextAttempt(latest!.CommitSha!, $"The owner requested changes to {latest.CommitSha}: {comment}");
            else if (task.Kind == TaskKind.Holdout)
                task.NextAttempt(task.BaseSha!, $"The owner rejected the draft. Draft again. Owner feedback: {comment}");
            else
                task.NextAttempt(latest!.CommitSha!, SetupMessages.SentBack(comment, question.Prompt));
        }
        else if (kind == TaskQuestionKind.AttemptLimit)
            task.GrantedAttempts++;
        else if (kind is TaskQuestionKind.Check or TaskQuestionKind.Failing)
        {
            // The same commit is judged again, and the earlier report stays.
            latest!.CheckId = Guid.CreateVersion7();
            latest.Verdict = null;
            latest.VerdictReason = null;
            latest.CheckEvidence = null;
            task.Stage = TaskStage.Checks;
        }
        else if (task.Stage == TaskStage.InProgress && latest is { RunState: not null })
            // That run is over, so retrying means another one.
            task.NextAttempt(latest.SinceSha, latest.CheckFailure);
    }

    public async Task<bool> CancelAsync(Guid taskId, CancellationToken token)
    {
        Guid? runId;
        await using (var transaction = await db.Database.BeginTransactionAsync(token))
        {
            var task = await db.LockFactoryTaskAsync(taskId, token);
            // A merge takes a moment, and the branch may already have moved. A task still queued for one has no slot.
            if (task is null || task.Stage == TaskStage.Done || task.State == TaskState.Cancelled ||
                task is { Stage: TaskStage.Merge, State: TaskState.Active, Admitted: true })
                return false;
            task.State = TaskState.Cancelled;
            task.Admitted = false;
            var attempt = task.LatestAttempt;
            runId = task.Stage == TaskStage.Classify ? task.Classification?.Classifier?.RunId :
                task.Stage == TaskStage.AiReview ? attempt?.ReviewHistory?.Runs.LastOrDefault()?.RunId :
                attempt is { RunState: null } ? attempt.Id : null;
            await db.SaveChangesAsync(token);
            await transaction.CommitAsync(token);
        }
        db.ChangeTracker.Clear();
        if (runId.HasValue)
            await runs.RequestStopAsync(runId.Value, token);
        return true;
    }

    public Task<Guid[]> ScheduleAsync(int limit, CancellationToken token) => advance.ScheduleAsync(limit, token);

    public Task AdvanceAsync(Guid taskId, CancellationToken token) => advance.AdvanceAsync(taskId, token);

    private static string Title(string text)
    {
        var line = text.Trim().Split('\n')[0].Trim();
        return line.Length > 80 ? line[..80] + "..." : line;
    }
}
