using Factory.Checks;
using Factory.Model;
using Factory.Store;

namespace Factory.Tests;

public class StackSurveyTests
{
    private const string Sandbox = "10.0.405";

    private static StackSurvey Survey(Dictionary<string, string> files) =>
        StackSurvey.Analyze(files.Keys.ToList(), p => files.GetValueOrDefault(p), Sandbox);

    private static string Project(string body = "", string sdk = "Microsoft.NET.Sdk") =>
        $"<Project Sdk=\"{sdk}\">{body}</Project>";

    private static string Packages(params string[] names) =>
        "<ItemGroup>" + string.Concat(names.Select(n => $"<PackageReference Include=\"{n}\" />")) + "</ItemGroup>";

    private static readonly TestPolicyConfig Block = new();

    private static StackSurvey Policed(Dictionary<string, string> files) =>
        StackSurvey.Analyze(files.Keys.ToList(), p => files.GetValueOrDefault(p), Sandbox, Block);

    [Fact]
    public void The_policy_needs_xunit_and_coverlet_in_every_test_project()
    {
        var s = Policed(new()
        {
            [".editorconfig"] = "",
            ["test/Directory.Build.props"] = "<Project>" + Packages("Microsoft.NET.Test.Sdk", "xunit.runner.visualstudio", "coverlet.collector") + "</Project>",
            ["test/Ok/Ok.csproj"] = Project(Packages("xunit")),
            ["test/V3/V3.csproj"] = Project(Packages("xunit.v3")),
            ["other/NoCov/NoCov.csproj"] = Project(Packages("xunit", "Microsoft.NET.Test.Sdk", "xunit.runner.visualstudio", "coverlet.msbuild")),
            ["other/Nu/Nu.csproj"] = Project(Packages("NUnit", "Microsoft.NET.Test.Sdk", "NUnit3TestAdapter")),
        });

        Assert.Equal(TestPolicy.Block, s.Policy);
        Assert.Equal(["other/NoCov/NoCov.csproj: missing coverlet.collector", "other/Nu/Nu.csproj: uses nunit; the factory needs xUnit"],
            s.Violations.Select(v => v.ToString()));
        Assert.False(s.Violations[1].Fixable);
        // The violations say what is missing, so the coverage suggestion is not repeated.
        Assert.DoesNotContain(s.Suggestions, x => x.Id is "coverage" or "test-results");
    }

    [Fact]
    public void In_testing_platform_mode_the_policy_needs_xunit_v3_and_coverlet_mtp()
    {
        var s = Policed(new()
        {
            [".editorconfig"] = "",
            ["global.json"] = """{ "test": { "runner": "Microsoft.Testing.Platform" } }""",
            ["A/A.csproj"] = Project(Packages("xunit.v3", "coverlet.MTP")),
            ["B/B.csproj"] = Project(Packages("xunit.v3", "coverlet.collector")),
            ["C/C.csproj"] = Project(Packages("xunit", "Microsoft.NET.Test.Sdk")),
        });

        Assert.Equal(["B/B.csproj: missing coverlet.MTP", "C/C.csproj: uses xunit; the factory needs xUnit"], s.Violations.Select(v => v.ToString()));
    }

    [Fact]
    public void The_conformance_check_blames_a_change_only_for_what_it_broke()
    {
        static PolicyViolation V(string project, params string[] missing) => new() { Project = project, Missing = [.. missing] };
        static PolicyViolation F(string project) => new() { Project = project, Framework = "nunit" };
        List<PolicyViolation> baseline = [V("a", "coverlet.collector"), F("n")];

        var (broken, known) = TestPolicy.Compare([V("a", "coverlet.collector"), F("n"), V("new", "coverlet.collector")], baseline, strict: false);
        Assert.Equal(["new"], broken.Select(v => v.Project));
        Assert.Equal(["a", "n"], known.Select(v => v.Project));

        // A change that removes one more package from a project is blamed for it.
        Assert.Single(TestPolicy.Compare([V("a", "coverlet.collector", "xunit.runner.visualstudio")], baseline, strict: false).Broken);

        // The conform run must fix every project that packages can fix, but not the other frameworks.
        var strict = TestPolicy.Compare([V("a", "coverlet.collector"), F("n")], baseline, strict: true);
        Assert.Equal(["a"], strict.Broken.Select(v => v.Project));
        Assert.Equal(["n"], strict.Known.Select(v => v.Project));
    }

