using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Factory.Checks;

/// <summary>One test result. The key is the test name and the target framework, because a test can fail on one framework only.</summary>
/// <param name="Message">The first line of the failure message.</param>
/// <param name="Detail">The whole failure message, at most 2,000 characters: an assertion's expected and actual values come after its first line.</param>
public sealed record TestOutcome(string Key, string Outcome, string? Message, string? Detail = null)
{
    public bool IsFailure => Outcome is "Failed" or "Error" or "Timeout" or "Aborted";
}

/// <summary>Reads the parts of tool output that the checks judge on.</summary>
public static partial class ToolOutput
{
    private static readonly XNamespace Trx = "http://microsoft.com/schemas/VisualStudio/TeamTest/2010";

    /// <summary>Reads a VSTest TRX file. The framework comes from the test assembly's folder, for example bin/Debug/net8.0.</summary>
    public static IReadOnlyList<TestOutcome> ReadTrx(string trxXml)
    {
        XDocument doc;
        try
        {
            doc = XDocument.Parse(trxXml);
        }
        catch (XmlException)
        {
            return [];
        }
        var storage = doc.Descendants(Trx + "UnitTest").ToDictionary(
            e => (string?)e.Attribute("id") ?? "",
            e => (string?)e.Attribute("storage") ?? "",
            StringComparer.Ordinal);
        return doc.Descendants(Trx + "UnitTestResult")
            .Select(r =>
            {
                var name = (string?)r.Attribute("testName") ?? "?";
                var framework = FrameworkOf(storage.GetValueOrDefault((string?)r.Attribute("testId") ?? ""));
                var message = r.Element(Trx + "Output")?.Element(Trx + "ErrorInfo")?.Element(Trx + "Message")?.Value;
                return new TestOutcome(framework is null ? name : $"{name} [{framework}]", (string?)r.Attribute("outcome") ?? "Unknown", FirstLine(message),
                    message is { Length: > 2000 } ? message[..2000] : message);
            })
            .ToList();
    }

    /// <summary>Whether a Microsoft.Testing.Platform test app refused a report option, because the extension that gives it is missing.</summary>
    public static bool RefusesReportOption(string output) =>
        output.Contains("Option '--report-", StringComparison.Ordinal)
        && (output.Contains("is provided by the", StringComparison.Ordinal) || output.Contains("Unknown option", StringComparison.OrdinalIgnoreCase));

    private static string? FrameworkOf(string? storagePath)
    {
        if (string.IsNullOrEmpty(storagePath))
        {
            return null;
        }
        var parts = storagePath.Replace('\\', '/').Split('/');
        return parts.Length >= 2 && TargetFramework().IsMatch(parts[^2]) ? parts[^2] : null;
    }

    /// <summary>Reads the JSON report of <c>dotnet format --report</c>: one finding for each change the formatter or an analyzer wants.</summary>
    public static IReadOnlyList<Finding> ReadFormatReport(string json, string workspaceRoot)
    {
        var findings = new List<Finding>();
        using var doc = Parse(json);
        if (doc?.RootElement.ValueKind != JsonValueKind.Array)
        {
            return findings;
        }
        foreach (var document in doc.RootElement.EnumerateArray())
        {
            var file = RelativePath(Str(document, "FilePath") ?? Str(document, "FileName") ?? "?", workspaceRoot);
            if (!document.TryGetProperty("FileChanges", out var changes) || changes.ValueKind != JsonValueKind.Array)
            {
                continue;
            }
            foreach (var change in changes.EnumerateArray())
            {
                findings.Add(new Finding(
                    Str(change, "DiagnosticId") ?? "FORMAT",
                    Str(change, "FormatDescription") ?? "",
                    file,
                    change.TryGetProperty("LineNumber", out var line) && line.TryGetInt32(out var n) ? n : null));
            }
        }
        return findings;
    }

    /// <summary>Reads the JSON report of <c>gitleaks --redact</c>. The secret itself is never in it.</summary>
    public static IReadOnlyList<Finding> ReadGitleaksReport(string json)
    {
        using var doc = Parse(json);
        if (doc?.RootElement.ValueKind != JsonValueKind.Array)
        {
            return [];
        }
        return doc.RootElement.EnumerateArray()
            .Select(leak => new Finding(
                "secret:" + (Str(leak, "RuleID") ?? "unknown"),
                $"{Str(leak, "Description") ?? "possible secret"} in commit {Short(Str(leak, "Commit"))}",
                Str(leak, "File"),
                leak.TryGetProperty("StartLine", out var line) && line.TryGetInt32(out var n) ? n : null))
            .ToList();
    }

    /// <summary>The distinct MSBuild errors in build output: <c>path(line,col): error CODE: message [project]</c>, or with no location.</summary>
    public static IReadOnlyList<Finding> ReadBuildErrors(string output, string workspaceRoot)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var findings = new List<Finding>();
        foreach (var raw in output.Split('\n'))
        {
            var m = MsBuildError().Match(raw.Trim());
            if (!m.Success)
            {
                continue;
            }
            var file = m.Groups["file"].Value.Trim();
            var line = m.Groups["line"].Success ? int.Parse(m.Groups["line"].Value, System.Globalization.CultureInfo.InvariantCulture) : (int?)null;
            var finding = new Finding(m.Groups["code"].Value, m.Groups["message"].Value.Trim(), file.Length == 0 ? null : RelativePath(file, workspaceRoot), line);
            // MSBuild repeats an error once per target framework; keep one.
            if (seen.Add($"{finding.Rule}|{finding.File}|{finding.Line}|{finding.Message}"))
            {
                findings.Add(finding);
            }
        }
        return findings;
    }

    public static string RelativePath(string path, string workspaceRoot)
    {
        var p = path.Replace('\\', '/');
        var root = workspaceRoot.TrimEnd('/') + "/";
        return p.StartsWith(root, StringComparison.Ordinal) ? p[root.Length..] : p;
    }

    private static JsonDocument? Parse(string json)
    {
        try
        {
            return JsonDocument.Parse(json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static string Short(string? commit) => commit is { Length: > 12 } ? commit[..12] : commit ?? "?";

    private static string? FirstLine(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }
        var line = text.Trim().Split('\n', 2)[0].Trim();
        return line.Length > 300 ? line[..300] + "…" : line;
    }

    [GeneratedRegex(@"^(net\d+(\.\d+)?(-[a-z]+[\d.]*)?|netcoreapp\d+\.\d+|netstandard\d+\.\d+|net4\d+)$", RegexOptions.IgnoreCase)]
    private static partial Regex TargetFramework();

    // "file(12,5): error CS1002: ; expected [proj]" or "proj : error NU1504: text [proj]" or "error MSB1009: text".
    [GeneratedRegex(@"^(?<file>[^:]*?)(\((?<line>\d+)(,\d+)?\))?\s*:\s*error\s+(?<code>[A-Za-z]+\d+)\s*:\s*(?<message>.*?)(\s+\[[^\]]+\])?$")]
    private static partial Regex MsBuildError();
}
