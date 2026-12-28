using Factory.Agents;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;
using Factory.Workspaces;

namespace Factory.Tests;

public class HoldoutJudgeTests
{
    private static readonly IReadOnlyList<AcceptanceCriterion> Criteria = SpecDocument.Parse(Specs.Valid).Criteria;

    private static readonly RedReport Hidden = new()
    {
        State = RedStates.Red,
        Commit = "abc",
        Files = [new("test/Tls.Tests/TlsHoldoutTests.cs", "1111")],
        Tests = [new("test/Tls.Tests/Tls.Tests.csproj", "Tls.Tests.TlsHoldoutTests.AC1_expired_by_one_day [net10.0]", "Assert.Equal() Failure")],
    };

    private static readonly HashSet<string> Classes = ["TlsHoldoutTests"];

    [Fact]
    public void Hidden_classes_are_the_classes_the_hidden_files_declare()
    {
        Assert.Equal(["TlsHoldoutTests", "Helper"], Holdout.DeclaredClasses(["public class TlsHoldoutTests { private sealed record Helper(int X); }"]));
        Assert.True(Holdout.InClasses("Tls.Tests.TlsHoldoutTests.AC1_expired_by_one_day(days: 1) [net10.0]", Classes));
        Assert.False(Holdout.InClasses("Tls.Tests.TlsTests.AC1_expired [net10.0]", Classes));
    }