    [Fact]
    public void The_conform_spec_passes_the_spec_validator()
    {
        var s = Policed(new()
        {
            ["Directory.Packages.props"] = "<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup></Project>",
            ["A/A.csproj"] = Project(Packages("xunit", "Microsoft.NET.Test.Sdk")),
            ["N/N.csproj"] = Project(Packages("NUnit", "Microsoft.NET.Test.Sdk")),
        });
        var config = new TestPolicyConfig { Versions = new() { ["coverlet.collector"] = "10.1.1" } };

        var spec = Factory.Specs.SpecDocument.Parse(TestPolicy.ConformSpec(s, config));

        Assert.True(spec.IsValid, string.Join("; ", spec.Errors));
        Assert.Contains("coverlet.collector 10.1.1, xunit.runner.visualstudio (the latest stable version)", spec.Text, StringComparison.Ordinal);
        Assert.Contains("`N/N.csproj`: it uses nunit", spec.Text, StringComparison.Ordinal);
    }

    [Fact]
    public void An_unknown_enforce_mode_is_refused()
    {
        const string json = """{ "name": "dotnet", "version": 1, "testPolicy": { "enforce": "strict" } }""";
        Assert.Throws<FactoryException>(() => Factory.Config.StackConfig.FromCopy(json));
    }

    [Fact]
    public void Inherited_build_files_give_the_test_framework_and_coverage_and_comments_do_not_count()
    {
        // The layout of the HealthChecks repository: test packages come from test/Directory.Build.props.
        var s = Survey(new()
        {
            [".editorconfig"] = "root = true",
            ["Directory.Build.props"] = "<Project><PropertyGroup><EnableNETAnalyzers>true</EnableNETAnalyzers></PropertyGroup>"
                + Packages("Roslynator.Analyzers") + "<!--<ItemGroup><PackageReference Include=\"IDisposableAnalyzers\" /></ItemGroup>--></Project>",
            ["Directory.Packages.props"] = "<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup></Project>",
            ["test/Directory.Build.props"] = "<Project><Import Project=\"..\\Directory.Build.props\" />"
                + Packages("Microsoft.NET.Test.Sdk", "xunit", "xunit.runner.visualstudio", "coverlet.collector") + "</Project>",
            ["test/A.Tests/A.Tests.csproj"] = Project(),
            ["src/A/A.csproj"] = Project(),
        });

        Assert.Equal(2, s.ProjectCount);
        var t = Assert.Single(s.TestProjects);
        Assert.Equal(("test/A.Tests/A.Tests.csproj", TestFrameworks.Xunit, TestRunners.VSTest, TestResults.TrxLogger, "coverlet.collector"),
            (t.Path, t.Framework, t.Platform, t.Results, t.Coverage));
        Assert.Equal(["NetAnalyzers", "Roslynator.Analyzers"], s.Analyzers);
        Assert.True(s.CentralPackageManagement);
        Assert.Empty(s.Suggestions);
    }

