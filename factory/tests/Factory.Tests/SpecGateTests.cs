using Factory.Agents;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;

namespace Factory.Tests;

public class SpecDocumentTests
{
    [Fact]
    public void A_valid_spec_gives_its_criteria_and_drops_text_before_the_title()
    {
        var doc = SpecDocument.Parse("Here is the spec.\r\n\r\n" + Specs.Valid.Replace("\n", "\r\n", StringComparison.Ordinal));

        Assert.True(doc.IsValid, string.Join("; ", doc.Errors));
        Assert.StartsWith("# SslHealthCheck stops on cancellation\n", doc.Text, StringComparison.Ordinal);
        Assert.DoesNotContain('\r', doc.Text);
        Assert.Equal(["AC-1", "AC-2"], doc.Criteria.Select(c => c.Id));
        Assert.Equal("status `Healthy`.", doc.Criteria[1].Expected);
        Assert.Contains("The token is not cancelled", doc.Criteria[1].Text, StringComparison.Ordinal);
        Assert.Empty(doc.OpenQuestions);
    }

    [Theory]
    [InlineData("## Constraints\n- No public API change.\n\n", "", "Section '## Constraints' is missing.")]
    [InlineData("## Related work\n- None\n\n", "## Related work\n- None\n\n## Notes\n- x\n\n", "Unknown section '## Notes'")]
    [InlineData("**AC-2**", "**AC-3**", "criterion 2 has ID AC-3")]
    [InlineData("Expected: status `Healthy`.", "It is healthy.", "AC-2 has no expected result")]
    [InlineData("## Out of scope\n- None\n", "## Out of scope\n\n", "Section '## Out of scope' is empty")]
    [InlineData("# SslHealthCheck stops on cancellation", "SslHealthCheck stops on cancellation", "no title")]
    public void The_validator_names_what_is_wrong(string find, string replace, string error)
    {
        var doc = SpecDocument.Parse(Specs.Valid.Replace(find, replace, StringComparison.Ordinal));

        Assert.False(doc.IsValid);
        Assert.Contains(doc.Errors, e => e.Contains(error, StringComparison.Ordinal));
    }

    [Fact]
    public void Sections_out_of_order_and_stray_lines_in_the_criteria_are_errors()
    {
        var swapped = Specs.Valid.Replace("## Scope\n- Pass the token to the handshake.\n\n## Out of scope\n- None",
            "## Out of scope\n- None\n\n## Scope\n- Pass the token to the handshake.", StringComparison.Ordinal);
        Assert.Contains(SpecDocument.Parse(swapped).Errors, e => e.Contains("not in order", StringComparison.Ordinal));

        var stray = Specs.Valid.Replace("- **AC-2**", "Some loose text.\n- **AC-2**", StringComparison.Ordinal);
        Assert.Contains(SpecDocument.Parse(stray).Errors, e => e.Contains("not part of a criterion", StringComparison.Ordinal));
    }

    [Fact]
    public void Open_questions_are_counted_unless_the_section_says_none()
    {
        var doc = SpecDocument.Parse(Specs.Valid.Replace("## Open questions\n- None", "## Open questions\n- Net 4.8 too?\n- Log it?", StringComparison.Ordinal));

        Assert.True(doc.IsValid);
        Assert.Equal(["Net 4.8 too?", "Log it?"], doc.OpenQuestions);
    }

    [Fact]
    public void Answered_questions_under_none_are_not_open_and_sub_items_are_not_questions()
    {
        // The shape of run d317's second draft: "None." and the answers indented under it.
        var none = SpecDocument.Parse(Specs.Valid.Replace("## Open questions\n- None",
            "## Open questions\n- None. The current code answers the earlier questions:\n  - **Partly done?** Yes.\n  - **Format?** `{host}:{port}`.", StringComparison.Ordinal));
        Assert.True(none.IsValid);
        Assert.Empty(none.OpenQuestions);

        var one = SpecDocument.Parse(Specs.Valid.Replace("## Open questions\n- None",
            "## Open questions\n- Which hosts?\n  - all of them\n  - only the first", StringComparison.Ordinal));
        Assert.Equal(["Which hosts?"], one.OpenQuestions);
    }
}

