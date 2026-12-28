namespace Factory.Model;

public static class RunStates
{
    public const string Queued = "queued";
    public const string Running = "running";
    public const string WaitingForHuman = "waiting_for_human";

    /// <summary>The subscription's usage limit stopped an agent. factory resume continues the run after it resets.</summary>
    public const string PausedQuota = "paused_quota";

    public const string Succeeded = "succeeded";
    public const string Failed = "failed";
    public const string Cancelled = "cancelled";

    public static bool IsFinal(string state) => state is Succeeded or Failed or Cancelled;
}

public static class StepStates
{
    public const string Pending = "pending";
    public const string Running = "running";
    public const string Succeeded = "succeeded";
    public const string Failed = "failed";
    public const string Cancelled = "cancelled";

    /// <summary>The step's work is done, and its gate waits for a human decision.</summary>
    public const string WaitingForHuman = "waiting_for_human";

    /// <summary>The usage limit stopped the attempt. The step runs again when the run resumes.</summary>
    public const string PausedQuota = "paused_quota";

    /// <summary>For an attempt only: its orchestrator stopped while it ran, and another one took the run over.</summary>
    public const string Abandoned = "abandoned";
}

/// <summary>
/// The gates of a run: an ADR when the request raises an architecture question, then the spec; the plan, when the
/// run is high risk; a fixer's question, when the fixer finds that no allowed change fixes the checks; the review,
/// when blocking findings remain; and the change itself, the work commit, when the run is medium or high risk.
/// </summary>
public static class Gates
{
    public const string Adr = "adr";
    public const string Spec = "spec";
    public const string Plan = "plan";
    public const string Fix = "fix";
    public const string Review = "review";
    public const string Change = "change";
}

/// <summary>A human decision at a gate, bound to the hash of what the human saw.</summary>
public sealed class GateDecision
{
    public const string Approved = "approved";
    public const string Rejected = "rejected";

    /// <summary>The human answered a fixer's question: <see cref="Reason"/> holds the answer.</summary>
    public const string Answered = "answered";

    public required string Gate { get; set; }
    public required string Decision { get; set; }

    /// <summary>The hash of the decided artifact: spec.md for the spec gate, adr.md for the ADR gate, question.md for the fix gate.</summary>
    public required string Hash { get; set; }

    public string? Reason { get; set; }

    /// <summary>For an answer at the fix gate: the test writer's files that the human let the fixer change.</summary>
    public List<string>? Allowed { get; set; }

    /// <summary>For a decision at the change gate: the work commit that the human decided on.</summary>
    public string? Commit { get; set; }

    /// <summary>"human" for factory approve, reject and answer, "submitter" for a spec given with submit --spec.</summary>
    public required string By { get; set; }

    /// <summary>The benchmark approves the plan of its own runs. The verifier accepts it for no other gate and no other run.</summary>
    public const string ByBenchmark = "benchmark";

    public required DateTimeOffset At { get; set; }
}

/// <summary>An accepted ADR: the file the orchestrator committed to the work branch, and the files no later step may change.</summary>
public sealed class AdrRecord
{
    public required int Number { get; set; }
    public required string Path { get; set; }
    public required string Title { get; set; }

    /// <summary>The hash of the approved adr.md draft.</summary>
    public required string DraftHash { get; set; }

    /// <summary>The work-branch commit that added the ADR.</summary>
    public required string Commit { get; set; }

    /// <summary>Path to git blob of every file of that commit: the new ADR, and the earlier ADRs it marked as superseded.</summary>
    public Dictionary<string, string> Files { get; set; } = [];
}

/// <summary>The content of <c>runs/&lt;run-id&gt;/run.json</c>: where the run stands, what it was pinned to, and its hash-chained history.</summary>
public sealed class RunRecord
{
    public int Schema { get; set; } = 1;
    public required string Id { get; set; }
    public required string State { get; set; }
    public required string Request { get; set; }
    public required string RequestHash { get; set; }

