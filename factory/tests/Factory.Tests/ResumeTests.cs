using Factory.Agents;
using Factory.Model;
using Factory.Security;
using Factory.Store;

namespace Factory.Tests;

public class UsageLimitTests
{
    private static (AttemptRecorder Recorder, StepControl Control) Recorder()
    {
        var dir = Path.Combine(Path.GetTempPath(), "factory-tests", Guid.NewGuid().ToString("N")[..12]);
        Directory.CreateDirectory(dir);
        var control = new StepControl(CancellationToken.None);
        return (new AttemptRecorder(dir, new Redactor([]), control, 0, _ => Task.CompletedTask, null), control);
    }

    [Fact]
    public async Task A_rejected_rate_limit_event_stops_the_attempt_and_gives_the_reset_time()
    {
        var (recorder, control) = Recorder();

        await recorder.OnStdoutLineAsync("""{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","resetsAt":1797900000,"utilization":0.9}}""");
        Assert.Null(control.StopReason);

        await recorder.OnStdoutLineAsync("""{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1797900000}}""");

        Assert.Equal(StepControl.UsageLimit, control.StopReason);
        Assert.Equal(DateTimeOffset.FromUnixTimeSeconds(1797900000), recorder.UsageLimit!.ResetsAt);
    }

    [Fact]
    public async Task Only_a_retry_that_waits_for_the_usage_limit_stops_the_attempt()
    {
        var (recorder, control) = Recorder();

        // An overload or a short rate limit: Claude Code retries it by itself.
        await recorder.OnStdoutLineAsync("""{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"retry_delay_ms":2000,"error_status":429,"error":"rate_limit"}""");
        Assert.Null(control.StopReason);

        await recorder.OnStdoutLineAsync("""{"type":"system","subtype":"api_retry","attempt":2,"error_status":429,"error":"rate_limit","rate_limit_type":"five_hour","resets_at":1797900000}""");
        Assert.Equal(StepControl.UsageLimit, control.StopReason);
        Assert.Contains("five_hour", recorder.UsageLimit!.Evidence, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_turn_that_ends_on_429_is_a_usage_limit()
    {
        var (recorder, control) = Recorder();

        await recorder.OnStdoutLineAsync("""{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"You've hit your limit","num_turns":1}""");

        Assert.Null(control.StopReason);
        Assert.Equal(429, recorder.Result!.ApiErrorStatus);
        Assert.Equal(StepStates.PausedQuota, Orchestrator.Judge(1, null, recorder.Result, null, recorder.UsageLimit).State);
    }

    [Fact]
    public void A_usage_limit_pauses_and_does_not_fail_but_a_finished_result_still_succeeds()
    {
        var signal = new UsageLimitSignal("rate_limit_event rejected", DateTimeOffset.Parse("2026-12-21T18:00:00Z", System.Globalization.CultureInfo.InvariantCulture));
        var ok = new AgentResultEvent(false, "success", "done", new UsageTotals());

        var (state, outcome) = Orchestrator.Judge(143, StepControl.UsageLimit, null, null, signal);
        Assert.Equal(StepStates.PausedQuota, state);
        Assert.Contains("resets at 2026-12-21 18:00 UTC", outcome, StringComparison.Ordinal);

        // A warning that the agent got past does not undo its work.
        Assert.Equal(StepStates.Succeeded, Orchestrator.Judge(0, null, ok, null, signal).State);
        // The operator's Ctrl+C still wins.
        Assert.Equal(StepStates.Cancelled, Orchestrator.Judge(143, StepControl.Cancelled, null, null, signal).State);
    }
}

public sealed class ResumeTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private const string Rejected = """{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":4102444800}}""";

    private sealed record Call(string Role, string Prompt);

    /// <summary>
    /// Agents that hit the usage limit on the attempts listed in <paramref name="limited"/> (counted over all agent
    /// calls, from 1): they write part of their work, then the limit refuses them and they wait until stopped, as
    /// Claude Code does. Other calls succeed.
    /// </summary>
    private static FakeRunner Agents(List<Call> calls, params int[] limited) => new(async (inv, sink, control) =>
    {
        calls.Add(new Call(inv.Agent.Role, inv.Prompt));
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        File.AppendAllText(Path.Combine(inv.WorkspaceDir, "work.txt"), $"{inv.Agent.Role} {calls.Count}\n");
        if (limited.Contains(calls.Count))
        {
            await sink.OnStdoutLineAsync(Rejected);
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(5), control.Token);
            }
            catch (OperationCanceledException)
            {
            }
            return 143;
        }
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, FakeChecks? checks = null)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        return (store, new Orchestrator(store, TestCatalog.NoSpec(), runner, new Redactor([]), checks: checks ?? new FakeChecks()) { PipelineName = "nospec" });
    }

    [Fact]
    public async Task A_run_pauses_at_the_usage_limit_and_resumes_from_its_work_so_far()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, 1));
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a work file", Ct);

        Assert.Equal(RunStates.PausedQuota, run.State);
        Assert.Equal(DateTimeOffset.FromUnixTimeSeconds(4102444800), run.PausedUntil);
        Assert.Equal(StepStates.PausedQuota, run.Steps[0].Attempts[0].State);
        Assert.False(store.LoadLock(run.Id)!.IsLive(DateTimeOffset.UtcNow));
        Assert.NotNull(run.WorkCommit);
        Assert.Contains(run.History, h => h.Type == "run.paused");

        // A paused run is live: the same request does not start again.
        var dup = await Assert.ThrowsAsync<DuplicateRequestException>(() => orchestrator.SubmitAsync("Add a work file", force: true, Ct));
        Assert.Contains($"factory resume {run.Id}", dup.Message, StringComparison.Ordinal);

        // Before the reset, resume says when.
        var early = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ResumeAsync(run.Id, now: false, repin: false, Ct));
        Assert.Contains("--now", early.Message, StringComparison.Ordinal);

        run = await orchestrator.ResumeAsync(run.Id, now: true, repin: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Null(run.PausedUntil);
        Assert.Equal([StepStates.PausedQuota, StepStates.Succeeded], run.Steps[0].Attempts.Select(a => a.State));
        Assert.Contains("continues an earlier one", calls[1].Prompt, StringComparison.Ordinal);
        // The second attempt started from the first one's work.
        Assert.Equal("implementer 1\nimplementer 2\n", await _repo.GitAsync("show", $"{run.WorkCommit}:work.txt") + "\n");
        Assert.Contains(run.History, h => h.Type == "run.resumed" && h.Data["from"] == RunStates.PausedQuota);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_fixer_stopped_by_the_limit_resumes_at_the_checks_with_its_fixes_left()
    {
        List<Call> calls = [];
        var checks = new FakeChecks(Factory.Checks.CheckStates.Failed, Factory.Checks.CheckStates.Failed, Factory.Checks.CheckStates.Passed);
        var (store, orchestrator) = await CreateAsync(Agents(calls, 2), checks);
        using var _ = store;

        var run = await orchestrator.SubmitAsync("Add a work file", Ct);
        Assert.Equal(RunStates.PausedQuota, run.State);
        Assert.Equal(["implementer", "fixer"], calls.Select(c => c.Role));

        run = await orchestrator.ResumeAsync(run.Id, now: true, repin: false, Ct);

        // The checks run again on the work so far; the fixer gets both of its fixes, since the paused one did not count.
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["implementer", "fixer", "fixer"], calls.Select(c => c.Role));
        Assert.Equal(3, checks.Requests.Count);
        Assert.Equal(StepStates.Succeeded, run.Steps[0].State);
        Assert.Equal(["implementer", "fixer", "fixer"], run.Steps[0].Attempts.Select(a => a.Agent));
    }

    [Fact]
    public async Task A_run_whose_orchestrator_stopped_is_taken_over_and_its_attempt_abandoned()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, 1));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Add a work file", Ct);

        // Make it look like an orchestrator died in the middle of the attempt.
        run.State = RunStates.Running;
        run.PausedUntil = null;
        run.Steps[0].State = StepStates.Running;
        run.Steps[0].Attempts[0].State = StepStates.Running;
        store.Save(run);
        var stale = DateTimeOffset.UtcNow.AddMinutes(-10);
        store.SaveLock(run.Id, new LockRecord { Owner = "dead", State = LockRecord.Held, AcquiredAt = stale, LeaseExpiresAt = stale.AddMinutes(2) });

        run = await orchestrator.ResumeAsync(run.Id, now: false, repin: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal([StepStates.Abandoned, StepStates.Succeeded], run.Steps[0].Attempts.Select(a => a.State));
        Assert.Contains(run.History, h => h.Type == "attempt.abandoned");
    }

    [Fact]
    public async Task A_live_run_and_a_finished_run_do_not_resume()
    {
        var (store, orchestrator) = await CreateAsync(FakeRunner.Succeeding());
        using var _ = store;
        var run = await orchestrator.SubmitAsync("Add a hello file", Ct);

        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ResumeAsync(run.Id, now: true, repin: false, Ct));

        run.State = RunStates.Running;
        store.Save(run);
        store.SaveLock(run.Id, new LockRecord { Owner = "other", State = LockRecord.Held, AcquiredAt = DateTimeOffset.UtcNow, LeaseExpiresAt = DateTimeOffset.UtcNow.AddMinutes(2) });
        var held = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ResumeAsync(run.Id, now: true, repin: false, Ct));
        Assert.Contains("held by an orchestrator", held.Message, StringComparison.Ordinal);
    }
}
