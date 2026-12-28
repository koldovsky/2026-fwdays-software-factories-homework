using Factory.Agents;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;

namespace Factory.Tests;

public static class Adrs
{
    public const string Valid = """
        # ADR: Export health check results as OpenTelemetry metrics

        ## Context
        The request asks for metrics of health check results. `HealthChecks.UI` keeps results in its own store. No project depends on OpenTelemetry now.

        ## Options considered

        ### OpenTelemetry API package
        Add `OpenTelemetry.Api` to a new project `HealthChecks.OpenTelemetry`. Good: the standard; no exporter choice. Bad: a new dependency.

        ### System.Diagnostics.Metrics only
        Use the `Meter` type of the runtime. Good: no new package. Bad: consumers must wire the listener themselves.

        ## Decision
        Chosen: System.Diagnostics.Metrics only
        The runtime type is enough for counters and histograms, and OpenTelemetry reads it. No consumer gets a new package.

        ## Consequences
        - A new `HealthCheckMetrics` type publishes one histogram per check.
        - Later exporters read the meter by its name.

        ## Related ADRs
        - None

        ## Open questions
        - None
        """;

    public static string Superseding(int number) => Valid.Replace("## Related ADRs\n- None", $"## Related ADRs\n- Supersedes {number:D4}: the earlier metrics decision.", StringComparison.Ordinal);
}

public class AdrDocumentTests
{
    [Fact]
    public void A_valid_adr_gives_its_options_and_the_chosen_one()
    {
        var doc = AdrDocument.Parse("Here is the ADR.\r\n\r\n" + Adrs.Valid.Replace("\n", "\r\n", StringComparison.Ordinal));

        Assert.True(doc.IsValid, string.Join("; ", doc.Errors));
        Assert.Equal("Export health check results as OpenTelemetry metrics", doc.Title);
        Assert.Equal(["OpenTelemetry API package", "System.Diagnostics.Metrics only"], doc.Options.Select(o => o.Name));
        Assert.Equal("System.Diagnostics.Metrics only", doc.Chosen);
        Assert.Empty(doc.Supersedes);
        Assert.Empty(doc.OpenQuestions);
        Assert.StartsWith("# ADR: Export", doc.Text, StringComparison.Ordinal);
    }

    [Fact]
    public void An_adr_is_told_from_a_spec_by_its_title()
    {
        Assert.True(AdrDocument.IsAdr("Some text first.\n\n" + Adrs.Valid));
        Assert.True(AdrDocument.IsAdr("# adr: lower case"));
        Assert.False(AdrDocument.IsAdr(Specs.Valid));
        Assert.False(AdrDocument.IsAdr("no heading at all"));
    }

    [Theory]
    [InlineData("### System.Diagnostics.Metrics only\nUse the `Meter` type of the runtime. Good: no new package. Bad: consumers must wire the listener themselves.\n", "", "there is 1 option")]
    [InlineData("Chosen: System.Diagnostics.Metrics only", "Chosen: Prometheus", "'Chosen: Prometheus' names no option")]
    [InlineData("Chosen: System.Diagnostics.Metrics only", "We use the runtime meter.", "the first line must be 'Chosen: <option name>'")]
    [InlineData("## Consequences\n- A new `HealthCheckMetrics` type publishes one histogram per check.\n- Later exporters read the meter by its name.\n\n", "", "Section '## Consequences' is missing")]
    [InlineData("# ADR: Export", "# Export", "must start with 'ADR:'")]
    [InlineData("The runtime type is enough for counters and histograms, and OpenTelemetry reads it. No consumer gets a new package.\n", "", "say why this option")]
    public void The_validator_names_what_is_wrong(string find, string replace, string error)
    {
        var doc = AdrDocument.Parse(Adrs.Valid.Replace(find, replace, StringComparison.Ordinal));

        Assert.False(doc.IsValid);
        Assert.Contains(doc.Errors, e => e.Contains(error, StringComparison.Ordinal));
    }

    [Fact]
    public void Superseded_adrs_and_open_questions_are_read()
    {
        var doc = AdrDocument.Parse(Adrs.Superseding(3).Replace("## Open questions\n- None", "## Open questions\n- Keep the UI store?", StringComparison.Ordinal));

        Assert.True(doc.IsValid, string.Join("; ", doc.Errors));
        Assert.Equal([3], doc.Supersedes);
        Assert.Equal(["Keep the UI store?"], doc.OpenQuestions);
    }
}

public class AdrIndexTests
{
    private static AdrIndex Index(params (string Path, string Text)[] files) =>
        AdrIndex.Read(files.Select(f => f.Path), p => files.Single(f => f.Path == p).Text);

