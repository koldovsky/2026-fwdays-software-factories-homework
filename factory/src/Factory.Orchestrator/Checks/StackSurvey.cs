using System.Globalization;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using Factory.Config;
using Factory.Store;

namespace Factory.Checks;

/// <summary>
/// What the .NET stack of a repository is, read from its files at one commit: the SDK it asks for, how its tests
/// run, which test framework and coverage tool each test project uses, its analyzers, and its format settings.
/// <para>
/// It is static: it reads the project files and the <c>Directory.Build.*</c> and <c>Directory.Packages.props</c>
/// files they inherit, and follows simple imports. It does not run MSBuild, so a package that a condition or an
/// unusual import adds can be missed. The checks use it to pick each test project's result format, and the
/// human gets its suggestions. It never changes the repository.
/// </para>
/// </summary>
public sealed class StackSurvey
{
    public int Schema { get; set; } = 1;
    public string Stack { get; set; } = "dotnet";
    public string? Commit { get; set; }
    public SdkSurvey Sdk { get; set; } = new();

    /// <summary>"vstest", or "mtp" when global.json selects Microsoft.Testing.Platform for dotnet test.</summary>
    public string TestRunner { get; set; } = TestRunners.VSTest;

    public int ProjectCount { get; set; }
    public bool EditorConfig { get; set; }
    public bool CentralPackageManagement { get; set; }

    /// <summary>Analyzer packages that some project references, and "NetAnalyzers" when the SDK's analyzers are on.</summary>
    public List<string> Analyzers { get; set; } = [];

    public List<TestProjectSurvey> TestProjects { get; set; } = [];

    /// <summary>"block", "warn" or "off": the test policy this survey was made with.</summary>
    public string Policy { get; set; } = TestPolicy.Off;

    /// <summary>Test projects that do not follow the test policy (see <see cref="TestPolicy"/>).</summary>
    public List<PolicyViolation> Violations { get; set; } = [];

    public List<Suggestion> Suggestions { get; set; } = [];

    public TestProjectSurvey? TestProject(string path) => TestProjects.FirstOrDefault(p => p.Path == path);

    // ---- reading ---------------------------------------------------------------------------------

    private static readonly string[] ProjectExtensions = [".csproj", ".fsproj", ".vbproj"];

    /// <summary>Surveys a commit, with no checkout: two git processes, whatever the size of the repository.</summary>
    public static async Task<StackSurvey> ReadAsync(string repoDir, string commit, StackConfig stack, CancellationToken ct = default)
    {
        var all = (await Git.RunAsync(repoDir, "ls-tree", "-r", "--name-only", "-z", commit).ConfigureAwait(false))
            .Split('\0', StringSplitOptions.RemoveEmptyEntries);
        var wanted = all.Where(IsBuildFile).ToList();
        var files = await Git.ReadFilesAsync(repoDir, commit, wanted, ct).ConfigureAwait(false);
        var survey = Analyze(all, p => files.GetValueOrDefault(p), stack.SandboxSdk, stack.TestPolicy);
        survey.Commit = commit;
        return survey;
    }

    /// <summary>Surveys a folder, such as a checks workspace.</summary>
    public static StackSurvey ReadFolder(string root, StackConfig stack)
    {
        var all = new List<string>();
        Walk(root, root, all);
        return Analyze(all, p =>
        {
            var full = Path.Combine(root, p);
            return File.Exists(full) ? File.ReadAllText(full) : null;
        }, stack.SandboxSdk, stack.TestPolicy);
    }

