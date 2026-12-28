using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Factory.Agents;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;
using Factory.Workspaces;

namespace Factory;

/// <summary>
/// Drives runs. It holds no state of its own: everything it knows is in the run store,
/// and it commits after every agent turn and at every state change.
/// </summary>
public sealed class Orchestrator(
    RunStore store,
    ConfigCatalog catalog,
    IAgentRunner runner,
    Redactor redactor,
    IProgress<string>? progress = null,
    IChecksRunner? checks = null)
{
    public static readonly TimeSpan LeaseDuration = TimeSpan.FromMinutes(2);
    public static readonly TimeSpan HeartbeatInterval = TimeSpan.FromSeconds(30);

    public string InstanceId { get; } =
        $"{Environment.MachineName}/{Environment.ProcessId}/{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(3))}";

    public string PipelineName { get; init; } = "default";

    private TargetRepo Repo => store.Repo;

    /// <summary>Creates a run for the request and drives it to the end. The returned record is the final state.</summary>
    public Task<RunRecord> SubmitAsync(string request, CancellationToken ct) => SubmitAsync(request, force: false, ct);

    /// <summary>
    /// Creates a run for a short request. With a spec gate in the pipeline, the run stops in
    /// <see cref="RunStates.WaitingForHuman"/> after the spec writer; <see cref="ApproveAsync"/> continues it.
    /// </summary>
    /// <param name="force">Start the run even when an earlier run had the same request. A live run still blocks it.</param>
    public Task<RunRecord> SubmitAsync(string request, bool force, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request))
        {
            throw new FactoryException("The request is empty.");
        }
        return SubmitCoreAsync(request.Trim(), null, force, purpose: null, ct);
    }

    /// <summary>
    /// Creates a run from a spec that the human wrote. The validator checks it before anything starts; submitting
    /// it is the approval, so the run skips the spec writer and does not wait at the spec gate.
    /// </summary>
    public Task<RunRecord> SubmitSpecAsync(string specText, bool force, CancellationToken ct)
    {
        var spec = SpecDocument.Parse(specText);
        if (!spec.IsValid)
        {
            throw new FactoryException("The spec is not valid. Nothing was started.\n- " + string.Join("\n- ", spec.Errors));
        }
        return SubmitCoreAsync(spec.Text, spec, force, purpose: null, ct);
    }

    /// <summary>The file, in a clone's factory folder, that says that the clone is for a benchmark only.</summary>
    public const string BenchmarkMarker = "benchmark-clone";

    private bool IsBenchmarkClone => File.Exists(Path.Combine(Repo.FactoryDir, BenchmarkMarker));

    /// <summary>
    /// Creates a benchmark run from a task's fixed spec. Only in a clone that the benchmark made for itself: the
    /// benchmark may approve the plan of such a run (<see cref="ApproveBenchmarkPlanAsync"/>), and no other run's.
    /// </summary>
    public Task<RunRecord> SubmitBenchmarkAsync(string specText, CancellationToken ct)
    {
        if (!IsBenchmarkClone)
        {
            throw new FactoryException($"{Repo.Root} is not a clone of the benchmark. A benchmark run starts only in one.");
        }
        var spec = SpecDocument.Parse(specText);
        if (!spec.IsValid)
        {
            throw new FactoryException("The spec is not valid. Nothing was started.\n- " + string.Join("\n- ", spec.Errors));
        }
        return SubmitCoreAsync(spec.Text, spec, force: false, RunPurposes.Benchmark, ct);
    }

    /// <summary>Approves the plan that a benchmark run waits on, and records "benchmark" as the one who approved. No other gate and no other run.</summary>
    public Task<RunRecord> ApproveBenchmarkPlanAsync(string runId, CancellationToken ct)
    {
        var (run, _) = LoadWaiting(runId);
        var (gate, _, hash) = WaitingDraft(run);
        if (!IsBenchmarkClone || run.Purpose != RunPurposes.Benchmark || gate != Gates.Plan)
        {
            throw new FactoryException($"Run {run.Id}: only the plan of a benchmark run, in a clone of the benchmark, needs no human. This is the {GateName(gate)} of a {run.Purpose ?? "normal"} run.");
        }
        return ApproveCoreAsync(runId, hash!["sha256:".Length..], repin: false, GateDecision.ByBenchmark, ct);
    }

    /// <summary>
    /// Starts the run that makes the repository follow the test policy: the factory writes its spec from the stack
    /// survey, and the command is the human's approval of it. The run may start on a repository that breaks the
    /// policy, and its conformance check holds it to the whole policy.
    /// </summary>
    public async Task<RunRecord> ConformAsync(CancellationToken ct)
    {
        var pipeline = catalog.Pipeline(PipelineName);
        if (!pipeline.Steps.Any(s => s.Checks == "dotnet"))
        {
            throw new FactoryException($"Pipeline '{pipeline.Name}' has no dotnet checks step, so it has no test policy.");
        }
        var stack = catalog.Stack("dotnet");
        if (!stack.TestPolicy.IsOn)
        {
            throw new FactoryException("The test policy is off in the dotnet stack pack.");
        }
        var (_, baseCommit) = await Repo.HeadAsync().ConfigureAwait(false);
        var survey = await StackSurvey.ReadAsync(Repo.Root, baseCommit, stack, ct).ConfigureAwait(false);
        if (survey.Violations.Count == 0)
        {
            throw new FactoryException(survey.TestProjects.Count == 1
                ? "The test project follows the test policy. Nothing to do."
                : $"All {survey.TestProjects.Count} test projects follow the test policy. Nothing to do.");
        }
        if (!survey.Violations.Any(v => v.Fixable))
        {
            throw new FactoryException("Adding packages does not fix these test projects; they use another test framework. Moving them to xUnit is a task of its own: submit it.\n  "
                + string.Join("\n  ", survey.Violations));
        }
        var spec = SpecDocument.Parse(TestPolicy.ConformSpec(survey, stack.TestPolicy));
        if (!spec.IsValid)
        {
            throw new InvalidOperationException("The conform spec is not valid: " + string.Join("; ", spec.Errors));
        }
        return await SubmitCoreAsync(spec.Text, spec, force: false, purpose: RunPurposes.Conform, ct).ConfigureAwait(false);
    }

    private async Task<RunRecord> SubmitCoreAsync(string request, SpecDocument? spec, bool force, string? purpose, CancellationToken ct)
    {
        var duplicates = CheckDuplicates(request, force);
        RefuseFullQueue();
        var run = await CreateRunAsync(request, duplicates, spec, purpose, ct).ConfigureAwait(false);
        progress?.Report($"run {run.Id} queued");
        await DriveAsync(run, ct).ConfigureAwait(false);
        return run;
    }

    /// <summary>
    /// Approves the draft that waits at the gate, and drives the rest of the run. The approval is bound to the draft's
    /// hash: <paramref name="hash"/> must be a prefix of it, so the human approves what they read. An approved ADR is
    /// committed to the work branch, and the spec writer then writes the spec within it; an approved spec starts the work.
    /// </summary>
    public Task<RunRecord> ApproveAsync(string runId, string hash, CancellationToken ct) => ApproveAsync(runId, hash, repin: false, ct);

    /// <param name="repin">Continue on the current configs and sandbox when they differ from the run's pins, and record that.</param>
    public Task<RunRecord> ApproveAsync(string runId, string hash, bool repin, CancellationToken ct) => ApproveCoreAsync(runId, hash, repin, "human", ct);

    private async Task<RunRecord> ApproveCoreAsync(string runId, string hash, bool repin, string by, CancellationToken ct)
    {
        var (run, step) = LoadWaiting(runId);
        var (gate, file, _) = WaitingDraft(run);
        RefuseFixGate(run, gate, "approve");
        var draftHash = DraftHash(run, gate, file);
        if (gate == Gates.Change)
        {
            await MatchCommitAsync(run, hash).ConfigureAwait(false);
        }
        else
        {
            MatchHash(run, gate, draftHash, hash);
            await CheckPinsAsync(run, repin, ct).ConfigureAwait(false);
        }
        RefuseBrokenEvidence(run);

        // The change gate is the last step: no agent and no check runs after it, so it needs no credentials, sandbox or pins.
        if (gate == Gates.Change)
        {
            // The human approves exactly this commit. A later commit of the work branch would need a new approval.
            var commit = run.WorkCommit!;
            run.Decisions.Add(new GateDecision { Gate = Gates.Change, Decision = GateDecision.Approved, Hash = draftHash, Commit = commit, By = "human", At = DateTimeOffset.UtcNow });
            HashChain.Append(run.History, "change.approved", new Dictionary<string, string?> { ["step"] = step.Name, ["gateHash"] = draftHash, ["commit"] = commit, ["by"] = "human" });
            step.State = StepStates.Succeeded;
            await AcquireAsync(run, $"change {commit[..12]} approved").ConfigureAwait(false);
            progress?.Report($"run {run.Id}: commit {commit[..12]} approved");
            await DriveAsync(run, ct).ConfigureAwait(false);
            return run;
        }
        if (gate == Gates.Plan)
        {
            run.Decisions.Add(new GateDecision { Gate = Gates.Plan, Decision = GateDecision.Approved, Hash = draftHash, By = by, At = DateTimeOffset.UtcNow });
            HashChain.Append(run.History, "plan.approved", new Dictionary<string, string?> { ["step"] = step.Name, ["planHash"] = draftHash, ["by"] = by });
            step.State = StepStates.Succeeded;
            await AcquireAsync(run, "plan approved").ConfigureAwait(false);
            progress?.Report($"run {run.Id}: plan {draftHash[..19]} approved; the test writer starts");
            await DriveAsync(run, ct).ConfigureAwait(false);
            return run;
        }
        if (gate == Gates.Review)
        {
            // The human accepts the change with the findings that the fixer did not fix. The summary lists them.
            run.Decisions.Add(new GateDecision { Gate = Gates.Review, Decision = GateDecision.Approved, Hash = draftHash, By = "human", At = DateTimeOffset.UtcNow });
            HashChain.Append(run.History, "review.approved", new Dictionary<string, string?> { ["step"] = step.Name, ["gateHash"] = draftHash, ["by"] = "human" });
            step.State = StepStates.Succeeded;
            await AcquireAsync(run, "review gate approved").ConfigureAwait(false);
            progress?.Report($"run {run.Id}: the change is accepted with the review findings that remain");
            await DriveAsync(run, ct).ConfigureAwait(false);
            return run;
        }
        if (gate == Gates.Adr)
        {
            run.Decisions.Add(new GateDecision { Gate = Gates.Adr, Decision = GateDecision.Approved, Hash = draftHash, By = "human", At = DateTimeOffset.UtcNow });
            HashChain.Append(run.History, "adr.approved", new Dictionary<string, string?> { ["step"] = step.Name, ["adrHash"] = draftHash, ["by"] = "human" });
            await CommitAdrAsync(run, draftHash).ConfigureAwait(false);
            step.State = StepStates.Pending;
            await AcquireAsync(run, $"ADR {run.Adr!.Number:D4} accepted").ConfigureAwait(false);
            progress?.Report($"run {run.Id}: ADR {draftHash[..19]} accepted as {run.Adr.Path}; the spec writer writes the spec within it");
            await DriveAsync(run, ct).ConfigureAwait(false);
            return run;
        }
        var specHash = draftHash;
        run.Decisions.Add(new GateDecision { Gate = "spec", Decision = GateDecision.Approved, Hash = specHash, By = "human", At = DateTimeOffset.UtcNow });
        HashChain.Append(run.History, "spec.approved", new Dictionary<string, string?> { ["step"] = step.Name, ["specHash"] = specHash, ["by"] = "human" });
        step.State = StepStates.Succeeded;
        await AcquireAsync(run, $"spec approved").ConfigureAwait(false);
        progress?.Report($"run {run.Id}: spec {specHash[..19]} approved");
        await DriveAsync(run, ct).ConfigureAwait(false);
        return run;
    }

    /// <summary>Sends the waiting draft (ADR or spec) back to the spec writer with the human's reason, and waits at the gate again.</summary>
    public Task<RunRecord> RejectAsync(string runId, string reason, CancellationToken ct) => RejectAsync(runId, reason, repin: false, ct);

    public async Task<RunRecord> RejectAsync(string runId, string reason, bool repin, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new FactoryException("Give a reason: the spec writer or the planner gets it to write the next draft, or the fixer to change the code.");
        }
        var (run, step) = LoadWaiting(runId);
        var (gate, file, _) = WaitingDraft(run);
        RefuseFixGate(run, gate, "reject");
        var draftHash = DraftHash(run, gate, file);
        await CheckPinsAsync(run, repin, ct).ConfigureAwait(false);
        run.Decisions.Add(new GateDecision
        {
            Gate = gate, Decision = GateDecision.Rejected, Hash = draftHash, Reason = reason.Trim(), By = "human", At = DateTimeOffset.UtcNow,
            Commit = gate == Gates.Change ? run.WorkCommit : null,
        });
        HashChain.Append(run.History, $"{gate}.rejected", new Dictionary<string, string?>
        {
            ["step"] = step.Name, [gate is Gates.Review or Gates.Change ? "gateHash" : $"{gate}Hash"] = draftHash, ["reason"] = reason.Trim(),
            ["commit"] = gate == Gates.Change ? run.WorkCommit : null,
        });
        step.State = StepStates.Pending;
        if (gate == Gates.Change)
        {
            // The note goes to the fixer, as a review rejection does: then the checks, the review and this gate again.
            foreach (var review in run.Steps.Where(s => s.Review is not null))
            {
                review.State = StepStates.Pending;
            }
        }
        await AcquireAsync(run, $"{GateName(gate)} rejected").ConfigureAwait(false);
        await DriveAsync(run, ct).ConfigureAwait(false);
        return run;
    }

    /// <summary>
    /// Answers the fixer's question that waits at the fix gate, and drives the rest of the run: the fixer runs once
    /// more with the answer, and the checks run again. The answer is bound to the question's hash, like an approval.
    /// <paramref name="allowed"/> names test writer's files that the fixer may change now; the kept check then
    /// allows changes to them, and their red tests must still pass.
    /// </summary>
    public async Task<RunRecord> AnswerAsync(string runId, string hash, string answer, IReadOnlyList<string> allowed, bool repin, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(answer))
        {
            throw new FactoryException("Give an answer: the fixer gets it, and follows it.");
        }
        var (run, step) = LoadWaiting(runId);
        var (gate, file, _) = WaitingDraft(run);
        if (gate != Gates.Fix)
        {
            throw new FactoryException($"Run {run.Id} waits for your decision on its {GateName(gate)}, not for an answer: factory approve {run.Id}");
        }
        var questionHash = CurrentHash(run, file, run.QuestionHash);
        MatchHash(run, gate, questionHash, hash);

        var paths = allowed.Select(NormalizePath).Where(p => p.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        if (paths.Count > 0)
        {
            var allowable = RunVerifier.AllowableFiles(store.RunDir(run.Id), run);
            var unknown = paths.Where(p => !allowable.Contains(p)).ToList();
            if (unknown.Count > 0)
            {
                throw new FactoryException(allowable.Count == 0
                    ? $"Run {run.Id} has no locked test files and no guard findings, so --allow has nothing to allow: {string.Join(", ", unknown)}"
                    : $"--allow takes only the test writer's locked files, the hidden test files and files with a guard finding. Not one of them: {string.Join(", ", unknown)}. The files:\n  {string.Join("\n  ", allowable.Order(StringComparer.Ordinal))}");
            }
        }

        await CheckPinsAsync(run, repin, ct).ConfigureAwait(false);
        run.Decisions.Add(new GateDecision
        {
            Gate = Gates.Fix, Decision = GateDecision.Answered, Hash = questionHash, Reason = answer.Trim(),
            Allowed = paths.Count == 0 ? null : paths, By = "human", At = DateTimeOffset.UtcNow,
        });
        HashChain.Append(run.History, "fix.answered", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["questionHash"] = questionHash,
            ["answer"] = answer.Trim(),
            ["allowed"] = paths.Count == 0 ? null : string.Join(",", paths),
        });
        step.State = StepStates.Pending;
        await AcquireAsync(run, "fixer question answered").ConfigureAwait(false);
        progress?.Report($"run {run.Id}: question {questionHash[..19]} answered{(paths.Count == 0 ? "" : $"; the fixer may change {string.Join(", ", paths)}")}");
        await DriveAsync(run, ct).ConfigureAwait(false);
        return run;
    }

    private static string NormalizePath(string path)
    {
        var p = path.Trim().Replace('\\', '/');
        while (p.StartsWith("./", StringComparison.Ordinal))
        {
            p = p[2..];
        }
        return p;
    }

    /// <summary>
    /// No evidence, no approval: every file that the run recorded, such as the spec, the check reports and the reviews,
    /// must still be there with its recorded hash. The human read a gate file that rests on them.
    /// </summary>
    private void RefuseBrokenEvidence(RunRecord run)
    {
        var runDir = store.RunDir(run.Id);
        var problems = RunVerifier.Verify(runDir, run);
        if (problems.Count > 0)
        {
            throw new FactoryException($"The evidence of run {run.Id} is not intact. Nothing was approved.\n- {string.Join("\n- ", problems)}\n" +
                $"The last commit of {RunStore.Branch} has the files as the factory wrote them. To put them back: git -C \"{runDir}\" checkout -- .");
        }
    }

    /// <summary>The fix gate waits for an answer, not for an approval or a rejection.</summary>
    private static void RefuseFixGate(RunRecord run, string gate, string command)
    {
        if (gate == Gates.Fix)
        {
            throw new FactoryException($"Run {run.Id} waits for your answer to the fixer's question; {command} does not apply. " +
                $"Read the question: factory answer {run.Id}. To stop the run instead: factory cancel {run.Id}");
        }
    }

    /// <summary>The hash that the human gives must be a prefix of the hash of what waits, so the decision binds to what they read.</summary>
    private static void MatchHash(RunRecord run, string gate, string actual, string given)
    {
        var hex = given.Trim().Replace("sha256:", "", StringComparison.OrdinalIgnoreCase).ToLowerInvariant();
        if (hex.Length < 8 || !actual["sha256:".Length..].StartsWith(hex, StringComparison.Ordinal))
        {
            throw new FactoryException($"--sha {given} does not match the {GateName(gate)} that waits ({actual[..19]}). Read it again: {ReadCommand(run, gate)}");
        }
    }

    /// <summary>
    /// At the change gate the human names the commit they approve: <paramref name="given"/> must be a prefix of the
    /// run's work commit, and the work branch must still point at it.
    /// </summary>
    private async Task MatchCommitAsync(RunRecord run, string given)
    {
        var head = run.WorkCommit ?? throw new FactoryException($"Run {run.Id} has no work commit.");
        var hex = given.Trim().ToLowerInvariant();
        if (hex.Length < 7 || !head.StartsWith(hex, StringComparison.Ordinal))
        {
            throw new FactoryException($"--sha {given} is not the work commit that waits ({head[..12]}). Approve the commit you read: {ReadCommand(run, Gates.Change)}");
        }
        var branch = await Git.TryRunAsync(Repo.Root, "rev-parse", "--verify", "--quiet", $"refs/heads/{run.WorkBranch}^{{commit}}").ConfigureAwait(false);
        if (branch.ExitCode != 0 || branch.StdOut.Trim() != head)
        {
            throw new FactoryException($"The work branch {run.WorkBranch} no longer points at {head[..12]}{(branch.ExitCode == 0 ? $" but at {branch.StdOut.Trim()[..Math.Min(12, branch.StdOut.Trim().Length)]}" : "")}. Nothing was approved: the approval binds to the commit the checks and the review saw.");
        }
    }

    /// <summary>The command that shows what waits at the gate.</summary>
    public static string ReadCommand(RunRecord run, string gate) =>
        gate == Gates.Fix ? $"factory answer {run.Id}" : $"factory approve {run.Id}";

    /// <summary>What a run that waits for a human waits for, and the command that shows it.</summary>
    public static string WaitingMessage(RunRecord run)
    {
        var (gate, _, _) = WaitingDraft(run);
        return gate == Gates.Fix
            ? $"Run {run.Id} waits for your answer to the fixer's question: {ReadCommand(run, gate)}"
            : $"Run {run.Id} waits for your decision on its {GateName(gate)}: {ReadCommand(run, gate)}";
    }

    /// <summary>
    /// Continues a run that stopped without failing: one paused at the usage limit, or one whose orchestrator stopped
    /// (its lease expired). The step that stopped runs again as a new attempt, from the work the run has so far. A
    /// stopped fix attempt goes back to its checks step, which checks the work again and goes on with the fixes left.
    /// </summary>
    /// <param name="now">Resume a paused run before the time its limit resets.</param>
    public async Task<RunRecord> ResumeAsync(string runId, bool now, bool repin, CancellationToken ct)
    {
        var run = store.Load(runId) ?? throw new FactoryException($"Run '{runId}' not found.");
        var at = DateTimeOffset.UtcNow;
        var lease = store.LoadLock(run.Id);
        if (lease?.IsLive(at) == true)
        {
            throw new FactoryException($"Run {run.Id} is held by an orchestrator now (lease until {lease.LeaseExpiresAt.ToLocalTime():HH:mm:ss}). It is not stopped.");
        }
        var abandoned = run.State is RunStates.Running or RunStates.Queued;
        if (run.State == RunStates.PausedQuota)
        {
            if (!now && run.PausedUntil > at)
            {
                throw new FactoryException($"Run {run.Id} waits for the usage limit to reset at {run.PausedUntil.Value.ToLocalTime():yyyy-MM-dd HH:mm} " +
                    $"(in {FormatSpan(run.PausedUntil.Value - at)}). Resume it after that, or add --now to try at once.");
            }
        }
        else if (!abandoned)
        {
            throw new FactoryException(run.State == RunStates.WaitingForHuman
                ? WaitingMessage(run)
                : $"Run {run.Id} is {run.State}; only a paused run, or one whose orchestrator stopped, can resume.");
        }

        await CheckPinsAsync(run, repin, ct).ConfigureAwait(false);
        var removed = abandoned ? await runner.RemoveLeftoversAsync(run.Id, ct).ConfigureAwait(false) : [];
        var stoppedAttempt = PrepareResume(run, at, lease);
        HashChain.Append(run.History, "run.resumed", new Dictionary<string, string?>
        {
            ["from"] = abandoned ? $"{run.State} (lease expired)" : run.State,
            ["by"] = InstanceId,
            ["attempt"] = stoppedAttempt,
            ["removed"] = removed.Count == 0 ? null : string.Join(",", removed),
        }, at);
        run.PausedUntil = null;
        run.State = RunStates.Queued;
        await AcquireAsync(run, "resumed").ConfigureAwait(false);
        progress?.Report($"run {run.Id}: resumed{(stoppedAttempt is null ? "" : $" after {stoppedAttempt}")}{(removed.Count == 0 ? "" : $"; removed {string.Join(", ", removed)}")}");
        await DriveAsync(run, ct).ConfigureAwait(false);
        return run;
    }

    /// <summary>
    /// Makes the run's steps say where to go on. An attempt that was running when its orchestrator stopped becomes
    /// abandoned. The stopped step starts again; a stopped fix attempt sends the run back to its checks step, and its
    /// own step keeps the success of its last real attempt. Returns "step N attempt M" of the stopped attempt.
    /// </summary>
    private static string? PrepareResume(RunRecord run, DateTimeOffset at, LockRecord? lease)
    {
        string? stopped = null;
        foreach (var step in run.Steps)
        {
            foreach (var a in step.Attempts.Where(a => a.State == StepStates.Running))
            {
                a.State = StepStates.Abandoned;
                a.EndedAt = at;
                a.Outcome = $"abandoned: its orchestrator stopped (lease expired {lease?.LeaseExpiresAt:u})";
                HashChain.Append(run.History, "attempt.abandoned", new Dictionary<string, string?>
                {
                    ["step"] = step.Name,
                    ["attempt"] = a.Number.ToString(CultureInfo.InvariantCulture),
                }, at);
            }
        }
        for (var i = 0; i < run.Steps.Count; i++)
        {
            var step = run.Steps[i];
            if (step.Attempts.LastOrDefault() is not { State: StepStates.PausedQuota or StepStates.Abandoned } last)
            {
                continue;
            }
            stopped = $"{step.Name} attempt {last.Number}";
            var checks = run.Steps.Skip(i + 1).FirstOrDefault(s => s.Checks is not null && s.FixAgent is not null && s.FixAgent == last.Agent && last.Agent != step.Agent);
            if (checks is not null)
            {
                step.State = StepStates.Succeeded;
                checks.State = StepStates.Pending;
            }
            else
            {
                step.State = StepStates.Pending;
            }
        }
        return stopped;
    }

    private static string FormatSpan(TimeSpan span) =>
        span.TotalHours >= 1 ? $"{(int)span.TotalHours} h {span.Minutes} min" : $"{Math.Max(1, (int)Math.Ceiling(span.TotalMinutes))} min";

    /// <summary>Cancels a run that waits for a human. Its folder and its decisions stay.</summary>
    public async Task<RunRecord> CancelAsync(string runId, string? reason)
    {
        var (run, step) = LoadWaiting(runId);
        step.State = StepStates.Cancelled;
        HashChain.Append(run.History, "run.cancelled", new Dictionary<string, string?> { ["reason"] = reason, ["by"] = "human" });
        await TransitionAsync(run, RunStates.Cancelled, reason is null ? "cancelled by the human" : $"cancelled by the human: {reason}").ConfigureAwait(false);
        WriteSummary(run);
        await store.CommitAsync(run.Id, $"run {run.Id}: cancelled").ConfigureAwait(false);
        return run;
    }

    /// <summary>
    /// Before a run continues after a gate: the run must go on with what it was pinned to. Its agents and stack packs
    /// come from its own copy in config/, so changed defaults do not reach it. The sandbox cannot be copied, so a
    /// changed sandbox image, Claude Code version or allowlist stops the run. So does a changed config in a run from
    /// before runs kept a copy. With <paramref name="repin"/> the run takes the current configs and sandbox, and
    /// the history records each change.
    /// </summary>
    private async Task CheckPinsAsync(RunRecord run, bool repin, CancellationToken ct)
    {
        var runDir = store.RunDir(run.Id);
        var hasCopy = RunConfig.Exists(runDir);
        var agents = AgentRoles(run.Steps.Select(s => (s.Agent, s.FixAgent))).ToDictionary(r => r, catalog.Agent);
        var stacks = run.Steps.SelectMany(s => new[] { s.Checks, s.Red }).OfType<string>().Distinct().ToDictionary(n => n, catalog.Stack);
        var runtime = await runner.DescribeAsync(ct).ConfigureAwait(false);

        var configChanges = new List<string>();
        foreach (var (role, agent) in agents)
        {
            var pin = run.Pins.Agents.GetValueOrDefault(role);
            if (pin?.ConfigHash != agent.ConfigHash)
            {
                var skills = agent.SkillHashes.Where(kv => pin?.Skills?.GetValueOrDefault(kv.Key) != kv.Value).Select(kv => kv.Key).ToList();
                var why = skills.Count == 0 ? "" : $" (changed skills: {string.Join(", ", skills)})";
                configChanges.Add($"agent {role}: {ShortHash(pin?.ConfigHash)} -> {ShortHash(agent.ConfigHash)}{why}");
            }
        }
        foreach (var (name, stack) in stacks)
        {
            var pin = run.Pins.Stacks?.GetValueOrDefault(name);
            if (pin?.ConfigHash != stack.ConfigHash)
            {
                configChanges.Add($"stack pack {name}: {ShortHash(pin?.ConfigHash)} -> {ShortHash(stack.ConfigHash)}");
            }
        }
        var risk = run.Pins.Risk is null ? null : await RiskRulesAsync(run.Pins.BaseCommit).ConfigureAwait(false);
        if (risk is not null && (risk.Hash != run.Pins.Risk!.Hash || risk.Repo?.Hash != run.Pins.Risk.RepoHash))
        {
            configChanges.Add($"risk rules: {ShortHash(run.Pins.Risk.Hash)} -> {ShortHash(risk.Hash)}");
        }

        var runtimeChanges = new List<string>();
        void Compare(string what, string? pinned, string? current)
        {
            if (pinned != current)
            {
                runtimeChanges.Add($"{what}: {ShortHash(pinned)} -> {ShortHash(current)}");
            }
        }
        Compare("sandbox image", run.Pins.SandboxImageId, runtime.ImageId);
        Compare("Claude Code", run.Pins.ClaudeCodeVersion, runtime.ClaudeCodeVersion);
        Compare("egress proxy image", run.Pins.EgressImageId, runtime.Egress?.ProxyImageId);
        Compare("egress allowlist", run.Pins.EgressAllowlistHash, runtime.Egress?.AllowlistHash);

        if (!repin)
        {
            var blocking = hasCopy ? runtimeChanges : [.. configChanges, .. runtimeChanges];
            if (blocking.Count > 0)
            {
                var old = hasCopy ? "" : " This run started before runs kept a copy of their configs, so it cannot go on with the old ones.";
                throw new FactoryException(
                    $"Run {run.Id} is pinned to configs or a sandbox that changed since it started:\n- {string.Join("\n- ", blocking)}\n" +
                    $"Nothing was changed.{old} To continue on the current ones and record the change in the run, add --repin.");
            }
            if (!hasCopy)
            {
                // The current configs are the pinned ones: keep them as the run's copy from now on.
                RunConfig.Save(runDir, agents.Values, stacks.Values);
            }
            if (configChanges.Count > 0)
            {
                progress?.Report($"run {run.Id}: the default configs changed since it started ({string.Join("; ", configChanges)}); the run keeps its own copy. To take the current ones, add --repin.");
            }
            return;
        }

        List<string> changes = [.. configChanges, .. runtimeChanges];
        if (changes.Count == 0)
        {
            if (!hasCopy)
            {
                RunConfig.Save(runDir, agents.Values, stacks.Values);
            }
            return;
        }
        run.Pins.Agents = agents.ToDictionary(kv => kv.Key, kv => PinOf(kv.Value));
        run.Pins.Stacks = stacks.Count == 0 ? null : stacks.ToDictionary(kv => kv.Key, kv => PinOf(kv.Value));
        if (risk is not null)
        {
            run.Pins.Risk = PinOf(risk);
            RunConfig.SaveRisk(runDir, risk);
        }
        run.Pins.SandboxImage = runtime.Image;
        run.Pins.SandboxImageId = runtime.ImageId;
        run.Pins.ClaudeCodeVersion = runtime.ClaudeCodeVersion;
        run.Pins.SandboxNetwork = runtime.Network;
        run.Pins.EgressImageId = runtime.Egress?.ProxyImageId;
        run.Pins.EgressAllowlistHash = runtime.Egress?.AllowlistHash;
        RunConfig.Save(runDir, agents.Values, stacks.Values);
        HashChain.Append(run.History, "pins.changed", new Dictionary<string, string?>
        {
            ["by"] = "human (--repin)",
            ["changes"] = string.Join("; ", changes),
        });
        progress?.Report($"run {run.Id}: repinned: {string.Join("; ", changes)}");
    }

    private static string ShortHash(string? value) =>
        value is null ? "(none)" : value.StartsWith("sha256:", StringComparison.Ordinal) && value.Length > 19 ? value[..19] : value;

    private static AgentPin PinOf(AgentConfig a) => new()
    {
        Version = a.Version,
        Model = a.Model,
        Effort = a.Effort,
        ConfigHash = a.ConfigHash,
        Skills = a.SkillHashes.Count == 0 ? null : new Dictionary<string, string>(a.SkillHashes),
    };

    private static StackPin PinOf(StackConfig s) => new() { Version = s.Version, ConfigHash = s.ConfigHash };

    private static RiskPin PinOf(Factory.Risk.RiskRules r) => new() { Version = r.Version, Hash = r.Hash, RepoHash = r.Repo?.Hash };

    /// <summary>The path of a repository's own risk rules. Only rules from the base commit count.</summary>
    public const string RepoRiskFile = ".factory/risk.json";

    /// <summary>The factory's risk rules, with the repository's own rules at <paramref name="commit"/> added.</summary>
    private async Task<Factory.Risk.RiskRules> RiskRulesAsync(string commit)
    {
        var rules = catalog.Risk();
        var files = await Git.ReadFilesAsync(Repo.Root, commit, [RepoRiskFile]).ConfigureAwait(false);
        if (files.GetValueOrDefault(RepoRiskFile) is { } repo)
        {
            rules.AddRepo(repo);
        }
        return rules;
    }

    private (RunRecord Run, StepRecord Step) LoadWaiting(string runId)
    {
        var run = store.Load(runId) ?? throw new FactoryException($"Run '{runId}' not found.");
        var step = run.Steps.FirstOrDefault(s => s.State == StepStates.WaitingForHuman);
        if (run.State != RunStates.WaitingForHuman || step is null)
        {
            throw new FactoryException($"Run {run.Id} is {run.State}; it does not wait for a decision.");
        }
        if (store.LoadLock(run.Id)?.IsLive(DateTimeOffset.UtcNow) == true)
        {
            throw new FactoryException($"Run {run.Id} is held by another orchestrator now.");
        }
        return (run, step);
    }

    /// <summary>The hash of what waits at an ADR, spec or review gate, which must still be the one the run recorded.</summary>
    private string DraftHash(RunRecord run, string gate, string file) => gate switch
    {
        Gates.Adr => CurrentHash(run, file, run.AdrHash),
        Gates.Review => CurrentHash(run, file, run.ReviewHash),
        Gates.Plan => CurrentHash(run, file, run.PlanHash),
        Gates.Change => CurrentHash(run, file, run.ChangeHash),
        _ => CurrentSpecHash(run),
    };

    /// <summary>The hash of spec.md, which must still be the one the run recorded: an edited spec is not the one that was drafted.</summary>
    private string CurrentSpecHash(RunRecord run) => CurrentHash(run, "spec.md", run.SpecHash);

    /// <summary>The hash of a draft in the run folder, which must still be the one the run recorded.</summary>
    private string CurrentHash(RunRecord run, string file, string? recorded)
    {
        var path = Path.Combine(store.RunDir(run.Id), file);
        var actual = File.Exists(path) ? Hashing.Sha256File(path) : null;
        if (recorded is null || actual != recorded)
        {
            throw new FactoryException($"{file} of run {run.Id} is missing or was changed after it was written. Its hash must be {recorded ?? "(none)"}.");
        }
        return actual;
    }

    /// <summary>
    /// What waits at the gate of a run that waits for a human, latest gate first: the fixer's question when the
    /// latest one has no answer yet, else the review gate, else the change gate, else a high-risk plan, else the ADR
    /// when the latest ADR draft has no decision yet, else the spec. The file is in the run folder.
    /// </summary>
    public static (string Gate, string File, string? Hash) WaitingDraft(RunRecord run) =>
        run.QuestionHash is { } question && run.QuestionFile is { } questionFile && !run.Decisions.Any(d => d.Gate == Gates.Fix && d.Hash == question)
            ? (Gates.Fix, questionFile, question)
            : run.ReviewHash is { } review && run.ReviewFile is { } reviewFile && !run.Decisions.Any(d => d.Gate == Gates.Review && d.Hash == review)
                ? (Gates.Review, reviewFile, review)
            : run.ChangeHash is { } change && run.ChangeFile is { } changeFile && !run.Decisions.Any(d => d.Gate == Gates.Change && d.Hash == change)
                ? (Gates.Change, changeFile, change)
            : run.PlanHash is { } plan && run.PlanGated && !run.Decisions.Any(d => d.Gate == Gates.Plan && d.Hash == plan)
                ? (Gates.Plan, "plan.md", plan)
            : run.AdrHash is { } adr && !run.Decisions.Any(d => d.Gate == Gates.Adr && d.Hash == adr)
                ? (Gates.Adr, "adr.md", adr)
                : (Gates.Spec, "spec.md", run.SpecHash);

    private static string GateName(string gate) => gate switch
    {
        Gates.Adr => "ADR",
        Gates.Fix => "fixer question",
        Gates.Review => "review",
        Gates.Plan => "plan",
        Gates.Change => "change",
        _ => "spec",
    };

    /// <summary>The files that the human allowed in their answers at the fix gate: locked test files, and files with a guard finding.</summary>
    public static IReadOnlySet<string>? Released(RunRecord run)
    {
        var files = run.Decisions.Where(d => d.Gate == Gates.Fix && d.Decision == GateDecision.Answered)
            .SelectMany(d => d.Allowed ?? []).ToHashSet(StringComparer.Ordinal);
        return files.Count == 0 ? null : files;
    }

    /// <summary>
    /// The human's latest answer at the fix gate, when no fix attempt has acted on it yet. A fix attempt that the
    /// usage limit or a stopped orchestrator ended did not act on it.
    /// </summary>
    private static GateDecision? PendingAnswer(RunRecord run)
    {
        var last = run.Decisions.LastOrDefault(d => d.Gate == Gates.Fix);
        return last is { Decision: GateDecision.Answered }
            && !run.Steps.SelectMany(s => s.Attempts).Any(a => a.Answers == last.Hash && a.State is not (StepStates.PausedQuota or StepStates.Abandoned))
            ? last
            : null;
    }

    /// <summary>The approved spec, or null when the run has none. Throws when spec.md no longer has the approved hash.</summary>
    private string? ApprovedSpec(RunRecord run)
    {
        var approved = run.Decisions.LastOrDefault(d => d.Gate == Gates.Spec && d.Decision == GateDecision.Approved);
        if (approved is null)
        {
            return null;
        }
        var hash = CurrentSpecHash(run);
        return hash == approved.Hash
            ? File.ReadAllText(Path.Combine(store.RunDir(run.Id), "spec.md"))
            : throw new FactoryException($"spec.md of run {run.Id} is not the approved spec.");
    }

    private async Task AcquireAsync(RunRecord run, string what)
    {
        var now = DateTimeOffset.UtcNow;
        store.Save(run);
        store.SaveLock(run.Id, new LockRecord { Owner = InstanceId, State = LockRecord.Held, AcquiredAt = now, LeaseExpiresAt = now + LeaseDuration });
        await store.CommitAsync(run.Id, $"run {run.Id}: {what}").ConfigureAwait(false);
    }

    /// <summary>
    /// The exact-match duplicate check: it runs before any work, and compares the hash of the normalised request
    /// with every run in the store. Returns the matching run ids when <paramref name="force"/> lets the run start.
    /// </summary>
    private List<string> CheckDuplicates(string request, bool force)
    {
        var hash = Hashing.RequestHash(request);
        var matches = store.ListRuns().Where(r => r.RequestHash == hash).OrderBy(r => r.CreatedAt).ToList();
        if (matches.Count == 0)
        {
            return [];
        }

        var now = DateTimeOffset.UtcNow;
        // A run that waits for a human is live too: its lock is released, but it continues after the decision.
        var live = matches.Where(r => r.State is RunStates.WaitingForHuman or RunStates.PausedQuota
            || (!RunStates.IsFinal(r.State) && store.LoadLock(r.Id)?.IsLive(now) == true)).ToList();
        if (live.Count == 0 && force)
        {
            progress?.Report($"same request as {string.Join(", ", matches.Select(r => r.Id))}; starting a new run because of --force");
            return [.. matches.Select(r => r.Id)];
        }

        var sb = new StringBuilder("This request was already run on this repository:\n");
        foreach (var r in matches)
        {
            var state = r.State == RunStates.WaitingForHuman ? r.State : live.Contains(r) ? "running now" : RunStates.IsFinal(r.State) ? r.State : $"{r.State}, abandoned";
            var work = r.WorkCommit is null ? "no work commit" : $"{r.WorkBranch} at {r.WorkCommit[..Math.Min(12, r.WorkCommit.Length)]}";
            sb.Append(CultureInfo.InvariantCulture, $"  {r.Id}  {state,-10}  {work}\n");
        }
        if (live.Count > 0 && live[0].State == RunStates.PausedQuota)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Run {live[0].Id} is paused at the usage limit. Continue it: factory resume {live[0].Id}");
        }
        else if (live.Count > 0 && live[0].State == RunStates.WaitingForHuman)
        {
            sb.Append(WaitingMessage(live[0]));
        }
        else if (live.Count > 0)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Run {live[0].Id} is still running. Wait for it: factory status {live[0].Id}");
        }
        else
        {
            var last = matches[^1];
            sb.Append(last.State == RunStates.Succeeded
                ? $"Its work is on the work branch. Look at it with: factory inspect {last.Id}\n"
                : $"It did not succeed: factory inspect {last.Id}. Resuming a run is not built yet.\n");
            sb.Append("To start a new run of the same request anyway, add --force.");
        }
        throw new DuplicateRequestException(sb.ToString(), [.. matches.Select(r => r.Id)]);
    }

    /// <summary>
    /// The limit of the review queue: when this many runs wait for the human, no new one starts, also not with --force.
    /// More runs would only make more work that nobody has read.
    /// </summary>
    private void RefuseFullQueue()
    {
        if (catalog.Pipeline(PipelineName).MaxWaiting is not { } max)
        {
            return;
        }
        var waiting = store.ListRuns().Where(r => r.State == RunStates.WaitingForHuman).OrderBy(r => r.CreatedAt).ToList();
        if (waiting.Count >= max)
        {
            throw new FactoryException($"{waiting.Count} {(waiting.Count == 1 ? "run waits" : "runs wait")} for you, and the limit is {max} (maxWaiting in the pipeline). Nothing was started. Decide on one first, or stop it with factory cancel <run>:\n  "
                + string.Join("\n  ", waiting.Select(WaitingMessage)));
        }
    }

    private async Task<RunRecord> CreateRunAsync(string request, List<string> duplicateOf, SpecDocument? spec, string? purpose, CancellationToken ct)
    {
        var conform = purpose == RunPurposes.Conform;
        var pipeline = catalog.Pipeline(PipelineName);
        var agents = AgentRoles(pipeline.Steps.Select(s => (s.Agent, s.Fix?.Agent))).ToDictionary(r => r, catalog.Agent);
        var stacks = pipeline.Steps.SelectMany(s => new[] { s.Checks, s.Red }).OfType<string>().Distinct().ToDictionary(n => n, catalog.Stack);
        if (stacks.Count > 0 && checks is null)
        {
            throw new FactoryException($"Pipeline '{pipeline.Name}' has a checks step, but the orchestrator has no checks runner.");
        }
        var (baseBranch, baseCommit) = await Repo.HeadAsync().ConfigureAwait(false);
        // What the repository's stack is, at the base commit: no model, no container, about a second.
        var survey = stacks.TryGetValue("dotnet", out var dotnet)
            ? await StackSurvey.ReadAsync(Repo.Root, baseCommit, dotnet, ct).ConfigureAwait(false)
            : null;
        if (survey is { Policy: TestPolicy.Block, Violations.Count: > 0 } && !conform)
        {
            throw new TestPolicyException(TestPolicy.BlockMessage(survey, Repo.Root), survey.Violations);
        }
        var runtime = await runner.DescribeAsync(ct).ConfigureAwait(false);
        // The static risk rules: the factory's, and the repository's own at the base commit, which can only add rules.
        // The work branch cannot change them: they are read once, from the base, and pinned.
        var risk = pipeline.Steps.Any(s => s.Plan || s.Gate == Gates.Change) ? await RiskRulesAsync(baseCommit).ConfigureAwait(false) : null;

        var now = DateTimeOffset.UtcNow;
        var id = NewRunId(now);
        var run = new RunRecord
        {
            Id = id,
            State = RunStates.Queued,
            Request = request,
            RequestHash = Hashing.RequestHash(request),
            DuplicateOf = duplicateOf.Count == 0 ? null : duplicateOf,
            Purpose = purpose,
            CreatedAt = now,
            WorkBranch = $"factory/work/{id}",
            HoldoutBranch = pipeline.Steps.Any(s => s.Holdout) ? $"factory/holdout/{id}" : null,
            Pins = new RunPins
            {
                OrchestratorVersion = FactoryInfo.Version,
                Pipeline = pipeline.Name,
                PipelineVersion = pipeline.Version,
                PipelineHash = pipeline.Hash,
                Agents = agents.ToDictionary(kv => kv.Key, kv => PinOf(kv.Value)),
                Stacks = stacks.Count == 0 ? null : stacks.ToDictionary(kv => kv.Key, kv => PinOf(kv.Value)),
                Risk = risk is null ? null : PinOf(risk),
                SandboxImage = runtime.Image,
                SandboxImageId = runtime.ImageId,
                ClaudeCodeVersion = runtime.ClaudeCodeVersion,
                SandboxNetwork = runtime.Network,
                EgressImageId = runtime.Egress?.ProxyImageId,
                EgressAllowlistHash = runtime.Egress?.AllowlistHash,
                Repo = Repo.Name,
                BaseBranch = baseBranch,
                BaseCommit = baseCommit,
            },
            Steps = pipeline.Steps.Select((s, i) => new StepRecord
            {
                Index = i + 1,
                Name = s.Name,
                Agent = s.Agent,
                Checks = s.Checks,
                FixAgent = s.Fix?.Agent,
                MaxFixes = s.Fix?.Attempts ?? 0,
                Gate = s.Gate,
                Red = s.Red,
                Holdout = s.Holdout,
                Review = s.Review,
                SecondOpinion = s.SecondOpinion,
                Plan = s.Plan,
            }).ToList(),
        };
        HashChain.Append(run.History, "run.created", new Dictionary<string, string?>
        {
            ["requestHash"] = run.RequestHash,
            ["duplicateOf"] = duplicateOf.Count == 0 ? null : string.Join(",", duplicateOf),
            ["purpose"] = run.Purpose,
            ["baseCommit"] = baseCommit,
            ["pipelineHash"] = pipeline.Hash,
            ["orchestrator"] = InstanceId,
        }, now);

        Directory.CreateDirectory(store.RunDir(id));
        File.WriteAllText(Path.Combine(store.RunDir(id), "task.md"), $"# Task\n\n{request}\n", FileUtil.Utf8NoBom);
        RunConfig.Save(store.RunDir(id), agents.Values, stacks.Values);
        if (risk is not null)
        {
            RunConfig.SaveRisk(store.RunDir(id), risk);
        }
        if (survey is not null)
        {
            var surveyPath = Path.Combine(store.RunDir(id), "stack.json");
            FactoryJson.Write(surveyPath, survey);
            run.StackSurveyHash = Hashing.Sha256File(surveyPath);
            HashChain.Append(run.History, "stack.surveyed", new Dictionary<string, string?>
            {
                ["surveyHash"] = run.StackSurveyHash,
                ["testProjects"] = survey.TestProjects.Count.ToString(CultureInfo.InvariantCulture),
                ["suggestions"] = string.Join(",", survey.Suggestions.Select(x => x.Id)),
                ["policy"] = survey.Policy,
                ["violations"] = survey.Violations.Count.ToString(CultureInfo.InvariantCulture),
            }, now);
            foreach (var v in survey.Violations)
            {
                progress?.Report($"test policy: {v}");
            }
            foreach (var suggestion in survey.Suggestions)
            {
                progress?.Report($"suggestion [{suggestion.Id}]: {suggestion.Text}");
            }
        }
        if (spec is not null)
        {
            // The human wrote the spec and submitted it: that is the approval. The spec writer does not run.
            run.SpecHash = WriteSpec(run.Id, spec);
            run.Decisions.Add(new GateDecision { Gate = "spec", Decision = GateDecision.Approved, Hash = run.SpecHash, By = "submitter", At = now });
            HashChain.Append(run.History, "spec.approved", new Dictionary<string, string?> { ["specHash"] = run.SpecHash, ["by"] = "submitter" }, now);
            foreach (var step in run.Steps.Where(s => s.Gate == "spec"))
            {
                step.State = StepStates.Succeeded;
            }
        }
        if (conform)
        {
            // A conform run adds test packages to project files. There is no behavior for a test to fail on.
            foreach (var step in run.Steps.Where(s => s.Red is not null))
            {
                step.State = StepStates.Succeeded;
                HashChain.Append(run.History, "step.skipped", new Dictionary<string, string?> { ["step"] = step.Name, ["reason"] = "a conform run has no behavior to test" }, now);
            }
        }
        await AcquireAsync(run, "queued").ConfigureAwait(false);
        return run;
    }

    private async Task DriveAsync(RunRecord run, CancellationToken ct)
    {
        using var heartbeatStop = new CancellationTokenSource();
        var heartbeat = HeartbeatAsync(run.Id, heartbeatStop.Token);
        try
        {
            await TransitionAsync(run, RunStates.Running, null).ConfigureAwait(false);
            // The run's own copy, checked against its pins: never the configs that ship with the orchestrator now.
            var agents = AgentRoles(run.Steps.Select(s => (s.Agent, s.FixAgent)))
                .ToDictionary(r => r, r => RunConfig.Agent(store.RunDir(run.Id), r, run.Pins.Agents[r]));

            // A run that continues after a gate starts at its first step that has not succeeded.
            for (var i = run.Steps.FindIndex(s => s.State != StepStates.Succeeded); i >= 0 && i < run.Steps.Count; i++)
            {
                var step = run.Steps[i];
                if (step.Gate == "spec")
                {
                    var (draft, waiting) = await RunSpecStepAsync(run, step, agents[step.Agent!], ct).ConfigureAwait(false);
                    if (waiting)
                    {
                        return;
                    }
                    if (draft.State == StepStates.PausedQuota)
                    {
                        await PauseAsync(run, step, draft).ConfigureAwait(false);
                        return;
                    }
                    var stopped = draft.State == StepStates.Cancelled ? RunStates.Cancelled : RunStates.Failed;
                    await TransitionAsync(run, stopped, $"step {step.Name}: {draft.Outcome}").ConfigureAwait(false);
                    return;
                }
                if (step.Plan)
                {
                    var (planned, waiting) = await RunPlanStepAsync(run, step, agents[step.Agent!], ct).ConfigureAwait(false);
                    if (waiting)
                    {
                        return;
                    }
                    if (planned.State == StepStates.PausedQuota)
                    {
                        await PauseAsync(run, step, planned).ConfigureAwait(false);
                        return;
                    }
                    if (planned.State != StepStates.Succeeded)
                    {
                        var stopped = planned.State == StepStates.Cancelled ? RunStates.Cancelled : RunStates.Failed;
                        await TransitionAsync(run, stopped, $"step {step.Name}: {planned.Outcome}").ConfigureAwait(false);
                        return;
                    }
                    continue;
                }
                if (step.Gate == Gates.Change)
                {
                    if (await ChangeGateAsync(run, step).ConfigureAwait(false))
                    {
                        return;
                    }
                    continue;
                }
                if (step.Red is { } redStack)
                {
                    var tests = await RunRedStepAsync(run, step, agents[step.Agent!], RunConfig.Stack(store.RunDir(run.Id), redStack, run.Pins.Stacks![redStack]), ct).ConfigureAwait(false);
                    if (tests.State == StepStates.PausedQuota)
                    {
                        await PauseAsync(run, step, tests).ConfigureAwait(false);
                        return;
                    }
                    if (tests.State != StepStates.Succeeded)
                    {
                        var stopped = tests.State == StepStates.Cancelled ? RunStates.Cancelled : RunStates.Failed;
                        await TransitionAsync(run, stopped, $"step {step.Name}: {tests.Outcome}").ConfigureAwait(false);
                        return;
                    }
                    continue;
                }
                if (step.Review is { } reviewed)
                {
                    var (stopStep, last, waits, recheck) = await RunReviewStepAsync(run, i, agents, ct).ConfigureAwait(false);
                    if (waits)
                    {
                        return;
                    }
                    if (recheck)
                    {
                        // The fixer changed the code for the review: its checks run again, then the review.
                        i = run.Steps.FindIndex(s => s.Name == reviewed) - 1;
                        continue;
                    }
                    if (last.State == StepStates.PausedQuota)
                    {
                        await PauseAsync(run, stopStep, last).ConfigureAwait(false);
                        return;
                    }
                    if (last.State != StepStates.Succeeded)
                    {
                        var stopped = last.State == StepStates.Cancelled ? RunStates.Cancelled : RunStates.Failed;
                        await TransitionAsync(run, stopped, $"step {stopStep.Name}: {last.Outcome}").ConfigureAwait(false);
                        return;
                    }
                    continue;
                }
                var (failedStep, attempt, asked) = step.Checks is { } stack
                    ? await RunChecksWithFixesAsync(run, i, RunConfig.Stack(store.RunDir(run.Id), stack, run.Pins.Stacks![stack]), agents, ct).ConfigureAwait(false)
                    : (step, await RunAttemptAsync(run, step, EffortFor(run, agents[step.Agent!]),
                        BuildPrompt(run, step) + PlanSection(run) + DecisionsSection(run, await AdrIndexAsync(LatestCommit(run)).ConfigureAwait(false), writer: false),
                        null, ws => AddPlanInput(run, ws), null, ct).ConfigureAwait(false), false);
                if (asked)
                {
                    return;
                }
                if (attempt.State == StepStates.PausedQuota)
                {
                    await PauseAsync(run, failedStep, attempt).ConfigureAwait(false);
                    return;
                }
                if (attempt.State != StepStates.Succeeded)
                {
                    var final = attempt.State == StepStates.Cancelled ? RunStates.Cancelled : RunStates.Failed;
                    await TransitionAsync(run, final, $"step {failedStep.Name}: {attempt.Outcome}").ConfigureAwait(false);
                    return;
                }
            }
            await TransitionAsync(run, RunStates.Succeeded, "all steps passed").ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            var cancelled = ex is OperationCanceledException;
            foreach (var step in run.Steps.Where(s => s.State == StepStates.Running))
            {
                step.State = cancelled ? StepStates.Cancelled : StepStates.Failed;
                foreach (var a in step.Attempts.Where(a => a.State == StepStates.Running))
                {
                    a.State = step.State;
                    a.EndedAt = DateTimeOffset.UtcNow;
                    a.Outcome = "orchestrator error: " + redactor.Redact(ex.Message);
                }
            }
            HashChain.Append(run.History, cancelled ? "run.cancelled" : "run.error", new Dictionary<string, string?> { ["message"] = redactor.Redact(ex.Message) });
            await TransitionAsync(run, cancelled ? RunStates.Cancelled : RunStates.Failed, redactor.Redact(ex.Message)).ConfigureAwait(false);
            if (!cancelled)
            {
                throw;
            }
        }
        finally
        {
            await heartbeatStop.CancelAsync().ConfigureAwait(false);
            await heartbeat.ConfigureAwait(false);
            WriteSummary(run);
            store.SaveLock(run.Id, new LockRecord
            {
                Owner = InstanceId,
                State = LockRecord.Released,
                AcquiredAt = store.LoadLock(run.Id)?.AcquiredAt ?? run.CreatedAt,
                LeaseExpiresAt = DateTimeOffset.UtcNow,
                ReleasedAt = DateTimeOffset.UtcNow,
            });
            await store.CommitAsync(run.Id, $"run {run.Id}: {run.State}").ConfigureAwait(false);
        }
    }

    private async Task PauseAsync(RunRecord run, StepRecord step, AttemptRecord attempt)
    {
        HashChain.Append(run.History, "run.paused", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
            ["resetsAt"] = run.PausedUntil?.ToString("O", CultureInfo.InvariantCulture),
        });
        await TransitionAsync(run, RunStates.PausedQuota, $"step {step.Name}: {attempt.Outcome}").ConfigureAwait(false);
        progress?.Report($"run {run.Id} is paused. Continue it after the reset: factory resume {run.Id}");
    }

    /// <summary>
    /// Runs a checks step. When the checks fail and the step has a fixer, the fixer runs as a new attempt of the last
    /// agent step before it, with only the task, the findings and the change, and the checks run again. A fixer that
    /// changes nothing and asks the human stops the run at the fix gate; after the human answers, the fixer runs once
    /// more with the answer, and that fix does not count against the step's fixes.
    /// Returns the step that stopped the run, or the checks step, with its last attempt, and whether the run now waits.
    /// </summary>
    private async Task<(StepRecord Step, AttemptRecord Attempt, bool Waiting)> RunChecksWithFixesAsync(
        RunRecord run, int index, StackConfig stack, Dictionary<string, AgentConfig> agents, CancellationToken ct)
    {
        var step = run.Steps[index];
        // After an answer the fixer goes first, on the checks that it could not fix: the same commit gives the same results.
        var answer = PendingAnswer(run);
        var checksAttempt = answer is not null && step.Attempts.LastOrDefault() is { State: StepStates.Failed, ReportHash: not null } judged
            ? judged
            : await RunChecksAttemptAsync(run, step, stack, ct).ConfigureAwait(false);
        // A resumed run keeps the fixes it already used. A paused or abandoned fix attempt used none, nor did one after an
        // answer. A fix for review findings starts the count again: its checks get their fixes, as the first ones did.
        var fixes = run.Steps.Take(index).SelectMany(s => s.Attempts).Where(a => a.Agent == step.FixAgent).ToList();
        var fix = step.FixAgent is null ? 0 : fixes.Skip(fixes.FindLastIndex(a => a.Reviews is not null) + 1)
            .Count(a => a.Answers is null && a.State is not (StepStates.PausedQuota or StepStates.Abandoned));
        while (checksAttempt.State == StepStates.Failed && step.FixAgent is { } role && (answer is not null || fix < step.MaxFixes))
        {
            if (answer is null)
            {
                fix++;
            }
            // The fixer changes the work of the agent step that the checks judged, so its attempt is recorded there.
            var target = run.Steps.Take(index).Last(s => s.Agent is not null);
            var before = LatestCommit(run);
            var report = FactoryJson.Read<ChecksReport>(Path.Combine(store.RunDir(run.Id), checksAttempt.Folder, "checks.json"));
            var prompt = BuildFixPrompt(run, target, step, checksAttempt, report, answer is null ? fix : null)
                + DecisionsSection(run, await AdrIndexAsync(LatestCommit(run)).ConfigureAwait(false), writer: false);
            var fixAttempt = await RunAttemptAsync(run, target, agents[role], prompt, checksAttempt, null, answer?.Hash, ct).ConfigureAwait(false);
            answer = null;
            if (fixAttempt.State != StepStates.Succeeded)
            {
                return (target, fixAttempt, false);
            }
            if (fixAttempt.Commit == before)
            {
                // The same commit gives the same check results. Do not spend a checks run on it.
                var summary = HandoffSummary.Parse(ReadResult(run, fixAttempt));
                if (summary.HasQuestions)
                {
                    await AskAsync(run, step, target, fixAttempt, checksAttempt, report, summary).ConfigureAwait(false);
                    return (step, fixAttempt, true);
                }
                fixAttempt.Outcome = "the fixer made no change";
                fixAttempt.State = target.State = StepStates.Failed;
                HashChain.Append(run.History, "attempt.judged", new Dictionary<string, string?>
                {
                    ["step"] = target.Name,
                    ["attempt"] = fixAttempt.Number.ToString(CultureInfo.InvariantCulture),
                    ["state"] = fixAttempt.State,
                    ["outcome"] = fixAttempt.Outcome,
                });
                store.Save(run);
                return (target, fixAttempt, false);
            }
            checksAttempt = await RunChecksAttemptAsync(run, step, stack, ct).ConfigureAwait(false);
        }
        if (checksAttempt.State == StepStates.Failed && step.MaxFixes > 0)
        {
            checksAttempt.Outcome += $" (after {step.MaxFixes} fix attempts)";
        }
        return (step, checksAttempt, false);
    }

    private string ReadResult(RunRecord run, AttemptRecord attempt)
    {
        var path = Path.Combine(store.RunDir(run.Id), attempt.Folder, "agent-output", "result.md");
        return File.Exists(path) ? File.ReadAllText(path) : "";
    }

    /// <summary>
    /// The fixer changed nothing and asked the human: no change that its rules allow fixes the checks, for example
    /// because the approved spec or the test writer's locked files conflict with a rule of the repository. The run
    /// waits at the fix gate with question.md, in the fix attempt's folder.
    /// </summary>
    private async Task AskAsync(RunRecord run, StepRecord checksStep, StepRecord target, AttemptRecord fixAttempt, AttemptRecord checksAttempt, ChecksReport report, HandoffSummary summary)
    {
        var n = summary.OpenQuestions.Count;
        fixAttempt.Outcome = $"the fixer made no change; it asks the human ({n} open {(n == 1 ? "question" : "questions")})";
        fixAttempt.State = StepStates.Failed;
        // The step's work stands as its last real attempt left it; the checks step waits for the answer.
        target.State = StepStates.Succeeded;
        HashChain.Append(run.History, "attempt.judged", new Dictionary<string, string?>
        {
            ["step"] = target.Name,
            ["attempt"] = fixAttempt.Number.ToString(CultureInfo.InvariantCulture),
            ["state"] = fixAttempt.State,
            ["outcome"] = fixAttempt.Outcome,
        });

        var file = $"{fixAttempt.Folder}/question.md";
        var path = Path.Combine(store.RunDir(run.Id), file.Replace('/', Path.DirectorySeparatorChar));
        File.WriteAllText(path, redactor.Redact(QuestionText(run, target, fixAttempt, checksAttempt, report, summary)), FileUtil.Utf8NoBom);
        run.QuestionFile = file;
        run.QuestionHash = Hashing.Sha256File(path);
        checksStep.State = StepStates.WaitingForHuman;
        HashChain.Append(run.History, "fix.asked", new Dictionary<string, string?>
        {
            ["step"] = checksStep.Name,
            ["attempt"] = $"{target.Name} {fixAttempt.Number}",
            ["file"] = file,
            ["questionHash"] = run.QuestionHash,
            ["questions"] = n.ToString(CultureInfo.InvariantCulture),
        });
        await TransitionAsync(run, RunStates.WaitingForHuman,
            $"the fixer made no change and asks you ({n} open {(n == 1 ? "question" : "questions")}) about checks attempt {checksAttempt.Number}: {ReadCommand(run, Gates.Fix)}").ConfigureAwait(false);
    }

    /// <summary>question.md: what failed, what the fixer did not do and why, its questions, and the files an answer can release.</summary>
    private string QuestionText(RunRecord run, StepRecord target, AttemptRecord fixAttempt, AttemptRecord checksAttempt, ChecksReport report, HandoffSummary summary)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# Fixer question: run {run.Id}\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"The checks failed (checks attempt {checksAttempt.Number}), and the fixer ({target.Name} attempt {fixAttempt.Number}) made no change. ");
        sb.Append("It says that no change its rules allow fixes them, and it asks you.\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"## What failed\n\n{report.Outcome}\n");
        var findings = report.Checks.Where(c => c.State == CheckStates.Failed).SelectMany(c => c.Findings).Where(f => f.IsNew).ToList();
        if (findings.Count > 0)
        {
            sb.Append('\n');
            foreach (var f in findings.Take(MaxFindingsInPrompt))
            {
                var where = f.File is null ? "" : f.Line is null ? $"{f.File}: " : $"{f.File}:{f.Line}: ";
                sb.Append(CultureInfo.InvariantCulture, $"- {where}{f.Rule}: {f.Message}\n");
            }
        }
        if (summary.Intro.Length > 0)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n## What the fixer says\n\n{summary.Intro}\n");
        }
        if (summary.SectionText("Not done") is { Length: > 0 } notDone)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n## What the fixer did not do\n\n{notDone}\n");
        }
        sb.Append(CultureInfo.InvariantCulture, $"\n## The fixer's questions\n\n{summary.SectionText("Open questions")}\n");
        var guard = report.Checks.Where(c => c.Name == "guard").SelectMany(c => c.Findings).Where(f => f.IsNew && f.File is not null).ToList();
        if (guard.Count > 0)
        {
            sb.Append("\n## Files with a guard finding\n\nYour answer can allow the suppression or setting that the guard found in a file, with --allow <file>.\n\n");
            foreach (var file in guard.Select(f => f.File!).Distinct(StringComparer.Ordinal))
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {file}\n");
            }
        }
        if (RedRecord(run) is { Files.Count: > 0 } red)
        {
            var released = Released(run) ?? new HashSet<string>(StringComparer.Ordinal);
            sb.Append("\n## The test writer's locked files\n\nYour answer can let the fixer change some of them, with --allow <file>. Their tests must keep their names and pass.\n\n");
            foreach (var f in red.Files)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {f.Path}{(f.Blob is null ? " (deleted)" : "")}{(released.Contains(f.Path) ? " (already allowed)" : "")}\n");
            }
        }
        return sb.ToString();
    }

    private const int MaxReviewDrafts = 2;

    /// <summary>
    /// The review step. After its checks passed, the reviewer reads the change in a fresh context and with read-only
    /// tools: the spec, the ADRs, the diff and the check report. It gets no transcript, plan or summary of the agents
    /// that wrote the change. The fixed validator checks its report, and an invalid report goes back to it once.
    /// Blocking findings go to the fixer, as a new attempt of the agent step that the checks judged; then the checks
    /// and the review run again. After the step's rounds, or when the fixer changes nothing, the run waits for the
    /// human at the review gate. Returns the step and attempt that decide, whether the run now waits, and whether the
    /// checks must run again.
    /// </summary>
    private async Task<(StepRecord Step, AttemptRecord Attempt, bool Waiting, bool Recheck)> RunReviewStepAsync(
        RunRecord run, int index, Dictionary<string, AgentConfig> agents, CancellationToken ct)
    {
        var step = run.Steps[index];
        var checksIndex = run.Steps.FindIndex(s => s.Name == step.Review);
        var checksStep = run.Steps[checksIndex];
        var target = run.Steps.Take(checksIndex).Last(s => s.Agent is not null);

        // The human sent the review or the change back with a note, and no fix acted on it yet: the fixer goes first.
        if (PendingRejection(run) is { } rejected && step.Attempts.LastOrDefault(a => a.ReviewHash is not null) is { } rejectedReview)
        {
            return await FixReviewAsync(run, step, checksStep, target, rejectedReview, rejected, agents, ct).ConfigureAwait(false);
        }

        var checksAttempt = checksStep.Attempts.Last(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
        var head = LatestCommit(run);
        var files = (await Git.RunAsync(Repo.Root, "ls-tree", "-r", "-z", "--name-only", head).ConfigureAwait(false))
            .Split('\0', StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.Ordinal);
        var diff = redactor.Redact(await Git.RunAsync(Repo.Root, "diff", "--no-color", "--no-ext-diff", run.Pins.BaseCommit, head).ConfigureAwait(false));

        // On a high-risk run a second reviewer on another model reads the change after the first one approves.
        // Both must approve. Either one's blocking findings go to the fixer.
        var reviewer = agents[step.Agent!];
        var reviewers = new List<AgentConfig> { reviewer };
        if (step.SecondOpinion is { } model && model != reviewer.Model && run.Risk?.Level == Factory.Risk.RiskLevels.High)
        {
            reviewers.Add(reviewer.With(model: model));
        }
        AttemptRecord? attempt = null;
        foreach (var who in reviewers)
        {
            // A resumed run keeps a review that approved this commit on this model already.
            if (ApprovingReview(run, step, head, who.Model) is { } done)
            {
                attempt = done;
                continue;
            }
            var (reviewAttempt, review) = await ReviewOnceAsync(run, step, who, checksAttempt, files, diff, head, ct).ConfigureAwait(false);
            attempt = reviewAttempt;
            if (review is null)
            {
                return (step, reviewAttempt, false, false);
            }
            if (review.Verdict == ReviewDocument.Approve)
            {
                continue;
            }
            var rounds = ReviewRounds(run, target);
            if (rounds < step.MaxFixes)
            {
                return await FixReviewAsync(run, step, checksStep, target, reviewAttempt, null, agents, ct).ConfigureAwait(false);
            }
            var blocking = review.BlockingFindings.Count();
            await ReviewGateAsync(run, step, reviewAttempt, reviewAttempt, review, $"{blocking} blocking {(blocking == 1 ? "finding remains" : "findings remain")} after {rounds} review {(rounds == 1 ? "round" : "rounds")}", null).ConfigureAwait(false);
            return (step, reviewAttempt, true, false);
        }
        return (step, attempt!, false, false);
    }

    /// <summary>The latest review of this step that approved <paramref name="head"/> on <paramref name="model"/>, if any.</summary>
    private AttemptRecord? ApprovingReview(RunRecord run, StepRecord step, string head, string model)
    {
        var pinned = run.Pins.Agents.GetValueOrDefault(step.Agent!)?.Model;
        var last = step.Attempts.LastOrDefault(a => a.ReviewHash is not null && a.Commit == head && (a.Model ?? pinned) == model);
        if (last is null)
        {
            return null;
        }
        var path = Path.Combine(store.RunDir(run.Id), last.Folder, "review.md");
        return File.Exists(path) && ReviewDocument.Parse(File.ReadAllText(path)).Verdict == ReviewDocument.Approve ? last : null;
    }

    /// <summary>
    /// One reviewer reads the change. The fixed validator checks its report, and an invalid report goes back to it
    /// once. Returns the last attempt, and the valid review, or null when the reviewer failed or wrote no valid report.
    /// </summary>
    private async Task<(AttemptRecord Attempt, ReviewDocument? Review)> ReviewOnceAsync(
        RunRecord run, StepRecord step, AgentConfig agent, AttemptRecord checksAttempt, HashSet<string> files, string diff, string head, CancellationToken ct)
    {
        IReadOnlyList<string>? errors = null;
        AttemptRecord? attempt = null;
        var who = agent.Model == run.Pins.Agents.GetValueOrDefault(agent.Role)?.Model ? "the reviewer" : $"the second reviewer ({agent.Model})";
        for (var draft = 1; draft <= MaxReviewDrafts; draft++)
        {
            var before = LatestCommit(run);
            var prompt = BuildReviewPrompt(run, step, checksAttempt, errors) + DecisionsSection(run, await AdrIndexAsync(before).ConfigureAwait(false), writer: false);
            attempt = await RunAttemptAsync(run, step, agent, prompt, null, ws => AddReviewInputs(run, ws, checksAttempt, diff), null, ct).ConfigureAwait(false);
            if (attempt.State != StepStates.Succeeded)
            {
                return (attempt, null);
            }
            if (attempt.Commit != before)
            {
                return (Judged(run, step, attempt, $"{who} changed files in the repository"), null);
            }

            var review = ReviewDocument.Parse(ReadResult(run, attempt), files.Contains);
            if (!review.IsValid)
            {
                File.WriteAllText(Path.Combine(store.RunDir(run.Id), attempt.Folder, "review-errors.txt"), string.Join("\n", review.Errors) + "\n", FileUtil.Utf8NoBom);
                Judged(run, step, attempt, $"the review is not valid ({review.Errors.Count} errors): {review.Errors[0]}");
                await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: review not valid").ConfigureAwait(false);
                errors = review.Errors;
                continue;
            }

            var path = Path.Combine(store.RunDir(run.Id), attempt.Folder, "review.md");
            File.WriteAllText(path, redactor.Redact(review.Render()), FileUtil.Utf8NoBom);
            attempt.ReviewHash = Hashing.Sha256File(path);
            var blocking = review.BlockingFindings.Count();
            var minor = review.MinorFindings.Count();
            attempt.Outcome = review.Verdict == ReviewDocument.Approve
                ? $"{who} approves ({minor} minor findings)"
                : $"{who} asks for changes ({blocking} blocking, {minor} minor findings)";
            HashChain.Append(run.History, "review.done", new Dictionary<string, string?>
            {
                ["step"] = step.Name,
                ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
                ["reviewHash"] = attempt.ReviewHash,
                ["commit"] = head,
                ["model"] = attempt.Model,
                ["verdict"] = review.Verdict,
                ["blocking"] = blocking.ToString(CultureInfo.InvariantCulture),
                ["minor"] = minor.ToString(CultureInfo.InvariantCulture),
            });
            store.Save(run);
            await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: {review.Verdict}").ConfigureAwait(false);
            progress?.Report($"step {step.Name}, attempt {attempt.Number}: {attempt.Outcome}");
            return (attempt, review);
        }
        return (attempt!, null);
    }

    /// <summary>
    /// The fixer gets the review's findings, and the human's note when the human sent the review back. When it changes
    /// the code, the checks and the review run again; when it changes nothing, the run waits at the review gate.
    /// </summary>
    private async Task<(StepRecord Step, AttemptRecord Attempt, bool Waiting, bool Recheck)> FixReviewAsync(
        RunRecord run, StepRecord step, StepRecord checksStep, StepRecord target, AttemptRecord reviewAttempt, GateDecision? rejected,
        Dictionary<string, AgentConfig> agents, CancellationToken ct)
    {
        var reviewPath = Path.Combine(store.RunDir(run.Id), reviewAttempt.Folder, "review.md");
        var review = ReviewDocument.Parse(File.ReadAllText(reviewPath));
        int? round = rejected is null ? ReviewRounds(run, target) + 1 : null;
        // Until the checks pass again on the fixed code, the review is not done.
        step.State = StepStates.Pending;
        var before = LatestCommit(run);
        var prompt = BuildReviewFixPrompt(run, target, step, reviewAttempt, review, round, rejected)
            + DecisionsSection(run, await AdrIndexAsync(before).ConfigureAwait(false), writer: false);
        var fixAttempt = await RunAttemptAsync(run, target, agents[step.FixAgent!], prompt, null,
            ws => File.Copy(reviewPath, Path.Combine(ws.InputDir, "review.md"), overwrite: true), null, ct, rejected?.Hash ?? reviewAttempt.ReviewHash).ConfigureAwait(false);
        if (fixAttempt.State != StepStates.Succeeded)
        {
            return (target, fixAttempt, false, false);
        }
        if (fixAttempt.Commit == before && rejected?.Gate == Gates.Change)
        {
            // The human sent the approved change back, and the fixer changed nothing: the change gate shows its answer.
            fixAttempt.Outcome = "the fixer made no change for the human's note";
            fixAttempt.State = StepStates.Failed;
            target.State = StepStates.Succeeded;
            step.State = StepStates.Succeeded;
            HashChain.Append(run.History, "attempt.judged", new Dictionary<string, string?>
            {
                ["step"] = target.Name,
                ["attempt"] = fixAttempt.Number.ToString(CultureInfo.InvariantCulture),
                ["state"] = fixAttempt.State,
                ["outcome"] = fixAttempt.Outcome,
            });
            store.Save(run);
            return (step, reviewAttempt, false, false);
        }
        if (fixAttempt.Commit == before)
        {
            fixAttempt.Outcome = "the fixer made no change for the review findings";
            fixAttempt.State = StepStates.Failed;
            // The step's work stands as its last real attempt left it; the review step waits for the human.
            target.State = StepStates.Succeeded;
            HashChain.Append(run.History, "attempt.judged", new Dictionary<string, string?>
            {
                ["step"] = target.Name,
                ["attempt"] = fixAttempt.Number.ToString(CultureInfo.InvariantCulture),
                ["state"] = fixAttempt.State,
                ["outcome"] = fixAttempt.Outcome,
            });
            var n = review.BlockingFindings.Count();
            await ReviewGateAsync(run, step, reviewAttempt, fixAttempt, review,
                $"the fixer made no change for {(n == 1 ? "its blocking finding" : $"its {n} blocking findings")}", ReadResult(run, fixAttempt)).ConfigureAwait(false);
            return (step, fixAttempt, true, false);
        }
        checksStep.State = StepStates.Pending;
        store.Save(run);
        return (target, fixAttempt, false, true);
    }

    /// <summary>The run waits at the review gate with review-gate.md, in the folder of the attempt that ended the rounds.</summary>
    private async Task ReviewGateAsync(RunRecord run, StepRecord step, AttemptRecord reviewAttempt, AttemptRecord gateAttempt, ReviewDocument review, string why, string? fixerSummary)
    {
        var file = $"{gateAttempt.Folder}/review-gate.md";
        var path = Path.Combine(store.RunDir(run.Id), file.Replace('/', Path.DirectorySeparatorChar));
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# Review gate: run {run.Id}\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"The reviewer asks for changes (`{reviewAttempt.Folder}/review.md`), and {why}. ");
        sb.Append("The deterministic checks passed on the change. Decide:\n\n");
        sb.Append("- Approve: the change goes on as it is. The summary of the run lists the findings.\n");
        sb.Append("- Reject with a note: the fixer gets the findings and your note. Then the checks and the review run again.\n");
        sb.Append("- Cancel: the run stops.\n\n");
        sb.Append(Demote(review.Render()));
        if (!string.IsNullOrWhiteSpace(fixerSummary))
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n## What the fixer says\n\n{Demote(fixerSummary.Trim()).TrimEnd()}\n");
        }
        File.WriteAllText(path, redactor.Redact(sb.ToString()), FileUtil.Utf8NoBom);
        run.ReviewFile = file;
        run.ReviewHash = Hashing.Sha256File(path);
        step.State = StepStates.WaitingForHuman;
        var n = review.BlockingFindings.Count();
        HashChain.Append(run.History, "review.gate", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["file"] = file,
            ["gateHash"] = run.ReviewHash,
            ["reviewHash"] = reviewAttempt.ReviewHash,
            ["blocking"] = n.ToString(CultureInfo.InvariantCulture),
            ["why"] = why,
        });
        await TransitionAsync(run, RunStates.WaitingForHuman,
            $"the reviewer asks for changes ({n} blocking {(n == 1 ? "finding" : "findings")}), and {why}: {ReadCommand(run, Gates.Review)}").ConfigureAwait(false);
    }

    /// <summary>Headings one level down, so a document reads as a section of another.</summary>
    private static string Demote(string markdown) =>
        string.Join('\n', markdown.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').Select(l => l.StartsWith('#') ? "#" + l : l)) + "\n";

    /// <summary>The review rounds that the fixer used: its fixes for a review, not those after a human's rejection, nor paused or abandoned ones.</summary>
    private static int ReviewRounds(RunRecord run, StepRecord target)
    {
        var human = run.Decisions.Where(d => d.Gate is Gates.Review or Gates.Change).Select(d => d.Hash).ToHashSet(StringComparer.Ordinal);
        return target.Attempts.Count(a => a.Reviews is not null && !human.Contains(a.Reviews) && a.State is not (StepStates.PausedQuota or StepStates.Abandoned));
    }

    /// <summary>The human's latest rejection at the review gate or the change gate, when no fix attempt has acted on it yet.</summary>
    private static GateDecision? PendingRejection(RunRecord run)
    {
        var last = run.Decisions.LastOrDefault(d => d.Gate is Gates.Review or Gates.Change);
        return last is { Decision: GateDecision.Rejected }
            && !run.Steps.SelectMany(s => s.Attempts).Any(a => a.Reviews == last.Hash && a.State is not (StepStates.PausedQuota or StepStates.Abandoned))
            ? last
            : null;
    }

    /// <summary>The reviewer's inputs: the whole change as a diff, and the report and logs of the checks that passed on it.</summary>
    private void AddReviewInputs(RunRecord run, Workspace workspace, AttemptRecord checksAttempt, string diff)
    {
        File.WriteAllText(Path.Combine(workspace.InputDir, "change.diff"), diff.EndsWith('\n') ? diff : diff + "\n", FileUtil.Utf8NoBom);
        workspace.CopyInputTree(Path.Combine(store.RunDir(run.Id), checksAttempt.Folder), "checks");
    }

    private string BuildReviewPrompt(RunRecord run, StepRecord step, AttemptRecord checksAttempt, IReadOnlyList<string>? validatorErrors)
    {
        // A planted change of the benchmark has no tests of its own, and the reviewer must not judge it by that.
        var passed = run.Purpose == RunPurposes.Benchmark && !run.Steps.Any(s => s.Red is not null)
            ? "build, analyzers and tests. The change leaves out the new tests that the spec asks for on purpose: do not report that they are missing."
            : "build, analyzers, tests, the tests written first, and the proof that the tests need the change.";
        var sb = new StringBuilder();
        sb.Append(ApprovedSpec(run) is { } spec
            ? $"# What the change must do\n\nThe human approved this spec. The change must do what it says, and nothing it rules out.\n\n{spec.TrimEnd()}\n"
            : $"# What the change must do\n\n{run.Request}\n");
        sb.Append(CultureInfo.InvariantCulture, $"""

            # Review the change

            Another agent wrote the change. The deterministic checks passed on it: {passed} Find what they cannot find: logic errors, missed cases, wrong behavior against the spec, and risks.

            - /workspace holds the repository at the head commit {LatestCommit(run)}. Read it. Do not change it.
            - /factory/input/change.diff is the whole change: `git diff {run.Pins.BaseCommit} {LatestCommit(run)}`.
            - /factory/input/checks/checks.json is the check report (checks attempt {checksAttempt.Number}): the criteria table, the changed-line coverage, and the analyzer findings that did not fail the checks.
            {(ApprovedSpec(run) is null ? "" : "- /factory/input/spec.md is the approved spec.\n")}
            Write your final message as the review report that your skill describes. It is your whole output.

            # Context

            - Run: {run.Id}
            - Step: {step.Name}
            - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}

            """);
        if (validatorErrors is { Count: > 0 })
        {
            sb.Append("\n# The validator rejected your last report\n\nWrite the whole report again, and fix these errors:\n\n");
            foreach (var e in validatorErrors)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {e}\n");
            }
        }
        return redactor.Redact(sb.ToString());
    }

    /// <param name="round">The review round of this fix; null for the fix after the human's rejection, which does not count.</param>
    private string BuildReviewFixPrompt(RunRecord run, StepRecord target, StepRecord step, AttemptRecord reviewAttempt, ReviewDocument review, int? round, GateDecision? rejected)
    {
        var note = rejected?.Reason;
        var change = rejected?.Gate == Gates.Change;
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"{TaskSection(run)}\n");
        if (change)
        {
            sb.Append("# The human sent the change back\n\n");
            sb.Append("The deterministic checks passed on the change, and the reviewer approved it. Then the human read it at the change gate, and sent it back with the note below. ");
            sb.Append("The reviewer's report is /factory/input/review.md.\n");
        }
        else
        {
            sb.Append("# The review asks for changes\n\n");
            sb.Append("The deterministic checks passed on the change. Then a reviewer read it, and it asks for these changes. Its report is /factory/input/review.md.\n");
        }
        if (review.BlockingFindings.Any())
        {
            sb.Append("\n## Blocking findings\n\n");
        }
        foreach (var f in review.BlockingFindings)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- **{f.Id}** `{f.Location}`: {f.Claim}\n");
            sb.Append(CultureInfo.InvariantCulture, $"  Counterexample: {f.Counterexample}\n");
            if (f.Criterion is { } c)
            {
                sb.Append(CultureInfo.InvariantCulture, $"  Criterion: {c}\n");
            }
        }
        if (review.MinorFindings.Any())
        {
            sb.Append("\n## Minor findings\n\nFix a minor finding only when the fix is small and safe. Leave the others.\n\n");
            foreach (var f in review.MinorFindings)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- **{f.Id}** `{f.Location}`: {f.Claim}\n");
            }
        }
        if (note is not null)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n# The human's note\n\nThe human read the {(change ? "change" : "review")} and sent the change back with this note. It is a decision of the human: follow it exactly. It overrides the findings where they differ.\n\n{note}\n");
        }
        sb.Append(CultureInfo.InvariantCulture, $"""

            # What to do

            - {(change ? "Do what the human's note asks. Add or change a test that shows it, when a test can." : "Check each blocking finding against the code first. When its counterexample is real, fix the cause. Add or change a test that shows it, when a test can.")}
            - A reviewer can be wrong. When a finding is wrong, do not change code for it. Under "Not done", say why, with the file and line that show it.
            - When {(change ? "the note needs no change" : "no finding needs a change")}, change no files. The run then waits for the human, who reads your summary.
            - Keep the change doing its task. After your fix, the checks run again, and then the review.

            # Context

            - Run: {run.Id}
            - Step: {target.Name}, {(round is { } n ? $"review round {n} of {step.MaxFixes}" : "a fix after the human's note")}.
            - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}
            - You are in /workspace on branch {run.WorkBranch}, at commit {LatestCommit(run)}.
            - The change so far: `git diff {run.Pins.BaseCommit} HEAD`.
            - The review: /factory/input/review.md ({reviewAttempt.Folder}).

            """);
        if (RedRecord(run) is { } red)
        {
            sb.Append(TestsSection(red, Released(run), HoldoutRecord(run) is not null));
        }
        sb.Append(AnswersSection(run));
        return redactor.Redact(sb.ToString());
    }

    private const int MaxPlanDrafts = 2;

    /// <summary>
    /// The plan step. First the static rules rate the approved spec, once per run: that level is a floor. Then the
    /// planner reads the spec and the repository, read-only, and writes a plan with its own level; the fixed validator
    /// checks it, and an invalid plan goes back once. The run's level before coding is the higher of the two. A
    /// high-risk plan waits for the human at the plan gate; a rejected plan goes back to the planner with the reason.
    /// Returns the last attempt, and whether the run now waits.
    /// </summary>
    private async Task<(AttemptRecord Attempt, bool Waiting)> RunPlanStepAsync(RunRecord run, StepRecord step, AgentConfig agent, CancellationToken ct)
    {
        var runDir = store.RunDir(run.Id);
        var rules = RunConfig.Risk(runDir, run.Pins.Risk ?? throw new FactoryException($"Run {run.Id} has a plan step but no risk rules."));
        if (run.Risk is null)
        {
            var rated = Factory.Risk.RiskRater.RateSpec(rules, ApprovedSpec(run) ?? run.Request, run.Adr is not null);
            var path = Path.Combine(runDir, "risk", "spec.json");
            FactoryJson.Write(path, rated);
            run.Risk = new RiskRecord { Spec = rated.Level, SpecHash = Hashing.Sha256File(path) };
            HashChain.Append(run.History, "risk.rated", new Dictionary<string, string?>
            {
                ["stage"] = rated.Stage,
                ["level"] = rated.Level,
                ["rules"] = rated.Matches.Count == 0 ? null : string.Join(",", rated.Matches.Select(m => m.Rule)),
                ["riskHash"] = run.Risk.SpecHash,
                ["file"] = "risk/spec.json",
            });
            store.Save(run);
            progress?.Report($"risk of the spec: {rated.Summary}");
        }
        var assessment = FactoryJson.Read<Factory.Risk.RiskAssessment>(Path.Combine(runDir, "risk", "spec.json"));
        var rejected = run.Decisions.LastOrDefault(d => d.Gate == Gates.Plan) is { Decision: GateDecision.Rejected } r && r.Hash == run.PlanHash ? r : null;

        IReadOnlyList<string>? errors = null;
        AttemptRecord? attempt = null;
        for (var draft = 1; draft <= MaxPlanDrafts; draft++)
        {
            var before = LatestCommit(run);
            var prompt = BuildPlanPrompt(run, assessment, errors, rejected) + DecisionsSection(run, await AdrIndexAsync(before).ConfigureAwait(false), writer: false);
            attempt = await RunAttemptAsync(run, step, agent, prompt, null,
                ws => File.Copy(Path.Combine(runDir, "risk", "spec.json"), Path.Combine(ws.InputDir, "risk.json"), overwrite: true), null, ct).ConfigureAwait(false);
            if (attempt.State != StepStates.Succeeded)
            {
                return (attempt, false);
            }
            if (attempt.Commit != before)
            {
                return (Judged(run, step, attempt, "the planner changed files in the repository"), false);
            }
            var plan = PlanDocument.Parse(ReadResult(run, attempt));
            if (!plan.IsValid)
            {
                File.WriteAllText(Path.Combine(runDir, attempt.Folder, "plan-errors.txt"), string.Join("\n", plan.Errors) + "\n", FileUtil.Utf8NoBom);
                Judged(run, step, attempt, $"the plan is not valid ({plan.Errors.Count} errors): {plan.Errors[0]}");
                await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: plan not valid").ConfigureAwait(false);
                errors = plan.Errors;
                continue;
            }

            var level = plan.LevelOver(run.Risk.Spec);
            run.PlanHash = WriteDraft(run.Id, "plan.md", redactor.Redact(plan.Text));
            run.Risk.Planner = plan.Risk;
            run.Risk.Planned = level;
            run.PlanGated = level == Factory.Risk.RiskLevels.High;
            attempt.Outcome = $"the planner rates the risk {plan.Risk}; the run is {level} before coding";
            HashChain.Append(run.History, "plan.drafted", new Dictionary<string, string?>
            {
                ["step"] = step.Name,
                ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
                ["planHash"] = run.PlanHash,
                ["planner"] = plan.Risk,
                ["spec"] = run.Risk.Spec,
                ["level"] = level,
                ["gate"] = run.PlanGated ? "yes" : null,
            });
            progress?.Report($"step {step.Name}, attempt {attempt.Number}: {attempt.Outcome}");
            if (!run.PlanGated)
            {
                store.Save(run);
                await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name}: risk {level}").ConfigureAwait(false);
                return (attempt, false);
            }
            step.State = StepStates.WaitingForHuman;
            var why = assessment.Matches.Count == 0 ? $"the planner rates it {plan.Risk}" : $"rules: {string.Join(", ", assessment.Matches.Select(m => m.Rule))}; planner: {plan.Risk}";
            await TransitionAsync(run, RunStates.WaitingForHuman,
                $"the plan waits for approval (risk high: {why}): factory approve {run.Id}").ConfigureAwait(false);
            return (attempt, true);
        }
        return (attempt!, false);
    }

    private string BuildPlanPrompt(RunRecord run, Factory.Risk.RiskAssessment assessment, IReadOnlyList<string>? validatorErrors, GateDecision? rejected)
    {
        var sb = new StringBuilder();
        sb.Append(ApprovedSpec(run) is { } spec
            ? $"# Spec\n\nThe human approved this spec. Plan the change, and rate its risk. Nobody has written a test or code for it yet.\n\n{spec.TrimEnd()}\n"
            : $"# Task\n\n{run.Request}\n");
        sb.Append(CultureInfo.InvariantCulture, $"\n# The static rules rated the spec: {assessment.Level}\n\n");
        if (assessment.Matches.Count == 0)
        {
            sb.Append("No rule matches the spec. The rules rate the change again when it is written.\n");
        }
        else
        {
            sb.Append("These rules matched. Your level counts only when it is higher.\n\n");
            foreach (var m in assessment.Matches)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {m}\n");
            }
        }
        sb.Append("\nThe full rating is /factory/input/risk.json.\n");
        if (rejected is not null && File.Exists(Path.Combine(store.RunDir(run.Id), "plan.md")))
        {
            sb.Append(CultureInfo.InvariantCulture, $"""

                # The human rejected the last plan

                Their reason: {rejected.Reason}

                Write a new plan that answers the reason. Keep what the reason does not change.

                ## The rejected plan

                {File.ReadAllText(Path.Combine(store.RunDir(run.Id), "plan.md")).TrimEnd()}

                """);
        }
        if (validatorErrors is { Count: > 0 })
        {
            sb.Append("\n# The validator rejected your last plan\n\nWrite the whole plan again, and fix these errors:\n\n");
            foreach (var e in validatorErrors)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {e}\n");
            }
        }
        sb.Append(CultureInfo.InvariantCulture, $"""

            # Context

            - Run: {run.Id}
            - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}
            - /workspace holds the repository at the base commit. Read it. Do not change it.

            """);
        return redactor.Redact(sb.ToString());
    }

    /// <summary>The plan for the implementer: a guide, under the spec and the tests.</summary>
    private string PlanSection(RunRecord run)
    {
        var path = Path.Combine(store.RunDir(run.Id), "plan.md");
        if (run.PlanHash is null || !File.Exists(path))
        {
            return "";
        }
        var approved = run.Decisions.Any(d => d.Gate == Gates.Plan && d.Decision == GateDecision.Approved && d.Hash == run.PlanHash);
        return $"\n# The plan\n\nA planner read the spec and the repository before the tests were written{(approved ? ", and the human approved its plan" : "")}. " +
            "It is in /factory/input/plan.md. Follow it where it fits. The spec and the tests decide: where the plan differs from them, follow them, and say so in your summary.\n\n" +
            Demote(File.ReadAllText(path).Trim());
    }

    private void AddPlanInput(RunRecord run, Workspace workspace)
    {
        var path = Path.Combine(store.RunDir(run.Id), "plan.md");
        if (run.PlanHash is not null && File.Exists(path))
        {
            File.Copy(path, Path.Combine(workspace.InputDir, "plan.md"), overwrite: true);
        }
    }

    /// <summary>The implementer's effort follows the risk before coding: one level lower when low, one higher when high.</summary>
    private static AgentConfig EffortFor(RunRecord run, AgentConfig agent)
    {
        var levels = AgentConfig.EffortLevels;
        var index = levels.ToList().IndexOf(agent.Effort);
        var shift = run.Risk?.Planned switch
        {
            Factory.Risk.RiskLevels.Low => -1,
            Factory.Risk.RiskLevels.High => 1,
            _ => 0,
        };
        return index < 0 || shift == 0 ? agent : agent.With(effort: levels[Math.Clamp(index + shift, 0, levels.Count - 1)]);
    }

    /// <summary>
    /// Rates the change from the base commit to <paramref name="head"/> with the run's static rules, and saves the
    /// rating as risk.json in <paramref name="dir"/>. Returns its hash and level.
    /// </summary>
    private async Task<(string Hash, string Level)> RateChangeAsync(RunRecord run, string dir, string relDir, StepRecord step, int attempt, string head)
    {
        var rules = RunConfig.Risk(store.RunDir(run.Id), run.Pins.Risk!);
        var change = await Factory.Risk.RiskChange.ReadAsync(Repo.Root, run.Pins.BaseCommit, head, rules.Low.TextOnlyCode).ConfigureAwait(false);
        var rated = Factory.Risk.RiskRater.RateChange(rules, change, run.Adr is not null, head);
        var path = Path.Combine(dir, "risk.json");
        FactoryJson.Write(path, rated);
        var hash = Hashing.Sha256File(path);
        var before = run.Risk?.Level;
        run.Risk ??= new RiskRecord { Spec = Factory.Risk.RiskLevels.Low, SpecHash = "" };
        run.Risk.Change = rated.Level;
        run.Risk.ChangeCommit = head;
        HashChain.Append(run.History, "risk.rated", new Dictionary<string, string?>
        {
            ["stage"] = rated.Stage,
            ["step"] = step.Name,
            ["attempt"] = attempt.ToString(CultureInfo.InvariantCulture),
            ["commit"] = head,
            ["level"] = rated.Level,
            ["rules"] = rated.Matches.Count == 0 ? null : string.Join(",", rated.Matches.Select(m => m.Rule)),
            ["riskHash"] = hash,
            ["file"] = $"{relDir}/risk.json",
        });
        var rose = before is not null && Factory.Risk.RiskLevels.Rank(run.Risk.Level) > Factory.Risk.RiskLevels.Rank(before) ? $"; the run's risk rises from {before} to {run.Risk.Level}" : "";
        progress?.Report($"risk of the change at {head[..12]}: {rated.Summary}{rose}");
        return (hash, rated.Level);
    }

    /// <summary>
    /// The change gate, at the end of the run. A low-risk change goes on. A medium- or high-risk change waits until the
    /// human approves exactly its work commit. Returns whether the run now waits.
    /// </summary>
    private async Task<bool> ChangeGateAsync(RunRecord run, StepRecord step)
    {
        var head = LatestCommit(run);
        if (run.Pins.Risk is not null && run.Risk?.ChangeCommit != head)
        {
            // Every passing checks run rates its commit; a head without one gets its rating here.
            var n = step.Attempts.Count + run.History.Count(h => h.Type == "change.gate") + 1;
            var rel = $"steps/{step.FolderName}/rating-{n}";
            var dir = Path.Combine(store.RunDir(run.Id), rel.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(dir);
            await RateChangeAsync(run, dir, rel, step, 0, head).ConfigureAwait(false);
        }
        var level = run.Risk?.Level ?? Factory.Risk.RiskLevels.Medium;
        // Without a human, the evidence must be intact here. If it is not, the change waits, and approve says what is wrong.
        var broken = level == Factory.Risk.RiskLevels.Low && RunVerifier.Verify(store.RunDir(run.Id), run).Count > 0;
        if (level == Factory.Risk.RiskLevels.Low && !broken)
        {
            step.State = StepStates.Succeeded;
            HashChain.Append(run.History, "change.auto", new Dictionary<string, string?>
            {
                ["step"] = step.Name,
                ["commit"] = head,
                ["risk"] = level,
            });
            store.Save(run);
            progress?.Report($"run {run.Id}: low risk; the change goes on without approval");
            return false;
        }

        var number = run.History.Count(h => h.Type == "change.gate") + 1;
        var file = $"steps/{step.FolderName}/change-{number}.md";
        var path = Path.Combine(store.RunDir(run.Id), file.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, redactor.Redact(await ChangeTextAsync(run, head).ConfigureAwait(false)), FileUtil.Utf8NoBom);
        run.ChangeFile = file;
        run.ChangeHash = Hashing.Sha256File(path);
        step.State = StepStates.WaitingForHuman;
        HashChain.Append(run.History, "change.gate", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["file"] = file,
            ["gateHash"] = run.ChangeHash,
            ["commit"] = head,
            ["risk"] = level,
        });
        await TransitionAsync(run, RunStates.WaitingForHuman,
            $"commit {head[..12]} waits for your approval (risk {level}{(broken ? ", but its evidence is not intact" : "")}): factory approve {run.Id}").ConfigureAwait(false);
        return true;
    }

    /// <summary>The change gate file: the commit, why it has its risk, what changed, and what the checks and the review found.</summary>
    private async Task<string> ChangeTextAsync(RunRecord run, string head)
    {
        var runDir = store.RunDir(run.Id);
        var risk = run.Risk!;
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# Change approval: run {run.Id}\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"Commit `{head}` on `{run.WorkBranch}`, from `{run.Pins.BaseBranch}` at `{run.Pins.BaseCommit[..12]}`.\n\n");
        sb.Append("You approve exactly this commit. A later commit of the work branch needs a new approval.\n\n");

        sb.Append(CultureInfo.InvariantCulture, $"## Risk: {risk.Level}\n\n");
        var planned = risk.Planned ?? risk.Spec;
        var planApproved = run.Decisions.Any(d => d.Gate == Gates.Plan && d.Decision == GateDecision.Approved && d.Hash == run.PlanHash);
        sb.Append(CultureInfo.InvariantCulture, $"- Before coding: {planned} (the static rules on the spec: {risk.Spec}; the planner: {risk.Planner ?? "none"}).");
        sb.Append(planApproved ? " You approved the plan.\n" : run.PlanHash is null ? "\n" : " The plan did not need your approval.\n");
        var rating = LatestChangeRating(run);
        if (rating is not null)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- The change: {rating.Level}, {rating.Lines} changed lines in {rating.Files} files.");
            sb.Append(rating.Matches.Count == 0 ? $" {rating.LowReason ?? "No rule matches it."}\n" : "\n");
            foreach (var m in rating.Matches)
            {
                sb.Append(CultureInfo.InvariantCulture, $"  - {m}\n");
            }
        }
        if (risk.Level == Factory.Risk.RiskLevels.High && !planApproved)
        {
            sb.Append("- The risk is high only after coding. No human approved a plan before the code was written.\n");
        }

        var stat = await Git.RunAsync(Repo.Root, "-c", "core.quotepath=false", "diff", "--stat=120", "--no-color", run.Pins.BaseCommit, head).ConfigureAwait(false);
        sb.Append(CultureInfo.InvariantCulture, $"\n## What changed\n\n```\n{stat.TrimEnd()}\n```\n\nThe diff: `git diff {run.Pins.BaseCommit[..12]} {head[..12]}`\n");

        var lastChecks = run.Steps.Where(s => s.Checks is not null).SelectMany(s => s.Attempts).LastOrDefault(a => a.ReportHash is not null && a.Commit == head);
        if (lastChecks is not null && File.Exists(Path.Combine(runDir, lastChecks.Folder, "checks.json")))
        {
            var report = FactoryJson.Read<ChecksReport>(Path.Combine(runDir, lastChecks.Folder, "checks.json"));
            sb.Append(CultureInfo.InvariantCulture, $"\n## Checks\n\n- {report.Outcome} (`{lastChecks.Folder}/checks.json`)\n");
            if (report.Criteria.Count > 0)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- Acceptance criteria: {Traceability.Summary(report.Criteria)}\n");
            }
            sb.Append(CultureInfo.InvariantCulture, $"- Proof: {report.Proof.Summary}\n- Coverage: {report.Coverage.Summary}\n- Packages: {report.Audit.Summary}\n");
            if (report.Holdout is { } hidden)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- Hidden tests: {hidden.Summary} (`{HoldoutFolder(lastChecks.Folder)}/holdout.json`)\n");
            }
        }

        var reviews = run.Steps.Where(s => s.Review is not null).SelectMany(s => s.Attempts).Where(a => a.ReviewHash is not null && a.Commit == head).ToList();
        if (reviews.Count > 0)
        {
            sb.Append("\n## Review\n\n");
            foreach (var a in reviews)
            {
                var review = ReviewDocument.Parse(File.ReadAllText(Path.Combine(runDir, a.Folder, "review.md")));
                sb.Append(CultureInfo.InvariantCulture, $"- {a.Outcome} (`{a.Folder}/review.md`)\n");
                foreach (var f in review.Findings)
                {
                    sb.Append(CultureInfo.InvariantCulture, $"  - **{f.Id}** {f.Severity} `{f.Location}`: {f.Claim}\n");
                }
            }
        }
        foreach (var d in run.Decisions.Where(d => d.Gate == Gates.Review && d.Decision == GateDecision.Approved))
        {
            sb.Append(CultureInfo.InvariantCulture, $"- You accepted the change with blocking review findings at {d.At:yyyy-MM-dd HH:mm} UTC.\n");
        }

        // The human's last note at this gate, and the fixer's answer when it changed nothing.
        if (run.Decisions.LastOrDefault(d => d.Gate == Gates.Change) is { Decision: GateDecision.Rejected } note)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n## Your last note\n\n{note.Reason}\n");
            var fix = run.Steps.SelectMany(s => s.Attempts).LastOrDefault(a => a.Reviews == note.Hash);
            if (fix is { State: StepStates.Failed } && fix.Commit == head)
            {
                var answer = ReadResult(run, fix).Trim();
                sb.Append(CultureInfo.InvariantCulture, $"\nThe fixer made no change for it.{(answer.Length == 0 ? "\n" : $" What it says:\n\n{Demote(Demote(answer)).TrimEnd()}\n")}");
            }
            else if (fix is { State: StepStates.Succeeded })
            {
                sb.Append("\nThe fixer changed the code for it; the checks and the review ran again on this commit.\n");
            }
        }
        sb.Append(CultureInfo.InvariantCulture, $"""

            ## Decide

            - Approve: `factory approve {run.Id} --sha {head[..12]}`
            - Send it back with a note: `factory reject {run.Id} --reason "<what to change>"`. The fixer gets the note; then the checks, the review and this gate run again.
            - Stop: `factory cancel {run.Id} --reason "<why>"`

            """);
        return sb.ToString();
    }

    /// <summary>The latest rating of the change, from risk.json of the last attempt that has one.</summary>
    private Factory.Risk.RiskAssessment? LatestChangeRating(RunRecord run)
    {
        var entry = run.History.LastOrDefault(h => h.Type == "risk.rated" && h.Data.GetValueOrDefault("stage") == Factory.Risk.RiskAssessment.ChangeStage);
        var file = entry?.Data.GetValueOrDefault("file");
        var path = file is null ? null : Path.Combine(store.RunDir(run.Id), file.Replace('/', Path.DirectorySeparatorChar));
        return path is not null && File.Exists(path) ? FactoryJson.Read<Factory.Risk.RiskAssessment>(path) : null;
    }

    private const int MaxSpecDrafts = 2;

    /// <summary>
    /// The spec step: the spec writer drafts, the fixed validator checks the draft, and a valid draft waits for the
    /// human. An invalid draft goes back to the spec writer once, with the validator's errors. The draft is an ADR when
    /// the request raises an architecture question and the run has no accepted ADR yet; after the human accepts it,
    /// the step runs again for the spec.
    /// Returns the last attempt, and whether the run now waits at the gate.
    /// </summary>
    private async Task<(AttemptRecord Attempt, bool Waiting)> RunSpecStepAsync(RunRecord run, StepRecord step, AgentConfig agent, CancellationToken ct)
    {
        var recentCommits = await Git.RunAsync(Repo.Root, "log", "--oneline", "--no-decorate", "-n", "50", run.Pins.BaseCommit).ConfigureAwait(false);
        IReadOnlyList<string>? errors = null;
        AttemptRecord? attempt = null;
        for (var draft = 1; draft <= MaxSpecDrafts; draft++)
        {
            var before = LatestCommit(run);
            var adrs = await AdrIndexAsync(before).ConfigureAwait(false);
            attempt = await RunAttemptAsync(run, step, agent, BuildSpecPrompt(run, errors, DecisionsSection(run, adrs, writer: true)), null, ws => AddSpecInputs(run, ws, recentCommits), null, ct).ConfigureAwait(false);
            if (attempt.State != StepStates.Succeeded)
            {
                return (attempt, false);
            }
            if (attempt.Commit != before)
            {
                return (Judged(run, step, attempt, "the spec writer changed files in the repository"), false);
            }

            var resultPath = Path.Combine(store.RunDir(run.Id), attempt.Folder, "agent-output", "result.md");
            var raw = File.Exists(resultPath) ? File.ReadAllText(resultPath) : "";
            if (AdrDocument.IsAdr(raw))
            {
                var adr = AdrDocument.Parse(raw);
                var adrErrors = AdrErrors(run, adr, adrs);
                if (adrErrors.Count > 0)
                {
                    File.WriteAllText(Path.Combine(store.RunDir(run.Id), attempt.Folder, "adr-errors.txt"), string.Join("\n", adrErrors) + "\n", FileUtil.Utf8NoBom);
                    Judged(run, step, attempt, $"the ADR is not valid ({adrErrors.Count} errors): {adrErrors[0]}");
                    await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: ADR not valid").ConfigureAwait(false);
                    errors = adrErrors;
                    continue;
                }
                run.AdrHash = WriteDraft(run.Id, "adr.md", adr.Text);
                step.State = StepStates.WaitingForHuman;
                HashChain.Append(run.History, "adr.drafted", new Dictionary<string, string?>
                {
                    ["step"] = step.Name,
                    ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
                    ["adrHash"] = run.AdrHash,
                    ["options"] = adr.Options.Count.ToString(CultureInfo.InvariantCulture),
                    ["chosen"] = adr.Chosen,
                    ["supersedes"] = adr.Supersedes.Count == 0 ? null : string.Join(",", adr.Supersedes.Select(n => n.ToString("D4", CultureInfo.InvariantCulture))),
                    ["openQuestions"] = adr.OpenQuestions.Count.ToString(CultureInfo.InvariantCulture),
                });
                var open = adr.OpenQuestions.Count == 0 ? "" : $", {adr.OpenQuestions.Count} open questions";
                await TransitionAsync(run, RunStates.WaitingForHuman,
                    $"an ADR waits for approval ({adr.Options.Count} options, chosen: {adr.Chosen}{open}): factory approve {run.Id}").ConfigureAwait(false);
                return (attempt, true);
            }
            var spec = SpecDocument.Parse(raw);
            if (!spec.IsValid)
            {
                File.WriteAllText(Path.Combine(store.RunDir(run.Id), attempt.Folder, "spec-errors.txt"), string.Join("\n", spec.Errors) + "\n", FileUtil.Utf8NoBom);
                Judged(run, step, attempt, $"the spec is not valid ({spec.Errors.Count} errors): {spec.Errors[0]}");
                await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: spec not valid").ConfigureAwait(false);
                errors = spec.Errors;
                continue;
            }

            run.SpecHash = WriteSpec(run.Id, spec);
            step.State = StepStates.WaitingForHuman;
            HashChain.Append(run.History, "spec.drafted", new Dictionary<string, string?>
            {
                ["step"] = step.Name,
                ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
                ["specHash"] = run.SpecHash,
                ["criteria"] = spec.Criteria.Count.ToString(CultureInfo.InvariantCulture),
                ["openQuestions"] = spec.OpenQuestions.Count.ToString(CultureInfo.InvariantCulture),
            });
            var questions = spec.OpenQuestions.Count == 0 ? "" : $", {spec.OpenQuestions.Count} open questions";
            await TransitionAsync(run, RunStates.WaitingForHuman,
                $"the spec waits for approval ({spec.Criteria.Count} acceptance criteria{questions}): factory approve {run.Id}").ConfigureAwait(false);
            return (attempt, true);
        }
        return (attempt!, false);
    }

    private const int MaxTestDrafts = 2;

    /// <summary>
    /// The test-writer step: the agent writes tests from the approved spec, and the red check runs on its commit:
    /// only test projects changed, each criterion has a test, and the tests fail on the code as it is. A failed red
    /// check goes back to the test writer once, with the findings, and the new attempt's commit replaces the failed one:
    /// the secret scan reads every commit, so a file that stays in the history could never be fixed. The report
    /// is the attempt's checks.json, and the later checks hold the implementation to it.
    /// </summary>
    private async Task<AttemptRecord> RunRedStepAsync(RunRecord run, StepRecord step, AgentConfig agent, StackConfig stack, CancellationToken ct)
    {
        var criteria = SpecDocument.Parse(ApprovedSpec(run) ?? throw new FactoryException($"Step {step.Name} needs an approved spec.")).Criteria;
        // The holdout writer starts from the test writer's commit, on a branch of its own, and is judged against it.
        var visible = step.Holdout ? RedRecord(run) ?? throw new FactoryException($"Step {step.Name} needs the test writer's tests first.") : null;
        // Where the step started: each attempt's work becomes one commit on it.
        var start = visible is null ? run.Adr?.Commit ?? run.Pins.BaseCommit : visible.Commit!;
        AttemptRecord? attempt = null;
        var previous = step.Attempts.LastOrDefault(a => a.State == StepStates.Failed && a.ReportHash is not null);
        var decisions = DecisionsSection(run, await AdrIndexAsync(LatestCommit(run)).ConfigureAwait(false), writer: false);
        for (var draft = step.Attempts.Count(a => a.State == StepStates.Failed) + 1; draft <= MaxTestDrafts; draft++)
        {
            var before = step.Holdout ? run.HoldoutCommit ?? LatestCommit(run) : LatestCommit(run);
            var findings = previous is null ? null : FactoryJson.Read<ChecksReport>(Path.Combine(store.RunDir(run.Id), previous.Folder, "checks.json"));
            attempt = await RunAttemptAsync(run, step, agent, BuildTestsPrompt(run, step, findings, decisions, visible), null, null, null, ct, holdout: step.Holdout, squashOnto: start).ConfigureAwait(false);
            if (attempt.State != StepStates.Succeeded)
            {
                return attempt;
            }
            if (attempt.Commit == before)
            {
                return Judged(run, step, attempt, "the test writer changed no file");
            }

            progress?.Report($"step {step.Name}, attempt {attempt.Number}: red check on {attempt.Commit![..12]}");
            var attemptDir = Path.Combine(store.RunDir(run.Id), attempt.Folder);
            var request = visible is null
                ? new ChecksRequest(Repo, stack, run.Pins.BaseBranch, run.Pins.BaseCommit, HeadBranch(run), attempt.Commit!, attemptDir,
                    $"{run.Id}-{step.Name}-{attempt.Number}", Criteria: criteria, Mode: ChecksModes.Red, Decided: Decided(run))
                : new ChecksRequest(Repo, stack, run.WorkBranch, visible.Commit!, run.HoldoutBranch!, attempt.Commit!, attemptDir,
                    $"{run.Id}-{step.Name}-{attempt.Number}", Criteria: criteria, Mode: ChecksModes.Holdout, Decided: Decided(run));
            var report = await checks!.RunAsync(request, progress, ct).ConfigureAwait(false);
            var reportPath = Path.Combine(attemptDir, "checks.json");
            FactoryJson.Write(reportPath, report);
            attempt.ReportHash = Hashing.Sha256File(reportPath);
            HashChain.Append(run.History, "tests.checked", new Dictionary<string, string?>
            {
                ["step"] = step.Name,
                ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
                ["state"] = report.State,
                ["red"] = report.Red?.Summary,
                ["reportHash"] = attempt.ReportHash,
            });
            if (report.State == CheckStates.Passed)
            {
                store.Save(run);
                await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: {report.Red?.Summary}").ConfigureAwait(false);
                progress?.Report($"step {step.Name}: {report.Red?.Summary}");
                return attempt;
            }
            Judged(run, step, attempt, $"the red check failed: {report.Outcome}");
            await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {attempt.Number}: not red").ConfigureAwait(false);
            previous = attempt;
        }
        return attempt ?? step.Attempts.Last();
    }

    /// <summary>The accepted ADR's files, which no step after the ADR gate may change.</summary>
    private static DecidedFiles? Decided(RunRecord run) =>
        run.Adr is { } adr ? new DecidedFiles(adr.Commit, adr.Files) : null;

    /// <summary>The red state that the test-writer step recorded, when the run has one.</summary>
    private RedReport? RedRecord(RunRecord run) => RedOf(run, holdout: false);

    /// <summary>The hidden tests that the holdout step recorded, when the run has them.</summary>
    private RedReport? HoldoutRecord(RunRecord run) => RedOf(run, holdout: true);

    private RedReport? RedOf(RunRecord run, bool holdout)
    {
        var attempt = run.Steps.Where(s => s.Red is not null && s.Holdout == holdout).SelectMany(s => s.Attempts)
            .LastOrDefault(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
        return attempt is null ? null : FactoryJson.Read<ChecksReport>(Path.Combine(store.RunDir(run.Id), attempt.Folder, "checks.json")).Red;
    }

    private string BuildTestsPrompt(RunRecord run, StepRecord step, ChecksReport? lastReport, string decisions, RedReport? visible = null)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# Spec\n\nThe human approved this spec. Write the tests for it, and only the tests: another agent implements it after you.\n\n{ApprovedSpec(run)!.TrimEnd()}\n");
        if (visible is not null)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n# The tests that the implementer sees\n\nA test writer wrote these files at commit {visible.Commit}. They are in the workspace. Do not change them, and do not repeat them: test what they leave out.\n\n");
            foreach (var f in visible.Files.Where(f => f.Blob is not null))
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {f.Path}\n");
            }
        }
        if (lastReport is not null)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n# Your tests did not pass the red check\n\n{lastReport.Outcome}\n\nFix these problems. The files of your earlier attempt are in the workspace. Your new commit replaces the earlier one, so a file that you delete also leaves the history.\n\n");
            foreach (var f in lastReport.Checks.Where(c => c.State == CheckStates.Failed).SelectMany(c => c.Findings).Where(f => f.IsNew).Take(MaxFindingsInPrompt))
            {
                var where = f.File is null ? "" : f.Line is null ? $"{f.File}: " : $"{f.File}:{f.Line}: ";
                sb.Append(CultureInfo.InvariantCulture, $"- {where}{f.Rule}: {f.Message}\n");
            }
        }
        sb.Append(CultureInfo.InvariantCulture, $"""

            # Context

            - Run: {run.Id}
            - Step: {step.Name}
            - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}
            - You are in /workspace on branch {(visible is null ? run.WorkBranch : run.HoldoutBranch)}. The code is as it was before the change{(visible is null ? "" : ", with the test writer's tests")}.

            """);
        sb.Append(decisions);
        return redactor.Redact(sb.ToString());
    }

    /// <summary>What the implementer and the fixer must know about the test writer's tests.</summary>
    private static string TestsSection(RedReport red, IReadOnlySet<string>? released, bool hidden = false)
    {
        var sb = new StringBuilder("\n# The tests are written\n\nA test writer wrote the tests for this spec before you, at commit ");
        sb.Append(CultureInfo.InvariantCulture, $"{red.Commit}. They fail on the code as it is. Make them pass by implementing the spec.\n\n");
        sb.Append("Do not change, move or delete these files. The checks compare each one with the test writer's commit and fail on any difference. If you think a test is wrong, say so under \"Open questions\" in your summary.\n\n");
        foreach (var f in red.Files)
        {
            var allowed = released?.Contains(f.Path) == true ? " (the human allowed changes to it: see the human's answers)" : "";
            sb.Append(CultureInfo.InvariantCulture, $"- {f.Path}{(f.Blob is null ? " (deleted)" : "")}{allowed}\n");
        }
        if (red.Tests.Count > 0)
        {
            sb.Append("\nThese tests fail now and must pass:\n\n");
            foreach (var t in red.Tests.Select(t => t.Test.Split(" [")[0]).Distinct().Take(MaxFindingsInPrompt))
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {t}\n");
            }
        }
        foreach (var p in red.NeedTheChange)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n{p} does not build yet: its tests call code that the spec adds.\n");
        }
        if (hidden)
        {
            sb.Append("\nA second test writer wrote hidden tests for the same criteria. You cannot see them; do not look for them. ");
            sb.Append("The checks run them on your commit. When one fails, the checks name its criterion and give the failure message, and nothing more. ");
            sb.Append("Implement what the spec says, for every input it covers, not only the inputs of the tests that you see.\n");
        }
        return sb.ToString();
    }

    /// <summary>Writes spec.md and returns its hash. The file is what the human approves, byte for byte.</summary>
    private string WriteSpec(string runId, SpecDocument spec) => WriteDraft(runId, "spec.md", spec.Text);

    private string WriteDraft(string runId, string file, string text)
    {
        var path = Path.Combine(store.RunDir(runId), file);
        File.WriteAllText(path, text, FileUtil.Utf8NoBom);
        return Hashing.Sha256File(path);
    }

    /// <summary>The validator's errors, and what only the run and the repository can tell: one ADR per run, real superseded ADRs, a new draft.</summary>
    private static List<string> AdrErrors(RunRecord run, AdrDocument adr, AdrIndex adrs)
    {
        var errors = new List<string>();
        if (run.Adr is not null)
        {
            errors.Add($"This run's ADR {run.Adr.Number:D4} is accepted already. Write the spec now, within that decision. Do not write another ADR.");
            return errors;
        }
        errors.AddRange(adr.Errors);
        foreach (var n in adr.Supersedes.Where(n => adrs.Find(n) is null))
        {
            errors.Add(string.Create(CultureInfo.InvariantCulture, $"Related ADRs: 'Supersedes {n:D4}', but the repository has no ADR {n:D4}. The ADRs are in {adrs.Folder}."));
        }
        var hash = Hashing.Sha256(adr.Text);
        if (run.Decisions.Any(d => d.Gate == Gates.Adr && d.Decision == GateDecision.Rejected && d.Hash == hash))
        {
            errors.Add("This ADR is the same as a draft the human rejected. Answer their reason.");
        }
        return errors;
    }

    /// <summary>The ADRs of the repository at a commit.</summary>
    private async Task<AdrIndex> AdrIndexAsync(string commit)
    {
        var paths = (await Git.RunAsync(Repo.Root, "ls-tree", "-r", "-z", "--name-only", commit).ConfigureAwait(false))
            .Split('\0', StringSplitOptions.RemoveEmptyEntries);
        var files = await Git.ReadFilesAsync(Repo.Root, commit, paths.Where(AdrIndex.IsAdrPath).ToList()).ConfigureAwait(false);
        return AdrIndex.Read(paths, p => files.GetValueOrDefault(p) ?? "");
    }

    /// <summary>
    /// Commits the accepted ADR to the work branch, numbered after the repository's ADRs, and marks the ADRs it
    /// supersedes. The orchestrator writes these files, not an agent: they are what the human accepted.
    /// </summary>
    private async Task CommitAdrAsync(RunRecord run, string draftHash)
    {
        var doc = AdrDocument.Parse(File.ReadAllText(Path.Combine(store.RunDir(run.Id), "adr.md")));
        var head = LatestCommit(run);
        var adrs = await AdrIndexAsync(head).ConfigureAwait(false);
        var number = adrs.Next;
        var path = adrs.PathFor(number, doc.Title);
        var superseded = doc.Supersedes.Select(adrs.Find).OfType<AdrEntry>().ToList();

        var workspace = await Workspace.CreateAsync(Repo, $"{run.Id}-adr", HeadBranch(run), head, run.WorkBranch).ConfigureAwait(false);
        string commit;
        try
        {
            string Full(string p) => Path.Combine(workspace.Path, p.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(Full(path))!);
            File.WriteAllText(Full(path), AdrIndex.Render(doc, number, DateTimeOffset.UtcNow, run.Id, superseded), FileUtil.Utf8NoBom);
            foreach (var old in superseded)
            {
                File.WriteAllText(Full(old.Path), AdrIndex.MarkSuperseded(File.ReadAllText(Full(old.Path)), number, path), FileUtil.Utf8NoBom);
            }
            commit = await workspace.CommitAllAsync(string.Create(CultureInfo.InvariantCulture,
                $"ADR {number:D4}: {doc.Title}\n\nAccepted by a human at the ADR gate of factory run {run.Id}.")).ConfigureAwait(false);
            await workspace.PublishAsync(Repo).ConfigureAwait(false);
        }
        finally
        {
            workspace.Delete();
        }

        var files = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var p in superseded.Select(o => o.Path).Prepend(path))
        {
            files[p] = await Git.RunAsync(Repo.Root, "rev-parse", $"{commit}:{p}").ConfigureAwait(false);
        }
        run.WorkCommit = commit;
        run.Adr = new AdrRecord { Number = number, Path = path, Title = doc.Title, DraftHash = draftHash, Commit = commit, Files = files };
        HashChain.Append(run.History, "adr.committed", new Dictionary<string, string?>
        {
            ["adrHash"] = draftHash,
            ["number"] = number.ToString("D4", CultureInfo.InvariantCulture),
            ["path"] = path,
            ["commit"] = commit,
            ["superseded"] = superseded.Count == 0 ? null : string.Join(",", superseded.Select(o => o.Path)),
        });
    }

    /// <summary>
    /// The repository's ADRs for an agent's prompt. The spec writer always gets it: it decides whether the request
    /// needs a new ADR. Other agents get it when there is an ADR to follow.
    /// </summary>
    private static string DecisionsSection(RunRecord run, AdrIndex adrs, bool writer)
    {
        if (!writer && adrs.Entries.Count == 0)
        {
            return "";
        }
        var sb = new StringBuilder("\n# Architecture decisions\n\n");
        if (adrs.Entries.Count > 0)
        {
            sb.Append(CultureInfo.InvariantCulture, $"The repository's ADRs are in {adrs.Folder}. Follow the accepted ones. If the work cannot follow one, do not work around it: say so under \"Open questions\".\n\n");
            foreach (var e in adrs.Entries)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {e.Path}: {e.Title} ({e.Status ?? "no status"})\n");
            }
        }
        else
        {
            sb.Append("The repository has no ADRs yet.\n");
        }
        if (run.Adr is { } accepted)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\nThe human accepted this run's ADR: {accepted.Path} ({accepted.Title}). {(writer ? "Write the spec now, within this decision. Do not write another ADR." : "The spec and the code follow it.")}\n");
        }
        else if (writer)
        {
            sb.Append(CultureInfo.InvariantCulture, $"""

                First decide if the request raises an architecture question (the factory-adr-writing skill says what counts). If it does, and no accepted ADR answers it, write an ADR instead of the spec: its title starts with `# ADR:`. The human decides the ADR first; after that you write the spec within the decision. An accepted ADR gets the number {adrs.Next:D4} in {adrs.Folder}.

                """);
        }
        return sb.ToString();
    }

    /// <summary>Fails an attempt that the agent finished, on evidence that the orchestrator found after it.</summary>
    private AttemptRecord Judged(RunRecord run, StepRecord step, AttemptRecord attempt, string outcome)
    {
        attempt.State = step.State = StepStates.Failed;
        attempt.Outcome = outcome;
        HashChain.Append(run.History, "attempt.judged", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["attempt"] = attempt.Number.ToString(CultureInfo.InvariantCulture),
            ["state"] = attempt.State,
            ["outcome"] = outcome,
        });
        store.Save(run);
        return attempt;
    }

    private const int MaxPastRuns = 30;

    /// <summary>What the spec writer needs for the similar-match check: earlier runs of this repository, and recent commits.</summary>
    private void AddSpecInputs(RunRecord run, Workspace workspace, string recentCommits)
    {
        File.WriteAllText(Path.Combine(workspace.InputDir, "recent-commits.txt"), recentCommits + "\n", FileUtil.Utf8NoBom);
        var survey = Path.Combine(store.RunDir(run.Id), "stack.json");
        if (File.Exists(survey))
        {
            File.Copy(survey, Path.Combine(workspace.InputDir, "stack.json"), overwrite: true);
        }
        foreach (var past in store.ListRuns().Where(r => r.Id != run.Id).OrderByDescending(r => r.CreatedAt).Take(MaxPastRuns))
        {
            var target = Path.Combine(workspace.InputDir, "past-runs", past.Id);
            Directory.CreateDirectory(target);
            foreach (var name in new[] { "task.md", "spec.md", "summary.md" })
            {
                var from = Path.Combine(store.RunDir(past.Id), name);
                if (File.Exists(from))
                {
                    File.Copy(from, Path.Combine(target, name), overwrite: true);
                }
            }
        }
    }

    private string BuildSpecPrompt(RunRecord run, IReadOnlyList<string>? validatorErrors, string decisions)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# Request\n\n{run.Request}\n");
        if (run.Adr is not null)
        {
            var adr = File.ReadAllText(Path.Combine(store.RunDir(run.Id), "adr.md"));
            sb.Append(CultureInfo.InvariantCulture, $"\n# The accepted ADR\n\nThe human accepted this decision. It is in the repository as {run.Adr.Path}. Write the spec within it.\n\n{adr.TrimEnd()}\n");
        }
        if (run.Decisions.LastOrDefault() is { Decision: GateDecision.Rejected } rejected)
        {
            var isAdr = rejected.Gate == Gates.Adr;
            var lastDraft = File.ReadAllText(Path.Combine(store.RunDir(run.Id), isAdr ? "adr.md" : "spec.md"));
            var what = isAdr
                ? "Write a new ADR that answers the reason. Keep what the reason does not change. If the reason says that no ADR is needed, write the spec instead."
                : "Write a new spec that answers the reason. Keep what the reason does not change.";
            sb.Append(CultureInfo.InvariantCulture, $"""

                # The human rejected the last {(isAdr ? "ADR" : "spec")}

                Their reason: {rejected.Reason}

                {what}

                ## The rejected draft

                {lastDraft}
                """);
        }
        if (validatorErrors is not null)
        {
            sb.Append("\n# Your last draft is not valid\n\nThe validator found these errors. Write the whole draft again, and fix them:\n\n");
            foreach (var e in validatorErrors)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {e}\n");
            }
        }
        sb.Append(CultureInfo.InvariantCulture, $"""

            # Context

            - Run: {run.Id}
            - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}
            - /workspace holds the repository at the base commit.
            - Earlier runs of this repository: /factory/input/past-runs. Recent commits: /factory/input/recent-commits.txt.

            """);
        sb.Append(decisions);
        return redactor.Redact(sb.ToString());
    }

    private async Task<AttemptRecord> RunAttemptAsync(
        RunRecord run, StepRecord step, AgentConfig agent, string prompt, AttemptRecord? failedChecks, Action<Workspace>? addInputs, string? answers, CancellationToken ct,
        string? reviews = null,
        bool holdout = false,
        string? squashOnto = null)
    {
        var number = step.Attempts.Count + 1;
        var relFolder = $"steps/{step.FolderName}/attempt-{number}";
        var attemptDir = Path.Combine(store.RunDir(run.Id), "steps", step.FolderName, $"attempt-{number}");
        var inputDir = Path.Combine(attemptDir, "agent-input");
        var outputDir = Path.Combine(attemptDir, "agent-output");
        Directory.CreateDirectory(inputDir);
        Directory.CreateDirectory(outputDir);

        if (step.Attempts.LastOrDefault() is { State: StepStates.PausedQuota or StepStates.Abandoned } stopped)
        {
            prompt += $"\n# This attempt continues an earlier one\n\nAttempt {stopped.Number} of this step stopped before it finished ({(stopped.State == StepStates.Abandoned ? "the orchestrator stopped" : "the usage limit")}). " +
                $"Whatever it changed is already in the workspace: `git diff {run.Pins.BaseCommit[..12]}` shows the whole change so far. Check it, keep what is right, and finish the work.\n";
        }
        File.WriteAllText(Path.Combine(inputDir, "prompt.md"), prompt, FileUtil.Utf8NoBom);
        File.WriteAllText(Path.Combine(inputDir, "system.md"), agent.SystemPrompt, FileUtil.Utf8NoBom);

        // The risk may run the role on another model or effort than its config: the attempt records it.
        var pin = run.Pins.Agents.GetValueOrDefault(agent.Role);
        var model = pin is not null && pin.Model != agent.Model ? agent.Model : null;
        var effort = pin is not null && pin.Effort != agent.Effort ? agent.Effort : null;
        var attempt = new AttemptRecord
        {
            Number = number, State = StepStates.Running, Folder = relFolder, Agent = agent.Role, StartedAt = DateTimeOffset.UtcNow, Answers = answers, Reviews = reviews,
            Model = model, Effort = effort,
        };
        step.Attempts.Add(attempt);
        step.State = StepStates.Running;
        HashChain.Append(run.History, "attempt.started", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["attempt"] = number.ToString(CultureInfo.InvariantCulture),
            ["agent"] = agent.Role,
            ["configHash"] = agent.ConfigHash,
            ["promptHash"] = Hashing.Sha256(prompt),
            ["fixes"] = failedChecks is null ? null : $"{failedChecks.Folder} ({failedChecks.ReportHash})",
            ["answers"] = answers,
            ["reviews"] = reviews,
            ["model"] = model,
            ["effort"] = effort,
            ["risk"] = model is null && effort is null ? null : run.Risk?.Level,
        });
        store.Save(run);
        await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {number} started").ConfigureAwait(false);
        progress?.Report($"step {step.Name}, attempt {number}: {agent.Role} on {agent.Model} ({agent.Effort})");

        // The holdout writer works on the hidden tests' own branch: from the test writer's commit, then from its own.
        var (fromBranch, fromCommit, branch) = !holdout ? (HeadBranch(run), LatestCommit(run), run.WorkBranch)
            : run.HoldoutCommit is { } hiddenCommit ? (run.HoldoutBranch!, hiddenCommit, run.HoldoutBranch!)
            : (HeadBranch(run), LatestCommit(run), run.HoldoutBranch!);
        var workspace = await Workspace.CreateAsync(Repo, $"{run.Id}-{step.FolderName}-{number}", fromBranch, fromCommit, branch).ConfigureAwait(false);
        workspace.CopyInputs(inputDir);
        if (failedChecks is not null)
        {
            // The full report and its logs, read-only for the agent. They are already redacted.
            workspace.CopyInputTree(Path.Combine(store.RunDir(run.Id), failedChecks.Folder), "checks");
        }
        if (step.Gate is null && ApprovedSpec(run) is not null)
        {
            File.Copy(Path.Combine(store.RunDir(run.Id), "spec.md"), Path.Combine(workspace.InputDir, "spec.md"), overwrite: true);
        }
        addInputs?.Invoke(workspace);
        using var control = new StepControl(ct);
        using var attemptEnded = new CancellationTokenSource();
        var watchdog = control.WatchAsync(TimeSpan.FromMinutes(agent.Limits.WallClockMinutes), TimeSpan.FromMinutes(agent.Limits.IdleMinutes), attemptEnded.Token);
        AgentRunResult? result = null;
        AttemptRecorder? recorder = null;
        try
        {
            recorder = new AttemptRecorder(
                attemptDir, redactor, control, agent.Limits.MaxOutputTokens,
                what => store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {number}: {what}"),
                progress);
            var invocation = new AgentInvocation(run.Id, step.Name, number, agent, prompt, workspace.Path, workspace.InputDir);
            result = await runner.RunAsync(invocation, recorder, control).ConfigureAwait(false);
        }
        finally
        {
            await attemptEnded.CancelAsync().ConfigureAwait(false);
            await watchdog.ConfigureAwait(false);
        }

        // Collect what the agent produced. The work branch carries the real change; the patch in the folder is redacted.
        var message = $"factory: {run.Id} {step.Name} attempt {number}";
        var commit = await workspace.CommitAllAsync(message).ConfigureAwait(false);
        if (squashOnto is not null)
        {
            commit = await workspace.SquashAsync(squashOnto, message).ConfigureAwait(false);
        }
        File.WriteAllText(Path.Combine(outputDir, "patch.diff"), redactor.Redact(await workspace.DiffFromBaseAsync().ConfigureAwait(false)), FileUtil.Utf8NoBom);
        if (recorder.Result?.Text is { } text)
        {
            File.WriteAllText(Path.Combine(outputDir, "result.md"), redactor.Redact(text) + "\n", FileUtil.Utf8NoBom);
        }
        await workspace.PublishAsync(Repo).ConfigureAwait(false);
        workspace.Delete();

        FactoryJson.Write(Path.Combine(attemptDir, "process.json"), new ProcessRecord
        {
            Command = result.Command,
            ExitCode = result.ExitCode,
            StartedAt = result.StartedAt,
            EndedAt = result.EndedAt,
            DurationMs = (long)(result.EndedAt - result.StartedAt).TotalMilliseconds,
            StopReason = control.StopReason,
            Versions = new Dictionary<string, string>
            {
                ["orchestrator"] = FactoryInfo.Version,
                ["claudeCode"] = recorder.ClaudeCodeVersion ?? run.Pins.ClaudeCodeVersion ?? "unknown",
                ["model"] = recorder.SessionModel ?? agent.Model,
                ["sandboxImage"] = run.Pins.SandboxImageId ?? run.Pins.SandboxImage,
            },
        });

        // State moves on evidence: exit code, the presence of a final result event, and no stop reason.
        // What the agent says in its text does not decide the step.
        (attempt.State, attempt.Outcome) = Judge(result.ExitCode, control.StopReason, recorder.Result, recorder.FirstStderrLine, recorder.UsageLimit);
        if (attempt.State == StepStates.PausedQuota)
        {
            run.PausedUntil = recorder.UsageLimit?.ResetsAt;
        }
        attempt.EndedAt = result.EndedAt;
        attempt.ExitCode = result.ExitCode;
        attempt.StopReason = control.StopReason;
        attempt.EventCount = recorder.EventCount;
        attempt.EventsHash = Hashing.Sha256File(recorder.EventsPath);
        attempt.Commit = commit;
        attempt.Usage = recorder.Result?.Usage ?? new UsageTotals { OutputTokens = recorder.StreamedOutputTokens, Turns = recorder.AssistantMessages };
        run.Usage.Add(attempt.Usage);
        if (holdout)
        {
            run.HoldoutCommit = commit;
        }
        else
        {
            run.WorkCommit = commit;
        }
        step.State = attempt.State;

        HashChain.Append(run.History, "attempt.ended", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["attempt"] = number.ToString(CultureInfo.InvariantCulture),
            ["state"] = attempt.State,
            ["outcome"] = attempt.Outcome,
            ["exitCode"] = result.ExitCode.ToString(CultureInfo.InvariantCulture),
            ["stopReason"] = control.StopReason,
            ["events"] = recorder.EventCount.ToString(CultureInfo.InvariantCulture),
            ["eventsHash"] = attempt.EventsHash,
            ["commit"] = commit,
        });
        store.Save(run);
        await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {number} {attempt.State}").ConfigureAwait(false);
        progress?.Report($"step {step.Name}, attempt {number}: {attempt.State} ({attempt.Outcome})");
        return attempt;
    }

    /// <summary>
    /// Runs the stack's deterministic checks on the latest work commit. No agent and no secrets are involved:
    /// the verdict comes from tool exit codes and outputs, compared with the base commit where needed (principle 3.1).
    /// </summary>
    private async Task<AttemptRecord> RunChecksAttemptAsync(RunRecord run, StepRecord step, StackConfig stack, CancellationToken ct)
    {
        var number = step.Attempts.Count + 1;
        var relFolder = $"steps/{step.FolderName}/attempt-{number}";
        var attemptDir = Path.Combine(store.RunDir(run.Id), "steps", step.FolderName, $"attempt-{number}");
        Directory.CreateDirectory(attemptDir);

        var head = LatestCommit(run);
        var attempt = new AttemptRecord { Number = number, State = StepStates.Running, Folder = relFolder, StartedAt = DateTimeOffset.UtcNow, Commit = head };
        step.Attempts.Add(attempt);
        step.State = StepStates.Running;
        HashChain.Append(run.History, "attempt.started", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["attempt"] = number.ToString(CultureInfo.InvariantCulture),
            ["checks"] = stack.Name,
            ["configHash"] = stack.ConfigHash,
            ["commit"] = head,
        });
        store.Save(run);
        await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {number} started").ConfigureAwait(false);
        progress?.Report($"step {step.Name}, attempt {number}: {stack.Name} checks on {head[..Math.Min(12, head.Length)]}");

        var request = new ChecksRequest(Repo, stack, run.Pins.BaseBranch, run.Pins.BaseCommit, HeadBranch(run), head, attemptDir, $"{run.Id}-{step.Name}-{number}",
            StrictPolicy: run.Purpose == RunPurposes.Conform,
            Criteria: ApprovedSpec(run) is { } approved ? SpecDocument.Parse(approved).Criteria : null,
            Protected: RedRecord(run),
            Decided: Decided(run),
            Released: Released(run),
            Holdout: HoldoutRecord(run),
            // Outside the attempt folder: the fixer and the reviewer get that folder, and must not see the hidden tests' logs.
            HoldoutDir: Path.Combine(store.RunDir(run.Id), "steps", step.FolderName, $"holdout-{number}"));
        var report = await checks!.RunAsync(request, progress, ct).ConfigureAwait(false);

        var reportPath = Path.Combine(attemptDir, "checks.json");
        FactoryJson.Write(reportPath, report);
        attempt.ReportHash = Hashing.Sha256File(reportPath);
        attempt.State = report.State == CheckStates.Passed ? StepStates.Succeeded : StepStates.Failed;
        attempt.Outcome = report.Outcome;
        attempt.EndedAt = DateTimeOffset.UtcNow;
        step.State = attempt.State;
        if (attempt.State == StepStates.Succeeded && run.Pins.Risk is not null)
        {
            // The change as it is now: the static rules rate it. This rating, not the plan, is what the commit is.
            (attempt.RiskHash, attempt.Risk) = await RateChangeAsync(run, attemptDir, relFolder, step, number, head).ConfigureAwait(false);
        }

        HashChain.Append(run.History, "attempt.ended", new Dictionary<string, string?>
        {
            ["step"] = step.Name,
            ["attempt"] = number.ToString(CultureInfo.InvariantCulture),
            ["state"] = attempt.State,
            ["outcome"] = attempt.Outcome,
            ["commit"] = head,
            ["reportHash"] = attempt.ReportHash,
        });
        store.Save(run);
        await store.CommitAsync(run.Id, $"run {run.Id}: {step.Name} attempt {number} {attempt.State}").ConfigureAwait(false);
        progress?.Report($"step {step.Name}, attempt {number}: {attempt.State} ({attempt.Outcome})");
        return attempt;
    }

    internal static (string State, string Outcome) Judge(
        int exitCode, string? stopReason, AgentResultEvent? result, string? firstStderrLine = null, UsageLimitSignal? usageLimit = null) => stopReason switch
    {
        StepControl.Cancelled => (StepStates.Cancelled, "cancelled by the operator"),
        // The usage limit is not the agent's failure: the step runs again when the run resumes.
        StepControl.UsageLimit => (StepStates.PausedQuota, PausedOutcome(usageLimit)),
        null when usageLimit is not null && (result is null || result.IsError || exitCode != 0) => (StepStates.PausedQuota, PausedOutcome(usageLimit)),
        not null => (StepStates.Failed, $"stopped: {stopReason}"),
        // docker run exits 125 when the daemon refuses the container, 126/127 when the command cannot run.
        _ when result is null && exitCode is 125 or 126 or 127 =>
            (StepStates.Failed, $"docker could not start the agent (exit code {exitCode}): {firstStderrLine ?? "see stderr.log"}"),
        _ when result is null => (StepStates.Failed, $"no result event (exit code {exitCode})"),
        _ when result.IsError => (StepStates.Failed, $"agent reported an error: {FirstLine(result.Text) ?? result.Subtype ?? "unknown"}"),
        _ when exitCode != 0 => (StepStates.Failed, $"exit code {exitCode}"),
        _ => (StepStates.Succeeded, "agent finished with a result"),
    };

    private static string PausedOutcome(UsageLimitSignal? signal) =>
        "usage limit reached" + (signal?.ResetsAt is { } at ? $"; it resets at {at:yyyy-MM-dd HH:mm} UTC" : "") + (signal is null ? "" : $" ({signal.Evidence})");

    private static string? FirstLine(string? text) =>
        string.IsNullOrWhiteSpace(text) ? null : text.Trim().Split('\n', 2)[0].Trim() is { Length: > 160 } line ? line[..160] + "…" : text.Trim().Split('\n', 2)[0].Trim();

    private static string LatestCommit(RunRecord run) =>
        run.WorkCommit ?? run.Pins.BaseCommit;

    /// <summary>The branch that holds <see cref="LatestCommit"/>: the work branch once an agent step has published it.</summary>
    private static string HeadBranch(RunRecord run) =>
        run.WorkCommit is null ? run.Pins.BaseBranch : run.WorkBranch;

    private static IEnumerable<string> AgentRoles(IEnumerable<(string? Agent, string? FixAgent)> steps) =>
        steps.SelectMany(s => new[] { s.Agent, s.FixAgent }).OfType<string>().Distinct();

    /// <summary>What the agent must do: the approved spec when the run has one, else the request.</summary>
    private string TaskSection(RunRecord run) => ApprovedSpec(run) is { } spec
        ? $"# Spec\n\nThe human approved this spec. Implement it. Prove each acceptance criterion with a test, and put its ID (for example AC-1) in the test name.\n\n{spec.TrimEnd()}\n"
        : $"# Task\n\n{run.Request}\n";

    private const int MaxFindingsInPrompt = 40;

    /// <summary>
    /// The fixer's prompt: the task, what failed, and where the change and the full report are. Nothing from the
    /// earlier agent's context: no plan, no transcript, no summary.
    /// </summary>
    /// <param name="fix">The number of this fix among the step's fixes; null for the fix after a human answer, which does not count.</param>
    internal string BuildFixPrompt(RunRecord run, StepRecord target, StepRecord checksStep, AttemptRecord checksAttempt, ChecksReport report, int? fix)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"{TaskSection(run)}\n");
        sb.Append(CultureInfo.InvariantCulture, $"# The checks failed\n\nThe {report.Stack} checks failed on commit {report.HeadCommit}: {report.Outcome}\n");
        sb.Append("Only problems that the change caused are listed. Problems that were there before the change are not listed.\n");
        foreach (var check in report.Checks.Where(c => c.State == CheckStates.Failed))
        {
            sb.Append(CultureInfo.InvariantCulture, $"\n## Check: {check.Name}\n\n{check.Summary}\n");
            var failed = check.Projects.Where(p => p.State == ProjectStates.Failed).ToList();
            if (failed.Count > 0)
            {
                sb.Append("\nFailed projects:\n\n");
                foreach (var p in failed)
                {
                    var log = p.Log is null ? "" : $" Log: /factory/input/checks/{p.Log}";
                    sb.Append(CultureInfo.InvariantCulture, $"- {p.Project}: {p.Detail ?? $"exit code {p.ExitCode}"}.{log}\n");
                }
            }
            else if (check.Log is not null)
            {
                sb.Append(CultureInfo.InvariantCulture, $"\nLog: /factory/input/checks/{check.Log}\n");
            }
            var findings = check.Findings.Where(f => f.IsNew).ToList();
            if (findings.Count > 0)
            {
                sb.Append("\nFindings:\n\n");
                foreach (var f in findings.Take(MaxFindingsInPrompt))
                {
                    var where = f.File is null ? "" : f.Line is null ? $"{f.File}: " : $"{f.File}:{f.Line}: ";
                    sb.Append(CultureInfo.InvariantCulture, $"- {where}{f.Rule}: {f.Message}\n");
                }
                if (findings.Count > MaxFindingsInPrompt)
                {
                    sb.Append(CultureInfo.InvariantCulture, $"- … {findings.Count - MaxFindingsInPrompt} more in /factory/input/checks/checks.json\n");
                }
            }
        }
        if (report.Checks.Any(c => c.Name == "holdout" && c.State == CheckStates.Failed))
        {
            sb.Append("\nThe holdout check runs hidden tests that a second test writer wrote from the spec. You cannot see them, and the findings above are all that you get: the criterion and the failure message. ");
            sb.Append("Find where the code does not do what the spec says for that criterion, and fix it. If you are sure that a hidden test asks for something that the spec rules out, change nothing and say so under \"Open questions\": the human decides.\n");
        }
        sb.Append(CultureInfo.InvariantCulture, $"""

            # Context

            - Run: {run.Id}
            - Step: {target.Name}, {(fix is { } n ? $"fix {n} of {checksStep.MaxFixes}" : "a fix after the human's answer")}. After your fix, the checks run again.
            - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}
            - You are in /workspace on branch {run.WorkBranch}, at commit {report.HeadCommit}.
            - The change so far: `git diff {run.Pins.BaseCommit} HEAD`.
            - The full check report: /factory/input/checks/checks.json (checks attempt {checksAttempt.Number}).

            """);
        if (RedRecord(run) is { } red)
        {
            sb.Append(TestsSection(red, Released(run), HoldoutRecord(run) is not null));
        }
        sb.Append(AnswersSection(run));
        return redactor.Redact(sb.ToString());
    }

    /// <summary>The human's answers to fixer questions, with each question: every later fix of the run follows them.</summary>
    private string AnswersSection(RunRecord run)
    {
        var answers = run.Decisions.Where(d => d.Gate == Gates.Fix && d.Decision == GateDecision.Answered).ToList();
        if (answers.Count == 0)
        {
            return "";
        }
        var asked = run.History.Where(h => h.Type == "fix.asked").ToList();
        var sb = new StringBuilder("\n# The human's answers\n\n");
        sb.Append("A fixer of this run made no change and asked the human. The human answered. An answer is a decision of the human: ");
        sb.Append("follow it exactly. It overrides your rules and the sections above only for what it names. Change nothing else because of it.\n");
        for (var i = 0; i < answers.Count; i++)
        {
            var a = answers[i];
            sb.Append(CultureInfo.InvariantCulture, $"\n## Answer {i + 1}\n\n{a.Reason}\n");
            if (a.Allowed is { Count: > 0 } allowed)
            {
                sb.Append("\nThe human allows these files, only as the answer says. A test writer's file may change, and its tests must keep their names and pass. A hidden test file in this list no longer runs. In a file with a guard finding, the suppression or setting that the guard found is allowed:\n\n");
                foreach (var f in allowed)
                {
                    sb.Append(CultureInfo.InvariantCulture, $"- {f}\n");
                }
            }
            var file = asked.LastOrDefault(h => h.Data.GetValueOrDefault("questionHash") == a.Hash)?.Data.GetValueOrDefault("file");
            var path = file is null ? null : Path.Combine(store.RunDir(run.Id), file.Replace('/', Path.DirectorySeparatorChar));
            if (path is not null && File.Exists(path))
            {
                var question = File.ReadAllText(path).Replace("\n# ", "\n### ", StringComparison.Ordinal).Replace("\n## ", "\n#### ", StringComparison.Ordinal);
                sb.Append(CultureInfo.InvariantCulture, $"\n### The question it answers\n\n{(question.StartsWith("# ", StringComparison.Ordinal) ? "#" + question : question).TrimEnd()}\n");
            }
        }
        return sb.ToString();
    }

    private string BuildPrompt(RunRecord run, StepRecord step) => $"""
        {TaskSection(run)}

        # Context

        - Run: {run.Id}
        - Step: {step.Name}
        - Repository: {run.Pins.Repo}, base commit {run.Pins.BaseCommit}
        - You are in /workspace on branch {run.WorkBranch}.

        """ + (RedRecord(run) is { } red ? TestsSection(red, Released(run), HoldoutRecord(run) is not null) : "");

    private async Task TransitionAsync(RunRecord run, string state, string? outcome)
    {
        var from = run.State;
        run.State = state;
        run.Outcome = outcome ?? run.Outcome;
        HashChain.Append(run.History, "run.state", new Dictionary<string, string?> { ["from"] = from, ["to"] = state, ["outcome"] = outcome });
        store.Save(run);
        await store.CommitAsync(run.Id, $"run {run.Id}: {from} -> {state}").ConfigureAwait(false);
        progress?.Report($"run {run.Id}: {state}{(outcome is null ? "" : $" ({outcome})")}");
    }

    private async Task HeartbeatAsync(string runId, CancellationToken stop)
    {
        using var timer = new PeriodicTimer(HeartbeatInterval);
        try
        {
            while (await timer.WaitForNextTickAsync(stop).ConfigureAwait(false))
            {
                var current = store.LoadLock(runId);
                if (current is null || current.Owner != InstanceId)
                {
                    return;
                }
                current.LeaseExpiresAt = DateTimeOffset.UtcNow + LeaseDuration;
                store.SaveLock(runId, current);
            }
        }
        catch (OperationCanceledException)
        {
            // The run ended.
        }
    }

    private void WriteSummary(RunRecord run)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"# Run {run.Id}\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"State: {run.State}. {run.Outcome}\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"Request: {run.Request}\n\n");
        // A decision names the hash it was made on: one on an earlier draft says nothing about this one.
        string GateState(string gate, string hash) => run.Decisions.LastOrDefault(d => d.Gate == gate) switch
        {
            null => "waits for approval",
            var d when d.Hash == hash => $"{d.Decision} by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC",
            var d => $"waits for approval; an earlier draft was {d.Decision} by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC",
        };
        if (run.AdrHash is not null)
        {
            if (run.Adr is { } adr)
            {
                sb.Append(CultureInfo.InvariantCulture, $"ADR: `{adr.Path}` ({adr.Number:D4}. {adr.Title}), {GateState(Gates.Adr, run.AdrHash)}; committed to the work branch at {adr.Commit[..12]}.\n\n");
            }
            else
            {
                sb.Append(CultureInfo.InvariantCulture, $"ADR: `adr.md` ({run.AdrHash[..19]}), {GateState(Gates.Adr, run.AdrHash)}.\n\n");
            }
        }
        if (run.SpecHash is not null)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Spec: `spec.md` ({run.SpecHash[..19]}), {GateState(Gates.Spec, run.SpecHash)}.\n\n");
        }
        if (run.Risk is { } risk)
        {
            var change = risk.Change is null ? "" : $" The change at {risk.ChangeCommit?[..12]}: {risk.Change}{RulesOf(run.History.LastOrDefault(h => h.Type == "risk.rated" && h.Data.GetValueOrDefault("stage") == Factory.Risk.RiskAssessment.ChangeStage))}.";
            sb.Append(CultureInfo.InvariantCulture, $"Risk: {risk.Level}. Before coding: {risk.Planned ?? risk.Spec} (static rules on the spec: {risk.Spec}{RulesOf(run.History.FirstOrDefault(h => h.Type == "risk.rated" && h.Data.GetValueOrDefault("stage") == Factory.Risk.RiskAssessment.SpecStage))}; planner: {risk.Planner ?? "none"}).{change}\n\n");
        }
        if (run.PlanHash is not null)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Plan: `plan.md` ({run.PlanHash[..19]}), {(run.PlanGated ? GateState(Gates.Plan, run.PlanHash) : "no approval needed below high risk")}.\n\n");
        }
        foreach (var h in run.History.Where(h => h.Type is "change.gate" or "change.auto"))
        {
            var commit = h.Data.GetValueOrDefault("commit") ?? "";
            var shortCommit = commit.Length > 12 ? commit[..12] : commit;
            if (h.Type == "change.auto")
            {
                sb.Append(CultureInfo.InvariantCulture, $"Change: commit {shortCommit} is {h.Data.GetValueOrDefault("risk")} risk; it needed no approval.\n\n");
                continue;
            }
            var hash = h.Data.GetValueOrDefault("gateHash") ?? "";
            var head = $"Change gate: `{h.Data.GetValueOrDefault("file")}`, commit {shortCommit} ({h.Data.GetValueOrDefault("risk")} risk)";
            sb.Append(run.Decisions.LastOrDefault(d => d.Gate == Gates.Change && d.Hash == hash) switch
            {
                { Decision: GateDecision.Approved } d => $"{head}; approved by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC.\n\n",
                { } d => $"{head}; {d.Decision} by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC. Note to the fixer: {d.Reason}\n\n",
                null => $"{head}; waits for your approval.\n\n",
            });
        }
        // Each fixer question, and the human's answer: where the result may differ from the approved spec, and why.
        foreach (var asked in run.History.Where(h => h.Type == "fix.asked"))
        {
            var hash = asked.Data.GetValueOrDefault("questionHash") ?? "";
            var file = asked.Data.GetValueOrDefault("file");
            var head = $"Fixer question: `{file}` ({(hash.Length > 19 ? hash[..19] : hash)})";
            if (run.Decisions.LastOrDefault(d => d.Gate == Gates.Fix && d.Hash == hash) is { } d)
            {
                var allowed = d.Allowed is { Count: > 0 } files ? $" Allowed to change: {string.Join(", ", files.Select(f => $"`{f}`"))}." : "";
                sb.Append(CultureInfo.InvariantCulture, $"{head}, {d.Decision} by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC. Answer to the fixer: {d.Reason}{allowed}\n\n");
            }
            else
            {
                sb.Append(CultureInfo.InvariantCulture, $"{head}, waits for your answer.\n\n");
            }
        }
        // The last review, and each decision at the review gate: what a human accepted with findings still open.
        var reviewed = run.Steps.Where(st => st.Review is not null).SelectMany(st => st.Attempts).Where(a => a.ReviewHash is not null).ToList();
        if (reviewed.Count > 0 && File.Exists(Path.Combine(store.RunDir(run.Id), reviewed[^1].Folder, "review.md")))
        {
            var last = ReviewDocument.Parse(File.ReadAllText(Path.Combine(store.RunDir(run.Id), reviewed[^1].Folder, "review.md")));
            var rounds = reviewed.Count == 1 ? "1 review" : $"{reviewed.Count} reviews";
            sb.Append(CultureInfo.InvariantCulture, $"Review ({rounds}): the last one (`{reviewed[^1].Folder}/review.md`) {(last.Verdict == ReviewDocument.Approve ? "approves the change" : "asks for changes")}");
            sb.Append(last.Findings.Count == 0 ? ", with no findings.\n\n" : ":\n\n");
            foreach (var f in last.Findings)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- **{f.Id}** {f.Severity} `{f.Location}`: {f.Claim}\n");
            }
            if (last.Findings.Count > 0)
            {
                sb.Append('\n');
            }
        }
        foreach (var gate in run.History.Where(h => h.Type == "review.gate"))
        {
            var hash = gate.Data.GetValueOrDefault("gateHash") ?? "";
            var head = $"Review gate: `{gate.Data.GetValueOrDefault("file")}` ({(hash.Length > 19 ? hash[..19] : hash)}), {gate.Data.GetValueOrDefault("why")}";
            sb.Append(run.Decisions.LastOrDefault(d => d.Gate == Gates.Review && d.Hash == hash) switch
            {
                { Decision: GateDecision.Approved } d => $"{head}; approved by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC: the change went on with those findings.\n\n",
                { } d => $"{head}; {d.Decision} by {d.By} at {d.At:yyyy-MM-dd HH:mm} UTC. Note to the fixer: {d.Reason}\n\n",
                null => $"{head}; waits for your decision.\n\n",
            });
        }
        if (run.DuplicateOf is { Count: > 0 } earlier)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Same request as {string.Join(", ", earlier)}; started with --force.\n\n");
        }
        sb.Append(CultureInfo.InvariantCulture, $"Base: {run.Pins.BaseBranch} at {run.Pins.BaseCommit}\n\n");
        sb.Append(CultureInfo.InvariantCulture, $"Work branch: {run.WorkBranch} at {run.WorkCommit ?? "(no commit)"}\n\n");
        var surveyFile = Path.Combine(store.RunDir(run.Id), "stack.json");
        if (File.Exists(surveyFile) && FactoryJson.Read<StackSurvey>(surveyFile) is { Violations.Count: > 0 } policySurvey)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Test policy ({policySurvey.Policy}): {policySurvey.Violations.Count} test projects break it on the base commit:\n\n");
            foreach (var v in policySurvey.Violations)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- {v}\n");
            }
            sb.Append('\n');
        }
        if (File.Exists(surveyFile) && FactoryJson.Read<StackSurvey>(surveyFile) is { Suggestions.Count: > 0 } survey)
        {
            sb.Append("Stack survey (`stack.json`) suggestions for the repository:\n\n");
            foreach (var suggestion in survey.Suggestions)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- [{suggestion.Id}] {suggestion.Text}\n");
            }
            sb.Append('\n');
        }
        sb.Append("Steps:\n\n");
        foreach (var step in run.Steps)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- {step.Name}: {step.State}\n");
            foreach (var a in step.Attempts)
            {
                var evidence = step.Checks is null ? $"{a.EventCount} events in `{a.Folder}/events.jsonl`" : $"report in `{a.Folder}/checks.json`";
                var who = a.Agent is null || a.Agent == step.Agent ? "" : $" ({a.Agent})";
                sb.Append(CultureInfo.InvariantCulture, $"  - Attempt {a.Number}{who}: {a.State}. {a.Outcome}. {evidence}.\n");
            }
        }
        var lastChecks = run.Steps.Where(st => st.Checks is not null).SelectMany(st => st.Attempts).LastOrDefault();
        var lastReport = lastChecks is null ? null : Path.Combine(store.RunDir(run.Id), lastChecks.Folder, "checks.json");
        if (lastReport is not null && File.Exists(lastReport) && FactoryJson.Read<ChecksReport>(lastReport) is { } checksReport)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\nPackages: {checksReport.Audit.Summary}.\n");
            if (RedRecord(run) is { } red)
            {
                var released = Released(run)?.Count(f => red.Files.Any(x => x.Path == f)) ?? 0;
                var held = released == 0 ? $"{red.Files.Count} files held unchanged" : $"{red.Files.Count - released} files held unchanged, {released} released by the human's answer";
                sb.Append(CultureInfo.InvariantCulture, $"\nTests written first: {red.Summary}, at commit {red.Commit?[..12]}; {held}.\n");
            }
            if (HoldoutRecord(run) is { } hiddenTests)
            {
                var result = checksReport.Holdout?.Summary ?? "they did not run on the last commit";
                sb.Append(CultureInfo.InvariantCulture, $"\nHidden tests: {hiddenTests.Summary}, at commit {hiddenTests.Commit?[..12]} on {run.HoldoutBranch}; on the last checked commit: {result}.\n");
                foreach (var hc in checksReport.Holdout?.Criteria ?? [])
                {
                    sb.Append(CultureInfo.InvariantCulture, $"- {hc.Id}: {hc.Passed} pass, {hc.Failed} fail\n");
                }
            }
            if (checksReport.Criteria.Count > 0)
            {
                sb.Append(CultureInfo.InvariantCulture, $"\nAcceptance criteria and their tests: {Traceability.Summary(checksReport.Criteria)}.\n\n");
                sb.Append("| Criterion | State | Tests (with the change) | Fail without the change |\n| --- | --- | --- | --- |\n");
                foreach (var t in checksReport.Criteria)
                {
                    var passed = t.Tests.Count(x => x.Outcome == "Passed");
                    var named = t.Tests.Any(x => x.Link == "named") ? " (named in the criterion)" : "";
                    sb.Append(CultureInfo.InvariantCulture, $"| {t.Id} | {t.State} | {passed} of {t.Tests.Count} pass{named} | {Traceability.WithoutTheChange(t)} |\n");
                }
            }
            var p = checksReport.Proof;
            sb.Append(CultureInfo.InvariantCulture, $"\nProof: {p.Summary}.\n");
            foreach (var t in p.Tests)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- `{t.Test}` fails without the change\n");
            }
            var c = checksReport.Coverage;
            sb.Append(CultureInfo.InvariantCulture, $"\nCoverage (a report; it does not fail the run): {c.Summary}.\n");
            foreach (var f in c.Files.Where(f => f.Uncovered.Count > 0))
            {
                sb.Append(CultureInfo.InvariantCulture, $"- `{f.Path}`: {f.Covered} of {f.Lines} changed lines run; not run: lines {string.Join(", ", f.Uncovered)}\n");
            }
            foreach (var f in c.NoData)
            {
                sb.Append(CultureInfo.InvariantCulture, $"- `{f}`: no coverage data (no affected test project loads it, or it holds no code)\n");
            }
        }
        sb.Append(CultureInfo.InvariantCulture, $"\nUsage: {run.Usage.Turns} turns, {run.Usage.InputTokens} input tokens, {run.Usage.OutputTokens} output tokens, {run.Usage.CostUsd:0.####} USD (API price).\n");
        sb.Append(CultureInfo.InvariantCulture, $"\nPR: none. Push and pull requests are a later to-do; push {run.WorkBranch} yourself.\n");
        File.WriteAllText(Path.Combine(store.RunDir(run.Id), "summary.md"), sb.ToString(), FileUtil.Utf8NoBom);
    }

    /// <summary>The holdout folder of a checks attempt: steps/NN-checks/attempt-N gives steps/NN-checks/holdout-N.</summary>
    internal static string HoldoutFolder(string checksAttemptFolder) =>
        checksAttemptFolder[..(checksAttemptFolder.LastIndexOf('/') + 1)] + "holdout-" + checksAttemptFolder[(checksAttemptFolder.LastIndexOf('-') + 1)..];

    private static string RulesOf(HistoryEntry? rated) =>
        rated?.Data.GetValueOrDefault("rules") is { Length: > 0 } rules ? $" ({rules.Replace(",", ", ", StringComparison.Ordinal)})" : "";

    private static string NewRunId(DateTimeOffset now) =>
        $"{now.UtcDateTime.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture)}-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(2))}";
}
