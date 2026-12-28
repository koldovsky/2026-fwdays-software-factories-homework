using System.Text.RegularExpressions;

namespace Factory.Checks;

/// <summary>
/// The guard check: does the change weaken the other checks? It reads only the change, with no build and no model.
/// It finds suppressions in code, skipped tests, and analyzer or build settings that lower what the build reports.
/// A finding fails the checks unless a human allowed changes to that file in an answer at the fix gate.
/// </summary>
public static partial class Guard
{
    public const string Suppression = "guard-suppression";
    public const string SkippedTest = "guard-skip";
    public const string Setting = "guard-setting";

    /// <summary>The end of every finding's message: what to do instead.</summary>
    public const string AskTheHuman =
        "Fix the cause instead. If the repository's rules leave no other way, change nothing and ask the human under \"Open questions\": the human can allow it in this file.";

    /// <param name="head">The text of each changed file at the head commit; a deleted file is missing.</param>
    /// <param name="baseText">The text of each changed file at the base commit; a new file is missing.</param>
    /// <param name="knownSettings">
    /// Trimmed lines of the build files that the change did not touch. A new build file may repeat one of them: it
    /// follows the repository, as a new project that copies its siblings' settings does.
    /// </param>
    public static List<Finding> Scan(
        ChangeSet changes,
        IReadOnlyDictionary<string, string> head,
        IReadOnlyDictionary<string, string> baseText,
        Func<IReadOnlySet<string>> knownSettings)
    {
        var findings = new List<Finding>();
        foreach (var file in changes.Files)
        {
            var kind = KindOf(file.Path);
            if (kind == FileKind.Other)
            {
                continue;
            }
            var before = baseText.GetValueOrDefault(file.Path);
            if (file.Deleted || !head.TryGetValue(file.Path, out var text))
            {
                if (kind is FileKind.AnalyzerConfig || (kind is FileKind.Build && IsSharedBuildFile(file.Path)))
                {
                    findings.Add(new Finding(Setting, $"Deletes {Path.GetFileName(file.Path)}, and with it the analyzer or build settings of every project under it. {AskTheHuman}", file.Path));
                }
                continue;
            }
            var lines = text.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
            for (var i = 0; i < lines.Length; i++)
            {
                if (!file.HasChangedLine(i + 1))
                {
                    continue;
                }
                var problem = kind switch
                {
                    FileKind.Code => CodeProblem(lines[i], Path.GetExtension(file.Path)),
                    FileKind.AnalyzerConfig => AnalyzerConfigProblem(lines[i]),
                    _ => before is null && knownSettings().Contains(lines[i].Trim()) ? null : BuildProblem(lines[i]),
                };
                if (problem is { } p)
                {
                    findings.Add(new Finding(p.Rule, $"{p.What}. {AskTheHuman}", file.Path, i + 1));
                }
            }
            if (before is not null && kind is FileKind.AnalyzerConfig or FileKind.Build)
            {
                var kept = lines.Select(Identity).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
                foreach (var removed in RemovedLines(before, lines))
                {
                    // A setting that the head still has, with another value, is a change, not a removal: the added line is judged.
                    if (Identity(removed) is { } id && kept.Contains(id))
                    {
                        if (kind == FileKind.AnalyzerConfig && Lowered(removed, lines) is { } lowered)
                        {
                            findings.Add(new Finding(Setting, $"{lowered}. {AskTheHuman}", file.Path));
                        }
                        continue;
                    }
                    if (RemovedProblem(removed, kind) is { } what)
                    {
                        findings.Add(new Finding(Setting, $"{what}. {AskTheHuman}", file.Path));
                    }
                }
            }
        }
        return findings;
    }

    private enum FileKind { Other, Code, AnalyzerConfig, Build }

    private static FileKind KindOf(string path)
    {
        var name = Path.GetFileName(path);
        var ext = Path.GetExtension(path).ToLowerInvariant();
        return ext switch
        {
            ".cs" or ".vb" => FileKind.Code,
            ".globalconfig" => FileKind.AnalyzerConfig,
            ".csproj" or ".vbproj" or ".fsproj" or ".props" or ".targets" => FileKind.Build,
            _ when name.Equals(".editorconfig", StringComparison.OrdinalIgnoreCase) => FileKind.AnalyzerConfig,
            _ => FileKind.Other,
        };
    }

    private static bool IsSharedBuildFile(string path) =>
        Path.GetExtension(path).ToLowerInvariant() is ".props" or ".targets";

    /// <summary>An MSBuild project, .props or .targets file: the kind whose lines a new build file may repeat.</summary>
    public static bool IsBuildFile(string path) => KindOf(path) == FileKind.Build;

