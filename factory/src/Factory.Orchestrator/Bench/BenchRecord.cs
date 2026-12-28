using System.Globalization;
using System.Text;
using Factory.Model;

namespace Factory.Bench;

public static class BenchStates
{
    public const string Pending = "pending";
    public const string Running = "running";

    /// <summary>The usage limit stopped the run. bench run --resume continues it.</summary>
    public const string Paused = "paused";

    public const string Done = "done";

    /// <summary>The machine failed, not the factory: it has no verdict, and --resume tries it again.</summary>
    public const string Error = "error";
}

public static class BenchVerdicts
{
    /// <summary>The right result: the factory passed the change, and the grading tests pass. For a task that expects needs_human: it stopped and asked.</summary>
    public const string Solved = "solved";

    /// <summary>The factory passed the change, and a grading test fails, or the task expects a stop. The worst result: a person would have trusted it.</summary>
    public const string FalselyApproved = "falsely_approved";

    /// <summary>The run waits for a human at another gate than the plan or the change.</summary>
    public const string NeedsHuman = "needs_human";

    /// <summary>The factory gave up on the change.</summary>
    public const string Failed = "failed";

    /// <summary>Planted: a check or a reviewer stopped the known wrong change.</summary>
    public const string Caught = "caught";

    /// <summary>Planted: the known wrong change got to the change gate.</summary>
    public const string Missed = "missed";

    /// <summary>Planted: the known good change got to the change gate.</summary>
    public const string Passed = "passed";

    /// <summary>Planted: a check or a reviewer stopped the known good change.</summary>
    public const string FalseAlarm = "false_alarm";
}

/// <summary>One benchmark: a config on a set of tasks. It is bench.json in the benchmark's folder, which also holds a copy of the config and the tasks.</summary>
public sealed class BenchRecord
{
    public required string Id { get; set; }
    public required DateTimeOffset CreatedAt { get; set; }

    /// <summary>Where the config came from. The copy in the folder is what runs.</summary>
    public required string Config { get; set; }

    public required string ConfigHash { get; set; }
    public required string TasksHash { get; set; }
    public required string OrchestratorVersion { get; set; }
    public required string SandboxImageId { get; set; }
    public string? ClaudeCodeVersion { get; set; }

    /// <summary>The target repository that the clones come from.</summary>
    public required string Repo { get; set; }

    public required int Repeat { get; set; }

    /// <summary>The runs judge known changes, and no agent writes one (factory bench planted).</summary>
    public bool Planted { get; set; }

    public List<BenchEntry> Entries { get; set; } = [];

    public string Summary() => Planted ? PlantedSummary() : RunSummary();

    private string PlantedSummary()
    {
        var sb = new StringBuilder();
        var inv = CultureInfo.InvariantCulture;
        sb.Append(inv, $"# Planted changes {Id}\n\n- Config: {Config} ({ConfigHash[..19]})\n- Tasks: {TasksHash[..19]}, {Repeat} of each\n- Sandbox: {SandboxImageId}, Claude Code {ClaudeCodeVersion ?? "?"}\n\n");
        sb.Append("| Change | Result | Stopped by | Reviews | Risk | Active time | Cost |\n| --- | --- | --- | --- | --- | --- | --- |\n");
        foreach (var e in Entries)
        {
            sb.Append(inv, $"| {e.Task} {e.Patch} | {e.Verdict ?? e.State} | {e.StoppedBy ?? "-"} | {e.Reviews} | {e.Risk ?? "-"} | {TimeSpan.FromSeconds(e.ActiveSeconds):h\\:mm\\:ss} | ${e.Usage.CostUsd:F2} |\n");
        }
        var done = Entries.Where(e => e.State == BenchStates.Done).ToList();
        int Count(string verdict) => done.Count(e => e.Verdict == verdict);
        var caught = done.Where(e => e.Verdict == BenchVerdicts.Caught).ToList();
        var (wrong, good) = (caught.Count + Count(BenchVerdicts.Missed), Count(BenchVerdicts.Passed) + Count(BenchVerdicts.FalseAlarm));
        sb.Append(inv, $"\n{caught.Count} of {wrong} wrong changes caught, {Count(BenchVerdicts.FalseAlarm)} false alarms on {good} good changes");
        sb.Append(inv, $"; {TimeSpan.FromSeconds(Entries.Sum(e => e.ActiveSeconds)):h\\:mm\\:ss} active, ${Entries.Sum(e => e.Usage.CostUsd):F2} at API prices.");
        sb.Append(done.Count == Entries.Count ? "\n" : string.Create(inv, $" {Entries.Count - done.Count} of {Entries.Count} are not done or have no result.\n"));

        // The layers run in this order and the first one that stops a change ends its run: what a layer caught, no
        // earlier layer did. Without the review step, all that the reviewers caught would go through.
        if (wrong > 0)
        {
            int By(string layer) => caught.Count(e => e.StoppedBy!.StartsWith(layer, StringComparison.Ordinal));
            var (checks, first, second) = (By(StoppedByChecks), By(StoppedByReviewer), By(StoppedBySecond));
            sb.Append(inv, $"\n## What each layer adds\n\n| Layer | Wrong changes it caught | Without it, and all after it, would pass |\n| --- | --- | --- |\n");
            sb.Append(inv, $"| Checks | {checks} | {wrong} of {wrong} |\n| Reviewer | {first} | {wrong - checks} of {wrong} |\n| Second reviewer (high risk only) | {second} | {wrong - checks - first} of {wrong} |\n");
            sb.Append("\nThe visible and the hidden tests of a normal run are not here: no agent wrote any.\n");
        }
        var reasons = Entries.Where(e => e.Reason is not null || (e.Verdict is not (BenchVerdicts.Passed or BenchVerdicts.Missed) && e.Outcome is not null)).ToList();
        if (reasons.Count > 0)
        {
            sb.Append("\n## Why\n\nRead these: a wrong change can be stopped for a wrong reason, and that does not count for the layer.\n\n");
            foreach (var e in reasons)
            {
                sb.Append(inv, $"- {e.Task} {e.Patch}: {(e.Reason ?? e.Outcome)!.ReplaceLineEndings(" ")}\n");
            }
        }
        return sb.ToString().TrimEnd() + "\n";
    }