    [Fact]
    public void Passing_hidden_tests_pass_and_only_hidden_classes_count()
    {
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["test/Tls.Tests/Tls.Tests.csproj"] =
            [
                new("Tls.Tests.TlsHoldoutTests.AC1_expired_by_one_day [net10.0]", "Passed", null),
                new("Tls.Tests.TlsHoldoutTests.AC2_no_certificate [net10.0]", "Passed", null),
                new("Tls.Tests.TlsTests.AC1_expired [net10.0]", "Failed", "a visible test: the kept check judges it, not this one"),
            ],
        };
        var (report, tests, findings) = Holdout.Judge(Hidden, Criteria, Classes, results, new Dictionary<string, IReadOnlyList<Finding>>(), ["test/Tls.Tests/TlsHoldoutTests.cs"]);
        Assert.Empty(findings);
        Assert.Equal(CheckStates.Passed, report.State);
        Assert.Equal("2 of 2 hidden tests pass", report.Summary);
        Assert.Equal([new HoldoutCriterion("AC-1", 1, 0), new HoldoutCriterion("AC-2", 1, 0)], report.Criteria);
        Assert.Equal(2, tests.Count);
    }

    [Fact]
    public void A_failure_names_the_criterion_and_the_message_and_never_the_test_or_its_file()
    {
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["test/Tls.Tests/Tls.Tests.csproj"] =
            [
                new("Tls.Tests.TlsHoldoutTests.AC1_expired_by_one_day [net10.0]", "Failed",
                    "Assert.Equal() Failure: Strings differ\nExpected: \"expired\"\nActual:   \"valid\"\n   at TlsHoldoutTests.cs:line 12"),
            ],
        };
        var (report, _, findings) = Holdout.Judge(Hidden, Criteria, Classes, results, new Dictionary<string, IReadOnlyList<Finding>>(), ["test/Tls.Tests/TlsHoldoutTests.cs"]);
        var f = Assert.Single(findings);
        Assert.Equal(CheckStates.Failed, report.State);
        Assert.Null(f.File);
        Assert.StartsWith("A hidden test of AC-1 fails: Assert.Equal() Failure: Strings differ / Expected: \"expired\"", f.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("TlsHoldoutTests", f.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("expired_by_one_day", f.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void The_message_keeps_the_expected_and_actual_values_from_the_whole_failure_message()
    {
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["test/Tls.Tests/Tls.Tests.csproj"] =
            [
                new("Tls.Tests.TlsHoldoutTests.AC1_expired_by_one_day [net10.0]", "Failed", "Assert.Equal() Failure: Strings differ",
                    "Assert.Equal() Failure: Strings differ\r\n           ↓ (pos 0)\r\nExpected: \"Hello, Bob!\"\r\nActual:   \"\"\r\n           ↑ (pos 0)"),
            ],
        };
        var (_, tests, findings) = Holdout.Judge(Hidden, Criteria, Classes, results, new Dictionary<string, IReadOnlyList<Finding>>(), []);
        Assert.Equal("A hidden test of AC-1 fails: Assert.Equal() Failure: Strings differ / Expected: \"Hello, Bob!\" / Actual:   \"\"", Assert.Single(findings).Message);
        Assert.Contains("↓ (pos 0)", Assert.Single(tests).Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_hidden_test_that_did_not_run_or_does_not_build_fails()
    {
        var empty = new Dictionary<string, IReadOnlyList<TestOutcome>> { ["test/Tls.Tests/Tls.Tests.csproj"] = [] };
        var (_, _, missing) = Holdout.Judge(Hidden, Criteria, Classes, empty, new Dictionary<string, IReadOnlyList<Finding>>(), []);
        Assert.Equal("A hidden test of AC-1 did not run. It failed before the change and must pass after it.", Assert.Single(missing).Message);

        var notBuilt = new Dictionary<string, IReadOnlyList<Finding>>
        {
            ["test/Tls.Tests/Tls.Tests.csproj"] = [new("CS1061", "'SslHealthCheck' does not contain a definition for 'Expiry'", "test/Tls.Tests/TlsHoldoutTests.cs", 9)],
        };
        var (report, _, errors) = Holdout.Judge(Hidden, Criteria, Classes, new Dictionary<string, IReadOnlyList<TestOutcome>>(), notBuilt, ["test/Tls.Tests/TlsHoldoutTests.cs"]);
        var e = Assert.Single(errors);
        Assert.Null(e.File);
        Assert.Equal("The hidden tests do not build with the change: CS1061: 'SslHealthCheck' does not contain a definition for 'Expiry'", e.Message);
        Assert.Equal("the hidden tests do not build with the change (1 test projects)", report.Summary);
    }

    [Fact]
    public void A_message_that_names_the_hidden_class_or_test_is_hidden_too()
    {
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["test/Tls.Tests/Tls.Tests.csproj"] =
            [
                new("Tls.Tests.TlsHoldoutTests.AC1_expired_by_one_day [net10.0]", "Failed",
                    "The type initializer for 'Tls.Tests.TlsHoldoutTests' threw in AC1_expired_by_one_day; SslHealthCheck was null"),
            ],
        };
        var (_, _, findings) = Holdout.Judge(Hidden, Criteria, Classes, results, new Dictionary<string, IReadOnlyList<Finding>>(), []);
        Assert.Equal("A hidden test of AC-1 fails: The type initializer for 'Tls.Tests.(hidden)' threw in (hidden); SslHealthCheck was null", Assert.Single(findings).Message);

        var notBuilt = new Dictionary<string, IReadOnlyList<Finding>> { ["test/Tls.Tests/Tls.Tests.csproj"] = [new("CS0117", "'TlsHoldoutTests' does not contain 'X'")] };
        var (_, _, errors) = Holdout.Judge(new RedReport { NeedTheChange = ["test/Tls.Tests/Tls.Tests.csproj"] }, Criteria, Classes, new Dictionary<string, IReadOnlyList<TestOutcome>>(), notBuilt, []);
        Assert.DoesNotContain("TlsHoldoutTests", Assert.Single(errors).Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Dropping_one_hidden_file_leaves_the_others_required()
    {
        const string A = "test/A/A.csproj";
        const string B = "test/B/B.csproj";
        var hidden = new RedReport
        {
            State = RedStates.Red,
            Commit = "abc",
            Files = [new("test/A/OneHoldoutTests.cs", "1"), new("test/A/TwoHoldoutTests.cs", "2"), new("test/B/ThreeHoldoutTests.cs", "3")],
            Tests = [new(A, "A.OneHoldoutTests.AC1_x [net10.0]", null), new(A, "A.TwoHoldoutTests.AC1_y [net10.0]", null)],
            NeedTheChange = [B],
        };
        HashSet<string> dropped = ["test/A/OneHoldoutTests.cs", "test/B/ThreeHoldoutTests.cs"];
        HashSet<string> kept = ["TwoHoldoutTests"];
        var none = new Dictionary<string, IReadOnlyList<Finding>>();

        var remaining = Holdout.WithoutDropped(hidden, dropped, new HashSet<string> { "OneHoldoutTests", "ThreeHoldoutTests" }, kept);
        var passing = new Dictionary<string, IReadOnlyList<TestOutcome>> { [A] = [new("A.TwoHoldoutTests.AC1_y [net10.0]", "Passed", null)] };
        Assert.Empty(Holdout.Judge(remaining, Criteria, kept, passing, none, []).Findings);

        // A test of a file that the human did not drop must still run.
        var nothing = new Dictionary<string, IReadOnlyList<TestOutcome>> { [A] = [] };
        Assert.Equal("A hidden test of AC-1 did not run. It failed before the change and must pass after it.",
            Assert.Single(Holdout.Judge(remaining, Criteria, kept, nothing, none, []).Findings).Message);
        Assert.Same(hidden, Holdout.WithoutDropped(hidden, new HashSet<string>(), new HashSet<string>(), kept));
    }

    [Fact]
    public void The_red_check_of_hidden_tests_counts_only_failures_in_their_classes()
    {
        var sources = new Dictionary<string, string> { ["test/T/HelloHoldoutTests.cs"] = "public class HelloHoldoutTests { public void AC1_twice() { } }" };
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["test/T/T.csproj"] = [new("T.HelloTests.AC1_once [net10.0]", "Failed", "visible"), new("T.HelloHoldoutTests.AC1_twice [net10.0]", "Passed", null)],
        };
        var criteria = SpecDocument.Parse(RiskGateTests.PlainSpec).Criteria;
        var (report, findings) = RedTests.Judge(criteria, sources, results, new Dictionary<string, IReadOnlyList<Finding>>(), onlyClasses: Holdout.DeclaredClasses(sources.Values));
        Assert.Equal(RedStates.NotRed, report.State);
        Assert.Contains(findings, f => f.Rule == "red");
        var (counted, _) = RedTests.Judge(criteria, sources, results, new Dictionary<string, IReadOnlyList<Finding>>());
        Assert.Equal(RedStates.Red, counted.State);
    }

    [Fact]
    public void The_holdout_step_has_one_place_in_the_pipeline()
    {
        var root = Path.Combine(Path.GetTempPath(), "factory-holdout-pipeline-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(Path.Combine(root, "pipelines"));
        try
        {
            void Write(string steps) => File.WriteAllText(Path.Combine(root, "pipelines", "p.json"), $$"""{ "name": "p", "version": 1, "steps": [ {{steps}} ] }""");
            const string Spec = """{ "name": "spec", "agent": "spec-writer", "gate": "spec" }""";
            const string Tests = """{ "name": "tests", "agent": "test-writer", "red": "dotnet" }""";
            const string Hidden = """{ "name": "holdout", "agent": "holdout-writer", "red": "dotnet", "holdout": true }""";
            const string Implement = """{ "name": "implement", "agent": "implementer" }""";
            const string Checks = """{ "name": "checks", "checks": "dotnet", "fix": { "agent": "fixer" } }""";

            Write($"{Spec}, {Tests}, {Hidden}, {Implement}, {Checks}");
            Assert.True(ConfigCatalog.Load(root).Pipeline("p").Steps[2].Holdout);

            foreach (var wrong in new[]
            {
                $"{Spec}, {Hidden}, {Tests}, {Implement}, {Checks}",
                $"{Spec}, {Tests}, {Implement}, {Checks}, {Hidden}",
                $"{Spec}, {Tests}, {Hidden}, {Hidden.Replace("\"holdout\",", "\"holdout2\",", StringComparison.Ordinal)}, {Implement}, {Checks}",
                $"{Spec}, {Tests}, {Hidden.Replace("\"red\": \"dotnet\", ", "", StringComparison.Ordinal)}, {Implement}, {Checks}",
            })
            {
                Write(wrong);
                Assert.Contains("\"holdout\" is for one agent step", Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p")).Message, StringComparison.Ordinal);
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}

/// <summary>An agent's clone holds only what its branch reaches: not the run store, not other branches, not the hidden tests.</summary>
public sealed class WorkspaceIsolationTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    [Fact]
    public async Task A_clone_of_one_branch_cannot_read_the_objects_of_another()
    {
        var main = await _repo.GitAsync("rev-parse", "HEAD");
        await _repo.GitAsync("checkout", "--quiet", "-b", "factory/holdout/x");
        File.WriteAllText(Path.Combine(_repo.Root, "HiddenHoldoutTests.cs"), "class HiddenHoldoutTests { }\n");
        await _repo.GitAsync("add", ".");
        await _repo.GitAsync("commit", "--quiet", "-m", "hidden");
        var hidden = await _repo.GitAsync("rev-parse", "HEAD");
        var blob = await _repo.GitAsync("rev-parse", "HEAD:HiddenHoldoutTests.cs");
        await _repo.GitAsync("checkout", "--quiet", "main");

        var ws = await Workspace.CreateAsync(await TargetRepo.OpenAsync(_repo.Root), "isolation-" + Guid.NewGuid().ToString("N")[..8], "main", main, "factory/work/x");
        try
        {
            Assert.NotEqual(0, (await Git.TryRunAsync(ws.Path, "cat-file", "-e", hidden)).ExitCode);
            Assert.NotEqual(0, (await Git.TryRunAsync(ws.Path, "cat-file", "-e", blob)).ExitCode);
            Assert.DoesNotContain(hidden, (await Git.TryRunAsync(ws.Path, "cat-file", "--batch-all-objects", "--batch-check")).StdOut, StringComparison.Ordinal);
        }
        finally
        {
            ws.Delete();
        }
    }
}

/// <summary>The holdout step on the real default pipeline.</summary>
public sealed class HoldoutFlowTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, FakeChecks checks)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        return (store, new Orchestrator(store, ConfigCatalog.LoadDefault(), runner, new Redactor([]), checks: checks));
    }

    [Fact]
    public async Task The_hidden_tests_live_on_their_own_branch_and_no_later_agent_can_reach_them()
    {
        List<RiskGateTests.Call> calls = [];
        var seen = new List<string>();
        void Observe(AgentInvocation inv)
        {
            if (inv.Agent.Role is "implementer" or "reviewer")
            {
                var branch = $"factory/holdout/{inv.RunId}";
                var hidden = Git.TryRunAsync(_repo.Root, "rev-parse", "--verify", "--quiet", branch).GetAwaiter().GetResult().StdOut.Trim();
                var readable = Git.TryRunAsync(inv.WorkspaceDir, "cat-file", "-e", hidden).GetAwaiter().GetResult().ExitCode == 0;
                var present = File.Exists(Path.Combine(inv.WorkspaceDir, FakeChecks.HiddenFile.Replace('/', Path.DirectorySeparatorChar)))
                    || Directory.EnumerateFiles(inv.InputDir, "*", SearchOption.AllDirectories).Any(f => f.Contains("holdout", StringComparison.OrdinalIgnoreCase));
                seen.Add($"{inv.Agent.Role}: object {(readable ? "readable" : "unreachable")}, file {(present ? "present" : "absent")}");
            }
        }
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low"), observe: Observe), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(RiskGateTests.PlainSpec, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["planner", "test-writer", "holdout-writer", "implementer", "reviewer"], calls.Select(c => c.Role));
        Assert.Equal(["implementer: object unreachable, file absent", "reviewer: object unreachable, file absent"], seen);

        // The hidden branch starts at the test writer's commit; the work branch never holds the hidden commit or file.
        var red = run.Steps.Single(s => s.Name == "tests").Attempts[^1].Commit;
        Assert.Equal($"factory/holdout/{run.Id}", run.HoldoutBranch);
        Assert.Equal(run.HoldoutCommit, await _repo.GitAsync("rev-parse", run.HoldoutBranch!));
        Assert.Equal(red, await _repo.GitAsync("rev-parse", run.HoldoutCommit + "^"));
        Assert.NotEqual(0, (await Git.TryRunAsync(_repo.Root, "merge-base", "--is-ancestor", run.HoldoutCommit!, run.WorkCommit!)).ExitCode);
        Assert.NotEqual(0, (await Git.TryRunAsync(_repo.Root, "cat-file", "-e", $"{run.WorkCommit}:{FakeChecks.HiddenFile}")).ExitCode);

        // The holdout writer's red check is against the test writer's commit; the checks get the hidden tests and a folder outside the attempt.
        var holdoutRed = checks.RedRequests[1];
        Assert.Equal((ChecksModes.Holdout, red, run.HoldoutBranch, run.HoldoutCommit), (holdoutRed.Mode, holdoutRed.BaseCommit, holdoutRed.HeadBranch, holdoutRed.HeadCommit));
        var full = Assert.Single(checks.Requests);
        Assert.Equal(FakeChecks.HiddenFile, Assert.Single(full.Holdout!.Files).Path);
        Assert.Equal(Path.Combine(store.RunDir(run.Id), "steps", "06-checks", "holdout-1"), full.HoldoutDir);
        Assert.Contains("# The tests that the implementer sees", calls.Single(c => c.Role == "holdout-writer").Prompt, StringComparison.Ordinal);
        Assert.Contains("hidden tests for the same criteria", calls.Single(c => c.Role == "implementer").Prompt, StringComparison.Ordinal);

        var summary = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));
        Assert.Contains($"Hidden tests: red: 1 test fails without the change, at commit {run.HoldoutCommit![..12]} on {run.HoldoutBranch}; on the last checked commit: 1 of 1 hidden tests pass.", summary, StringComparison.Ordinal);
        Assert.Contains("- Hidden tests: 1 of 1 hidden tests pass (`steps/06-checks/holdout-1/holdout.json`)", File.ReadAllText(Path.Combine(store.RunDir(run.Id), run.ChangeFile!)), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        File.AppendAllText(Path.Combine(store.RunDir(run.Id), "steps", "06-checks", "holdout-1", "holdout.json"), " ");
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("holdout-1/holdout.json is missing or does not match", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_holdout_retry_replaces_the_failed_commit_on_the_test_writers_commit()
    {
        List<RiskGateTests.Call> calls = [];
        var attempts = 0;
        void Scratch(AgentInvocation inv)
        {
            if (inv.Agent.Role != "holdout-writer")
            {
                return;
            }
            var scratch = Path.Combine(inv.WorkspaceDir, "scratch.txt");
            if (++attempts == 1)
            {
                File.WriteAllText(scratch, "trial\n");
            }
            else
            {
                File.Delete(scratch);
            }
        }
        var checks = new FakeChecks { RedStates = [CheckStates.Passed, CheckStates.Failed, CheckStates.Passed] };
        var (store, orchestrator) = await CreateAsync(RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low"), observe: Scratch), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(RiskGateTests.PlainSpec, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(2, attempts);
        var red = run.Steps.Single(s => s.Name == "tests").Attempts[^1].Commit;
        Assert.Equal(red, await _repo.GitAsync("rev-parse", run.HoldoutCommit + "^"));
        Assert.Equal(FakeChecks.HiddenFile, await _repo.GitAsync("diff", "--name-only", red!, run.HoldoutCommit!));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_failing_hidden_test_reaches_the_fixer_as_a_criterion_and_a_message()
    {
        List<RiskGateTests.Call> calls = [];
        var checks = new FakeChecks { HoldoutStates = [CheckStates.Failed] };
        var (store, orchestrator) = await CreateAsync(RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low")), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(RiskGateTests.PlainSpec, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["planner", "test-writer", "holdout-writer", "implementer", "fixer", "reviewer"], calls.Select(c => c.Role));
        var fixer = calls.Single(c => c.Role == "fixer");
        Assert.Contains("holdout: A hidden test of AC-1 fails: Assert.Equal() Failure: Expected: hello hello, Actual: hello", fixer.Prompt, StringComparison.Ordinal);
        Assert.Contains("The holdout check runs hidden tests", fixer.Prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("HelloHoldoutTests", fixer.Prompt, StringComparison.Ordinal);
        Assert.Contains("checks/checks.json", fixer.Inputs);
        Assert.DoesNotContain(fixer.Inputs, i => i.Contains("holdout", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(2, checks.Requests.Count);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task The_human_can_drop_a_hidden_test_that_the_fixer_says_the_spec_rules_out()
    {
        List<RiskGateTests.Call> calls = [];
        const string Disagrees = "I changed no files.\n\n## Not done\n- AC-1's hidden test.\n\n## Open questions\n- The hidden test of AC-1 asks for `hello hello`; the spec says `hello`. Drop it?\n";
        var checks = new FakeChecks { HoldoutStates = [CheckStates.Failed, CheckStates.Failed, CheckStates.Failed] };
        var (store, orchestrator) = await CreateAsync(RiskGateTests.Agents(calls, _ => FakeRunner.Plan("low"), fixer: n => n == 1 ? Disagrees : null), checks);
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(RiskGateTests.PlainSpec, force: false, Ct);
        Assert.Equal(Gates.Fix, Orchestrator.WaitingDraft(run).Gate);

        run = await orchestrator.AnswerAsync(run.Id, run.QuestionHash!["sha256:".Length..][..12], "The hidden test is wrong: drop it.", [FakeChecks.HiddenFile], repin: false, Ct);

        Assert.Contains(FakeChecks.HiddenFile, checks.Requests[^1].Released!);
        Assert.Contains("A hidden test file in this list no longer runs.", calls.Last(c => c.Role == "fixer").Prompt, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }
}
