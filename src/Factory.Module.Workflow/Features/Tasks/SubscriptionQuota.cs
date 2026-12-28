using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;

namespace Factory.Module.Workflow.Features.Tasks;

// A refusal ends a run, never judges the work. The next writer inherits the clone and the original repair brief.
internal static class SubscriptionQuota
{
    // Resolve the task's subscription again from current permissions at launch. Never copy a primary model
    // to the backup. If that provider normally reviews, the original author provider reviews instead.
    public static AgentSettings? Author(FactoryTask task, ProjectSettings settings)
    {
        var primary = settings.Agent ?? new AgentSettings();
        if (task.Quota == null)
            return primary;
        if (settings.Billing != BillingMode.Subscription)
            return null;
        if (task.Quota.Author == primary.Name)
            return primary;
        if (primary.Backup is not { } backup || backup.Name != task.Quota.Author)
            return null;
        var review = primary.Review;
        if (review?.Agent == backup.Name)
            review = new(primary.Name, primary.Model, RoundLimit: review.RoundLimit);
        else if (review != null)
            review = review with { FallbackModel = null };
        return new(backup.Name, backup.Model, backup.TimeLimitMinutes, review);
    }

    public static string? Alternative(FactoryTask task, ProjectSettings? settings)
    {
        if (settings is not { Billing: BillingMode.Subscription, Agent: { } primary } ||
            Author(task, settings) is not { } author)
            return null;
        var exhausted = task.Quota!.Agent;
        if (task.Stage == TaskStage.AiReview)
        {
            // Only a separately configured, different model may review on the author's own provider. A project
            // with one provider has nowhere else to go.
            if (author.Review is not { } review || review.Agent == author.Name)
                return null;
            if (exhausted == author.Name)
                return review.Agent;
            if (exhausted == review.Agent && review.FallbackModel is { } model &&
                model != task.AuthorAttempt?.Selection?.Model)
                return author.Name;
            return null;
        }
        return exhausted == primary.Name ? primary.Backup?.Name : primary.Name;
    }

    public static TaskAnswer[] Answers(FactoryTask task, ProjectSettings? settings) =>
        Alternative(task, settings) == null ? [TaskAnswer.WaitForReset, TaskAnswer.Stop] :
            [TaskAnswer.WaitForReset, TaskAnswer.SwitchProvider, TaskAnswer.Stop];

    public static void Refused(FactoryTask task, AgentRunReport run, ProjectSettings? settings)
    {
        var reviewing = task.Stage == TaskStage.AiReview;
        var author = reviewing ? task.Quota?.Author ?? settings?.Agent?.Name : run.Agent;
        var switched = task.Quota is { ResumeWith: { } last } previous && last != previous.Agent && last == run.Agent;
        // Refusing again with the same expired reset must not cause unbounded retries. The first
        // delivery may itself be late after a controller restart.
        var resetAt = run.Quota?.ResetsAt;
        if (task.Quota?.Agent == run.Agent && resetAt <= task.Quota.ResetsAt && resetAt <= DateTimeOffset.UtcNow)
            resetAt = null;
        task.Quota = new(run.Agent, resetAt, Author: author);
        var alternative = Alternative(task, settings);
        switch (settings?.OnQuotaExhaustion)
        {
            case QuotaPolicy.Stop:
                task.State = TaskState.Cancelled;
                task.Admitted = false;
                break;
            case QuotaPolicy.WaitForReset:
                Resume(task, TaskAnswer.WaitForReset, settings);
                break;
            case QuotaPolicy.SwitchProvider when alternative != null && !switched:
                Resume(task, TaskAnswer.SwitchProvider, settings);
                break;
            default:
                var reset = task.Quota.ResetsAt is { } at ? $" Reset at {at:u}." : " No reset time reported.";
                task.Ask(TaskQuestionKind.Quota, $"{run.Agent} exhausted its subscription.{reset}");
                break;
        }
    }

    public static void Resume(FactoryTask task, TaskAnswer answer, ProjectSettings settings)
    {
        var checkpoint = task.Quota!;
        if (answer == TaskAnswer.WaitForReset && checkpoint.ResetsAt == null)
        {
            task.Ask(TaskQuestionKind.Reset,
                $"Confirm when the {checkpoint.Agent} subscription is available again, or stop.");
            return;
        }
        var agent = answer == TaskAnswer.SwitchProvider ? Alternative(task, settings)! : checkpoint.Agent;
        task.Quota = checkpoint with
        {
            ResumeWith = agent, Author = task.Stage == TaskStage.AiReview ? checkpoint.Author : agent
        };
        task.State = TaskState.Active;
        if (answer == TaskAnswer.WaitForReset && checkpoint.ResetsAt > DateTimeOffset.UtcNow)
        {
            task.Admitted = false;
            task.State = TaskState.WaitingForReset;
        }
        if (task.Stage == TaskStage.InProgress && task.LatestAttempt is { RunState: AgentRunState.QuotaExhausted } last)
        {
            task.GrantedAttempts++;
            task.NextAttempt(last.SinceSha, last.CheckFailure);
        }
    }
}
