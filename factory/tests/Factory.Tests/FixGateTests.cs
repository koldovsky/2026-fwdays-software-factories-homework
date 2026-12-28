using Factory.Agents;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;

namespace Factory.Tests;

public sealed class HandoffSummaryTests
{
    [Fact]
    public void Open_questions_that_say_none_are_no_questions()
    {
        var summary = HandoffSummary.Parse("Done.\n\n## Changes\n- a.cs: fixed\n\n## Open questions\n- None\n");

        Assert.False(summary.HasQuestions);
        Assert.Equal("Done.", summary.Intro);
        Assert.Equal("- a.cs: fixed", summary.SectionText("Changes"));
    }

    [Fact]
    public void Every_list_item_of_open_questions_counts_and_headings_in_code_do_not()
    {
        var summary = HandoffSummary.Parse("""
            ## Not done
            - The rename.

            ## Open questions
            - The spec and the rule conflict. The options:
              - (a) Suppress it.
              - (b) Rename it.

            ```
            ## Changes
            ```
            """);

        Assert.True(summary.HasQuestions);
        Assert.Equal(3, summary.OpenQuestions.Count);
        Assert.Null(summary.Section("Changes"));
        Assert.Contains("## Changes", summary.SectionText("Open questions"), StringComparison.Ordinal);
    }

    [Fact]
    public void A_summary_without_the_heading_has_no_questions()
    {
        Assert.False(HandoffSummary.Parse("I fixed it.").HasQuestions);
        Assert.Equal("", HandoffSummary.Parse("I fixed it.").SectionText("Not done"));
    }
}