    [Fact]
    public void A_repository_without_adrs_gets_them_next_to_its_docs()
    {
        var doc = Index(("README.md", ""), ("doc/k8s.md", ""));
        Assert.Equal(("doc/adr", false, 1), (doc.Folder, doc.FolderExists, doc.Next));

        Assert.Equal("docs/adr", Index(("README.md", ""), ("docs/a.md", "")).Folder);
        Assert.Equal("docs/adr", Index(("README.md", "")).Folder);
    }

    [Fact]
    public void Existing_adrs_give_the_folder_titles_statuses_and_the_next_number()
    {
        var index = Index(
            ("docs/decisions/0001-use-xunit.md", "# 1. Use xUnit\n\n- Status: Accepted\n"),
            ("docs/decisions/0002-central-packages.md", "# ADR-0002: Central packages\n\n## Status\n\nSuperseded by 0004\n"),
            ("docs/decisions/0004-no-status.md", "# No status here\n"),
            ("docs/decisions/README.md", "# not an ADR\n"),
            ("samples/adr/0009-other.md", "# Elsewhere\n"));

        Assert.Equal(("docs/decisions", true, 5), (index.Folder, index.FolderExists, index.Next));
        Assert.Equal(
            [(1, "Use xUnit", "Accepted"), (2, "Central packages", "Superseded by 0004"), (4, "No status here", null)],
            index.Entries.Select(e => (e.Number, e.Title, e.Status)));
        Assert.Equal("docs/decisions/0005-export-metrics.md", index.PathFor(5, "Export metrics!"));
    }

    [Theory]
    [InlineData("Export health check results as OpenTelemetry metrics", "export-health-check-results-as-opentelemetry-metrics")]
    [InlineData("  Use System.Text.Json (not Newtonsoft)  ", "use-system-text-json-not-newtonsoft")]
    [InlineData("!!!", "decision")]
    [InlineData("A very long title that goes on and on about the many details of one small decision", "a-very-long-title-that-goes-on-and-on-about-the-many")]
    public void A_slug_is_short_lower_case_words(string title, string slug) => Assert.Equal(slug, AdrIndex.Slug(title));

    [Fact]
    public void An_accepted_draft_gets_its_number_status_date_and_run()
    {
        var doc = AdrDocument.Parse(Adrs.Valid);
        var old = new AdrEntry(3, "doc/adr/0003-metrics.md", "Metrics in the UI store", "Accepted");

        var text = AdrIndex.Render(doc, 4, new DateTimeOffset(2026, 12, 21, 10, 0, 0, TimeSpan.Zero), "20261221-100000-abcd", [old]);

        Assert.StartsWith("# 0004. Export health check results as OpenTelemetry metrics\n\n- Status: Accepted\n- Date: 2026-12-21\n- Decided in: factory run 20261221-100000-abcd\n- Supersedes: [0003. Metrics in the UI store](0003-metrics.md)\n\n## Context\n", text, StringComparison.Ordinal);
        Assert.Contains("Chosen: System.Diagnostics.Metrics only", text, StringComparison.Ordinal);
        Assert.DoesNotContain("ADR:", text, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("# 3. Metrics\n\n- Status: Accepted\n- Date: 2025-01-01\n", "# 3. Metrics\n\n- Status: Superseded by [0004](0004-new.md)\n- Date: 2025-01-01\n")]
    [InlineData("# 3. Metrics\r\n\r\n**Status:** Accepted\r\n", "# 3. Metrics\r\n\r\n**Status:** Superseded by [0004](0004-new.md)\r\n")]
    [InlineData("# 3. Metrics\n\n## Status\n\nAccepted\n\n## Context\n", "# 3. Metrics\n\n## Status\n\nSuperseded by [0004](0004-new.md)\n\n## Context\n")]
    [InlineData("# 3. Metrics\n\n## Context\nx\n", "# 3. Metrics\n\n- Status: Superseded by [0004](0004-new.md)\n\n## Context\nx\n")]
    public void A_superseded_adr_gets_the_new_status_and_keeps_the_rest(string before, string after) =>
        Assert.Equal(after, AdrIndex.MarkSuperseded(before, 4, "doc/adr/0004-new.md"));
}

public sealed class AdrGateTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Call(string Role, string Prompt);

