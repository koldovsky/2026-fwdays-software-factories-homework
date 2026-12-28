namespace Factory.Model;

/// <summary>
/// Checks a run folder on its own, without the orchestrator or git: the history chain in run.json,
/// and that each finished attempt's events.jsonl still has the hash the history recorded.
/// </summary>
public static class RunVerifier
{
    public static IReadOnlyList<string> Verify(string runDir, RunRecord run)
    {
        var problems = HashChain.Verify(run.History).ToList();

        var ended = run.History.Where(h => h.Type == "attempt.ended").ToList();
        foreach (var step in run.Steps)
        {
            foreach (var attempt in step.Attempts.Where(a => a.EndedAt is not null && a.EventsHash is not null))
            {
                var label = $"{step.Name} attempt {attempt.Number}";
                var path = Path.Combine(runDir, attempt.Folder.Replace('/', Path.DirectorySeparatorChar), "events.jsonl");
                if (!File.Exists(path))
                {
                    problems.Add($"{label}: events.jsonl is missing.");
                    continue;
                }
                var actual = Hashing.Sha256File(path);
                var chained = ended.LastOrDefault(h =>
                    h.Data.GetValueOrDefault("step") == step.Name &&
                    h.Data.GetValueOrDefault("attempt") == attempt.Number.ToString(System.Globalization.CultureInfo.InvariantCulture));
                if (chained is null)
                {
                    problems.Add($"{label}: the history has no attempt.ended entry.");
                }
                else if (chained.Data.GetValueOrDefault("eventsHash") != actual)
                {
                    problems.Add($"{label}: events.jsonl does not match the hash in the history.");
                }
                if (attempt.EventsHash != actual)
                {
                    problems.Add($"{label}: events.jsonl does not match the hash in the attempt record.");
                }
            }

            // A checks attempt has no event log; its verification report is the evidence.
            foreach (var attempt in step.Attempts.Where(a => a.EndedAt is not null && a.ReportHash is not null))
            {
                var label = $"{step.Name} attempt {attempt.Number}";
                var path = Path.Combine(runDir, attempt.Folder.Replace('/', Path.DirectorySeparatorChar), "checks.json");
                if (!File.Exists(path))
                {
                    problems.Add($"{label}: checks.json is missing.");
                    continue;
                }
                var actual = Hashing.Sha256File(path);
                // A checks attempt records its report when it ends; a test-writer attempt when its red check ran.
                var chained = run.History.LastOrDefault(h =>
                    h.Type is "attempt.ended" or "tests.checked" && h.Data.ContainsKey("reportHash") &&
                    h.Data.GetValueOrDefault("step") == step.Name &&
                    h.Data.GetValueOrDefault("attempt") == attempt.Number.ToString(System.Globalization.CultureInfo.InvariantCulture));
                if (chained?.Data.GetValueOrDefault("reportHash") != actual)
                {
                    problems.Add($"{label}: checks.json does not match the hash in the history.");
                }
                if (attempt.ReportHash != actual)
                {
                    problems.Add($"{label}: checks.json does not match the hash in the attempt record.");
                }
                // The hidden tests' evidence is outside the attempt folder; checks.json holds its hash.
                if (step.Checks is not null && FactoryJson.Read<Factory.Checks.ChecksReport>(path).Holdout?.EvidenceHash is { } hiddenHash)
                {
                    var hidden = Path.Combine(runDir, Orchestrator.HoldoutFolder(attempt.Folder).Replace('/', Path.DirectorySeparatorChar), "holdout.json");
                    if (!File.Exists(hidden) || Hashing.Sha256File(hidden) != hiddenHash)
                    {
                        problems.Add($"{label}: {Orchestrator.HoldoutFolder(attempt.Folder)}/holdout.json is missing or does not match the hash in checks.json.");
                    }
                }
            }
        }

        VerifySpec(runDir, run, problems);
        if (run.StackSurveyHash is not null)
        {
            var survey = Path.Combine(runDir, "stack.json");
            if (!File.Exists(survey) || Hashing.Sha256File(survey) != run.StackSurveyHash)
            {
                problems.Add("stack.json is missing or does not match the survey hash in run.json.");
            }
        }
        problems.AddRange(Factory.Config.RunConfig.Verify(runDir, run.Pins));
        return problems;
    }

