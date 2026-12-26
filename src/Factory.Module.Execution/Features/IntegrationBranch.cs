using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;
using Factory.Module.Execution.Features.Agents;

namespace Factory.Module.Execution.Features;

// All work happens in the project's bare candidate repository. The project's repository is only read.
// A commit meant for an agent's clone is left on the task's "incoming" branch, which holds nothing unaccepted
// except that task's own work.
internal sealed class IntegrationBranch : IIntegrationBranch
{
    private const string Ref = $"refs/heads/{IntegrationRequest.Branch}";

    public async Task<StartPoint> StartAsync(IntegrationRequest request, CancellationToken token)
    {
        var candidates = AgentWorkspace.CandidateRepository(request.DataDirectory, request.ProjectId);
        var asBefore = new StartPoint(request.Repository, request.Base);
        // Nothing has been accepted yet, so the task starts from the base as it always did.
        if (!Directory.Exists(candidates) || await FindAsync(candidates, Ref, token) is not { } tip)
            return asBefore;
        var (baseSha, problem) = await ReadBaseAsync(candidates, request, token);
        if (baseSha == null)
            return asBefore with { Problem = problem };
        // The owner has taken the accepted work, and perhaps added to it.
        if (await IsAncestorAsync(candidates, tip, baseSha, token))
            return asBefore;

        var start = await CombineBaseAsync(candidates, request, baseSha, tip, token);
        if (start == null)
            return asBefore with { Problem = BaseConflicts(candidates, request) };
        await HandOverAsync(candidates, request.TaskId, start, token);
        return new(candidates, start);
    }

    public async Task<MergeResult> MergeAsync(IntegrationRequest request, string commitSha, CancellationToken token)
    {
        LocalRepository.RequireCommitId(commitSha);
        var candidates = AgentWorkspace.CandidateRepository(request.DataDirectory, request.ProjectId);
        if (!Directory.Exists(candidates) || await FindAsync(candidates, commitSha, token) == null)
            return new(MergeOutcome.Blocked, Problem: $"The checked commit {commitSha} is missing from {candidates}.");
        var tip = await FindAsync(candidates, Ref, token);
        // An earlier call may have moved the branch before its result was saved.
        if (tip != null && await IsAncestorAsync(candidates, commitSha, tip, token))
            return new(MergeOutcome.Merged, commitSha);

        var (baseSha, problem) = await ReadBaseAsync(candidates, request, token);
        if (baseSha == null)
            return new(MergeOutcome.Blocked, Problem: problem);
        if (await IsAncestorAsync(candidates, commitSha, baseSha, token))
            return new(MergeOutcome.Merged, commitSha);
        // A checked commit that holds the base and everything accepted so far is what the branch should hold.
        if (await IsAncestorAsync(candidates, baseSha, commitSha, token) &&
            (tip == null || await IsAncestorAsync(candidates, tip, commitSha, token)))
        {
            // Fails when the branch is no longer where it was read. The next call looks again.
            await GitAsync(candidates, token, "update-ref", "-m", $"task {request.TaskId:N}", Ref, commitSha,
                tip ?? "");
            return new(MergeOutcome.Merged, commitSha);
        }

        // Where the two have diverged this is a new commit each time, so it is made only when work is missing.
        var onto = tip == null ? baseSha : await CombineBaseAsync(candidates, request, baseSha, tip, token);
        if (onto == null)
            return new(MergeOutcome.Blocked, Problem: BaseConflicts(candidates, request));
        var combined = await CombineAsync(candidates, request, onto, commitSha, token);
        await HandOverAsync(candidates, request.TaskId, combined ?? onto, token);
        return combined == null
            ? new(MergeOutcome.Conflict, Onto: onto)
            : new(MergeOutcome.Combined, combined, onto);
    }

    private static string BaseConflicts(string candidates, IntegrationRequest request) =>
        $"'{request.Base}' and the accepted work conflict. In your repository, run " +
        $"`git fetch \"{candidates}\" {IntegrationRequest.Branch}`, then `git merge FETCH_HEAD` on '{request.Base}', " +
        "resolve the conflicts, commit and retry. Or stop the task.";

