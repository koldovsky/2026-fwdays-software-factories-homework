using System.Text.Json;
using Factory.Agents;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Store;

namespace Factory.Tests;

public sealed class OrchestratorTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    /// <summary>These tests are about implement and checks, so they use the "nospec" pipeline. SpecGateTests cover the gate.</summary>
    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, ConfigCatalog? catalog = null, Redactor? redactor = null, FakeChecks? checks = null)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, catalog ?? TestCatalog.NoSpec(), runner, redactor ?? new Redactor([]), checks: checks ?? new FakeChecks())
        {
            PipelineName = "nospec",
        };
        return (store, orchestrator);
    }

    [Fact]
    public async Task Successful_run_records_a_complete_event_log_on_the_orphan_branch()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["implement", "checks"], run.Steps.Select(s => s.Name));
        var attempt = Assert.Single(run.Steps[0].Attempts);
        Assert.Equal(StepStates.Succeeded, attempt.State);
        Assert.Equal(4, attempt.EventCount);
        Assert.Equal(0.0421m, run.Usage.CostUsd);
        Assert.Equal("9.9.9", run.Pins.ClaudeCodeVersion);

        // Everything is committed on factory/runs.
        var files = (await _repo.GitAsync("ls-tree", "-r", "--name-only", RunStore.Branch)).Split('\n');
        var prefix = $"runs/{run.Id}/";
        var a1 = prefix + "steps/01-implement/attempt-1/";
        foreach (var expected in new[]
        {
            prefix + "run.json", prefix + "lock.json", prefix + "task.md", prefix + "summary.md",
            a1 + "events.jsonl", a1 + "stderr.log", a1 + "process.json",
            a1 + "agent-input/prompt.md", a1 + "agent-input/system.md",
            a1 + "agent-output/patch.diff", a1 + "agent-output/result.md",
        })
        {
            Assert.Contains(expected, files);
        }
        Assert.Equal("", await _repo.GitAsync("status", "--porcelain", "--untracked-files=all"));
        var storeStatus = await Git.RunAsync(store.WorktreePath, "status", "--porcelain");
        Assert.Equal("", storeStatus);

        // The committed run.json is the final one, and its chain verifies.
        var committed = JsonSerializer.Deserialize<RunRecord>(await _repo.GitAsync("show", $"{RunStore.Branch}:{prefix}run.json"), FactoryJson.Options)!;
        Assert.Equal(RunStates.Succeeded, committed.State);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), committed));
        Assert.Contains(committed.History, h => h.Type == "attempt.ended");
        var lockRecord = store.LoadLock(run.Id)!;
        Assert.Equal(LockRecord.Released, lockRecord.State);

        // Each event line wraps the original stream-json event.
        var lines = File.ReadAllLines(Path.Combine(store.RunDir(run.Id), "steps", "01-implement", "attempt-1", "events.jsonl"));
        Assert.Equal(4, lines.Length);
        using (var first = JsonDocument.Parse(lines[0]))
        {
            Assert.Equal(1, first.RootElement.GetProperty("seq").GetInt32());
            Assert.Equal("system", first.RootElement.GetProperty("event").GetProperty("type").GetString());
        }

        // The agent's result was committed as it arrived, before the attempt ended.
        var resultCommit = await _repo.GitAsync("log", "--format=%H", "--grep=agent result", RunStore.Branch);
        Assert.False(string.IsNullOrEmpty(resultCommit));
        var atResult = await _repo.GitAsync("show", $"{resultCommit}:{a1}events.jsonl");
        Assert.Equal(4, atResult.Split('\n').Length);

        // The orphan branch shares no history with the code, and main is untouched.
        Assert.NotEqual(0, (await Git.TryRunAsync(_repo.Root, "merge-base", "main", RunStore.Branch)).ExitCode);
        Assert.Equal("1", await _repo.GitAsync("rev-list", "--count", "main"));

        // The change is on the work branch, from the base commit.
        Assert.Equal("hello\n", await _repo.GitAsync("show", $"{run.WorkBranch}:hello.txt") + "\n");
        Assert.Equal(run.Pins.BaseCommit, await _repo.GitAsync("rev-parse", $"{run.WorkBranch}~1"));
        Assert.Contains("+hello", File.ReadAllText(Path.Combine(store.RunDir(run.Id), "steps", "01-implement", "attempt-1", "agent-output", "patch.diff")), StringComparison.Ordinal);

        // The workspace clone is gone.
        Assert.False(Directory.Exists(Path.Combine(FactoryPaths.WorkspacesRoot, $"{run.Id}-01-implement-1")));
    }

    [Fact]
    public async Task Agent_gets_workspace_and_inputs_outside_the_target_repo()
    {
        AgentInvocation? seen = null;
        string? prompt = null;
        var runner = new FakeRunner(async (inv, sink, _) =>
        {
            seen = inv;
            prompt = File.ReadAllText(Path.Combine(inv.InputDir, "prompt.md"));
            await sink.OnStdoutLineAsync(FakeRunner.Result);
            return 0;
        });
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        await orchestrator.SubmitAsync("Where am I", TestContext.Current.CancellationToken);

        Assert.NotNull(seen);
        Assert.StartsWith(FactoryPaths.WorkspacesRoot, seen.WorkspaceDir, StringComparison.OrdinalIgnoreCase);
        Assert.StartsWith(FactoryPaths.WorkspacesRoot, seen.InputDir, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Where am I", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Docker_start_failure_names_the_reason()
    {
        var runner = new FakeRunner(async (_, sink, _) =>
        {
            await sink.OnStderrLineAsync("docker: Error response from daemon: bind source path does not exist: /x");
            return 125;
        });
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        var run = await orchestrator.SubmitAsync("No container", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Contains("bind source path does not exist", run.Steps[0].Attempts[0].Outcome, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Workspace_does_not_contain_the_run_store()
    {
        string? branches = null;
        var runner = new FakeRunner(async (inv, sink, _) =>
        {
            branches = await Git.RunAsync(inv.WorkspaceDir, "branch", "--all", "--format=%(refname)");
            await sink.OnStdoutLineAsync(FakeRunner.Result);
            return 0;
        });
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        await orchestrator.SubmitAsync("Look around", TestContext.Current.CancellationToken);

        Assert.NotNull(branches);
        Assert.DoesNotContain("factory/runs", branches, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Secrets_never_reach_the_run_folder()
    {
        const string secret = "super-secret-token-value-123";
        var runner = new FakeRunner(async (inv, sink, _) =>
        {
            await sink.OnStdoutLineAsync(FakeRunner.Assistant($"the token is {secret}"));
            await sink.OnStderrLineAsync($"env CLAUDE_CODE_OAUTH_TOKEN={secret}");
            File.WriteAllText(Path.Combine(inv.WorkspaceDir, "config.txt"), $"token={secret}\n");
            await sink.OnStdoutLineAsync(FakeRunner.Result);
            return 0;
        });
        var (store, orchestrator) = await CreateAsync(runner, redactor: new Redactor([secret]));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Leak test", TestContext.Current.CancellationToken);

        var grep = await Git.TryRunAsync(_repo.Root, "grep", "-c", secret, RunStore.Branch);
        Assert.NotEqual(0, grep.ExitCode); // git grep exits 1 when nothing matches
        Assert.DoesNotContain(Directory.EnumerateFiles(store.RunDir(run.Id), "*", SearchOption.AllDirectories),
            f => File.ReadAllText(f).Contains(secret, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Missing_result_event_fails_the_run()
    {
        var runner = new FakeRunner(async (_, sink, _) =>
        {
            await sink.OnStdoutLineAsync(FakeRunner.Init);
            await sink.OnStdoutLineAsync("not json at all");
            return 1;
        });
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Will crash", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Failed, run.State);
        var attempt = run.Steps[0].Attempts[0];
        Assert.Equal(1, attempt.EventCount);
        Assert.Contains("no result event", attempt.Outcome, StringComparison.Ordinal);
        Assert.Contains("not json at all", File.ReadAllText(Path.Combine(store.RunDir(run.Id), attempt.Folder, "stdout.log")), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Output_token_limit_stops_the_attempt()
    {
        var root = Path.Combine(_repo.Root, "..", Path.GetFileName(_repo.Root) + "-config");
        CopyDirectory(TestCatalog.NoSpec().Root, root);
        var agentPath = Path.Combine(root, "agents", "implementer.json");
        File.WriteAllText(agentPath, File.ReadAllText(agentPath).Replace("400000", "50", StringComparison.Ordinal));

        var runner = new FakeRunner(async (_, sink, control) =>
        {
            for (var i = 0; i < 10 && !control.Token.IsCancellationRequested; i++)
            {
                await sink.OnStdoutLineAsync(FakeRunner.Assistant($"turn {i}", outputTokens: 20));
            }
            return control.Token.IsCancellationRequested ? 137 : 0;
        });
        var (store, orchestrator) = await CreateAsync(runner, ConfigCatalog.Load(root));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Talk a lot", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Equal(StepControl.OutputTokenLimit, run.Steps[0].Attempts[0].StopReason);
        Assert.Equal(3, run.Steps[0].Attempts[0].EventCount);
        FileUtil.DeleteDirectory(root);
    }

    [Fact]
    public async Task Operator_cancel_marks_the_run_cancelled()
    {
        using var cts = new CancellationTokenSource();
        var runner = new FakeRunner(async (_, sink, control) =>
        {
            await sink.OnStdoutLineAsync(FakeRunner.Init);
            await cts.CancelAsync();
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(10), control.Token);
            }
            catch (OperationCanceledException)
            {
                return 130;
            }
            return 0;
        });
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Stop me", cts.Token);

        Assert.Equal(RunStates.Cancelled, run.State);
        Assert.Equal(StepStates.Cancelled, run.Steps[0].State);
        Assert.Equal(LockRecord.Released, store.LoadLock(run.Id)!.State);
    }

    [Fact]
    public async Task Edited_event_log_fails_verification()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        var events = Path.Combine(store.RunDir(run.Id), "steps", "01-implement", "attempt-1", "events.jsonl");
        File.AppendAllText(events, "{\"seq\":99}\n");
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("events.jsonl", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Store_reopens_and_lists_runs_from_the_branch()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        var run1 = await orchestrator.SubmitAsync("First", TestContext.Current.CancellationToken);
        var run2 = await orchestrator.SubmitAsync("Second", TestContext.Current.CancellationToken);
        store.Dispose();

        // Remove the worktree folder: the store is rebuilt from the branch alone.
        var worktree = store.WorktreePath;
        FileUtil.DeleteDirectory(worktree);
        using var reopened = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var ids = reopened.ListRuns().Select(r => r.Id).ToList();
        Assert.Contains(run1.Id, ids);
        Assert.Contains(run2.Id, ids);
        Assert.Equal(run1.Id, reopened.ResolveId(run1.Id));
        Assert.Equal(RunStates.Succeeded, reopened.Load(run2.Id)!.State);
    }

    [Fact]
    public async Task Store_works_after_the_repository_is_moved()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        var run1 = await orchestrator.SubmitAsync("First", TestContext.Current.CancellationToken);
        store.Dispose();

        // Git keeps absolute paths in worktree links, so a move leaves them pointing at the old folder.
        var moved = _repo.Root + "-moved";
        Directory.Move(_repo.Root, moved);
        try
        {
            using var reopened = await RunStore.OpenAsync(await TargetRepo.OpenAsync(moved));
            var run2 = await new Orchestrator(reopened, TestCatalog.NoSpec(), FakeRunner.Succeeding(), new Redactor([]), checks: new FakeChecks()) { PipelineName = "nospec" }
                .SubmitAsync("Second", TestContext.Current.CancellationToken);

            Assert.Equal(RunStates.Succeeded, run2.State);
            Assert.Equal(RunStates.Succeeded, reopened.Load(run1.Id)!.State);
            Assert.Empty(RunVerifier.Verify(reopened.RunDir(run2.Id), reopened.Load(run2.Id)!));
        }
        finally
        {
            Directory.Move(moved, _repo.Root);
        }
    }

    [Fact]
    public async Task Checks_step_checks_the_work_commit_and_records_a_verified_report()
    {
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding(), checks: checks);
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Succeeded, run.State);
        var request = Assert.Single(checks.Requests);
        Assert.Equal(run.WorkCommit, request.HeadCommit);
        Assert.Equal(run.WorkBranch, request.HeadBranch);
        Assert.Equal(run.Pins.BaseCommit, request.BaseCommit);
        Assert.Equal("dotnet", request.Stack.Name);
        Assert.Contains("dotnet", run.Pins.Stacks!.Keys);

        var attempt = Assert.Single(run.Steps[1].Attempts);
        Assert.Equal(StepStates.Succeeded, attempt.State);
        Assert.Equal(run.WorkCommit, attempt.Commit);
        Assert.NotNull(attempt.ReportHash);
        var files = (await _repo.GitAsync("ls-tree", "-r", "--name-only", RunStore.Branch)).Split('\n');
        Assert.Contains($"runs/{run.Id}/steps/02-checks/attempt-1/checks.json", files);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    /// <summary>The implementer writes hello.txt; each fixer call writes fix.txt with new content, so it makes a change.</summary>
    private static FakeRunner ImplementerAndFixer(List<(string Prompt, bool SawImplementerFile, bool SawReport)> fixerCalls) => new(async (inv, sink, _) =>
    {
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        if (inv.Agent.Role == "fixer")
        {
            fixerCalls.Add((inv.Prompt,
                File.Exists(Path.Combine(inv.WorkspaceDir, "hello.txt")),
                File.Exists(Path.Combine(inv.InputDir, "checks", "checks.json"))));
            File.WriteAllText(Path.Combine(inv.WorkspaceDir, "fix.txt"), $"fix {fixerCalls.Count}\n");
        }
        else
        {
            File.WriteAllText(Path.Combine(inv.WorkspaceDir, "hello.txt"), "hello\n");
        }
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    [Fact]
    public async Task Failed_checks_go_to_the_fixer_and_pass_after_the_fix()
    {
        List<(string Prompt, bool SawImplementerFile, bool SawReport)> fixerCalls = [];
        var checks = new FakeChecks(Factory.Checks.CheckStates.Failed, Factory.Checks.CheckStates.Passed);
        var (store, orchestrator) = await CreateAsync(ImplementerAndFixer(fixerCalls), checks: checks);
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Succeeded, run.State);
        var (prompt, sawImplementerFile, sawReport) = Assert.Single(fixerCalls);
        Assert.Contains("Add a hello file", prompt, StringComparison.Ordinal);
        Assert.Contains("src/A.cs:3: CS1002: ; expected", prompt, StringComparison.Ordinal);
        Assert.Contains("fix 1 of 2", prompt, StringComparison.Ordinal);
        Assert.True(sawImplementerFile, "The fixer works on top of the implementer's commit.");
        Assert.True(sawReport, "The fixer gets the full check report as input.");

        // The fix is attempt 2 of the implement step; the checks ran again on the fixed commit.
        var implement = run.Steps[0];
        Assert.Equal(["implementer", "fixer"], implement.Attempts.Select(a => a.Agent));
        Assert.Equal(2, checks.Requests.Count);
        Assert.Equal(implement.Attempts[0].Commit, checks.Requests[0].HeadCommit);
        Assert.Equal(implement.Attempts[1].Commit, checks.Requests[1].HeadCommit);
        Assert.Equal(run.WorkCommit, checks.Requests[1].HeadCommit);
        Assert.Equal([StepStates.Failed, StepStates.Succeeded], run.Steps[1].Attempts.Select(a => a.State));
        Assert.Contains("fixer", run.Pins.Agents.Keys);
        Assert.Contains(run.History, e => e.Type == "attempt.started" && e.Data.GetValueOrDefault("fixes")?.Contains("02-checks/attempt-1", StringComparison.Ordinal) == true);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Checks_that_keep_failing_fail_the_run_after_the_last_fix()
    {
        List<(string Prompt, bool SawImplementerFile, bool SawReport)> fixerCalls = [];
        var checks = new FakeChecks(Factory.Checks.CheckStates.Failed);
        var (store, orchestrator) = await CreateAsync(ImplementerAndFixer(fixerCalls), checks: checks);
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Equal(2, fixerCalls.Count);
        Assert.Equal(3, checks.Requests.Count);
        Assert.Equal(StepStates.Succeeded, run.Steps[0].State);
        Assert.Equal(StepStates.Failed, run.Steps[1].State);
        Assert.Contains("CS1002", run.Outcome, StringComparison.Ordinal);
        Assert.Contains("after 2 fix attempts", run.Outcome, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_fix_that_changes_nothing_fails_the_run_without_running_the_checks_again()
    {
        var checks = new FakeChecks(Factory.Checks.CheckStates.Failed);
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding(), checks: checks);
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Single(checks.Requests);
        Assert.Equal(StepStates.Failed, run.Steps[0].State);
        Assert.Equal("the fixer made no change", run.Steps[0].Attempts[1].Outcome);
        Assert.StartsWith("step implement: the fixer made no change", run.Outcome, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Checks_do_not_run_when_the_agent_step_fails()
    {
        var checks = new FakeChecks();
        var runner = new FakeRunner(async (_, sink, _) =>
        {
            await sink.OnStderrLineAsync("boom");
            return 1;
        });
        var (store, orchestrator) = await CreateAsync(runner, checks: checks);
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Will fail", TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Empty(checks.Requests);
        Assert.Equal(StepStates.Pending, run.Steps[1].State);
    }

    [Fact]
    public async Task Edited_check_report_fails_verification()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        var report = Path.Combine(store.RunDir(run.Id), "steps", "02-checks", "attempt-1", "checks.json");
        File.WriteAllText(report, File.ReadAllText(report).Replace("\"passed\"", "\"failed\"", StringComparison.Ordinal));
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("checks.json", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_same_request_again_starts_no_run_and_names_the_earlier_one()
    {
        var runner = FakeRunner.Succeeding();
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        var first = await orchestrator.SubmitAsync("Fix the SSL check", TestContext.Current.CancellationToken);

        // Case and spacing do not make a request new.
        var ex = await Assert.ThrowsAsync<DuplicateRequestException>(
            () => orchestrator.SubmitAsync("  fix the   SSL check ", TestContext.Current.CancellationToken));

        Assert.Equal([first.Id], ex.RunIds);
        Assert.Contains(first.Id, ex.Message, StringComparison.Ordinal);
        Assert.Contains("--force", ex.Message, StringComparison.Ordinal);
        Assert.Single(store.ListRuns());
        Assert.Single(runner.Invocations);
    }

    [Fact]
    public async Task Force_starts_a_new_run_and_records_the_runs_it_repeats()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        using var _ = store;
        var first = await orchestrator.SubmitAsync("Add a hello file", TestContext.Current.CancellationToken);

        var second = await orchestrator.SubmitAsync("Add a hello file", force: true, TestContext.Current.CancellationToken);

        Assert.Equal(RunStates.Succeeded, second.State);
        Assert.Equal([first.Id], second.DuplicateOf);
        Assert.Contains(second.History, e => e.Type == "run.created" && e.Data.GetValueOrDefault("duplicateOf") == first.Id);
        Assert.Empty(RunVerifier.Verify(store.RunDir(second.Id), store.Load(second.Id)!));
    }

    [Fact]
    public async Task A_failed_run_also_blocks_the_same_request_until_force()
    {
        var failing = new FakeRunner(async (_, sink, _) =>
        {
            await sink.OnStderrLineAsync("boom");
            return 1;
        });
        var (store, orchestrator) = await CreateAsync(failing);
        using var _ = store;
        var first = await orchestrator.SubmitAsync("Will fail", TestContext.Current.CancellationToken);
        Assert.Equal(RunStates.Failed, first.State);

        var ex = await Assert.ThrowsAsync<DuplicateRequestException>(() => orchestrator.SubmitAsync("Will fail", TestContext.Current.CancellationToken));
        Assert.Contains("did not succeed", ex.Message, StringComparison.Ordinal);
        Assert.Equal(RunStates.Failed, (await orchestrator.SubmitAsync("Will fail", force: true, TestContext.Current.CancellationToken)).State);
    }

    [Fact]
    public async Task A_live_run_blocks_the_same_request_even_with_force()
    {
        using var release = new SemaphoreSlim(0);
        using var started = new SemaphoreSlim(0);
        var blocking = new FakeRunner(async (_, sink, _) =>
        {
            started.Release();
            await release.WaitAsync(TestContext.Current.CancellationToken);
            await sink.OnStdoutLineAsync(FakeRunner.Result);
            return 0;
        });
        var (store, orchestrator) = await CreateAsync(blocking);
        using var _ = store;
        var firstTask = orchestrator.SubmitAsync("Slow work", TestContext.Current.CancellationToken);
        await started.WaitAsync(TestContext.Current.CancellationToken);

        var ex = await Assert.ThrowsAsync<DuplicateRequestException>(
            () => orchestrator.SubmitAsync("Slow work", force: true, TestContext.Current.CancellationToken));
        Assert.Contains("still running", ex.Message, StringComparison.Ordinal);

        release.Release();
        Assert.Equal(RunStates.Succeeded, (await firstTask).State);
    }

    [Fact]
    public async Task A_pipeline_with_checks_needs_a_checks_runner()
    {
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, ConfigCatalog.LoadDefault(), FakeRunner.Succeeding(), new Redactor([]));

        var ex = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.SubmitAsync("x", TestContext.Current.CancellationToken));
        Assert.Contains("checks runner", ex.Message, StringComparison.Ordinal);
    }

    private static void CopyDirectory(string from, string to)
    {
        foreach (var dir in Directory.EnumerateDirectories(from, "*", SearchOption.AllDirectories))
        {
            Directory.CreateDirectory(dir.Replace(from, to, StringComparison.Ordinal));
        }
        Directory.CreateDirectory(to);
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            File.Copy(file, file.Replace(from, to, StringComparison.Ordinal), overwrite: true);
        }
    }
}