    /// <summary>
    /// spec.md and adr.md must have the hashes that the run recorded, every gate decision must be in the history
    /// chain, an accepted ADR must be the approved draft, and no step after the spec gate may have run unless a human
    /// or the submitter approved exactly this spec.
    /// </summary>
    private static void VerifySpec(string runDir, RunRecord run, List<string> problems)
    {
        foreach (var d in run.Decisions)
        {
            var (type, key) = d.Gate switch
            {
                Gates.Fix => ("fix.answered", "questionHash"),
                Gates.Adr => ($"adr.{(d.Decision == GateDecision.Approved ? "approved" : "rejected")}", "adrHash"),
                Gates.Review => ($"review.{(d.Decision == GateDecision.Approved ? "approved" : "rejected")}", "gateHash"),
                Gates.Plan => ($"plan.{(d.Decision == GateDecision.Approved ? "approved" : "rejected")}", "planHash"),
                Gates.Change => ($"change.{(d.Decision == GateDecision.Approved ? "approved" : "rejected")}", "gateHash"),
                _ => ($"spec.{(d.Decision == GateDecision.Approved ? "approved" : "rejected")}", "specHash"),
            };
            var allowed = d.Allowed is { Count: > 0 } files ? string.Join(",", files) : null;
            if (!run.History.Any(h => h.Type == type && h.Data.GetValueOrDefault(key) == d.Hash
                && (d.Gate != Gates.Fix || (h.Data.GetValueOrDefault("answer") == d.Reason && h.Data.GetValueOrDefault("allowed") == allowed))
                && (d.Gate != Gates.Change || h.Data.GetValueOrDefault("commit") == d.Commit)
                && (h.Data.GetValueOrDefault("by") == GateDecision.ByBenchmark) == (d.By == GateDecision.ByBenchmark)))
            {
                problems.Add($"The {d.Decision} decision of {d.At:u} on {d.Gate} {d.Hash} is not in the history.");
            }
            // The chain says what the run is for, from its first entry: run.json alone does not decide it.
            if (d.By == GateDecision.ByBenchmark
                && (d.Gate != Gates.Plan || run.History.FirstOrDefault()?.Data.GetValueOrDefault("purpose") != RunPurposes.Benchmark))
            {
                problems.Add($"The benchmark approved the {d.Gate} gate of a run that needs a human there.");
            }
        }
        VerifyQuestions(runDir, run, problems);
        VerifyReviews(runDir, run, problems);
        VerifyRisk(runDir, run, problems);
        VerifyDraft(runDir, "adr.md", run.AdrHash, problems);
        if (run.Adr is { } adr)
        {
            if (!run.Decisions.Any(d => d.Gate == Gates.Adr && d.Decision == GateDecision.Approved && d.Hash == adr.DraftHash))
            {
                problems.Add($"ADR {adr.Number:D4} is on the work branch, but nobody approved its draft {adr.DraftHash}.");
            }
            if (!run.History.Any(h => h.Type == "adr.committed" && h.Data.GetValueOrDefault("commit") == adr.Commit))
            {
                problems.Add($"The commit {adr.Commit} of ADR {adr.Number:D4} is not in the history.");
            }
        }

        var specGate = run.Steps.FindIndex(s => s.Gate == "spec");
        if (run.SpecHash is null)
        {
            if (specGate >= 0 && run.Steps.Skip(specGate + 1).Any(s => s.Attempts.Count > 0))
            {
                problems.Add("Steps after the spec gate ran, but the run has no spec.");
            }
            return;
        }
        VerifyDraft(runDir, "spec.md", run.SpecHash, problems);
        if (specGate >= 0 && run.Steps.Skip(specGate + 1).Any(s => s.Attempts.Count > 0)
            && !run.Decisions.Any(d => d.Gate != Gates.Adr && d.Decision == GateDecision.Approved && d.Hash == run.SpecHash))
        {
            problems.Add("Steps after the spec gate ran, but nobody approved this spec.");
        }
    }

