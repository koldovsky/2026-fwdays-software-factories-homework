using Factory.Config;
using Factory.Store;

namespace Factory.Checks;

/// <summary>Runs a stack's deterministic checks on one commit, and judges them against the base commit.</summary>
public interface IChecksRunner
{
    Task<ChecksReport> RunAsync(ChecksRequest request, IProgress<string>? progress, CancellationToken ct);
}

/// <param name="HeadBranch">A branch of the target repository that holds <paramref name="HeadCommit"/>.</param>
/// <param name="EvidenceDir">The folder for the check logs. The caller writes the report itself.</param>
/// <param name="Mode">See <see cref="ChecksModes"/>.</param>
/// <param name="Protected">The red state that the test-writer step recorded. The kept check holds the change to it.</param>
/// <param name="Released">Files that a human allowed in an answer at the fix gate. The kept check allows changes to a locked test file among them (its red tests must still pass), and the guard check allows its findings there.</param>
/// <param name="Criteria">The acceptance criteria of the run's approved spec, for the table of criteria and their tests.</param>
/// <param name="Holdout">The hidden tests that the holdout step recorded. The holdout check runs them on the head commit.</param>
/// <param name="HoldoutDir">The folder for the holdout check's evidence: outside <paramref name="EvidenceDir"/>, because agents read that folder.</param>
/// <param name="StrictPolicy">Every test project must follow the test policy at the head commit, also one that did not on the base commit: the run of factory conform.</param>
/// <param name="Name">A short unique name for containers, volumes and workspaces, for example "&lt;run-id&gt;-checks-1".</param>
public sealed record ChecksRequest(
    TargetRepo Repo,
    StackConfig Stack,
    string BaseBranch,
    string BaseCommit,
    string HeadBranch,
    string HeadCommit,
    string EvidenceDir,
    string Name,
    bool StrictPolicy = false,
    IReadOnlyList<Specs.AcceptanceCriterion>? Criteria = null,
    string Mode = ChecksModes.Full,
    RedReport? Protected = null,
    DecidedFiles? Decided = null,
    IReadOnlySet<string>? Released = null,
    RedReport? Holdout = null,
    string? HoldoutDir = null);

/// <summary>Files a human accepted at a gate, such as an ADR: the commit that added them, and path to git blob.</summary>
public sealed record DecidedFiles(string Commit, IReadOnlyDictionary<string, string> Files);

public static class ChecksModes
{
    /// <summary>All checks of a change: the checks step.</summary>
    public const string Full = "full";

    /// <summary>The test writer's commit: only test projects changed, and the tests fail on the code as it is.</summary>
    public const string Red = "red";

    /// <summary>
    /// The holdout writer's commit, against the test writer's: only new files in test projects, and the tests fail on
    /// the code as it is. The agents after it never see these tests.
    /// </summary>
    public const string Holdout = "holdout";
}

public static class CheckStates
{
    public const string Passed = "passed";
    public const string Failed = "failed";
    public const string Skipped = "skipped";
}

public static class ProjectStates
{
    public const string Passed = "passed";
    public const string Failed = "failed";

    /// <summary>It fails on the base commit too, so the change did not break it. Later checks leave it out.</summary>
    public const string BrokenAtBase = "broken_at_base";

    public const string Skipped = "skipped";
}

/// <summary>
/// The verification report of one checks attempt (principle 3.1): what was checked, on which commit,
/// and the evidence for each verdict. It is written to <c>checks.json</c> and its hash goes into the run history.
/// </summary>
public sealed class ChecksReport
{
    public int Schema { get; set; } = 1;
    public required string Stack { get; set; }
    public required string BaseCommit { get; set; }
    public required string HeadCommit { get; set; }
    public string State { get; set; } = CheckStates.Passed;
    public string? Outcome { get; set; }
    public List<string> ChangedFiles { get; set; } = [];

    /// <summary>Projects that own a changed file, and every project that depends on them, dependencies first.</summary>
    public List<string> AffectedProjects { get; set; } = [];

    /// <summary>True when a failure was compared with the same check on the base commit.</summary>
    public bool BaselineUsed { get; set; }

    /// <summary>What limits the evidence of these checks, for example an SDK that global.json rules out.</summary>
    public List<string> Warnings { get; set; } = [];

