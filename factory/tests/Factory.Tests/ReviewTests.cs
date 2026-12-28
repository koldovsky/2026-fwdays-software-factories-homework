using Factory.Agents;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;

namespace Factory.Tests;

public class ReviewDocumentTests
{
    private static readonly HashSet<string> Files = ["src/Publisher.cs", "test/PublisherTests.cs"];

    private const string Changes = """
        # Review

        Verdict: changes

        ## Findings

        - **R-1** blocking `src/Publisher.cs:33`: PublishAsync clears the last values on every report.
          A health check that is not in the next report keeps no value.
          Counterexample: report 1 has checks a and b; report 2 has only a. The gauge for b disappears,
          but the spec says it keeps its last value.
          Criterion: AC-3
        - **R-2** minor `test/PublisherTests.cs`: The test name does not say which criterion it checks.

        ## Notes

        I checked AC-1 and AC-2 against the code; both are right.
        """;

    [Fact]
    public void A_review_gives_its_verdict_and_findings_with_counterexamples()
    {
        var review = ReviewDocument.Parse(Changes, Files.Contains);

        Assert.True(review.IsValid, string.Join("; ", review.Errors));
        Assert.Equal(ReviewDocument.Changes, review.Verdict);
        var r1 = review.Findings[0];
        Assert.Equal(("R-1", "blocking", "src/Publisher.cs:33", "AC-3"), (r1.Id, r1.Severity, r1.Location, r1.Criterion));
        Assert.Equal("PublishAsync clears the last values on every report. A health check that is not in the next report keeps no value.", r1.Claim);
        Assert.Equal("report 1 has checks a and b; report 2 has only a. The gauge for b disappears, but the spec says it keeps its last value.", r1.Counterexample);
        Assert.Equal(("R-2", "minor", "test/PublisherTests.cs", (int?)null), (review.Findings[1].Id, review.Findings[1].Severity, review.Findings[1].Location, review.Findings[1].Line));
        Assert.StartsWith("I checked AC-1", review.Notes, StringComparison.Ordinal);

        // The stored form parses to the same findings.
        var again = ReviewDocument.Parse(review.Render(), Files.Contains);
        Assert.True(again.IsValid);
        Assert.Equal(review.Findings, again.Findings);
    }

    [Fact]
    public void An_approval_with_no_findings_is_valid()
    {
        var review = ReviewDocument.Parse("# Review\n\nVerdict: approve\n\n## Findings\n\n- None\n", Files.Contains);
        Assert.True(review.IsValid, string.Join("; ", review.Errors));
        Assert.Empty(review.Findings);
    }

    [Theory]
    [InlineData("Review\n\nVerdict: approve\n\n## Findings\n\n- None", "The first line must be '# Review'.")]
    [InlineData("# Review\n\n## Findings\n\n- None", "Give one line 'Verdict: approve' or 'Verdict: changes'")]
    [InlineData("# Review\n\nVerdict: approve", "The '## Findings' section is missing.")]
    [InlineData("# Review\n\nVerdict: changes\n\n## Findings\n\n- **R-1** blocking `src/Publisher.cs:3`: It is wrong.", "R-1 is blocking but has no 'Counterexample:' line.")]
    [InlineData("# Review\n\nVerdict: changes\n\n## Findings\n\n- **R-1** minor `src/Publisher.cs:3`: A name.", "The verdict is 'changes', but no finding is blocking.")]
    [InlineData("# Review\n\nVerdict: approve\n\n## Findings\n\n- **R-1** blocking `src/Publisher.cs:3`: Wrong.\n  Counterexample: x.", "The verdict is 'approve', but a finding is blocking.")]
    [InlineData("# Review\n\nVerdict: approve\n\n## Findings\n\n- **R-1** minor `src/Other.cs:3`: A name.", "R-1: 'src/Other.cs' is not a file of the repository at the reviewed commit.")]
    [InlineData("# Review\n\nVerdict: approve\n\n## Findings\n\n- **R-1** minor `/workspace/src/Publisher.cs`: A name.", "is not a path relative to the repository root.")]
    [InlineData("# Review\n\nVerdict: approve\n\n## Findings\n\n- **R-1** minor `src/Publisher.cs`: A.\n- **R-1** minor `src/Publisher.cs`: B.", "R-1 is used twice.")]
    [InlineData("# Review\n\nVerdict: approve\n\n## Findings\n\nThe code looks fine.", "this line is not part of a finding")]
    [InlineData("# Review\n\nVerdict: approve\n\n## Findings\n\n- None\n\n## Summary\n\nFine.", "Unknown section '## Summary'.")]
    public void The_validator_names_what_is_wrong(string text, string error)
    {
        var review = ReviewDocument.Parse(text, Files.Contains);
        Assert.False(review.IsValid);
        Assert.Contains(review.Errors, e => e.Contains(error, StringComparison.Ordinal));
    }