    /// <summary>
    /// Every fixer question still has the hash the history recorded, every answer answers one of them and releases
    /// only files that the test writer locked, and every fix attempt after an answer names an answered question.
    /// </summary>
    private static void VerifyQuestions(string runDir, RunRecord run, List<string> problems)
    {
        var asked = run.History.Where(h => h.Type == "fix.asked").ToList();
        foreach (var h in asked)
        {
            var file = h.Data.GetValueOrDefault("file");
            if (file is null || file.Contains("..", StringComparison.Ordinal))
            {
                problems.Add("A fix.asked entry of the history has no valid file.");
                continue;
            }
            VerifyDraft(runDir, file.Replace('/', Path.DirectorySeparatorChar), h.Data.GetValueOrDefault("questionHash"), problems);
        }
        if (run.QuestionHash is not null && !asked.Any(h => h.Data.GetValueOrDefault("questionHash") == run.QuestionHash && h.Data.GetValueOrDefault("file") == run.QuestionFile))
        {
            problems.Add($"The question {run.QuestionHash} in run.json is not in the history.");
        }

        var answers = run.Decisions.Where(d => d.Gate == Gates.Fix).ToList();
        HashSet<string>? locked = null;
        foreach (var d in answers)
        {
            if (!asked.Any(h => h.Data.GetValueOrDefault("questionHash") == d.Hash))
            {
                problems.Add($"The answer of {d.At:u} answers {d.Hash}, which no fixer asked.");
            }
            if (d.Allowed is { Count: > 0 } allowed)
            {
                locked ??= AllowableFiles(runDir, run);
                foreach (var f in allowed.Where(f => !locked.Contains(f)))
                {
                    problems.Add($"The answer of {d.At:u} allows a change to {f}, which is not a file the test writer locked or one with a guard finding.");
                }
            }
        }
        foreach (var step in run.Steps)
        {
            foreach (var a in step.Attempts.Where(a => a.Answers is not null))
            {
                if (!answers.Any(d => d.Decision == GateDecision.Answered && d.Hash == a.Answers))
                {
                    problems.Add($"{step.Name} attempt {a.Number} follows an answer to {a.Answers}, but the human gave none.");
                }
            }
        }
    }

    /// <summary>
    /// Every review still has the hash its attempt recorded, every review gate file the hash the history recorded,
    /// every decision at the review gate decides a gate that waited, and every fix for a review names a review or a
    /// human's rejection.
    /// </summary>
    private static void VerifyReviews(string runDir, RunRecord run, List<string> problems)
    {
        var reviews = new HashSet<string>(StringComparer.Ordinal);
        foreach (var step in run.Steps.Where(s => s.Review is not null))
        {
            foreach (var a in step.Attempts.Where(a => a.ReviewHash is not null))
            {
                VerifyDraft(runDir, Path.Combine(a.Folder.Replace('/', Path.DirectorySeparatorChar), "review.md"), a.ReviewHash, problems);
                reviews.Add(a.ReviewHash!);
            }
        }
        var gates = run.History.Where(h => h.Type == "review.gate").ToList();
        foreach (var h in gates)
        {
            var file = h.Data.GetValueOrDefault("file");
            if (file is null || file.Contains("..", StringComparison.Ordinal))
            {
                problems.Add("A review.gate entry of the history has no valid file.");
                continue;
            }
            VerifyDraft(runDir, file.Replace('/', Path.DirectorySeparatorChar), h.Data.GetValueOrDefault("gateHash"), problems);
        }
        if (run.ReviewHash is not null && !gates.Any(h => h.Data.GetValueOrDefault("gateHash") == run.ReviewHash && h.Data.GetValueOrDefault("file") == run.ReviewFile))
        {
            problems.Add($"The review gate {run.ReviewHash} in run.json is not in the history.");
        }
        var decisions = run.Decisions.Where(d => d.Gate is Gates.Review or Gates.Change).ToList();
        foreach (var d in decisions.Where(d => d.Gate == Gates.Review && !gates.Any(h => h.Data.GetValueOrDefault("gateHash") == d.Hash)))
        {
            problems.Add($"The review decision of {d.At:u} decides {d.Hash}, which no review gate showed.");
        }
        foreach (var step in run.Steps)
        {
            foreach (var a in step.Attempts.Where(a => a.Reviews is not null))
            {
                if (!reviews.Contains(a.Reviews!) && !decisions.Any(d => d.Decision == GateDecision.Rejected && d.Hash == a.Reviews))
                {
                    problems.Add($"{step.Name} attempt {a.Number} fixes the review {a.Reviews}, but the run has no such review or rejection.");
                }
            }
        }
    }

