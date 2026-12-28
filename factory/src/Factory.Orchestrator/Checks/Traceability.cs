using System.Text.RegularExpressions;
using Factory.Specs;

namespace Factory.Checks;

/// <summary>
/// For each acceptance criterion of the approved spec: the tests that check it, whether they pass, and whether the
/// proof check saw them fail without the change. It is read from test names, so no model judges it: a test belongs
/// to a criterion when its name has the criterion's ID (AC-1, AC1 or AC_1), or when the criterion names the test in
/// backticks (an existing test that the criterion relies on). A report; it does not fail the checks.
/// </summary>
public sealed class CriterionTrace
{
    public required string Id { get; set; }
    public required string Text { get; set; }

    /// <summary>"proved", "tested", "failing" or "untested": see <see cref="TraceStates"/>.</summary>
    public string State { get; set; } = TraceStates.Untested;

    public List<TracedTest> Tests { get; set; } = [];
}

/// <param name="Proves">The test failed without the change, or its project does not build without it.</param>
/// <param name="Link">"id" when the test name has the criterion's ID; "named" when the criterion names the test.</param>
/// <param name="NoBuild">The test's project does not build without the change, so the test cannot pass without it.</param>
public sealed record TracedTest(string Project, string Test, string Outcome, bool Proves, string Link, bool NoBuild = false);

public static class TraceStates
{
    /// <summary>A linked test passes with the change and failed without it, or its project does not build without it.</summary>
    public const string Proved = "proved";

    /// <summary>A linked test passes, but no linked test failed without the change: it checks behavior that was already there, or the proof did not run.</summary>
    public const string Tested = "tested";

    /// <summary>Linked tests exist, and none of them passes.</summary>
    public const string Failing = "failing";

    /// <summary>No test is linked to the criterion.</summary>
    public const string Untested = "untested";
}

public static partial class Traceability
{
    /// <summary>
    /// Links tests to criteria. <paramref name="results"/> holds each test project's per-test results with the change;
    /// <paramref name="proving"/> the keys of the tests that failed without it; <paramref name="needTheChange"/> the test
    /// projects that do not build without it. A test in such a project cannot pass without the change, so it proves too.
    /// </summary>
    public static List<CriterionTrace> Build(
        IReadOnlyList<AcceptanceCriterion> criteria,
        IReadOnlyDictionary<string, IReadOnlyList<TestOutcome>> results,
        IReadOnlySet<string> proving,
        IReadOnlySet<string>? needTheChange = null)
    {
        var traces = new List<CriterionTrace>();
        foreach (var criterion in criteria)
        {
            var number = IdNumber().Match(criterion.Id).Groups[1].Value;
            var named = BacktickNames(criterion.Text + " " + criterion.Expected);
            var trace = new CriterionTrace { Id = criterion.Id, Text = Shorten(criterion.Text) };
            foreach (var (project, tests) in results.OrderBy(kv => kv.Key, StringComparer.Ordinal))
            {
                foreach (var test in tests)
                {
                    var name = NameOf(test.Key);
                    var link = HasId(name, number) ? "id" : ClassAndMethod(test.Key).Any(named.Contains) ? "named" : null;
                    if (link is not null)
                    {
                        var noBuild = needTheChange?.Contains(project) == true;
                        trace.Tests.Add(new TracedTest(project, test.Key, test.Outcome, noBuild || proving.Contains(test.Key), link, noBuild));
                    }
                }
            }
            trace.State = trace.Tests.Count == 0 ? TraceStates.Untested
                : trace.Tests.Any(t => t.Proves && t.Outcome == "Passed") ? TraceStates.Proved
                : trace.Tests.Any(t => t.Outcome == "Passed") ? TraceStates.Tested
                : TraceStates.Failing;
            traces.Add(trace);
        }
        return traces;
    }

    public static string Summary(IReadOnlyList<CriterionTrace> traces) => traces.Count == 0
        ? "no acceptance criteria"
        : string.Join(", ", new[] { TraceStates.Proved, TraceStates.Tested, TraceStates.Failing, TraceStates.Untested }
            .Select(s => (State: s, Ids: traces.Where(t => t.State == s).Select(t => t.Id).ToList()))
            .Where(x => x.Ids.Count > 0)
            .Select(x => $"{x.State} {string.Join(" ", x.Ids)}"));

    /// <summary>What the criterion's tests do without the change: "2 fail", "3 do not build", "1 fails, 2 do not build" or "0 fail".</summary>
    public static string WithoutTheChange(CriterionTrace trace)
    {
        var failed = trace.Tests.Count(t => t.Proves && !t.NoBuild);
        var noBuild = trace.Tests.Count(t => t.NoBuild);
        var fail = $"{failed} {(failed == 1 ? "fails" : "fail")}";
        return noBuild == 0 ? fail
            : failed == 0 ? $"{noBuild} {(noBuild == 1 ? "does" : "do")} not build"
            : $"{fail}, {noBuild} {(noBuild == 1 ? "does" : "do")} not build";
    }

    /// <summary>Whether a test name carries the ID: AC-1, AC1 or AC_1, not followed by another digit (AC-1 is not AC-12).</summary>
    internal static bool HasId(string name, string number) =>
        number.Length > 0 && Regex.IsMatch(name, $@"(?<![A-Za-z0-9])AC[-_]?{number}(?![0-9])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <summary>The test's name without the target framework suffix and without theory arguments.</summary>
    private static string NameOf(string key)
    {
        var name = key;
        var bracket = name.LastIndexOf(" [", StringComparison.Ordinal);
        name = bracket > 0 ? name[..bracket] : name;
        var paren = name.IndexOf('(', StringComparison.Ordinal);
        return paren > 0 ? name[..paren] : name;
    }

    /// <summary>
    /// The class and the method of a test's full name (Namespace.Class.Method), without the namespace: a named test
    /// is matched on these only, so `Network` in a criterion does not match every test in a HealthChecks.Network namespace.
    /// </summary>
    internal static string[] ClassAndMethod(string key)
    {
        var parts = NameOf(key).Split('.', '+');
        return parts.Length <= 2 ? parts : parts[^2..];
    }

    /// <summary>
    /// The identifiers in backticks that can name a test: `ApiApprovalTests`, and each part of
    /// `ApiApprovalTests.public_api_should_not_change`. Paths and other text are left out.
    /// </summary>
    internal static HashSet<string> BacktickNames(string text) =>
    [
        .. Backticked().Matches(text).Select(m => m.Groups[1].Value)
            .Where(v => !v.Contains('/', StringComparison.Ordinal) && !v.Contains('\\', StringComparison.Ordinal))
            .SelectMany(v => v.Split('.'))
            .Where(v => Identifier().IsMatch(v)),
    ];

    private static string Shorten(string text) => text.Length > 120 ? text[..120] + "…" : text;

    [GeneratedRegex(@"AC-(\d+)")]
    private static partial Regex IdNumber();

    [GeneratedRegex(@"`([^`\s]+)`")]
    private static partial Regex Backticked();

    [GeneratedRegex(@"^[A-Za-z_][A-Za-z0-9_]*$")]
    private static partial Regex Identifier();
}