    [Fact]
    public void A_review_step_needs_a_fixer_and_names_the_checks_before_it()
    {
        var root = Path.Combine(Path.GetTempPath(), "factory-review-pipeline-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(Path.Combine(root, "pipelines"));
        try
        {
            void Write(string steps) => File.WriteAllText(Path.Combine(root, "pipelines", "p.json"), $$"""{ "name": "p", "version": 1, "steps": [ {{steps}} ] }""");
            const string Implement = """{ "name": "implement", "agent": "implementer" }, { "name": "checks", "checks": "dotnet", "fix": { "agent": "fixer" } }""";

            Write(Implement + """, { "name": "review", "agent": "reviewer", "review": "checks", "fix": { "agent": "fixer" } }""");
            Assert.Equal("checks", ConfigCatalog.Load(root).Pipeline("p").Steps[2].Review);

            Write(Implement + """, { "name": "review", "agent": "reviewer", "review": "checks" }""");
            Assert.Contains("\"review\" is for an agent step with \"fix\"", Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p")).Message, StringComparison.Ordinal);

            Write(Implement + """, { "name": "review", "agent": "reviewer", "review": "implement", "fix": { "agent": "fixer" } }""");
            Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p"));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}

public sealed class ReviewGateTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string Asks(string file = "implementer.txt") => $"""
        # Review

        Verdict: changes

        ## Findings

        - **R-1** blocking `{file}:1`: The handshake ignores the token.
          Counterexample: cancel the token during the handshake; the check waits for the full timeout.
          Criterion: AC-1
        - **R-2** minor `{file}`: A clearer name.
        """;

    private const string Approves = """
        # Review

        Verdict: approve

        ## Findings

        - **R-1** minor `implementer.txt`: A clearer name.
        """;

    private const string FixerDisagrees = """
        The finding is wrong, so I changed no files.

        ## Changes
        - None.

        ## Verification
        - I read SslHealthCheck.cs.

        ## Not done
        - R-1: the token reaches the handshake at line 12.

        ## Open questions
        - None
        """;

    private sealed record Call(string Role, string Prompt, string[] Inputs, string? Diff);

    /// <summary>
    /// The reviewer ends its n-th call (from 1) with <paramref name="reviewer"/>(n). The fixer's n-th call changes a
    /// file when <paramref name="fixer"/>(n) is null, and else changes nothing and ends with that summary. The others write a file.
    /// </summary>
    private const string Limit = "<limit>";

    private static FakeRunner Agents(List<Call> calls, Func<int, string> reviewer, Func<int, string?>? fixer = null, bool reviewerWrites = false) => new(async (inv, sink, control) =>
    {
        var diff = Path.Combine(inv.InputDir, "change.diff");
        calls.Add(new Call(inv.Agent.Role, inv.Prompt,
            [.. Directory.EnumerateFiles(inv.InputDir, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(inv.InputDir, f).Replace('\\', '/'))],
            File.Exists(diff) ? File.ReadAllText(diff) : null));
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        var n = calls.Count(c => c.Role == inv.Agent.Role);
        if (inv.Agent.Role == "reviewer")
        {
            if (reviewerWrites)
            {
                File.WriteAllText(Path.Combine(inv.WorkspaceDir, "review.txt"), "x\n");
            }
            await sink.OnStdoutLineAsync(FakeRunner.ResultWith(reviewer(n)));
            return 0;
        }
        if (inv.Agent.Role == "fixer" && fixer?.Invoke(n) == Limit)
        {
            File.WriteAllText(Path.Combine(inv.WorkspaceDir, "fixer.txt"), "part\n");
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
        if (inv.Agent.Role == "fixer" && fixer?.Invoke(n) is { } summary)
        {
            await sink.OnStdoutLineAsync(FakeRunner.ResultWith(summary));
            return 0;
        }
        File.WriteAllText(Path.Combine(inv.WorkspaceDir, $"{inv.Agent.Role}.txt"), $"work {n}\n");
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, FakeChecks checks)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        return (store, new Orchestrator(store, TestCatalog.NoRisk(), runner, new Redactor([]), checks: checks));
    }

    private static string Prefix(string? hash) => hash!["sha256:".Length..][..12];

    private static string Summary(RunStore store, RunRecord run) => File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));

    [Fact]
    public async Task Blocking_findings_go_to_the_fixer_and_the_checks_and_the_review_run_again()
    {
        List<Call> calls = [];
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks() : Approves), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["test-writer", "implementer", "reviewer", "fixer", "reviewer"], calls.Select(c => c.Role));
        Assert.Equal(2, checks.Requests.Count);

        // The reviewer reads the spec, the diff and the check report, and nothing that the implementer said.
        var review = calls[2];
        Assert.Contains("change.diff", review.Inputs);
        Assert.Contains("checks/checks.json", review.Inputs);
        Assert.Contains("spec.md", review.Inputs);
        Assert.Contains("+work 1", review.Diff, StringComparison.Ordinal);
        Assert.DoesNotContain("I added hello.txt.", review.Prompt, StringComparison.Ordinal);
        Assert.Contains("# What the change must do", review.Prompt, StringComparison.Ordinal);

        // The fixer gets the blocking finding with its counterexample, as a new attempt of the implement step.
        var fix = calls[3].Prompt;
        Assert.Contains("- **R-1** `implementer.txt:1`: The handshake ignores the token.\n  Counterexample: cancel the token", fix, StringComparison.Ordinal);
        Assert.Contains("review round 1 of 2", fix, StringComparison.Ordinal);
        Assert.Contains("review.md", calls[3].Inputs);
        var reviewStep = run.Steps.Single(s => s.Name == "review");
        var implement = run.Steps.Single(s => s.Name == "implement");
        Assert.Equal(reviewStep.Attempts[0].ReviewHash, implement.Attempts[^1].Reviews);
        Assert.Equal(["the reviewer asks for changes (1 blocking, 1 minor findings)", "the reviewer approves (1 minor findings)"], reviewStep.Attempts.Select(a => a.Outcome));

        var summary = Summary(store, run);
        Assert.Contains("Review (2 reviews): the last one (`steps/05-review/attempt-2/review.md`) approves the change:", summary, StringComparison.Ordinal);
        Assert.Contains("- **R-1** minor `implementer.txt`: A clearer name.", summary, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task After_the_rounds_the_run_waits_and_the_human_can_accept_the_change()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => Asks()), new FakeChecks());
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["test-writer", "implementer", "reviewer", "fixer", "reviewer", "fixer", "reviewer"], calls.Select(c => c.Role));
        Assert.Contains("the reviewer asks for changes (1 blocking finding), and 1 blocking finding remains after 2 review rounds: factory approve", run.Outcome, StringComparison.Ordinal);
        var (gate, file, hash) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Review, "steps/05-review/attempt-3/review-gate.md", run.ReviewHash), (gate, file, hash));
        var text = File.ReadAllText(Path.Combine(store.RunDir(run.Id), file));
        Assert.Contains("Counterexample: cancel the token", text, StringComparison.Ordinal);
        Assert.Contains("waits for your decision", Summary(store, run), StringComparison.Ordinal);
        Assert.Contains("factory approve", Assert.Throws<FactoryException>(() => orchestrator.AnswerAsync(run.Id, Prefix(hash), "x", [], false, Ct).GetAwaiter().GetResult()).Message, StringComparison.Ordinal);
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, "00000000", Ct));

        run = await orchestrator.ApproveAsync(run.Id, Prefix(hash), Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(7, calls.Count);
        Assert.Contains("approved by human", Summary(store, run), StringComparison.Ordinal);
        Assert.Contains("the change went on with those findings", Summary(store, run), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_rejection_sends_the_note_to_the_fixer_for_one_more_round()
    {
        List<Call> calls = [];
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n <= 3 ? Asks() : Approves), checks);
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);
        Assert.Equal(RunStates.WaitingForHuman, run.State);

        run = await orchestrator.RejectAsync(run.Id, "R-1 is right: pass the token to AuthenticateAsClientAsync.", Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["fixer", "reviewer"], calls.Skip(7).Select(c => c.Role));
        Assert.Equal(4, checks.Requests.Count);
        var fix = calls[7].Prompt;
        Assert.Contains("# The human's note", fix, StringComparison.Ordinal);
        Assert.Contains("R-1 is right: pass the token to AuthenticateAsClientAsync.", fix, StringComparison.Ordinal);
        Assert.Contains("a fix after the human's note", fix, StringComparison.Ordinal);
        var d = Assert.Single(run.Decisions, d => d.Gate == Gates.Review);
        Assert.Equal(d.Hash, run.Steps.Single(s => s.Name == "implement").Attempts[^1].Reviews);
        Assert.Contains("rejected by human", Summary(store, run), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_fixer_that_disagrees_and_changes_nothing_takes_the_run_to_the_gate()
    {
        List<Call> calls = [];
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => Asks(), _ => FixerDisagrees), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["test-writer", "implementer", "reviewer", "fixer"], calls.Select(c => c.Role));
        Assert.Single(checks.Requests);
        Assert.Contains("the fixer made no change for its blocking finding", run.Outcome, StringComparison.Ordinal);
        var (gate, file, _) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Review, "steps/03-implement/attempt-2/review-gate.md"), (gate, file));
        Assert.Contains("### Not done\n- R-1: the token reaches the handshake at line 12.", File.ReadAllText(Path.Combine(store.RunDir(run.Id), file)), StringComparison.Ordinal);
        Assert.Equal(StepStates.Succeeded, run.Steps.Single(s => s.Name == "implement").State);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task An_invalid_review_goes_back_once_with_the_errors()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks("src/Nowhere.cs") : FakeRunner.Approves), new FakeChecks());
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Contains("'src/Nowhere.cs' is not a file of the repository at the reviewed commit", calls[^1].Prompt, StringComparison.Ordinal);
        Assert.StartsWith("the review is not valid (2 errors)", run.Steps.Single(s => s.Name == "review").Attempts[0].Outcome, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_reviewer_that_changes_files_fails_the_run()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Approves, reviewerWrites: true), new FakeChecks());
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Equal("step review: the reviewer changed files in the repository", run.Outcome);
    }

    [Fact]
    public async Task A_review_fix_that_the_usage_limit_stops_resumes_at_the_checks_and_keeps_its_round()
    {
        List<Call> calls = [];
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks() : Approves, n => n == 1 ? Limit : null), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);
        Assert.Equal(RunStates.PausedQuota, run.State);

        run = await orchestrator.ResumeAsync(run.Id, now: true, repin: false, Ct);

        // The checks run on the partial fix, and the reviewer reads it again. The stopped fix used no round.
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["test-writer", "implementer", "reviewer", "fixer", "reviewer"], calls.Select(c => c.Role));
        Assert.Equal(2, checks.Requests.Count);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task The_checks_after_a_review_fix_get_their_fixes_again()
    {
        List<Call> calls = [];
        // Checks: pass, then after the review fix: fail, fail, pass. The two failures use the two fixes of that round.
        var checks = new FakeChecks(CheckStates.Passed, CheckStates.Failed, CheckStates.Failed, CheckStates.Passed);
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => n == 1 ? Asks() : Approves), checks);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["test-writer", "implementer", "reviewer", "fixer", "fixer", "fixer", "reviewer"], calls.Select(c => c.Role));
        Assert.Contains("fix 2 of 2", calls[5].Prompt, StringComparison.Ordinal);
    }
}
