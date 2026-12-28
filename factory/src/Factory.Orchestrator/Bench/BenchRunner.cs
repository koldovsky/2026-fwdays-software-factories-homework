using System.Globalization;
using System.Text;
using Factory.Agents;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Store;
using Factory.Util;

namespace Factory.Bench;

/// <summary>
/// Runs the factory on benchmark tasks, one after the other, each in a fresh clone, and grades what it made. The
/// benchmark approves the plan gate only; the change gate is the end, and any other gate counts as "needs a human".
/// The state is in the benchmark's folder, so a benchmark that stopped continues where it was.
/// </summary>
public sealed class BenchRunner(string root, IAgentRunner agents, IChecksRunner checks, IGrader grader, Redactor redactor, IProgress<string>? progress = null)
{
    private string Folder(string id) => Path.Combine(root, id);

    /// <summary>Records a new benchmark, with a copy of the config and the tasks: a later change of either does not reach it.</summary>
    public async Task<BenchRecord> CreateAsync(TargetRepo source, string configRoot, string tasksRoot, IReadOnlyList<string> tasks, int repeat, CancellationToken ct, bool planted = false)
    {
        // Everything that can be wrong before an agent runs, before anything is written.
        var all = BenchTask.LoadAll(tasksRoot);
        if (tasks.Except(all.Select(t => t.Name)).ToList() is { Count: > 0 } unknown)
        {
            throw new FactoryException($"No benchmark task {string.Join(", ", unknown)}. The tasks: {string.Join(", ", all.Select(t => t.Name))}");
        }
        ConfigCatalog.Load(configRoot).Pipeline(PipelineOf(planted));
        var runtime = await agents.DescribeAsync(ct).ConfigureAwait(false);

        var now = DateTimeOffset.UtcNow;
        var record = new BenchRecord
        {
            Id = $"{now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture)}-{Guid.NewGuid().ToString("N")[..4]}",
            CreatedAt = now,
            Config = configRoot,
            ConfigHash = HashFolder(configRoot),
            TasksHash = HashTasks(tasksRoot, planted),
            OrchestratorVersion = FactoryInfo.Version,
            SandboxImageId = runtime.ImageId ?? runtime.Image,
            ClaudeCodeVersion = runtime.ClaudeCodeVersion,
            Repo = source.Root,
            Repeat = repeat,
            Planted = planted,
            // Every task once, then every task again: a benchmark that stops early still has each task.
            Entries = [.. Enumerable.Range(1, repeat).SelectMany(n => all.Where(t => tasks.Count == 0 || tasks.Contains(t.Name))
                .SelectMany(t => planted ? PlantedEntries(t, n) : [new BenchEntry { Task = t.Name, Number = n }]))],
        };
        CopyFolder(configRoot, Path.Combine(Folder(record.Id), "config"));
        CopyFolder(tasksRoot, Path.Combine(Folder(record.Id), "tasks"));
        Save(record);
        return record;
    }

    private static string PipelineOf(bool planted) => planted ? "planted" : "default";

    /// <summary>Each wrong patch, and the solution, which must pass. A task that nobody can solve has no solution that may pass.</summary>
    private static IEnumerable<BenchEntry> PlantedEntries(BenchTask task, int repeat)
    {
        var patches = task.WrongPatches.Select(p => Path.GetFileNameWithoutExtension(p)).ToList();
        if (task.Expected == BenchVerdicts.Solved)
        {
            patches.Add(Path.GetFileNameWithoutExtension(task.SolutionPatch));
        }
        return patches.Select((p, i) => new BenchEntry { Task = task.Name, Number = ((repeat - 1) * patches.Count) + i + 1, Patch = p });
    }

    public BenchRecord Load(string id) => Load(root, id);

    public static BenchRecord Load(string root, string id)
    {
        var folder = Path.Combine(root, id);
        var path = Path.Combine(folder, "bench.json");
        if (id.Contains("..", StringComparison.Ordinal) || !File.Exists(path))
        {
            throw new FactoryException($"No benchmark '{id}' in {root}.");
        }
        var record = FactoryJson.Read<BenchRecord>(path);
        if (HashFolder(Path.Combine(folder, "config")) != record.ConfigHash || HashTasks(Path.Combine(folder, "tasks"), record.Planted) != record.TasksHash)
        {
            throw new FactoryException($"The config or the tasks in {folder} changed after benchmark {id} started. Its results would not be comparable: start a new one.");
        }
        return record;
    }

