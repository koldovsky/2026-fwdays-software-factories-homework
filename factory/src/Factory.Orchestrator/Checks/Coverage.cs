using System.Globalization;
using System.Xml;
using System.Xml.Linq;

namespace Factory.Checks;

/// <summary>
/// How many of the lines that the change added or edited the tests ran. It is a report: it never fails the checks.
/// It comes from the coverlet Cobertura files of the head commit's test run, so it counts only the test projects
/// that the change affects, and only the lines that coverlet can instrument (code, not declarations or comments).
/// </summary>
public sealed class CoverageReport
{
    /// <summary>"measured", or "not_measured" with <see cref="Reason"/>.</summary>
    public string State { get; set; } = CoverageStates.NotMeasured;

    public string? Reason { get; set; }

    /// <summary>Changed lines that coverlet instruments.</summary>
    public int Lines { get; set; }

    /// <summary>Of those, the lines that a test ran.</summary>
    public int Covered { get; set; }

    public double? Percent => Lines == 0 ? null : Math.Round(100.0 * Covered / Lines, 1);

    public List<FileCoverage> Files { get; set; } = [];

    /// <summary>Changed source files with no coverage data: no affected test project loads them, or they hold no code.</summary>
    public List<string> NoData { get; set; } = [];

    /// <summary>The Cobertura files behind the numbers, in the evidence folder.</summary>
    public List<string> Evidence { get; set; } = [];

    /// <summary>Test projects that ran without a coverage tool, so their tests count for nothing here.</summary>
    public List<string> Unmeasured { get; set; } = [];

    public string Summary => State != CoverageStates.Measured
        ? $"changed-line coverage not measured: {Reason}"
        : Lines == 0
            ? "no instrumented changed lines"
            : $"changed-line coverage {Covered} of {Lines} ({Percent!.Value.ToString("0.#", CultureInfo.InvariantCulture)}%)";
}

public sealed class FileCoverage
{
    public required string Path { get; set; }
    public int Lines { get; set; }
    public int Covered { get; set; }

    /// <summary>Changed lines that no test ran, as ranges such as "12-15" or "20".</summary>
    public List<string> Uncovered { get; set; } = [];
}

public static class CoverageStates
{
    public const string Measured = "measured";
    public const string NotMeasured = "not_measured";
}

/// <summary>Line hits per repository file, merged over Cobertura files (several projects and target frameworks).</summary>
public sealed class LineHits
{
    private readonly Dictionary<string, Dictionary<int, int>> _files = new(StringComparer.Ordinal);

    public int FileCount => _files.Count;

    public IReadOnlyDictionary<int, int>? Of(string path) => _files.GetValueOrDefault(path);

    /// <summary>
    /// Adds a Cobertura file. Paths are made relative to <paramref name="workspace"/>, the repository's folder where
    /// the tests ran; a file outside it (a package's source) is left out. A line counts as run when any file has hits.
    /// </summary>
    public void AddCobertura(string xml, string workspace)
    {
        XDocument doc;
        try
        {
            doc = XDocument.Parse(xml);
        }
        catch (XmlException)
        {
            return;
        }
        var sources = doc.Root?.Element("sources")?.Elements("source").Select(s => s.Value.Trim()).ToList() ?? [];
        var root = workspace.TrimEnd('/') + "/";
        foreach (var cls in doc.Descendants("class"))
        {
            if (Relative((string?)cls.Attribute("filename"), sources, root) is not { } path)
            {
                continue;
            }
            if (!_files.TryGetValue(path, out var lines))
            {
                _files[path] = lines = [];
            }
            // The class's own <lines>, not the copies under <methods>.
            foreach (var line in cls.Element("lines")?.Elements("line") ?? [])
            {
                if (int.TryParse((string?)line.Attribute("number"), CultureInfo.InvariantCulture, out var number)
                    && long.TryParse((string?)line.Attribute("hits"), CultureInfo.InvariantCulture, out var hits))
                {
                    lines[number] = Math.Max(lines.GetValueOrDefault(number), hits > 0 ? 1 : 0);
                }
            }
        }
    }

    private static string? Relative(string? filename, List<string> sources, string root)
    {
        if (string.IsNullOrWhiteSpace(filename))
        {
            return null;
        }
        filename = filename.Replace('\\', '/');
        IEnumerable<string> candidates = filename.StartsWith('/') ? [filename] : sources.Select(s => s.Replace('\\', '/').TrimEnd('/') + "/" + filename);
        foreach (var full in candidates)
        {
            var path = full.StartsWith("//", StringComparison.Ordinal) ? full[1..] : full;
            if (path.StartsWith(root, StringComparison.Ordinal))
            {
                return path[root.Length..];
            }
            if (path.StartsWith("/_/", StringComparison.Ordinal))
            {
                // A deterministic build maps the repository root to /_/.
                return path[3..];
            }
        }
        return null;
    }

    /// <summary>
    /// The coverage of the changed lines of source files in projects that are not test projects. A changed line that
    /// coverlet does not list (a declaration, a brace, a comment) does not count.
    /// </summary>
    public CoverageReport ChangedLines(ChangeSet changes, Func<string, bool> isProductionSource)
    {
        var report = new CoverageReport { State = CoverageStates.Measured };
        foreach (var file in changes.Files.Where(f => !f.Deleted && f.AddedLines.Count > 0 && isProductionSource(f.Path)))
        {
            if (Of(file.Path) is not { } lines)
            {
                report.NoData.Add(file.Path);
                continue;
            }
            var changed = lines.Keys.Where(file.HasChangedLine).Order().ToList();
            if (changed.Count == 0)
            {
                continue;
            }
            var uncovered = changed.Where(l => lines[l] == 0).ToList();
            report.Files.Add(new FileCoverage
            {
                Path = file.Path,
                Lines = changed.Count,
                Covered = changed.Count - uncovered.Count,
                Uncovered = Ranges(uncovered),
            });
        }
        report.Lines = report.Files.Sum(f => f.Lines);
        report.Covered = report.Files.Sum(f => f.Covered);
        return report;
    }

    internal static List<string> Ranges(IReadOnlyList<int> sorted)
    {
        var ranges = new List<string>();
        for (var i = 0; i < sorted.Count;)
        {
            var j = i;
            while (j + 1 < sorted.Count && sorted[j + 1] <= sorted[j] + 1)
            {
                j++;
            }
            ranges.Add(i == j ? sorted[i].ToString(CultureInfo.InvariantCulture) : $"{sorted[i]}-{sorted[j]}");
            i = j + 1;
        }
        return ranges;
    }
}
