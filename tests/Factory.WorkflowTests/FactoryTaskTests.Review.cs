using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Factory.Module.Execution.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Factory.Infrastructure.Local.LocalRepository;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    private async Task<Guid> ReviewedProjectAsync(bool reverse = false, bool unavailable = false, int roundLimit = 3)
    {
        var response = await http.PostAsJsonAsync("projects", new
        {
            name = "review", repository = Source, @base = "main", checks = new[] { Check },
            agent = reverse ? "codex" : "claude-code", model = "writer",
            review = new
            {
                agent = reverse ? "claude-code" : "codex",
                model = unavailable ? "offline-unavailable" : "reader", fallbackModel = "alternate", roundLimit
            }
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
    }

    private Task<TaskDetails> SettleAsync(Guid id) =>
        WaitAsync(id, t => t.Stage == TaskStage.Done || t.State == TaskState.WaitingForHuman);

    [PostgresFact]
    public async Task Review_blocks_a_passing_extra_change_and_only_blockers_reach_the_author()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(), """
            first: write requested.txt ok
            first: write unrequested.txt planted
            retry: git rm -q unrequested.txt
            commit work
            """);
        var task = await SettleAsync(id);
        Assert.Equal(TaskStage.Done, task.Stage);
        Assert.Equal(["Passed", "Passed"], task.Attempts.Select(a => a.Verdict));
        var first = task.Attempts[0];
        var second = task.Attempts[1];
        var rejected = Assert.Single(first.Reviews);
        var accepted = Assert.Single(second.Reviews);
        Assert.Equal(ReviewOutcome.ChangesRequested, rejected.Outcome);
        Assert.Equal(ReviewOutcome.Accepted, accepted.Outcome);
        Assert.Equal("codex", accepted.Agent);
        Assert.Equal(2, accepted.Round);
        Assert.Equal(task.CommitSha, accepted.CommitSha);
        Assert.Equal(first.CommitSha, rejected.CommitSha);
        Assert.False(Assert.Single(accepted.Comments!).Blocking);
        var retry = await AssignmentAsync(second);
        Assert.Contains("Remove the unrequested file.", retry);
        Assert.DoesNotContain("Consider a clearer name.", retry);
        var directory = Path.Combine(Data, "runs", rejected.RunId.ToString("N"));
        Assert.Equal(first.CommitSha, await GitAsync(Path.Combine(directory, "work"), default, "rev-parse", "HEAD"));
        var brief = await File.ReadAllTextAsync(Path.Combine(directory, "stdin"));
        Assert.Contains(task.Text, brief);
        Assert.DoesNotContain("Done.", brief);
        Assert.DoesNotContain("Earlier attempts", brief);
        Assert.False(File.Exists(Path.Combine(Data, "runs", accepted.RunId.ToString("N"), "work", "unrequested.txt")));
    }

    [PostgresFact]
    public async Task Review_disagreement_after_three_rounds_requires_one_human_decision()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(reverse: true), "write unrequested.txt extra\ncommit work");
        var task = await SettleAsync(id);
        Assert.Equal(TaskQuestionKind.Disagreement, task.Question!.Kind);
        Assert.Contains("Author: Done.", task.Question.Prompt);
        Assert.Contains("Unexpected scope.", task.Question.Prompt);
        Assert.Equal(3, task.Attempts.Count);
        Assert.All(task.Attempts, a => Assert.Equal("claude-code", Assert.Single(a.Reviews).Agent));
        Assert.Null(task.CommitSha);
        await StopControllerAsync();
        await StartControllerAsync();
        var question = task.Question.QuestionId;
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, question, TaskAnswer.Retry)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await AnswerAsync(id, question, TaskAnswer.Approve)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, question, TaskAnswer.Approve)).StatusCode);
        var done = await WaitAsync(id, t => t.Stage == TaskStage.Done);
        Assert.Equal(task.Attempts[^1].CommitSha, done.CommitSha);
    }

    [PostgresFact]
    public async Task Review_fallback_is_visible_and_never_runs_on_a_failed_check()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(unavailable: true), """
            first: write app.txt broken
            retry: git rm -q app.txt
            retry: write fixed.txt ok
            commit work
            """);
        var task = await SettleAsync(id);
        Assert.Equal(TaskStage.Done, task.Stage);
        Assert.Empty(task.Attempts[0].Reviews);
        var reviews = task.Attempts[1].Reviews;
        Assert.Equal([ReviewOutcome.Unavailable, ReviewOutcome.Accepted], reviews.Select(r => r.Outcome));
        Assert.True(reviews[1].Fallback);
        Assert.Equal(("claude-code", "alternate", 1), (reviews[1].Agent, reviews[1].Model, reviews[1].Round));
    }

    [PostgresFact]
    public async Task Invalid_review_waits_and_retry_keeps_the_same_commit()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(), "write invalid-review.txt x\ncommit work");
        var task = await SettleAsync(id);
        Assert.Equal(TaskQuestionKind.Review, task.Question!.Kind);
        Assert.Null(task.CommitSha);
        Assert.Equal(HttpStatusCode.Conflict,
            (await AnswerAsync(id, task.Question.QuestionId, TaskAnswer.Approve)).StatusCode);
        await AnswerAsync(id, task.Question.QuestionId, TaskAnswer.Retry);
        var again = await SettleAsync(id);
        var attempt = Assert.Single(again.Attempts);
        Assert.Equal(2, attempt.Reviews.Count);
        Assert.All(attempt.Reviews, review =>
        {
            Assert.Equal(ReviewOutcome.Invalid, review.Outcome);
            Assert.Equal(attempt.CommitSha, review.CommitSha);
        });
    }

    [PostgresFact]
    public async Task Review_rejection_sends_the_owners_comment_and_checks_the_repair_again()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(roundLimit: 1), """
            first: write unrequested.txt planted
            retry: git rm -q unrequested.txt
            retry: write result.txt ok
            commit work
            """);
        var waiting = await SettleAsync(id);
        Assert.Equal(TaskQuestionKind.Disagreement, waiting.Question!.Kind);
        var response = await http.PostAsJsonAsync($"tasks/{id}/answers", new
        {
            waiting.Question.QuestionId, answer = "Reject", comment = "Keep only the result."
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var done = await SettleAsync(id);
        Assert.Equal(TaskStage.Done, done.Stage);
        Assert.Contains("Keep only the result.", await AssignmentAsync(done.Attempts[1]));
        Assert.Equal("Passed", done.Attempts[1].Verdict);
        Assert.Equal(ReviewOutcome.Accepted, Assert.Single(done.Attempts[1].Reviews).Outcome);
    }

    // The stdin file exists before the launch transaction commits. A restart in that window
    // tests an abandoned preparation instead of recovery of an identified running process.
    private async Task<Guid> WaitForRunningReviewerAsync(Guid taskId)
    {
        var task = await WaitAsync(taskId, t => t.Attempts is [{ Reviews.Count: 1 }]);
        var runId = task.Attempts[0].Reviews[0].RunId;
        await using var scope = controller!.Services.CreateAsyncScope();
        var runs = scope.ServiceProvider.GetRequiredService<IAgentRuns>();
        for (var wait = 0; wait < 300; wait++)
        {
            var report = await runs.GetAsync(runId);
            if (report is not null && report.State != AgentRunState.Preparing)
            {
                Assert.Equal(AgentRunState.Running, report.State);
                return runId;
            }
            await Task.Delay(100);
        }
        throw new TimeoutException($"Reviewer {runId} did not start.");
    }

    [PostgresFact]
    public async Task Review_cancellation_stops_the_reviewer_and_never_grants_acceptance()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(), "write slow-review.txt x\ncommit work");
        await WaitForRunningReviewerAsync(id);
        Assert.Equal(HttpStatusCode.OK, (await http.PostAsJsonAsync($"tasks/{id}/cancel", new { })).StatusCode);
        var cancelled = await WaitAsync(id, t => t.Attempts[0].Reviews[0].Outcome != ReviewOutcome.Pending);
        Assert.Equal(TaskState.Cancelled, cancelled.State);
        Assert.Null(cancelled.CommitSha);
        Assert.Equal(ReviewOutcome.Stopped, Assert.Single(cancelled.Attempts[0].Reviews).Outcome);
    }

    [PostgresFact]
    public async Task Review_resumes_after_restart_without_another_reviewer()
    {
        var id = await TaskAsync(await ReviewedProjectAsync(), "write slow-review.txt x\ncommit work");
        var runId = await WaitForRunningReviewerAsync(id);
        await StopControllerAsync();
        await StartControllerAsync();
        var done = await SettleAsync(id);
        Assert.Equal(TaskStage.Done, done.Stage);
        Assert.Equal(runId, Assert.Single(Assert.Single(done.Attempts).Reviews).RunId);
        Assert.Equal(2, await CountAsync("SELECT count(*) FROM execution.agent_runs"));
    }
}
