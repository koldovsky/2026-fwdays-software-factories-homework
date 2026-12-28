using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Xunit;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    private async Task ApproveAsync(TaskDetails task)
    {
        Assert.Equal(HttpStatusCode.OK, (await AnswerAsync(task.TaskId, task.Question!.QuestionId,
            TaskAnswer.Approve)).StatusCode);
    }

    private async Task<TaskDetails> CounterPlanAsync(bool shared = false, bool gitHub = false,
        string? developmentModel = null)
    {
        Directory.CreateDirectory(Replay);
        if (gitHub)
            await CreateRemoteAsync();
        var response = await http.PostAsJsonAsync("projects", new
        {
            name = "Counter", repository = gitHub ? Remote : Source, github = gitHub ? "test/counter" : null,
            @base = "main", checks = Array.Empty<string>(),
            models = Models(askModel: true), review = new { agent = "codex" }, developmentModel,
            brief = new { description = "A tally counter web app", statementOfWork =
                "Start at zero. Add one with a button and clear the count with Reset.", stack = "HTML and JavaScript" }
        });
        var projectId = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
        if (shared)
            await File.WriteAllTextAsync(Path.Combine(Replay, "shared-criterion"), "");
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("tasks",
            new { projectId, kind = "CreateTasks" })).StatusCode);
        var spec = await SettleAsync(await StartSpecificationAsync(projectId));
        await ApproveAsync(spec);
        await WaitAsync(spec.TaskId, Done);
        var list = await SettleAsync(Assert.Single(await ListAsync(), t => t.Kind == TaskKind.TaskList).TaskId);
        await ApproveAsync(list);
        return await WaitAsync(list.TaskId, Done);
    }

    [PostgresFact]
    public async Task BuildPlan_shared_criteria_wait_for_all_contributors_and_uncovered_work_needs_review()
    {
        var list = await CounterPlanAsync(shared: true);
        var request = new { list.ProjectId, kind = "CreateTasks" };
        (await http.PostAsJsonAsync("tasks", request)).EnsureSuccessStatusCode();
        var board = await ListAsync();
        Guid Id(string key) => board.Single(t => t.PlanKey == key).TaskId;
        var draft = await SettleAsync(Id("$suite"));
        await ApproveAsync(draft);
        var earlier = await GetAsync(Id("add"));
        var later = await GetAsync(Id("clear"));
        Assert.Null(earlier.HoldoutVersion);
        Assert.Equal(draft.HoldoutVersion, later.HoldoutVersion);
        Assert.Contains("add", later.WaitingFor!);
        Assert.Contains("No private check · C2 · Reset returns to zero.", later.Classification!.ReviewReasons);
        var shell = await SettleAsync(Id("shell"));
        await AnswerAsync(shell.TaskId, shell.Question!.QuestionId, TaskAnswer.Stop);
        (await http.PostAsJsonAsync("tasks", request)).EnsureSuccessStatusCode();
        Assert.Equal(board.Count, (await ListAsync()).Count);
        Assert.Contains("shell", (await GetAsync(Id("add"))).WaitingFor!);
        Assert.Empty((await GetAsync(Id("$final"))).Attempts);
    }

    [PostgresFact]
    public async Task BuildPlan_web_app_from_a_brief_to_checked_and_approved_integration()
    {
        var list = await CounterPlanAsync(gitHub: true);
        async Task AssertPublishingBlockedAsync()
        {
            var response = await http.PostAsJsonAsync($"projects/{list.ProjectId}/publish", new { });
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Contains("final result", await response.Content.ReadAsStringAsync());
            Assert.Null(await RemoteAsync(Integration));
            Assert.False(File.Exists(PullRequestFile(list.ProjectId)));
        }
        await AssertPublishingBlockedAsync();
        var request = new { list.ProjectId, kind = "CreateTasks" };
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(async _ =>
            (await http.PostAsJsonAsync("tasks", request)).EnsureSuccessStatusCode().Content));
        var ids = await Task.WhenAll(results.Select(async r =>
            (await r.ReadFromJsonAsync<JsonElement>()).GetProperty("taskId").GetGuid()));
        var created = await GetAsync(Assert.Single(ids.Distinct()));
        Assert.True(Done(created));
        Assert.Empty(created.Attempts);
        Assert.Null(created.Classification);
        var board = await ListAsync();
        Assert.Equal(8, board.Count);
        var draft = await SettleAsync(Assert.Single(board, t => t.Kind == TaskKind.Holdout).TaskId);
        Assert.Contains("C2 · Reset", draft.Text);
        var code = await Task.WhenAll(board.Where(t => t.Kind == TaskKind.Code).Select(t => GetAsync(t.TaskId)));
        Assert.All(code, t => { Assert.Empty(t.Attempts); Assert.NotEmpty(t.WaitingFor!); });
        var shell = code.Single(t => t.PlanKey == "shell");
        var add = code.Single(t => t.PlanKey == "add");
        var clear = code.Single(t => t.PlanKey == "clear");
        var finalId = Assert.Single(board, t => t.Kind == TaskKind.FinalCheck).TaskId;
        await StopControllerAsync();
        // Simulate a previous controller that allowed a publication before the plan was complete.
        var old = Guid.NewGuid();
        await ExecuteAsync($"""
            INSERT INTO workflow.publications
                (id, project_id, data_directory, repository, github_repository, base, state, step, check_id, history)
            SELECT '{old}', project_id, data_directory, '{Remote.Replace("'", "''")}', 'test/counter', 'main',
                'Active', 'Preparing', gen_random_uuid(), '[]'::jsonb
            FROM workflow.agent_tasks WHERE id = '{finalId}'
            """);
        await StartControllerAsync();
        var stopped = await PublicationAsync(old, p => p.State == PublicationStatus.Stopped);
        Assert.Contains("final result", stopped.History.Last().Text);
        await ApproveAsync(draft);
        var commands = await SettleAsync(shell.TaskId);
        Assert.Equal(TaskQuestionKind.Commands, commands.Question!.Kind);
        Assert.Contains("node --check", commands.Question.Prompt);
        Assert.Null(Assert.Single(commands.Attempts).Verdict);
        await ApproveAsync(commands);
        var skeleton = await SettleAsync(shell.TaskId);
        Assert.Equal(TaskQuestionKind.Approval, skeleton.Question!.Kind);
        Assert.Equal(list.CommitSha, skeleton.BaseSha);
        Assert.Null(skeleton.HoldoutVersion);
        Assert.Empty((await GetAsync(add.TaskId)).Attempts);
        await ApproveAsync(skeleton);
        skeleton = await WaitAsync(shell.TaskId, Done);
        await AssertPublishingBlockedAsync();
        var counting = await SettleAsync(add.TaskId);
        Assert.True(Done(counting), counting.Question?.Prompt);
        Assert.Equal(skeleton.CommitSha, counting.BaseSha);
        var authored = Assert.Single(counting.Attempts);
        await AssertLaunchAsync(authored, TaskRating.Medium, "middle", "medium");
        Assert.Equal("Architect", counting.Classification!.Source);
        Assert.Null(counting.Classification.Classifier);
        Assert.Equal("HoldoutsPassed", authored.VerdictReason);
        Assert.Contains("C1 · Add one", await AssignmentAsync(authored));
        Assert.DoesNotContain("Reset returns", await AssignmentAsync(authored));
        Assert.DoesNotContain("querySelector", await AssignmentAsync(authored));
        var reset = await SettleAsync(clear.TaskId);
        Assert.Equal(counting.CommitSha, reset.BaseSha);
        Assert.Contains("High risk", reset.Question!.Prompt);
        Assert.Empty((await GetAsync(finalId)).Attempts);
        await ApproveAsync(reset);
        reset = await WaitAsync(clear.TaskId, Done);
        var final = await SettleAsync(finalId);
        Assert.Equal(TaskQuestionKind.FinalApproval, final.Question!.Kind);
        await AssertPublishingBlockedAsync();
        Assert.Equal(draft.HoldoutVersion, final.HoldoutVersion);
        Assert.Equal(reset.CommitSha, Assert.Single(final.Attempts).CommitSha);
        Assert.Contains("counter.js", await http.GetStringAsync($"tasks/{finalId}/diff/1"));
        var report = await http.GetFromJsonAsync<JsonElement>($"tasks/{finalId}/checks/1");
        Assert.Equal(2, report.GetProperty("holdouts").GetArrayLength());
        Assert.Equal(2, report.GetProperty("steps").GetArrayLength());
        var finalQuestion = final.Question.QuestionId;
        // A separate accepted task regresses the app during owner review. The previous answer cannot sign it off.
        var changed = await SettleAsync(await TaskAsync(list.ProjectId, """
            write counter.js document.querySelector('#add').onclick = () => count.value += 2
            commit regression
            """));
        Assert.True(Done(changed));
        await ApproveAsync(final);
        var failed = await SettleAsync(finalId);
        Assert.Equal(TaskQuestionKind.Check, failed.Question!.Kind);
        Assert.Equal(changed.CommitSha, failed.Attempts.Last().CommitSha);
        Assert.Equal("HoldoutFailed", failed.Attempts.Last().VerdictReason);
        await AssertPublishingBlockedAsync();
        Assert.DoesNotContain(TaskAnswer.Approve, failed.Question.Answers);
        var repair = await SettleAsync(await TaskAsync(list.ProjectId, """
            write counter.js document.querySelector('#add').onclick = () => count.value++
            commit repair
            """));
        Assert.True(Done(repair));
        await AnswerAsync(finalId, failed.Question.QuestionId, TaskAnswer.Retry);
        final = await SettleAsync(finalId);
        Assert.Equal(TaskQuestionKind.FinalApproval, final.Question!.Kind);
        Assert.Equal(repair.CommitSha, final.Attempts.Last().CommitSha);
        Assert.NotEqual(finalQuestion, final.Question.QuestionId);
        await ApproveAsync(final);
        final = await GetAsync(finalId);
        Assert.True(Done(final));
        Assert.Equal(await BranchAsync(final), final.CommitSha);
        Assert.Contains("Reset", await ShowAsync(final, "index.html"));
        Assert.Null(await RemoteAsync(Integration));
        Assert.Equal(0, await CountAsync("SELECT count(*) FROM workflow.publications WHERE state = 'Active'"));
        Assert.Equal(HttpStatusCode.Conflict,
            (await AnswerAsync(finalId, finalQuestion, TaskAnswer.Approve)).StatusCode);
        // The whole stage goes out as one pull request, judged by the stage's private checks too.
        var publication = await ApprovalAsync(await PublishAsync(list.ProjectId));
        Assert.Equal(final.CommitSha, publication.PublishedSha);
        Assert.Contains("approved private checks", publication.Question!.Prompt);
        Assert.DoesNotContain("has not passed yet", publication.Question.Prompt);
        await AnswerPublicationAsync(publication.PublicationId, publication.Question.QuestionId, TaskAnswer.Approve);
        await PublicationAsync(publication.PublicationId, p => p.State == PublicationStatus.Merged);
        Assert.Equal(final.CommitSha, await RemoteAsync("main"));
        await AssertSourceUntouchedAsync();
    }
}
