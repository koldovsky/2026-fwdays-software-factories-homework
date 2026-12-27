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
    private static readonly ProjectBrief Converter = new("A keyboard converter", "Convert mistyped words.", "Python");

    private async Task<Guid> PlanningProjectAsync(bool checks = true)
    {
        var response = await http.PostAsJsonAsync("projects", new
        {
            name = "converter", repository = Source, @base = "main", brief = Converter,
            checks = checks ? new[] { Check } : [], models = Models(askModel: true), review = new { agent = "codex" }
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
    }

    private async Task<Guid> StartSpecificationAsync(Guid projectId)
    {
        var response = await http.PostAsJsonAsync("tasks", new { projectId, kind = "Specification" });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("taskId").GetGuid();
    }

    private async Task AssertBlockedAsync(Guid projectId)
    {
        var response = await http.PostAsJsonAsync("tasks", new { projectId, text = "write app.txt code\ncommit work" });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("specification and task list", await response.Content.ReadAsStringAsync());
    }

    private async Task<TaskDetails> RevisePlanAsync(TaskDetails draft, string comment)
    {
        var id = draft.TaskId;
        var questionId = draft.Question!.QuestionId;
        Assert.Equal(TaskQuestionKind.Approval, draft.Question.Kind);
        Assert.Equal(HttpStatusCode.BadRequest, (await AnswerAsync(id, questionId, TaskAnswer.Reject)).StatusCode);
        var rejected = await http.PostAsJsonAsync($"tasks/{id}/answers", new { questionId, answer = "Reject", comment });
        Assert.Equal(HttpStatusCode.OK, rejected.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, questionId, TaskAnswer.Approve)).StatusCode);
        var changed = await SettleAsync(id);
        Assert.Equal(TaskStage.HumanReview, changed.Stage);
        var next = changed.Attempts.Last();
        Assert.Contains(comment, await AssignmentAsync(next));
        Assert.NotEqual(draft.Attempts.Last().CommitSha, next.CommitSha);
        Assert.Contains(next.CommitSha!, changed.Question!.Prompt);
        Assert.Equal(ReviewOutcome.Accepted, Assert.Single(next.Reviews).Outcome);
        return changed;
    }

    [PostgresFact]
    public async Task Planning_reviews_each_revision_and_gates_coding_until_both_commits_merge()
    {
        var project = await PlanningProjectAsync();
        await AssertBlockedAsync(project);
        var id = await StartSpecificationAsync(project);
        var first = await SettleAsync(id);
        var attempt = Assert.Single(first.Attempts);
        await AssertLaunchAsync(attempt, TaskRating.High, "large", "high");
        Assert.Null(first.Classification!.Classifier);
        Assert.Contains(Converter.Stack, await AssignmentAsync(attempt));
        Assert.Equal("SpecificationPassed", attempt.VerdictReason);
        Assert.Equal("codex", Assert.Single(attempt.Reviews).Agent);
        Assert.Contains("factory-spec.json", await http.GetStringAsync($"tasks/{id}/diff/1"));
        Assert.Contains("SpecificationPassed", await http.GetStringAsync($"tasks/{id}/checks/1"));
        Assert.Contains("Convert mistyped words", await http.GetStringAsync($"tasks/{id}/plan/1"));
        var revision = await RevisePlanAsync(first, "Also preserve spaces.");
        Assert.Single(await ListAsync());
        Assert.Equal("", await BranchAsync(revision));
        await AssertBlockedAsync(project);
        await StopControllerAsync();
        await StartControllerAsync();
        var approval = revision.Question!.QuestionId;
        Assert.Equal(HttpStatusCode.OK, (await AnswerAsync(id, approval, TaskAnswer.Approve)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await AnswerAsync(id, approval, TaskAnswer.Approve)).StatusCode);
        var specification = await WaitAsync(id, Done);
        var listId = Assert.Single(await ListAsync(), t => t.Kind == TaskKind.TaskList).TaskId;
        var draft = await SettleAsync(listId);
        Assert.Equal(specification.CommitSha, draft.BaseSha);
        await AssertLaunchAsync(Assert.Single(draft.Attempts), TaskRating.High, "large", "high");
        Assert.Equal("TaskListPassed", draft.Attempts[0].VerdictReason);
        var preview = await http.GetFromJsonAsync<JsonElement>($"tasks/{listId}/plan/1");
        Assert.Equal(2, preview.GetProperty("list").GetProperty("tasks").GetArrayLength());
        Assert.Equal(draft.Attempts[0].CommitSha, preview.GetProperty("commitSha").GetString());
        Assert.Equal(ReviewOutcome.Accepted, Assert.Single(draft.Attempts[0].Reviews).Outcome);
        await AssertBlockedAsync(project);
        var amended = await RevisePlanAsync(draft, "Include mixed input tests.");
        Assert.Equal(specification.CommitSha, await BranchAsync(amended));
        await AssertBlockedAsync(project);
        await AnswerAsync(listId, amended.Question!.QuestionId, TaskAnswer.Approve);
        var list = await WaitAsync(listId, Done);
        Assert.Equal(2, (await ListAsync()).Count);
        Assert.Equal(amended.Attempts.Last().CommitSha, await BranchAsync(list));
        Assert.Contains("mixed input", await ShowAsync(list, "factory-tasks.json"));
        Assert.Contains("spaces", await ShowAsync(list, "factory-spec.json"));
        var code = await SettleAsync(await TaskAsync(project, "write result.txt done\ncommit work"));
        Assert.Equal(list.CommitSha, code.BaseSha);
        Assert.Equal(TaskStage.Done, code.Stage);
        await AssertSourceUntouchedAsync();
    }

    [PostgresFact]
    public async Task Planning_requires_a_brief_reviewer_and_ordered_single_start_even_after_cancellation()
    {
        var invalid = await http.PostAsJsonAsync("projects", new
        {
            name = "converter", repository = Source, @base = "main", brief = Converter
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        var normal = await ReviewedProjectAsync();
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("tasks",
            new { projectId = normal, kind = "Specification" })).StatusCode);
        var projectId = await PlanningProjectAsync();
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("tasks",
            new { projectId, kind = "TaskList" })).StatusCode);
        var requests = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ =>
            http.PostAsJsonAsync("tasks", new { projectId, kind = "Specification" })));
        Assert.Single(requests, r => r.StatusCode == HttpStatusCode.Created);
        Assert.Single(requests, r => r.StatusCode == HttpStatusCode.BadRequest);
        var spec = await SettleAsync(Assert.Single(await ListAsync()).TaskId);
        await AnswerAsync(spec.TaskId, spec.Question!.QuestionId, TaskAnswer.Stop);
        await AssertBlockedAsync(projectId);
        await StartSpecificationAsync(projectId);
    }

    [PostgresFact]
    public async Task Planning_rejects_uncovered_requirements_and_circular_dependencies_before_review_without_setup()
    {
        var project = await PlanningProjectAsync(checks: false);
        Directory.CreateDirectory(Replay);
        await File.WriteAllTextAsync(Path.Combine(Replay, "factory-spec.json"),
            """{"requirements":[{"id":"R1","text":"Convert","criteria":[]}]}""");
        await File.WriteAllTextAsync(Path.Combine(Replay, "factory-tasks.json"), """
            {"tasks":[
              {"id":"A","title":"A","instructions":"A","dependsOn":["B"],"criteria":["C1"],"complexity":"Low","risk":"Low"},
              {"id":"B","title":"B","instructions":"B","dependsOn":["A"],"criteria":[],"complexity":"Low","risk":"Low"}
            ]}
            """);
        var spec = await SettleAsync(await StartSpecificationAsync(project));
        Assert.Equal(["Failed", "Passed"], spec.Attempts.Select(a => a.Verdict));
        Assert.Empty(spec.Attempts[0].Reviews);
        Assert.Contains("no acceptance criterion", await AssignmentAsync(spec.Attempts[1]));
        await AnswerAsync(spec.TaskId, spec.Question!.QuestionId, TaskAnswer.Approve);
        await WaitAsync(spec.TaskId, Done);
        var list = await SettleAsync(Assert.Single(await ListAsync(), t => t.Kind == TaskKind.TaskList).TaskId);
        Assert.Equal(["Failed", "Passed"], list.Attempts.Select(a => a.Verdict));
        Assert.Empty(list.Attempts[0].Reviews);
        Assert.Contains("earlier task", await AssignmentAsync(list.Attempts[1]));
        Assert.Equal(TaskStage.HumanReview, list.Stage);
    }

    [PostgresFact]
    public async Task Planning_refuses_extra_files_and_missing_coverage()
    {
        Directory.CreateDirectory(Replay);
        await File.WriteAllTextAsync(Path.Combine(Replay, "extra-code"), "");
        var spec = await SettleAsync(await StartSpecificationAsync(await PlanningProjectAsync()));
        Assert.Contains("Only factory-spec.json", spec.Attempts[0].VerdictReason);
        Assert.Empty(spec.Attempts[0].Reviews);
        File.Delete(Path.Combine(Replay, "extra-code"));
        await File.WriteAllTextAsync(Path.Combine(Replay, "factory-tasks.json"), """
            {"tasks":[{"id":"A","title":"A","instructions":"A","dependsOn":[],"criteria":[],"complexity":"Low","risk":"Low"}]}
            """);
        await AnswerAsync(spec.TaskId, spec.Question!.QuestionId, TaskAnswer.Approve);
        await WaitAsync(spec.TaskId, Done);
        var list = await SettleAsync(Assert.Single(await ListAsync(), t => t.Kind == TaskKind.TaskList).TaskId);
        Assert.Contains("No task covers criterion C1", list.Attempts[0].VerdictReason);
        Assert.Empty(list.Attempts[0].Reviews);
        Assert.Equal(TaskStage.HumanReview, list.Stage);

        // The source moved during review. A combined list still has to preserve the approved specification.
        SyntheticRepository.Write(Source, "README.md", "Project notes");
        await SyntheticRepository.CommitAsync(Source, "README.md");
        var question = list.Question!.QuestionId;
        await AnswerAsync(list.TaskId, question, TaskAnswer.Approve);
        var combined = await WaitAsync(list.TaskId, t => Waiting(t) && t.Question!.QuestionId != question);
        var merge = combined.Attempts.Last();
        Assert.Equal(list.Attempts.Last().CommitSha, merge.MergeOf);
        Assert.Equal("TaskListPassed", merge.VerdictReason);
        Assert.Equal(ReviewOutcome.Accepted, Assert.Single(merge.Reviews).Outcome);
        Assert.Contains(merge.CommitSha!, combined.Question!.Prompt);
        await AssertBlockedAsync(list.ProjectId);
    }
}
