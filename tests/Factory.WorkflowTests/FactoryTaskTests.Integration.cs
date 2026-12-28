using System.Net;
using System.Net.Http.Json;
using Factory.Module.Execution.Contracts;
using Factory.Module.Workflow.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Factory.Tests;
using Xunit;
using static Factory.Infrastructure.Local.LocalRepository;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    private const string Integration = "factory/work-in-progress";

    [PostgresFact]
    public async Task The_next_task_builds_on_accepted_work()
    {
        var project = await ProjectAsync();
        var first = await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        Assert.Equal(Integration, first.MergedInto);
        Assert.Equal(first.CommitSha, await BranchAsync(first));

        var second = await WaitAsync(await TaskAsync(project, "write b.txt two\ncommit b"), Done);

        Assert.Equal(first.CommitSha, second.BaseSha);
        Assert.Equal("one", await ShowAsync(second, "a.txt"));
        Assert.Equal(second.CommitSha, await BranchAsync(second));
        // The agent's clone holds the accepted work and its own branch, but no other task's branch.
        var clone = Path.Combine(Data, "tasks", second.TaskId.ToString("N"), "work");
        Assert.DoesNotContain(first.TaskId.ToString("N"),
            await GitAsync(clone, default, "for-each-ref", "--format=%(refname)"));
        await AssertSourceUntouchedAsync();
    }

    [PostgresFact]
    public async Task Rejected_work_leaves_the_branch_untouched()
    {
        var project = await ProjectAsync(attemptLimit: 1);
        var accepted = await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);

        var id = await TaskAsync(project, "write app.txt broken\ncommit broken");
        var rejected = await WaitAsync(id, Waiting);

        // The second attempt is recorded and waits for the owner. No agent runs it.
        Assert.Equal(["Failed", null], rejected.Attempts.Select(a => a.Verdict));
        Assert.Null(rejected.MergedInto);
        Assert.Equal(accepted.CommitSha, await BranchAsync(accepted));
        await AnswerAsync(id, rejected.Question!.QuestionId, TaskAnswer.Stop);
        Assert.Equal(accepted.CommitSha, await BranchAsync(accepted));
    }

    [PostgresFact]
    public async Task Work_accepted_meanwhile_is_merged_and_checked_again_without_an_agent()
    {
        var project = await ProjectAsync();
        var (id, other) = await OvertakenAsync(project, "first: wait 60000\nwrite a.txt x\ncommit a",
            "write b.txt y\ncommit b");

        var task = await WaitAsync(id, Done);

        Assert.Equal(["Stopped", "Finished", null], task.Attempts.Select(a => a.RunState));
        var authored = task.Attempts[1];
        var merged = task.Attempts[2];
        Assert.Equal(authored.CommitSha, merged.MergeOf);
        Assert.Equal(("Passed", "Passed"), (authored.Verdict, merged.Verdict));
        Assert.NotEqual(authored.EvidencePath, merged.EvidencePath);
        Assert.Equal(merged.CommitSha, task.CommitSha);
        Assert.Equal(other.CommitSha, task.BaseSha);
        Assert.Equal("x", await ShowAsync(task, "a.txt"));
        Assert.Equal("y", await ShowAsync(task, "b.txt"));
        Assert.Equal(task.CommitSha, await BranchAsync(task));
        Assert.Equal(3, await CountAsync("SELECT count(*) FROM execution.agent_runs"));
    }

    [PostgresFact]
    public async Task A_conflict_goes_back_to_the_author()
    {
        var project = await ProjectAsync();
        var (id, other) = await OvertakenAsync(project,
            "first: wait 60000\nmerge\nwrite shared.txt from-a\ncommit a", "write shared.txt from-b\ncommit b");

        var task = await WaitAsync(id, Done);

        Assert.Equal([null, "Passed", "Passed"], task.Attempts.Select(a => a.Verdict));
        Assert.All(task.Attempts, a => Assert.Null(a.MergeOf));
        Assert.Contains($"git merge {other.CommitSha}", await AssignmentAsync(task.Attempts[2]));
        Assert.Equal("from-b\nfrom-a", await ShowAsync(task, "shared.txt"));
        Assert.Equal(task.CommitSha, await BranchAsync(task));
    }

    [PostgresFact]
    public async Task Changes_that_pass_alone_and_fail_together_go_back_to_the_author()
    {
        // Fails only when both files are committed.
        var project = await ProjectAsync(check: "git ls-files --error-unmatch a.txt b.txt && exit 1 || exit 0");
        var (id, other) = await OvertakenAsync(project,
            "first: wait 60000\nmerge\nwrite a.txt x\nmerged: git rm -q b.txt\ncommit a", "write b.txt y\ncommit b");

        var task = await WaitAsync(id, Done);

        Assert.Equal([null, "Passed", "Failed", "Passed"], task.Attempts.Select(a => a.Verdict));
        var combined = task.Attempts[2].CommitSha!;
        Assert.Contains($"git merge {combined}", await AssignmentAsync(task.Attempts[3]));
        await GitAsync(task.CandidateRepository!, default, "merge-base", "--is-ancestor", combined, task.CommitSha!);
        Assert.Equal(task.CommitSha, await BranchAsync(other));
    }

    [PostgresFact]
    public async Task An_approval_does_not_cover_the_merged_commit()
    {
        var project = await ReviewedProjectAsync(roundLimit: 1);
        var id = await TaskAsync(project, "write unrequested.txt planted\ncommit work");
        var blocked = await SettleAsync(id);
        Assert.Equal(TaskQuestionKind.Disagreement, blocked.Question!.Kind);
        var other = await SettleAsync(await TaskAsync(project, "write b.txt ok\ncommit b"));
        Assert.Equal(TaskStage.Done, other.Stage);

        await AnswerAsync(id, blocked.Question.QuestionId, TaskAnswer.Approve);
        var again = await WaitAsync(id, t => Waiting(t) && t.Question!.QuestionId != blocked.Question.QuestionId);

        // The owner approved one commit. What would go onto the branch is another, checked and reviewed anew.
        Assert.Equal(TaskQuestionKind.Disagreement, again.Question!.Kind);
        var merged = again.Attempts[1];
        Assert.Equal(("Passed", again.Attempts[0].CommitSha), (merged.Verdict, merged.MergeOf));
        var review = Assert.Single(merged.Reviews);
        Assert.Equal(merged.CommitSha, review.CommitSha);
        Assert.Contains($"against base {other.CommitSha}",
            await File.ReadAllTextAsync(Path.Combine(Data, "runs", review.RunId.ToString("N"), "stdin")));
        Assert.Equal(other.CommitSha, await BranchAsync(other));

        await AnswerAsync(id, again.Question.QuestionId, TaskAnswer.Approve);
        var done = await WaitAsync(id, Done);
        Assert.Equal(merged.CommitSha, done.CommitSha);
        Assert.Equal(merged.CommitSha, await BranchAsync(done));
    }

    [PostgresFact]
    public async Task A_controller_that_dies_after_moving_the_branch_records_the_merge_once()
    {
        // The branch moves, and then the task cannot be saved as done.
        await ExecuteAsync("""
            CREATE FUNCTION fail_done() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'controller died'; END $$;
            CREATE TRIGGER fail_done BEFORE UPDATE ON workflow.agent_tasks
                FOR EACH ROW WHEN (NEW.stage = 'Done') EXECUTE FUNCTION fail_done();
            """);
        var project = await ProjectAsync();
        var id = await TaskAsync(project, "write a.txt x\ncommit a");
        var stuck = await WaitAsync(id, t => t.Stage == TaskStage.Merge);
        var commit = stuck.Attempts[0].CommitSha;
        for (var wait = 0; wait < 100 && await BranchAsync(stuck) != commit; wait++)
            await Task.Delay(200);
        Assert.Equal(commit, await BranchAsync(stuck));
        Assert.Equal(HttpStatusCode.Conflict,
            (await http.PostAsJsonAsync($"tasks/{id}/cancel", new { })).StatusCode);

        await StopControllerAsync();
        await ExecuteAsync("DROP TRIGGER fail_done ON workflow.agent_tasks");
        await StartControllerAsync();
        var task = await WaitAsync(id, Done);

        Assert.Equal(commit, task.CommitSha);
        Assert.Equal(commit, await BranchAsync(task));
        Assert.Single(task.Attempts);
        Assert.Equal(1, await CountAsync("SELECT count(*) FROM verification.reports"));
    }

    [PostgresFact]
    public async Task The_owners_own_commits_are_combined_and_a_conflict_waits_for_the_owner()
    {
        var project = await ProjectAsync();
        var first = await WaitAsync(await TaskAsync(project, "write shared.txt factory\ncommit a"), Done);
        SyntheticRepository.Write(Source, "notes.txt", "owner");
        await SyntheticRepository.CommitAsync(Source, "notes.txt");

        var second = await WaitAsync(await TaskAsync(project, "write c.txt x\ncommit c"), Done);
        Assert.Null(Assert.Single(second.Attempts).MergeOf);
        Assert.Equal("factory", await ShowAsync(second, "shared.txt"));
        Assert.Equal("owner", await ShowAsync(second, "notes.txt"));

        SyntheticRepository.Write(Source, "shared.txt", "owner");
        await SyntheticRepository.CommitAsync(Source, "shared.txt");
        var id = await TaskAsync(project, "write d.txt x\ncommit d");
        var blocked = await WaitAsync(id, Waiting);
        Assert.Equal((TaskStage.ToDo, TaskQuestionKind.Baseline), (blocked.Stage, blocked.Question!.Kind));
        Assert.Contains("git merge FETCH_HEAD", blocked.Question.Prompt);
        Assert.Empty(blocked.Attempts);
        Assert.Equal(second.CommitSha, await BranchAsync(first));

        // What the question asks the owner to do.
        await GitAsync(Source, default, "fetch", "-q", first.CandidateRepository!, Integration);
        await GitAsync(Source, default, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
            "merge", "-q", "--no-edit", "-X", "ours", "FETCH_HEAD");
        await AnswerAsync(id, blocked.Question.QuestionId, TaskAnswer.Retry);

        var third = await WaitAsync(id, Done);
        // The base and the branch had diverged. The agent started on both, so nothing had to be merged again.
        Assert.Null(Assert.Single(third.Attempts).MergeOf);
        Assert.Equal("owner", await ShowAsync(third, "shared.txt"));
        Assert.Equal("x", await ShowAsync(third, "c.txt"));
        Assert.Equal(third.CommitSha, await BranchAsync(third));
    }

    private static bool Done(TaskDetails task) => task.Stage == TaskStage.Done;

    private static bool Waiting(TaskDetails task) => task.State == TaskState.WaitingForHuman;

    // Starts a task, holds it before it has committed and lets another one be accepted meanwhile.
    private async Task<(Guid Held, TaskDetails Accepted)> OvertakenAsync(Guid project, string held, string accepted)
    {
        var id = await TaskAsync(project, held);
        var running = await WaitAsync(id, t => t.Attempts is [{ RunState: "Running" }]);
        await using (var scope = controller!.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<IAgentRuns>()
                .RequestStopAsync(running.Attempts[0].RunId);
        var asked = await WaitAsync(id, Waiting);
        var other = await WaitAsync(await TaskAsync(project, accepted), Done);
        await AnswerAsync(id, asked.Question!.QuestionId, TaskAnswer.Retry);
        return (id, other);
    }

    private async Task<string> BranchAsync(TaskDetails task) => await GitAsync(task.CandidateRepository!, default,
        "for-each-ref", "--format=%(objectname)", $"refs/heads/{Integration}");

    private static Task<string> ShowAsync(TaskDetails task, string file) =>
        GitAsync(task.CandidateRepository!, default, "show", $"{task.CommitSha}:{file}");

    private async Task AssertSourceUntouchedAsync()
    {
        Assert.Equal(fixture.BaseSha, await GitAsync(Source, default, "rev-parse", "HEAD"));
        Assert.Equal("refs/heads/main", await GitAsync(Source, default, "for-each-ref", "--format=%(refname)"));
    }
}
