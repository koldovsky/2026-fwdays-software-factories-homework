using Factory.Model;

namespace Factory.Store;

/// <summary>
/// The run store: one folder per run on the orphan branch <c>factory/runs</c> of the target repository.
/// The orchestrator writes through a private worktree of that branch and commits every change,
/// so git history is the audit log. Commits are serialised, so parallel runs never conflict.
/// </summary>
public sealed class RunStore : IDisposable
{
    public const string Branch = "factory/runs";
    private const string BranchRef = "refs/heads/" + Branch;

    private readonly SemaphoreSlim _commitGate = new(1, 1);

    private RunStore(TargetRepo repo, string worktree)
    {
        Repo = repo;
        WorktreePath = worktree;
    }

    public TargetRepo Repo { get; }
    public string WorktreePath { get; }
    public string RunsDir => Path.Combine(WorktreePath, "runs");

    public static async Task<RunStore> OpenAsync(TargetRepo repo)
    {
        var worktree = Path.Combine(repo.FactoryDir, "runs-worktree");
        Git.Trust(worktree);
        try
        {
            if (!File.Exists(Path.Combine(worktree, ".git")) || !await RepairWorktreeAsync(repo, worktree).ConfigureAwait(false))
            {
                await CreateWorktreeAsync(repo, worktree).ConfigureAwait(false);
            }
            Directory.CreateDirectory(Path.Combine(worktree, "runs"));
        }
        catch
        {
            Git.Forget(worktree);
            throw;
        }
        return new RunStore(repo, worktree);
    }

    /// <summary>
    /// Git keeps absolute paths in both links of a worktree, so a moved or renamed target repository
    /// leaves them pointing at the old location. <c>git worktree repair</c> rewrites them, and does nothing
    /// when they are correct. Returns false if the worktree still does not work.
    /// </summary>
    private static async Task<bool> RepairWorktreeAsync(TargetRepo repo, string worktree)
    {
        await Git.TryRunAsync(repo.Root, "worktree", "repair", worktree).ConfigureAwait(false);
        var check = await Git.TryRunAsync(worktree, "rev-parse", "--abbrev-ref", "HEAD").ConfigureAwait(false);
        return check.ExitCode == 0 && check.StdOut.Trim() == Branch;
    }

    private static async Task CreateWorktreeAsync(TargetRepo repo, string worktree)
    {
        await Git.RunAsync(repo.Root, "worktree", "prune").ConfigureAwait(false);
        if (Directory.Exists(worktree))
        {
            Directory.Delete(worktree, recursive: true);
        }
        Directory.CreateDirectory(repo.FactoryDir);

        var exists = await Git.TryRunAsync(repo.Root, "rev-parse", "--verify", "--quiet", BranchRef).ConfigureAwait(false);
        if (exists.ExitCode == 0)
        {
            await Git.RunAsync(repo.Root, "worktree", "add", "--quiet", worktree, Branch).ConfigureAwait(false);
            return;
        }

        // Git 2.40 has no "worktree add --orphan", so start detached with no checkout, then switch to a new orphan branch.
        await repo.HeadAsync().ConfigureAwait(false);
        await Git.RunAsync(repo.Root, "worktree", "add", "--quiet", "--no-checkout", "--detach", worktree, "HEAD").ConfigureAwait(false);
        await Git.RunAsync(worktree, "checkout", "--quiet", "--orphan", Branch).ConfigureAwait(false);
        await Git.RunAsync(worktree, "read-tree", "--empty").ConfigureAwait(false);
        File.WriteAllText(Path.Combine(worktree, "README.md"), ReadmeText, FileUtil.Utf8NoBom);
        File.WriteAllText(Path.Combine(worktree, ".gitignore"), "*.tmp\n", FileUtil.Utf8NoBom);
        await Git.RunAsync(worktree, "add", "README.md", ".gitignore").ConfigureAwait(false);
        await Git.RunAsync(worktree, "commit", "--quiet", "--no-verify", "-m", "factory: start the run store").ConfigureAwait(false);
    }

    private const string ReadmeText = """
        # factory/runs

        This orphan branch is the store of the AI software factory. It shares no history with the code.

        - `runs/<run-id>/run.json`: state, pins, usage and the hash-chained history of the run.
        - `runs/<run-id>/lock.json`: which orchestrator drives the run, and its lease.
        - `runs/<run-id>/steps/<NN-step>/attempt-<N>/`: what happened on one try of one step.

        Every change is a commit. Do not rewrite this branch.

        """;

    public string RunDir(string runId) => Path.Combine(RunsDir, runId);

    public string RelativeRunDir(string runId) => $"runs/{runId}";

    public void Save(RunRecord run)
    {
        run.UpdatedAt = DateTimeOffset.UtcNow;
        FactoryJson.Write(Path.Combine(RunDir(run.Id), "run.json"), run);
    }

    public RunRecord? Load(string runId)
    {
        var path = Path.Combine(RunDir(runId), "run.json");
        return File.Exists(path) ? FactoryJson.Read<RunRecord>(path) : null;
    }

    public void SaveLock(string runId, LockRecord record) => FactoryJson.Write(Path.Combine(RunDir(runId), "lock.json"), record);

    public LockRecord? LoadLock(string runId)
    {
        var path = Path.Combine(RunDir(runId), "lock.json");
        return File.Exists(path) ? FactoryJson.Read<LockRecord>(path) : null;
    }

    public IReadOnlyList<RunRecord> ListRuns()
    {
        if (!Directory.Exists(RunsDir))
        {
            return [];
        }
        var runs = new List<RunRecord>();
        foreach (var dir in Directory.EnumerateDirectories(RunsDir))
        {
            var run = Load(Path.GetFileName(dir));
            if (run is not null)
            {
                runs.Add(run);
            }
        }
        return runs;
    }

    /// <summary>Finds a run by its full id or by a unique prefix.</summary>
    public string ResolveId(string idOrPrefix)
    {
        if (Directory.Exists(RunDir(idOrPrefix)) && File.Exists(Path.Combine(RunDir(idOrPrefix), "run.json")))
        {
            return idOrPrefix;
        }
        var matches = Directory.Exists(RunsDir)
            ? Directory.EnumerateDirectories(RunsDir).Select(Path.GetFileName).Where(n => n!.StartsWith(idOrPrefix, StringComparison.Ordinal)).ToList()
            : [];
        return matches.Count switch
        {
            1 => matches[0]!,
            0 => throw new FactoryException($"No run matches '{idOrPrefix}'."),
            _ => throw new FactoryException($"'{idOrPrefix}' matches {matches.Count} runs. Give more of the id."),
        };
    }

    /// <summary>Commits every change in one run folder. Does nothing when the folder has not changed.</summary>
    public async Task CommitAsync(string runId, string message)
    {
        await _commitGate.WaitAsync().ConfigureAwait(false);
        try
        {
            var path = RelativeRunDir(runId);
            await Git.RunAsync(WorktreePath, "add", "--all", "--", path).ConfigureAwait(false);
            var staged = await Git.TryRunAsync(WorktreePath, "diff", "--cached", "--quiet", "--", path).ConfigureAwait(false);
            if (staged.ExitCode == 0)
            {
                return;
            }
            // The run store is factory data, not code: repository hooks (formatters, linters) do not apply to it.
            await Git.RunAsync(WorktreePath, "commit", "--quiet", "--no-verify", "-m", message, "--", path).ConfigureAwait(false);
        }
        finally
        {
            _commitGate.Release();
        }
    }

    private int _disposed;

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 0)
        {
            _commitGate.Dispose();
            Git.Forget(WorktreePath);
        }
    }
}