    [Fact]
    public void Microsoft_testing_platform_mode_picks_the_report_option_of_each_framework()
    {
        var s = Survey(new()
        {
            [".editorconfig"] = "root = true",
            ["global.json"] = """{ "sdk": { "version": "10.0.100", "rollForward": "latestFeature" }, "test": { "runner": "Microsoft.Testing.Platform" } }""",
            ["x/X.csproj"] = Project(Packages("xunit.v3")),
            ["m/M.csproj"] = Project(Packages("MSTest")),
            ["n/N.csproj"] = Project("<PropertyGroup><EnableNUnitRunner>true</EnableNUnitRunner></PropertyGroup>" + Packages("NUnit", "NUnit3TestAdapter")),
            ["s/S.csproj"] = Project(sdk: "MSTest.Sdk/3.6.0"),
        });

        Assert.Equal(TestRunners.Mtp, s.TestRunner);
        Assert.True(s.Sdk.Compatible);
        Assert.Equal(TestResults.XunitTrx, s.TestProject("x/X.csproj")!.Results);
        Assert.Equal(TestResults.Trx, s.TestProject("m/M.csproj")!.Results);
        Assert.Equal(TestResults.Trx, s.TestProject("s/S.csproj")!.Results);
        Assert.Equal(TestResults.ExitCode, s.TestProject("n/N.csproj")!.Results);
        Assert.Equal("Microsoft.Testing.Extensions.CodeCoverage", s.TestProject("m/M.csproj")!.Coverage);

        var results = Assert.Single(s.Suggestions, x => x.Id == "test-results");
        Assert.Contains("Microsoft.Testing.Extensions.TrxReport", results.Text, StringComparison.Ordinal);
        Assert.Contains("(N)", results.Text, StringComparison.Ordinal);
        var coverage = Assert.Single(s.Suggestions, x => x.Id == "coverage");
        Assert.Contains("2 of 4 test projects", coverage.Text, StringComparison.Ordinal);
        Assert.Contains("Microsoft.Testing.Extensions.CodeCoverage", coverage.Text, StringComparison.Ordinal);
    }

    [Fact]
    public void A_repository_with_gaps_gets_one_suggestion_for_each()
    {
        var s = Survey(new()
        {
            ["global.json"] = """{ "sdk": { "version": "8.0.100" } }""",
            ["T/T.csproj"] = Project(Packages("Microsoft.NET.Test.Sdk", "xunit", "xunit.runner.visualstudio")),
        });

        Assert.False(s.Sdk.Compatible);
        Assert.Equal(["sdk", "coverage", "editorconfig"], s.Suggestions.Select(x => x.Id));
        Assert.Contains("coverlet.collector", s.Suggestions[1].Text, StringComparison.Ordinal);
        Assert.Contains("SDK 8.0.100", s.Suggestions[0].Text, StringComparison.Ordinal);

        var none = Survey(new() { [".editorconfig"] = "", ["src/A/A.csproj"] = Project() });
        Assert.Equal(["tests"], none.Suggestions.Select(x => x.Id));
    }

    [Theory]
    [InlineData(null, null, true)]
    [InlineData("8.0.100", null, false)]
    [InlineData("8.0.100", "latestMajor", true)]
    [InlineData("10.0.100", "latestFeature", true)]
    [InlineData("10.0.400", null, true)]
    [InlineData("10.0.406", "latestPatch", false)]
    [InlineData("10.0.500", "latestFeature", false)]
    [InlineData("10.0.405", "disable", true)]
    [InlineData("9.0.100", "latestMinor", false)]
    public void Sdk_roll_forward_follows_the_sdk_rules(string? requested, string? rollForward, bool allowed) =>
        Assert.Equal(allowed, SdkSurvey.Allows(requested, rollForward, Sandbox));

    [Fact]
    public void Imports_resolve_relative_paths_and_GetPathOfFileAbove()
    {
        HashSet<string> existing = ["Directory.Build.props", "src/Directory.Build.props", "build/versions.props"];

        Assert.Equal("Directory.Build.props",
            StackSurvey.ResolveImport("$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))", "src/Directory.Build.props", existing));
        Assert.Equal("build/versions.props", StackSurvey.ResolveImport("build/versions.props", "Directory.Build.props", existing));
        Assert.Equal("build/versions.props", StackSurvey.ResolveImport("$(MSBuildThisFileDirectory)..\\build\\versions.props", "src/Directory.Build.props", existing));
        Assert.Null(StackSurvey.ResolveImport("$(SomeProperty)/x.props", "Directory.Build.props", existing));
    }

    [Fact]
    public void A_project_that_says_it_is_not_a_test_project_is_not_one()
    {
        var s = Survey(new()
        {
            [".editorconfig"] = "",
            ["Helpers/Helpers.csproj"] = Project("<PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup>" + Packages("xunit")),
        });
        Assert.Empty(s.TestProjects);
    }