    // Copies the project's branches beside the factory's own, where a clone does not receive them.
    private static async Task<(string? Sha, string? Problem)> ReadBaseAsync(string candidates,
        IntegrationRequest request, CancellationToken token)
    {
        // The user's Git configuration applies here, so saved credentials work for a private remote.
        var fetch = await LocalCommand.RunAsync(candidates, "git", userGitConfiguration: true, token, "fetch",
            "--quiet", "--prune", "--no-tags", "--", request.Repository, "+refs/heads/*:refs/project/heads/*",
            "+refs/tags/*:refs/tags/*");
        if (fetch.ExitCode != 0)
            return (null, $"The project's repository could not be read. {fetch.Error.Trim()} Retry, or stop?");
        var sha = await FindAsync(candidates, $"refs/project/heads/{request.Base}", token)
            ?? await FindAsync(candidates, request.Base, token);
        return sha != null ? (sha, null)
            : (null, $"The project's repository has no commit '{request.Base}'. Retry, or stop?");
    }

    private static async Task<string?> CombineBaseAsync(string candidates, IntegrationRequest request,
        string baseSha, string tip, CancellationToken token)
    {
        if (await IsAncestorAsync(candidates, baseSha, tip, token))
            return tip;
        if (await IsAncestorAsync(candidates, tip, baseSha, token))
            return baseSha;
        return await CombineAsync(candidates, request, tip, baseSha, token);
    }

    // A merge commit of the two, or null when they conflict. No branch moves.
    private static async Task<string?> CombineAsync(string candidates, IntegrationRequest request, string first,
        string second, CancellationToken token)
    {
        var directory = Path.Combine(request.DataDirectory, "tasks", request.TaskId.ToString("N"), "merge");
        // One left by a controller that died while merging.
        await RemoveAsync(candidates, directory, token);
        await GitAsync(candidates, token, "worktree", "add", "--quiet", "--detach", directory, first);
        try
        {
            var merge = await RunAsync(directory, token, "-c", "user.name=Factory",
                "-c", "user.email=factory@factory.invalid", "-c", "commit.gpgsign=false", "-c", "rerere.enabled=false",
                "merge", "--quiet", "--no-ff", "--no-edit", "-m", $"Combine accepted work for task {request.TaskId:N}",
                second);
            if (merge.ExitCode == 0)
                return await GitAsync(directory, token, "rev-parse", "HEAD");
            if (await GitAsync(directory, token, "ls-files", "--unmerged") != "")
                return null;
            throw new IOException($"Git merge failed. {merge.Error.Trim()}");
        }
        finally
        {
            await RemoveAsync(candidates, directory, CancellationToken.None);
        }
    }

    private static async Task RemoveAsync(string candidates, string directory, CancellationToken token)
    {
        LocalDirectory.Delete(directory);
        await GitAsync(candidates, token, "worktree", "prune", "--expire", "now");
    }

    private static Task HandOverAsync(string candidates, Guid taskId, string sha, CancellationToken token)
        => GitAsync(candidates, token, "update-ref", AgentWorkspace.IncomingRef(taskId), sha);

    private static async Task<string?> FindAsync(string directory, string revision, CancellationToken token)
    {
        var found = await RunAsync(directory, token, "rev-parse", "--verify", "--quiet", "--end-of-options",
            revision + "^{commit}");
        return found.ExitCode == 0 ? found.Output.Trim() : null;
    }

    private static async Task<bool> IsAncestorAsync(string directory, string ancestor, string commit,
        CancellationToken token)
    {
        var result = await RunAsync(directory, token, "merge-base", "--is-ancestor", ancestor, commit);
        return result.ExitCode switch
        {
            0 => true,
            1 => false,
            _ => throw new IOException($"Git merge-base failed. {result.Error.Trim()}")
        };
    }

    // Hooks stay off: nothing in a repository may run inside the controller.
    private static Task<CommandResult> RunAsync(string directory, CancellationToken token, params string[] arguments)
        => LocalCommand.RunAsync(directory, "git", userGitConfiguration: true, token,
            ["-c", $"core.hooksPath={(OperatingSystem.IsWindows() ? "NUL" : "/dev/null")}",
             "-c", "core.fsmonitor=false", .. arguments]);

    private static async Task<string> GitAsync(string directory, CancellationToken token,
        params string[] arguments)
    {
        var result = await RunAsync(directory, token, arguments);
        return result.ExitCode == 0 ? result.Output.TrimEnd('\r', '\n')
            : throw new IOException($"Git {arguments[0]} failed. {result.Error.Trim()}");
    }
}
