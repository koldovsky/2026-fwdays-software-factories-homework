using Factory.Agents;
using Factory.Checks;
using Factory.Util;

namespace Factory.Tests;

public class ChangeSetTests
{
    [Fact]
    public void Parse_reads_files_and_the_lines_each_change_added()
    {
        var names = "M\0src/A/Calc.cs\0A\0src/A/New file.cs\0D\0old.txt\0";
        var diff = """
            diff --git a/src/A/Calc.cs b/src/A/Calc.cs
            index 1111111..2222222 100644
            --- a/src/A/Calc.cs
            +++ b/src/A/Calc.cs
            @@ -3,0 +4,2 @@ public static class Calc
            +    public static int Sub(int a, int b) => a - b;
            +
            @@ -10 +12 @@ x
            -old
            +new
            @@ -20,3 +23,0 @@ y
            -gone
            diff --git a/src/A/New file.cs b/src/A/New file.cs
            new file mode 100644
            --- /dev/null
            +++ b/src/A/New file.cs
            @@ -0,0 +1,3 @@
            +a
            +b
            +c
            diff --git a/old.txt b/old.txt
            deleted file mode 100644
            --- a/old.txt
            +++ /dev/null
            @@ -1 +0,0 @@
            -x
            """;

        var changes = ChangeSet.Parse(names, diff);

        Assert.Equal(["src/A/Calc.cs", "src/A/New file.cs", "old.txt"], changes.Files.Select(f => f.Path));
        var calc = changes.Find("src/A/Calc.cs")!;
        Assert.True(calc.HasChangedLine(4));
        Assert.True(calc.HasChangedLine(5));
        Assert.True(calc.HasChangedLine(12));
        Assert.False(calc.HasChangedLine(6));
        Assert.False(calc.HasChangedLine(23));
        Assert.True(changes.Find("src/A/New file.cs")!.HasChangedLine(3));
        Assert.True(changes.Find("old.txt")!.Deleted);
        Assert.Empty(changes.Find("old.txt")!.AddedLines);
    }
}

