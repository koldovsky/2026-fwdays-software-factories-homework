using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Factory.Specs;

/// <param name="Id">R-1, R-2 and so on.</param>
/// <param name="Severity">"blocking" or "minor".</param>
/// <param name="File">A path in the repository, relative to its root.</param>
/// <param name="Counterexample">An input or scenario where the code goes wrong. A blocking finding must have one.</param>
/// <param name="Criterion">The acceptance criterion the finding is about, when there is one.</param>
public sealed record ReviewFinding(string Id, string Severity, string File, int? Line, string Claim, string? Counterexample, string? Criterion)
{
    public bool IsBlocking => Severity == ReviewDocument.Blocking;

    public string Location => Line is { } n ? $"{File}:{n.ToString(CultureInfo.InvariantCulture)}" : File;
}

/// <summary>
/// The fixed validator of the reviewer's report. It checks structure only, with no model: the verdict, and findings
/// that each name a place in the repository, with a counterexample for every blocking one. Whether a finding is right
/// is for the fixer and the human.
/// </summary>
public sealed partial class ReviewDocument
{
    public const int MaxLength = 30_000;
    public const string Approve = "approve";
    public const string Changes = "changes";
    public const string Blocking = "blocking";
    public const string Minor = "minor";

    public static readonly IReadOnlyList<string> Sections = ["Findings", "Notes"];

    private ReviewDocument(string text) => Text = text;

    public string Text { get; }

    public string? Verdict { get; private set; }

    public List<ReviewFinding> Findings { get; } = [];

    public string Notes { get; private set; } = "";

    public List<string> Errors { get; } = [];

    public bool IsValid => Errors.Count == 0;

    public IEnumerable<ReviewFinding> BlockingFindings => Findings.Where(f => f.IsBlocking);

    public IEnumerable<ReviewFinding> MinorFindings => Findings.Where(f => !f.IsBlocking);

    /// <param name="exists">Whether a path is a file of the repository at the reviewed commit.</param>
    public static ReviewDocument Parse(string raw, Func<string, bool>? exists = null)
    {
        var text = (raw ?? "").Replace("\r\n", "\n", StringComparison.Ordinal).Trim();
        var doc = new ReviewDocument(text + "\n");
        doc.Read(text, exists);
        return doc;
    }

    private void Read(string text, Func<string, bool>? exists)
    {
        if (text.Length > MaxLength)
        {
            Errors.Add($"The review is {text.Length} characters long. The limit is {MaxLength}.");
            return;
        }
        var lines = text.Split('\n');
        if (lines.Length == 0 || !lines[0].Trim().Equals("# Review", StringComparison.Ordinal))
        {
            Errors.Add("The first line must be '# Review'.");
        }

        var found = new List<(string Name, List<string> Body)>();
        var head = new List<string>();
        foreach (var line in lines.Skip(1))
        {
            if (line.StartsWith("## ", StringComparison.Ordinal))
            {
                found.Add((line[3..].Trim(), []));
            }
            else if (found.Count > 0)
            {
                found[^1].Body.Add(line);
            }
            else
            {
                head.Add(line);
            }
        }

        var verdicts = head.Select(l => VerdictLine().Match(l.Trim())).Where(m => m.Success).ToList();
        if (verdicts.Count != 1)
        {
            Errors.Add("Give one line 'Verdict: approve' or 'Verdict: changes' after the title, before '## Findings'.");
        }
        else
        {
            Verdict = verdicts[0].Groups[1].Value.ToLowerInvariant();
        }

        foreach (var name in found.Select(f => f.Name).Where(n => !Sections.Contains(n, StringComparer.OrdinalIgnoreCase)))
        {
            Errors.Add($"Unknown section '## {name}'. The sections are: {string.Join(", ", Sections)}.");
        }
        var findings = found.FirstOrDefault(f => f.Name.Equals("Findings", StringComparison.OrdinalIgnoreCase)).Body;
        if (findings is null)
        {
            Errors.Add("The '## Findings' section is missing. Write '- None' in it when there are no findings.");
        }
        else
        {
            ReadFindings(findings, exists);
        }
        Notes = string.Join('\n', found.FirstOrDefault(f => f.Name.Equals("Notes", StringComparison.OrdinalIgnoreCase)).Body ?? []).Trim();

        if (Verdict == Changes && !Findings.Any(f => f.IsBlocking))
        {
            Errors.Add("The verdict is 'changes', but no finding is blocking. Approve, or mark the findings that must be fixed as blocking.");
        }
        if (Verdict == Approve && Findings.Any(f => f.IsBlocking))
        {
            Errors.Add("The verdict is 'approve', but a finding is blocking. A blocking finding needs the verdict 'changes'.");
        }
    }