    /// <summary>When a <see cref="RunStates.PausedQuota"/> run's usage limit resets, if Claude Code said.</summary>
    public DateTimeOffset? PausedUntil { get; set; }

    /// <summary>Null for a run of a request; "conform" for the run that factory conform starts.</summary>
    public string? Purpose { get; set; }

    /// <summary>The hash of stack.json: the stack survey of the base commit, made when the run was created.</summary>
    public string? StackSurveyHash { get; set; }

    /// <summary>The hash of spec.md: the draft that waits at the spec gate, and after approval the approved spec.</summary>
    public string? SpecHash { get; set; }

    /// <summary>The hash of adr.md: the latest ADR draft of the spec writer, when the request raised an architecture question.</summary>
    public string? AdrHash { get; set; }

    /// <summary>The ADR that the human accepted, as it landed on the work branch. At most one per run.</summary>
    public AdrRecord? Adr { get; set; }

    /// <summary>The hash of the latest fixer question: the fixer made no change and asked the human.</summary>
    public string? QuestionHash { get; set; }

    /// <summary>The run-folder path of that question, in the fixer attempt's folder.</summary>
    public string? QuestionFile { get; set; }

    /// <summary>The hash of the latest review that waits for the human: blocking findings after the last review round, or that the fixer did not change code for.</summary>
    public string? ReviewHash { get; set; }

    /// <summary>The run-folder path of that review gate file, in the review attempt's folder.</summary>
    public string? ReviewFile { get; set; }

    /// <summary>The hash of plan.md: the planner's latest plan.</summary>
    public string? PlanHash { get; set; }

    /// <summary>Whether that plan waits for the human: the run is high risk before coding.</summary>
    public bool PlanGated { get; set; }

    /// <summary>The hash of the latest change gate file: the work commit waits for the human's approval.</summary>
    public string? ChangeHash { get; set; }

    /// <summary>The run-folder path of that change gate file.</summary>
    public string? ChangeFile { get; set; }

    /// <summary>The risk of the run: the static rating of the spec, the planner's level, and the rating of the change.</summary>
    public RiskRecord? Risk { get; set; }

    /// <summary>Every human decision at a gate, in order.</summary>
    public List<GateDecision> Decisions { get; set; } = [];

    /// <summary>Earlier runs with the same request hash, when this run was started with --force over them.</summary>
    public List<string>? DuplicateOf { get; set; }

    public required DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public required RunPins Pins { get; set; }
    public required string WorkBranch { get; set; }
    public string? WorkCommit { get; set; }

    /// <summary>The branch of the hidden tests, from the test writer's commit; no agent after the holdout writer clones it.</summary>
    public string? HoldoutBranch { get; set; }

    /// <summary>The holdout writer's latest commit on <see cref="HoldoutBranch"/>.</summary>
    public string? HoldoutCommit { get; set; }
    public string? Outcome { get; set; }
    public List<StepRecord> Steps { get; set; } = [];
    public UsageTotals Usage { get; set; } = new();
    public List<HistoryEntry> History { get; set; } = [];

    public StepRecord? CurrentStep =>
        Steps.FirstOrDefault(s => s.State is StepStates.Running or StepStates.WaitingForHuman)
        ?? Steps.LastOrDefault(s => s.State != StepStates.Pending)
        ?? Steps.FirstOrDefault();
}

/// <summary>Everything a run depends on, so two runs can be compared fairly.</summary>
public sealed class RunPins
{
    public required string OrchestratorVersion { get; set; }
    public required string Pipeline { get; set; }
    public required int PipelineVersion { get; set; }
    public required string PipelineHash { get; set; }
    public Dictionary<string, AgentPin> Agents { get; set; } = [];

    /// <summary>The stack packs whose checks the pipeline runs.</summary>
    public Dictionary<string, StackPin>? Stacks { get; set; }

