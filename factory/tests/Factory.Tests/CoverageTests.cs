using Factory.Checks;

namespace Factory.Tests;

public class CoverageTests
{
    /// <summary>The shape coverlet writes, from the sandbox probe: source "/" and absolute file names.</summary>
    private static string Cobertura(string filename, params (int Line, int Hits)[] lines) => $"""
        <?xml version="1.0" encoding="utf-8"?>
        <coverage line-rate="0.5" version="1.9">
          <sources><source>/</source></sources>
          <packages><package name="Lib"><classes>
            <class name="Lib.Calc" filename="{filename}">
              <methods><method name="M"><lines><line number="999" hits="0" /></lines></method></methods>
              <lines>{string.Concat(lines.Select(l => $"<line number=\"{l.Line}\" hits=\"{l.Hits}\" branch=\"False\" />"))}</lines>
            </class>
          </classes></package></packages>
        </coverage>
        """;

    private static ChangeSet Changes(string path, string hunks) =>
        ChangeSet.Parse($"M\0{path}\0", $"""
            diff --git a/{path} b/{path}
            --- a/{path}
            +++ b/{path}
            {hunks}
            """);

    [Fact]
    public void Cobertura_paths_become_repository_paths_and_hits_merge_across_files()
    {
        var hits = new LineHits();
        hits.AddCobertura(Cobertura("workspace/src/Lib/Calc.cs", (6, 1), (11, 0), (12, 0)), "/workspace");
        // The same file from another project or target framework: a line counts as run when any run hit it.
        hits.AddCobertura(Cobertura("workspace/src/Lib/Calc.cs", (6, 0), (11, 3)), "/workspace");
        // A deterministic build's /_/ root, and a package's source outside the repository.
        hits.AddCobertura(Cobertura("/_/src/Lib/Other.cs", (1, 1)), "/workspace");
        hits.AddCobertura(Cobertura("/root/.nuget/packages/x/X.cs", (1, 1)), "/workspace");

        Assert.Equal(2, hits.FileCount);
        var calc = hits.Of("src/Lib/Calc.cs")!;
        Assert.Equal(1, calc[6]);
        Assert.Equal(1, calc[11]);
        Assert.Equal(0, calc[12]);
        Assert.False(calc.ContainsKey(999));
        Assert.NotNull(hits.Of("src/Lib/Other.cs"));
    }

    [Fact]
    public void Only_changed_lines_that_coverlet_instruments_count()
    {
        var hits = new LineHits();
        hits.AddCobertura(Cobertura("workspace/src/Lib/Calc.cs", (6, 1), (7, 1), (11, 0), (12, 0), (13, 0), (20, 0)), "/workspace");
        // Lines 5-7 and 10-13 changed; 5 and 10 are not instrumented (a signature, a brace); 20 did not change.
        var changes = ChangeSet.Parse("M\0src/Lib/Calc.cs\0M\0src/Lib/Iface.cs\0M\0test/T/CalcTests.cs\0", """
            diff --git a/src/Lib/Calc.cs b/src/Lib/Calc.cs
            --- a/src/Lib/Calc.cs
            +++ b/src/Lib/Calc.cs
            @@ -5,0 +5,3 @@
            +a
            +b
            +c
            @@ -9,0 +10,4 @@
            +d
            +e
            +f
            +g
            diff --git a/src/Lib/Iface.cs b/src/Lib/Iface.cs
            --- a/src/Lib/Iface.cs
            +++ b/src/Lib/Iface.cs
            @@ -1,0 +2 @@
            +h
            diff --git a/test/T/CalcTests.cs b/test/T/CalcTests.cs
            --- a/test/T/CalcTests.cs
            +++ b/test/T/CalcTests.cs
            @@ -1,0 +2 @@
            +i
            """);

        var report = hits.ChangedLines(changes, p => p.StartsWith("src/", StringComparison.Ordinal));

        Assert.Equal(CoverageStates.Measured, report.State);
        Assert.Equal((5, 2), (report.Lines, report.Covered));
        Assert.Equal(40.0, report.Percent);
        var file = Assert.Single(report.Files);
        Assert.Equal(["11-13"], file.Uncovered);
        Assert.Equal(["src/Lib/Iface.cs"], report.NoData);
        Assert.Equal("changed-line coverage 2 of 5 (40%)", report.Summary);
    }

    [Fact]
    public void Ranges_join_neighbouring_lines()
    {
        Assert.Equal(["3", "5-7", "10"], LineHits.Ranges([3, 5, 6, 7, 10]));
        Assert.Empty(LineHits.Ranges([]));
    }

    [Fact]
    public void A_report_that_was_not_measured_says_why()
    {
        Assert.Equal("changed-line coverage not measured: the test check did not run", new ChecksReport { Stack = "dotnet", BaseCommit = "a", HeadCommit = "b" }.Coverage.Summary);
    }

    [Theory]
    [InlineData(TestRunners.VSTest, TestResults.TrxLogger, "coverlet.collector", "--collect")]
    [InlineData(TestRunners.Mtp, TestResults.XunitTrx, "coverlet.MTP", "--coverlet")]
    public void The_test_command_asks_the_projects_coverage_tool_for_cobertura(string runner, string results, string tool, string option)
    {
        var cmd = DotnetChecks.TestCommand(runner, results, "t/T.csproj", "/r", 10, tool);
        Assert.Contains(option, cmd);
        Assert.Contains(runner == TestRunners.Mtp ? "cobertura" : "XPlat Code Coverage", cmd);
    }

    [Theory]
    [InlineData(TestRunners.VSTest, TestResults.TrxLogger, null)]
    [InlineData(TestRunners.VSTest, TestResults.TrxLogger, "coverlet.MTP")]
    [InlineData(TestRunners.Mtp, TestResults.XunitTrx, "coverlet.collector")]
    [InlineData(TestRunners.VSTest, TestResults.TrxLogger, "coverlet.msbuild")]
    public void A_coverage_tool_that_does_not_work_in_the_mode_is_not_asked(string runner, string results, string? tool) =>
        Assert.Empty(DotnetChecks.CoverageArgs(runner, results, tool));
}