    private static bool IsBuildFile(string path)
    {
        var name = Path.GetFileName(path);
        return ProjectExtensions.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase)
            || name.EndsWith(".props", StringComparison.OrdinalIgnoreCase)
            || name.EndsWith(".targets", StringComparison.OrdinalIgnoreCase)
            || name.Equals("global.json", StringComparison.OrdinalIgnoreCase);
    }

    private static void Walk(string root, string dir, List<string> files)
    {
        foreach (var file in Directory.EnumerateFiles(dir))
        {
            files.Add(Path.GetRelativePath(root, file).Replace('\\', '/'));
        }
        foreach (var sub in Directory.EnumerateDirectories(dir))
        {
            var name = Path.GetFileName(sub);
            if (name is not (".git" or "bin" or "obj" or "node_modules" or "artifacts"))
            {
                Walk(root, sub, files);
            }
        }
    }

    // ---- analysis (pure) -------------------------------------------------------------------------

    /// <summary>The survey of a file list, with a reader that gives a file's text or null. Paths use '/'.</summary>
    public static StackSurvey Analyze(IReadOnlyCollection<string> paths, Func<string, string?> read, string sandboxSdk, TestPolicyConfig? policy = null)
    {
        var survey = new StackSurvey();
        var docs = new Dictionary<string, XDocument?>(StringComparer.OrdinalIgnoreCase);
        XDocument? Doc(string path)
        {
            if (!docs.TryGetValue(path, out var doc))
            {
                var text = read(path);
                try
                {
                    doc = text is null ? null : XDocument.Parse(text);
                }
                catch (XmlException)
                {
                    doc = null;
                }
                docs[path] = doc;
            }
            return doc;
        }
        var existing = new HashSet<string>(paths, StringComparer.OrdinalIgnoreCase);

        ReadGlobalJson(survey, read("global.json"), sandboxSdk);
        survey.EditorConfig = paths.Any(p => Path.GetFileName(p).Equals(".editorconfig", StringComparison.OrdinalIgnoreCase));
        var central = Doc("Directory.Packages.props");
        survey.CentralPackageManagement = central is not null && Properties(central).GetValueOrDefault("ManagePackageVersionsCentrally")?.Equals("true", StringComparison.OrdinalIgnoreCase) == true;
        var globalPackages = central is null ? [] : Items(central, "GlobalPackageReference").ToList();

        var projects = paths.Where(p => ProjectExtensions.Contains(Path.GetExtension(p), StringComparer.OrdinalIgnoreCase)).Order(StringComparer.Ordinal).ToList();
        survey.ProjectCount = projects.Count;
        var analyzers = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var project in projects)
        {
            var (packages, props, sdk) = Evaluate(project, Doc, existing);
            packages.UnionWith(globalPackages);
            foreach (var p in packages.Where(IsAnalyzer))
            {
                analyzers.Add(p);
            }
            if (!string.Equals(props.GetValueOrDefault("EnableNETAnalyzers"), "false", StringComparison.OrdinalIgnoreCase)
                && (props.ContainsKey("EnableNETAnalyzers") || props.ContainsKey("AnalysisLevel") || props.ContainsKey("AnalysisMode")))
            {
                analyzers.Add("NetAnalyzers");
            }
            var test = Classify(project, packages, props, sdk, survey.TestRunner);
            if (test is not null)
            {
                survey.TestProjects.Add(test);
            }
        }
        survey.Analyzers = [.. analyzers];
        if (policy is { IsOn: true })
        {
            survey.Policy = policy.Enforce;
            survey.Violations = TestPolicy.Evaluate(survey);
        }
        survey.Suggestions = Suggest(survey);
        return survey;
    }

    private static void ReadGlobalJson(StackSurvey survey, string? text, string sandboxSdk)
    {
        survey.Sdk.Sandbox = sandboxSdk;
        if (text is null)
        {
            survey.Sdk.Compatible = true;
            return;
        }
        try
        {
            using var doc = JsonDocument.Parse(text, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
            var root = doc.RootElement;
            if (root.TryGetProperty("sdk", out var sdk))
            {
                survey.Sdk.Requested = sdk.TryGetProperty("version", out var v) ? v.GetString() : null;
                survey.Sdk.RollForward = sdk.TryGetProperty("rollForward", out var r) ? r.GetString() : null;
            }
            if (root.TryGetProperty("test", out var test) && test.TryGetProperty("runner", out var runner)
                && runner.GetString() == "Microsoft.Testing.Platform")
            {
                survey.TestRunner = TestRunners.Mtp;
            }
        }
        catch (JsonException)
        {
            // An unreadable global.json breaks dotnet too; the checks will show it.
        }
        survey.Sdk.Compatible = SdkSurvey.Allows(survey.Sdk.Requested, survey.Sdk.RollForward, sandboxSdk);
    }

    /// <summary>
    /// The package references and properties a project gets: Directory.Build.props (nearest, and what it imports),
    /// the project, then Directory.Build.targets. Conditions are not evaluated; the last value of a property wins.
    /// </summary>
    private static (HashSet<string> Packages, Dictionary<string, string> Props, string? Sdk) Evaluate(
        string project, Func<string, XDocument?> doc, HashSet<string> existing)
    {
        var packages = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var props = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Load(string? path, int depth)
        {
            if (path is null || depth > 8 || !visited.Add(path) || doc(path) is not { } d)
            {
                return;
            }
            foreach (var element in d.Root?.Elements() ?? [])
            {
                if (element.Name.LocalName == "Import")
                {
                    Load(ResolveImport((string?)element.Attribute("Project"), path, existing), depth + 1);
                }
                else if (element.Name.LocalName == "PropertyGroup")
                {
                    foreach (var p in element.Elements())
                    {
                        props[p.Name.LocalName] = p.Value.Trim();
                    }
                }
                else if (element.Name.LocalName == "ItemGroup")
                {
                    foreach (var item in element.Elements().Where(e => e.Name.LocalName == "PackageReference"))
                    {
                        if ((string?)item.Attribute("Include") is { } include)
                        {
                            packages.Add(include.Trim());
                        }
                        if ((string?)item.Attribute("Remove") is { } remove)
                        {
                            packages.Remove(remove.Trim());
                        }
                    }
                }
            }
        }

        var dir = DirOf(project);
        Load(FindAbove(dir, "Directory.Build.props", existing), 0);
        Load(project, 0);
        Load(FindAbove(dir, "Directory.Build.targets", existing), 0);
        var sdk = (string?)doc(project)?.Root?.Attribute("Sdk");
        return (packages, props, sdk);
    }

    /// <summary>Resolves an import path that does not need MSBuild: relative paths, $(MSBuildThisFileDirectory), and GetPathOfFileAbove.</summary>
    internal static string? ResolveImport(string? value, string importingFile, HashSet<string> existing)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }
        var dir = DirOf(importingFile);
        var above = System.Text.RegularExpressions.Regex.Match(value, @"GetPathOfFileAbove\(\s*'?([^',)]+)'?");
        if (above.Success)
        {
            // Starts in the parent of the importing file's folder, as MSBuild does for Directory.Build.* chains.
            var parent = dir.Length == 0 ? null : DirOf(dir);
            return parent is null ? null : FindAbove(parent, above.Groups[1].Value.Trim(), existing);
        }
        var path = value.Replace("$(MSBuildThisFileDirectory)", "", StringComparison.OrdinalIgnoreCase).Replace('\\', '/');
        if (path.Contains("$(", StringComparison.Ordinal) || path.Contains('*', StringComparison.Ordinal))
        {
            return null;
        }
        var combined = Normalize(dir.Length == 0 ? path : $"{dir}/{path}");
        return combined is not null && existing.Contains(combined) ? combined : null;
    }

    private static string? FindAbove(string dir, string name, HashSet<string> existing)
    {
        for (var d = dir; ; d = DirOf(d))
        {
            var candidate = d.Length == 0 ? name : $"{d}/{name}";
            if (existing.Contains(candidate))
            {
                return candidate;
            }
            if (d.Length == 0)
            {
                return null;
            }
        }
    }

    private static string DirOf(string path)
    {
        var i = path.LastIndexOf('/');
        return i < 0 ? "" : path[..i];
    }

    private static string? Normalize(string path)
    {
        var parts = new List<string>();
        foreach (var part in path.Split('/'))
        {
            if (part is "" or ".")
            {
                continue;
            }
            if (part == "..")
            {
                if (parts.Count == 0)
                {
                    return null;
                }
                parts.RemoveAt(parts.Count - 1);
                continue;
            }
            parts.Add(part);
        }
        return string.Join('/', parts);
    }

    private static Dictionary<string, string> Properties(XDocument doc) =>
        doc.Root?.Elements().Where(e => e.Name.LocalName == "PropertyGroup").SelectMany(g => g.Elements())
            .GroupBy(e => e.Name.LocalName, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.Last().Value.Trim(), StringComparer.OrdinalIgnoreCase) ?? [];

    private static IEnumerable<string> Items(XDocument doc, string itemName) =>
        doc.Root?.Elements().Where(e => e.Name.LocalName == "ItemGroup").SelectMany(g => g.Elements())
            .Where(e => e.Name.LocalName == itemName)
            .Select(e => (string?)e.Attribute("Include")).OfType<string>() ?? [];

    private static readonly string[] KnownAnalyzers =
    [
        "Microsoft.CodeAnalysis.NetAnalyzers", "SonarAnalyzer.CSharp", "StyleCop.Analyzers", "Roslynator.Analyzers",
        "Roslynator.Formatting.Analyzers", "Meziantou.Analyzer", "IDisposableAnalyzers", "Microsoft.VisualStudio.Threading.Analyzers",
        "AsyncFixer", "ErrorProne.NET.CoreAnalyzers", "SecurityCodeScan.VS2019",
    ];

    private static bool IsAnalyzer(string package) => KnownAnalyzers.Contains(package, StringComparer.OrdinalIgnoreCase);

    private static bool Has(HashSet<string> packages, params string[] names) => names.Any(packages.Contains);

    private static bool IsTrue(Dictionary<string, string> props, string name) =>
        string.Equals(props.GetValueOrDefault(name), "true", StringComparison.OrdinalIgnoreCase);

    private static TestProjectSurvey? Classify(string project, HashSet<string> packages, Dictionary<string, string> props, string? sdk, string runner)
    {
        var mstestSdk = sdk?.StartsWith("MSTest.Sdk", StringComparison.OrdinalIgnoreCase) == true;
        var framework =
            Has(packages, "xunit.v3", "xunit.v3.core", "xunit.v3.mtp-v1", "xunit.v3.mtp-v2", "xunit.v3.mtp-off") ? TestFrameworks.XunitV3
            : Has(packages, "xunit", "xunit.core") ? TestFrameworks.Xunit
            : mstestSdk || Has(packages, "MSTest", "MSTest.TestFramework") ? TestFrameworks.MSTest
            : Has(packages, "NUnit") ? TestFrameworks.NUnit
            : Has(packages, "TUnit", "TUnit.Core", "TUnit.Engine") ? TestFrameworks.TUnit
            : null;
        if (framework is null && !Has(packages, "Microsoft.NET.Test.Sdk") && !IsTrue(props, "IsTestProject"))
        {
            return null;
        }
        if (string.Equals(props.GetValueOrDefault("IsTestProject"), "false", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var mtpApp = framework == TestFrameworks.TUnit
            || IsTrue(props, "EnableMSTestRunner") || IsTrue(props, "EnableNUnitRunner")
            || IsTrue(props, "UseMicrosoftTestingPlatformRunner") || IsTrue(props, "TestingPlatformDotnetTestSupport")
            || (framework == TestFrameworks.XunitV3 && !Has(packages, "xunit.runner.visualstudio"));
        var trxExtension = Has(packages, "Microsoft.Testing.Extensions.TrxReport") || mstestSdk || Has(packages, "MSTest");

        string results;
        if (runner == TestRunners.Mtp)
        {
            results = framework == TestFrameworks.XunitV3 ? TestResults.XunitTrx
                : trxExtension ? TestResults.Trx
                : TestResults.ExitCode;
        }
        else
        {
            // dotnet test in VSTest mode: the TRX logger works through the VSTest adapter. A project that runs as a
            // Microsoft.Testing.Platform app under VSTest mode ignores the logger.
            results = mtpApp && !Has(packages, "Microsoft.NET.Test.Sdk") ? TestResults.ExitCode : TestResults.TrxLogger;
        }

        var coverage = Has(packages, "coverlet.collector") ? "coverlet.collector"
            : Has(packages, "coverlet.msbuild") ? "coverlet.msbuild"
            : Has(packages, "coverlet.MTP") ? "coverlet.MTP"
            : Has(packages, "Microsoft.Testing.Extensions.CodeCoverage") || mstestSdk || Has(packages, "MSTest") ? "Microsoft.Testing.Extensions.CodeCoverage"
            : null;

        return new TestProjectSurvey
        {
            Path = project,
            Framework = framework ?? "unknown",
            Platform = runner == TestRunners.Mtp || mtpApp ? TestRunners.Mtp : TestRunners.VSTest,
            Results = results,
            Coverage = coverage,
            Packages = [.. packages.Where(p => TestPackages.Contains(p, StringComparer.OrdinalIgnoreCase)).Order(StringComparer.OrdinalIgnoreCase)],
            TargetFrameworks = props.GetValueOrDefault("TargetFrameworks") ?? props.GetValueOrDefault("TargetFramework"),
        };
    }

    /// <summary>The packages that decide how a project's tests run and are measured. The survey keeps these.</summary>
    private static readonly string[] TestPackages =
    [
        "Microsoft.NET.Test.Sdk", "xunit", "xunit.core", "xunit.v3", "xunit.v3.core", "xunit.v3.mtp-v1", "xunit.v3.mtp-v2", "xunit.v3.mtp-off",
        "xunit.runner.visualstudio", "MSTest", "MSTest.TestFramework", "MSTest.TestAdapter", "NUnit", "NUnit3TestAdapter",
        "TUnit", "TUnit.Core", "TUnit.Engine", "coverlet.collector", "coverlet.msbuild", "coverlet.MTP",
        "Microsoft.Testing.Extensions.CodeCoverage", "Microsoft.Testing.Extensions.TrxReport",
    ];

    private static List<Suggestion> Suggest(StackSurvey s)
    {
        var list = new List<Suggestion>();
        if (!s.Sdk.Compatible)
        {
            list.Add(new Suggestion("sdk",
                $"global.json asks for SDK {s.Sdk.Requested} (rollForward {s.Sdk.RollForward ?? "latestPatch"}), and the sandbox has SDK {s.Sdk.Sandbox}. " +
                "dotnet commands fail in the sandbox, so the checks prove nothing for this repository. Allow a newer SDK in global.json " +
                "(\"rollForward\": \"latestMajor\"), or add that SDK to the sandbox image."));
        }
        // Under the test policy, the violations say what a test project lacks, and a project that follows it has
        // coverage and per-test results.
        var policyOn = s.Policy != TestPolicy.Off;
        var noCoverage = s.TestProjects.Where(p => p.Coverage is null).ToList();
        if (noCoverage.Count > 0 && !policyOn)
        {
            var tool = noCoverage.All(p => p.Platform == TestRunners.Mtp)
                ? "Microsoft.Testing.Extensions.CodeCoverage"
                : noCoverage.All(p => p.Platform == TestRunners.VSTest) ? "coverlet.collector" : "coverlet.collector (VSTest) or Microsoft.Testing.Extensions.CodeCoverage (Microsoft.Testing.Platform)";
            list.Add(new Suggestion("coverage",
                $"{noCoverage.Count} of {Count(s.TestProjects.Count, "test project has", "test projects have")} no coverage tool ({Names(noCoverage)}). Add {tool}, so that coverage can be measured."));
        }
        var exitCodeOnly = s.TestProjects.Where(p => p.Results == TestResults.ExitCode).ToList();
        if (exitCodeOnly.Count > 0 && !policyOn)
        {
            var fix = s.TestRunner == TestRunners.Mtp
                ? "Add the package Microsoft.Testing.Extensions.TrxReport to them"
                : "Select Microsoft.Testing.Platform for dotnet test in global.json (\"test\": { \"runner\": \"Microsoft.Testing.Platform\" })";
            list.Add(new Suggestion("test-results",
                $"{Count(exitCodeOnly.Count, "test project gives", "test projects give")} no per-test results ({Names(exitCodeOnly)}). The checks judge {(exitCodeOnly.Count == 1 ? "it" : "them")} by exit code only, so a test that failed before the change cannot be told from a new failure. {fix}."));
        }
        if (!s.EditorConfig)
        {
            list.Add(new Suggestion("editorconfig", "The repository has no .editorconfig, so the format check enforces only the .NET defaults. Add one with the code style of the repository."));
        }
        if (s.TestProjects.Count == 0 && s.ProjectCount > 0)
        {
            list.Add(new Suggestion("tests", "No test project was found. The test check has nothing to run, so a change is not tested."));
        }
        return list;
    }

    private static string Count(int n, string one, string many) => $"{n} {(n == 1 ? one : many)}";

    private static string Names(List<TestProjectSurvey> projects) =>
        string.Join(", ", projects.Take(3).Select(p => Path.GetFileNameWithoutExtension(p.Path))) + (projects.Count > 3 ? $", and {projects.Count - 3} more" : "");
}

public sealed class SdkSurvey
{
    public string? Requested { get; set; }
    public string? RollForward { get; set; }
    public string Sandbox { get; set; } = "";

    /// <summary>Whether the sandbox SDK satisfies global.json, by the SDK's roll-forward rules.</summary>
    public bool Compatible { get; set; } = true;

    public static bool Allows(string? requested, string? rollForward, string sandbox)
    {
        if (requested is null || !TryParse(requested, out var want) || !TryParse(sandbox, out var have))
        {
            return true;
        }
        var policy = (rollForward ?? "latestPatch").ToLowerInvariant();
        var sameBand = have.Major == want.Major && have.Minor == want.Minor && have.Band == want.Band;
        return policy switch
        {
            "disable" => have == want,
            "patch" or "latestpatch" => sameBand && have.Patch >= want.Patch,
            "feature" or "latestfeature" => have.Major == want.Major && have.Minor == want.Minor && (have.Band, have.Patch).CompareTo((want.Band, want.Patch)) >= 0,
            "minor" or "latestminor" => have.Major == want.Major && (have.Minor, have.Band, have.Patch).CompareTo((want.Minor, want.Band, want.Patch)) >= 0,
            "major" or "latestmajor" => (have.Major, have.Minor, have.Band, have.Patch).CompareTo((want.Major, want.Minor, want.Band, want.Patch)) >= 0,
            _ => true,
        };
    }

    private static bool TryParse(string text, out (int Major, int Minor, int Band, int Patch) version)
    {
        version = default;
        var core = text.Split('-', 2)[0].Split('.');
        if (core.Length != 3
            || !int.TryParse(core[0], CultureInfo.InvariantCulture, out var major)
            || !int.TryParse(core[1], CultureInfo.InvariantCulture, out var minor)
            || !int.TryParse(core[2], CultureInfo.InvariantCulture, out var feature))
        {
            return false;
        }
        version = (major, minor, feature / 100, feature % 100);
        return true;
    }
}

public sealed class TestProjectSurvey
{
    public required string Path { get; set; }
    public required string Framework { get; set; }

    /// <summary>"vstest" or "mtp": how this project's tests run.</summary>
    public required string Platform { get; set; }

    /// <summary>How the checks get per-test results: see <see cref="TestResults"/>.</summary>
    public required string Results { get; set; }

    public string? Coverage { get; set; }

    /// <summary>The test packages the project references, its own and inherited ones.</summary>
    public List<string> Packages { get; set; } = [];

    public string? TargetFrameworks { get; set; }
}

public sealed record Suggestion(string Id, string Text);

public static class TestRunners
{
    public const string VSTest = "vstest";
    public const string Mtp = "mtp";
}

public static class TestFrameworks
{
    public const string Xunit = "xunit";
    public const string XunitV3 = "xunit.v3";
    public const string MSTest = "mstest";
    public const string NUnit = "nunit";
    public const string TUnit = "tunit";
}

/// <summary>How the test check gets per-test results for a project.</summary>
public static class TestResults
{
    /// <summary>VSTest: <c>--logger trx</c>.</summary>
    public const string TrxLogger = "trx-logger";

    /// <summary>Microsoft.Testing.Platform with the TRX extension: <c>--report-trx</c>.</summary>
    public const string Trx = "report-trx";

    /// <summary>xUnit v3 on Microsoft.Testing.Platform: its own reporter, <c>--report-xunit-trx</c>.</summary>
    public const string XunitTrx = "report-xunit-trx";

    /// <summary>No per-test results: the exit code is the only evidence.</summary>
    public const string ExitCode = "exit-code";
}