    /// <summary>The spec writer answers with the next draft from the list; other agents write hello.txt.</summary>
    private static FakeRunner Agents(List<Call> calls, params string[] drafts) => new(async (inv, sink, _) =>
    {
        if (await FakeRunner.ReviewsAsync(inv, sink))
        {
            return 0;
        }
        calls.Add(new Call(inv.Agent.Role, inv.Prompt));
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        if (inv.Agent.Role == "spec-writer")
        {
            var n = calls.Count(c => c.Role == "spec-writer");
            await sink.OnStdoutLineAsync(FakeRunner.ResultWith(drafts[Math.Min(n, drafts.Length) - 1]));
            return 0;
        }
        File.WriteAllText(Path.Combine(inv.WorkspaceDir, "hello.txt"), "hello\n");
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    private async Task<(RunStore Store, Orchestrator Orchestrator, FakeChecks Checks)> CreateAsync(IAgentRunner runner)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var checks = new FakeChecks();
        return (store, new Orchestrator(store, TestCatalog.NoRisk(), runner, new Redactor([]), checks: checks), checks);
    }

    private static string Prefix(string? hash) => hash!["sha256:".Length..][..12];

    [Fact]
    public async Task An_adr_is_decided_before_the_spec_and_lands_on_the_work_branch()
    {
        List<Call> calls = [];
        var (store, orchestrator, checks) = await CreateAsync(Agents(calls, Adrs.Valid, Specs.Valid));
        using var _ = store;

        var run = await orchestrator.SubmitAsync("add metrics of health check results", force: false, Ct);

        // The writer saw the request raise a question: the run waits at the ADR gate, with no spec yet.
        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Contains("an ADR waits for approval (2 options, chosen: System.Diagnostics.Metrics only)", run.Outcome, StringComparison.Ordinal);
        Assert.Equal((Gates.Adr, "adr.md"), (Orchestrator.WaitingDraft(run).Gate, Orchestrator.WaitingDraft(run).File));
        Assert.Null(run.SpecHash);
        Assert.Contains("The repository has no ADRs yet.", calls[0].Prompt, StringComparison.Ordinal);
        Assert.Contains("An accepted ADR gets the number 0001 in docs/adr.", calls[0].Prompt, StringComparison.Ordinal);
        Assert.Contains("ADR: `adr.md`", File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md")), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        // The spec's hash does not approve the ADR: there is none, and a wrong hash approves nothing.
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, "deadbeefdead", Ct));
        run = await orchestrator.ApproveAsync(run.Id, Prefix(run.AdrHash), Ct);

        // Accepted: committed to the work branch, numbered, and the writer then wrote the spec within it.
        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Contains("the spec waits for approval", run.Outcome, StringComparison.Ordinal);
        var adr = run.Adr!;
        Assert.Equal((1, "docs/adr/0001-export-health-check-results-as-opentelemetry-metrics.md"), (adr.Number, adr.Path));
        var committed = await _repo.GitAsync("show", $"{run.WorkBranch}:{adr.Path}");
        Assert.StartsWith("# 0001. Export health check results as OpenTelemetry metrics\n\n- Status: Accepted\n", committed.Replace("\r\n", "\n", StringComparison.Ordinal), StringComparison.Ordinal);
        Assert.Equal(adr.Commit, await _repo.GitAsync("rev-parse", run.WorkBranch));
        Assert.Equal(await _repo.GitAsync("rev-parse", $"{adr.Commit}:{adr.Path}"), Assert.Single(adr.Files).Value);
        Assert.Contains("# The accepted ADR", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("Write the spec now, within this decision.", calls[1].Prompt, StringComparison.Ordinal);

        run = await orchestrator.ApproveAsync(run.Id, Prefix(run.SpecHash), Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["spec-writer", "spec-writer", "test-writer", "implementer"], calls.Select(c => c.Role));
        foreach (var call in calls.Skip(2))
        {
            Assert.Contains($"- {adr.Path}: Export health check results as OpenTelemetry metrics (Accepted)", call.Prompt, StringComparison.Ordinal);
            Assert.Contains("The spec and the code follow it.", call.Prompt, StringComparison.Ordinal);
        }
        // Both checks get the ADR file, so the test writer may have it in its change and no step may change it.
        Assert.All(checks.RedRequests.Concat(checks.Requests), r => Assert.Equal(adr.Files, r.Decided!.Files));
        Assert.Equal([Gates.Adr, Gates.Spec], run.Decisions.Select(d => d.Gate));
        var summary = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));
        Assert.Contains($"ADR: `{adr.Path}` (0001. Export health check results as OpenTelemetry metrics), approved by human", summary, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_rejected_adr_goes_back_with_the_reason_and_the_writer_can_write_the_spec_instead()
    {
        List<Call> calls = [];
        var (store, orchestrator, _) = await CreateAsync(Agents(calls, Adrs.Valid, Specs.Valid));
        using var __ = store;
        var run = await orchestrator.SubmitAsync("add metrics", force: false, Ct);

        run = await orchestrator.RejectAsync(run.Id, "No ADR: the repository uses System.Diagnostics.Metrics already.", Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Contains("# The human rejected the last ADR", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("uses System.Diagnostics.Metrics already", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("If the reason says that no ADR is needed, write the spec instead.", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Equal(Gates.Spec, Orchestrator.WaitingDraft(run).Gate);
        Assert.Null(run.Adr);
        Assert.Equal((Gates.Adr, GateDecision.Rejected), (run.Decisions[0].Gate, run.Decisions[0].Decision));
        var summary = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));
        Assert.Contains($"ADR: `adr.md` ({run.AdrHash![..19]}), rejected by human", summary, StringComparison.Ordinal);
        Assert.Contains($"Spec: `spec.md` ({run.SpecHash![..19]}), waits for approval.", summary, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_second_adr_after_one_is_accepted_is_not_valid_and_goes_back()
    {
        List<Call> calls = [];
        var (store, orchestrator, _) = await CreateAsync(Agents(calls, Adrs.Valid, Adrs.Valid, Specs.Valid));
        using var __ = store;
        var run = await orchestrator.SubmitAsync("add metrics", force: false, Ct);

        run = await orchestrator.ApproveAsync(run.Id, Prefix(run.AdrHash), Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(Gates.Spec, Orchestrator.WaitingDraft(run).Gate);
        Assert.Contains("is accepted already. Write the spec now", calls[2].Prompt, StringComparison.Ordinal);
        var spec = run.Steps[0];
        Assert.Equal([StepStates.Succeeded, StepStates.Failed, StepStates.Succeeded], spec.Attempts.Select(a => a.State));
    }

    [Fact]
    public async Task A_superseding_adr_marks_the_old_one_and_an_unknown_one_is_an_error()
    {
        Directory.CreateDirectory(Path.Combine(_repo.Root, "docs", "adr"));
        File.WriteAllText(Path.Combine(_repo.Root, "docs", "adr", "0001-metrics-in-the-ui-store.md"), "# 1. Metrics in the UI store\n\n- Status: Accepted\n\n## Context\nOld.\n");
        await _repo.GitAsync("add", "-A");
        await _repo.GitAsync("commit", "--quiet", "-m", "adr 1");
        List<Call> calls = [];
        var (store, orchestrator, checks) = await CreateAsync(Agents(calls, Adrs.Superseding(7), Adrs.Superseding(1), Specs.Valid));
        using var __ = store;

        var run = await orchestrator.SubmitAsync("move metrics out of the UI store", force: false, Ct);

        Assert.Contains("'Supersedes 0007', but the repository has no ADR 0007", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("- docs/adr/0001-metrics-in-the-ui-store.md: Metrics in the UI store (Accepted)", calls[0].Prompt, StringComparison.Ordinal);

        run = await orchestrator.ApproveAsync(run.Id, Prefix(run.AdrHash), Ct);
        run = await orchestrator.ApproveAsync(run.Id, Prefix(run.SpecHash), Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal("docs/adr/0002-export-health-check-results-as-opentelemetry-metrics.md", run.Adr!.Path);
        var old = await _repo.GitAsync("show", $"{run.Adr.Commit}:docs/adr/0001-metrics-in-the-ui-store.md");
        Assert.Contains("- Status: Superseded by [0002](0002-export-health-check-results-as-opentelemetry-metrics.md)", old, StringComparison.Ordinal);
        Assert.Equal(2, run.Adr.Files.Count);
        Assert.Equal(2, Assert.Single(checks.Requests).Decided!.Files.Count);
        Assert.Contains("- Supersedes: [0001. Metrics in the UI store](0001-metrics-in-the-ui-store.md)",
            await _repo.GitAsync("show", $"{run.Adr.Commit}:{run.Adr.Path}"), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Verify_finds_an_adr_on_the_work_branch_that_nobody_approved()
    {
        List<Call> calls = [];
        var (store, orchestrator, _) = await CreateAsync(Agents(calls, Adrs.Valid, Specs.Valid));
        using var __ = store;
        var run = await orchestrator.SubmitAsync("add metrics", force: false, Ct);
        run = await orchestrator.ApproveAsync(run.Id, Prefix(run.AdrHash), Ct);

        var record = store.Load(run.Id)!;
        record.Decisions.RemoveAll(d => d.Gate == Gates.Adr);
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), record), p => p.Contains("nobody approved its draft", StringComparison.Ordinal));
    }
}
