using Factory.Checks;
using Factory.Config;
using Factory.Specs;

namespace Factory.Tests;

public class RedTestsTests
{
    private static readonly AcceptanceCriterion[] Criteria =
    [
        new("AC-1", "The description names the host.", "it contains the host"),
        new("AC-2", "The public API does not change.", "`ApiApprovalTests` passes"),
    ];

    private const string Source = """
        // AC-2 is covered by ApiApprovalTests.
        public class Ssl
        {
            [Fact]
            public async Task AC1_names_the_host() { }
        }
        """;

    private static TestOutcome Pass(string key) => new(key, "Passed", null);

    private static TestOutcome Fail(string key) => new(key, "Failed", "Expected host");

    private static Dictionary<string, IReadOnlyList<TestOutcome>> Results(params TestOutcome[] tests) => tests.Length == 0 ? [] : new() { ["t/T.csproj"] = tests };

    private static readonly Dictionary<string, IReadOnlyList<Finding>> Built = [];

    [Fact]
    public void Failing_tests_named_after_criteria_are_red_and_an_existing_named_test_counts_for_its_criterion()
    {
        var (report, findings) = RedTests.Judge(Criteria, new Dictionary<string, string> { ["t/SslTests.cs"] = Source },
            Results(Fail("N.Ssl.AC1_names_the_host [net8.0]"), Pass("N.ApiApprovalTests.public_api [net8.0]"), Fail("N.Network.needs_internet [net8.0]")), Built);

        Assert.Empty(findings);
        Assert.Equal(RedStates.Red, report.State);
        // A failing test without a criterion ID (a network test that failed before too) is not one of the red tests.
        Assert.Equal("N.Ssl.AC1_names_the_host [net8.0]", Assert.Single(report.Tests).Test);
        Assert.Equal(["AC1_names_the_host"], report.Criteria[0].Tests);
        Assert.Equal("ApiApprovalTests", report.Criteria[1].Existing);
    }

    [Fact]
    public void A_criterion_with_no_test_and_tests_that_already_pass_are_not_red()
    {
        var (report, findings) = RedTests.Judge(
            [.. Criteria, new AcceptanceCriterion("AC-3", "Something new.", "`Unhealthy`")],
            new Dictionary<string, string> { ["t/SslTests.cs"] = Source },
            Results(Pass("N.Ssl.AC1_names_the_host [net8.0]"), Pass("N.ApiApprovalTests.public_api [net8.0]")), Built);

        Assert.Equal(RedStates.NotRed, report.State);
        // `Unhealthy` names no test that ran, so it does not stand in for a test of AC-3. The comment "AC-2" is not a test.
        Assert.Equal("criterion", Assert.Single(findings).Rule);
        Assert.Contains("AC-3 has no test", findings[0].Message, StringComparison.Ordinal);

        var (_, onlyGreen) = RedTests.Judge(Criteria, new Dictionary<string, string> { ["t/SslTests.cs"] = Source },
            Results(Pass("N.Ssl.AC1_names_the_host [net8.0]"), Pass("N.ApiApprovalTests.public_api [net8.0]")), Built);
        Assert.Equal("red", Assert.Single(onlyGreen).Rule);
    }

    [Fact]
    public void A_test_project_that_calls_missing_code_needs_the_change_but_other_build_errors_are_mistakes()
    {
        Dictionary<string, IReadOnlyList<Finding>> missing = new()
        {
            ["t/T.csproj"] = [new("CS1061", "'SslHealthCheck' does not contain a definition for 'Timeout'", "t/SslTests.cs", 9), new("CS0246", "The type 'HostInfo' could not be found", "t/SslTests.cs", 12)],
        };
        var (report, findings) = RedTests.Judge(Criteria, new Dictionary<string, string> { ["t/SslTests.cs"] = Source }, Results(), missing, new HashSet<string> { "ApiApprovalTests" });
        Assert.Empty(findings);
        Assert.Equal(["t/T.csproj"], report.NeedTheChange);
        // No test ran, but a test project declares the existing test that AC-2 names.
        Assert.Equal("ApiApprovalTests", report.Criteria[1].Existing);

        var (_, unknown) = RedTests.Judge(Criteria, new Dictionary<string, string> { ["t/SslTests.cs"] = Source }, Results(), missing);
        Assert.Contains("AC-2 has no test", Assert.Single(unknown).Message, StringComparison.Ordinal);

        Dictionary<string, IReadOnlyList<Finding>> typo = new() { ["t/T.csproj"] = [new("CS1002", "; expected", "t/SslTests.cs", 9)] };
        var (_, mistakes) = RedTests.Judge([Criteria[0]], new Dictionary<string, string> { ["t/SslTests.cs"] = Source }, Results(), typo);
        Assert.Contains("not because the code they call is missing: ; expected", Assert.Single(mistakes).Message, StringComparison.Ordinal);
    }

