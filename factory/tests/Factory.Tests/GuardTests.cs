using Factory.Checks;

namespace Factory.Tests;

public class GuardTests
{
    /// <summary>One changed file: its head text (null when deleted), its base text (null when new), and the head lines the change added.</summary>
    private sealed record Change(string Path, string? Head, string? Base, params int[] Added);

    private static List<Finding> Scan(IReadOnlySet<string>? known, params Change[] changes)
    {
        var names = string.Concat(changes.Select(c => $"{(c.Head is null ? "D" : c.Base is null ? "A" : "M")}\0{c.Path}\0"));
        var diff = string.Concat(changes.Select(c =>
            $"diff --git a/{c.Path} b/{c.Path}\n+++ b/{c.Path}\n" + string.Concat(c.Added.Select(l => $"@@ -0,0 +{l} @@\n"))));
        var head = changes.Where(c => c.Head is not null).ToDictionary(c => c.Path, c => c.Head!);
        var before = changes.Where(c => c.Base is not null).ToDictionary(c => c.Path, c => c.Base!);
        return Guard.Scan(ChangeSet.Parse(names, diff), head, before, () => known ?? new HashSet<string>());
    }

    private static List<Finding> Scan(params Change[] changes) => Scan(null, changes);

    [Fact]
    public void A_suppression_on_a_changed_line_is_found_and_one_on_an_old_line_or_in_a_comment_is_not()
    {
        const string code = """
            namespace N;
            #pragma warning disable IDE1006 // Naming Styles
            public static class C
            {
                // #pragma warning disable CS0168
                [System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707")]
                public const string MeterName = "m";
            #pragma warning restore IDE1006
            }
            """;

        var findings = Scan(new Change("src/C.cs", code, "", 2, 5, 6, 8));

        Assert.Equal([(Guard.Suppression, 2), (Guard.Suppression, 6)], findings.Select(f => (f.Rule, f.Line!.Value)));
        Assert.Contains("#pragma warning disable", findings[0].Message, StringComparison.Ordinal);
        Assert.Contains("ask the human under \"Open questions\"", findings[0].Message, StringComparison.Ordinal);
        Assert.Empty(Scan(new Change("src/C.cs", code, code, 7)));
    }

    [Theory]
    [InlineData("#nullable disable", Guard.Suppression)]
    [InlineData("[ExcludeFromCodeCoverage]", Guard.Suppression)]
    [InlineData("[Fact(Skip = \"flaky\")]", Guard.SkippedTest)]
    [InlineData("[Theory(DisplayName = \"x\", Skip = \"later\")]", Guard.SkippedTest)]
    [InlineData("[Ignore(\"later\")]", Guard.SkippedTest)]
    [InlineData("Assert.Skip(\"not on Linux\");", Guard.SkippedTest)]
    [InlineData("Skip.If(OperatingSystem.IsLinux());", Guard.SkippedTest)]
    public void Code_that_turns_checks_or_tests_off_is_found(string line, string rule) =>
        Assert.Equal(rule, Assert.Single(Scan(new Change("test/T.cs", $"class T\n{{\n    {line}\n}}\n", null, 3))).Rule);

    [Theory]
    [InlineData("[Fact]")]
    [InlineData("[JsonIgnore]")]
    [InlineData("[IgnoreDataMember]")]
    [InlineData("var skip = options.Skip;")]
    [InlineData("using System.Diagnostics.CodeAnalysis;")]
    public void Ordinary_code_is_not_found(string line) =>
        Assert.Empty(Scan(new Change("test/T.cs", $"class T\n{{\n    {line}\n}}\n", null, 3)));

    [Fact]
    public void An_analyzer_config_that_lowers_a_severity_is_found_and_one_that_raises_it_is_not()
    {
        const string before = "root = true\n[*.cs]\ndotnet_diagnostic.CA2000.severity = error\ndotnet_diagnostic.IDE0005.severity = warning\ncsharp_style_var_elsewhere = true:warning\n";
        const string after = "root = true\n[*.cs]\ndotnet_diagnostic.CA2000.severity = warning\ndotnet_diagnostic.IDE0005.severity = error\ncsharp_style_var_elsewhere = true:silent\ndotnet_diagnostic.CA1707.severity = none\ngenerated_code = true\n";

        var findings = Scan(new Change(".editorconfig", after, before, 3, 4, 5, 6, 7));

        Assert.Equal(4, findings.Count);
        Assert.Contains(findings, f => f.Line == 5 && f.Message.Contains("to `silent`", StringComparison.Ordinal));
        Assert.Contains(findings, f => f.Line == 6 && f.Message.Contains("`dotnet_diagnostic.CA1707.severity` to `none`", StringComparison.Ordinal));
        Assert.Contains(findings, f => f.Line == 7 && f.Message.Contains("generated code", StringComparison.Ordinal));
        Assert.Contains(findings, f => f.Line is null && f.Message.Contains("Lowers `dotnet_diagnostic.CA2000.severity` from error to warning", StringComparison.Ordinal));
    }

