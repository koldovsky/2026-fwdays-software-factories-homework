using System.Globalization;
using System.Text.Json;

namespace Factory.Checks;

/// <summary>The analyzers settings of a stack pack (stack.json, "analyzers").</summary>
public sealed class AnalyzersConfig
{
    /// <summary>Run the analyzers check at all.</summary>
    public bool On { get; set; } = true;

    /// <summary>The SDK's analyzers (NetAnalyzers): the AnalysisLevel and AnalysisMode of the extra build.</summary>
    public string AnalysisLevel { get; set; } = "latest";

    public string AnalysisMode { get; set; } = "Recommended";

    /// <summary>Add SonarAnalyzer.CSharp from the sandbox image, unless the project references it already.</summary>
    public bool Sonar { get; set; } = true;

    /// <summary>
    /// A finding fails the check when its rule's category is one of these, or ends with one of them: NetAnalyzers
    /// categories are one word ("Security"), Sonar's are a severity and a type ("Major Bug", "Critical Vulnerability").
    /// </summary>
    public List<string> FailCategories { get; set; } = ["Security", "Bug", "Vulnerability"];

    /// <summary>Rules that fail the check whatever their category.</summary>
    public List<string> FailRules { get; set; } = [];

    /// <summary>Rules that the check never reports.</summary>
    public List<string> IgnoreRules { get; set; } = [];

    /// <summary>
    /// Categories that the check never reports. Naming is the repository's choice: its .editorconfig sets it, and the
    /// format check holds the change to it.
    /// </summary>
    public List<string> IgnoreCategories { get; set; } = [];
}

/// <summary>One analyzer result from a SARIF log.</summary>
public sealed record AnalyzerDiagnostic(string RuleId, string Level, string Category, string Message, string? File, int? Line, string? HelpUri);

/// <summary>
/// The analyzers check: the projects that own a changed C# or VB file build once more, with the SDK's analyzers at the
/// stack pack's level and SonarAnalyzer.CSharp from the sandbox image, through an import that exists only in the
/// sandbox. Warnings stay warnings in that build, and each project writes a SARIF log. Only results on the lines the
/// change added count. A result in a failing category fails the check; the others are reported.
/// </summary>
public static class Analyzers
{
    /// <summary>Where the sandbox image keeps SonarAnalyzer.CSharp (sandbox/Dockerfile).</summary>
    public const string SonarPath = "/opt/factory/analyzers/sonar/SonarAnalyzer.CSharp.dll";

    public const string TargetsFile = "factory-analyzers.targets";

    /// <summary>The import: per-project SARIF logs in <paramref name="sarifDir"/>, and Sonar when the image has it.</summary>
    public static string Targets(AnalyzersConfig config, string sarifDir) => $"""
        <Project>
          <!-- Written by the factory for its analyzers check. It exists only in the check's sandbox, never in the repository. -->
          <Target Name="FactoryAnalyzers" BeforeTargets="CoreCompile">
            <PropertyGroup>
              <ErrorLog>{sarifDir}/$(MSBuildProjectName)-$([MSBuild]::StableStringHash($(MSBuildProjectFullPath)))-$(TargetFramework).sarif,version=2.1</ErrorLog>
            </PropertyGroup>
            <ItemGroup Condition="{(config.Sonar ? "'true' == 'true'" : "'true' == 'false'")} and Exists('{SonarPath}') and '@(Analyzer->AnyHaveMetadataValue('Filename', 'SonarAnalyzer.CSharp'))' != 'true' and '$(Language)' == 'C#'">
              <Analyzer Include="{SonarPath}" />
            </ItemGroup>
          </Target>
        </Project>

        """;

    /// <summary>
    /// The arguments of the extra build of one project. Global properties win over the repository's own: warnings stay
    /// warnings, and the SDK's analyzers run at the stack pack's level.
    /// </summary>
    public static IReadOnlyList<string> BuildArgs(string project, AnalyzersConfig config, string targetsPath) =>
    [
        "dotnet", "build", project, "--no-restore", "-nologo", "-v", "q", "-clp:NoSummary",
        "-p:TreatWarningsAsErrors=false",
        "-p:CodeAnalysisTreatWarningsAsErrors=false",
        "-p:MSBuildTreatWarningsAsErrors=false",
        "-p:WarningsAsErrors=",
        "-p:EnableNETAnalyzers=true",
        "-p:RunAnalyzers=true",
        "-p:RunAnalyzersDuringBuild=true",
        $"-p:AnalysisLevel={config.AnalysisLevel}",
        $"-p:AnalysisMode={config.AnalysisMode}",
        $"-p:CustomAfterMicrosoftCommonTargets={targetsPath}",
    ];

