using System.Globalization;
using System.Text.RegularExpressions;
using Factory.Store;

namespace Factory.Checks;

/// <summary>A changed file, and the line ranges that are new or changed in its head version.</summary>
public sealed record ChangedFile(string Path, bool Deleted, IReadOnlyList<(int Start, int Count)> AddedLines)
{
    public bool HasChangedLine(int line) => AddedLines.Any(r => line >= r.Start && line < r.Start + r.Count);
}

/// <summary>What a change touches, from git: the files, and in each file the lines the change added or edited.</summary>
public sealed partial class ChangeSet
{
    private ChangeSet(IReadOnlyList<ChangedFile> files) => Files = files;

    public IReadOnlyList<ChangedFile> Files { get; }

    public ChangedFile? Find(string path) => Files.FirstOrDefault(f => f.Path == path);

    public static async Task<ChangeSet> ReadAsync(string repoDir, string baseCommit, string headCommit)
    {
        // -z keeps paths exact; renames count as a delete and an add, so both paths are seen.
        var names = await Git.RunAsync(repoDir, "-c", "core.quotepath=false", "diff", "--no-renames", "--name-status", "-z", baseCommit, headCommit).ConfigureAwait(false);
        var hunks = await Git.RunAsync(repoDir, "-c", "core.quotepath=false", "diff", "--no-renames", "--no-color", "--no-ext-diff", "-U0", baseCommit, headCommit).ConfigureAwait(false);
        return Parse(names, hunks);
    }

    /// <summary>Parses <c>git diff --name-status -z</c> and <c>git diff -U0</c> output of the same two commits.</summary>
    public static ChangeSet Parse(string nameStatusZ, string unifiedZeroContext)
    {
        var added = ParseHunks(unifiedZeroContext);
        var tokens = nameStatusZ.Split('\0', StringSplitOptions.RemoveEmptyEntries);
        var files = new List<ChangedFile>();
        for (var i = 0; i + 1 < tokens.Length; i += 2)
        {
            var status = tokens[i].Trim();
            var path = tokens[i + 1];
            files.Add(new ChangedFile(path, status.StartsWith('D'), added.GetValueOrDefault(path) ?? []));
        }
        return new ChangeSet(files);
    }

    private static Dictionary<string, List<(int, int)>> ParseHunks(string diff)
    {
        var result = new Dictionary<string, List<(int, int)>>(StringComparer.Ordinal);
        List<(int, int)>? current = null;
        foreach (var raw in diff.Split('\n'))
        {
            var line = raw.TrimEnd('\r');
            if (line.StartsWith("diff --git ", StringComparison.Ordinal))
            {
                current = null;
            }
            else if (line.StartsWith("+++ ", StringComparison.Ordinal))
            {
                var target = Unquote(line[4..]);
                current = target.StartsWith("b/", StringComparison.Ordinal) ? Get(result, target[2..]) : null;
            }
            else if (current is not null && HunkHeader().Match(line) is { Success: true } m)
            {
                var start = int.Parse(m.Groups["start"].Value, CultureInfo.InvariantCulture);
                var count = m.Groups["count"].Success ? int.Parse(m.Groups["count"].Value, CultureInfo.InvariantCulture) : 1;
                if (count > 0)
                {
                    current.Add((start, count));
                }
            }
        }
        return result;
    }

    private static List<(int, int)> Get(Dictionary<string, List<(int, int)>> map, string path)
    {
        if (!map.TryGetValue(path, out var list))
        {
            map[path] = list = [];
        }
        return list;
    }

    /// <summary>git quotes a path that has a tab, a quote or a backslash in it.</summary>
    private static string Unquote(string path) =>
        path.Length >= 2 && path[0] == '"' && path[^1] == '"'
            ? Regex.Unescape(path[1..^1])
            : path;

    [GeneratedRegex(@"^@@ -\d+(?:,\d+)? \+(?<start>\d+)(?:,(?<count>\d+))? @@")]
    private static partial Regex HunkHeader();
}
