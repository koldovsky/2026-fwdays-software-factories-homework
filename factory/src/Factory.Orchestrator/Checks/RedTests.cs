using System.Text.RegularExpressions;
using Factory.Specs;

namespace Factory.Checks;

/// <summary>
/// The red check of a test-writer step: the tests that the step wrote from the approved spec, on the base commit's
/// code. They must fail there, or need code that does not exist yet. The record of that state protects the tests in
/// the later checks: the implementer and the fixer make them pass, and may not change them.
/// </summary>
public sealed class RedReport
{
    /// <summary>"red" when the tests fail without the change; "not_red" otherwise.</summary>
    public string State { get; set; } = RedStates.NotRed;

    /// <summary>The test writer's commit.</summary>
    public string? Commit { get; set; }

    /// <summary>Every file that the test writer added, changed or deleted, with its git blob at <see cref="Commit"/>.</summary>
    public List<ProtectedFile> Files { get; set; } = [];

    /// <summary>Tests with a criterion ID in their name that fail now. Each must pass after the implementation.</summary>
    public List<RedTest> Tests { get; set; } = [];

    /// <summary>Test projects that do not build now only because the code they call does not exist yet.</summary>
    public List<string> NeedTheChange { get; set; } = [];

    /// <summary>Each acceptance criterion and the tests that the test writer named after it.</summary>
    public List<CriterionLink> Criteria { get; set; } = [];

    public string Summary => State == RedStates.Red
        ? $"red: {Plural(Tests.Count, "test fails", "tests fail")} without the change" +
          (NeedTheChange.Count > 0 ? $", {Plural(NeedTheChange.Count, "test project needs", "test projects need")} code that does not exist yet" : "")
        : "not red";

    private static string Plural(int n, string one, string many) => $"{n} {(n == 1 ? one : many)}";
}

/// <param name="Blob">The git blob of the file at the test writer's commit; null when the test writer deleted it.</param>
public sealed record ProtectedFile(string Path, string? Blob);

public sealed record RedTest(string Project, string Test, string? Message);

/// <param name="Tests">Names in the test writer's files that carry the criterion's ID.</param>
/// <param name="Existing">An existing test that the criterion names in backticks, when no new test carries its ID.</param>
public sealed record CriterionLink(string Id, List<string> Tests, string? Existing);

public static class RedStates
{
    public const string Red = "red";
    public const string NotRed = "not_red";
}

public static partial class RedTests
{
    /// <summary>
    /// The C# errors of code that calls what does not exist yet: a type, member, namespace or overload. A test that
    /// fails to build only with these needs the change. Any other error is a mistake in the test.
    /// </summary>
    public static readonly IReadOnlySet<string> MissingSymbolCodes = new HashSet<string>(StringComparer.Ordinal)
    {
        "CS0103", // the name does not exist in the current context
        "CS0117", // the type does not contain a definition
        "CS0234", // the type or namespace does not exist in the namespace
        "CS0246", // the type or namespace could not be found
        "CS0426", // the type name does not exist in the type
        "CS1061", // no definition and no extension method
        "CS1501", // no overload takes N arguments
        "CS1503", // cannot convert an argument: a new overload
        "CS1739", // no parameter with that name
        "CS7036", // no argument for a required parameter
        "CS0122", // inaccessible: the change makes it public
    };

    /// <summary>
    /// Judges the test writer's work. <paramref name="sources"/> holds the text of the C# and VB files that it added or
    /// changed; <paramref name="results"/> the per-test results of the test projects that built; <paramref name="notBuilt"/>
    /// the build errors of those that did not; <paramref name="existingTests"/> the names in backticks in the criteria
    /// that a test project declares as a class or method. With <paramref name="onlyClasses"/>, only failures of tests in
    /// those classes count: the holdout writer's tests share their projects with the test writer's.
    /// </summary>
    public static (RedReport Report, List<Finding> Findings) Judge(
        IReadOnlyList<AcceptanceCriterion> criteria,
        IReadOnlyDictionary<string, string> sources,
        IReadOnlyDictionary<string, IReadOnlyList<TestOutcome>> results,
        IReadOnlyDictionary<string, IReadOnlyList<Finding>> notBuilt,
        IReadOnlySet<string>? existingTests = null,
        IReadOnlySet<string>? onlyClasses = null)
    {
        var report = new RedReport();
        var findings = new List<Finding>();

        foreach (var (project, errors) in notBuilt.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            var other = errors.Where(e => !MissingSymbolCodes.Contains(e.Rule)).ToList();
            if (errors.Count > 0 && other.Count == 0)
            {
                report.NeedTheChange.Add(project);
                continue;
            }
            foreach (var e in other.DefaultIfEmpty(new Finding("build", "the test project does not build, and the build log has no error line", project)))
            {
                findings.Add(e with { Message = $"the tests do not compile, and not because the code they call is missing: {e.Message}" });
            }
        }

        var names = sources.Values.SelectMany(TestNames).Distinct(StringComparer.Ordinal).ToList();
        foreach (var criterion in criteria)
        {
            var number = Number(criterion.Id);
            var linked = names.Where(n => Traceability.HasId(n, number)).ToList();
            string? existing = null;
            if (linked.Count == 0)
            {
                // The criterion relies on a test that is there already, for example `ApiApprovalTests`.
                var named = Traceability.BacktickNames(criterion.Text + " " + criterion.Expected);
                existing = named.Order(StringComparer.Ordinal).FirstOrDefault(n => existingTests?.Contains(n) == true)
                    ?? results.Values.SelectMany(r => r).SelectMany(r => Traceability.ClassAndMethod(r.Key))
                        .FirstOrDefault(named.Contains);
                if (existing is null)
                {
                    findings.Add(new Finding("criterion",
                        $"{criterion.Id} has no test. Write a test that checks it, with {criterion.Id.Replace("-", "", StringComparison.Ordinal)} in its name."));
                }
            }
            report.Criteria.Add(new CriterionLink(criterion.Id, linked, existing));
        }

        var numbers = criteria.Select(c => Number(c.Id)).ToList();
        foreach (var (project, tests) in results.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            foreach (var t in tests.Where(t => t.IsFailure && numbers.Any(n => Traceability.HasId(t.Key, n))
                && (onlyClasses is null || Holdout.InClasses(t.Key, onlyClasses))))
            {
                report.Tests.Add(new RedTest(project, t.Key, t.Message ?? t.Outcome));
            }
        }

        if (findings.Count == 0 && report.Tests.Count == 0 && report.NeedTheChange.Count == 0)
        {
            findings.Add(new Finding("red",
                "No test fails on the code as it is: each test with a criterion ID passes before the change is made. " +
                "A test for new behavior must fail until the behavior is implemented."));
        }
        report.State = findings.Count == 0 ? RedStates.Red : RedStates.NotRed;
        return (report, findings);
    }

