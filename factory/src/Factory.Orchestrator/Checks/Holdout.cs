using System.Text.RegularExpressions;
using Factory.Specs;

namespace Factory.Checks;

/// <summary>
/// Hidden tests. A second test writer writes them from the approved spec, on a branch of its own that no later agent
/// can clone. The checks run them on each work commit in a workspace of their own. What the agents learn is only
/// which criterion failed and the failure message: never the test code, its name, its path or its logs.
/// </summary>
public static partial class Holdout
{
    public const string Rule = "holdout";

    /// <summary>The classes that C# or VB sources declare: the hidden test classes.</summary>
    public static HashSet<string> DeclaredClasses(IEnumerable<string> sources) =>
    [
        .. sources.SelectMany(s => ClassDeclaration().Matches(s).Select(m => m.Groups[1].Value)),
    ];

    /// <summary>Whether a test result's class is one of <paramref name="classes"/>.</summary>
    public static bool InClasses(string testKey, IReadOnlySet<string> classes) =>
        Traceability.ClassAndMethod(testKey) is { Length: 2 } parts && classes.Contains(parts[0]);

    /// <summary>
    /// The hidden tests without the files that a human dropped: their recorded red tests must no longer run, and a
    /// project whose hidden files are all dropped no longer needs a hidden test. <paramref name="droppedClasses"/> and
    /// <paramref name="keptClasses"/> are the classes that the dropped files and the others declare.
    /// </summary>
    public static RedReport WithoutDropped(RedReport holdout, IReadOnlySet<string> dropped, IReadOnlySet<string> droppedClasses, IReadOnlySet<string> keptClasses)
    {
        var files = holdout.Files.Where(f => !dropped.Contains(f.Path)).ToList();
        if (files.Count == holdout.Files.Count)
        {
            return holdout;
        }
        bool HasFiles(string project)
        {
            var folder = project[..(project.LastIndexOf('/') + 1)];
            return files.Any(f => f.Path.StartsWith(folder, StringComparison.Ordinal));
        }
        return new RedReport
        {
            State = holdout.State,
            Commit = holdout.Commit,
            Files = files,
            Tests = [.. holdout.Tests.Where(t => InClasses(t.Test, keptClasses) || !InClasses(t.Test, droppedClasses))],
            NeedTheChange = [.. holdout.NeedTheChange.Where(HasFiles)],
            Criteria = holdout.Criteria,
        };
    }