    /// <summary>The risk rules, when the pipeline has a plan step or a change gate.</summary>
    public RiskPin? Risk { get; set; }

    public required string SandboxImage { get; set; }
    public string? SandboxImageId { get; set; }
    public string? ClaudeCodeVersion { get; set; }

    /// <summary>The Docker network of the agent containers.</summary>
    public string? SandboxNetwork { get; set; }

    /// <summary>The egress proxy image, when the network goes through it.</summary>
    public string? EgressImageId { get; set; }

    /// <summary>SHA-256 of the allowlist the egress proxy enforced.</summary>
    public string? EgressAllowlistHash { get; set; }

    public required string Repo { get; set; }
    public required string BaseBranch { get; set; }
    public required string BaseCommit { get; set; }
}

/// <summary>
/// The risk of a run. Before coding it is the higher of the static rating of the spec and the planner's level. After
/// each passing checks run, the static rules rate the change itself. The run's level is the higher of the two: the
/// change rating can raise it above the plan, and nothing lowers it below the plan.
/// </summary>
public sealed class RiskRecord
{
    /// <summary>The level that the static rules give the approved spec, and the hash of risk/spec.json.</summary>
    public required string Spec { get; set; }

    public required string SpecHash { get; set; }

    /// <summary>The level in the planner's latest valid plan.</summary>
    public string? Planner { get; set; }

    /// <summary>The level before coding: the higher of <see cref="Spec"/> and <see cref="Planner"/>.</summary>
    public string? Planned { get; set; }

    /// <summary>The level of the latest change rating, and the commit it rated.</summary>
    public string? Change { get; set; }

    public string? ChangeCommit { get; set; }

    /// <summary>The run's level now.</summary>
    public string Level => Factory.Risk.RiskLevels.Max(Planned ?? Spec, Change ?? Factory.Risk.RiskLevels.Low);
}

/// <summary>The static risk rules a run is rated with: the factory's, and the repository's own when it has them.</summary>
public sealed class RiskPin
{
    public required int Version { get; set; }
    public required string Hash { get; set; }

    /// <summary>The hash of the repository's .factory/risk.json at the base commit.</summary>
    public string? RepoHash { get; set; }
}

public sealed class AgentPin
{
    public required int Version { get; set; }
    public required string Model { get; set; }
    public required string Effort { get; set; }
    public required string ConfigHash { get; set; }

    /// <summary>The role's skills and the hash of each SKILL.md.</summary>
    public Dictionary<string, string>? Skills { get; set; }
}

public sealed class StackPin
{
    public required int Version { get; set; }
    public required string ConfigHash { get; set; }
}

public sealed class StepRecord
{
    public required int Index { get; set; }
    public required string Name { get; set; }

    /// <summary>The agent that runs the step; null for a checks step.</summary>
    public string? Agent { get; set; }

    /// <summary>The stack pack whose checks the step runs; null for an agent step.</summary>
    public string? Checks { get; set; }

    /// <summary>For a checks step: the agent that fixes failed checks, and how many fix attempts it gets.</summary>
    public string? FixAgent { get; set; }

    public int MaxFixes { get; set; }

    /// <summary>The human gate after the step, for example "spec"; null when there is none.</summary>
    public string? Gate { get; set; }

    /// <summary>For a test-writer step: the stack pack whose red check judges it.</summary>
    public string? Red { get; set; }

    /// <summary>For the holdout writer's step: its tests are hidden from every later agent.</summary>
    public bool Holdout { get; set; }

    /// <summary>For a review step: the checks step that runs again after a fix for review findings.</summary>
    public string? Review { get; set; }

    /// <summary>For a review step: the model of a second reviewer on a high-risk run.</summary>
    public string? SecondOpinion { get; set; }

    /// <summary>For the plan step: the planner rates the risk and plans the change before coding.</summary>
    public bool Plan { get; set; }

    public string State { get; set; } = StepStates.Pending;
    public List<AttemptRecord> Attempts { get; set; } = [];