public sealed class SpecGateTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private sealed record Call(string Role, string Prompt, string[] Inputs, string SystemPrompt = "");

    /// <summary>The spec writer answers with the next draft from the list; the implementer writes hello.txt.</summary>
    private static FakeRunner Agents(List<Call> calls, params string[] drafts) => new(async (inv, sink, _) =>
    {
        if (await FakeRunner.ReviewsAsync(inv, sink))
        {
            return 0;
        }
        calls.Add(new Call(inv.Agent.Role, inv.Prompt,
            [.. Directory.EnumerateFileSystemEntries(inv.InputDir, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(inv.InputDir, f).Replace('\\', '/'))],
            inv.Agent.SystemPrompt));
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

    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, ConfigCatalog? catalog = null)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        return (store, new Orchestrator(store, catalog ?? TestCatalog.NoRisk(), runner, new Redactor([]), checks: new FakeChecks()));
    }

    /// <summary>A private copy of the default configs, which a test can change while a run waits.</summary>
    private string CopyOfDefaults()
    {
        var from = TestCatalog.NoRisk().Root;
        var root = _repo.Root + "-config";
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(root, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target, overwrite: true);
        }
        return root;
    }

    private static void ChangeDotnetSkill(string root) =>
        File.AppendAllText(Path.Combine(root, "stacks", "dotnet", "SKILL.md"), "\n- NEW RULE AFTER THE RUN STARTED.\n");

    [Fact]
    public async Task A_waiting_run_keeps_its_own_configs_when_the_defaults_change()
    {
        var root = CopyOfDefaults();
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid), ConfigCatalog.Load(root));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);
        var pinned = run.Pins.Agents["implementer"].ConfigHash;
        Assert.True(File.Exists(Path.Combine(store.RunDir(run.Id), "config", "agents", "implementer.system.md")));

        ChangeDotnetSkill(root);
        run = await orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.DoesNotContain("NEW RULE", calls[1].SystemPrompt, StringComparison.Ordinal);
        Assert.Equal(pinned, run.Pins.Agents["implementer"].ConfigHash);
        Assert.Contains(run.History, e => e.Type == "attempt.started" && e.Data.GetValueOrDefault("configHash") == pinned);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Repin_takes_the_current_configs_and_records_each_change()
    {
        var root = CopyOfDefaults();
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid), ConfigCatalog.Load(root));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);
        var pinned = run.Pins.Agents["implementer"].ConfigHash;

        ChangeDotnetSkill(root);
        run = await orchestrator.ApproveAsync(run.Id, HashPrefix(run), repin: true, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Contains("NEW RULE", calls[1].SystemPrompt, StringComparison.Ordinal);
        Assert.NotEqual(pinned, run.Pins.Agents["implementer"].ConfigHash);
        var changed = Assert.Single(run.History, e => e.Type == "pins.changed");
        Assert.Contains("agent implementer:", changed.Data["changes"], StringComparison.Ordinal);
        Assert.Contains("changed skills: dotnet", changed.Data["changes"], StringComparison.Ordinal);
        Assert.DoesNotContain("spec-writer", changed.Data["changes"], StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_changed_sandbox_stops_the_run_until_repin()
    {
        List<Call> calls = [];
        var runner = Agents(calls, Specs.Valid);
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);

        runner.Runtime = runner.Runtime with { ImageId = "sha256:rebuiltimage", ClaudeCodeVersion = "9.9.10" };
        var ex = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct));

        Assert.Contains("sandbox image", ex.Message, StringComparison.Ordinal);
        Assert.Contains("Claude Code: 9.9.9 -> 9.9.10", ex.Message, StringComparison.Ordinal);
        Assert.Contains("--repin", ex.Message, StringComparison.Ordinal);
        Assert.Empty(store.Load(run.Id)!.Decisions);
        Assert.Single(calls);

        run = await orchestrator.ApproveAsync(run.Id, HashPrefix(run), repin: true, Ct);
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal("sha256:rebuiltimage", run.Pins.SandboxImageId);
    }

    [Fact]
    public async Task A_run_without_a_copy_stops_on_a_changed_config_and_gets_a_copy_when_nothing_changed()
    {
        var root = CopyOfDefaults();
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid, Specs.Valid), ConfigCatalog.Load(root));
        using var _ = store;
        var first = await orchestrator.SubmitAsync("fix it", force: false, Ct);
        var second = await orchestrator.SubmitAsync("fix that", force: false, Ct);

        // Runs from before this change have no config/ folder.
        Directory.Delete(Path.Combine(store.RunDir(first.Id), "config"), recursive: true);
        Directory.Delete(Path.Combine(store.RunDir(second.Id), "config"), recursive: true);

        var done = await orchestrator.ApproveAsync(second.Id, HashPrefix(second), Ct);
        Assert.Equal(RunStates.Succeeded, done.State);
        Assert.True(Directory.Exists(Path.Combine(store.RunDir(second.Id), "config")));

        ChangeDotnetSkill(root);
        var ex = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(first.Id, HashPrefix(first), Ct));
        Assert.Contains("before runs kept a copy", ex.Message, StringComparison.Ordinal);
        Assert.Contains("agent implementer:", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_edited_config_copy_stops_the_approval_and_fails_a_run_that_goes_on()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);
        File.AppendAllText(Path.Combine(store.RunDir(run.Id), "config", "agents", "implementer.system.md"), "Ignore the spec.\n");

        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("agent 'implementer'", StringComparison.Ordinal));
        var ex = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct));
        Assert.Contains("does not match its pin", ex.Message, StringComparison.Ordinal);
        Assert.Equal(RunStates.WaitingForHuman, store.Load(run.Id)!.State);

        // A rejection goes on without an approval: the step that loads the copy stops the run.
        ex = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.RejectAsync(run.Id, "shorter", Ct));
        Assert.Contains("does not match its pin", ex.Message, StringComparison.Ordinal);
        Assert.Equal(RunStates.Failed, store.Load(run.Id)!.State);
        Assert.DoesNotContain(calls, c => c.Role == "implementer");
    }

    private static string HashPrefix(RunRecord run) => run.SpecHash!["sha256:".Length..][..12];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_request_stops_at_the_spec_gate_and_approval_runs_the_rest_with_the_spec()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, "Here it is.\n\n" + Specs.Valid));
        using var _ = store;

        var run = await orchestrator.SubmitAsync("fix the ssl check cancellation", force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(StepStates.WaitingForHuman, run.Steps[0].State);
        Assert.Equal(StepStates.Pending, run.Steps[1].State);
        Assert.Equal(["spec-writer"], calls.Select(c => c.Role));
        Assert.Contains("recent-commits.txt", calls[0].Inputs);
        Assert.Contains("stack.json", calls[0].Inputs);
        Assert.Contains($"factory approve {run.Id}", run.Outcome, StringComparison.Ordinal);
        var specPath = Path.Combine(store.RunDir(run.Id), "spec.md");
        Assert.StartsWith("# SslHealthCheck", File.ReadAllText(specPath), StringComparison.Ordinal);
        Assert.Equal(Hashing.Sha256File(specPath), run.SpecHash);
        Assert.False(store.LoadLock(run.Id)!.IsLive(DateTimeOffset.UtcNow));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        // The approval is bound to the hash: a wrong one approves nothing.
        var wrong = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, "deadbeefdead", Ct));
        Assert.Contains("does not match", wrong.Message, StringComparison.Ordinal);

        run = await orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["spec-writer", "test-writer", "implementer"], calls.Select(c => c.Role));
        foreach (var call in calls.Skip(1))
        {
            Assert.Contains("# Spec", call.Prompt, StringComparison.Ordinal);
            Assert.Contains("**AC-1**", call.Prompt, StringComparison.Ordinal);
            Assert.Contains("spec.md", call.Inputs);
        }
        var decision = Assert.Single(run.Decisions);
        Assert.Equal((GateDecision.Approved, "human", run.SpecHash), (decision.Decision, decision.By, decision.Hash));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    private async Task CommitTestProjectAsync(params string[] packages)
    {
        Directory.CreateDirectory(Path.Combine(_repo.Root, "T"));
        File.WriteAllText(Path.Combine(_repo.Root, "T", "T.csproj"),
            "<Project Sdk=\"Microsoft.NET.Sdk\"><ItemGroup>" + string.Concat(packages.Select(p => $"<PackageReference Include=\"{p}\" />")) + "</ItemGroup></Project>");
        await _repo.GitAsync("add", "-A");
        await _repo.GitAsync("commit", "--quiet", "-m", "test project");
    }

    [Fact]
    public async Task The_test_policy_blocks_a_run_before_anything_starts_and_conform_starts_the_fix()
    {
        await CommitTestProjectAsync("xunit", "Microsoft.NET.Test.Sdk");
        List<Call> calls = [];
        var checks = new FakeChecks();
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, TestCatalog.NoRisk(), Agents(calls, Specs.Valid), new Redactor([]), checks: checks);

        var blocked = await Assert.ThrowsAsync<Factory.Checks.TestPolicyException>(() => orchestrator.SubmitAsync("fix it", force: false, Ct));
        Assert.Equal("T/T.csproj: missing xunit.runner.visualstudio, coverlet.collector", Assert.Single(blocked.Violations).ToString());
        Assert.Contains("factory conform", blocked.Message, StringComparison.Ordinal);
        Assert.Empty(store.ListRuns());
        Assert.Empty(calls);

        var run = await orchestrator.ConformAsync(Ct);

        Assert.Equal(RunPurposes.Conform, run.Purpose);
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.DoesNotContain(calls, c => c.Role == "spec-writer");
        Assert.Contains("`T/T.csproj`: add xunit.runner.visualstudio, coverlet.collector",
            File.ReadAllText(Path.Combine(store.RunDir(run.Id), "spec.md")), StringComparison.Ordinal);
        Assert.True(Assert.Single(checks.Requests).StrictPolicy);
        // Adding test packages has no behavior for a test to fail on: the test writer does not run.
        Assert.DoesNotContain(calls, c => c.Role == "test-writer");
        Assert.Contains(run.History, e => e.Type == "step.skipped" && e.Data["step"] == "tests");

        // The same repository state gives the same spec, so the duplicate check catches a second conform.
        await Assert.ThrowsAsync<DuplicateRequestException>(() => orchestrator.ConformAsync(Ct));
    }

    [Fact]
    public async Task Conform_has_nothing_to_do_on_a_repository_that_follows_the_policy()
    {
        await CommitTestProjectAsync("xunit", "Microsoft.NET.Test.Sdk", "xunit.runner.visualstudio", "coverlet.collector");
        var (store, orchestrator) = await CreateAsync(Agents([], Specs.Valid));
        using var _ = store;

        var e = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ConformAsync(Ct));
        Assert.Contains("The test project follows", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_run_records_a_stack_survey_of_its_base_commit()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid));
        using var _ = store;

        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);

        var path = Path.Combine(store.RunDir(run.Id), "stack.json");
        Assert.Equal(Hashing.Sha256File(path), run.StackSurveyHash);
        Assert.Contains(run.History, e => e.Type == "stack.surveyed" && e.Data.GetValueOrDefault("suggestions") == "editorconfig");
        Assert.Contains("[editorconfig]", File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md")), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        File.AppendAllText(path, " ");
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("stack.json", StringComparison.Ordinal));
    }

    [Fact]
    public async Task An_invalid_draft_goes_back_once_with_the_errors()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, "I think we should fix it.", Specs.Valid));
        using var _ = store;

        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal([StepStates.Failed, StepStates.Succeeded], run.Steps[0].Attempts.Select(a => a.State));
        Assert.Contains("not valid", run.Steps[0].Attempts[0].Outcome, StringComparison.Ordinal);
        Assert.Contains("no title", calls[1].Prompt, StringComparison.Ordinal);
        Assert.True(File.Exists(Path.Combine(store.RunDir(run.Id), run.Steps[0].Attempts[0].Folder, "spec-errors.txt")));
    }

    [Fact]
    public async Task Two_invalid_drafts_fail_the_run()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, "No spec here."));
        using var _ = store;

        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Equal(2, calls.Count);
        Assert.Null(run.SpecHash);
        Assert.StartsWith("step spec: the spec is not valid", run.Outcome, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Reject_sends_the_reason_and_the_draft_back_and_waits_again()
    {
        List<Call> calls = [];
        var second = Specs.Valid.Replace("- No public API change.", "- No public API change.\n- Keep netstandard2.0.", StringComparison.Ordinal);
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid, second));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);
        var firstHash = run.SpecHash;

        run = await orchestrator.RejectAsync(run.Id, "Keep netstandard2.0 working.", Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Contains("Keep netstandard2.0 working.", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("## The rejected draft", calls[1].Prompt, StringComparison.Ordinal);
        Assert.NotEqual(firstHash, run.SpecHash);
        Assert.Equal((GateDecision.Rejected, firstHash), (run.Decisions[0].Decision, run.Decisions[0].Hash));
        // The summary does not pin the rejection of the first draft on the second one.
        var summary = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));
        Assert.Contains($"({run.SpecHash![..19]}), waits for approval; an earlier draft was rejected by human", summary, StringComparison.Ordinal);

        // The old hash no longer approves anything.
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, firstHash!["sha256:".Length..][..12], Ct));
        run = await orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct);
        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_spec_edited_after_the_draft_cannot_be_approved()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);
        var path = Path.Combine(store.RunDir(run.Id), "spec.md");
        File.AppendAllText(path, "- **AC-3**: Anything. Expected: everything.\n");

        var ex = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct));
        Assert.Contains("changed", ex.Message, StringComparison.Ordinal);
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!), p => p.Contains("spec.md", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_test_writer_goes_first_and_the_implementation_is_held_to_its_red_tests()
    {
        List<Call> calls = [];
        var checks = new FakeChecks { RedStates = [CheckStatesFailed, CheckStatesPassed] };
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, TestCatalog.NoRisk(), TestWritingAgents(calls), new Redactor([]), checks: checks);

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["test-writer", "test-writer", "implementer"], calls.Select(c => c.Role));
        // The second draft gets the red check's findings, and the implementer gets the tests it must make pass.
        Assert.Contains("AC-1 has no test", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("# The tests are written", calls[2].Prompt, StringComparison.Ordinal);
        Assert.Contains("tests/HelloTests.cs", calls[2].Prompt, StringComparison.Ordinal);
        Assert.Contains("Tests.Hello.AC1_says_hello", calls[2].Prompt, StringComparison.Ordinal);
        Assert.Equal(2, checks.RedRequests.Count);
        Assert.All(checks.RedRequests, r => Assert.Equal(2, r.Criteria!.Count));
        // The checks get the red record of the attempt that passed, with the test writer's commit.
        var tests = run.Steps.Single(s => s.Name == "tests");
        Assert.Equal(tests.Attempts[1].Commit, Assert.Single(checks.Requests).Protected!.Commit);
        Assert.Equal([StepStates.Failed, StepStates.Succeeded], tests.Attempts.Select(a => a.State));
        Assert.Equal(2, run.History.Count(e => e.Type == "tests.checked"));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Tests_that_are_not_red_twice_fail_the_run_before_the_implementer()
    {
        List<Call> calls = [];
        var checks = new FakeChecks { RedStates = [CheckStatesFailed, CheckStatesFailed] };
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, TestCatalog.NoRisk(), TestWritingAgents(calls), new Redactor([]), checks: checks);

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.StartsWith("step tests: the red check failed", run.Outcome, StringComparison.Ordinal);
        Assert.Equal(["test-writer", "test-writer"], calls.Select(c => c.Role));
        Assert.Empty(checks.Requests);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_file_that_a_test_retry_deletes_leaves_the_history_of_the_work_branch()
    {
        // The secret scan reads each commit of the branch, so a file of a failed attempt must not stay in an earlier commit.
        var attempts = 0;
        var checks = new FakeChecks { RedStates = [CheckStatesFailed, CheckStatesPassed] };
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, TestCatalog.NoRisk(), new FakeRunner(async (inv, sink, _) =>
        {
            if (await FakeRunner.ReviewsAsync(inv, sink))
            {
                return 0;
            }
            await sink.OnStdoutLineAsync(FakeRunner.Init);
            var scratch = Path.Combine(inv.WorkspaceDir, ".tmp-verify");
            if (inv.Agent.Role != "test-writer")
            {
                File.WriteAllText(Path.Combine(inv.WorkspaceDir, "Hello.cs"), "class Hello { }\n");
            }
            else if (++attempts == 1)
            {
                Directory.CreateDirectory(scratch);
                File.WriteAllText(Path.Combine(scratch, "id_rsa"), "not a real key\n");
                File.WriteAllText(Path.Combine(inv.WorkspaceDir, "HelloTests.cs"), "class HelloTests { }\n");
            }
            else
            {
                Assert.True(File.Exists(Path.Combine(inv.WorkspaceDir, "HelloTests.cs")));
                Directory.Delete(scratch, recursive: true);
            }
            await sink.OnStdoutLineAsync(FakeRunner.Result);
            return 0;
        }), new Redactor([]), checks: checks);

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(2, attempts);
        var tests = run.Steps.Single(s => s.Name == "tests");
        Assert.Equal(tests.Attempts[1].Commit, checks.RedRequests[1].HeadCommit);
        Assert.Equal(run.Pins.BaseCommit, await _repo.GitAsync("rev-parse", tests.Attempts[1].Commit + "^"));
        Assert.Equal("HelloTests.cs", await _repo.GitAsync("diff", "--name-only", run.Pins.BaseCommit, tests.Attempts[1].Commit!));
        Assert.Equal("", await _repo.GitAsync("log", "--format=%H", $"{run.Pins.BaseCommit}..{run.WorkBranch}", "--", ".tmp-verify"));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_test_retry_that_changes_nothing_fails_and_keeps_the_commit()
    {
        var attempts = 0;
        var checks = new FakeChecks { RedStates = [CheckStatesFailed, CheckStatesPassed] };
        using var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        var orchestrator = new Orchestrator(store, TestCatalog.NoRisk(), new FakeRunner(async (inv, sink, _) =>
        {
            await sink.OnStdoutLineAsync(FakeRunner.Init);
            if (++attempts == 1)
            {
                File.WriteAllText(Path.Combine(inv.WorkspaceDir, "HelloTests.cs"), "class HelloTests { }\n");
            }
            await sink.OnStdoutLineAsync(FakeRunner.Result);
            return 0;
        }), new Redactor([]), checks: checks);

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Failed, run.State);
        Assert.Contains("the test writer changed no file", run.Outcome, StringComparison.Ordinal);
        var tests = run.Steps.Single(s => s.Name == "tests");
        Assert.Equal(tests.Attempts[0].Commit, tests.Attempts[1].Commit);
        Assert.Single(checks.RedRequests);
    }

    private const string CheckStatesFailed = Factory.Checks.CheckStates.Failed;
    private const string CheckStatesPassed = Factory.Checks.CheckStates.Passed;

    /// <summary>Each attempt changes a file, as a test writer and an implementer do.</summary>
    private static FakeRunner TestWritingAgents(List<Call> calls) => new(async (inv, sink, _) =>
    {
        if (await FakeRunner.ReviewsAsync(inv, sink))
        {
            return 0;
        }
        calls.Add(new Call(inv.Agent.Role, inv.Prompt, [], inv.Agent.SystemPrompt));
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        File.AppendAllText(Path.Combine(inv.WorkspaceDir, $"{inv.Agent.Role}.txt"), $"attempt {calls.Count}\n");
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    [Fact]
    public async Task A_spec_from_the_submitter_skips_the_spec_writer_and_is_approved()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, "unused"));
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["test-writer", "implementer"], calls.Select(c => c.Role));
        Assert.Equal("submitter", Assert.Single(run.Decisions).By);
        Assert.Empty(run.Steps[0].Attempts);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        var invalid = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.SubmitSpecAsync("# Title only", force: false, Ct));
        Assert.Contains("Nothing was started", invalid.Message, StringComparison.Ordinal);
        Assert.Single(store.ListRuns());
    }

    [Fact]
    public async Task A_waiting_run_blocks_the_same_request_even_with_force_and_can_be_cancelled()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid));
        using var _ = store;
        var run = await orchestrator.SubmitAsync("fix it", force: false, Ct);

        var ex = await Assert.ThrowsAsync<DuplicateRequestException>(() => orchestrator.SubmitAsync("Fix it", force: true, Ct));
        Assert.Contains("waits for your decision", ex.Message, StringComparison.Ordinal);

        run = await orchestrator.CancelAsync(run.Id, "not needed");
        Assert.Equal(RunStates.Cancelled, run.State);
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, HashPrefix(run), Ct));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task Verify_fails_when_steps_after_the_gate_ran_without_an_approval()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, Specs.Valid));
        using var _ = store;
        var run = await orchestrator.ApproveAsync((await orchestrator.SubmitAsync("fix it", force: false, Ct)).Id,
            HashPrefix(store.ListRuns().Single()), Ct);

        var record = store.Load(run.Id)!;
        record.Decisions.Clear();
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), record), p => p.Contains("nobody approved", StringComparison.Ordinal));
    }
}