    /// <summary>Reads a SARIF 2.1 log of the C# or VB compiler. Paths become relative to <paramref name="workspaceRoot"/>.</summary>
    public static List<AnalyzerDiagnostic> ReadSarif(string json, string workspaceRoot)
    {
        var result = new List<AnalyzerDiagnostic>();
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(json.TrimStart('\uFEFF'));
        }
        catch (JsonException)
        {
            return result;
        }
        using (doc)
        {
            if (!doc.RootElement.TryGetProperty("runs", out var runs) || runs.ValueKind != JsonValueKind.Array)
            {
                return result;
            }
            foreach (var run in runs.EnumerateArray())
            {
                var rules = new Dictionary<string, (string Category, string? Help)>(StringComparer.Ordinal);
                if (run.TryGetProperty("tool", out var tool) && tool.TryGetProperty("driver", out var driver)
                    && driver.TryGetProperty("rules", out var ruleList) && ruleList.ValueKind == JsonValueKind.Array)
                {
                    foreach (var rule in ruleList.EnumerateArray())
                    {
                        var id = Str(rule, "id");
                        if (id is null)
                        {
                            continue;
                        }
                        var category = rule.TryGetProperty("properties", out var p) ? Str(p, "category") : null;
                        rules[id] = (category ?? "", Str(rule, "helpUri"));
                    }
                }
                if (!run.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }
                foreach (var r in results.EnumerateArray())
                {
                    var id = Str(r, "ruleId") ?? "?";
                    var message = r.TryGetProperty("message", out var m) ? Str(m, "text") ?? "" : "";
                    string? file = null;
                    int? line = null;
                    if (r.TryGetProperty("locations", out var locations) && locations.ValueKind == JsonValueKind.Array
                        && locations.EnumerateArray().FirstOrDefault() is { ValueKind: JsonValueKind.Object } location
                        && location.TryGetProperty("physicalLocation", out var physical))
                    {
                        if (physical.TryGetProperty("artifactLocation", out var artifact) && Str(artifact, "uri") is { } uri)
                        {
                            file = Relative(uri, workspaceRoot);
                        }
                        if (physical.TryGetProperty("region", out var region) && region.TryGetProperty("startLine", out var start) && start.TryGetInt32(out var n))
                        {
                            line = n;
                        }
                    }
                    var (category, help) = rules.GetValueOrDefault(id);
                    result.Add(new AnalyzerDiagnostic(id, Str(r, "level") ?? "warning", category ?? "", message, file, line, help));
                }
            }
        }
        return result;
    }

    /// <summary>
    /// Judges the results of the extra build. Compiler results and IDE style rules are left out: the build and format
    /// checks judge them at the repository's own severities. Of the rest, only results on lines the change added count.
    /// </summary>
    public static (List<Finding> Blocking, List<Finding> Reported, int Elsewhere) Judge(
        IEnumerable<AnalyzerDiagnostic> diagnostics, ChangeSet changes, AnalyzersConfig config)
    {
        var blocking = new List<Finding>();
        var reported = new List<Finding>();
        var elsewhere = 0;
        var seen = new HashSet<(string, string?, int?)>();
        foreach (var d in diagnostics)
        {
            if (d.Category == "Compiler" || d.RuleId.StartsWith("CS", StringComparison.Ordinal) || d.RuleId.StartsWith("BC", StringComparison.Ordinal)
                || d.RuleId.StartsWith("IDE", StringComparison.Ordinal) || config.IgnoreRules.Contains(d.RuleId, StringComparer.OrdinalIgnoreCase)
                || config.IgnoreCategories.Contains(d.Category, StringComparer.OrdinalIgnoreCase)
                || d.Level is "none" or "note")
            {
                continue;
            }
            // A multi-target project reports the same result once for each target framework.
            if (!seen.Add((d.RuleId, d.File, d.Line)))
            {
                continue;
            }
            if (d.File is null || d.Line is not { } line || changes.Find(d.File)?.HasChangedLine(line) != true)
            {
                elsewhere++;
                continue;
            }
            var fails = config.FailRules.Contains(d.RuleId, StringComparer.OrdinalIgnoreCase) || Fails(d.Category, config.FailCategories);
            var help = d.HelpUri is null ? "" : $" ({d.HelpUri})";
            var category = d.Category.Length == 0 ? "" : $" [{d.Category}]";
            if (fails)
            {
                blocking.Add(new Finding(d.RuleId, $"{d.Message}{category}{help}. Fix the cause; do not suppress it.", d.File, line));
            }
            else
            {
                reported.Add(new Finding(d.RuleId, $"{d.Message}{category}{help} (reported; it does not fail the checks)", d.File, line, IsNew: false));
            }
        }
        return (blocking, reported, elsewhere);
    }

    /// <summary>Whether a rule's category is one of the failing ones: equal to one, or ending with one after a space.</summary>
    internal static bool Fails(string category, IEnumerable<string> failCategories) =>
        failCategories.Any(c => category.Equals(c, StringComparison.OrdinalIgnoreCase)
            || category.EndsWith(" " + c, StringComparison.OrdinalIgnoreCase));

    private static string Relative(string uri, string workspaceRoot)
    {
        var path = uri.StartsWith("file://", StringComparison.OrdinalIgnoreCase) ? Uri.UnescapeDataString(new Uri(uri).AbsolutePath) : uri;
        var root = workspaceRoot.TrimEnd('/') + "/";
        return path.StartsWith(root, StringComparison.Ordinal) ? path[root.Length..] : path;
    }

    private static string? Str(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    internal static string Count(int n, string one, string many) => $"{n.ToString(CultureInfo.InvariantCulture)} {(n == 1 ? one : many)}";
}
