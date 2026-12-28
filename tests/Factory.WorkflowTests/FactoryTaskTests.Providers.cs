using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Xunit;

namespace Factory.WorkflowTests;

public partial class FactoryTaskTests
{
    private async Task<Guid> ProjectAsync(object settings)
    {
        var response = await http.PostAsJsonAsync("projects", settings);
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
    }

    private async Task<ActiveProject> ActiveAsync(Guid id) =>
        Assert.Single((await http.GetFromJsonAsync<ActiveProject[]>("projects", Json))!, p => p.ProjectId == id);

    private async Task<AgentModelList[]> ModelsAsync(Func<AgentModelList[], bool> reached)
    {
        AgentModelList[] lists = [];
        for (var wait = 0; wait < 300; wait++)
        {
            lists = (await http.GetFromJsonAsync<AgentModelList[]>("models", Json))!;
            if (reached(lists))
                return lists;
            await Task.Delay(100);
        }
        throw new TimeoutException("The model lists did not arrive: " + JsonSerializer.Serialize(lists, Json));
    }

    [PostgresFact]
    public async Task Providers_list_their_models_at_each_start_and_keep_a_list_that_cannot_be_refreshed()
    {
        var first = await ModelsAsync(lists => lists.Length == 2);
        // "default" and a model the CLI hides from its own picker are not choices.
        Assert.Equal(["small", "middle", "large", "own", "second"],
            first.Single(l => l.Agent == "claude-code").Models.Select(m => m.Id));
        Assert.Equal(new AgentModel("gpt-offline", "Offline gpt-offline"),
            Assert.Single(first.Single(l => l.Agent == "codex").Models));
        await StopControllerAsync();
        await StartControllerAsync(codex: "none");
        var second = await ModelsAsync(lists => lists.Single(l => l.Agent == "claude-code").RefreshedAt >
            first.Single(l => l.Agent == "claude-code").RefreshedAt);
        var kept = second.Single(l => l.Agent == "codex");
        Assert.Equal("gpt-offline", Assert.Single(kept.Models).Id);
        Assert.Equal(first.Single(l => l.Agent == "codex").RefreshedAt, kept.RefreshedAt);
    }

    [PostgresFact]
    public async Task Default_model_writes_code_of_any_rating_until_it_fails_twice()
    {
        var id = await ProjectAsync(new
        {
            name = "default", repository = Source, @base = "main", checks = new[] { Check },
            models = Models(), developmentModel = "own"
        });
        var hard = await SettleAsync(await TaskAsync(id,
            "requirement design a data model\nwrite b.txt domain\ncommit b"));
        await AssertLaunchAsync(Assert.Single(hard.Attempts), TaskRating.High, "own", "high",
            source: "Default model");
        var failing = await SettleAsync(await TaskAsync(id,
            "requirement fix a typo\nwrite app.txt broken\ncommit a"));
        await AssertLaunchAsync(failing.Attempts[0], TaskRating.Low, "own", "low", source: "Default model");
        await AssertLaunchAsync(failing.Attempts[1], TaskRating.Low, "own", "low", 1, "Default model");
        await AssertLaunchAsync(failing.Attempts[2], TaskRating.Medium, "middle", "medium", 2,
            "Table · The default failed twice");
    }

    [PostgresFact]
    public async Task Default_model_without_a_table_stays_and_is_cleared_with_its_provider()
    {
        var id = await ProjectAsync(new
        {
            name = "default", repository = Source, @base = "main", checks = new[] { Check }, developmentModel = "own"
        });
        var failing = await SettleAsync(await TaskAsync(id, "write app.txt broken\ncommit a"));
        Assert.Equal(["own", "own", "own"], failing.Attempts.Take(3).Select(a => a.Selection!.Model));
        var version = (await ActiveAsync(id)).VersionId;
        Assert.Equal(HttpStatusCode.OK, (await http.PostAsJsonAsync($"projects/{id}/agent",
            new { versionId = version, agent = "codex" })).StatusCode);
        Assert.Null((await ActiveAsync(id)).Agent.DevelopmentModel);
    }

