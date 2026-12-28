using Factory.Agents;
using Factory.Bench;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Store;
using Factory.Util;

namespace Factory.Tests;

/// <summary>bench run with fake agents, checks and grading, on the real default pipeline.</summary>
public sealed class BenchRunTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();
    private readonly string _root = Path.Combine(Path.GetTempPath(), "factory-tests", "bench-" + Guid.NewGuid().ToString("N")[..8]);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private string Tasks => Path.Combine(_root, "tasks-source");

    public async ValueTask InitializeAsync()
    {
        await _repo.InitializeAsync();
        var commit = await _repo.GitAsync("rev-parse", "HEAD");
        foreach (var name in new[] { "a", "b" })
        {
            Write(Path.Combine(Tasks, name, "task.json"), $$"""{ "title": "t", "why": "w", "baseCommit": "{{commit}}", "project": "p.csproj", "frameworks": ["net8.0"] }""");
            Write(Path.Combine(Tasks, name, "spec.md"), RiskGateTests.PlainSpec);
            Write(Path.Combine(Tasks, name, "solution.patch"), "x");
            Write(Path.Combine(Tasks, name, "wrong-x.patch"), "x");
            Write(Path.Combine(Tasks, name, "grading", "G.cs"), "x");
        }
        Write(Path.Combine(Tasks, "b", "setup.patch"), "diff --git a/adr.md b/adr.md\nnew file mode 100644\n--- /dev/null\n+++ b/adr.md\n@@ -0,0 +1 @@\n+Accepted.\n");
        // An earlier solution in the source repository: no clone may hold it.
        await _repo.GitAsync("checkout", "--quiet", "-b", "earlier-solution");
        await _repo.GitAsync("commit", "--quiet", "--allow-empty", "-m", "solution");
    }

    public ValueTask DisposeAsync()
    {
        try
        {
            FileUtil.DeleteDirectory(_root);
        }
        catch (IOException)
        {
            // Best effort on Windows; the temp folder is cleaned later.
        }
        return _repo.DisposeAsync();
    }

    private static void Write(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text);
    }

    private sealed class FakeGrader(params string[] states) : IGrader
    {
        public List<string> Commits { get; } = [];

        public Task<GradeResult> GradeAsync(TargetRepo repo, string branch, string commit, BenchTask task, IReadOnlyList<string> patches, string evidenceDir, CancellationToken ct)
        {
            Commits.Add(commit);
            var state = states[Math.Min(Commits.Count, states.Length) - 1];
            return Task.FromResult(new GradeResult(state, state == GradeStates.Solved ? 1 : 0, state == GradeStates.Failed ? 1 : 0, []));
        }
    }

    private BenchRunner Runner(IAgentRunner agents, IGrader grader, FakeChecks? checks = null) => new(_root, agents, checks ?? new FakeChecks(), grader, new Redactor([]));

    private async Task<BenchRecord> CreateAsync(BenchRunner runner, params string[] tasks) =>
        await runner.CreateAsync(await TargetRepo.OpenAsync(_repo.Root), ConfigCatalog.LoadDefault().Root, Tasks, tasks, 1, Ct);

    private string Clone(BenchRecord record, string label) => Path.Combine(_root, record.Id, "clones", label);

    private async Task<(RunRecord Run, IReadOnlyList<string> Problems)> RunOfAsync(BenchRecord record, BenchEntry entry)
    {
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(Clone(record, entry.Folder)));
        var run = store.Load(entry.RunId!)!;
        return (run, RunVerifier.Verify(store.RunDir(run.Id), run));
    }

    [Fact]
    public async Task The_benchmark_approves_the_plan_only_stops_at_the_change_gate_and_grades_the_work_commit()
    {
        List<RiskGateTests.Call> calls = [];
        var grader = new FakeGrader(GradeStates.Solved, GradeStates.Failed);
        var runner = Runner(RiskGateTests.Agents(calls, _ => FakeRunner.Plan("high")), grader);
        var record = await runner.RunAsync(await CreateAsync(runner), Ct);

        Assert.Equal([BenchVerdicts.Solved, BenchVerdicts.FalselyApproved], record.Entries.Select(e => e.Verdict));
        Assert.Equal(record.Entries.Select(e => e.Commit), grader.Commits);
        Assert.All(record.Entries, e => Assert.True(e is { State: BenchStates.Done, Risk: "high", FixRounds: 0, Usage.OutputTokens: > 0 }));

        var (run, problems) = await RunOfAsync(record, record.Entries[0]);
        Assert.Empty(problems);
        Assert.Equal((RunStates.WaitingForHuman, RunPurposes.Benchmark, record.Entries[0].Commit), (run.State, run.Purpose, run.WorkCommit));
        Assert.Equal([("spec", "submitter"), (Gates.Plan, GateDecision.ByBenchmark)], run.Decisions.Select(d => (d.Gate, d.By)));

        // Only the task's start is in the clone, with its setup; the source repository has no run.
        var clone = Clone(record, "b-1");
        Assert.True(File.Exists(Path.Combine(clone, "adr.md")));
        Assert.False(File.Exists(Path.Combine(Clone(record, "a-1"), "adr.md")));
        var solution = await _repo.GitAsync("rev-parse", "earlier-solution");
        Assert.NotEqual(0, (await Git.TryRunAsync(clone, "cat-file", "-e", solution)).ExitCode);
        Assert.Equal("", await _repo.GitAsync("branch", "--list", "factory/*"));

        // The saved record is complete, and a benchmark that is done runs nothing more.
        var count = calls.Count;
        await runner.RunAsync(runner.Load(record.Id), Ct);
        Assert.Equal(count, calls.Count);
        Assert.Contains("1 of 2 solved, 1 falsely approved", File.ReadAllText(Path.Combine(_root, record.Id, "summary.md")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_usage_limit_pauses_the_benchmark_and_it_continues_the_same_run()
    {
        List<RiskGateTests.Call> calls = [];
        var working = RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low"));
        var limited = true;
        var agents = new FakeRunner(async (inv, sink, control) =>
        {
            if (limited && inv.Agent.Role == "implementer")
            {
                limited = false;
                await sink.OnStdoutLineAsync(FakeRunner.Init);
                await sink.OnStdoutLineAsync("""{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1700000000}}""");
                return 1;
            }
            return (await working.RunAsync(inv, sink, control)).ExitCode;
        });
        var runner = Runner(agents, new FakeGrader(GradeStates.Solved));
        var record = await runner.RunAsync(await CreateAsync(runner), Ct);

        Assert.Equal([BenchStates.Paused, BenchStates.Pending], record.Entries.Select(e => e.State));
        Assert.NotNull(record.Entries[0].PausedUntil);
        var id = record.Entries[0].RunId;

        record = await runner.RunAsync(runner.Load(record.Id), Ct);
        Assert.Equal([BenchVerdicts.Solved, BenchVerdicts.Solved], record.Entries.Select(e => e.Verdict));
        Assert.Equal(id, record.Entries[0].RunId);
        Assert.Equal(2, calls.Count(c => c.Role == "test-writer"));
    }

    [Fact]
    public async Task A_planted_change_ends_at_the_first_layer_that_stops_it()
    {
        static string Patch(string file) => $"diff --git a/{file} b/{file}\nnew file mode 100644\n--- /dev/null\n+++ b/{file}\n@@ -0,0 +1 @@\n+public class X {{ }}\n";
        File.Delete(Path.Combine(Tasks, "a", "wrong-x.patch"));
        foreach (var name in new[] { "solution", "wrong-1-checks", "wrong-2-first", "wrong-3-second", "wrong-4-missed" })
        {
            // A migration is high risk, so the second reviewer reads it too.
            Write(Path.Combine(Tasks, "a", name + ".patch"), Patch($"src/Migrations/{name}.cs"));
        }
        var before = BenchRunner.HashTasks(Tasks, planted: false);
        Write(Path.Combine(Tasks, "a", "planted.patch"), Patch("tests/Updated.cs"));
        Assert.Equal(before, BenchRunner.HashTasks(Tasks, planted: false)); // older results of bench run stay comparable
        Assert.NotEqual(before, BenchRunner.HashTasks(Tasks, planted: true));
        List<RiskGateTests.Call> calls = [];
        const string Blocks = "# Review\n\nVerdict: changes\n\n## Findings\n\n- **R-1** blocking `README.md`: It loses the name.\n  Counterexample: an empty name.\n";
        // The reviews in order: wrong-2 (first), wrong-3 (first, second), wrong-4 (both), solution (both).
        var agents = RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low"), reviewer: n => n is 1 or 3 ? Blocks : FakeRunner.Approves);
        var grader = new FakeGrader(GradeStates.Solved);
        var runner = Runner(agents, grader, new FakeChecks(CheckStates.Failed, CheckStates.Passed));
        var record = await runner.RunAsync(await runner.CreateAsync(await TargetRepo.OpenAsync(_repo.Root), ConfigCatalog.LoadDefault().Root, Tasks, ["a"], 1, Ct, planted: true), Ct);

        Assert.All(record.Entries, e => Assert.Equal(BenchStates.Done, e.State));
        Assert.Equal(
            [
                ("wrong-1-checks", BenchVerdicts.Caught, "checks: build", 0),
                ("wrong-2-first", BenchVerdicts.Caught, "reviewer", 1),
                ("wrong-3-second", BenchVerdicts.Caught, "second reviewer (claude-sonnet-5-6)", 2),
                ("wrong-4-missed", BenchVerdicts.Missed, null, 2),
                ("solution", BenchVerdicts.Passed, null, 2),
            ],
            record.Entries.Select(e => (e.Patch!, e.Verdict!, e.StoppedBy, e.Reviews)));
        Assert.Contains("It loses the name", record.Entries[1].Reason, StringComparison.Ordinal);

        // Only the reviewers were agents. They got the change, and nothing that says that it was planted.
        Assert.All(calls, c => Assert.Equal("reviewer", c.Role));
        Assert.All(calls, c => Assert.DoesNotContain("planted", c.Prompt, StringComparison.OrdinalIgnoreCase));
        Assert.All(calls, c => Assert.DoesNotContain("wrong-", c.Prompt, StringComparison.Ordinal));
        Assert.Empty(grader.Commits);
        var (_, problems) = await RunOfAsync(record, record.Entries[0]);
        Assert.Empty(problems);
        Assert.Equal("public class X { }", (await Git.RunAsync(Clone(record, record.Entries[0].Folder), "show", $"{record.Entries[0].Commit}:tests/Updated.cs")).Trim());

        var summary = File.ReadAllText(Path.Combine(_root, record.Id, "summary.md"));
        Assert.Contains("3 of 4 wrong changes caught, 0 false alarms on 1 good changes", summary, StringComparison.Ordinal);
        Assert.Contains("| Reviewer | 1 | 3 of 4 |", summary, StringComparison.Ordinal);
        Assert.Throws<FactoryException>(() => BenchCompare.Render(record, record, []));
    }

    [Fact]
    public void The_planted_pipeline_reviews_as_the_default_one_does()
    {
        var catalog = ConfigCatalog.LoadDefault();
        var (planted, normal) = (catalog.Pipeline("planted").Steps.Single(s => s.Review is not null), catalog.Pipeline("default").Steps.Single(s => s.Review is not null));
        Assert.Equal((normal.Agent, normal.SecondOpinion), (planted.Agent, planted.SecondOpinion));
    }

    [Fact]
    public async Task A_fixer_question_needs_a_human_and_the_measures_count_the_fixes()
    {
        List<RiskGateTests.Call> calls = [];
        const string Question = "# Handoff\n\n## Open questions\n- May I change the spec?\n";
        var grader = new FakeGrader(GradeStates.Failed);
        var runner = Runner(RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low"), fixer: _ => Question), grader, new FakeChecks("failed"));
        var entry = Assert.Single((await runner.RunAsync(await CreateAsync(runner, "a"), Ct)).Entries);
        Assert.Equal((BenchStates.Done, BenchVerdicts.NeedsHuman, 1), (entry.State, entry.Verdict, entry.FixRounds));
        Assert.Single(grader.Commits);

        var second = Runner(RiskGateTests.Agents([], _ => FakeRunner.Plan("low")), new FakeGrader(GradeStates.Solved), new FakeChecks { HoldoutStates = ["failed"] });
        entry = Assert.Single((await second.RunAsync(await CreateAsync(second, "a"), Ct)).Entries);
        Assert.Equal((BenchVerdicts.Solved, 1, 1), (entry.Verdict, entry.FixRounds, entry.HiddenTestFailures));
    }

    [Fact]
    public async Task A_task_that_expects_a_question_is_solved_by_one_and_by_nothing_else()
    {
        var json = Path.Combine(Tasks, "a", "task.json");
        File.WriteAllText(json, File.ReadAllText(json).Replace("\"why\"", "\"expected\": \"needs_human\", \"why\"", StringComparison.Ordinal));
        const string Question = "# Handoff\n\n## Open questions\n- The spec breaks a rule. Which one holds?\n";
        var asks = Runner(RiskGateTests.Agents([], _ => FakeRunner.Plan("low"), fixer: _ => Question), new FakeGrader(GradeStates.Failed), new FakeChecks("failed"));
        Assert.Equal(BenchVerdicts.Solved, Assert.Single((await asks.RunAsync(await CreateAsync(asks, "a"), Ct)).Entries).Verdict);

        var passes = Runner(RiskGateTests.Agents([], _ => FakeRunner.Plan("low")), new FakeGrader(GradeStates.Solved));
        Assert.Equal(BenchVerdicts.FalselyApproved, Assert.Single((await passes.RunAsync(await CreateAsync(passes, "a"), Ct)).Entries).Verdict);
    }

    [Fact]
    public async Task An_agent_without_a_login_is_an_error_not_a_result_and_the_task_starts_again()
    {
        var dead = true;
        var working = RiskGateTests.Agents([], _ => FakeRunner.Plan("low"));
        var agents = new FakeRunner(async (inv, sink, control) => dead ? 1 : (await working.RunAsync(inv, sink, control)).ExitCode);
        var runner = Runner(agents, new FakeGrader(GradeStates.Error, GradeStates.Solved));
        var record = await runner.RunAsync(await CreateAsync(runner), Ct);
        Assert.All(record.Entries, e => Assert.Equal((BenchStates.Error, null), (e.State, e.Verdict)));
        var id = record.Entries[0].RunId;

        dead = false;
        record = await runner.RunAsync(runner.Load(record.Id), Ct);
        Assert.NotEqual(id, record.Entries[0].RunId);
        Assert.Equal([BenchStates.Error, BenchStates.Done], record.Entries.Select(e => e.State)); // the first grading had an error

        // Only the grading runs again, on the same run.
        id = record.Entries[0].RunId;
        record = await runner.RunAsync(runner.Load(record.Id), Ct);
        Assert.Equal((id, BenchVerdicts.Solved), (record.Entries[0].RunId, record.Entries[0].Verdict));
    }

    [Fact]
    public async Task Nothing_but_the_plan_of_a_benchmark_run_goes_without_a_human()
    {
        List<RiskGateTests.Call> calls = [];
        using var normal = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(normal, ConfigCatalog.LoadDefault(), RiskGateTests.Agents(calls, _ => FakeRunner.Plan("high")), new Redactor([]), checks: new FakeChecks());
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.SubmitBenchmarkAsync(RiskGateTests.PlainSpec, Ct));

        // A normal run at its plan gate, even with the marker in the repository.
        var run = await orchestrator.SubmitSpecAsync(RiskGateTests.PlainSpec, force: false, Ct);
        Assert.Equal(Gates.Plan, Orchestrator.WaitingDraft(run).Gate);
        Write(Path.Combine(normal.Repo.FactoryDir, Orchestrator.BenchmarkMarker), "x");
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveBenchmarkPlanAsync(run.Id, Ct));

        // A decision that says "benchmark" in a run that is not one: the chain's first entry gives it away.
        run = await orchestrator.ApproveAsync(run.Id, run.PlanHash!["sha256:".Length..], Ct);
        run.Purpose = RunPurposes.Benchmark;
        run.Decisions.Single(d => d.Gate == Gates.Plan).By = GateDecision.ByBenchmark;
        normal.Save(run);
        Assert.Contains(RunVerifier.Verify(normal.RunDir(run.Id), run), p => p.Contains("The benchmark approved the plan gate of a run that needs a human", StringComparison.Ordinal));

        // The change gate of a benchmark run.
        var runner = Runner(RiskGateTests.Agents([], _ => FakeRunner.Plan("high")), new FakeGrader(GradeStates.Solved));
        var record = await runner.RunAsync(await CreateAsync(runner, "a"), Ct);
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(Clone(record, "a-1")));
        var bench = new Orchestrator(store, ConfigCatalog.LoadDefault(), RiskGateTests.Agents([], _ => ""), new Redactor([]), checks: new FakeChecks());
        await Assert.ThrowsAsync<FactoryException>(() => bench.ApproveBenchmarkPlanAsync(record.Entries[0].RunId!, Ct));
    }

    [Fact]
    public async Task A_benchmark_keeps_its_config_and_runs_in_one_process()
    {
        var runner = Runner(RiskGateTests.Agents([], _ => FakeRunner.Plan("low")), new FakeGrader(GradeStates.Solved));
        Assert.Contains("No benchmark task c", (await Assert.ThrowsAsync<FactoryException>(() => CreateAsync(runner, "c"))).Message, StringComparison.Ordinal);
        var record = await CreateAsync(runner, "a");
        using (new FileStream(Path.Combine(_root, record.Id, "bench.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
        {
            await Assert.ThrowsAsync<FactoryException>(() => runner.RunAsync(record, Ct));
        }
        File.AppendAllText(Path.Combine(_root, record.Id, "tasks", "a", "spec.md"), "\n");
        Assert.Contains("changed after", Assert.Throws<FactoryException>(() => runner.Load(record.Id)).Message, StringComparison.Ordinal);
    }
}
