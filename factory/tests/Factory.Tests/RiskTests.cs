using Factory.Agents;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Risk;
using Factory.Security;
using Factory.Specs;
using Factory.Store;

namespace Factory.Tests;

public class RiskRulesTests
{
    private static readonly RiskRules Rules = ConfigCatalog.LoadDefault().Risk();

    private static RiskFile Changed(string path, string added, string? removed = null, char status = 'M') =>
        new(path, status, [.. added.Split('\n').Select((t, i) => (i + 1, t))], removed is null ? [] : removed.Split('\n'));

    private static RiskAssessment Rate(params RiskFile[] files) => RiskRater.RateChange(Rules, new RiskChange { Files = files }, hasAdr: false);

    [Theory]
    [InlineData("Dockerfile", "src/Api/Dockerfile", true)]
    [InlineData("Dockerfile", "Dockerfile", true)]
    [InlineData("**/Migrations/**", "src/Data/Migrations/20260101_Init.cs", true)]
    [InlineData("**/Migrations/**", "src/Data/MigrationsHelper.cs", false)]
    [InlineData(".github/**", ".github/workflows/ci.yml", true)]
    [InlineData(".github/**", "src/.github/x", false)]
    [InlineData("*.md", "docs/deep/a.md", true)]
    [InlineData("nuget.config", "NuGet.Config", true)]
    [InlineData("src/*.cs", "src/a/b.cs", false)]
    [InlineData("test/**", "test/A.Tests/A.cs", true)]
    public void Path_patterns_work_as_in_gitignore(string pattern, string path, bool matches) =>
        Assert.Equal(matches, Glob.Compile(pattern).IsMatch(path));

    [Fact]
    public void Documentation_alone_is_low()
    {
        var rated = Rate(Changed("README.md", "Fixed a typo."), Changed("docs/guide/setup.md", "A line."));
        Assert.Equal(RiskLevels.Low, rated.Level);
        Assert.Empty(rated.Matches);
        Assert.StartsWith("text only", rated.LowReason, StringComparison.Ordinal);
    }

    [Fact]
    public void A_typo_in_a_comment_or_a_string_is_low_and_a_code_change_is_medium()
    {
        const string Before = """
            namespace A;
            /// <summary>Says helo.</summary>
            public class Hello
            {
                // Retruns the text.
                public string Say() => "helo" + 'x' + $"n={1}";
            }
            """;
        var typo = Before.Replace("helo", "hello", StringComparison.Ordinal).Replace("Retruns", "Returns", StringComparison.Ordinal);
        var code = Before.Replace("1}", "2}", StringComparison.Ordinal);
        var directive = Before.Replace("namespace A;", "#if DEBUG\nnamespace A;\n#endif", StringComparison.Ordinal);

        Assert.True(TextOnly.IsTextOnly(Before, typo));
        Assert.False(TextOnly.IsTextOnly(Before, code));
        Assert.False(TextOnly.IsTextOnly(Before, directive));

        RiskFile File(string after) => Changed("src/Hello.cs", "x") with { BaseText = Before, HeadText = after };
        Assert.Equal(RiskLevels.Low, Rate(File(typo)).Level);
        Assert.Equal(RiskLevels.Medium, Rate(File(code)).Level);
        Assert.Equal(RiskLevels.Medium, Rate(Changed("src/New.cs", "public class New { }", status: 'A')).Level);
    }

    [Fact]
    public void A_rule_wins_over_text_only()
    {
        // A comment can name what a rule watches: the content rules read every changed line.
        var rated = Rate(Changed("src/Tls.cs", "// Validate the Certificate chain.") with { BaseText = "class T { }", HeadText = "// Validate the Certificate chain.\nclass T { }" });
        Assert.Equal(RiskLevels.High, rated.Level);
        Assert.Equal("security", Assert.Single(rated.Matches).Rule);
    }

    [Fact]
    public void Migrations_build_settings_and_infrastructure_are_high()
    {
        Assert.Equal(["db-migration"], Rate(Changed("src/Data/Migrations/20260101_Init.cs", "x", status: 'A')).Matches.Select(m => m.Rule));
        Assert.Equal(["db-migration"], Rate(Changed("src/Data/Repo.cs", "        db.Database.Migrate();")).Matches.Select(m => m.Rule));
        Assert.Equal(["build-settings"], Rate(Changed("Directory.Build.props", "<Nullable>enable</Nullable>")).Matches.Select(m => m.Rule));
        Assert.Equal(["infrastructure"], Rate(Changed("deploy/app.yaml", "replicas: 2")).Matches.Select(m => m.Rule));
        foreach (var file in new[] { ".husky/pre-commit", ".githooks/pre-push", ".pre-commit-config.yaml", ".config/dotnet-tools.json", "src/Ui/package.json" })
        {
            Assert.Equal((RiskLevels.High, "hooks-and-tools"), (Rate(Changed(file, "x")).Level, Assert.Single(Rate(Changed(file, "x")).Matches).Rule));
        }
        Assert.Equal(["factory-settings"], Rate(Changed(".factory/risk.json", "{}", status: 'A')).Matches.Select(m => m.Rule));
        var rated = Rate(Changed("src/Data/Migrations/1.cs", "x", status: 'A'));
        Assert.Equal("src/Data/Migrations/1.cs (added)", Assert.Single(Assert.Single(rated.Matches).Evidence));
    }

