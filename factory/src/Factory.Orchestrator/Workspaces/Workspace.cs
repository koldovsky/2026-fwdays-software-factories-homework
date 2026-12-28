using Factory.Store;

namespace Factory.Workspaces;

/// <summary>
/// The folder an agent works in: a self-contained clone of the target repository at the base commit,
/// on the run's work branch. It has its own .git, so git works inside the container, and the agent
/// never touches the real repository. The orchestrator commits the result and fetches the branch back.
/// <para>
/// Workspaces live under <see cref="FactoryPaths.WorkspacesRoot"/> on the system drive, not next to the
/// target repository: Docker Desktop can only bind-mount drives its VM sees, and removable or exFAT
/// drives are often not among them.
/// </para>
/// </summary>
public sealed class Workspace
{
    private Workspace(string root, string baseCommit, string branch)
    {
        Root = root;
        Path = System.IO.Path.Combine(root, "repo");
        InputDir = System.IO.Path.Combine(root, "input");
        BaseCommit = baseCommit;
        Branch = branch;
    }

    /// <summary>The folder that holds this workspace: <c>repo/</c> and <c>input/</c>.</summary>
    public string Root { get; }

    /// <summary>The clone the agent works in, mounted read-write at /workspace.</summary>
    public string Path { get; }

    /// <summary>A copy of the step inputs, mounted read-only.</summary>
    public string InputDir { get; }

    public string BaseCommit { get; }
    public string Branch { get; }

    public static async Task<Workspace> CreateAsync(TargetRepo repo, string name, string baseBranch, string baseCommit, string branch)
    {
        var root = System.IO.Path.Combine(FactoryPaths.WorkspacesRoot, name);
        var path = System.IO.Path.Combine(root, "repo");
        Git.Trust(path);
        FileUtil.DeleteDirectory(root);
        Directory.CreateDirectory(System.IO.Path.Combine(root, "input"));

        // Clone only the base branch, so the agent cannot read the run store, other work branches or the hidden tests.
        // --no-local: a local clone copies the whole object store, with the objects of every branch, whatever
        // --single-branch says; git cat-file would read them. Over the git protocol only what the branch reaches comes.
        List<string> args = ["clone", "--quiet", "--no-local", "--no-checkout", "--single-branch", "--no-tags", "-c", "core.autocrlf=false"];
        if (baseBranch != "(detached)")
        {
            args.AddRange(["--branch", baseBranch]);
        }
        args.AddRange([repo.Root, path]);
        await Git.RunAsync(repo.Root, [.. args]).ConfigureAwait(false);
        // -B: when the clone is of the work branch itself, the branch exists already; start it at the given commit.
        await Git.RunAsync(path, "checkout", "--quiet", "-B", branch, baseCommit).ConfigureAwait(false);
        await Git.RunAsync(path, "remote", "remove", "origin").ConfigureAwait(false);
        return new Workspace(root, baseCommit, branch);
    }

    /// <summary>Commits everything the agent left uncommitted and returns the head commit of the work branch.</summary>
    public async Task<string> CommitAllAsync(string message)
    {
        await Git.RunAsync(Path, "add", "--all").ConfigureAwait(false);
        var staged = await Git.TryRunAsync(Path, "diff", "--cached", "--quiet").ConfigureAwait(false);
        if (staged.ExitCode != 0)
        {
            await Git.RunAsync(Path, "commit", "--quiet", "--no-verify", "-m", message).ConfigureAwait(false);
        }
        return await Git.RunAsync(Path, "rev-parse", "HEAD").ConfigureAwait(false);
    }

    /// <summary>
    /// Makes the work since <paramref name="onto"/> one commit, so nothing that an earlier attempt committed and a later
    /// one removed stays in the branch's history. Call it after <see cref="CommitAllAsync"/>. When the files are the same
    /// as at <see cref="BaseCommit"/>, the branch goes back to that commit: the caller sees that nothing changed.
    /// </summary>
    /// <param name="onto">A commit that the work branch reaches.</param>
    /// <returns>The head commit of the work branch.</returns>
    public async Task<string> SquashAsync(string onto, string message)
    {
        var same = await Git.TryRunAsync(Path, "diff", "--quiet", BaseCommit, "HEAD").ConfigureAwait(false);
        if (same.ExitCode == 0)
        {
            await Git.RunAsync(Path, "reset", "--quiet", "--soft", BaseCommit).ConfigureAwait(false);
            return BaseCommit;
        }
        await Git.RunAsync(Path, "reset", "--quiet", "--soft", onto).ConfigureAwait(false);
        return await CommitAllAsync(message).ConfigureAwait(false);
    }

    public Task<string> DiffFromBaseAsync() => Git.RunAsync(Path, "diff", "--binary", BaseCommit, "HEAD");

    /// <summary>Copies the work branch into the target repository. Nothing is pushed anywhere.</summary>
    public Task PublishAsync(TargetRepo repo) =>
        Git.RunAsync(repo.Root, "fetch", "--quiet", "--no-tags", Path, $"+refs/heads/{Branch}:refs/heads/{Branch}");

    /// <summary>Copies a folder and everything in it into <see cref="InputDir"/>, under <paramref name="name"/>.</summary>
    public void CopyInputTree(string fromDir, string name)
    {
        foreach (var file in Directory.EnumerateFiles(fromDir, "*", SearchOption.AllDirectories))
        {
            var target = System.IO.Path.Combine(InputDir, name, System.IO.Path.GetRelativePath(fromDir, file));
            Directory.CreateDirectory(System.IO.Path.GetDirectoryName(target)!);
            File.Copy(file, target, overwrite: true);
        }
    }

    /// <summary>Copies the step inputs into <see cref="InputDir"/>, where the container can mount them.</summary>
    public void CopyInputs(string fromDir)
    {
        foreach (var file in Directory.EnumerateFiles(fromDir))
        {
            File.Copy(file, System.IO.Path.Combine(InputDir, System.IO.Path.GetFileName(file)), overwrite: true);
        }
    }

    public void Delete()
    {
        FileUtil.DeleteDirectory(Root);
        Git.Forget(Path);
    }
}
