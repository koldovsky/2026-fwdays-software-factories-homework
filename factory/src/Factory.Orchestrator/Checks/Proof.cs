using System.Globalization;

namespace Factory.Checks;

/// <summary>
/// Whether the change's tests prove it: tests that pass with the change and fail without it. The checks run the
/// head commit's test projects a second time, on the base commit's code with the change's test files copied in, and
/// compare each test. A test that passes both ways does not prove the change; it may still be a good test.
/// </summary>
public sealed class ProofReport
{
    /// <summary>"proved", "not_proved", or "not_measured" with <see cref="Reason"/>.</summary>
    public string State { get; set; } = ProofStates.NotMeasured;

    public string? Reason { get; set; }

    /// <summary>Tests that pass with the change and fail without it.</summary>
    public List<ProvingTest> Tests { get; set; } = [];

    /// <summary>Test projects that do not build without the change: their tests use what the change adds.</summary>
    public List<string> NeedTheChange { get; set; } = [];

    /// <summary>Tests that passed with the change and ran without it.</summary>
    public int Compared { get; set; }

    public string Summary => State switch
    {
        ProofStates.Proved when Tests.Count > 0 =>
            $"proved: {Count(Tests.Count, "test fails", "tests fail")} without the change and {(Tests.Count == 1 ? "passes" : "pass")} with it" +
            (NeedTheChange.Count > 0 ? $"; {Count(NeedTheChange.Count, "test project does", "test projects do")} not build without it" : ""),
        ProofStates.Proved => $"proved by build only: {Count(NeedTheChange.Count, "test project does", "test projects do")} not build without the change",
        ProofStates.NotProved => $"not proved: all {Compared} tests that pass with the change also pass without it",
        _ => $"proof not measured: {Reason}",
    };

    private static string Count(int n, string one, string many) => $"{n.ToString(CultureInfo.InvariantCulture)} {(n == 1 ? one : many)}";
}

public sealed record ProvingTest(string Project, string Test, string? Message);

public static class ProofStates
{
    public const string Proved = "proved";
    public const string NotProved = "not_proved";
    public const string NotMeasured = "not_measured";
}

/// <summary>The proof settings of a stack pack (stack.json, "proof").</summary>
public sealed class ProofConfig
{
    /// <summary>When true, a change that no test proves fails the checks, and the fixer is told to add such a test.</summary>
    public bool Require { get; set; }
}

public static class Proof
{
    /// <summary>
    /// Compares each project's tests with the change and without it. A project that is missing from
    /// <paramref name="without"/>, or maps to null, did not build without the change.
    /// </summary>
    public static ProofReport Compare(
        IReadOnlyDictionary<string, IReadOnlyList<TestOutcome>> with,
        IReadOnlyDictionary<string, IReadOnlyList<TestOutcome>?> without)
    {
        var report = new ProofReport();
        foreach (var (project, results) in with.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            if (without.GetValueOrDefault(project) is not { } before)
            {
                report.NeedTheChange.Add(project);
                continue;
            }
            var beforeByKey = before.GroupBy(r => r.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.ToList(), StringComparer.Ordinal);
            foreach (var passed in results.Where(r => r.Outcome == "Passed"))
            {
                if (!beforeByKey.TryGetValue(passed.Key, out var runs))
                {
                    continue;
                }
                report.Compared++;
                if (runs.FirstOrDefault(r => r.IsFailure) is { } failed)
                {
                    report.Tests.Add(new ProvingTest(project, passed.Key, failed.Message ?? failed.Outcome));
                }
            }
        }
        (report.State, report.Reason) = report switch
        {
            { Tests.Count: > 0 } or { NeedTheChange.Count: > 0 } => (ProofStates.Proved, null),
            { Compared: > 0 } => (ProofStates.NotProved, null),
            _ => (ProofStates.NotMeasured, "no test that passed with the change ran without it"),
        };
        return report;
    }
}