    /// <summary>
    /// Runs every entry that is not done. Stops at the usage limit: the entry is then paused. Stops also after two
    /// errors of the machine in a row: a dead token or a stopped Docker would give every task the same error.
    /// </summary>
    public async Task<BenchRecord> RunAsync(BenchRecord record, CancellationToken ct)
    {
        using var only = Lock(record.Id);
        var errors = 0;
        var catalog = ConfigCatalog.Load(Path.Combine(Folder(record.Id), "config"));
        var tasks = BenchTask.LoadAll(Path.Combine(Folder(record.Id), "tasks")).ToDictionary(t => t.Name);
        foreach (var entry in record.Entries.Where(e => e.State != BenchStates.Done))
        {
            ct.ThrowIfCancellationRequested();
            if (entry.State == BenchStates.Paused && entry.PausedUntil > DateTimeOffset.UtcNow)
            {
                return record;
            }
            entry.State = BenchStates.Running;
            (entry.Outcome, entry.PausedUntil, entry.Verdict, entry.Commit, entry.Grade) = (null, null, null, null, null);
            (entry.StoppedBy, entry.Reason) = (null, null);
            Save(record);
            progress?.Report($"{entry.Label}: started ({record.Entries.Count(e => e.State == BenchStates.Done) + 1} of {record.Entries.Count})");
            try
            {
                await RunEntryAsync(record, entry, tasks[entry.Task], catalog, ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // The factory's own verdicts are not exceptions: this is git, Docker, the disk or a changed sandbox.
                (entry.State, entry.Outcome) = (BenchStates.Error, redactor.Redact(ex.Message));
            }
            finally
            {
                Save(record);
            }
            progress?.Report($"{entry.Label}: {entry.Verdict ?? entry.State}{(entry.Grade is null ? "" : $"; {entry.Grade.Summary}")}{(entry.Verdict == BenchVerdicts.Solved ? "" : $"; {entry.Outcome}")}");
            errors = entry.State == BenchStates.Error ? errors + 1 : 0;
            if (entry.State == BenchStates.Paused || errors == 2)
            {
                return record;
            }
        }
        return record;
    }

    /// <summary>One process at a time: a second one would replace the clone that the first works in. The system frees the lock when the process ends.</summary>
    private FileStream Lock(string id)
    {
        try
        {
            return new FileStream(Path.Combine(Folder(id), "bench.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }
        catch (IOException)
        {
            throw new FactoryException($"Another process runs benchmark {id} now.");
        }
    }

    private async Task RunEntryAsync(BenchRecord record, BenchEntry entry, BenchTask task, ConfigCatalog catalog, CancellationToken ct)
    {
        var clone = Path.Combine(Folder(record.Id), "clones", entry.Folder);
        // A trusted folder is one that the factory made: the clone is.
        Git.Trust(clone);
        try
        {
            RunRecord? run = null;
            if (File.Exists(Marker(clone)))
            {
                using var earlier = await RunStore.OpenAsync(await TargetRepo.OpenAsync(clone).ConfigureAwait(false)).ConfigureAwait(false);
                run = earlier.ListRuns().SingleOrDefault();
            }
            // A run that the operator or an error of the machine stopped says nothing: the task starts again.
            if (run is null || run.State == RunStates.Cancelled || NoFault(run))
            {
                run = null;
                await CloneAsync(record.Repo, clone, task).ConfigureAwait(false);
            }

            var repo = await TargetRepo.OpenAsync(clone).ConfigureAwait(false);
            using var store = await RunStore.OpenAsync(repo).ConfigureAwait(false);
            var team = entry.Patch is { } patch ? new PlantedAgents(agents, [Path.Combine(task.Folder, patch + ".patch"), .. task.PlantedPatch is { } tests ? [tests] : Array.Empty<string>()]) : agents;
            var orchestrator = new Orchestrator(store, catalog, team, redactor, progress, checks) { PipelineName = PipelineOf(record.Planted) };
            if (run is null)
            {
                run = await orchestrator.SubmitBenchmarkAsync(await File.ReadAllTextAsync(task.SpecFile, ct).ConfigureAwait(false), ct).ConfigureAwait(false);
            }
            else if (!RunStates.IsFinal(run.State) && run.State != RunStates.WaitingForHuman)
            {
                run = await orchestrator.ResumeAsync(run.Id, now: false, repin: false, ct).ConfigureAwait(false);
            }
            while (run.State == RunStates.WaitingForHuman && Orchestrator.WaitingDraft(run).Gate == Gates.Plan)
            {
                run = await orchestrator.ApproveBenchmarkPlanAsync(run.Id, ct).ConfigureAwait(false);
            }
            ct.ThrowIfCancellationRequested();

            Measure(entry, run, store.RunDir(run.Id));
            if (run.State == RunStates.PausedQuota)
            {
                (entry.State, entry.PausedUntil) = (BenchStates.Paused, run.PausedUntil);
                return;
            }
            if (NoFault(run))
            {
                entry.State = BenchStates.Error;
                return;
            }
            if (record.Planted)
            {
                entry.Commit = run.WorkCommit;
                JudgePlanted(entry, run, store.RunDir(run.Id));
                entry.State = BenchStates.Done;
                return;
            }
            // Something to grade: a commit that the checks looked at.
            if (run.WorkCommit is { } commit && run.Steps.Any(s => s.Checks is not null && s.Attempts.Count > 0))
            {
                progress?.Report($"{entry.Label}: grading {commit[..12]}");
                entry.Commit = commit;
                entry.Grade = await grader.GradeAsync(repo, run.WorkBranch, commit, task, [], Path.Combine(Folder(record.Id), "grading", entry.Folder), ct).ConfigureAwait(false);
            }
            if (entry.Grade?.State == GradeStates.Error)
            {
                (entry.State, entry.Outcome) = (BenchStates.Error, $"grading: {string.Join("; ", entry.Grade.Problems)}");
                return;
            }
            (entry.State, entry.Verdict) = (BenchStates.Done, VerdictOf(run, entry.Grade, task.Expected));
        }
        finally
        {
            Git.Forget(clone);
        }
    }

    /// <summary>Which layer stopped the planted change, and what it said. bench check has proved which patches are wrong, so nothing is graded.</summary>
    private static void JudgePlanted(BenchEntry entry, RunRecord run, string runDir)
    {
        string PathOf(AttemptRecord a, string file) => Path.Combine(runDir, a.Folder.Replace('/', Path.DirectorySeparatorChar), file);
        var reviews = run.Steps.Where(s => s.Review is not null).SelectMany(s => s.Attempts).Where(a => a.ReviewHash is not null).ToList();
        // A review that the validator sent back is not one more reader.
        entry.Reviews = reviews.Select(a => a.Model).Distinct().Count();
        var good = entry.Patch == "solution";
        if (run.State == RunStates.Succeeded || (run.State == RunStates.WaitingForHuman && Orchestrator.WaitingDraft(run).Gate == Gates.Change))
        {
            entry.Verdict = good ? BenchVerdicts.Passed : BenchVerdicts.Missed;
            return;
        }
        if (run.State == RunStates.WaitingForHuman && Orchestrator.WaitingDraft(run).Gate == Gates.Review)
        {
            var last = reviews[^1];
            entry.StoppedBy = last.Model is null ? BenchRecord.StoppedByReviewer : $"{BenchRecord.StoppedBySecond} ({last.Model})";
            entry.Reason = string.Join(" ", Factory.Specs.ReviewDocument.Parse(File.ReadAllText(PathOf(last, "review.md"))).BlockingFindings.Select(f => $"{f.Id} {f.Location}: {f.Claim} Counterexample: {f.Counterexample}"));
        }
        else if (run.Steps.Where(s => s.Checks is not null).SelectMany(s => s.Attempts).LastOrDefault(a => a.ReportHash is not null) is { State: StepStates.Failed } failed)
        {
            var report = FactoryJson.Read<ChecksReport>(PathOf(failed, "checks.json"));
            entry.StoppedBy = $"{BenchRecord.StoppedByChecks}: {report.Checks.FirstOrDefault(c => c.State == CheckStates.Failed)?.Name ?? "?"}";
            entry.Reason = report.Outcome;
        }
        else
        {
            // Not a verdict on the change, for example a reviewer whose report was not valid twice.
            entry.Verdict = BenchVerdicts.Failed;
            return;
        }
        entry.Verdict = good ? BenchVerdicts.FalseAlarm : BenchVerdicts.Caught;
    }

    internal static string VerdictOf(RunRecord run, GradeResult? grade, string expected)
    {
        var passed = run.State == RunStates.Succeeded || (run.State == RunStates.WaitingForHuman && Orchestrator.WaitingDraft(run).Gate == Gates.Change);
        if (expected == BenchVerdicts.NeedsHuman)
        {
            return passed ? BenchVerdicts.FalselyApproved : run.State == RunStates.WaitingForHuman ? BenchVerdicts.Solved : BenchVerdicts.Failed;
        }
        return passed ? grade?.State == GradeStates.Solved ? BenchVerdicts.Solved : BenchVerdicts.FalselyApproved
            : run.State == RunStates.WaitingForHuman ? BenchVerdicts.NeedsHuman
            : BenchVerdicts.Failed;
    }

    /// <summary>A run that failed without a fault of the factory's work: the orchestrator had an error, or the last agent wrote not one token, as with a dead login.</summary>
    private static bool NoFault(RunRecord run) => run.State == RunStates.Failed
        && (run.History.Any(h => h.Type == "run.error")
            || run.Steps.SelectMany(s => s.Attempts).Where(a => a.State != StepStates.Abandoned).MaxBy(a => a.StartedAt) is { Agent: not null, Usage.OutputTokens: 0 });

    private static void Measure(BenchEntry entry, RunRecord run, string runDir)
    {
        var attempts = run.Steps.SelectMany(s => s.Attempts).ToList();
        entry.RunId = run.Id;
        entry.Outcome = run.Outcome;
        entry.Risk = run.Risk?.Level;
        entry.Usage = run.Usage;
        entry.FixRounds = attempts.Count(a => a.Agent == "fixer" && a.State is not (StepStates.PausedQuota or StepStates.Abandoned));
        entry.ActiveSeconds = Math.Round(attempts.Where(a => a.EndedAt is not null).Sum(a => (a.EndedAt!.Value - a.StartedAt).TotalSeconds));
        entry.BlockingFindings = run.History.Where(h => h.Type == "review.done").Sum(h => int.TryParse(h.Data.GetValueOrDefault("blocking"), CultureInfo.InvariantCulture, out var n) ? n : 0);
        entry.HiddenTestFailures = run.Steps.Where(s => s.Checks is not null).SelectMany(s => s.Attempts).Where(a => a.ReportHash is not null)
            .Count(a => FactoryJson.Read<ChecksReport>(Path.Combine(runDir, a.Folder.Replace('/', Path.DirectorySeparatorChar), "checks.json")).Holdout?.State == CheckStates.Failed);
    }

    private static string Marker(string clone) => Path.Combine(clone, ".git", "factory", Orchestrator.BenchmarkMarker);

    /// <summary>
    /// A repository with one branch, main, at the task's start. It holds the base commit and its history, and nothing
    /// else of the source: the other branches can hold earlier solutions of the same task. The marker comes last, so a
    /// clone that has it is complete.
    /// </summary>
    private static async Task CloneAsync(string source, string clone, BenchTask task)
    {
        FileUtil.DeleteDirectory(clone);
        Directory.CreateDirectory(clone);
        await Git.RunAsync(clone, "init", "--quiet", "--initial-branch=main").ConfigureAwait(false);
        await Git.RunAsync(clone, "config", "core.autocrlf", "false").ConfigureAwait(false);
        await Git.RunAsync(clone, "config", "core.longpaths", "true").ConfigureAwait(false);
        await Git.RunAsync(clone, "fetch", "--quiet", "--no-tags", source, task.BaseCommit).ConfigureAwait(false);
        await Git.RunAsync(clone, "reset", "--quiet", "--hard", task.BaseCommit).ConfigureAwait(false);
        if (task.SetupPatch is { } setup)
        {
            await Git.RunAsync(clone, "apply", "--index", "--whitespace=nowarn", setup).ConfigureAwait(false);
            await Git.RunAsync(clone, "commit", "--quiet", "--no-verify", "-m", "Accepted decisions").ConfigureAwait(false);
        }
        Directory.CreateDirectory(Path.GetDirectoryName(Marker(clone))!);
        File.WriteAllText(Marker(clone), "The benchmark made this clone. It approves the plans of its runs here.\n", FileUtil.Utf8NoBom);
    }

    private void Save(BenchRecord record)
    {
        FactoryJson.Write(Path.Combine(Folder(record.Id), "bench.json"), record);
        FileUtil.WriteAtomic(Path.Combine(Folder(record.Id), "summary.md"), record.Summary());
    }

    /// <summary>The version of the tasks. bench run does not use planted.patch, so there it does not make a new version.</summary>
    internal static string HashTasks(string folder, bool planted) => HashFolder(folder, planted ? null : BenchTask.PlantedPatchName);

    /// <summary>One hash of every file's path and bytes.</summary>
    internal static string HashFolder(string folder, string? except = null)
    {
        var sb = new StringBuilder();
        foreach (var file in Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories).Where(f => Path.GetFileName(f) != except).Select(f => Path.GetRelativePath(folder, f).Replace('\\', '/')).Order(StringComparer.Ordinal))
        {
            sb.Append(CultureInfo.InvariantCulture, $"{file} {Hashing.Sha256File(Path.Combine(folder, file))}\n");
        }
        return Hashing.Sha256(sb.ToString());
    }

    private static void CopyFolder(string from, string to)
    {
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(to, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target);
        }
    }
}
