using System.Globalization;
using System.Text;

namespace Factory.Bench;

/// <summary>Two benchmarks side by side. It reports what was measured, and how little a few runs prove; it does not pick a winner.</summary>
public static class BenchCompare
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <param name="changedConfig">The config files that differ between the two.</param>
    public static string Render(BenchRecord a, BenchRecord b, IReadOnlyList<string> changedConfig)
    {
        if (a.Planted || b.Planted)
        {
            throw new FactoryException("bench compare is for benchmarks of bench run. Read the summaries of planted changes side by side.");
        }
        if (a.TasksHash != b.TasksHash)
        {
            throw new FactoryException($"{a.Id} and {b.Id} used different versions of the tasks. Their results cannot be compared.");
        }
        var doneA = Done(a);
        var doneB = Done(b);
        var tasks = doneA.Select(e => e.Task).Intersect(doneB.Select(e => e.Task)).Order(StringComparer.Ordinal).ToList();
        if (tasks.Count == 0)
        {
            throw new FactoryException($"{a.Id} and {b.Id} have no finished task in common.");
        }
        // Only the common tasks count, in every number.
        doneA = [.. doneA.Where(e => tasks.Contains(e.Task))];
        doneB = [.. doneB.Where(e => tasks.Contains(e.Task))];

        var sb = new StringBuilder();
        sb.Append(Inv, $"# {a.Id} (A) and {b.Id} (B)\n\n");
        sb.Append(a.ConfigHash == b.ConfigHash
            ? "- Config: the same. Every difference below is chance, or comes from what is named next.\n"
            : $"- Config files that differ: {string.Join(", ", changedConfig)}\n");
        Differs("Sandbox", a.SandboxImageId, b.SandboxImageId);
        Differs("Claude Code", a.ClaudeCodeVersion, b.ClaudeCodeVersion);
        Differs("Orchestrator", a.OrchestratorVersion, b.OrchestratorVersion);
        var left = a.Entries.Concat(b.Entries).Where(e => e.State != BenchStates.Done || !tasks.Contains(e.Task)).ToList();
        if (left.Count > 0)
        {
            sb.Append(Inv, $"- Not counted: {left.Count} runs that are not done, or whose task the other one did not finish.\n");
        }

        sb.Append("\n| Task | Solved A | Solved B | Cost A | Cost B | Time A | Time B |\n| --- | --- | --- | --- | --- | --- | --- |\n");
        foreach (var task in tasks)
        {
            var (x, y) = (doneA.Where(e => e.Task == task).ToList(), doneB.Where(e => e.Task == task).ToList());
            sb.Append(Inv, $"| {task} | {Solved(x)} | {Solved(y)} | {Cost(x)} | {Cost(y)} | {Time(x.Average(e => e.ActiveSeconds))} | {Time(y.Average(e => e.ActiveSeconds))} |\n");
        }

        sb.Append("\n| | A | B |\n| --- | --- | --- |\n");
        Row("Solved", Solved);
        Row("Falsely approved", r => Count(r, BenchVerdicts.FalselyApproved));
        Row("Needs a human", r => Count(r, BenchVerdicts.NeedsHuman));
        Row("Failed", r => Count(r, BenchVerdicts.Failed));
        Row("Fixes per run", r => r.Average(e => e.FixRounds).ToString("F1", Inv));
        Row("Hidden-test failures per run", r => r.Average(e => e.HiddenTestFailures).ToString("F1", Inv));
        Row("Blocking findings per run", r => r.Average(e => e.BlockingFindings).ToString("F1", Inv));
        // Each task once, by its average: more runs of a cheap task do not make a config look cheap.
        var (costA, costB) = (Each(doneA, e => (double)e.Usage.CostUsd), Each(doneB, e => (double)e.Usage.CostUsd));
        var (timeA, timeB) = (Each(doneA, e => e.ActiveSeconds), Each(doneB, e => e.ActiveSeconds));
        var (outA, outB) = (Each(doneA, e => e.Usage.OutputTokens), Each(doneB, e => e.Usage.OutputTokens));
        sb.Append(Inv, $"| Cost, each task once | ${costA:F2} | ${costB:F2}{Change(costA, costB)} |\n");
        sb.Append(Inv, $"| Active time, each task once | {Time(timeA)} | {Time(timeB)}{Change(timeA, timeB)} |\n");
        sb.Append(Inv, $"| Output tokens, each task once | {outA:N0} | {outB:N0}{Change(outA, outB)} |\n");

        sb.Append(Inv, $"\nHow sure this is: from these runs alone, the true share of solved runs is likely (95%) {Range(doneA)} for A and {Range(doneB)} for B.");
        if (tasks.Any(t => doneA.Count(e => e.Task == t) == 1 || doneB.Count(e => e.Task == t) == 1))
        {
            sb.Append(" Some tasks ran only once: their cost and time can differ by chance. Use --repeat 3 or more before a decision.");
        }
        return sb.Append('\n').ToString();

        void Differs(string what, string? x, string? y)
        {
            if (x != y)
            {
                sb.Append(Inv, $"- {what} differs too: {x ?? "?"} and {y ?? "?"}. The benchmark cannot tell its effect from the config's.\n");
            }
        }

        void Row(string name, Func<List<BenchEntry>, string> value) => sb.Append(Inv, $"| {name} | {value(doneA)} | {value(doneB)} |\n");
    }

    private static List<BenchEntry> Done(BenchRecord r) => [.. r.Entries.Where(e => e.State == BenchStates.Done)];

    private static string Count(List<BenchEntry> runs, string verdict) => runs.Count(e => e.Verdict == verdict).ToString(Inv);

    private static string Solved(List<BenchEntry> runs) => $"{Count(runs, BenchVerdicts.Solved)} of {runs.Count}";

    private static double Each(List<BenchEntry> runs, Func<BenchEntry, double> value) => runs.GroupBy(e => e.Task).Sum(g => g.Average(value));

    private static string Cost(List<BenchEntry> runs)
    {
        var (min, max) = (runs.Min(e => e.Usage.CostUsd), runs.Max(e => e.Usage.CostUsd));
        return string.Create(Inv, $"${runs.Average(e => e.Usage.CostUsd):F2}") + (runs.Count > 1 ? string.Create(Inv, $" ({min:F2} to {max:F2})") : "");
    }

    private static string Time(double seconds) => TimeSpan.FromSeconds(Math.Round(seconds)).ToString(@"h\:mm\:ss", Inv);

    private static string Change(double a, double b) => a > 0 ? string.Create(Inv, $" ({(b - a) / a * 100:+0;-0;0}%)") : "";

    private static string Range(List<BenchEntry> runs)
    {
        var (low, high) = Wilson(runs.Count(e => e.Verdict == BenchVerdicts.Solved), runs.Count);
        return string.Create(Inv, $"{low * 100:F0}% to {high * 100:F0}%");
    }

    /// <summary>The Wilson 95% interval of a share: it stays honest for few runs, and for all or none solved.</summary>
    internal static (double Low, double High) Wilson(int hits, int n)
    {
        const double Z = 1.96;
        var p = (double)hits / n;
        var center = (p + (Z * Z / (2 * n))) / (1 + (Z * Z / n));
        var half = Z * Math.Sqrt((p * (1 - p) / n) + (Z * Z / (4.0 * n * n))) / (1 + (Z * Z / n));
        return (Math.Max(0, center - half), Math.Min(1, center + half));
    }

    /// <summary>The files that are in only one of two folders, or have other bytes.</summary>
    public static IReadOnlyList<string> ChangedFiles(string a, string b)
    {
        var (x, y) = (Hashes(a), Hashes(b));
        return [.. x.Keys.Union(y.Keys).Where(f => x.GetValueOrDefault(f) != y.GetValueOrDefault(f)).Order(StringComparer.Ordinal)];

        static Dictionary<string, string> Hashes(string folder) => Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories)
            .ToDictionary(f => Path.GetRelativePath(folder, f).Replace('\\', '/'), Hashing.Sha256File, StringComparer.Ordinal);
    }
}