    /// <summary>
    /// After the implementation: the test writer's files are unchanged, every red test passes, and each project that
    /// needed the change now builds and passes its tests that carry a criterion ID. A file in <paramref name="released"/>
    /// may change, because a human allowed it; its red tests must still run and pass.
    /// </summary>
    public static List<Finding> Kept(
        RedReport red,
        IReadOnlyDictionary<string, string?> blobsAtHead,
        IReadOnlyDictionary<string, IReadOnlyList<TestOutcome>> results,
        IReadOnlySet<string>? released = null)
    {
        var findings = new List<Finding>();
        var commit = red.Commit is { Length: > 12 } c ? c[..12] : red.Commit;
        foreach (var file in red.Files.Where(f => released?.Contains(f.Path) != true))
        {
            var now = blobsAtHead.GetValueOrDefault(file.Path);
            if (now != file.Blob)
            {
                var what = file.Blob is null ? "The test writer deleted this file, and it is back" : now is null ? "The test writer's file is deleted" : "The test writer's file is changed";
                findings.Add(new Finding("kept", $"{what}. The tests are fixed before the implementation; restore it: git checkout {commit} -- {file.Path}", file.Path));
            }
        }
        var outcomes = results.SelectMany(kv => kv.Value.Select(r => (Project: kv.Key, r.Key, r.Outcome)))
            .GroupBy(x => x.Key, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Select(x => x.Outcome).ToList(), StringComparer.Ordinal);
        foreach (var t in red.Tests)
        {
            if (!outcomes.TryGetValue(t.Test, out var o))
            {
                findings.Add(new Finding("kept", $"{t.Test} did not run. It failed before the implementation and must pass after it.", t.Project));
            }
            else if (!o.All(x => x == "Passed"))
            {
                findings.Add(new Finding("kept", $"{t.Test} does not pass ({string.Join(", ", o.Distinct())}). It failed before the implementation and must pass after it.", t.Project));
            }
        }
        var numbers = red.Criteria.Select(c => Number(c.Id)).ToList();
        foreach (var project in red.NeedTheChange)
        {
            var linked = results.GetValueOrDefault(project)?.Where(r => numbers.Any(n => Traceability.HasId(r.Key, n))).ToList() ?? [];
            if (linked.Count == 0)
            {
                findings.Add(new Finding("kept", "No test with a criterion ID ran. The test writer's tests in this project must build and pass after the implementation.", project));
            }
            foreach (var r in linked.Where(r => r.Outcome != "Passed"))
            {
                findings.Add(new Finding("kept", $"{r.Key} does not pass ({r.Outcome}). The test writer's tests must pass after the implementation.", project));
            }
        }
        return findings;
    }

    /// <summary>
    /// The names in a C# or VB file that a test can carry: identifiers and DisplayName strings, with comments left out,
    /// so that "// AC-1" in a comment does not count as a test.
    /// </summary>
    public static IEnumerable<string> TestNames(string source)
    {
        var code = Comment().Replace(source, " ");
        foreach (Match m in Identifier().Matches(code))
        {
            yield return m.Value;
        }
        foreach (Match m in DisplayName().Matches(code))
        {
            yield return m.Groups[1].Value;
        }
    }

    private static string Number(string id) => CriterionNumber().Match(id).Groups[1].Value;

    [GeneratedRegex(@"//[^\n]*|/\*[\s\S]*?\*/")]
    private static partial Regex Comment();

    [GeneratedRegex(@"\b[A-Za-z_][A-Za-z0-9_]*\b")]
    private static partial Regex Identifier();

    [GeneratedRegex(@"DisplayName\s*[=:]\s*""([^""]*)""")]
    private static partial Regex DisplayName();

    [GeneratedRegex(@"AC-(\d+)")]
    private static partial Regex CriterionNumber();
}