    public string FolderName => $"{Index:D2}-{Name}";
}

public sealed class AttemptRecord
{
    public required int Number { get; set; }
    public required string State { get; set; }
    public required string Folder { get; set; }

    /// <summary>The role that ran an agent attempt. A fix attempt of the implement step names the fixer here.</summary>
    public string? Agent { get; set; }

    public required DateTimeOffset StartedAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    public int? ExitCode { get; set; }
    public string? StopReason { get; set; }
    public string? Outcome { get; set; }
    public int EventCount { get; set; }
    public string? EventsHash { get; set; }

    /// <summary>For a checks attempt: the hash of its checks.json, the verification report.</summary>
    public string? ReportHash { get; set; }

    /// <summary>For a fix attempt after the human answered a fixer question: the hash of that question.</summary>
    public string? Answers { get; set; }

    /// <summary>For a review attempt with a valid report: the hash of its review.json.</summary>
    public string? ReviewHash { get; set; }

    /// <summary>For a fix attempt that fixes review findings: the hash of the review.json it fixes.</summary>
    public string? Reviews { get; set; }

    /// <summary>For a passing checks attempt: the risk rating of its commit (risk.json) and its level.</summary>
    public string? RiskHash { get; set; }

    public string? Risk { get; set; }

    /// <summary>The model and effort of an agent attempt, when the risk changed them from the agent's config.</summary>
    public string? Model { get; set; }

    public string? Effort { get; set; }

    public string? Commit { get; set; }
    public UsageTotals Usage { get; set; } = new();
}

public sealed class UsageTotals
{
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
    public long CacheReadTokens { get; set; }
    public long CacheCreationTokens { get; set; }
    public decimal CostUsd { get; set; }
    public int Turns { get; set; }
    public long DurationMs { get; set; }

    public void Add(UsageTotals other)
    {
        InputTokens += other.InputTokens;
        OutputTokens += other.OutputTokens;
        CacheReadTokens += other.CacheReadTokens;
        CacheCreationTokens += other.CacheCreationTokens;
        CostUsd += other.CostUsd;
        Turns += other.Turns;
        DurationMs += other.DurationMs;
    }
}

/// <summary>One entry of the run's history. Each entry carries the hash of the one before it.</summary>
public sealed class HistoryEntry
{
    public required int Seq { get; set; }
    public required string At { get; set; }
    public required string Type { get; set; }
    public SortedDictionary<string, string> Data { get; set; } = new(StringComparer.Ordinal);
    public required string Prev { get; set; }
    public string Hash { get; set; } = "";
}

/// <summary>The content of <c>lock.json</c>: which orchestrator drives the run, and until when.</summary>
public sealed class LockRecord
{
    public const string Held = "held";
    public const string Released = "released";

    public required string Owner { get; set; }
    public required string State { get; set; }
    public required DateTimeOffset AcquiredAt { get; set; }
    public DateTimeOffset LeaseExpiresAt { get; set; }
    public DateTimeOffset? ReleasedAt { get; set; }

    public bool IsLive(DateTimeOffset now) => State == Held && LeaseExpiresAt > now;
}

/// <summary>The content of <c>process.json</c> in an attempt folder.</summary>
public sealed class ProcessRecord
{
    public required IReadOnlyList<string> Command { get; set; }
    public required int ExitCode { get; set; }
    public required DateTimeOffset StartedAt { get; set; }
    public required DateTimeOffset EndedAt { get; set; }
    public long DurationMs { get; set; }
    public string? StopReason { get; set; }
    public Dictionary<string, string> Versions { get; set; } = [];
}

public static class RunPurposes
{
    /// <summary>The run makes the repository follow the test policy (factory conform).</summary>
    public const string Conform = "conform";

    /// <summary>The run measures the factory on a benchmark task, in a clone of its own (factory bench run).</summary>
    public const string Benchmark = "benchmark";
}