    private static (string Rule, string What)? CodeProblem(string line, string extension)
    {
        var t = line.Trim();
        if (t.StartsWith("//", StringComparison.Ordinal) || t.StartsWith("'", StringComparison.Ordinal) || t.StartsWith('*'))
        {
            return null;
        }
        if (PragmaDisable().IsMatch(t) || (extension == ".vb" && VbDisable().IsMatch(t)))
        {
            return (Suppression, "Adds a `#pragma warning disable`, which hides compiler and analyzer findings");
        }
        if (NullableDisable().IsMatch(t))
        {
            return (Suppression, "Adds `#nullable disable`, which turns off the nullable warnings");
        }
        if (SuppressMessage().IsMatch(t) && !t.StartsWith("using ", StringComparison.Ordinal) && !t.StartsWith("Imports ", StringComparison.Ordinal))
        {
            return (Suppression, "Adds a `SuppressMessage` attribute, which hides an analyzer finding");
        }
        if (ExcludeFromCoverage().IsMatch(t) && !t.StartsWith("using ", StringComparison.Ordinal))
        {
            return (Suppression, "Adds `ExcludeFromCodeCoverage`, which hides code from the coverage report");
        }
        if (SkipAttribute().IsMatch(t) || IgnoreAttribute().IsMatch(t) || SkipCall().IsMatch(t))
        {
            return (SkippedTest, "Skips a test, so it no longer checks anything");
        }
        return null;
    }

    private static (string Rule, string What)? AnalyzerConfigProblem(string line)
    {
        var t = line.Trim();
        if (t.Length == 0 || t[0] is '#' or ';' or '[')
        {
            return null;
        }
        var eq = t.IndexOf('=', StringComparison.Ordinal);
        if (eq <= 0)
        {
            return null;
        }
        var key = t[..eq].Trim();
        var value = t[(eq + 1)..].Trim();
        if (key.EndsWith(".severity", StringComparison.OrdinalIgnoreCase) && Weak().IsMatch(value))
        {
            return (Setting, $"Sets `{key}` to `{value}`, so the build does not report it");
        }
        if (WeakSuffix().IsMatch(value))
        {
            return (Setting, $"Sets the severity of `{key}` to `{value[(value.LastIndexOf(':') + 1)..].Trim()}`, so the build does not report it");
        }
        if (key.Equals("generated_code", StringComparison.OrdinalIgnoreCase) && value.Equals("true", StringComparison.OrdinalIgnoreCase))
        {
            return (Setting, "Marks files as generated code, so analyzers skip them");
        }
        return null;
    }

    private static (string Rule, string What)? BuildProblem(string line)
    {
        foreach (var (pattern, what) in BuildPatterns)
        {
            if (pattern.IsMatch(line))
            {
                return (Setting, what);
            }
        }
        return null;
    }

