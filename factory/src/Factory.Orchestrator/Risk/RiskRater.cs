using System.Globalization;
using System.Text.RegularExpressions;
using Factory.Store;

namespace Factory.Risk;

/// <summary>One rule that a spec or a change matched, and where.</summary>
public sealed class RiskMatch
{
    public required string Rule { get; set; }
    public required string Level { get; set; }
    public required string What { get; set; }

    /// <summary>Where it matched: a path, a line, a package. At most a few, see <see cref="Count"/>.</summary>
    public List<string> Evidence { get; set; } = [];

    /// <summary>How many places matched in all.</summary>
    public int Count { get; set; }

    public override string ToString() =>
        $"{Rule} ({Level}): {What}: {string.Join("; ", Evidence)}{(Count > Evidence.Count ? $"; {Count - Evidence.Count} more" : "")}";
}

/// <summary>The static rating of a spec or of a change: the rules it matched and the level they set. Saved as risk.json.</summary>
public sealed class RiskAssessment
{
    public const string SpecStage = "spec";
    public const string ChangeStage = "change";

    public required string Stage { get; set; }
    public required string Level { get; set; }

    /// <summary>The hash of the factory's rules, and of the repository's when it has any.</summary>
    public required string RulesHash { get; set; }

    public string? RepoRulesHash { get; set; }

    /// <summary>For a change: the commit rated, against the run's base commit.</summary>
    public string? Commit { get; set; }

    public List<RiskMatch> Matches { get; set; } = [];

    /// <summary>For a change: added and removed lines, and files.</summary>
    public int? Lines { get; set; }

    public int? Files { get; set; }

    /// <summary>For a low change: why it is low.</summary>
    public string? LowReason { get; set; }

    public string Summary => Matches.Count == 0
        ? $"{Level}: {(LowReason ?? (Stage == SpecStage ? "no rule matches the spec" : "no rule matches the change"))}"
        : $"{Level}: {string.Join(", ", Matches.Select(m => m.Rule))}";
}

/// <summary>A change between two commits, as the rules read it: each file's added and removed lines, and the text of changed code files.</summary>
public sealed partial class RiskChange
{
    public required IReadOnlyList<RiskFile> Files { get; init; }

    public int Lines => Files.Sum(f => f.Added.Count + f.Removed.Count);

    public static async Task<RiskChange> ReadAsync(string repoDir, string baseCommit, string headCommit, IReadOnlyCollection<string> textOnlyExtensions)
    {
        var names = await Git.RunAsync(repoDir, "-c", "core.quotepath=false", "diff", "--no-renames", "--name-status", "-z", baseCommit, headCommit).ConfigureAwait(false);
        var diff = await Git.RunAsync(repoDir, "-c", "core.quotepath=false", "diff", "--no-renames", "--no-color", "--no-ext-diff", "-U0", baseCommit, headCommit).ConfigureAwait(false);
        var files = Parse(names, diff);
        var code = files.Where(f => f.Status == 'M' && textOnlyExtensions.Contains(Path.GetExtension(f.Path), StringComparer.OrdinalIgnoreCase)).Select(f => f.Path).ToList();
        if (code.Count > 0)
        {
            var before = await Git.ReadFilesAsync(repoDir, baseCommit, code).ConfigureAwait(false);
            var after = await Git.ReadFilesAsync(repoDir, headCommit, code).ConfigureAwait(false);
            files = [.. files.Select(f => code.Contains(f.Path) ? f with { BaseText = before.GetValueOrDefault(f.Path), HeadText = after.GetValueOrDefault(f.Path) } : f)];
        }
        return new RiskChange { Files = files };
    }

    /// <summary>Parses <c>git diff --name-status -z</c> and <c>git diff -U0</c> of the same two commits.</summary>
    public static List<RiskFile> Parse(string nameStatusZ, string unifiedZeroContext)
    {
        var lines = new Dictionary<string, (List<(int, string)> Added, List<string> Removed)>(StringComparer.Ordinal);
        (List<(int, string)> Added, List<string> Removed)? current = null;
        string? from = null;
        var header = false;
        var next = 0;
        foreach (var raw in unifiedZeroContext.Split('\n'))
        {
            var line = raw.TrimEnd('\r');
            if (line.StartsWith("diff --git ", StringComparison.Ordinal))
            {
                header = true;
                current = null;
                from = null;
            }
            else if (header && line.StartsWith("--- ", StringComparison.Ordinal))
            {
                var path = Unquote(line[4..]);
                from = path.StartsWith("a/", StringComparison.Ordinal) ? path[2..] : null;
            }
            else if (header && line.StartsWith("+++ ", StringComparison.Ordinal))
            {
                var path = Unquote(line[4..]);
                var key = path.StartsWith("b/", StringComparison.Ordinal) ? path[2..] : from;
                if (key is not null)
                {
                    if (!lines.TryGetValue(key, out var entry))
                    {
                        lines[key] = entry = ([], []);
                    }
                    current = entry;
                }
            }
            else if (HunkHeader().Match(line) is { Success: true } m)
            {
                header = false;
                next = int.Parse(m.Groups["start"].Value, CultureInfo.InvariantCulture);
            }
            else if (!header && current is { } c && line.Length > 0)
            {
                if (line[0] == '+')
                {
                    c.Added.Add((next++, line[1..]));
                }
                else if (line[0] == '-')
                {
                    c.Removed.Add(line[1..]);
                }
            }
        }

        var tokens = nameStatusZ.Split('\0', StringSplitOptions.RemoveEmptyEntries);
        var files = new List<RiskFile>();
        for (var i = 0; i + 1 < tokens.Length; i += 2)
        {
            var status = tokens[i].Trim();
            var path = tokens[i + 1];
            var (added, removed) = lines.GetValueOrDefault(path);
            files.Add(new RiskFile(path, status.Length == 0 ? 'M' : status[0], added ?? [], removed ?? []));
        }
        return files;
    }