    /// <summary>
    /// The risk files still have the hashes the history recorded; no step after a high-risk plan ran unless a human
    /// approved that plan; every change decision decides a change gate that showed that commit; and a run that
    /// succeeded through a change gate either was low risk or has the human's approval of its final work commit.
    /// </summary>
    private static void VerifyRisk(string runDir, RunRecord run, List<string> problems)
    {
        foreach (var h in run.History.Where(h => h.Type == "risk.rated"))
        {
            var file = h.Data.GetValueOrDefault("file");
            if (file is null || file.Contains("..", StringComparison.Ordinal))
            {
                problems.Add("A risk.rated entry of the history has no valid file.");
                continue;
            }
            VerifyDraft(runDir, file.Replace('/', Path.DirectorySeparatorChar), h.Data.GetValueOrDefault("riskHash"), problems);
        }
        foreach (var step in run.Steps.Where(s => s.Checks is not null))
        {
            foreach (var a in step.Attempts.Where(a => a.RiskHash is not null))
            {
                VerifyDraft(runDir, Path.Combine(a.Folder.Replace('/', Path.DirectorySeparatorChar), "risk.json"), a.RiskHash, problems);
            }
        }
        if (run.Risk is { SpecHash.Length: > 0 } risk)
        {
            VerifyDraft(runDir, Path.Combine("risk", "spec.json"), risk.SpecHash, problems);
        }

        VerifyDraft(runDir, "plan.md", run.PlanHash, problems);
        if (run.PlanHash is not null && !run.History.Any(h => h.Type == "plan.drafted" && h.Data.GetValueOrDefault("planHash") == run.PlanHash))
        {
            problems.Add($"The plan {run.PlanHash} in run.json is not in the history.");
        }
        var planStep = run.Steps.FindIndex(s => s.Plan);
        if (run.PlanGated && planStep >= 0 && run.Steps.Skip(planStep + 1).Any(s => s.Attempts.Count > 0)
            && !run.Decisions.Any(d => d.Gate == Gates.Plan && d.Decision == GateDecision.Approved && d.Hash == run.PlanHash))
        {
            problems.Add("The run is high risk, and steps after the plan ran, but nobody approved its plan.");
        }

        var gates = run.History.Where(h => h.Type == "change.gate").ToList();
        foreach (var h in gates)
        {
            var file = h.Data.GetValueOrDefault("file");
            if (file is null || file.Contains("..", StringComparison.Ordinal))
            {
                problems.Add("A change.gate entry of the history has no valid file.");
                continue;
            }
            VerifyDraft(runDir, file.Replace('/', Path.DirectorySeparatorChar), h.Data.GetValueOrDefault("gateHash"), problems);
        }
        foreach (var d in run.Decisions.Where(d => d.Gate == Gates.Change))
        {
            if (!gates.Any(h => h.Data.GetValueOrDefault("gateHash") == d.Hash && h.Data.GetValueOrDefault("commit") == d.Commit))
            {
                problems.Add($"The change decision of {d.At:u} decides {d.Hash} on commit {d.Commit}, which no change gate showed.");
            }
        }
        if (run.State == RunStates.Succeeded && run.Steps.Any(s => s.Gate == Gates.Change))
        {
            var approved = run.Decisions.Any(d => d.Gate == Gates.Change && d.Decision == GateDecision.Approved && d.Commit == run.WorkCommit);
            var auto = run.History.Any(h => h.Type == "change.auto" && h.Data.GetValueOrDefault("commit") == run.WorkCommit && h.Data.GetValueOrDefault("risk") == "low");
            if (!approved && !(auto && run.Risk?.Level == "low"))
            {
                problems.Add($"The run succeeded, but nobody approved its work commit {run.WorkCommit}, and it is not low risk.");
            }
        }
    }

    /// <summary>
    /// The files that a human answer at the fix gate may allow: those that the red check of the test-writer step locked,
    /// the hidden test files of the holdout step (allowed, they no longer run), and those where the guard check found a
    /// change that weakens the checks, in any checks report of the run.
    /// </summary>
    public static HashSet<string> AllowableFiles(string runDir, RunRecord run)
    {
        var files = new HashSet<string>(StringComparer.Ordinal);
        var red = run.Steps.Where(s => s.Red is not null && !s.Holdout).SelectMany(s => s.Attempts)
            .LastOrDefault(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
        var hidden = run.Steps.Where(s => s.Holdout).SelectMany(s => s.Attempts)
            .LastOrDefault(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
        foreach (var attempt in run.Steps.SelectMany(s => s.Attempts).Where(a => a.ReportHash is not null))
        {
            var path = Path.Combine(runDir, attempt.Folder.Replace('/', Path.DirectorySeparatorChar), "checks.json");
            if (!File.Exists(path))
            {
                continue;
            }
            var report = FactoryJson.Read<Factory.Checks.ChecksReport>(path);
            if ((attempt == red || attempt == hidden) && report.Red is { } locked)
            {
                files.UnionWith(locked.Files.Select(f => f.Path));
            }
            files.UnionWith(report.Checks.Where(c => c.Name == "guard").SelectMany(c => c.Findings).Select(f => f.File).OfType<string>());
        }
        return files;
    }

    private static void VerifyDraft(string runDir, string file, string? hash, List<string> problems)
    {
        if (hash is null)
        {
            return;
        }
        var path = Path.Combine(runDir, file);
        if (!File.Exists(path))
        {
            problems.Add($"{file} is missing.");
        }
        else if (Hashing.Sha256File(path) != hash)
        {
            problems.Add($"{file} does not match its hash in run.json.");
        }
    }
}
