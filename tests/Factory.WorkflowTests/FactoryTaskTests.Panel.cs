using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Xunit;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    private async Task<Guid> RequestApprovalAsync(Guid projectId, string text)
    {
        var response = await http.PostAsJsonAsync("tasks", new { projectId, text, requireApproval = true });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("taskId").GetGuid();
    }

    [PostgresFact]
    public async Task Panel_shows_the_checked_change_and_binds_an_answer_to_one_reviewed_commit()
    {
        var project = await ReviewedProjectAsync();
        var listed = Assert.Single((await http.GetFromJsonAsync<ActiveProject[]>("projects", Json))!,
            p => p.ProjectId == project);
        Assert.Equal(("review", "codex"), (listed.Name, listed.Agent.Review!.Agent));
        var id = await RequestApprovalAsync(project, "first: write a.txt one\nretry: write b.txt two\ncommit work");
        var task = await SettleAsync(id);
        Assert.True(task.RequireApproval);
        Assert.Equal(TaskStage.HumanReview, task.Stage);
        var attempt = Assert.Single(task.Attempts);
        Assert.Equal(ReviewOutcome.Accepted, Assert.Single(attempt.Reviews).Outcome);
        Assert.Equal("", await BranchAsync(task));
        var question = task.Question!;
        Assert.Contains(attempt.CommitSha!, question.Prompt);
        Assert.Equal([TaskAnswer.Approve, TaskAnswer.Reject, TaskAnswer.Stop], question.Answers);
        var diff = await http.GetFromJsonAsync<JsonElement>($"tasks/{id}/diff/1");
        Assert.Equal(attempt.CommitSha, diff.GetProperty("to").GetString());
        Assert.Contains("+one", diff.GetProperty("patch").GetString());
        Assert.Contains("write a.txt", await http.GetStringAsync($"tasks/{id}/activity/{attempt.RunId}"));
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync($"tasks/{id}/activity/{Guid.NewGuid()}")).StatusCode);
        Assert.Contains("Passed", await http.GetStringAsync($"tasks/{id}/checks/0"));
        Assert.Contains("git grep", await http.GetStringAsync($"tasks/{id}/checks/1"));

        await StopControllerAsync();
        await StartControllerAsync();
        var reject = await http.PostAsJsonAsync($"tasks/{id}/answers", new
        {
            question.QuestionId, answer = "Reject", comment = "Add another file"
        });
        Assert.Equal(HttpStatusCode.OK, reject.StatusCode);
        var next = await SettleAsync(id);
        Assert.Contains("Add another file", await AssignmentAsync(next.Attempts[1]));
        Assert.NotEqual(question.QuestionId, next.Question!.QuestionId);
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, question.QuestionId, TaskAnswer.Approve)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await AnswerAsync(id, next.Question.QuestionId, TaskAnswer.Approve)).StatusCode);
        var done = await WaitAsync(id, Done);
        Assert.Equal(next.Attempts[1].CommitSha, await BranchAsync(done));
        await File.AppendAllTextAsync(attempt.EvidencePath!, " ");
        Assert.Equal(HttpStatusCode.Conflict, (await http.GetAsync($"tasks/{id}/checks/1")).StatusCode);
    }

    [PostgresFact]
    public async Task Panel_requires_new_approval_when_the_controller_combines_changes()
    {
        var project = await ProjectAsync();
        var id = await RequestApprovalAsync(project, "write a.txt x\ncommit a");
        var task = await SettleAsync(id);
        Assert.Equal(TaskStage.HumanReview, task.Stage);
        var other = await WaitAsync(await TaskAsync(project, "write b.txt y\ncommit b"), Done);
        await AnswerAsync(id, task.Question!.QuestionId, TaskAnswer.Approve);
        var combined = await SettleAsync(id);
        Assert.Equal(TaskStage.HumanReview, combined.Stage);
        Assert.Equal(task.Attempts[0].CommitSha, combined.Attempts[1].MergeOf);
        Assert.Contains(combined.Attempts[1].CommitSha!, combined.Question!.Prompt);
        var diff = await http.GetFromJsonAsync<JsonElement>($"tasks/{id}/diff/2");
        Assert.Equal(other.CommitSha, diff.GetProperty("from").GetString());
        Assert.DoesNotContain("b.txt", diff.GetProperty("patch").GetString());
        await AnswerAsync(id, combined.Question.QuestionId, TaskAnswer.Stop);
        Assert.Equal(other.CommitSha, await BranchAsync(combined));
    }

    [PostgresFact]
    public async Task Panel_only_shows_private_checks_for_the_open_draft_question()
    {
        var draft = await DraftAsync(await ProjectAsync(), "Check this.", new([
            new("Check this.", "node {script}", "cjs", "const privateValue = 42;")
        ]));
        var path = $"tasks/{draft.TaskId}/draft/{draft.Question!.QuestionId}";
        var response = await http.GetAsync(path);
        Assert.True(response.Headers.CacheControl!.NoStore);
        Assert.Contains("privateValue", await response.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync(
            $"tasks/{draft.TaskId}/activity/{draft.Attempts[0].RunId}")).StatusCode);
        await AnswerAsync(draft.TaskId, draft.Question.QuestionId, TaskAnswer.Approve);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync(path)).StatusCode);
    }
}