    private static string Unquote(string path) =>
        path.Length >= 2 && path[0] == '"' && path[^1] == '"' ? Regex.Unescape(path[1..^1]) : path;

    [GeneratedRegex(@"^@@ -\d+(?:,\d+)? \+(?<start>\d+)(?:,(?<count>\d+))? @@")]
    private static partial Regex HunkHeader();
}

/// <summary>One changed file. Status is git's: A added, M modified, D deleted.</summary>
public sealed record RiskFile(string Path, char Status, IReadOnlyList<(int Line, string Text)> Added, IReadOnlyList<string> Removed)
{
    /// <summary>For a modified code file whose change may be text only: its text at the base and the head.</summary>
    public string? BaseText { get; init; }

    public string? HeadText { get; init; }
}

/// <summary>Rates a spec or a change with the static rules. No model and no network: the same input gives the same level.</summary>
public static partial class RiskRater
{
    private const int MaxEvidence = 3;

    /// <summary>
    /// The sections of a spec that say what does not change. Their words often name a risk in order to rule it out
    /// ("Do not add a package"), so the spec patterns skip them.
    /// </summary>
    public static readonly IReadOnlyList<string> SpecSectionsSkipped = ["Out of scope", "Constraints", "Related work", "Open questions"];

    public static RiskAssessment RateSpec(RiskRules rules, string spec, bool hasAdr)
    {
        spec = WhatChanges(spec);
        var matches = new List<RiskMatch>();
        foreach (var rule in rules.AllRules)
        {
            var evidence = new List<string>();
            if (rule.Adr && hasAdr)
            {
                evidence.Add("the run has an accepted ADR");
            }
            foreach (var pattern in rule.SpecPatterns)
            {
                foreach (Match m in pattern.Matches(spec))
                {
                    evidence.Add($"the spec says \"{Snippet(spec, m)}\"");
                }
            }
            Add(matches, rule, evidence);
        }
        return new RiskAssessment
        {
            Stage = RiskAssessment.SpecStage,
            Level = matches.Count == 0 ? RiskLevels.Low : matches.Select(m => m.Level).Aggregate(RiskLevels.Max),
            RulesHash = rules.Hash,
            RepoRulesHash = rules.Repo?.Hash,
            Matches = matches,
            LowReason = matches.Count == 0 ? "no rule matches the spec; the change is rated again when it is written" : null,
        };
    }