    [Fact]
    public void Removing_a_strict_setting_is_found()
    {
        const string before = "[*.cs]\ndotnet_diagnostic.CA2100.severity = error\n";
        var findings = Scan(new Change("src/.editorconfig", "[*.cs]\n", before));
        Assert.Contains("Removes `dotnet_diagnostic.CA2100.severity = error`", Assert.Single(findings).Message, StringComparison.Ordinal);

        const string props = "<Project>\n  <PropertyGroup>\n    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include=\"SonarAnalyzer.CSharp\" />\n  </ItemGroup>\n</Project>\n";
        var removed = Scan(new Change("Directory.Build.props", "<Project>\n</Project>\n", props));
        Assert.Equal(2, removed.Count);
        Assert.Contains(removed, f => f.Message.Contains("TreatWarningsAsErrors", StringComparison.Ordinal));
        Assert.Contains(removed, f => f.Message.Contains("SonarAnalyzer.CSharp", StringComparison.Ordinal));
    }

    [Fact]
    public void A_changed_setting_is_judged_by_its_new_value_and_a_version_bump_is_no_finding()
    {
        const string before = "<Project>\n  <ItemGroup>\n    <PackageVersion Include=\"Microsoft.CodeAnalysis.NetAnalyzers\" Version=\"9.0.0\" />\n  </ItemGroup>\n  <PropertyGroup>\n    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>\n  </PropertyGroup>\n</Project>\n";
        var bumped = before.Replace("9.0.0", "10.0.0", StringComparison.Ordinal);
        Assert.Empty(Scan(new Change("Directory.Packages.props", bumped, before, 3)));

        var off = before.Replace("<TreatWarningsAsErrors>true", "<TreatWarningsAsErrors>false", StringComparison.Ordinal);
        var finding = Assert.Single(Scan(new Change("Directory.Packages.props", off, before, 6)));
        Assert.Equal((Guard.Setting, 6), (finding.Rule, finding.Line!.Value));
    }

    [Theory]
    [InlineData("<NoWarn>$(NoWarn);CS1591</NoWarn>")]
    [InlineData("<WarningsNotAsErrors>NU1608</WarningsNotAsErrors>")]
    [InlineData("<PackageReference Include=\"Old.Lib\" NoWarn=\"NU1701\" />")]
    [InlineData("<EnableNETAnalyzers>false</EnableNETAnalyzers>")]
    [InlineData("<RunAnalyzersDuringBuild>false</RunAnalyzersDuringBuild>")]
    [InlineData("<AnalysisMode>Minimum</AnalysisMode>")]
    [InlineData("<Nullable>disable</Nullable>")]
    [InlineData("<WarningLevel>2</WarningLevel>")]
    public void Build_settings_that_hide_warnings_are_found(string line) =>
        Assert.Equal(Guard.Setting, Assert.Single(Scan(new Change("src/P/P.csproj", $"<Project>\n  {line}\n</Project>\n", "<Project>\n</Project>\n", 2))).Rule);

    [Fact]
    public void A_new_project_may_repeat_a_setting_of_the_repository_and_an_old_project_may_not_add_it()
    {
        const string project = "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <PropertyGroup>\n    <NoWarn>$(NoWarn);CS1591</NoWarn>\n  </PropertyGroup>\n</Project>\n";
        var known = new HashSet<string> { "<NoWarn>$(NoWarn);CS1591</NoWarn>" };

        Assert.Empty(Scan(known, new Change("src/New/New.csproj", project, null, 1, 2, 3, 4, 5)));
        Assert.Single(Scan(new Change("src/New/New.csproj", project, null, 1, 2, 3, 4, 5)));
        Assert.Single(Scan(known, new Change("src/Old/Old.csproj", project, "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <PropertyGroup>\n  </PropertyGroup>\n</Project>\n", 3)));
    }

    [Fact]
    public void Deleting_a_shared_settings_file_is_found_and_deleting_a_project_is_not()
    {
        var findings = Scan(
            new Change(".editorconfig", null, "root = true\n"),
            new Change("Directory.Build.props", null, "<Project />\n"),
            new Change("src/Old/Old.csproj", null, "<Project />\n"),
            new Change("README.md", null, "# Readme\n"));

        Assert.Equal([".editorconfig", "Directory.Build.props"], findings.Select(f => f.File));
        Assert.All(findings, f => Assert.Contains("Deletes", f.Message, StringComparison.Ordinal));
    }

    [Fact]
    public void Other_files_are_not_read()
    {
        Assert.Empty(Scan(new Change("docs/notes.md", "#pragma warning disable\n<NoWarn>x</NoWarn>\n", null, 1, 2)));
    }
}
