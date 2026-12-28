using Factory.Checks;

namespace Factory.Tests;

public class AnalyzersTests
{
    // The shape of a real log from the sandbox: csc with NetAnalyzers and SonarAnalyzer.CSharp, SARIF 2.1.
    private const string Sarif = """
        {
          "$schema": "http://json.schemastore.org/sarif-2.1.0",
          "version": "2.1.0",
          "runs": [{
            "results": [
              { "ruleId": "CS1718", "level": "warning", "message": { "text": "Comparison made to same variable" },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 4 } } }] },
              { "ruleId": "S1764", "level": "warning", "message": { "text": "Correct one of the identical expressions on both sides of operator '=='." },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 4 } } }] },
              { "ruleId": "S4790", "level": "warning", "message": { "text": "Use a stronger hashing algorithm." },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 8 } } }] },
              { "ruleId": "CA5351", "level": "warning", "message": { "text": "<Main>$ uses a broken cryptographic algorithm MD5" },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 8 } } }] },
              { "ruleId": "S1135", "level": "warning", "message": { "text": "Complete the task associated to this 'TODO' comment." },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 9 } } }] },
              { "ruleId": "S2068", "level": "warning", "message": { "text": "Make sure this hard-coded password is safe." },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 20 } } }] },
              { "ruleId": "S4507", "level": "warning", "message": { "text": "Make sure this debug feature is deactivated before delivering the code in production." },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 10 } } }] },
              { "ruleId": "IDE0005", "level": "warning", "message": { "text": "Using directive is unnecessary." },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/src/App/Program.cs" }, "region": { "startLine": 1 } } }] }
            ],
            "tool": { "driver": { "name": "Microsoft (R) Visual C# Compiler", "rules": [
              { "id": "CS1718", "properties": { "category": "Compiler" } },
              { "id": "S1764", "helpUri": "https://rules.sonarsource.com/csharp/RSPEC-1764", "properties": { "category": "Major Bug" } },
              { "id": "S4790", "properties": { "category": "Critical Vulnerability" } },
              { "id": "CA5351", "helpUri": "https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca5351", "properties": { "category": "Security" } },
              { "id": "S1135", "properties": { "category": "Info Code Smell" } },
              { "id": "S2068", "properties": { "category": "Blocker Vulnerability" } },
              { "id": "S4507", "properties": { "category": "Minor Security Hotspot" } },
              { "id": "IDE0005", "properties": { "category": "Style" } }
            ] } }
          }]
        }
        """;

    private static ChangeSet Changed(string path, params int[] lines) =>
        ChangeSet.Parse($"M\0{path}\0", $"diff --git a/{path} b/{path}\n+++ b/{path}\n" + string.Concat(lines.Select(l => $"@@ -0,0 +{l} @@\n")));

    [Fact]
    public void A_sarif_log_gives_each_result_with_its_rule_category_and_a_relative_path()
    {
        var results = Analyzers.ReadSarif("\uFEFF" + Sarif, "/workspace");

        Assert.Equal(8, results.Count);
        var bug = results[1];
        Assert.Equal(("S1764", "Major Bug", "src/App/Program.cs", 4), (bug.RuleId, bug.Category, bug.File, bug.Line!.Value));
        Assert.Equal("https://rules.sonarsource.com/csharp/RSPEC-1764", bug.HelpUri);
        Assert.Empty(Analyzers.ReadSarif("not json", "/workspace"));
    }

    [Fact]
    public void Bugs_and_security_rules_on_changed_lines_fail_and_the_rest_is_reported_or_ignored()
    {
        var results = Analyzers.ReadSarif(Sarif, "/workspace");

        var (blocking, reported, elsewhere) = Analyzers.Judge(results, Changed("src/App/Program.cs", 1, 4, 8, 9, 10), new AnalyzersConfig());

        // The compiler and IDE results belong to the build and format checks; S2068 is on a line the change did not touch.
        Assert.Equal(["S1764", "S4790", "CA5351"], blocking.Select(f => f.Rule));
        Assert.All(blocking, f => Assert.True(f.IsNew));
        Assert.Contains("[Major Bug] (https://rules.sonarsource.com/csharp/RSPEC-1764). Fix the cause; do not suppress it.", blocking[0].Message, StringComparison.Ordinal);
        // A security hotspot asks for a review, not a fix: it is reported, as code smells are.
        Assert.Equal(["S1135", "S4507"], reported.Select(f => f.Rule));
        Assert.All(reported, f => Assert.False(f.IsNew));
        Assert.Equal(1, elsewhere);
    }