    private static readonly (Regex Pattern, string What)[] BuildPatterns =
    [
        (new Regex(@"<NoWarn\b|\bNoWarn\s*=", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Adds `NoWarn`, which hides warnings"),
        (new Regex(@"<WarningsNotAsErrors\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Adds `WarningsNotAsErrors`, so these warnings no longer fail the build"),
        (new Regex(@"<(?<p>TreatWarningsAsErrors|CodeAnalysisTreatWarningsAsErrors|MSBuildTreatWarningsAsErrors)\b[^>]*>\s*false", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Sets a TreatWarningsAsErrors property to false, so warnings no longer fail the build"),
        (new Regex(@"<(?<p>EnableNETAnalyzers|RunAnalyzers|RunAnalyzersDuringBuild|EnforceCodeStyleInBuild|RunCodeAnalysis)\b[^>]*>\s*false", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Turns analyzers off in the build"),
        (new Regex(@"<AnalysisLevel\w*\b[^>]*>\s*none|<AnalysisMode\w*\b[^>]*>\s*(none|minimum)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Lowers the analysis level or mode"),
        (new Regex(@"<Nullable\b[^>]*>\s*(disable|annotations)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Turns the nullable warnings off"),
        (new Regex(@"<WarningLevel\b[^>]*>\s*[0-3]\s*<", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), "Lowers the warning level"),
    ];

    /// <summary>A removed line that made the checks stronger.</summary>
    private static string? RemovedProblem(string line, FileKind kind)
    {
        var t = line.Trim();
        if (kind == FileKind.AnalyzerConfig)
        {
            var eq = t.IndexOf('=', StringComparison.Ordinal);
            if (t.Length == 0 || t[0] is '#' or ';' or '[' || eq <= 0)
            {
                return null;
            }
            var key = t[..eq].Trim();
            var value = t[(eq + 1)..].Trim();
            return (key.EndsWith(".severity", StringComparison.OrdinalIgnoreCase) && Strong().IsMatch(value)) || StrongSuffix().IsMatch(value)
                ? $"Removes `{t}`, so the build reports less"
                : null;
        }
        return StrongBuildSetting().IsMatch(t) || AnalyzerPackage().IsMatch(t)
            ? $"Removes `{t}`, so the build checks less"
            : null;
    }

    /// <summary>What a settings line sets: the key of an analyzer config line, the package of a package item, or the MSBuild property.</summary>
    private static string? Identity(string line)
    {
        var t = line.Trim();
        if (PackageInclude().Match(t) is { Success: true } package)
        {
            return "package:" + package.Groups[1].Value;
        }
        if (Property().Match(t) is { Success: true } property)
        {
            return "property:" + property.Groups[1].Value;
        }
        var eq = t.IndexOf('=', StringComparison.Ordinal);
        return eq > 0 && t[0] is not ('<' or '#' or ';' or '[') ? "key:" + t[..eq].Trim() : null;
    }

    /// <summary>
    /// An analyzer config key that was "error" and is "warning" now. Lower values are found on the added line; this one
    /// is not weak in itself, but it is weaker than before.
    /// </summary>
    private static string? Lowered(string removed, string[] head)
    {
        var (key, value) = KeyValue(removed);
        if (key is null || Level(value) < 4)
        {
            return null;
        }
        foreach (var line in head)
        {
            var (k, v) = KeyValue(line);
            if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase) && Level(v) == 3)
            {
                return $"Lowers `{key}` from error to warning";
            }
        }
        return null;
    }

    private static (string? Key, string Value) KeyValue(string line)
    {
        var t = line.Trim();
        var eq = t.IndexOf('=', StringComparison.Ordinal);
        return t.Length == 0 || t[0] is '#' or ';' or '[' || eq <= 0 ? (null, "") : (t[..eq].Trim(), t[(eq + 1)..].Trim());
    }

    /// <summary>The severity in a value: "error" or "x:error" is 4, warning 3, suggestion 2, silent 1, none 0; anything else -1.</summary>
    private static int Level(string value) => value[(value.LastIndexOf(':') + 1)..].Trim().ToLowerInvariant() switch
    {
        "error" => 4,
        "warning" => 3,
        "suggestion" => 2,
        "silent" => 1,
        "none" => 0,
        _ => -1,
    };

    /// <summary>The lines of the base text that the head text no longer has, counted with repeats.</summary>
    private static List<string> RemovedLines(string before, string[] after)
    {
        var left = after.Select(l => l.Trim()).GroupBy(l => l, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        var removed = new List<string>();
        foreach (var line in before.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').Select(l => l.Trim()))
        {
            if (left.TryGetValue(line, out var n) && n > 0)
            {
                left[line] = n - 1;
            }
            else if (line.Length > 0)
            {
                removed.Add(line);
            }
        }
        return removed;
    }

    [GeneratedRegex(@"<(?:PackageReference|PackageVersion|GlobalPackageReference)\b[^>]*\b(?:Include|Update)\s*=\s*""([^""]+)""", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PackageInclude();

    [GeneratedRegex(@"^<([A-Za-z_][\w.-]*)\b[^>]*>[^<]*</\1>", RegexOptions.CultureInvariant)]
    private static partial Regex Property();

    [GeneratedRegex(@"^#\s*pragma\s+warning\s+disable\b", RegexOptions.CultureInvariant)]
    private static partial Regex PragmaDisable();

    [GeneratedRegex(@"^#\s*Disable\s+Warning\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex VbDisable();

    [GeneratedRegex(@"^#\s*nullable\s+disable\b", RegexOptions.CultureInvariant)]
    private static partial Regex NullableDisable();

    [GeneratedRegex(@"\bSuppressMessage(Attribute)?\s*\(", RegexOptions.CultureInvariant)]
    private static partial Regex SuppressMessage();

    [GeneratedRegex(@"\bExcludeFromCodeCoverage(Attribute)?\b", RegexOptions.CultureInvariant)]
    private static partial Regex ExcludeFromCoverage();

    [GeneratedRegex(@"[\[<]\s*(Fact|Theory|SkippableFact|SkippableTheory|Test|TestCase|TestMethod|DataTestMethod)\b[^\]>]*\bSkip\s*:?=", RegexOptions.CultureInvariant)]
    private static partial Regex SkipAttribute();

    [GeneratedRegex(@"[\[<,]\s*Ignore(Attribute)?\b", RegexOptions.CultureInvariant)]
    private static partial Regex IgnoreAttribute();

    [GeneratedRegex(@"\b(Assert\.Skip(When|Unless)?|Skip\.(If|IfNot|Unless))\s*\(", RegexOptions.CultureInvariant)]
    private static partial Regex SkipCall();

    [GeneratedRegex(@"^(none|silent|suggestion)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Weak();

    [GeneratedRegex(@":\s*(none|silent|suggestion)\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex WeakSuffix();

    [GeneratedRegex(@"^(warning|error)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Strong();

    [GeneratedRegex(@":\s*(warning|error)\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex StrongSuffix();

    [GeneratedRegex(@"<(TreatWarningsAsErrors|CodeAnalysisTreatWarningsAsErrors|MSBuildTreatWarningsAsErrors|EnableNETAnalyzers|RunAnalyzers|RunAnalyzersDuringBuild|EnforceCodeStyleInBuild)\b[^>]*>\s*true|<Nullable\b[^>]*>\s*enable|<AnalysisLevel\w*\b|<AnalysisMode\w*\b|<WarningLevel\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex StrongBuildSetting();

    [GeneratedRegex(@"<(PackageReference|PackageVersion|GlobalPackageReference)\b[^>]*Include\s*=\s*""[^""]*(Analyzers?|StyleCop|SonarAnalyzer|Roslynator|Meziantou)[^""]*""", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AnalyzerPackage();
}
