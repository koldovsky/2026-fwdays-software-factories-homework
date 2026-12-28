using System.Globalization;
using System.Text.Json;

namespace Factory.Checks;

/// <summary>
/// The known vulnerabilities of the NuGet packages that the changed projects use, from NuGet's audit
/// (<c>dotnet list package --vulnerable --include-transitive</c>, which reads the GitHub advisory database), at the
/// head commit and at the base commit. A vulnerability that the change adds fails the checks; one that it removes
/// is reported as fixed.
/// </summary>
public sealed class AuditReport
{
    /// <summary>"measured", or "not_measured" with <see cref="Reason"/>.</summary>
    public string State { get; set; } = AuditStates.NotMeasured;

    public string? Reason { get; set; }

    /// <summary>Every vulnerable package at the head commit.</summary>
    public List<Vulnerability> Found { get; set; } = [];

    /// <summary>Vulnerabilities at the head commit that the base commit did not have.</summary>
    public List<Vulnerability> New { get; set; } = [];

    /// <summary>Vulnerabilities of the base commit that the head commit does not have.</summary>
    public List<Vulnerability> Fixed { get; set; } = [];

    public string Summary => State != AuditStates.Measured
        ? $"vulnerabilities not measured: {Reason}"
        : $"{Count(Distinct(Found), "known vulnerability", "known vulnerabilities")} in the packages of the checked projects, {Distinct(New)} new" +
          (Fixed.Count > 0 ? $"; fixed: {string.Join(", ", Fixed.Select(v => $"{v.Package} {v.Id}").Distinct(StringComparer.Ordinal))}" : "");

    private static int Distinct(List<Vulnerability> list) => list.Select(v => (v.Package, v.Id)).Distinct().Count();

    private static string Count(int n, string one, string many) => $"{n.ToString(CultureInfo.InvariantCulture)} {(n == 1 ? one : many)}";
}

public sealed record Vulnerability(string Project, string Package, string Version, string Advisory, string Severity, bool Transitive)
{
    /// <summary>The advisory ID, for example GHSA-q939-rpr3-3284.</summary>
    public string Id => Advisory.TrimEnd('/').Split('/')[^1];
}

public static class AuditStates
{
    public const string Measured = "measured";
    public const string NotMeasured = "not_measured";
}

public static class Audit
{
    /// <summary>
    /// Reads the JSON of <c>dotnet list package --vulnerable --format json</c>. Returns the problem that the tool
    /// reports instead, for example a restore that did not run or a feed that could not be read.
    /// </summary>
    public static (List<Vulnerability> Found, string? Problem) Read(string output, string workspaceRoot)
    {
        var start = output.IndexOf('{', StringComparison.Ordinal);
        if (start < 0)
        {
            return ([], "the audit gave no JSON output");
        }
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(output[start..]);
        }
        catch (JsonException e)
        {
            return ([], $"the audit output is not JSON: {e.Message}");
        }
        using (doc)
        {
            var root = doc.RootElement;
            if (root.TryGetProperty("problems", out var problems) && problems.ValueKind == JsonValueKind.Array && problems.GetArrayLength() > 0
                && !root.TryGetProperty("projects", out _))
            {
                return ([], string.Join("; ", problems.EnumerateArray().Select(p => Str(p, "text") ?? "unknown problem")));
            }
            var found = new List<Vulnerability>();
            foreach (var project in Array(root, "projects"))
            {
                var path = ToolOutput.RelativePath(Str(project, "path") ?? "", workspaceRoot);
                foreach (var framework in Array(project, "frameworks"))
                {
                    foreach (var (kind, transitive) in new[] { ("topLevelPackages", false), ("transitivePackages", true) })
                    {
                        foreach (var package in Array(framework, kind))
                        {
                            foreach (var v in Array(package, "vulnerabilities"))
                            {
                                found.Add(new Vulnerability(path, Str(package, "id") ?? "?", Str(package, "resolvedVersion") ?? "?",
                                    Str(v, "advisoryurl") ?? "?", Str(v, "severity") ?? "?", transitive));
                            }
                        }
                    }
                }
            }
            return ([.. found.Distinct()], null);
        }
    }

    /// <summary>
    /// Compares the head with the base. A vulnerability is the package and the advisory: a new version of the
    /// package that keeps the advisory is not a new vulnerability.
    /// </summary>
    public static AuditReport Compare(List<Vulnerability> head, List<Vulnerability> baseline)
    {
        var atBase = baseline.Select(v => (v.Package, v.Id)).ToHashSet();
        var atHead = head.Select(v => (v.Package, v.Id)).ToHashSet();
        return new AuditReport
        {
            State = AuditStates.Measured,
            Found = head,
            New = [.. head.Where(v => !atBase.Contains((v.Package, v.Id)))],
            Fixed = [.. baseline.Where(v => !atHead.Contains((v.Package, v.Id))).DistinctBy(v => (v.Package, v.Id))],
        };
    }

    private static IEnumerable<JsonElement> Array(JsonElement e, string name) =>
        e.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array ? a.EnumerateArray() : [];

    private static string? Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
