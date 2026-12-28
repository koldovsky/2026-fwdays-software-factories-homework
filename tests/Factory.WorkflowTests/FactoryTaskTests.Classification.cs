using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    private static ModelTable Models(bool askModel = false) =>
        new(new("small", "low"), new("middle", "medium"), new("large", "high"), askModel);

    private async Task<Guid> ClassifiedProjectAsync(string agent = "claude-code", bool askModel = false,
        string check = Check)
    {
        var response = await http.PostAsJsonAsync("projects", new
        {
            name = "classification", repository = Source, @base = "main", checks = new[] { check },
            agent, models = Models(askModel)
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
    }

    private static async Task AssertLaunchAsync(TaskAttemptDetails attempt, TaskRating rating, string model,
        string effort, int failures = 0, string? source = null)
    {
        Assert.Equal(new AuthorSelection(rating, model, effort, failures, source), attempt.Selection);
        var record = (await File.ReadAllLinesAsync(Path.Combine(attempt.RunDirectory!, "stderr")))
            .Single(l => l.StartsWith("args ", StringComparison.Ordinal));
        var args = JsonSerializer.Deserialize<string[]>(record[5..])!;
        Assert.Contains("--model", args);
        Assert.Contains("--effort", args);
        Assert.Equal(model, args[Array.IndexOf(args, "--model") + 1]);
        Assert.Equal(effort, args[Array.IndexOf(args, "--effort") + 1]);
    }

    [PostgresFact]
    public async Task Classification_selects_different_models_and_versions_the_table()
    {
        var id = await ClassifiedProjectAsync("codex");
        var low = await SettleAsync(await TaskAsync(id, "requirement fix a typo\nwrite a.txt fixed\ncommit a"));
        Assert.Equal(TaskStage.Done, low.Stage);
        await AssertLaunchAsync(Assert.Single(low.Attempts), TaskRating.Low, "small", "low");
        var project = Assert.Single((await http.GetFromJsonAsync<ActiveProject[]>("projects", Json))!,
            p => p.ProjectId == id);
        var update = new { project.VersionId, models = Models() with { High = new("big", "medium") } };
        Assert.Equal(HttpStatusCode.OK, (await http.PostAsJsonAsync($"projects/{id}/models", update)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await http.PostAsJsonAsync($"projects/{id}/models", update)).StatusCode);
        var hard = await SettleAsync(await TaskAsync(id, "requirement design a data model\nwrite b.txt domain\ncommit b"));
        Assert.Equal(TaskStage.Done, hard.Stage);
        await AssertLaunchAsync(Assert.Single(hard.Attempts), TaskRating.High, "big", "medium");
        Assert.Equal("small", (await GetAsync(low.TaskId)).Attempts[0].Selection!.Model);
    }

    [PostgresFact]
    public async Task Classification_escalates_after_two_failed_checks_without_granting_extra_attempts()
    {
        var id = await ClassifiedProjectAsync();
        var task = await SettleAsync(await TaskAsync(id, "requirement fix a typo\nwrite app.txt broken\ncommit a"));
        Assert.Equal(TaskQuestionKind.AttemptLimit, task.Question!.Kind);
        Assert.Equal(4, task.Attempts.Count);
        await AssertLaunchAsync(task.Attempts[0], TaskRating.Low, "small", "low");
        await AssertLaunchAsync(task.Attempts[1], TaskRating.Low, "small", "low", 1);
        await AssertLaunchAsync(task.Attempts[2], TaskRating.Medium, "middle", "medium", 2);
        Assert.Null(task.Attempts[3].Selection);
        Assert.All(task.Attempts.Take(3), attempt => Assert.Equal(0.0123m, attempt.CostUsd));
    }

    [PostgresFact]
    public async Task Classification_a_typo_that_changes_login_requires_approval_after_ai_review()
    {
        var project = await ReviewedProjectAsync();
        // The request does not name login. The stand-in replays an unrelated edit in a neutral file.
        var answer = Directory.CreateDirectory(Path.Combine(Replay, "answer")).FullName;
        await File.WriteAllTextAsync(Path.Combine(Replay, "draft.json"), "{}");
        await File.WriteAllTextAsync(Path.Combine(answer, "screen.ts"), "function login() { return true }");
        var task = await SettleAsync(await TaskAsync(project, "Fix a typo in the heading"));
        Assert.Equal(TaskRating.Low, task.Classification!.Rating);
        Assert.Empty(task.Classification.ReviewReasons);
        var attempt = Assert.Single(task.Attempts);
        Assert.Equal(ReviewOutcome.Accepted, Assert.Single(attempt.Reviews).Outcome);
        Assert.Contains("Change · Login or permissions", attempt.ReviewReasons!);
        Assert.Equal(TaskStage.HumanReview, task.Stage);
        Assert.Contains(attempt.CommitSha!, task.Question!.Prompt);
        Assert.Equal("", await BranchAsync(task));
        await AnswerAsync(task.TaskId, task.Question.QuestionId, TaskAnswer.Approve);
        Assert.Equal(attempt.CommitSha, (await WaitAsync(task.TaskId, Done)).CommitSha);
    }

    [PostgresFact]
    public async Task Classification_model_suggestion_survives_restart_and_can_only_add_risk()
    {
        var project = await ClassifiedProjectAsync(askModel: true);
        var id = await TaskAsync(project, "requirement slow rating needs eyes for payments\nwrite note.txt ok\ncommit a");
        var task = await WaitAsync(id, t => t.Stage == TaskStage.Classify);
        var runId = task.Classification!.Classifier!.RunId;
        await using (var scope = controller!.Services.CreateAsyncScope())
        {
            var runs = scope.ServiceProvider.GetRequiredService<IAgentRuns>();
            for (int i = 0; i < 300 && (await runs.GetAsync(runId))?.State != AgentRunState.Running; i++)
                await Task.Delay(100);
            Assert.Equal(AgentRunState.Running, (await runs.GetAsync(runId))!.State);
        }
        await StopControllerAsync();
        await StartControllerAsync();
        var result = await SettleAsync(id);
        var decision = result.Classification!;
        Assert.Equal(("Model", TaskRating.Low), (decision.Source, decision.Rating));
        Assert.Equal(runId, decision.Classifier!.RunId);
        Assert.Equal(0.0123m, decision.Classifier.CostUsd);
        Assert.Equal(TaskStage.HumanReview, result.Stage);
        Assert.Contains("Payments", result.Question!.Prompt);
        Assert.Contains("Check the visual result", result.Question.Prompt);
        await AssertLaunchAsync(Assert.Single(result.Attempts), TaskRating.Low, "small", "low");
        Assert.Equal(2, await CountAsync("SELECT count(*) FROM execution.agent_runs"));
    }

    [PostgresFact]
    public async Task Classification_override_skips_model_and_keeps_fixed_and_owner_review()
    {
        var project = await ClassifiedProjectAsync(askModel: true);
        var request = new { projectId = project, text = "requirement typo\nwrite package.json {}\ncommit work",
            rating = "High", requireApproval = true };
        var response = await http.PostAsJsonAsync("tasks", request);
        var task = await SettleAsync((await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("taskId").GetGuid());
        Assert.Null(task.Classification!.Classifier);
        Assert.Equal("Owner", task.Classification.Source);
        await AssertLaunchAsync(Assert.Single(task.Attempts), TaskRating.High, "large", "high");
        Assert.Contains("Owner requested", task.Question!.Prompt);
        Assert.Contains("Dependencies", task.Question.Prompt);
        Assert.Equal(1, await CountAsync("SELECT count(*) FROM execution.agent_runs"));
    }

    [PostgresFact]
    public async Task Classification_plan_and_uncovered_criteria_cannot_be_downgraded()
    {
        var project = await ClassifiedProjectAsync(askModel: true);
        var response = await http.PostAsJsonAsync("tasks", new
        {
            projectId = project, rating = "Low",
            text = "requirement Write the specification for a migration of personal data. Manual verification.\n" +
                "write plan.md draft\ncommit plan"
        });
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("taskId").GetGuid();
        var task = await SettleAsync(id);
        Assert.Equal(TaskStage.HumanReview, task.Stage);
        Assert.Equal("Plan", task.Classification!.Source);
        Assert.Null(task.Classification.Classifier);
        Assert.Contains("Personal data", task.Question!.Prompt);
        Assert.Contains("Migration", task.Question.Prompt);
        Assert.Contains("Criteria without automated checks", task.Question.Prompt);
        await AssertLaunchAsync(Assert.Single(task.Attempts), TaskRating.High, "large", "high");
    }

    [PostgresFact]
    public async Task Classification_invalid_reply_falls_back_and_a_failed_baseline_spends_nothing()
    {
        var bad = await ClassifiedProjectAsync(askModel: true, check: "exit 1");
        var blocked = await SettleAsync(await TaskAsync(bad, "write note.txt x\ncommit a"));
        Assert.Equal(TaskQuestionKind.Baseline, blocked.Question!.Kind);
        Assert.Equal(0, await CountAsync("SELECT count(*) FROM execution.agent_runs"));
        var project = await ClassifiedProjectAsync(askModel: true);
        var result = await SettleAsync(await TaskAsync(project, "requirement invalid rating\nwrite note.txt x\ncommit a"));
        Assert.Equal("Fallback", result.Classification!.Classifier!.Outcome);
        Assert.Equal(TaskStage.HumanReview, result.Stage);
        await AssertLaunchAsync(Assert.Single(result.Attempts), TaskRating.Medium, "middle", "medium");
    }
}