    [Fact]
    public void The_implementation_keeps_the_test_writers_files_and_makes_its_red_tests_pass()
    {
        var red = new RedReport
        {
            Commit = "abcdef0123456789",
            Files = [new("t/SslTests.cs", "blob1"), new("t/Old.cs", null)],
            Tests = [new("t/T.csproj", "N.Ssl.AC1_names_the_host [net8.0]", "Expected host")],
            NeedTheChange = ["u/U.csproj"],
            Criteria = [new("AC-1", ["AC1_names_the_host"], null), new("AC-4", ["AC4_x"], null)],
        };
        Dictionary<string, IReadOnlyList<TestOutcome>> green = new()
        {
            ["t/T.csproj"] = [Pass("N.Ssl.AC1_names_the_host [net8.0]")],
            ["u/U.csproj"] = [Pass("N.U.AC4_x [net8.0]")],
        };
        Assert.Empty(RedTests.Kept(red, new Dictionary<string, string?> { ["t/SslTests.cs"] = "blob1", ["t/Old.cs"] = null }, green));

        var changed = RedTests.Kept(red, new Dictionary<string, string?> { ["t/SslTests.cs"] = "blob2", ["t/Old.cs"] = null }, green);
        Assert.Contains("git checkout abcdef012345 -- t/SslTests.cs", Assert.Single(changed).Message, StringComparison.Ordinal);

        // A file that the human allowed may change; its red tests must still run and pass.
        var released = new HashSet<string>(StringComparer.Ordinal) { "t/SslTests.cs" };
        Assert.Empty(RedTests.Kept(red, new Dictionary<string, string?> { ["t/SslTests.cs"] = "blob2", ["t/Old.cs"] = null }, green, released));
        Dictionary<string, IReadOnlyList<TestOutcome>> renamed = new()
        {
            ["t/T.csproj"] = [Pass("N.Ssl.AC1_renamed [net8.0]")],
            ["u/U.csproj"] = [Pass("N.U.AC4_x [net8.0]")],
        };
        Assert.Contains("N.Ssl.AC1_names_the_host [net8.0] did not run", Assert.Single(RedTests.Kept(red, new Dictionary<string, string?> { ["t/SslTests.cs"] = "blob2", ["t/Old.cs"] = null }, renamed, released)).Message, StringComparison.Ordinal);

        Dictionary<string, IReadOnlyList<TestOutcome>> skipped = new()
        {
            ["t/T.csproj"] = [new("N.Ssl.AC1_names_the_host [net8.0]", "NotExecuted", null)],
            ["u/U.csproj"] = [],
        };
        var problems = RedTests.Kept(red, new Dictionary<string, string?> { ["t/SslTests.cs"] = "blob1", ["t/Old.cs"] = null }, skipped);
        Assert.Equal(2, problems.Count);
        Assert.Contains("does not pass (NotExecuted)", problems[0].Message, StringComparison.Ordinal);
        Assert.Contains("No test with a criterion ID ran", problems[1].Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_red_step_needs_a_spec_gate_before_it_and_an_agent_after_it()
    {
        var root = Path.Combine(Path.GetTempPath(), "factory-red-" + Guid.NewGuid().ToString("N"));
        var from = ConfigCatalog.LoadDefault().Root;
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(root, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target);
        }
        try
        {
            File.WriteAllText(Path.Combine(root, "pipelines", "nogate.json"), """
                { "name": "nogate", "version": 1, "steps": [
                  { "name": "tests", "agent": "test-writer", "red": "dotnet" },
                  { "name": "implement", "agent": "implementer" } ] }
                """);
            var e = Assert.Throws<FactoryException>(() => ConfigCatalog.Load(root).Pipeline("nogate"));
            Assert.Contains("\"red\" is for one agent step after the spec gate", e.Message, StringComparison.Ordinal);
            Assert.Contains(ConfigCatalog.Load(root).Pipeline("default").Steps, s => s.Red == "dotnet");
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}