    /// <summary>
    /// Judges the hidden tests on the head commit. <paramref name="results"/> holds the per-test results of the test
    /// projects that built, all of their tests; only those in <paramref name="classes"/> are hidden tests.
    /// <paramref name="notBuilt"/> holds the build errors of those that did not build. Every hidden test must pass,
    /// and each one that failed before the change must have run.
    /// </summary>
    public static (HoldoutReport Report, List<HoldoutResult> Tests, List<Finding> Findings) Judge(
        RedReport holdout,
        IReadOnlyList<AcceptanceCriterion> criteria,
        IReadOnlySet<string> classes,
        IReadOnlyDictionary<string, IReadOnlyList<TestOutcome>> results,
        IReadOnlyDictionary<string, IReadOnlyList<Finding>> notBuilt,
        IReadOnlyCollection<string> hiddenPaths)
    {
        var findings = new List<Finding>();
        var tests = new List<HoldoutResult>();
        var ids = criteria.Select(c => c.Id).ToList();
        // Only names that belong to hidden tests: a helper's name can be a common word that the fixer needs to read.
        var names = results.Values.SelectMany(r => r).Select(t => t.Key).Concat(holdout.Tests.Select(t => t.Test))
            .Where(k => InClasses(k, classes)).SelectMany(Traceability.ClassAndMethod)
            .Concat(classes.Where(c => c.Contains("Holdout", StringComparison.OrdinalIgnoreCase)))
            .ToHashSet(StringComparer.Ordinal);
        string? CriterionOf(string key) => ids.FirstOrDefault(id => Traceability.HasId(key, Number(id)));

        foreach (var (project, errors) in notBuilt.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            foreach (var e in errors.DefaultIfEmpty(new Finding("build", "the build log has no error line", project)))
            {
                findings.Add(new Finding(Rule, $"The hidden tests do not build with the change: {e.Rule}: {Hide(e.Message, hiddenPaths, names)}"));
            }
        }
        foreach (var (project, outcomes) in results.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            foreach (var t in outcomes.Where(t => InClasses(t.Key, classes)))
            {
                tests.Add(new HoldoutResult(project, t.Key, CriterionOf(t.Key), t.Outcome, t.Detail ?? t.Message));
            }
        }
        foreach (var t in tests.Where(t => t.Outcome != "Passed"))
        {
            var what = t.Criterion is null ? "A hidden test" : $"A hidden test of {t.Criterion}";
            var message = string.IsNullOrWhiteSpace(t.Message) ? t.Outcome : Hide(FirstLines(t.Message), hiddenPaths, names);
            findings.Add(new Finding(Rule, $"{what} fails: {message}"));
        }
        var ran = tests.Select(t => t.Test).ToHashSet(StringComparer.Ordinal);
        foreach (var t in holdout.Tests.Where(t => !ran.Contains(t.Test) && !notBuilt.ContainsKey(t.Project)))
        {
            var criterion = CriterionOf(t.Test);
            findings.Add(new Finding(Rule, $"A hidden test{(criterion is null ? "" : $" of {criterion}")} did not run. It failed before the change and must pass after it."));
        }
        foreach (var project in holdout.NeedTheChange.Where(p => !notBuilt.ContainsKey(p) && !tests.Any(t => t.Project == p)))
        {
            findings.Add(new Finding(Rule, "No hidden test ran in a test project that needed the change. The hidden tests there must build and pass after it."));
        }

        var report = new HoldoutReport
        {
            State = findings.Count == 0 ? CheckStates.Passed : CheckStates.Failed,
            Criteria = [.. tests.Where(t => t.Criterion is not null).GroupBy(t => t.Criterion!)
                .OrderBy(g => ids.IndexOf(g.Key))
                .Select(g => new HoldoutCriterion(g.Key, g.Count(t => t.Outcome == "Passed"), g.Count(t => t.Outcome != "Passed")))],
        };
        var passed = tests.Count(t => t.Outcome == "Passed");
        var other = findings.Count - (tests.Count - passed);
        report.Summary = notBuilt.Count > 0
            ? $"the hidden tests do not build with the change ({notBuilt.Count} test projects)"
            : $"{passed} of {tests.Count} hidden tests pass" + (other > 0 ? $"; {other} other problems" : "");
        return (report, tests, findings);
    }

    /// <summary>A failure message without the paths of the hidden files and the names of the hidden tests and their classes.</summary>
    public static string Hide(string text, IReadOnlyCollection<string> hiddenPaths, IReadOnlyCollection<string> hiddenNames)
    {
        foreach (var path in hiddenPaths)
        {
            text = text.Replace(path, "(hidden)", StringComparison.OrdinalIgnoreCase)
                .Replace(path.Replace('/', '\\'), "(hidden)", StringComparison.OrdinalIgnoreCase)
                .Replace(Path.GetFileName(path), "(hidden)", StringComparison.OrdinalIgnoreCase);
        }
        foreach (var name in hiddenNames.OrderByDescending(n => n.Length))
        {
            text = Regex.Replace(text, $@"(?<!\w){Regex.Escape(name)}(?!\w)", "(hidden)");
        }
        return text;
    }

    private static string FirstLines(string message)
    {
        // An assertion's expected and actual values follow its first line; xUnit's position markers (↓ ↑) say nothing.
        var lines = message.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').Select(l => l.Trim())
            .Where(l => l.Length > 0 && !l.StartsWith('↓') && !l.StartsWith('↑')).Take(6);
        var text = string.Join(" / ", lines);
        return text.Length > 500 ? text[..500] + "…" : text;
    }

    private static string Number(string id) => CriterionNumber().Match(id).Groups[1].Value;

    [GeneratedRegex(@"\b(?:class|record|Class|Module)\s+([A-Za-z_][A-Za-z0-9_]*)")]
    private static partial Regex ClassDeclaration();

    [GeneratedRegex(@"AC-(\d+)")]
    private static partial Regex CriterionNumber();
}
