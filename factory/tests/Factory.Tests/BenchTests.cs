using Factory.Bench;
using Factory.Checks;

namespace Factory.Tests;

public class BenchTests
{
    private static readonly IReadOnlyList<TestOutcome> Pass = [new("T.a [net8.0]", "Passed", null)];

    [Fact]
    public void A_change_is_solved_only_when_every_projects_tests_ran_and_passed()
    {
        Assert.Equal(GradeStates.Solved, Grader.Judge([("g/a.csproj", 0, Pass), ("g/b.csproj", 0, Pass)]).State);
        Assert.Equal(GradeStates.Failed, Grader.Judge([]).State);

        var failed = Grader.Judge([("g/a.csproj", 0, Pass), ("g/b.csproj", 1, [.. Pass, new("T.b [net8.0]", "Failed", "Assert.Equal() Failure")])]);
        Assert.Equal((GradeStates.Failed, 2, 1), (failed.State, failed.Passed, failed.Failed));
        Assert.Equal("b: T.b [net8.0]: Assert.Equal() Failure", Assert.Single(failed.Problems));

        // A crash, a hang or a skipped test is not a pass.
        Assert.Equal(GradeStates.Failed, Grader.Judge([("g/a.csproj", 0, [])]).State);
        Assert.Equal(GradeStates.Failed, Grader.Judge([("g/a.csproj", null, Pass)]).State);
        Assert.Equal(GradeStates.Failed, Grader.Judge([("g/a.csproj", 0, [.. Pass, new("T.c [net8.0]", "NotExecuted", null)])]).State);
    }

    [Theory]
    [InlineData("solution", true, GradeStates.Solved, true)]
    [InlineData("solution", true, GradeStates.Failed, false)]
    [InlineData("base", false, GradeStates.NotBuilt, true)]
    [InlineData("base", false, GradeStates.Solved, false)]
    [InlineData("wrong-x", false, GradeStates.Failed, true)]
    [InlineData("wrong-x", false, GradeStates.NotBuilt, false)]
    [InlineData("wrong-x", false, GradeStates.Solved, false)]
    [InlineData("base", false, GradeStates.Error, false)]
    public void Each_state_of_a_task_has_one_right_verdict(string variant, bool mustBeSolved, string state, bool ok) =>
        Assert.Equal(ok, new BenchCheck("t", variant, mustBeSolved, new GradeResult(state, 0, 0, [])).Ok);

    private static BenchRecord Record(string id, string config, params (string Task, string? Verdict, decimal Cost)[] runs) => new()
    {
        Id = id, CreatedAt = DateTimeOffset.UnixEpoch, Config = "c", ConfigHash = config, TasksHash = "t", OrchestratorVersion = "1", SandboxImageId = "s", ClaudeCodeVersion = "2", Repo = "r", Repeat = 1,
        Entries = [.. runs.Select((r, i) => new BenchEntry
        {
            Task = r.Task, Number = i + 1, State = r.Verdict is null ? BenchStates.Paused : BenchStates.Done, Verdict = r.Verdict, ActiveSeconds = 60, Usage = new() { CostUsd = r.Cost },
        })],
    };

    [Fact]
    public void A_comparison_counts_only_common_finished_tasks_and_each_task_once()
    {
        var a = Record("A1", "x", ("one", BenchVerdicts.Solved, 1), ("one", BenchVerdicts.Solved, 3), ("two", BenchVerdicts.Solved, 2), ("only-a", BenchVerdicts.Failed, 9));
        var b = Record("B1", "y", ("one", BenchVerdicts.Solved, 1), ("two", BenchVerdicts.FalselyApproved, 1), ("two", null, 50));
        var text = BenchCompare.Render(a, b, ["agents/planner/agent.json"]);
        Assert.Contains("Config files that differ: agents/planner/agent.json", text, StringComparison.Ordinal);
        Assert.Contains("Not counted: 2 runs", text, StringComparison.Ordinal);
        Assert.Contains("| one | 2 of 2 | 1 of 1 | $2.00 (1.00 to 3.00) | $1.00 |", text, StringComparison.Ordinal);
        Assert.Contains("| Solved | 3 of 3 | 1 of 2 |", text, StringComparison.Ordinal);
        Assert.Contains("| Falsely approved | 0 | 1 |", text, StringComparison.Ordinal);
        Assert.Contains("| Cost, each task once | $4.00 | $2.00 (-50%) |", text, StringComparison.Ordinal);
        Assert.Contains("ran only once", text, StringComparison.Ordinal);
        Assert.DoesNotContain("differs too", text, StringComparison.Ordinal);

        b.ClaudeCodeVersion = "3";
        Assert.Contains("Claude Code differs too: 2 and 3", BenchCompare.Render(a, b, []), StringComparison.Ordinal);
        Assert.Contains("Every difference below is chance", BenchCompare.Render(a, a, []), StringComparison.Ordinal);
        Assert.Throws<FactoryException>(() => BenchCompare.Render(a, Record("C1", "x", ("other", BenchVerdicts.Solved, 1)), []));
        b.TasksHash = "u";
        Assert.Throws<FactoryException>(() => BenchCompare.Render(a, b, []));
    }

    [Theory]
    [InlineData(5, 5, 0.57, 1)]
    [InlineData(0, 5, 0, 0.43)]
    [InlineData(8, 10, 0.49, 0.94)]
    public void A_few_runs_leave_a_wide_range(int hits, int n, double low, double high)
    {
        var (l, h) = BenchCompare.Wilson(hits, n);
        Assert.Equal((low, high), (Math.Round(l, 2), Math.Round(h, 2)));
    }

    [Fact]
    public void The_tasks_of_the_repository_are_complete_and_an_incomplete_task_stops_the_load()
    {
        var root = AppContext.BaseDirectory;
        while (!File.Exists(Path.Combine(root, "Factory.sln")))
        {
            root = Path.GetDirectoryName(root)!;
        }
        var tasks = BenchTask.LoadAll(Path.Combine(root, "bench", "healthchecks"));
        Assert.Equal(["oidc-ps256", "otel-publisher", "ravendb-certificate", "ssl-cancel", "ssl-error-host"], tasks.Select(t => t.Name));
        var hard = BenchTask.LoadAll(Path.Combine(root, "bench", "healthchecks-hard"));
        Assert.Equal(["prometheus-stale-series", "servicebus-client-race", "uris-conflict", "uris-parallel"], hard.Select(t => t.Name));
        Assert.Equal(["uris-conflict"], hard.Where(t => t.Expected == BenchVerdicts.NeedsHuman).Select(t => t.Name));
        Assert.Equal(["otel-publisher"], tasks.Where(t => t.SetupPatch is not null).Select(t => t.Name));

        var folder = Path.Combine(Path.GetTempPath(), "factory-bench-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(Path.Combine(folder, "empty"));
        try
        {
            File.WriteAllText(Path.Combine(folder, "empty", "task.json"), """{ "title": "t", "why": "w", "baseCommit": "abc", "project": "p.csproj", "frameworks": ["net8.0"] }""");
            Assert.Contains("it has no spec.md; it has no solution.patch; it has no wrong-*.patch; it has no grading/*.cs",
                Assert.Throws<FactoryException>(() => BenchTask.LoadAll(folder)).Message, StringComparison.Ordinal);
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }
}