    /// <summary>The spec without the sections in <see cref="SpecSectionsSkipped"/>.</summary>
    public static string WhatChanges(string spec)
    {
        var kept = new System.Text.StringBuilder();
        var skip = false;
        foreach (var line in spec.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n'))
        {
            if (line.StartsWith("## ", StringComparison.Ordinal))
            {
                skip = SpecSectionsSkipped.Contains(line[3..].Trim(), StringComparer.OrdinalIgnoreCase);
            }
            if (!skip)
            {
                kept.Append(line).Append('\n');
            }
        }
        return kept.ToString();
    }

    public static RiskAssessment RateChange(RiskRules rules, RiskChange change, bool hasAdr, string? commit = null)
    {
        var tests = rules.TestPaths.Select(Glob.Compile).ToList();
        var deps = Dependencies(change);
        var matches = new List<RiskMatch>();
        foreach (var rule in rules.AllRules)
        {
            var evidence = new List<string>();
            if (rule.Adr && hasAdr)
            {
                evidence.Add("the run has an accepted ADR");
            }
            if (rule.PathPatterns.Count > 0)
            {
                evidence.AddRange(change.Files.Where(f => Glob.Matches(rule.PathPatterns, f.Path)).Select(f => $"{f.Path} ({StatusText(f.Status)})"));
            }
            if (rule.ContentPatterns.Count > 0)
            {
                foreach (var file in change.Files.Where(f => !rule.ProductOnly || !Glob.Matches(tests, f.Path)))
                {
                    foreach (var (line, text) in file.Added)
                    {
                        if (rule.ContentPatterns.FirstOrDefault(p => p.IsMatch(text)) is { } p)
                        {
                            evidence.Add($"{file.Path}:{line}: `{Snippet(text, p.Match(text))}`");
                        }
                    }
                    foreach (var text in file.Removed)
                    {
                        if (rule.ContentPatterns.FirstOrDefault(p => p.IsMatch(text)) is { } p)
                        {
                            evidence.Add($"{file.Path} (removed line): `{Snippet(text, p.Match(text))}`");
                        }
                    }
                }
            }
            if (rule.Dependency == "added")
            {
                evidence.AddRange(deps.Where(d => d.Added).Select(d => $"{d.File}: package {d.Package} added"));
            }
            else if (rule.Dependency == "changed")
            {
                evidence.AddRange(deps.Where(d => !d.Added).Select(d => $"{d.File}: package {d.Package} changed"));
            }
            Add(matches, rule, evidence);
        }

        var lines = change.Lines;
        if (lines > rules.Size.Lines || change.Files.Count > rules.Size.Files)
        {
            matches.Add(new RiskMatch
            {
                Rule = "size",
                Level = RiskLevels.High,
                What = "A large change",
                Evidence = [$"{lines} changed lines in {change.Files.Count} files (high above {rules.Size.Lines} lines or {rules.Size.Files} files)"],
                Count = 1,
            });
        }

        string level;
        string? lowReason = null;
        if (matches.Count > 0)
        {
            level = matches.Select(m => m.Level).Aggregate(RiskLevels.Max);
        }
        else if (change.Files.Count > 0 && NotText(rules, change).ToList() is { Count: 0 })
        {
            level = RiskLevels.Low;
            lowReason = "text only: every changed file is documentation, or code whose comments or string contents alone changed";
        }
        else
        {
            level = RiskLevels.Medium;
        }
        return new RiskAssessment
        {
            Stage = RiskAssessment.ChangeStage,
            Level = level,
            RulesHash = rules.Hash,
            RepoRulesHash = rules.Repo?.Hash,
            Commit = commit,
            Matches = matches,
            Lines = lines,
            Files = change.Files.Count,
            LowReason = lowReason,
        };
    }

    /// <summary>The changed files that are not text: not documentation, and not code whose text alone changed.</summary>
    public static IEnumerable<string> NotText(RiskRules rules, RiskChange change)
    {
        var docs = rules.Low.Paths.Select(Glob.Compile).ToList();
        foreach (var file in change.Files)
        {
            if (Glob.Matches(docs, file.Path))
            {
                continue;
            }
            var textOnly = rules.Low.TextOnlyCode.Contains(Path.GetExtension(file.Path), StringComparer.OrdinalIgnoreCase)
                && file is { Status: 'M', BaseText: { } before, HeadText: { } after }
                && TextOnly.IsTextOnly(before, after);
            if (!textOnly)
            {
                yield return file.Path;
            }
        }
    }

    private static void Add(List<RiskMatch> matches, RiskRule rule, List<string> evidence)
    {
        var distinct = evidence.Distinct(StringComparer.Ordinal).ToList();
        if (distinct.Count > 0)
        {
            matches.Add(new RiskMatch { Rule = rule.Id, Level = rule.Level, What = rule.What, Evidence = [.. distinct.Take(MaxEvidence)], Count = distinct.Count });
        }
    }

    private static string StatusText(char status) => status switch
    {
        'A' => "added",
        'D' => "deleted",
        _ => "changed",
    };

    private static string Snippet(string text, Match m)
    {
        var start = Math.Max(0, m.Index - 30);
        var end = Math.Min(text.Length, m.Index + m.Length + 30);
        var s = text[start..end].Replace('\n', ' ').Replace('\r', ' ').Replace('`', '\'').Trim();
        return (start > 0 ? "…" : "") + s + (end < text.Length ? "…" : "");
    }

    /// <summary>
    /// Package references that a project or props file gained or changed. A package the file did not have before is
    /// added, though another file may have it: the project now depends on it. One it had, on a changed line, changed.
    /// </summary>
    public static List<(string File, string Package, bool Added)> Dependencies(RiskChange change)
    {
        var result = new List<(string, string, bool)>();
        foreach (var file in change.Files.Where(f => IsPackageFile(f.Path)))
        {
            var removed = file.Removed.SelectMany(PackagesIn).ToHashSet(StringComparer.OrdinalIgnoreCase);
            foreach (var package in file.Added.SelectMany(a => PackagesIn(a.Text)).Distinct(StringComparer.OrdinalIgnoreCase))
            {
                result.Add((file.Path, package, !removed.Contains(package)));
            }
        }
        return result;
    }

    private static bool IsPackageFile(string path)
    {
        var name = Path.GetFileName(path);
        var ext = Path.GetExtension(path);
        return name.Equals("packages.config", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".props", StringComparison.OrdinalIgnoreCase)
            || ext.Equals(".targets", StringComparison.OrdinalIgnoreCase)
            || (ext.EndsWith("proj", StringComparison.OrdinalIgnoreCase) && ext.Length > 4);
    }

    private static IEnumerable<string> PackagesIn(string line) =>
        PackageReference().Matches(line).Select(m => m.Groups["name"].Value);

    [GeneratedRegex(@"<(?:PackageReference|PackageVersion|GlobalPackageReference)\b[^>]*?\b(?:Include|Update)\s*=\s*""(?<name>[^""]+)""|<package\b[^>]*?\bid\s*=\s*""(?<name>[^""]+)""", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PackageReference();
}