    private void ReadFindings(List<string> body, Func<string, bool>? exists)
    {
        ReviewFinding? current = null;
        var claim = new StringBuilder();
        string? counter = null, criterion = null;
        var none = false;

        void Close()
        {
            if (current is null)
            {
                return;
            }
            var f = current with { Claim = claim.ToString().Trim(), Counterexample = counter?.Trim(), Criterion = criterion?.Trim() };
            if (f.IsBlocking && string.IsNullOrWhiteSpace(f.Counterexample))
            {
                Errors.Add($"{f.Id} is blocking but has no 'Counterexample:' line. Give an input or a scenario where the code goes wrong, or mark it minor.");
            }
            if (f.Claim.Length == 0)
            {
                Errors.Add($"{f.Id} says nothing after its location.");
            }
            Findings.Add(f);
            current = null;
            claim.Clear();
            counter = criterion = null;
        }

        foreach (var raw in body)
        {
            var line = raw.TrimEnd();
            if (line.Trim().Length == 0)
            {
                continue;
            }
            if (FindingStart().Match(line) is { Success: true } m)
            {
                Close();
                var id = m.Groups["id"].Value.ToUpperInvariant();
                var path = m.Groups["path"].Value.Trim();
                int? number = m.Groups["line"].Success ? int.Parse(m.Groups["line"].Value, CultureInfo.InvariantCulture) : null;
                if (Findings.Any(f => f.Id == id))
                {
                    Errors.Add($"{id} is used twice. Number the findings R-1, R-2 and so on.");
                }
                if (path.StartsWith('/') || path.Contains("..", StringComparison.Ordinal) || path.Contains('\\', StringComparison.Ordinal))
                {
                    Errors.Add($"{id}: '{path}' is not a path relative to the repository root.");
                }
                else if (exists is not null && !exists(path))
                {
                    Errors.Add($"{id}: '{path}' is not a file of the repository at the reviewed commit.");
                }
                current = new ReviewFinding(id, m.Groups["severity"].Value.ToLowerInvariant(), path, number, "", null, null);
                claim.Append(m.Groups["claim"].Value.Trim());
                continue;
            }
            var t = line.Trim();
            if (current is null)
            {
                if (ListItem().Replace(t, "").Trim().TrimEnd('.').Equals("None", StringComparison.OrdinalIgnoreCase))
                {
                    none = true;
                    continue;
                }
                Errors.Add($"Findings: this line is not part of a finding: '{Shorten(t)}'. Start each finding with '- **R-<n>** blocking|minor `path:line`: '.");
                continue;
            }
            if (!char.IsWhiteSpace(raw[0]))
            {
                Errors.Add($"{current.Id}: indent the lines that belong to a finding: '{Shorten(t)}'.");
            }
            if (Labeled().Match(t) is { Success: true } label)
            {
                var value = label.Groups["value"].Value;
                if (label.Groups["label"].Value.Equals("Counterexample", StringComparison.OrdinalIgnoreCase))
                {
                    counter = (counter is null ? "" : counter + " ") + value;
                }
                else
                {
                    criterion = value;
                }
            }
            else if (counter is not null)
            {
                counter += " " + t;
            }
            else
            {
                claim.Append(' ').Append(t);
            }
        }
        Close();
        if (none && Findings.Count > 0)
        {
            Errors.Add("Findings: write '- None' only when there are no findings.");
        }
    }

    /// <summary>The report as the orchestrator stores and shows it: the same format, rebuilt from what it parsed.</summary>
    public string Render()
    {
        var sb = new StringBuilder("# Review\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"Verdict: {Verdict}\n\n## Findings\n\n");
        if (Findings.Count == 0)
        {
            sb.Append("- None\n");
        }
        foreach (var f in Findings)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- **{f.Id}** {f.Severity} `{f.Location}`: {f.Claim}\n");
            if (f.Counterexample is { } c)
            {
                sb.Append(CultureInfo.InvariantCulture, $"  Counterexample: {c}\n");
            }
            if (f.Criterion is { } k)
            {
                sb.Append(CultureInfo.InvariantCulture, $"  Criterion: {k}\n");
            }
        }
        if (Notes.Length > 0)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n## Notes\n\n{Notes}\n");
        }
        return sb.ToString();
    }

    private static string Shorten(string line) => line.Length > 80 ? line[..80] + "…" : line;

    [GeneratedRegex(@"^Verdict:\s*(approve|changes)\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex VerdictLine();

    [GeneratedRegex(@"^[-*]\s+\*\*(?<id>R-\d+)\*\*\s+(?<severity>blocking|minor)\s+`(?<path>[^`:]+)(?::(?<line>\d+))?`\s*[:—–-]\s*(?<claim>.*)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex FindingStart();

    [GeneratedRegex(@"^(?<label>Counterexample|Criterion):\s*(?<value>.*)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Labeled();

    [GeneratedRegex(@"^[-*]\s+")]
    private static partial Regex ListItem();
}