    [Fact]
    public void A_new_package_is_high_and_a_version_change_is_medium()
    {
        var added = Rate(Changed("src/A/A.csproj", """    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />"""));
        Assert.Equal(RiskLevels.High, added.Level);
        Assert.Equal("src/A/A.csproj: package Newtonsoft.Json added", Assert.Single(Assert.Single(added.Matches).Evidence));

        var bumped = Rate(Changed("src/A/A.csproj", """<PackageReference Include="SSH.NET" Version="2025.1.0" />""", """<PackageReference Include="SSH.NET" Version="2024.2.0" />"""));
        Assert.Equal(RiskLevels.Medium, bumped.Level);
        Assert.Equal("package-version", Assert.Single(bumped.Matches).Rule);

        var central = Rate(Changed("Directory.Packages.props", """<PackageVersion Include="Polly" Version="8.0.0" />"""));
        Assert.Equal(["new-dependency"], central.Matches.Select(m => m.Rule));
        var centralBump = Rate(Changed("Directory.Packages.props", """<PackageVersion Include="SSH.NET" Version="2025.1.0" />""", """<PackageVersion Include="SSH.NET" Version="2024.2.0" />"""));
        Assert.Equal(RiskLevels.Medium, centralBump.Level);
    }

    [Fact]
    public void Security_words_count_in_product_code_and_not_in_tests()
    {
        Assert.Equal(RiskLevels.High, Rate(Changed("src/Raven/Check.cs", "store.Conventions.DisposeCertificate = false;")).Level);
        Assert.Equal(RiskLevels.High, Rate(Changed("src/Api/Startup.cs", "", "    [Authorize]")).Level);
        Assert.Equal(RiskLevels.Medium, Rate(Changed("test/Raven.Tests/CertTests.cs", "using var cert = new X509Certificate2(bytes);", status: 'A')).Level);
    }

    [Fact]
    public void A_large_change_is_high()
    {
        var big = Rate(Changed("src/A.cs", string.Join('\n', Enumerable.Range(0, 401).Select(i => $"var x{i} = {i};"))));
        Assert.Equal(RiskLevels.High, big.Level);
        Assert.Equal("size", Assert.Single(big.Matches).Rule);
        var many = Rate([.. Enumerable.Range(0, 16).Select(i => Changed($"src/F{i}.cs", "x", status: 'A'))]);
        Assert.Equal("size", Assert.Single(many.Matches).Rule);
    }

    [Fact]
    public void The_spec_is_rated_with_the_spec_patterns()
    {
        var spec = RiskRater.RateSpec(Rules, "## Scope\n- Add a migration that adds the column.\n", hasAdr: false);
        Assert.Equal(RiskLevels.High, spec.Level);
        Assert.Equal("db-migration", Assert.Single(spec.Matches).Rule);
        Assert.Equal(RiskLevels.Low, RiskRater.RateSpec(Rules, "## Scope\n- Return hello.\n", hasAdr: false).Level);
        Assert.Equal(["adr"], RiskRater.RateSpec(Rules, "## Scope\n- Return hello.\n", hasAdr: true).Matches.Select(m => m.Rule));

        // What the spec rules out does not count.
        Assert.Equal(RiskLevels.Low, RiskRater.RateSpec(Rules, "## Scope\n- Return hello.\n\n## Constraints\n- Do not add a package reference.\n- No TLS change.\n\n## Out of scope\n- The migration.\n", hasAdr: false).Level);
    }