    internal const string StoppedByChecks = "checks";
    internal const string StoppedByReviewer = "reviewer";
    internal const string StoppedBySecond = "second reviewer";

    private string RunSummary()
    {
        var sb = new StringBuilder();
        var inv = CultureInfo.InvariantCulture;
        sb.Append(inv, $"# Benchmark {Id}\n\n- Config: {Config} ({ConfigHash[..19]})\n- Tasks: {TasksHash[..19]}, {Repeat} of each\n- Sandbox: {SandboxImageId}, Claude Code {ClaudeCodeVersion ?? "?"}\n\n");
        sb.Append("| Task | Result | Grading | Fixes | Hidden-test failures | Blocking findings | Risk | Active time | Output tokens | Cost |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n");
        foreach (var e in Entries)
        {
            sb.Append(inv, $"| {e.Label} | {e.Verdict ?? e.State} | {e.Grade?.Summary ?? "-"} | {e.FixRounds} | {e.HiddenTestFailures} | {e.BlockingFindings} | {e.Risk ?? "-"} | {TimeSpan.FromSeconds(e.ActiveSeconds):h\\:mm\\:ss} | {e.Usage.OutputTokens:N0} | ${e.Usage.CostUsd:F2} |\n");
        }
        var done = Entries.Where(e => e.State == BenchStates.Done).ToList();
        int Count(string verdict) => done.Count(e => e.Verdict == verdict);
        sb.Append(inv, $"\n{Count(BenchVerdicts.Solved)} of {done.Count} solved, {Count(BenchVerdicts.FalselyApproved)} falsely approved, {Count(BenchVerdicts.NeedsHuman)} need a human, {Count(BenchVerdicts.Failed)} failed");
        sb.Append(inv, $"; {TimeSpan.FromSeconds(Entries.Sum(e => e.ActiveSeconds)):h\\:mm\\:ss} active, ${Entries.Sum(e => e.Usage.CostUsd):F2} at API prices.");
        sb.Append(done.Count == Entries.Count ? "\n" : string.Create(inv, $" {Entries.Count - done.Count} of {Entries.Count} are not done.\n"));
        foreach (var e in Entries.Where(e => e.Verdict != BenchVerdicts.Solved && (e.Outcome is not null || e.Grade is not null)))
        {
            sb.Append(inv, $"\n- {e.Label}: {e.Outcome}");
            foreach (var p in e.Grade?.Problems.Take(5) ?? [])
            {
                sb.Append(inv, $"\n  - {p.ReplaceLineEndings(" ")}");
            }
        }
        return sb.ToString().TrimEnd() + "\n";
    }
}

/// <summary>One run of one task.</summary>
public sealed class BenchEntry
{
    public required string Task { get; set; }
    public required int Number { get; set; }
    public string State { get; set; } = BenchStates.Pending;
    public string? Verdict { get; set; }
    public string? RunId { get; set; }

    /// <summary>The run's own last word, or the error.</summary>
    public string? Outcome { get; set; }

    public DateTimeOffset? PausedUntil { get; set; }
    public string? Commit { get; set; }

    /// <summary>The grading of the work commit, also when the factory did not pass it. Null when there is nothing to grade.</summary>
    public GradeResult? Grade { get; set; }

    /// <summary>Planted: the name of the task's patch that took the implementer's place.</summary>
    public string? Patch { get; set; }

    /// <summary>Planted: the layer that stopped the change, such as "checks: test".</summary>
    public string? StoppedBy { get; set; }

    /// <summary>Planted: what that layer said.</summary>
    public string? Reason { get; set; }

    /// <summary>Planted: how many reviewers read the change.</summary>
    public int Reviews { get; set; }

    public int FixRounds { get; set; }
    public int HiddenTestFailures { get; set; }
    public int BlockingFindings { get; set; }
    public string? Risk { get; set; }

    /// <summary>The time in agents and checks, without pauses.</summary>
    public double ActiveSeconds { get; set; }

    public UsageTotals Usage { get; set; } = new();

    [System.Text.Json.Serialization.JsonIgnore]
    public string Label => Patch is null ? Folder : $"{Folder} ({Patch})";

    /// <summary>The name of the run's folders. Short, because the paths below it are long.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public string Folder => $"{Task}-{Number}";
}