public sealed class ProjectGraphTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "factory-tests", "graph-" + Guid.NewGuid().ToString("N")[..8]);

    public ProjectGraphTests()
    {
        Project("src/A/A.csproj");
        Project("src/B/B.csproj", @"..\A\A.csproj");
        Project("test/T/T.csproj", @"..\..\src\B\B.csproj");
        Project("tools/C/C.csproj");
        Project("src/A/bin/Debug/Copy.csproj"); // build output: never a project
    }

    public void Dispose() => FileUtil.DeleteDirectory(_root);

    private void Project(string path, params string[] references)
    {
        var full = Path.Combine(_root, path);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        var refs = string.Concat(references.Select(r => $"<ProjectReference Include=\"{r}\" />"));
        File.WriteAllText(full, $"<Project Sdk=\"Microsoft.NET.Sdk\"><ItemGroup>{refs}</ItemGroup></Project>");
    }

    private IReadOnlyList<string> Affected(params string[] files) =>
        ProjectGraph.Scan(_root).Affected(ChangeSet.Parse(string.Concat(files.Select(f => $"M\0{f}\0")), ""));

    [Theory]
    [InlineData("Directory.Packages.props", true)]
    [InlineData("src/Directory.Build.props", true)]
    [InlineData("build/versions.targets", true)]
    [InlineData("global.json", true)]
    [InlineData("NuGet.Config", true)]
    [InlineData("test/_SHARED/ApiApprovalTests.cs", false)]
    [InlineData("README.md", false)]
    public void A_build_setting_is_a_non_code_file_the_build_reads(string path, bool expected) =>
        Assert.Equal(expected, ProjectGraph.IsBuildSetting(path));

    [Fact]
    public void Scan_finds_projects_and_their_references_but_not_build_output()
    {
        var graph = ProjectGraph.Scan(_root);

        Assert.Equal(["src/A/A.csproj", "src/B/B.csproj", "test/T/T.csproj", "tools/C/C.csproj"], graph.Projects);
        Assert.Equal(["src/A/A.csproj"], graph.ReferencesOf("src/B/B.csproj"));
    }

    [Fact]
    public void A_change_affects_its_project_and_everything_that_depends_on_it_dependencies_first()
    {
        Assert.Equal(["src/A/A.csproj", "src/B/B.csproj", "test/T/T.csproj"], Affected("src/A/Deep/Calc.cs"));
        Assert.Equal(["test/T/T.csproj"], Affected("test/T/CalcTests.cs"));
    }

    [Fact]
    public void A_build_file_affects_every_project_under_its_folder_and_docs_affect_none()
    {
        Assert.Equal(4, Affected("Directory.Build.props").Count);
        Assert.Equal(["src/A/A.csproj", "src/B/B.csproj", "test/T/T.csproj"], Affected("src/Directory.Build.props"));
        Assert.Empty(Affected("README.md", "docs/guide.md"));
    }

    [Fact]
    public void A_central_version_change_affects_only_the_projects_that_use_the_package()
    {
        File.WriteAllText(Path.Combine(_root, "src/A/A.csproj"), """<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="SSH.NET" /></ItemGroup></Project>""");
        File.WriteAllText(Path.Combine(_root, "Directory.Build.props"), """<Project><ItemGroup><PackageReference Include="SourceLink" /></ItemGroup></Project>""");
        var graph = ProjectGraph.Scan(_root);
        var change = ChangeSet.Parse("M\0Directory.Packages.props\0", "");

        // A uses SSH.NET; B and T depend on A. C does not.
        Assert.Equal(["src/A/A.csproj", "src/B/B.csproj", "test/T/T.csproj"],
            graph.Affected(change, new Dictionary<string, IReadOnlySet<string>> { ["Directory.Packages.props"] = new HashSet<string> { "ssh.net" } }));
        // A package that a shared build file references reaches every project under it.
        Assert.Equal(4, graph.Affected(change, new Dictionary<string, IReadOnlySet<string>> { ["Directory.Packages.props"] = new HashSet<string> { "SourceLink" } }).Count);
        Assert.Equal(4, graph.Affected(change).Count);
    }

    [Fact]
    public void Only_a_change_of_package_versions_alone_is_narrowed()
    {
        const string Before = """
            <Project>
              <PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>
              <ItemGroup>
                <PackageVersion Include="SSH.NET" Version="2023.0.0" />
                <PackageVersion Include="System.Buffers" Version="4.5.1" />
                <PackageVersion Include="TestHost" Version="8.0.11" Condition="'$(TargetFramework)' == 'net8.0'" />
                <PackageVersion Include="TestHost" Version="9.0.0" Condition="'$(TargetFramework)' == 'net9.0'" />
              </ItemGroup>
            </Project>
            """;
        var bumped = Before.Replace("2023.0.0", "2026.0.1", StringComparison.Ordinal).Replace("4.5.1", "4.6.1", StringComparison.Ordinal);
        Assert.Equal(["SSH.NET", "System.Buffers"], CentralPackages.ChangedVersions(Before, bumped)!.Order(StringComparer.Ordinal));

        var added = Before.Replace("</ItemGroup>", "<PackageVersion Include=\"Polly\" Version=\"8.0.0\" /></ItemGroup>", StringComparison.Ordinal);
        Assert.Equal(["Polly"], CentralPackages.ChangedVersions(Before, added));

        // Any other change, or a version from a property, can affect every project.
        Assert.Null(CentralPackages.ChangedVersions(Before, bumped.Replace("<ManagePackageVersionsCentrally>", "<CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled><ManagePackageVersionsCentrally>", StringComparison.Ordinal)));
        Assert.Null(CentralPackages.ChangedVersions(Before, Before.Replace("2023.0.0", "$(SshVersion)", StringComparison.Ordinal)));
        Assert.Null(CentralPackages.ChangedVersions(Before, "<Project"));
        // A version for one target framework is its own item.
        Assert.Equal(["TestHost"], CentralPackages.ChangedVersions(Before, Before.Replace("9.0.0", "9.0.1", StringComparison.Ordinal)));
    }
}

public class ToolOutputTests
{
    [Fact]
    public void ReadTrx_keys_each_result_by_test_and_framework()
    {
        var trx = """
            <TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
              <Results>
                <UnitTestResult testId="1" testName="Ns.Tests.Passes" outcome="Passed" />
                <UnitTestResult testId="2" testName="Ns.Tests.Fails" outcome="Failed">
                  <Output><ErrorInfo><Message>Assert.Equal() Failure
            Expected: 1</Message></ErrorInfo></Output>
                </UnitTestResult>
              </Results>
              <TestDefinitions>
                <UnitTest id="1" storage="/workspace/test/t/bin/debug/net8.0/t.dll" />
                <UnitTest id="2" storage="/workspace/test/t/bin/debug/net8.0/t.dll" />
              </TestDefinitions>
            </TestRun>
            """;

        var results = ToolOutput.ReadTrx(trx);

        Assert.Equal(["Ns.Tests.Passes [net8.0]", "Ns.Tests.Fails [net8.0]"], results.Select(r => r.Key));
        Assert.False(results[0].IsFailure);
        Assert.True(results[1].IsFailure);
        Assert.Equal("Assert.Equal() Failure", results[1].Message);
        Assert.Equal("Assert.Equal() Failure\nExpected: 1", results[1].Detail?.Replace("\r\n", "\n", StringComparison.Ordinal));
        Assert.Empty(ToolOutput.ReadTrx("not xml"));
    }