    [PostgresFact]
    public async Task Default_model_rejected_by_the_architect_gives_way_to_the_table_for_that_task()
    {
        var list = await CounterPlanAsync(developmentModel: "own");
        var written = list.Attempts.Last();
        Assert.Contains("default development model is own", await AssignmentAsync(written));
        (await http.PostAsJsonAsync("tasks", new { list.ProjectId, kind = "CreateTasks" })).EnsureSuccessStatusCode();
        var board = await ListAsync();
        Guid Id(string key) => board.Single(t => t.PlanKey == key).TaskId;
        await ApproveAsync(await SettleAsync(Id("$suite")));
        await ApproveAsync(await SettleAsync(Id("shell")));
        await ApproveAsync(await SettleAsync(Id("shell")));
        await WaitAsync(Id("shell"), Done);
        var accepted = await SettleAsync(Id("add"));
        await AssertLaunchAsync(Assert.Single(accepted.Attempts), TaskRating.Medium, "own", "medium",
            source: "Default model");
        var rejected = await SettleAsync(Id("clear"));
        await AssertLaunchAsync(Assert.Single(rejected.Attempts), TaskRating.Low, "small", "low",
            source: "Table · The architect rejected the default: A mistake here is costly.");
    }

    [PostgresFact]
    public async Task Default_model_verdicts_need_a_reason_in_the_task_list()
    {
        var project = await ProjectAsync(new
        {
            name = "converter", repository = Source, @base = "main", brief = Converter, checks = new[] { Check },
            models = Models(), developmentModel = "own", review = new { agent = "codex" }
        });
        Directory.CreateDirectory(Replay);
        const string task = """{"id":"A","title":"A","instructions":"A","dependsOn":[],"criteria":["C1"],"complexity":"Low","risk":"Low" """;
        await File.WriteAllTextAsync(Path.Combine(Replay, "factory-tasks.json"),
            """{"tasks":[""" + task + ""","defaultModel":"Reject","modelReason":""}]}""");
        await File.WriteAllTextAsync(Path.Combine(Replay, "retry-factory-tasks.json"),
            """{"tasks":[""" + task + ""","defaultModel":"Accept","modelReason":"Small."}]}""");
        var spec = await SettleAsync(await StartSpecificationAsync(project));
        await ApproveAsync(spec);
        await WaitAsync(spec.TaskId, Done);
        var list = await SettleAsync(Assert.Single(await ListAsync(), t => t.Kind == TaskKind.TaskList).TaskId);
        Assert.Equal(["Failed", "Passed"], list.Attempts.Select(a => a.Verdict));
        Assert.Contains("say why in modelReason", await AssignmentAsync(list.Attempts[1]));
    }

    [PostgresFact]
    public async Task One_provider_reviews_with_whichever_reviewer_model_did_not_write()
    {
        object Settings(object review) => new
        {
            name = "one", repository = Source, @base = "main", checks = new[] { Check }, models = Models(), review
        };
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("projects",
            Settings(new { agent = "claude-code", model = "large" }))).StatusCode);
        // With the author on the CLI's own default, nobody could say which reviewer model wrote the work.
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("projects", new
        {
            name = "unnamed", repository = Source, @base = "main", checks = new[] { Check },
            review = new { agent = "claude-code", model = "large", fallbackModel = "second" }
        })).StatusCode);
        var id = await ProjectAsync(Settings(new { agent = "claude-code", model = "large", fallbackModel = "second" }));
        foreach (var (request, author, reviewer) in new[]
        {
            ("validate the form", "middle", "large"), ("design a data model", "large", "second")
        })
        {
            var task = await SettleAsync(await TaskAsync(id,
                $"requirement {request}\nwrite {reviewer}.txt ok\ncommit work"));
            Assert.Equal(TaskStage.Done, task.Stage);
            var attempt = Assert.Single(task.Attempts);
            Assert.Equal(author, attempt.Selection!.Model);
            var review = Assert.Single(attempt.Reviews);
            Assert.Equal(("claude-code", reviewer, ReviewOutcome.Accepted), (review.Agent, review.Model, review.Outcome));
        }
    }
}
