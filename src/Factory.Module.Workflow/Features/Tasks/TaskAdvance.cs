using Factory.Infrastructure.Persistence;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Workflow.Features.Tasks;

// Does what a task needs next: the first check of the project, an agent's run or the check of its commit.
// Slow work runs outside any transaction. Each step first looks for what already happened, so it can be repeated.
internal sealed partial class TaskAdvance(WorkflowDbContext db, IProjectRegistry projects, ICommitCheck commits,
    IAgentRuns runs, ICandidateVerifier verifier, IIntegrationBranch integration)
{
    // Reserve capacity before leaving the transaction, including during baselines and between worker polls.
    // Existing work drains first if a restart lowered the limit. A human or quota pause releases its slot.
    public async Task<Guid[]> ScheduleAsync(int limit, CancellationToken token)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(limit);
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended('factory.admission', 0))", token);
        var active = await db.FactoryTasks.AsNoTracking()
            .Where(t => (t.State == TaskState.Active || t.State == TaskState.WaitingForReset) && t.Stage != TaskStage.Done)
            .OrderByDescending(t => t.Stage == TaskStage.Merge)
            .ThenBy(t => t.Stage == TaskStage.Merge ? t.MergeQueuedAt : t.CreatedAt).ThenBy(t => t.Id)
            .Select(t => new { t.Id, t.ProjectId, t.Admitted, t.Stage, t.State, t.Plan, t.Quota }).ToListAsync(token);
        var selected = active.Where(t => t.Admitted).Select(t => t.Id).ToList();
        // A project merges one commit at a time, including the checks and review of a combined commit. Moving the
        // branch meanwhile would waste them. A task waiting for a person or a quota does not hold the queue.
        var merging = active.Where(t => t.Admitted && t.Stage == TaskStage.Merge)
            .Select(t => t.ProjectId).ToHashSet();
        merging.UnionWith(await db.FactoryTasks.AsNoTracking().Where(t => t.State == TaskState.Active &&
                (t.Stage == TaskStage.Checks || t.Stage == TaskStage.AiReview) &&
                t.Attempts.OrderByDescending(a => a.Number).First().MergeOf != null)
            .Select(t => t.ProjectId).ToListAsync(token));
        var planned = active.Where(t => t.Plan != null).Select(t => t.ProjectId).Distinct().ToArray();
        var done = new HashSet<(Guid Project, string Key)>();
        if (selected.Count < limit && planned.Length != 0)
        {
            var completed = await BuildPlan.Completed(db).Where(t => planned.Contains(t.ProjectId))
                .Select(t => new { t.ProjectId, t.PlanKey }).ToListAsync(token);
            foreach (var item in completed)
                done.Add((item.ProjectId, item.PlanKey!));
        }
        foreach (var task in active.Where(t => !t.Admitted))
        {
            if (selected.Count >= limit)
                break;
            if (task.Stage == TaskStage.Merge && !merging.Add(task.ProjectId))
                continue;
            if (task.State == TaskState.WaitingForReset && !(task.Quota?.ResetsAt <= DateTimeOffset.UtcNow))
                continue;
            if (task.Stage == TaskStage.ToDo &&
                task.Plan?.DependsOn.Any(key => !done.Contains((task.ProjectId, key))) == true)
                continue;
            var admitted = await db.FactoryTasks.Where(t => t.Id == task.Id && t.State == task.State &&
                    t.Stage == task.Stage && !t.Admitted)
                .ExecuteUpdateAsync(set => set.SetProperty(t => t.Admitted, true)
                    .SetProperty(t => t.State, TaskState.Active), token);
            if (admitted == 1)
                selected.Add(task.Id);
        }
        await transaction.CommitAsync(token);
        return [.. selected];
    }

    public async Task AdvanceAsync(Guid taskId, CancellationToken token)
    {
        await using var claim = await PostgresSessionLock.TryAcquireAsync(db, $"factory.task.{taskId:N}", token);
        if (claim == null)
            return;
        var task = await db.FactoryTasks.AsNoTracking().Include(t => t.Attempts).AsSplitQuery()
            .SingleAsync(t => t.Id == taskId, token);
        if (task.State != TaskState.Active || !task.Admitted)
            return;

        switch (task.Stage)
        {
            case TaskStage.ToDo when task.Kind == TaskKind.FinalCheck:
                await PrepareFinalAsync(task, token);
                break;
            case TaskStage.ToDo:
                await CheckProjectAsync(task, token);
                break;
            case TaskStage.Classify:
                await ClassifyAsync(task, token);
                break;
            case TaskStage.InProgress:
                await StartAttemptAsync(task, token);
                break;
            case TaskStage.Checks when task.Kind == TaskKind.Setup:
                await CheckDraftAsync(task, token);
                break;
            case TaskStage.Checks when task.Kind == TaskKind.Holdout:
                await ReviewHoldoutAsync(task, token);
                break;
            case TaskStage.Checks:
                await CheckCommitAsync(task, token);
                break;
            case TaskStage.AiReview:
                await StartReviewAsync(task, token);
                break;
            case TaskStage.Merge:
                await MergeAsync(task, token);
                break;
        }
    }

    // Checks that fail before any work mean the project or its settings are wrong. No agent is paid to find out.
    private async Task CheckProjectAsync(FactoryTask task, CancellationToken token)
    {
        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        if (current?.Settings.Source is not { } source ||
            task.Kind == TaskKind.Code && source.Checks.Count == 0 && task.Plan?.Skeleton != true)
        {
            await AskAsync(task.Id, TaskStage.ToDo, TaskQuestionKind.Project, TaskMessages.NoProject, token);
            return;
        }

        // Drafting needs only a readable base. The coding task runs the project's baseline before implementation.
        var drafting = task.Kind != TaskKind.Code || task.Plan?.Skeleton == true;
        var commands = drafting ? new CheckCommands(null, ["exit 0"], Timeout(source)) : Commands(source);
        // Accepted work counts from the first check on. A setup drafts the commands of the project as its owner has it.
        var start = new StartPoint(source.Repository, source.Base);
        if (task.Kind != TaskKind.Setup)
        {
            await using var repository = await PostgresSessionLock.TryAcquireAsync(db,
                IntegrationRequest.RepositoryLock(task.ProjectId), token);
            if (repository == null)
                return;
            start = await integration.StartAsync(Integration(task, source), token);
        }
        if (start.Problem != null)
        {
            await AskAsync(task.Id, TaskStage.ToDo, TaskQuestionKind.Baseline, start.Problem, token);
            return;
        }
        var report = await commits.CheckAsync(new CommitCheckRequest(task.ProjectId, current.VersionId,
            start.Repository, start.Revision, commands, task.DataDirectory), token);
        if (task.Plan != null && report.CommitSha != null &&
            !await ContainsPlanAsync(task, report.CommitSha, token))
        {
            await AskAsync(task.Id, TaskStage.ToDo, TaskQuestionKind.Baseline,
                "Restore the approved plan and required merges on the integration branch, then retry.", token);
            return;
        }
        await ChangeAsync(task.Id, TaskStage.ToDo, locked =>
        {
            locked.BaselineEvidence = report.EvidencePath;
            if (report.Result.Verdict == Verdict.Passed)
            {
                locked.BaseSha = report.CommitSha!;
                locked.Classification ??= ClassificationRules.Rate(locked.Kind, locked.Text, null);
                if (locked.Classification.Source == "Rules" &&
                    current.Settings.Agent is { Models.AskModel: true } agent)
                {
                    var small = agent.Models.Low;
                    locked.Classification = locked.Classification with
                    {
                        Classifier = new(Guid.CreateVersion7(), current.VersionId, agent.Name, small.Model, small.Effort)
                    };
                    locked.Stage = TaskStage.Classify;
                }
                else
                    locked.NextAttempt(locked.BaseSha, null);
            }
            else
                locked.Ask(TaskQuestionKind.Baseline,
                    drafting ? SetupMessages.NoBase(report) : TaskMessages.BaselineFailed(report));
        }, token);
    }

    private async Task ClassifyAsync(FactoryTask task, CancellationToken token)
    {
        var classifier = task.Classification!.Classifier!;
        if (await runs.GetAsync(classifier.RunId, token) != null)
            return; // Execution will deliver the result, including after a restart.
        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        if (current?.Settings.Source is not { } source || current.VersionId != classifier.VersionId)
        {
            // Never launch an obsolete model or billing route.
            await ChangeAsync(task.Id, TaskStage.Classify, locked =>
            {
                locked.Classification = locked.Classification! with { Classifier = null };
                locked.Stage = TaskStage.ToDo;
            }, token);
            return;
        }
        try
        {
            await runs.StartAsync(new AgentRunRequest(classifier.RunId, task.ProjectId, current.VersionId,
                classifier.Agent, classifier.Model,
                current.Settings.Billing == BillingMode.Api ? AgentBilling.ApiKey : AgentBilling.Subscription,
                TimeSpan.FromMinutes(current.Settings.Agent!.TimeLimitMinutes), source.Repository, task.BaseSha!,
                null, Timeout(source), ClassificationRules.Brief(task.Text), task.DataDirectory, task.Id,
                ReplyOnly: true, Effort: classifier.Effort), token);
        }
        catch (ArgumentException)
        {
            await ChangeAsync(task.Id, TaskStage.Classify, locked => ClassificationRules.Complete(locked, null), token);
            return;
        }
        if (await db.FactoryTasks.AnyAsync(t => t.Id == task.Id && t.State == TaskState.Cancelled, token))
            await runs.RequestStopAsync(classifier.RunId, token);
    }

    private async Task StartAttemptAsync(FactoryTask task, CancellationToken token)
    {
        var attempt = task.LatestAttempt!;
        // An existing run is running, or its end is on its way as an event.
        if (attempt.RunState != null || await runs.GetAsync(attempt.Id, token) != null)
            return;

        // Current settings at every launch.
        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        if (current?.Settings.Source is not { } source ||
            task.Kind == TaskKind.Code && source.Checks.Count == 0 && task.Plan?.Skeleton != true)
        {
            await AskAsync(task.Id, TaskStage.InProgress, TaskQuestionKind.Project, TaskMessages.NoProject, token);
            return;
        }
        if (attempt.Number > current.Settings.AttemptLimit + task.GrantedAttempts)
        {
            await AskAsync(task.Id, TaskStage.InProgress, TaskQuestionKind.AttemptLimit,
                TaskMessages.LimitReached(attempt.Number - 1), token);
            return;
        }

        if (SubscriptionQuota.Author(task, current.Settings) is not { } agent)
        {
            await AskAsync(task.Id, TaskStage.InProgress, TaskQuestionKind.Project,
                "The selected subscription is no longer authorized. Restore permission and retry, or stop.", token);
            return;
        }
        var selection = ClassificationRules.Select(task, agent);
        if (!await ChangeAsync(task.Id, TaskStage.InProgress, locked =>
            {
                locked.LatestAttempt!.ConfigurationVersionId = current.VersionId;
                locked.LatestAttempt.Selection = selection;
            }, token))
            return;

        var previous = task.Attempts.SingleOrDefault(a => a.Number == attempt.Number - 1);
        var brief = task.Kind switch
        {
            TaskKind.Setup => SetupMessages.Brief(task),
            TaskKind.Holdout => TaskMessages.HoldoutBrief(task.Text) + (task.Plan == null ? "" :
                "\nFor each check copy a complete criterion line including its ID and · separator as requirement. " +
                "Cover every automatable criterion. The skeleton has not been built yet."),
            TaskKind.Specification or TaskKind.TaskList => Planning.Assignment(task, agent),
            TaskKind.Code when task.Plan != null => "Implement only the assigned task and criteria below. " +
                "Do not read other tasks or change the planning documents. Commit your changes.\n\n" + task.Text,
            _ => task.Text
        };
        var assignment = TaskMessages.Assignment(brief, attempt, previous, task.Kind == TaskKind.Holdout);
        try
        {
            await runs.StartAsync(new AgentRunRequest(attempt.Id, task.ProjectId, current.VersionId, agent.Name,
                selection.Model,
                current.Settings.Billing == BillingMode.Api ? AgentBilling.ApiKey : AgentBilling.Subscription,
                TimeSpan.FromMinutes(agent.TimeLimitMinutes), source.Repository, task.BaseSha!,
                task.Kind == TaskKind.Code && task.Plan?.Skeleton != true ? source.Setup : null, Timeout(source), assignment,
                task.DataDirectory, task.Id, attempt.SinceSha, ReplyOnly: task.Kind == TaskKind.Holdout,
                Effort: selection.Effort), token);
        }
        catch (ArgumentException error)
        {
            await AskAsync(task.Id, TaskStage.InProgress, TaskQuestionKind.Run,
                $"The agent could not be started. {error.Message} Retry, or stop the task?", token);
            return;
        }

        // A cancel that arrived before the run was recorded found nothing to stop.
        if (await db.FactoryTasks.AnyAsync(t => t.Id == task.Id && t.State == TaskState.Cancelled, token))
            await runs.RequestStopAsync(attempt.Id, token);
    }

    private async Task StartReviewAsync(FactoryTask task, CancellationToken token)
    {
        var attempt = task.LatestAttempt!;
        var review = attempt.ReviewHistory?.Runs.LastOrDefault();
        if (review?.Outcome == ReviewOutcome.Pending && await runs.GetAsync(review.RunId, token) != null)
            return; // A follower or the durable completion event will finish this run.

        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        var author = await runs.GetAsync(task.AuthorAttempt!.Id, token);
        if (current == null || SubscriptionQuota.Author(task, current.Settings) is not { Review: not null } agent ||
            author == null ||
            author.Agent != agent.Name || attempt.Verdict != Verdict.Passed ||
            (attempt.MergeOf ?? attempt.CommitSha) != author.CommitSha)
        {
            await AskAsync(task.Id, TaskStage.AiReview, TaskQuestionKind.Review,
                "The author or review settings changed. Restore the settings and retry, or stop?", token);
            return;
        }
        if (review?.Outcome != ReviewOutcome.Pending || review.VersionId != current.VersionId)
        {
            var selected = review?.Outcome == ReviewOutcome.QuotaExhausted ? task.Quota?.ResumeWith : null;
            // With one provider the selected name is the reviewer itself, not a stand-in for it.
            var fallback = selected == agent.Name && agent.Review.Agent != agent.Name;
            if (fallback && (agent.Review.FallbackModel == null || agent.Review.FallbackModel == author.Model) ||
                !fallback && selected != null && selected != agent.Review.Agent)
            {
                await AskAsync(task.Id, TaskStage.AiReview, TaskQuestionKind.Review,
                    "The selected review subscription changed. Restore it and retry, or stop?", token);
                return;
            }
            if (!await ChangeAsync(task.Id, TaskStage.AiReview,
                locked => review = ReviewFlow.Schedule(locked, current, fallback), token))
                return;
        }
        try
        {
            await runs.StartAsync(new AgentRunRequest(review!.RunId, task.ProjectId, review.VersionId,
                review.Agent, review.Model,
                current.Settings.Billing == BillingMode.Api ? AgentBilling.ApiKey : AgentBilling.Subscription,
                TimeSpan.FromMinutes(agent.TimeLimitMinutes), author.CandidateRepository, review.CommitSha,
                null, Timeout(current.Settings.Source!), ReviewFlow.Brief(task, review), task.DataDirectory,
                task.Id, ReplyOnly: true), token);
        }
        catch (ArgumentException)
        {
            // An unregistered provider has no run and will send no completion event.
            await ChangeAsync(task.Id, TaskStage.AiReview,
                locked => ReviewFlow.Complete(locked, review!, null, author, current), token);
            return;
        }
        if (await db.FactoryTasks.AnyAsync(t => t.Id == task.Id && t.State == TaskState.Cancelled, token))
            await runs.RequestStopAsync(review.RunId, token);
    }

    private async Task CheckCommitAsync(FactoryTask task, CancellationToken token)
    {
        var attempt = task.LatestAttempt!;
        if (await verifier.FindAsync(attempt.CheckId, token) != null)
            return; // The verdict is on its way as an event.

        // The commands of the version recorded with the commit. A later edit does not change how it is judged.
        var pinned = await projects.GetVersionAsync(task.ProjectId, attempt.VerificationVersionId!.Value, token);
        var source = pinned?.Settings.Source
            ?? throw new InvalidOperationException("The recorded settings have no project commands.");
        if (task.Kind == TaskKind.FinalCheck)
        {
            await VerifyFinalAsync(task, attempt, source, token);
            return;
        }
        var run = await runs.GetAsync(task.AuthorAttempt!.Id, token)
            ?? throw new InvalidOperationException("The attempt has no run.");
        var commands = Commands(source);
        if (task.Plan?.Skeleton == true && source.Checks.Count == 0)
        {
            var draft = await SkeletonCommandsAsync(task, run.CandidateRepository, token);
            if (draft == null)
                return;
            commands = new(draft.Setup, draft.Checks, Timeout(source));
        }
        var reasons = await ClassificationRules.InspectAsync(run.CandidateRepository, task.BaseSha!,
            attempt.CommitSha!, token);
        if (!await ChangeAsync(task.Id, TaskStage.Checks, locked =>
            {
                locked.Classification ??= ClassificationRules.Rate(locked.Kind, locked.Text, null);
                locked.LatestAttempt!.ReviewReasons = reasons;
            }, token))
            return;
        PlanningInputs? plan = task.Kind switch
        {
            TaskKind.Specification => new(task.BaseSha!),
            TaskKind.TaskList => new(task.BaseSha!, await db.FactoryTasks
                .Where(t => t.ProjectId == task.ProjectId && t.Kind == TaskKind.Specification && t.Stage == TaskStage.Done)
                .Select(t => t.MergedSha).SingleAsync(token), await AskedForVerdictsAsync(task, run.Agent, token)),
            _ => null
        };
        await verifier.VerifyCommitAsync(run.CandidateRepository, task.DataDirectory,
            new VerificationRequest(task.ProjectId, task.Id, attempt.CheckId, attempt.VerificationVersionId.Value,
                attempt.CommitSha!, new(attempt.RequirementsVersion!, attempt.CheckerVersion!))
            {
                Commands = plan == null ? commands : null, HoldoutVersion = task.HoldoutVersion, Plan = plan,
                ApprovedListSha = task.Plan?.ListSha
            }, token);
    }

    // By the settings the author was briefed with. A backup author gets no default model and is not asked.
    private async Task<bool> AskedForVerdictsAsync(FactoryTask task, string author, CancellationToken token)
    {
        var briefed = await projects.GetVersionAsync(task.ProjectId,
            task.AuthorAttempt!.ConfigurationVersionId!.Value, token);
        return briefed?.Settings.Agent is { } agent && agent.Name == author && Planning.JudgedModel(agent) != null;
    }

    // Only a commit that passed everything gets here. The branch moves to it, or what the branch would hold is
    // judged first.
    private async Task MergeAsync(FactoryTask task, CancellationToken token)
    {
        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        if (current?.Settings.Source is not { } source)
        {
            await AskAsync(task.Id, TaskStage.Merge, TaskQuestionKind.Project, TaskMessages.NoProject, token);
            return;
        }
        // Only the queue head competes for the repository. Followers cannot starve it by winning the lock.
        var first = await db.FactoryTasks.Where(t => t.ProjectId == task.ProjectId && t.Admitted &&
                t.Stage == TaskStage.Merge && t.State == TaskState.Active)
            .OrderBy(t => t.MergeQueuedAt).ThenBy(t => t.Id).Select(t => t.Id).FirstOrDefaultAsync(token);
        if (first != task.Id)
            return;
        await using var repository = await PostgresSessionLock.TryAcquireAsync(db,
            IntegrationRequest.RepositoryLock(task.ProjectId), token);
        if (repository == null)
            return;
        var commit = task.LatestAttempt!.CommitSha!;
        var result = await integration.MergeAsync(Integration(task, source), commit, token);
        await ChangeAsync(task.Id, TaskStage.Merge, locked =>
        {
            switch (result.Outcome)
            {
                case MergeOutcome.Merged:
                    locked.MergedSha = commit;
                    locked.Stage = TaskStage.Done;
                    locked.Admitted = false;
                    // This insert and the specification's Done checkpoint commit together, including on recovery.
                    if (locked.Kind == TaskKind.Specification)
                        db.FactoryTasks.Add(Planning.Create(current, TaskKind.TaskList, locked.DataDirectory));
                    break;
                case MergeOutcome.Combined:
                    locked.JudgeMerge(result.Sha!, result.Onto!, current.VersionId,
                        locked.Versions());
                    break;
                case MergeOutcome.Conflict:
                    locked.BaseSha = result.Onto;
                    locked.NextAttempt(result.Onto!, TaskMessages.Conflict(result.Onto!));
                    break;
                default:
                    locked.Ask(TaskQuestionKind.Merge, result.Problem!);
                    break;
            }
        }, token);
    }

    private static IntegrationRequest Integration(FactoryTask task, ProjectSource source)
        => new(task.ProjectId, task.Id, source.Repository, source.Base, task.DataDirectory);

    // Review the actual bytes that would run. Nothing in the draft is executed before approval.
    private async Task ReviewHoldoutAsync(FactoryTask task, CancellationToken token)
    {
        var run = await runs.GetAsync(task.LatestAttempt!.Id, token);
        var suite = HoldoutSuite.Parse(run?.Message ?? "", task.Text);
        if (task.Plan != null && suite?.Checks.Any(c => !task.Plan.Criteria.Contains(c.Requirement)) == true)
            suite = null;
        var version = suite == null ? null : await suite.SaveAsync(task.DataDirectory, token);
        await ChangeAsync(task.Id, TaskStage.Checks, locked =>
        {
            if (version == null)
            {
                locked.LatestAttempt!.Verdict = Verdict.Failed;
                locked.LatestAttempt.VerdictReason = "DraftUnusable";
                locked.NextAttempt(locked.BaseSha!, "Invalid holdout draft. Follow the JSON format exactly and " +
                    "quote each requirement verbatim from the request.");
                return;
            }
            locked.Draft = version;
            locked.Stage = TaskStage.HumanReview;
            locked.Ask(TaskQuestionKind.Approval,
                $"Inspect the private checks at {HoldoutSuite.FileName(task.DataDirectory, version)} " +
                $"(SHA-256 {version}). They will run with your rights. " +
                (task.Plan == null ? "" : "Approval releases the planned coding tasks using project billing. ") +
                "Approve, Reject with a comment, or Stop.");
        }, token);
    }

    // The draft runs on the project's own base, so whatever else the agent changed cannot make it pass. A project
    // that fails one of its commands waits for the owner.
    private async Task CheckDraftAsync(FactoryTask task, CancellationToken token)
    {
        var attempt = task.LatestAttempt!;
        var versionId = attempt.VerificationVersionId!.Value;
        var pinned = await projects.GetVersionAsync(task.ProjectId, versionId, token);
        var source = pinned?.Settings.Source
            ?? throw new InvalidOperationException("The recorded settings have no repository.");
        var run = await runs.GetAsync(attempt.Id, token)
            ?? throw new InvalidOperationException("The attempt has no run.");

        var (draft, problem) = await SetupDraft.ReadAsync(run.CandidateRepository, attempt.CommitSha!, token);
        if (draft == null)
        {
            await ChangeAsync(task.Id, TaskStage.Checks, locked =>
            {
                var judged = locked.LatestAttempt!;
                judged.Verdict = Verdict.Failed;
                judged.VerdictReason = "DraftUnusable";
                locked.NextAttempt(judged.CommitSha!, SetupMessages.Unusable(problem!));
            }, token);
            return;
        }

        // The latest base, so that a fix the owner made since the last check counts.
        var report = await commits.CheckAsync(new CommitCheckRequest(task.ProjectId, versionId, source.Repository,
            source.Base, new CheckCommands(draft.Setup, [.. draft.Commands()], Timeout(source)) { RunAll = true },
            task.DataDirectory), token);

        var results = (report.Result.Steps ?? []).Skip(draft.Setup == null ? 0 : 1).ToList();
        var passing = results.Where(r => r.Succeeded).Select(r => r.Command).ToList();
        await ChangeAsync(task.Id, TaskStage.Checks, locked =>
        {
            var judged = locked.LatestAttempt!;
            judged.Verdict = report.Result.Verdict;
            judged.VerdictReason = report.Result.Reason;
            judged.CheckEvidence = report.EvidencePath;
            // Every failure goes to the owner. An agent told of one could make it pass by leaving the check out.
            if (report.Result.Verdict == Verdict.Inconclusive && report.Result.Reason != "NoChecks")
                locked.Ask(TaskQuestionKind.Check, $"The drafted commands could not be run ({report.Result.Reason}). " +
                    $"Evidence: {report.EvidencePath}. Retry, or stop the task?");
            else if (report.Result.Verdict == Verdict.Inconclusive)
                locked.Ask(TaskQuestionKind.Setup, SetupMessages.NothingToCheck(draft, report, locked.BaseSha!));
            else
            {
                var passed = report.Result.Verdict == Verdict.Passed;
                locked.Draft = (draft with
                {
                    Checks = passing,
                    Failing = draft.Failing?.Where(f => !passing.Contains(f.Command)).ToList()
                }).ToJson();
                locked.Ask(passed ? TaskQuestionKind.Approval : TaskQuestionKind.Failing,
                    passed ? SetupMessages.Proposal(report, draft, locked.BaseSha!)
                        : SetupMessages.Failing(report, draft, locked.BaseSha!, passing.Count > 0));
                locked.Stage = TaskStage.HumanReview;
            }
        }, token);
    }

    private static CheckCommands Commands(ProjectSource source)
        => new(source.Setup, source.Checks, Timeout(source));

    private static TimeSpan Timeout(ProjectSource source) => TimeSpan.FromMinutes(source.CommandTimeoutMinutes);

    private Task<bool> AskAsync(Guid taskId, TaskStage stage, TaskQuestionKind kind, string prompt,
        CancellationToken token)
        => ChangeAsync(taskId, stage, task => task.Ask(kind, prompt), token);

    // A short decision. False when the task was cancelled or has moved on while we worked.
    private async Task<bool> ChangeAsync(Guid taskId, TaskStage stage, Action<FactoryTask> change,
        CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var task = await db.LockFactoryTaskAsync(taskId, token);
        if (task is not { State: TaskState.Active } || task.Stage != stage)
            return false;
        change(task);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return true;
    }
}