    [Theory]
    [InlineData(TestRunners.Mtp, TestResults.XunitTrx, "--report-xunit-trx")]
    [InlineData(TestRunners.Mtp, TestResults.Trx, "--report-trx")]
    [InlineData(TestRunners.VSTest, TestResults.TrxLogger, "--logger")]
    public void The_test_command_carries_the_report_option(string runner, string results, string option)
    {
        var cmd = DotnetChecks.TestCommand(runner, results, "t/T.csproj", "/factory/out/test/results-1", 10);

        Assert.Contains(option, cmd);
        Assert.Contains("/factory/out/test/results-1", cmd);
        Assert.Equal(runner == TestRunners.Mtp, cmd.Contains("--project"));
    }

    [Fact]
    public void Exit_code_only_commands_ask_for_no_report()
    {
        Assert.DoesNotContain(DotnetChecks.TestCommand(TestRunners.Mtp, TestResults.ExitCode, "t/T.csproj", "/r", 10), a => a.StartsWith("--report", StringComparison.Ordinal));
        Assert.DoesNotContain("--logger", DotnetChecks.TestCommand(TestRunners.VSTest, TestResults.ExitCode, "t/T.csproj", "/r", 10));
    }

    [Fact]
    public void A_refused_report_option_is_recognized()
    {
        Assert.True(ToolOutput.RefusesReportOption(
            "  Option '--report-trx' is provided by the 'Microsoft.Testing.Extensions.TrxReport' extension. Add a package reference to use it."));
        Assert.False(ToolOutput.RefusesReportOption("Failed!  - Failed: 1, Passed: 1"));
    }

    [Fact]
    public void A_trx_from_the_testing_platform_is_read_per_test_and_framework()
    {
        const string trx = """
            <?xml version="1.0" encoding="utf-8"?>
            <TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
              <Results>
                <UnitTestResult testId="1" testName="X.T.Pass" outcome="Passed" />
                <UnitTestResult testId="2" testName="X.T.Fail" outcome="Failed"><Output><ErrorInfo><Message>boom</Message></ErrorInfo></Output></UnitTestResult>
              </Results>
              <TestDefinitions>
                <UnitTest id="1" storage="/workspace/t/bin/Debug/net10.0/T.dll" />
                <UnitTest id="2" storage="/workspace/t/bin/Debug/net10.0/T.dll" />
              </TestDefinitions>
            </TestRun>
            """;

        var results = ToolOutput.ReadTrx(trx);

        Assert.Equal(["X.T.Pass [net10.0]", "X.T.Fail [net10.0]"], results.Select(r => r.Key));
        Assert.Equal("boom", results[1].Message);
    }
}

public sealed class StackSurveyGitTests : IAsyncLifetime
{
    private readonly TempRepo _repo = new();

    public ValueTask InitializeAsync() => _repo.InitializeAsync();

    public ValueTask DisposeAsync() => _repo.DisposeAsync();

    [Fact]
    public async Task A_commit_is_read_without_a_checkout_and_later_edits_do_not_count()
    {
        Directory.CreateDirectory(Path.Combine(_repo.Root, "t"));
        File.WriteAllText(Path.Combine(_repo.Root, "t", "T.csproj"),
            "\uFEFF<Project Sdk=\"Microsoft.NET.Sdk\"><ItemGroup><PackageReference Include=\"xunit\" /><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup></Project>");
        await _repo.GitAsync("add", "-A");
        await _repo.GitAsync("commit", "--quiet", "-m", "test project");
        var commit = await _repo.GitAsync("rev-parse", "HEAD");
        File.WriteAllText(Path.Combine(_repo.Root, "t", "T.csproj"), "<Project Sdk=\"Microsoft.NET.Sdk\" />");

        var files = await Git.ReadFilesAsync(_repo.Root, commit, ["t/T.csproj", "missing.props", "README.md"], TestContext.Current.CancellationToken);
        Assert.StartsWith("<Project", files["t/T.csproj"], StringComparison.Ordinal);
        Assert.Null(files["missing.props"]);
        Assert.NotNull(files["README.md"]);

        var survey = await StackSurvey.ReadAsync(_repo.Root, commit, new Factory.Config.StackConfig { Name = "dotnet", Version = 1 }, TestContext.Current.CancellationToken);
        Assert.Equal(commit, survey.Commit);
        Assert.Equal(TestFrameworks.Xunit, Assert.Single(survey.TestProjects).Framework);
    }
}