    /// <summary>Known vulnerabilities of the packages, at the head commit and at the base commit.</summary>
    public AuditReport Audit { get; set; } = new() { Reason = "the audit check did not run" };

    /// <summary>The coverage of the changed lines: a report, never a reason to fail.</summary>
    public CoverageReport Coverage { get; set; } = new() { Reason = "the test check did not run" };

    /// <summary>Whether the change's tests prove it: tests that pass with the change and fail without it.</summary>
    public ProofReport Proof { get; set; } = new() { Reason = "the proof check did not run" };

    /// <summary>Each acceptance criterion with its tests: proved, tested, failing or untested. Empty without a spec.</summary>
    public List<CriterionTrace> Criteria { get; set; } = [];

    /// <summary>Only in the red mode: the test writer's tests, and which of them fail on the code as it is.</summary>
    public RedReport? Red { get; set; }

    /// <summary>
    /// The hidden tests on the head commit. Agents read this report, so it holds no test code, names or paths: only
    /// how many tests of each criterion pass. The full results are in holdout.json, where only humans look.
    /// </summary>
    public HoldoutReport? Holdout { get; set; }

    public List<CheckResult> Checks { get; set; } = [];
}

public sealed class CheckResult
{
    public required string Name { get; set; }
    public string State { get; set; } = CheckStates.Skipped;
    public string? Summary { get; set; }
    public long DurationMs { get; set; }
    public List<ProjectResult> Projects { get; set; } = [];

    /// <summary>What made the check fail, or what it found before the change too. At most <see cref="MaxFindings"/>.</summary>
    public List<Finding> Findings { get; set; } = [];

    /// <summary>Log of a check that runs once for the whole change, relative to the attempt folder.</summary>
    public string? Log { get; set; }

    public const int MaxFindings = 200;

    /// <summary>Adds a finding once. A dependent project's build repeats its dependency's errors; they are one problem.</summary>
    public void AddFinding(Finding finding)
    {
        if (Findings.Count < MaxFindings && !Findings.Any(f => f.Rule == finding.Rule && f.File == finding.File && f.Line == finding.Line && f.Message == finding.Message))
        {
            Findings.Add(finding);
        }
    }
}

public sealed class ProjectResult
{
    public required string Project { get; set; }
    public required string State { get; set; }
    public int? ExitCode { get; set; }
    public string? Detail { get; set; }

    /// <summary>Relative to the attempt folder.</summary>
    public string? Log { get; set; }

    public string? BaseLog { get; set; }

    /// <summary>For a test project: how its results were read (see <see cref="TestResults"/>).</summary>
    public string? Results { get; set; }
}

/// <param name="IsNew">False when the same finding is there on the base commit, so the change did not cause it.</param>
public sealed record Finding(string Rule, string Message, string? File = null, int? Line = null, bool IsNew = true);

/// <summary>What the hidden tests say about the head commit, in the words an agent may read.</summary>
public sealed class HoldoutReport
{
    public string State { get; set; } = CheckStates.Skipped;
    public string? Summary { get; set; }

    /// <summary>Each acceptance criterion with hidden tests, and how many of them pass and fail.</summary>
    public List<HoldoutCriterion> Criteria { get; set; } = [];

    /// <summary>The hash of holdout.json in the holdout folder: the test names, outcomes, messages and logs.</summary>
    public string? EvidenceHash { get; set; }
}

public sealed record HoldoutCriterion(string Id, int Passed, int Failed);

/// <summary>The full results of the hidden tests on one commit: for humans and for factory verify, never for agents.</summary>
public sealed class HoldoutEvidence
{
    public required string HeadCommit { get; set; }
    public required string HoldoutCommit { get; set; }

    /// <summary>The hidden test files that a human dropped at the fix gate: they did not run.</summary>
    public List<string> Dropped { get; set; } = [];

    public List<HoldoutResult> Tests { get; set; } = [];
    public List<ProjectResult> Projects { get; set; } = [];
    public List<Finding> Findings { get; set; } = [];
}

/// <param name="Criterion">The ID of the criterion in the test's name, or null.</param>
public sealed record HoldoutResult(string Project, string Test, string? Criterion, string Outcome, string? Message);