public sealed class FixGateTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private const string Locked = "tests/HelloTests.cs";

    private const string Asks = """
        I could not fix the finding without breaking a rule of this run, so I changed no files.

        ## Changes
        - None.

        ## Verification
        - dotnet format: it fails on IDE1006.

        ## Not done
        - IDE1006 on `MeterName`: the spec fixes the name, and .editorconfig requires ALL_UPPER.

        ## Open questions
        - (a) Rename it to METER_NAME in the code and in the locked tests. I recommend this.
        - (b) Suppress IDE1006, as UIResponseWriter.cs:18 does.
        """;

    private const string Limit = "<limit>";

    private sealed record Call(string Role, string Prompt);

    /// <summary>
    /// The test writer, the implementer and a fixer whose n-th call (from 1) does what <paramref name="fixer"/> says:
    /// a summary text means it changes nothing and ends with that summary; null means it changes a file;
    /// <see cref="Limit"/> means the usage limit stops it.
    /// </summary>
    private static FakeRunner Agents(List<Call> calls, Func<int, string?> fixer) => new(async (inv, sink, control) =>
    {
        if (await FakeRunner.ReviewsAsync(inv, sink))
        {
            return 0;
        }
        calls.Add(new Call(inv.Agent.Role, inv.Prompt));
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        if (inv.Agent.Role == "fixer")
        {
            var n = calls.Count(c => c.Role == "fixer");
            if (fixer(n) == Limit)
            {
                await sink.OnStdoutLineAsync("""{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":4102444800}}""");
                try
                {
                    await Task.Delay(TimeSpan.FromMinutes(5), control.Token);
                }
                catch (OperationCanceledException)
                {
                }
                return 143;
            }
            if (fixer(n) is { } summary)
            {
                await sink.OnStdoutLineAsync(FakeRunner.ResultWith(summary));
                return 0;
            }
            File.WriteAllText(Path.Combine(inv.WorkspaceDir, "fix.txt"), $"fix {n}\n");
        }
        else
        {
            File.WriteAllText(Path.Combine(inv.WorkspaceDir, $"{inv.Agent.Role}.txt"), "work\n");
        }
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, FakeChecks checks)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        return (store, new Orchestrator(store, TestCatalog.NoRisk(), runner, new Redactor([]), checks: checks));
    }

    private static string Prefix(string? hash) => hash!["sha256:".Length..][..12];

    [Fact]
    public async Task A_fixer_that_asks_stops_the_run_at_the_fix_gate_and_the_answer_lets_it_finish()
    {
        List<Call> calls = [];
        var checks = new FakeChecks(CheckStates.Failed, CheckStates.Passed);
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks : null), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        // The fixer changed nothing and asked: the run waits for the human, and the checks did not run again.
        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Contains("the fixer made no change and asks you (2 open questions) about checks attempt 1: factory answer", run.Outcome, StringComparison.Ordinal);
        Assert.Single(checks.Requests);
        var (gate, file, hash) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Fix, "steps/03-implement/attempt-2/question.md", run.QuestionHash), (gate, file, hash));
        var implement = run.Steps.Single(s => s.Name == "implement");
        Assert.Equal(StepStates.Succeeded, implement.State);
        Assert.StartsWith("the fixer made no change; it asks the human", implement.Attempts[1].Outcome, StringComparison.Ordinal);
        Assert.Equal(StepStates.WaitingForHuman, run.Steps.Single(s => s.Name == "checks").State);

        var question = File.ReadAllText(Path.Combine(store.RunDir(run.Id), file));
        Assert.Contains("src/A.cs:3: CS1002: ; expected", question, StringComparison.Ordinal);
        Assert.Contains("## What the fixer did not do\n\n- IDE1006 on `MeterName`", question, StringComparison.Ordinal);
        Assert.Contains("- (a) Rename it to METER_NAME", question, StringComparison.Ordinal);
        Assert.Contains($"- {Locked}\n", question, StringComparison.Ordinal);
        Assert.Contains("waits for your answer", File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md")), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        run = await orchestrator.AnswerAsync(run.Id, Prefix(run.QuestionHash), "Option (a): rename it to METER_NAME. Leave the ADR.", [Locked], repin: false, Ct);

        // The fixer ran once more with the answer, and the checks passed. The answered fix did not use one of the two fixes.
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["test-writer", "implementer", "fixer", "fixer"], calls.Select(c => c.Role));
        var prompt = calls[^1].Prompt;
        Assert.Contains("a fix after the human's answer", prompt, StringComparison.Ordinal);
        Assert.Contains("# The human's answers", prompt, StringComparison.Ordinal);
        Assert.Contains("Option (a): rename it to METER_NAME. Leave the ADR.", prompt, StringComparison.Ordinal);
        Assert.Contains($"- {Locked}\n", prompt[prompt.IndexOf("# The human's answers", StringComparison.Ordinal)..], StringComparison.Ordinal);
        Assert.Contains("### The question it answers", prompt, StringComparison.Ordinal);
        Assert.Contains($"- {Locked} (the human allowed changes to it", prompt, StringComparison.Ordinal);
        var attempts = run.Steps.Single(s => s.Name == "implement").Attempts;
        Assert.Equal([null, null, run.QuestionHash], attempts.Select(a => a.Answers));

        Assert.Equal(2, checks.Requests.Count);
        Assert.Null(checks.Requests[0].Released);
        Assert.Equal([Locked], checks.Requests[1].Released!);
        var d = Assert.Single(run.Decisions, d => d.Gate == Gates.Fix);
        Assert.Equal((GateDecision.Answered, "human", run.QuestionHash), (d.Decision, d.By, d.Hash));

        var summary = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));
        Assert.Contains("answered by human", summary, StringComparison.Ordinal);
        Assert.Contains("Answer to the fixer: Option (a): rename it to METER_NAME. Leave the ADR. Allowed to change: `tests/HelloTests.cs`.", summary, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task The_fix_gate_takes_only_an_answer_to_the_question_that_waits()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => Asks), new FakeChecks(CheckStates.Failed));
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);
        var sha = Prefix(run.QuestionHash);

        Assert.Contains("factory answer", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, sha, Ct))).Message, StringComparison.Ordinal);
        Assert.Contains("factory answer", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.RejectAsync(run.Id, "no", Ct))).Message, StringComparison.Ordinal);
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.AnswerAsync(run.Id, sha, "  ", [], repin: false, Ct));
        Assert.Contains("does not match", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.AnswerAsync(run.Id, "deadbeefdead", "Rename it.", [], repin: false, Ct))).Message, StringComparison.Ordinal);
        var notLocked = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.AnswerAsync(run.Id, sha, "Rename it.", ["src/A.cs"], repin: false, Ct));
        Assert.Contains("Not one of them: src/A.cs", notLocked.Message, StringComparison.Ordinal);
        Assert.Contains(Locked, notLocked.Message, StringComparison.Ordinal);

        // Nothing above changed the run: it still waits for the same question.
        run = store.Load(run.Id)!;
        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.DoesNotContain(run.Decisions, d => d.Gate == Gates.Fix);

        // A second submit of the same request names the gate that waits.
        var dup = await Assert.ThrowsAsync<DuplicateRequestException>(() => orchestrator.SubmitSpecAsync(Specs.Valid, force: true, Ct));
        Assert.Contains($"waits for your answer to the fixer's question: factory answer {run.Id}", dup.Message, StringComparison.Ordinal);
        Assert.Contains("waits for your answer to the fixer's question", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ResumeAsync(run.Id, now: false, repin: false, Ct))).Message, StringComparison.Ordinal);

        run = await orchestrator.CancelAsync(run.Id, "the spec is wrong");
        Assert.Equal(RunStates.Cancelled, run.State);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_fixer_can_ask_again_after_an_answer_and_later_fixes_keep_every_answer()
    {
        List<Call> calls = [];
        var checks = new FakeChecks(CheckStates.Failed, CheckStates.Passed);
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n <= 2 ? Asks.Replace("(a)", $"(a{n})", StringComparison.Ordinal) : null), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);
        var first = run.QuestionHash;
        run = await orchestrator.AnswerAsync(run.Id, Prefix(first), "Suppress it.", [], repin: false, Ct);

        // The answered fixer asked again: a new question, in its own attempt folder, and the first one stays as it was.
        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.NotEqual(first, run.QuestionHash);
        Assert.Equal("steps/03-implement/attempt-3/question.md", run.QuestionFile);
        Assert.Contains("(a2)", File.ReadAllText(Path.Combine(store.RunDir(run.Id), run.QuestionFile!)), StringComparison.Ordinal);
        Assert.Contains("(a1)", File.ReadAllText(Path.Combine(store.RunDir(run.Id), "steps", "03-implement", "attempt-2", "question.md")), StringComparison.Ordinal);
        Assert.Single(checks.Requests);
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.AnswerAsync(run.Id, Prefix(first), "Again.", [], repin: false, Ct));

        run = await orchestrator.AnswerAsync(run.Id, Prefix(run.QuestionHash), "Rename it after all.", [Locked], repin: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        var prompt = calls[^1].Prompt;
        Assert.Contains("## Answer 1\n\nSuppress it.", prompt, StringComparison.Ordinal);
        Assert.Contains("## Answer 2\n\nRename it after all.", prompt, StringComparison.Ordinal);
        Assert.Equal(2, run.History.Count(h => h.Type == "fix.asked"));
        var summary = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));
        Assert.Contains("Answer to the fixer: Suppress it.", summary, StringComparison.Ordinal);
        Assert.Contains("Answer to the fixer: Rename it after all.", summary, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task An_answered_fix_that_the_usage_limit_stops_runs_again_with_the_answer_on_resume()
    {
        List<Call> calls = [];
        var checks = new FakeChecks(CheckStates.Failed, CheckStates.Passed);
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n switch { 1 => Asks, 2 => Limit, _ => null }), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);
        run = await orchestrator.AnswerAsync(run.Id, Prefix(run.QuestionHash), "Rename it.", [Locked], repin: false, Ct);
        Assert.Equal(RunStates.PausedQuota, run.State);

        run = await orchestrator.ResumeAsync(run.Id, now: true, repin: false, Ct);

        // The answer was not used up by the stopped attempt: the fixer ran with it again, before any new checks run.
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Contains("a fix after the human's answer", calls[^1].Prompt, StringComparison.Ordinal);
        Assert.Contains("Rename it.", calls[^1].Prompt, StringComparison.Ordinal);
        Assert.Equal(2, checks.Requests.Count);
        var attempts = run.Steps.Single(s => s.Name == "implement").Attempts;
        Assert.Equal([StepStates.PausedQuota, StepStates.Succeeded], attempts.Skip(2).Select(a => a.State));
        Assert.All(attempts.Skip(2), a => Assert.Equal(run.QuestionHash, a.Answers));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task An_answer_can_allow_a_suppression_that_the_guard_found()
    {
        List<Call> calls = [];
        var checks = new FakeChecks(CheckStates.Failed, CheckStates.Passed) { GuardFile = "src/Ext.cs" };
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks : null), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        var question = File.ReadAllText(Path.Combine(store.RunDir(run.Id), run.QuestionFile!));
        Assert.Contains("## Files with a guard finding", question, StringComparison.Ordinal);
        Assert.Contains("- src/Ext.cs\n", question, StringComparison.Ordinal);

        run = await orchestrator.AnswerAsync(run.Id, Prefix(run.QuestionHash), "Option (b): keep the pragma, as UIResponseWriter.cs does.", ["src/Ext.cs"], repin: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["src/Ext.cs"], checks.Requests[1].Released!);
        Assert.Contains("the suppression or setting that the guard found is allowed", calls[^1].Prompt, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_fixer_that_asks_nothing_and_changes_nothing_still_fails_the_run()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => "## Changes\n- None.\n\n## Open questions\n- None.\n"), new FakeChecks(CheckStates.Failed));
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.StartsWith("step implement: the fixer made no change", run.Outcome, StringComparison.Ordinal);
        Assert.Null(run.QuestionHash);
    }

    [Fact]
    public async Task An_edited_question_or_answer_fails_verification()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks : null), new FakeChecks(CheckStates.Failed, CheckStates.Passed));
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);
        run = await orchestrator.AnswerAsync(run.Id, Prefix(run.QuestionHash), "Rename it.", [Locked], repin: false, Ct);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), run));

        // An answer that releases more files than the human did, or another file than a locked one.
        var widened = store.Load(run.Id)!;
        widened.Decisions.Single(d => d.Gate == Gates.Fix).Allowed = [Locked, "src/A.cs"];
        var problems = RunVerifier.Verify(store.RunDir(run.Id), widened);
        Assert.Contains(problems, p => p.Contains("is not in the history", StringComparison.Ordinal));
        Assert.Contains(problems, p => p.Contains("allows a change to src/A.cs, which is not a file the test writer locked", StringComparison.Ordinal));

        var question = Path.Combine(store.RunDir(run.Id), run.QuestionFile!);
        File.AppendAllText(question, "- (c) Something else.\n");
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("question.md does not match its hash", StringComparison.Ordinal));
    }
}
