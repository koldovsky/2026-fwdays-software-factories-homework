using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Factory.Specs;

/// <summary>One ADR file in the repository.</summary>
public sealed record AdrEntry(int Number, string Path, string Title, string? Status);

/// <summary>
/// The ADRs of a repository at one commit: where they live, what they are, and the number of the next one. Read from
/// file paths and contents only, so the same code serves a commit (git) and a folder (tests).
/// </summary>
public sealed partial class AdrIndex
{
    private AdrIndex(string folder, IReadOnlyList<AdrEntry> entries, bool folderExists)
    {
        Folder = folder;
        Entries = entries;
        FolderExists = folderExists;
    }

    /// <summary>The folder of the ADRs, relative to the repository root, with '/'.</summary>
    public string Folder { get; }

    /// <summary>The ADRs in <see cref="Folder"/>, by number.</summary>
    public IReadOnlyList<AdrEntry> Entries { get; }

    /// <summary>False when the repository has no ADRs yet and <see cref="Folder"/> is where the first one goes.</summary>
    public bool FolderExists { get; }

    public int Next => Entries.Count == 0 ? 1 : Entries.Max(e => e.Number) + 1;

    /// <param name="paths">Every file of the repository, relative, with '/'.</param>
    /// <param name="read">Reads one of those files.</param>
    public static AdrIndex Read(IEnumerable<string> paths, Func<string, string> read)
    {
        var all = paths.ToList();
        var matches = all.Select(p => (Path: p, Match: AdrFile().Match(p))).Where(x => x.Match.Success).ToList();
        if (matches.Count == 0)
        {
            // No ADRs yet: next to the repository's other docs.
            var folder = all.Any(p => p.StartsWith("doc/", StringComparison.Ordinal)) && !all.Any(p => p.StartsWith("docs/", StringComparison.Ordinal))
                ? "doc/adr" : "docs/adr";
            return new AdrIndex(folder, [], folderExists: false);
        }
        var dir = matches.GroupBy(x => x.Match.Groups["dir"].Value, StringComparer.Ordinal)
            .OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal).First().Key;
        var entries = matches.Where(x => x.Match.Groups["dir"].Value == dir)
            .Select(x =>
            {
                var text = read(x.Path);
                return new AdrEntry(int.Parse(x.Match.Groups["n"].Value, CultureInfo.InvariantCulture), x.Path, TitleOf(text) ?? x.Path, StatusOf(text));
            })
            .OrderBy(e => e.Number).ThenBy(e => e.Path, StringComparer.Ordinal).ToList();
        return new AdrIndex(dir, entries, folderExists: true);
    }

    /// <summary>True for a file that looks like an ADR: NNNN-title.md in a folder named adr, adrs, decisions or the like.</summary>
    public static bool IsAdrPath(string path) => AdrFile().IsMatch(path);

    public AdrEntry? Find(int number) => Entries.FirstOrDefault(e => e.Number == number);

    public string PathFor(int number, string title) =>
        string.Create(CultureInfo.InvariantCulture, $"{Folder}/{number:D4}-{Slug(title)}.md");

    /// <summary>Lower case, letters and digits, words joined by '-', at most 60 characters.</summary>
    public static string Slug(string title)
    {
        var sb = new StringBuilder();
        foreach (var c in title.ToLowerInvariant())
        {
            if (c is >= 'a' and <= 'z' or >= '0' and <= '9')
            {
                sb.Append(c);
            }
            else if (sb.Length > 0 && sb[^1] != '-')
            {
                sb.Append('-');
            }
        }
        var slug = sb.ToString().Trim('-');
        if (slug.Length > 60)
        {
            slug = slug[..60];
            var cut = slug.LastIndexOf('-');
            slug = (cut > 20 ? slug[..cut] : slug).Trim('-');
        }
        return slug.Length == 0 ? "decision" : slug;
    }

    /// <summary>The file that the repository gets for an accepted draft: its number, status, date and run, then the draft's sections.</summary>
    public static string Render(AdrDocument doc, int number, DateTimeOffset date, string runId, IReadOnlyList<AdrEntry> superseded)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# {number:D4}. {doc.Title}\n\n");
        sb.Append("- Status: Accepted\n");
        sb.Append(CultureInfo.InvariantCulture, $"- Date: {date:yyyy-MM-dd}\n");
        sb.Append(CultureInfo.InvariantCulture, $"- Decided in: factory run {runId}\n");
        foreach (var old in superseded)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- Supersedes: [{old.Number:D4}. {old.Title}]({FileName(old.Path)})\n");
        }
        var body = doc.Text.Split('\n').Skip(1).SkipWhile(string.IsNullOrWhiteSpace);
        sb.Append('\n').Append(string.Join('\n', body).TrimEnd()).Append('\n');
        return sb.ToString();
    }

    /// <summary>Sets the status of an earlier ADR to "Superseded by" the new one, keeping the rest of the file and its line endings.</summary>
    public static string MarkSuperseded(string text, int byNumber, string byPath)
    {
        var crlf = text.Contains("\r\n", StringComparison.Ordinal);
        var lines = text.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').ToList();
        var status = string.Create(CultureInfo.InvariantCulture, $"Superseded by [{byNumber:D4}]({FileName(byPath)})");
        var line = lines.FindIndex(l => StatusLine().IsMatch(l));
        if (line >= 0)
        {
            var m = StatusLine().Match(lines[line]);
            lines[line] = lines[line][..m.Groups["s"].Index] + status;
        }
        else if (lines.FindIndex(l => StatusHeading().IsMatch(l)) is var heading and >= 0
            && lines.FindIndex(heading + 1, l => !string.IsNullOrWhiteSpace(l)) is var first and >= 0
            && !lines[first].StartsWith('#'))
        {
            lines[first] = status;
        }
        else
        {
            var title = lines.FindIndex(l => l.StartsWith("# ", StringComparison.Ordinal));
            lines.InsertRange(title + 1, ["", $"- Status: {status}"]);
        }
        var result = string.Join('\n', lines);
        return crlf ? result.Replace("\n", "\r\n", StringComparison.Ordinal) : result;
    }

    private static string FileName(string path) => path[(path.LastIndexOf('/') + 1)..];

    private static string? TitleOf(string text)
    {
        var line = text.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').FirstOrDefault(l => l.StartsWith("# ", StringComparison.Ordinal));
        return line is null ? null : TitleNumber().Replace(line[2..].Trim(), "");
    }

    private static string? StatusOf(string text)
    {
        var lines = text.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        foreach (var l in lines)
        {
            var m = StatusLine().Match(l);
            if (m.Success)
            {
                return Clean(m.Groups["s"].Value);
            }
        }
        var heading = Array.FindIndex(lines, l => StatusHeading().IsMatch(l));
        if (heading >= 0)
        {
            var first = lines.Skip(heading + 1).FirstOrDefault(l => !string.IsNullOrWhiteSpace(l));
            if (first is not null && !first.StartsWith('#'))
            {
                return Clean(first);
            }
        }
        return null;
    }

    private static string Clean(string status) => status.Trim().Trim('*', '_', '`').Trim();

    [GeneratedRegex(@"^(?<dir>(?:[^/]+/)*(?:adr|adrs|decisions|decision-records|architecture-decisions))/(?:adr-)?(?<n>\d{3,4})-[^/]+\.md$", RegexOptions.IgnoreCase)]
    private static partial Regex AdrFile();

    [GeneratedRegex(@"^\s*(?:[-*]\s+)?(?:\*\*|__)?Status(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(?<s>\S.*)$", RegexOptions.IgnoreCase)]
    private static partial Regex StatusLine();

    [GeneratedRegex(@"^#{2,3}\s+Status\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex StatusHeading();

    [GeneratedRegex(@"^(?:ADR[- ]?)?\d{1,4}\s*[.:\-]\s*", RegexOptions.IgnoreCase)]
    private static partial Regex TitleNumber();
}