    [Fact]
    public void The_stack_pack_can_fail_or_ignore_single_rules_and_change_the_categories()
    {
        var results = Analyzers.ReadSarif(Sarif, "/workspace");
        var config = new AnalyzersConfig { FailCategories = ["Vulnerability"], FailRules = ["S1135"], IgnoreRules = ["s4790"] };

        var (blocking, reported, _) = Analyzers.Judge(results, Changed("src/App/Program.cs", 4, 8, 9, 10), config);

        Assert.Equal(["S1135"], blocking.Select(f => f.Rule));
        Assert.Equal(["S1764", "CA5351", "S4507"], reported.Select(f => f.Rule));
    }

    [Fact]
    public void Naming_rules_are_left_to_the_repository()
    {
        const string naming = """
            { "runs": [{ "results": [
              { "ruleId": "CA1707", "level": "warning", "message": { "text": "Remove the underscores from member name" },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/a.cs" }, "region": { "startLine": 1 } } }] },
              { "ruleId": "S101", "level": "warning", "message": { "text": "Rename class" },
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "file:///workspace/a.cs" }, "region": { "startLine": 1 } } }] }
            ], "tool": { "driver": { "rules": [ { "id": "CA1707", "properties": { "category": "Naming" } }, { "id": "S101", "properties": { "category": "Minor Code Smell" } } ] } } }] }
            """;
        var stack = Factory.Config.ConfigCatalog.LoadDefault().Stack("dotnet").Analyzers;

        var (blocking, reported, _) = Analyzers.Judge(Analyzers.ReadSarif(naming, "/workspace"), Changed("a.cs", 1), stack);

        Assert.Empty(blocking);
        Assert.Empty(reported);
    }

    [Fact]
    public void A_result_that_each_target_framework_repeats_counts_once()
    {
        var twice = Analyzers.ReadSarif(Sarif, "/workspace").Concat(Analyzers.ReadSarif(Sarif, "/workspace"));
        Assert.Equal(3, Analyzers.Judge(twice, Changed("src/App/Program.cs", 4, 8), new AnalyzersConfig()).Blocking.Count);
    }

    [Theory]
    [InlineData("Security", true)]
    [InlineData("Major Bug", true)]
    [InlineData("Critical Vulnerability", true)]
    [InlineData("Minor Security Hotspot", false)]
    [InlineData("Major Code Smell", false)]
    [InlineData("Reliability", false)]
    [InlineData("Debugging", false)]
    public void A_category_fails_when_it_is_or_ends_with_a_failing_one(string category, bool fails) =>
        Assert.Equal(fails, Analyzers.Fails(category, new AnalyzersConfig().FailCategories));

    [Fact]
    public void The_extra_build_keeps_warnings_as_warnings_and_imports_the_sandbox_only_targets()
    {
        var args = Analyzers.BuildArgs("src/App/App.csproj", new AnalyzersConfig(), "/factory/out/factory-analyzers.targets");
        Assert.Contains("-p:TreatWarningsAsErrors=false", args);
        Assert.Contains("-p:AnalysisMode=Recommended", args);
        Assert.Contains("-p:CustomAfterMicrosoftCommonTargets=/factory/out/factory-analyzers.targets", args);

        var targets = Analyzers.Targets(new AnalyzersConfig(), "/factory/out/analyzers");
        Assert.Contains("<ErrorLog>/factory/out/analyzers/$(MSBuildProjectName)-", targets, StringComparison.Ordinal);
        Assert.Contains($"Exists('{Analyzers.SonarPath}')", targets, StringComparison.Ordinal);
        Assert.Contains("'true' == 'false'", Analyzers.Targets(new AnalyzersConfig { Sonar = false }, "/x"), StringComparison.Ordinal);
    }
}
