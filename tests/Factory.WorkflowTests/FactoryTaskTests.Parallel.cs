using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Xunit;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    [PostgresFact]
    public async Task Parallel_three_run_across_restart_and_the_fourth_waits_then_merges_are_rechecked()
    {
        Directory.CreateDirectory(Replay);
        var project = await ProjectAsync(attemptLimit: 1);
        var ids = new List<Guid>();
        foreach (var name in new[] { "a", "b", "c", "d" })
            ids.Add(await TaskAsync(project, $"gate {name}\nwrite {name}.txt {name}\ncommit {name}"));

        var running = await Task.WhenAll(ids.Take(3).Select(id =>
            WaitAsync(id, task => task.Attempts is [{ RunState: "Running" }])));
        Assert.All(running, task => Assert.True(task.Admitted));
        Assert.False((await GetAsync(ids[3])).Admitted);
        await StopControllerAsync();
        await StartControllerAsync();
        await File.WriteAllTextAsync(Path.Combine(Replay, "a"), "");
        var first = await WaitAsync(ids[0], Done);
        var fourth = await WaitAsync(ids[3], task => task.Attempts is [{ RunState: "Running" }]);
        Assert.Equal(first.CommitSha, fourth.BaseSha);
        Assert.Equal(4, await CountAsync("SELECT count(*) FROM execution.agent_runs"));

        foreach (var name in new[] { "b", "c", "d" })
            await File.WriteAllTextAsync(Path.Combine(Replay, name), "");
        var rest = await Task.WhenAll(ids.Skip(1).Select(SettleAsync));
        Assert.All(rest, task =>
        {
            Assert.True(Done(task), task.Question?.Prompt);
            Assert.All(task.Attempts, a => Assert.Equal("Passed", a.Verdict));
            Assert.Equal(task.CommitSha, task.Attempts.Last().CommitSha);
        });
        foreach (var stale in rest.Take(2))
        {
            Assert.True(stale.Attempts.Count >= 2);
            Assert.Equal(stale.Attempts[0].CommitSha, stale.Attempts.Last().MergeOf);
            Assert.NotEqual(stale.Attempts[0].EvidencePath, stale.Attempts.Last().EvidencePath);
        }
        var tip = await BranchAsync(first);
        var last = Assert.Single(rest, task => task.CommitSha == tip);
        foreach (var name in new[] { "a", "b", "c", "d" })
            Assert.Equal(name, await ShowAsync(last, name + ".txt"));
        Assert.Equal(4, await CountAsync("SELECT count(*) FROM execution.agent_runs"));
    }

    [PostgresFact]
    public async Task Parallel_merge_queue_holds_while_a_combined_commit_is_judged()
    {
        Directory.CreateDirectory(Replay);
        var project = await ReviewedProjectAsync();
        var first = await TaskAsync(project, "gate a\nwrite a.txt a\ncommit a");
        var second = await TaskAsync(project, "gate b\nwrite hold-review.txt a.txt\ncommit b");
        var third = await TaskAsync(project, "gate c\nwrite c.txt c\ncommit c");
        var fourth = await TaskAsync(project, "gate d\nwrite d.txt d\ncommit d");
        // The second must start before anything is merged, so that its first review is not held.
        await Task.WhenAll(new[] { first, second, third }.Select(id =>
            WaitAsync(id, t => t.Attempts is [{ RunState: "Running" }])));
        await File.WriteAllTextAsync(Path.Combine(Replay, "a"), "");
        await WaitAsync(first, Done);
        await File.WriteAllTextAsync(Path.Combine(Replay, "b"), "");
        await WaitAsync(second, t => t.Attempts is [_, { Reviews.Count: 1 }]);
        await File.WriteAllTextAsync(Path.Combine(Replay, "c"), "");
        await File.WriteAllTextAsync(Path.Combine(Replay, "d"), "");
        var queued = await WaitAsync(third, t => t.Stage == TaskStage.Merge);
        await WaitAsync(fourth, t => t.Stage == TaskStage.Merge);

        // Long enough for several polls. Neither follower may combine with a branch that is about to move.
        await Task.Delay(3000);
        queued = await GetAsync(third);
        Assert.Equal((TaskStage.Merge, false), (queued.Stage, queued.Admitted));
        Assert.Single(queued.Attempts);
        Assert.Equal(HttpStatusCode.OK, (await http.PostAsJsonAsync($"tasks/{fourth}/cancel", new { })).StatusCode);

        await File.WriteAllTextAsync(Path.Combine(Replay, "review"), "");
        var done = await WaitAsync(third, Done);
        var overtaken = await WaitAsync(second, Done);
        // One combination each: none was judged against a branch that moved during the judgement.
        Assert.Equal(2, overtaken.Attempts.Count);
        Assert.Equal(2, done.Attempts.Count);
        Assert.Equal(overtaken.CommitSha, done.Attempts.Last().SinceSha);
        Assert.Equal(done.CommitSha, await BranchAsync(done));
        Assert.Equal(TaskState.Cancelled, (await GetAsync(fourth)).State);
    }

    private async Task<Guid> SubscriptionAsync(string policy, bool backup = false, bool review = false,
        string agent = "claude-code", string reviewer = "reader")
    {
        var response = await http.PostAsJsonAsync("projects", new
        {
            name = "subscriptions", repository = Source, @base = "main", checks = new[] { Check }, agent,
            model = "primary", attemptLimit = 1, onQuotaExhaustion = policy,
            backup = backup ? new { name = "codex", model = "second" } : null,
            review = review ? new { agent = "codex", model = reviewer, fallbackModel = "other" } : null
        });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
    }

    private const string Interrupted = "first: write draft.txt saved\nfirst: quota\ncommit complete";

    [PostgresFact]
    public async Task Subscription_duplicate_switch_after_restart_continues_the_clone_and_keeps_review_independent()
    {
        var id = await TaskAsync(await SubscriptionAsync("AskHuman", backup: true, review: true), Interrupted);
        var paused = await WaitAsync(id, Waiting);
        var question = paused.Question!;
        Assert.Equal(TaskQuestionKind.Quota, question.Kind);
        Assert.Equal(question.QuestionId, Assert.Single(await ListAsync()).QuestionId);
        Assert.Contains(TaskAnswer.SwitchProvider, question.Answers);
        Assert.Null(Assert.Single(paused.Attempts).Verdict);
        await StopControllerAsync();
        await StartControllerAsync();
        Assert.Equal(question.QuestionId, (await GetAsync(id)).Question!.QuestionId);
        var responses = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ =>
            AnswerAsync(id, question.QuestionId, TaskAnswer.SwitchProvider)));
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Conflict);

        var done = await SettleAsync(id);
        Assert.True(Done(done), done.Question?.Prompt);
        Assert.Equal(["QuotaExhausted", "Finished"], done.Attempts.Select(a => a.RunState));
        var resumed = done.Attempts.Last();
        Assert.Equal(("codex", "second"), (resumed.Agent, resumed.Model));
        Assert.Equal("claude-code", Assert.Single(resumed.Reviews).Agent);
        Assert.Equal("saved", await ShowAsync(done, "draft.txt"));
    }

    [PostgresFact]
    public async Task Subscription_wait_releases_capacity_and_resumes_once_at_the_reported_reset()
    {
        await StopControllerAsync();
        await StartControllerAsync(limit: 1);
        var project = await SubscriptionAsync("WaitForReset");
        var id = await TaskAsync(project, "first: quota 12\nwrite done.txt x\ncommit done");
        var paused = await WaitAsync(id, task => task.State == TaskState.WaitingForReset);
        Assert.False(paused.Admitted);
        Assert.True(paused.Quota!.ResetsAt > DateTimeOffset.UtcNow);
        await StopControllerAsync();
        await StartControllerAsync(limit: 1);
        var other = await TaskAsync(project, "write other.txt y\ncommit other");
        await WaitAsync(other, task => task.Admitted);
        Assert.Null((await GetAsync(id)).Attempts.Last().RunState);
        var done = await SettleAsync(id);
        Assert.True(Done(done), done.Question?.Prompt);
        Assert.True(DateTimeOffset.UtcNow >= paused.Quota.ResetsAt);
        Assert.Equal(2, done.Attempts.Count(a => a.RunState != null));
    }

    [PostgresFact]
    public async Task Subscription_without_reset_time_needs_confirmation_and_reviewer_is_not_a_backup_author()
    {
        var project = await SubscriptionAsync("SwitchProvider", review: true);
        var id = await TaskAsync(project, Interrupted);
        var first = (await WaitAsync(id, Waiting)).Question!;
        Assert.DoesNotContain(TaskAnswer.SwitchProvider, first.Answers);
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, first.QuestionId, TaskAnswer.SwitchProvider)).StatusCode);
        await AnswerAsync(id, first.QuestionId, TaskAnswer.WaitForReset);
        var reset = (await GetAsync(id)).Question!;
        Assert.Equal(TaskQuestionKind.Reset, reset.Kind);
        await AnswerAsync(id, reset.QuestionId, TaskAnswer.ResetConfirmed);
        var done = await SettleAsync(id);
        Assert.True(Done(done), done.Question?.Prompt);
        Assert.Equal("claude-code", done.Attempts.Last().Agent);
    }

    [PostgresFact]
    public async Task Subscription_stop_and_automatic_switch_apply_only_to_refusals()
    {
        var stopped = await TaskAsync(await SubscriptionAsync("Stop", agent: "codex"), Interrupted);
        var cancelled = await WaitAsync(stopped, task => task.State == TaskState.Cancelled);
        Assert.Equal("QuotaExhausted", Assert.Single(cancelled.Attempts).RunState);
        var project = await SubscriptionAsync("SwitchProvider", backup: true);
        var done = await SettleAsync(await TaskAsync(project, Interrupted));
        Assert.True(Done(done), done.Question?.Prompt);
        Assert.Equal("codex", done.Attempts.Last().Agent);
        var failed = await WaitAsync(await TaskAsync(project, "fail"), Waiting);
        Assert.Equal(TaskQuestionKind.AttemptLimit, failed.Question!.Kind);
        Assert.Null(failed.Quota);
    }

    [PostgresFact]
    public async Task Subscription_revoked_while_question_is_open_refuses_stale_switch()
    {
        var project = await SubscriptionAsync("AskHuman", backup: true);
        var id = await TaskAsync(project, Interrupted);
        var question = (await WaitAsync(id, Waiting)).Question!;
        var versionId = (await http.GetFromJsonAsync<JsonElement>("projects"))[0].GetProperty("versionId").GetGuid();
        (await http.PostAsJsonAsync($"projects/{project}/quota", new { versionId, onQuotaExhaustion = "AskHuman" }))
            .EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, question.QuestionId, TaskAnswer.SwitchProvider)).StatusCode);
        Assert.DoesNotContain(TaskAnswer.SwitchProvider, (await GetAsync(id)).Question!.Answers);
    }

    [PostgresFact]
    public async Task Subscription_revoked_after_answer_blocks_the_queued_launch()
    {
        await StopControllerAsync();
        await StartControllerAsync(limit: 1);
        var project = await SubscriptionAsync("AskHuman", backup: true);
        var id = await TaskAsync(project, Interrupted);
        var question = (await WaitAsync(id, Waiting)).Question!;
        var other = await TaskAsync(project, "wait 60000");
        await WaitAsync(other, t => t.Attempts is [{ RunState: "Running" }]);
        (await AnswerAsync(id, question.QuestionId, TaskAnswer.SwitchProvider)).EnsureSuccessStatusCode();
        Assert.False((await GetAsync(id)).Admitted);
        var versionId = (await http.GetFromJsonAsync<JsonElement>("projects"))[0].GetProperty("versionId").GetGuid();
        (await http.PostAsJsonAsync($"projects/{project}/quota", new { versionId, onQuotaExhaustion = "AskHuman" }))
            .EnsureSuccessStatusCode();
        (await http.PostAsJsonAsync($"tasks/{other}/cancel", new { })).EnsureSuccessStatusCode();
        var blocked = await WaitAsync(id, Waiting);
        Assert.Equal(TaskQuestionKind.Project, blocked.Question!.Kind);
        Assert.Null(blocked.Attempts.Last().RunState);
        Assert.Equal(0, await CountAsync("SELECT count(*) FROM execution.agent_runs WHERE agent = 'codex'"));
        await WaitAsync(other, t => t.Attempts is [{ RunState: "Stopped" }]);
    }

    [PostgresFact]
    public async Task Subscription_reviewer_switch_uses_only_the_configured_distinct_fallback()
    {
        var project = await SubscriptionAsync("SwitchProvider", review: true, reviewer: "offline-quota");
        var task = await SettleAsync(await TaskAsync(project, "write file.txt ok\ncommit ok"));
        Assert.True(Done(task), task.Question?.Prompt);
        var reviews = Assert.Single(task.Attempts).Reviews;
        Assert.Equal([ReviewOutcome.QuotaExhausted, ReviewOutcome.Accepted], reviews.Select(r => r.Outcome));
        Assert.Equal("other", reviews.Last().Model);
        Assert.True(reviews.Last().Fallback);
    }
}