    [Fact]
    public void ReadFormatReport_gives_one_finding_per_wanted_change_with_a_relative_path()
    {
        var json = """
            [{"FilePath":"/workspace/src/A/Calc.cs","FileChanges":[
              {"LineNumber":7,"CharNumber":22,"DiagnosticId":"WHITESPACE","FormatDescription":"Fix whitespace formatting."},
              {"LineNumber":9,"CharNumber":1,"DiagnosticId":"IDE0005","FormatDescription":"Using directive is unnecessary."}]}]
            """;

        var findings = ToolOutput.ReadFormatReport(json, "/workspace");

        Assert.Equal([("WHITESPACE", "src/A/Calc.cs", 7), ("IDE0005", "src/A/Calc.cs", 9)], findings.Select(f => (f.Rule, f.File!, f.Line!.Value)));
        Assert.Empty(ToolOutput.ReadFormatReport("[]", "/workspace"));
    }

    [Fact]
    public void ReadGitleaksReport_names_the_rule_file_and_line()
    {
        var json = """[{"RuleID":"github-pat","Description":"GitHub token","File":"src/A.cs","StartLine":7,"Commit":"8e5edbdf925d1234","Secret":"REDACTED"}]""";

        var finding = Assert.Single(ToolOutput.ReadGitleaksReport(json));

        Assert.Equal("secret:github-pat", finding.Rule);
        Assert.Equal(("src/A.cs", 7), (finding.File, finding.Line!.Value));
        Assert.Contains("8e5edbdf925d", finding.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("REDACTED", finding.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void ReadBuildErrors_reads_located_and_unlocated_errors_once()
    {
        var output = """
            /workspace/src/A/Calc.cs(7,47): error CS1503: Argument 2: cannot convert from 'string' to 'int' [/workspace/src/A/A.csproj::TargetFramework=net8.0]
            /workspace/src/A/Calc.cs(7,47): error CS1503: Argument 2: cannot convert from 'string' to 'int' [/workspace/src/A/A.csproj::TargetFramework=net9.0]
            /workspace/test/F/F.csproj : error NU1504: Warning As Error: Duplicate 'PackageReference' items found. [/workspace/test/F/F.csproj]
            /workspace/src/A/Calc.cs(3,1): warning CS0168: not an error [/workspace/src/A/A.csproj]
            """;

        var errors = ToolOutput.ReadBuildErrors(output, "/workspace");

        Assert.Equal(2, errors.Count);
        Assert.Equal(("CS1503", "src/A/Calc.cs", (int?)7), (errors[0].Rule, errors[0].File, errors[0].Line));
        Assert.Equal("Argument 2: cannot convert from 'string' to 'int'", errors[0].Message);
        Assert.Equal(("NU1504", "test/F/F.csproj", (int?)null), (errors[1].Rule, errors[1].File, errors[1].Line));
    }
}

public class CheckContainerTests
{
    [Fact]
    public void Only_a_container_without_a_network_turns_off_the_retries_of_npm()
    {
        var docker = new DockerOptions();

        Assert.Equal(["--network", "none", "--env", "NPM_CONFIG_FETCH_RETRIES=0"], CheckContainer.NetworkArgs(docker, network: false));
        Assert.DoesNotContain(CheckContainer.NetworkArgs(docker, network: true), a => a.StartsWith("NPM_", StringComparison.Ordinal));
        Assert.Contains($"HTTPS_PROXY={docker.Egress.ProxyUrl}", CheckContainer.NetworkArgs(docker, network: true));
    }

    [Fact]
    public void Quote_passes_any_path_to_sh_as_one_argument()
    {
        Assert.Equal("'src/My App/A.csproj'", CheckContainer.Quote("src/My App/A.csproj"));
        Assert.Equal(@"'it'\''s'", CheckContainer.Quote("it's"));
    }

    [Fact]
    public void Findings_are_kept_once_per_check()
    {
        var result = new CheckResult { Name = "build" };
        result.AddFinding(new Finding("CS1503", "bad", "src/A.cs", 7));
        result.AddFinding(new Finding("CS1503", "bad", "src/A.cs", 7));
        result.AddFinding(new Finding("CS1503", "bad", "src/A.cs", 8));

        Assert.Equal(2, result.Findings.Count);
    }
}