    [Fact]
    public void A_repository_can_add_rules_and_cannot_lower_or_replace_one()
    {
        var rules = ConfigCatalog.LoadDefault().Risk();
        rules.AddRepo("""{ "rules": [ { "id": "billing", "level": "high", "what": "Billing code", "paths": ["src/Billing/**"] } ] }""");
        var rated = RiskRater.RateChange(rules, new RiskChange { Files = [Changed("src/Billing/Invoice.cs", "x")] }, hasAdr: false);
        Assert.Equal(["billing"], rated.Matches.Select(m => m.Rule));
        Assert.NotNull(rated.RepoRulesHash);

        var low = ConfigCatalog.LoadDefault().Risk();
        Assert.Contains("can only raise", Assert.Throws<FactoryException>(() => low.AddRepo("""{ "rules": [ { "id": "x", "level": "low", "what": "x", "paths": ["**"] } ] }""")).Message, StringComparison.Ordinal);
        Assert.Contains("the id of another rule", Assert.Throws<FactoryException>(() => low.AddRepo("""{ "rules": [ { "id": "security", "level": "medium", "what": "x", "paths": ["x"] } ] }""")).Message, StringComparison.Ordinal);
    }

    [Fact]
    public void The_diff_parser_keeps_line_numbers_and_removed_lines()
    {
        const string Names = "M\0src/A.cs\0A\0docs/b.md\0D\0old.txt\0";
        const string Diff = """
            diff --git a/src/A.cs b/src/A.cs
            --- a/src/A.cs
            +++ b/src/A.cs
            @@ -3 +3,2 @@ class A
            -    int x;
            +    int y;
            +    --z;
            diff --git a/docs/b.md b/docs/b.md
            new file mode 100644
            --- /dev/null
            +++ b/docs/b.md
            @@ -0,0 +1 @@
            +# B
            diff --git a/old.txt b/old.txt
            deleted file mode 100644
            --- a/old.txt
            +++ /dev/null
            @@ -1 +0,0 @@
            -gone
            """;
        var files = RiskChange.Parse(Names, Diff);
        Assert.Equal([(3, "    int y;"), (4, "    --z;")], files[0].Added);
        Assert.Equal(["    int x;"], files[0].Removed);
        Assert.Equal([(1, "# B")], files[1].Added);
        Assert.Equal('D', files[2].Status);
        Assert.Equal(["gone"], files[2].Removed);
    }
}

public class PlanDocumentTests
{
    [Fact]
    public void A_valid_plan_gives_its_level_and_never_lowers_the_floor()
    {
        var plan = PlanDocument.Parse(FakeRunner.Plan("medium"));
        Assert.True(plan.IsValid, string.Join("; ", plan.Errors));
        Assert.Equal("medium", plan.Risk);
        Assert.Equal(RiskLevels.Medium, plan.LevelOver(RiskLevels.Low));
        Assert.Equal(RiskLevels.High, plan.LevelOver(RiskLevels.High));
    }

    [Theory]
    [InlineData("# Plan\n\n## Reasons\n- x\n\n## Changes\n- `a`\n\n## Risks\n- None\n", "Give one line 'Risk:")]
    [InlineData("# Plan\n\nRisk: huge\n\n## Reasons\n- x\n\n## Changes\n- `a`\n\n## Risks\n- None\n", "Give one line 'Risk:")]
    [InlineData("# Plan\n\nRisk: low\n\n## Reasons\n- x\n\n## Risks\n- None\n", "'## Changes' section is missing")]
    [InlineData("# Plan\n\nRisk: low\n\n## Reasons\n- x\n\n## Changes\n- None\n\n## Risks\n- None\n", "'## Changes' says None")]
    [InlineData("# Plan\n\nRisk: low\n\n## Reasons\n- x\n\n## Changes\n- `a`\n\n## Risks\n", "Write '- None' when you see none")]
    [InlineData("# Plan\n\nRisk: low\n\n## Reasons\n- x\n\n## Changes\n- `a`\n\n## Risks\n- None\n\n## Code\n- x\n", "Unknown section '## Code'")]
    [InlineData("Plan\n\nRisk: low\n\n## Reasons\n- x\n\n## Changes\n- `a`\n\n## Risks\n- None\n", "The first line must be '# Plan'")]
    public void The_validator_names_what_is_wrong(string text, string error)
    {
        var plan = PlanDocument.Parse(text);
        Assert.False(plan.IsValid);
        Assert.Contains(plan.Errors, e => e.Contains(error, StringComparison.Ordinal));
    }

    [Fact]
    public void The_plan_step_and_the_change_gate_have_their_places_in_the_pipeline()
    {
        var root = Path.Combine(Path.GetTempPath(), "factory-risk-pipeline-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(Path.Combine(root, "pipelines"));
        try
        {
            void Write(string steps) => File.WriteAllText(Path.Combine(root, "pipelines", "p.json"), $$"""{ "name": "p", "version": 1, "steps": [ {{steps}} ] }""");
            const string Spec = """{ "name": "spec", "agent": "spec-writer", "gate": "spec" }""";
            const string Plan = """{ "name": "plan", "agent": "planner", "plan": true }""";
            const string Work = """{ "name": "implement", "agent": "implementer" }, { "name": "checks", "checks": "dotnet", "fix": { "agent": "fixer" } }""";
            const string Review = """{ "name": "review", "agent": "reviewer", "review": "checks", "fix": { "agent": "fixer" } }""";
            const string Change = """{ "name": "approve", "gate": "change" }""";

            Write($"{Spec}, {Plan}, {Work}, {Review}, {Change}");
            var pipeline = ConfigCatalog.Load(root).Pipeline("p");
            Assert.True(pipeline.Steps[1].Plan);
            Assert.Equal("change", pipeline.Steps[^1].Gate);

            Write($"{Plan}, {Spec}, {Work}, {Review}");
            Assert.Contains("\"plan\" is for one agent step after the spec gate", Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p")).Message, StringComparison.Ordinal);
            Write($"{Spec}, {Work}, {Plan}, {Review}");
            Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p"));
            Write($"{Spec}, {Plan}, {Work}, {Change}");
            Assert.Contains("the \"change\" gate is the last step", Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p")).Message, StringComparison.Ordinal);
            Write($"{Spec}, {Plan}, {Work}, {Change}, {Review}");
            Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("p"));
            Write($"{Spec}, {Plan}, {Work}, {Review.Replace("\"fix\"", "\"secondOpinion\": \"claude-sonnet-5-6\", \"fix\"", StringComparison.Ordinal)}, {Change}");
            Assert.Equal("claude-sonnet-5-6", ConfigCatalog.Load(root).Pipeline("p").Steps[^2].SecondOpinion);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}

/// <summary>The risk on the real default pipeline: the plan step, the effort, the second reviewer and the change gate.</summary>
public sealed class RiskGateTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A spec that no static rule matches.</summary>
    internal const string PlainSpec = """
        # Hello says hello

        ## Problem
        `Hello.Say` returns an empty string.

        ## Scope
        - Return the word hello.

        ## Out of scope
        - None

        ## Acceptance criteria
        - **AC-1**: `Hello.Say()` is called. Expected: it returns `hello`.

        ## Constraints
        - No public API change.

        ## Related work
        - None

        ## Open questions
        - None
        """;

    internal sealed record Call(string Role, string Model, string Effort, string Prompt, string[] Inputs);

    /// <summary>
    /// The planner ends with <paramref name="plan"/>(n), the reviewer with <paramref name="reviewer"/>(n) or an
    /// approval. The fixer's n-th call writes a file, or ends with <paramref name="fixer"/>(n) and changes nothing.
    /// The test writer and the implementer write the files in <paramref name="writes"/>, or a source file each.
    /// </summary>
    internal static FakeRunner Agents(List<Call> calls, Func<int, string> plan, Func<int, string>? reviewer = null, Func<int, string?>? fixer = null,
        Dictionary<string, (string Path, string Text)>? writes = null, Action<AgentInvocation>? observe = null) => new(async (inv, sink, _) =>
    {
        observe?.Invoke(inv);
        calls.Add(new Call(inv.Agent.Role, inv.Agent.Model, inv.Agent.Effort, inv.Prompt,
            [.. Directory.EnumerateFiles(inv.InputDir, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(inv.InputDir, f).Replace('\\', '/'))]));
        var n = calls.Count(c => c.Role == inv.Agent.Role);
        await sink.OnStdoutLineAsync(FakeRunner.Init);
        switch (inv.Agent.Role)
        {
            case "planner":
                await sink.OnStdoutLineAsync(FakeRunner.ResultWith(plan(n)));
                return 0;
            case "reviewer":
                await sink.OnStdoutLineAsync(FakeRunner.ResultWith(reviewer?.Invoke(n) ?? FakeRunner.Approves));
                return 0;
            case "fixer" when fixer?.Invoke(n) is { } summary:
                await sink.OnStdoutLineAsync(FakeRunner.ResultWith(summary));
                return 0;
        }
        var (path, text) = writes?.GetValueOrDefault(inv.Agent.Role) is { Path: not null } w
            ? w
            : inv.Agent.Role switch
            {
                "test-writer" => ("tests/HelloTests.cs", "public class HelloTests { }\n"),
                "holdout-writer" => (FakeChecks.HiddenFile, "public class HelloHoldoutTests { }\n"),
                "fixer" => ($"src/Fix{n}.cs", $"public class Fix{n} {{ }}\n"),
                _ => ("src/Hello.cs", "public class Hello { }\n"),
            };
        var full = Path.Combine(inv.WorkspaceDir, path.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllText(full, text);
        await sink.OnStdoutLineAsync(FakeRunner.Result);
        return 0;
    });

    private async Task<(RunStore Store, Orchestrator Orchestrator)> CreateAsync(IAgentRunner runner, FakeChecks? checks = null)
    {
        var store = await RunStore.OpenAsync(await TargetRepo.OpenAsync(_repo.Root));
        return (store, new Orchestrator(store, ConfigCatalog.LoadDefault(), runner, new Redactor([]), checks: checks ?? new FakeChecks()));
    }

    private static string Summary(RunStore store, RunRecord run) => File.ReadAllText(Path.Combine(store.RunDir(run.Id), "summary.md"));

    private static string Prefix(string? hash) => hash!["sha256:".Length..][..12];

    [Fact]
    public async Task A_low_risk_change_needs_no_approval_and_the_implementer_works_one_level_lower()
    {
        List<Call> calls = [];
        var writes = new Dictionary<string, (string, string)>
        {
            ["test-writer"] = ("docs/tests.md", "# Tests\n"),
            ["implementer"] = ("README.md", "# Sample\n\nFixed a typo.\n"),
        };
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("low"), writes: writes));
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Equal(["planner", "test-writer", "holdout-writer", "implementer", "reviewer"], calls.Select(c => c.Role));
        Assert.Equal("medium", calls.Single(c => c.Role == "implementer").Effort);
        Assert.Equal("medium", run.Steps.Single(s => s.Name == "implement").Attempts[0].Effort);
        Assert.Equal((RiskLevels.Low, RiskLevels.Low, RiskLevels.Low, RiskLevels.Low), (run.Risk!.Spec, run.Risk.Planner, run.Risk.Change, run.Risk.Level));
        Assert.Contains(run.History, h => h.Type == "change.auto" && h.Data["commit"] == run.WorkCommit);
        Assert.Null(run.ChangeHash);

        // The implementer reads the plan; the test writer does not.
        Assert.Contains("plan.md", calls.Single(c => c.Role == "implementer").Inputs);
        Assert.Contains("# The plan", calls.Single(c => c.Role == "implementer").Prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("plan.md", calls.Single(c => c.Role == "test-writer").Inputs);
        Assert.Contains("risk.json", calls.Single(c => c.Role == "planner").Inputs);

        var summary = Summary(store, run);
        Assert.Contains("Risk: low.", summary, StringComparison.Ordinal);
        Assert.Contains("it needed no approval", summary, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_medium_risk_change_waits_until_the_human_approves_its_exact_commit()
    {
        List<Call> calls = [];
        var runner = Agents(calls, _ => FakeRunner.Plan("low"));
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        // The planner said low, but the change is code: the rules rate it medium.
        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal("medium", calls.Single(c => c.Role == "implementer").Effort);
        Assert.Equal((RiskLevels.Low, RiskLevels.Medium, RiskLevels.Medium), (run.Risk!.Planned, run.Risk.Change, run.Risk.Level));
        var (gate, file, hash) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Change, "steps/08-approve/change-1.md", run.ChangeHash), (gate, file, hash));
        var text = File.ReadAllText(Path.Combine(store.RunDir(run.Id), file));
        Assert.Contains($"Commit `{run.WorkCommit}`", text, StringComparison.Ordinal);
        Assert.Contains("## Risk: medium", text, StringComparison.Ordinal);
        Assert.Contains("src/Hello.cs", text, StringComparison.Ordinal);
        Assert.Contains($"factory approve {run.Id} --sha {run.WorkCommit![..12]}", text, StringComparison.Ordinal);
        Assert.Contains("waits for your approval", Summary(store, run), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        // The approval names the commit: not the gate file's hash, not another commit.
        Assert.Contains("is not the work commit that waits", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, Prefix(hash), Ct))).Message, StringComparison.Ordinal);
        // The work branch moved: nothing is approved.
        var work = run.WorkCommit!;
        await _repo.GitAsync("branch", "-f", run.WorkBranch, run.Pins.BaseCommit);
        Assert.Contains("no longer points at", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, work[..12], Ct))).Message, StringComparison.Ordinal);
        await _repo.GitAsync("branch", "-f", run.WorkBranch, work);

        // Nothing runs after this gate, so the approval needs no credentials and no sandbox.
        runner.Unavailable = "No Claude credentials for the agent.";
        run = await orchestrator.ApproveAsync(run.Id, work[..12], Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        var d = Assert.Single(run.Decisions, d => d.Gate == Gates.Change);
        Assert.Equal((GateDecision.Approved, work), (d.Decision, d.Commit));
        Assert.Contains("approved by human", Summary(store, run), StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        // Without the approval, a succeeded run fails verification.
        var tampered = store.Load(run.Id)!;
        tampered.Decisions.RemoveAll(x => x.Gate == Gates.Change);
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), tampered), p => p.Contains("nobody approved its work commit", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("low", Gates.Change, "checks.json", "review.md", "events.jsonl", "spec.md")]
    [InlineData("high", Gates.Plan, "events.jsonl")]
    public async Task No_gate_approves_a_run_whose_evidence_is_missing_or_changed(string plan, string at, params string[] files)
    {
        var (store, orchestrator) = await CreateAsync(Agents([], _ => FakeRunner.Plan(plan)));
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);
        var (gate, _, hash) = Orchestrator.WaitingDraft(run);
        Assert.Equal(at, gate);
        var dir = store.RunDir(run.Id);
        var sha = gate == Gates.Change ? run.WorkCommit! : Prefix(hash);

        foreach (var file in files)
        {
            var target = Directory.EnumerateFiles(dir, file, SearchOption.AllDirectories).First();
            foreach (var damage in new Action[] { () => File.AppendAllText(target, " "), () => File.Delete(target) })
            {
                damage();
                var refused = await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, sha, Ct));
                Assert.Contains("Nothing was approved", refused.Message, StringComparison.Ordinal);
                Assert.Contains(file, refused.Message, StringComparison.Ordinal);
                Assert.Equal(RunStates.WaitingForHuman, store.Load(run.Id)!.State);
                Assert.DoesNotContain(store.Load(run.Id)!.Decisions, d => d.Gate == at);
                // The command that the message gives puts the evidence back.
                await Git.RunAsync(dir, "checkout", "--", ".");
            }
        }

        run = await orchestrator.ApproveAsync(run.Id, sha, Ct);
        Assert.Contains(run.Decisions, d => d.Gate == at && d.Decision == GateDecision.Approved);
        Assert.Empty(RunVerifier.Verify(dir, store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_low_risk_change_with_broken_evidence_waits_for_the_human()
    {
        var writes = new Dictionary<string, (string, string)> { ["test-writer"] = ("docs/t.md", "t\n"), ["implementer"] = ("docs/a.md", "a\n") };
        RunStore? opened = null;
        var (store, orchestrator) = await CreateAsync(Agents([], _ => FakeRunner.Plan("low"), writes: writes, observe: inv =>
        {
            if (inv.Agent.Role == "reviewer")
            {
                File.AppendAllText(Path.Combine(opened!.RunDir(inv.RunId), "spec.md"), " ");
            }
        }));
        using var _ = opened = store;

        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        Assert.Equal((RunStates.WaitingForHuman, RiskLevels.Low), (run.State, run.Risk!.Level));
        Assert.Contains("its evidence is not intact", run.Outcome, StringComparison.Ordinal);
        Assert.Contains("spec.md does not match", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, run.WorkCommit!, Ct))).Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task No_new_run_starts_while_the_review_queue_is_full()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("high")));
        using var _ = store;
        Task<RunRecord> Submit(int n) => orchestrator.SubmitSpecAsync(PlainSpec.Replace("# Hello says hello", $"# Hello says hello {n}", StringComparison.Ordinal), force: true, Ct);
        var first = await Submit(1);
        await Submit(2);
        await Submit(3);

        var count = calls.Count;
        var full = await Assert.ThrowsAsync<FactoryException>(() => Submit(4));
        Assert.Contains("3 runs wait for you, and the limit is 3", full.Message, StringComparison.Ordinal);
        Assert.Contains($"factory approve {first.Id}", full.Message, StringComparison.Ordinal);
        Assert.Equal((count, 3), (calls.Count, store.ListRuns().Count()));

        // A decision on one makes room.
        await orchestrator.CancelAsync(first.Id, "not now");
        Assert.Equal(RunStates.WaitingForHuman, (await Submit(4)).State);
    }

    [Fact]
    public async Task A_high_risk_plan_waits_and_then_the_effort_rises_and_a_second_reviewer_reads_the_change()
    {
        List<Call> calls = [];
        var runner = Agents(calls, _ => FakeRunner.Plan("high"));
        var (store, orchestrator) = await CreateAsync(runner);
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["planner"], calls.Select(c => c.Role));
        Assert.Contains("the plan waits for approval (risk high: the planner rates it high)", run.Outcome, StringComparison.Ordinal);
        var (gate, file, hash) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Plan, "plan.md"), (gate, file));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        // Agents run after this gate, so without credentials the approval stops and records nothing.
        runner.Unavailable = "No Claude credentials for the agent.";
        await Assert.ThrowsAsync<FactoryException>(() => orchestrator.ApproveAsync(run.Id, Prefix(hash), Ct));
        Assert.DoesNotContain(store.Load(run.Id)!.Decisions, d => d.Gate == Gates.Plan);
        runner.Unavailable = null;

        run = await orchestrator.ApproveAsync(run.Id, Prefix(hash), Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["planner", "test-writer", "holdout-writer", "implementer", "reviewer", "reviewer"], calls.Select(c => c.Role));
        Assert.Equal("xhigh", calls.Single(c => c.Role == "implementer").Effort);
        Assert.Equal(["claude-opus-5-6", "claude-sonnet-5-6"], calls.Where(c => c.Role == "reviewer").Select(c => c.Model));
        var reviews = run.Steps.Single(s => s.Name == "review").Attempts;
        Assert.Equal([null, "claude-sonnet-5-6"], reviews.Select(a => a.Model));
        Assert.StartsWith("the second reviewer (claude-sonnet-5-6) approves", reviews[1].Outcome, StringComparison.Ordinal);
        Assert.Contains("You approved the plan.", File.ReadAllText(Path.Combine(store.RunDir(run.Id), run.ChangeFile!)), StringComparison.Ordinal);
        Assert.Contains("and the human approved its plan", calls.Single(c => c.Role == "implementer").Prompt, StringComparison.Ordinal);

        run = await orchestrator.ApproveAsync(run.Id, run.WorkCommit![..12], Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
        var tampered = store.Load(run.Id)!;
        tampered.Decisions.RemoveAll(x => x.Gate == Gates.Plan);
        Assert.Contains(RunVerifier.Verify(store.RunDir(run.Id), tampered), p => p.Contains("nobody approved its plan", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_static_rules_set_a_floor_that_the_planner_cannot_lower()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("low")));
        using var _ = store;

        // The spec names TLS: the security rule rates it high before any code.
        var run = await orchestrator.SubmitSpecAsync(Specs.Valid, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal((RiskLevels.High, RiskLevels.Low, RiskLevels.High), (run.Risk!.Spec, run.Risk.Planner, run.Risk.Planned));
        Assert.Contains("rules: security; planner: low", run.Outcome, StringComparison.Ordinal);
        Assert.Contains("# The static rules rated the spec: high", calls[0].Prompt, StringComparison.Ordinal);
        Assert.Contains("security (high)", calls[0].Prompt, StringComparison.Ordinal);
        var spec = FactoryJson.Read<RiskAssessment>(Path.Combine(store.RunDir(run.Id), "risk", "spec.json"));
        Assert.Equal("security", Assert.Single(spec.Matches).Rule);
    }

    [Fact]
    public async Task A_rejected_plan_goes_back_to_the_planner_with_the_reason()
    {
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, n => FakeRunner.Plan(n == 1 ? "high" : "medium")));
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);
        Assert.Equal(Gates.Plan, Orchestrator.WaitingDraft(run).Gate);

        run = await orchestrator.RejectAsync(run.Id, "Change only Hello.cs; leave the other classes alone.", Ct);

        Assert.Equal(["planner", "planner", "test-writer", "holdout-writer", "implementer", "reviewer"], calls.Select(c => c.Role));
        Assert.Contains("# The human rejected the last plan", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Contains("Change only Hello.cs", calls[1].Prompt, StringComparison.Ordinal);
        Assert.Equal((RiskLevels.Medium, false), (run.Risk!.Planned, run.PlanGated));
        Assert.Equal(Gates.Change, Orchestrator.WaitingDraft(run).Gate);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_change_that_turns_out_high_gets_the_second_reviewer_and_says_so_at_the_gate()
    {
        List<Call> calls = [];
        var writes = new Dictionary<string, (string, string)> { ["implementer"] = ("Directory.Build.props", "<Project />\n") };
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("medium"), writes: writes));
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal((RiskLevels.Medium, RiskLevels.High, RiskLevels.High), (run.Risk!.Planned, run.Risk.Change, run.Risk.Level));
        Assert.Equal("high", calls.Single(c => c.Role == "implementer").Effort);
        Assert.Equal(2, calls.Count(c => c.Role == "reviewer"));
        var text = File.ReadAllText(Path.Combine(store.RunDir(run.Id), run.ChangeFile!));
        Assert.Contains("build-settings (high)", text, StringComparison.Ordinal);
        Assert.Contains("The risk is high only after coding. No human approved a plan before the code was written.", text, StringComparison.Ordinal);
        Assert.Equal("high", run.Steps.Single(s => s.Name == "checks").Attempts[^1].Risk);
    }

    [Fact]
    public async Task A_note_at_the_change_gate_goes_to_the_fixer_and_the_change_comes_back_to_the_gate()
    {
        List<Call> calls = [];
        var checks = new FakeChecks();
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("low")), checks);
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);
        Assert.Equal(Gates.Change, Orchestrator.WaitingDraft(run).Gate);
        var first = run.WorkCommit;

        run = await orchestrator.RejectAsync(run.Id, "Log the greeting at debug level too.", Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["fixer", "reviewer"], calls.Skip(5).Select(c => c.Role));
        var fix = calls[5].Prompt;
        Assert.Contains("# The human sent the change back", fix, StringComparison.Ordinal);
        Assert.Contains("Log the greeting at debug level too.", fix, StringComparison.Ordinal);
        Assert.Equal(2, checks.Requests.Count);
        Assert.NotEqual(first, run.WorkCommit);
        var (gate, file, _) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Change, "steps/08-approve/change-2.md"), (gate, file));
        Assert.Contains("The fixer changed the code for it", File.ReadAllText(Path.Combine(store.RunDir(run.Id), file)), StringComparison.Ordinal);
        var d = Assert.Single(run.Decisions, d => d.Gate == Gates.Change);
        Assert.Equal((GateDecision.Rejected, first), (d.Decision, d.Commit));
        Assert.Equal(d.Hash, run.Steps.Single(s => s.Name == "implement").Attempts[^1].Reviews);

        run = await orchestrator.ApproveAsync(run.Id, run.WorkCommit![..12], Ct);

        Assert.Equal(RunStates.Succeeded, run.State);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task A_fixer_that_changes_nothing_for_the_note_brings_its_answer_to_the_gate()
    {
        List<Call> calls = [];
        const string Disagrees = "The note asks for a log line that the spec rules out, so I changed no files.\n\n## Not done\n- The log line: the spec's constraints.\n\n## Open questions\n- None\n";
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("low"), fixer: _ => Disagrees));
        using var _ = store;
        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        run = await orchestrator.RejectAsync(run.Id, "Log the greeting.", Ct);

        Assert.Equal(RunStates.WaitingForHuman, run.State);
        Assert.Equal(["fixer"], calls.Skip(5).Select(c => c.Role));
        var (gate, file, _) = Orchestrator.WaitingDraft(run);
        Assert.Equal((Gates.Change, "steps/08-approve/change-2.md"), (gate, file));
        var text = File.ReadAllText(Path.Combine(store.RunDir(run.Id), file));
        Assert.Contains("## Your last note\n\nLog the greeting.", text, StringComparison.Ordinal);
        Assert.Contains("The fixer made no change for it. What it says:", text, StringComparison.Ordinal);
        Assert.Contains("the spec rules out", text, StringComparison.Ordinal);
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));
    }

    [Fact]
    public async Task The_repository_can_add_a_rule_at_its_base_commit_and_not_a_lower_one()
    {
        Directory.CreateDirectory(Path.Combine(_repo.Root, ".factory"));
        File.WriteAllText(Path.Combine(_repo.Root, ".factory", "risk.json"), """{ "rules": [ { "id": "hello", "level": "high", "what": "The greeting", "paths": ["src/Hello.cs"] } ] }""");
        await _repo.GitAsync("add", ".factory/risk.json");
        await _repo.GitAsync("commit", "--quiet", "-m", "risk rules");
        List<Call> calls = [];
        var (store, orchestrator) = await CreateAsync(Agents(calls, _ => FakeRunner.Plan("low")));
        using var _ = store;

        var run = await orchestrator.SubmitSpecAsync(PlainSpec, force: false, Ct);

        Assert.Equal((RiskLevels.High, "hello"), (run.Risk!.Change, run.History.Last(h => h.Type == "risk.rated").Data["rules"]));
        Assert.NotNull(run.Pins.Risk!.RepoHash);
        Assert.True(File.Exists(Path.Combine(store.RunDir(run.Id), "config", "risk", "repo.json")));
        Assert.Empty(RunVerifier.Verify(store.RunDir(run.Id), store.Load(run.Id)!));

        File.WriteAllText(Path.Combine(_repo.Root, ".factory", "risk.json"), """{ "rules": [ { "id": "all", "level": "low", "what": "Everything", "paths": ["**"] } ] }""");
        await _repo.GitAsync("commit", "--quiet", "-am", "lower");
        Assert.Contains("can only raise", (await Assert.ThrowsAsync<FactoryException>(() => orchestrator.SubmitAsync("Another request", Ct))).Message, StringComparison.Ordinal);
    }
}
