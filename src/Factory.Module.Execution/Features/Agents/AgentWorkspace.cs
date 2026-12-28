using System.Text.Json;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;
using Factory.Module.Execution.Persistence;

namespace Factory.Module.Execution.Features.Agents;

// The run's clone: made before the agent starts and inspected after it has ended.
internal static class AgentWorkspace
{
    public static string CandidateRepository(string dataDirectory, Guid projectId) =>
        IntegrationRequest.Candidates(dataDirectory, projectId);

    // Where the factory leaves a commit it made or accepted for a task's clone.
    public static string IncomingRef(Guid taskId) => $"refs/heads/incoming/{taskId:N}";

    // A clone with no remote, on its own branch, after the project's setup command. A task's later writers reuse
    // it as it was left, and what setup changed is remembered beside it.
    public static async Task<(string StartingSha, string[] Baseline)> PrepareAsync(AgentRun run, string? since,
        string? setup, TimeSpan commandTimeout, TaskUsers users, CancellationToken token)
    {
        var work = run.WorkDirectory;
        var user = users.For(work);
        System.IO.Directory.CreateDirectory(run.Directory);
        var prepared = run.TaskDirectory is { } task ? Path.Combine(task, "baseline.json") : null;
        if (prepared != null)
        {
            if (File.Exists(prepared))
            {
                if (since == null)
                    throw new InvalidOperationException("A later run needs the commit to build on.");
                await TakeInAsync(run, work, user, since, token);
                return (since, JsonSerializer.Deserialize<string[]>(await File.ReadAllBytesAsync(prepared, token))!);
            }
            // Left by a run that failed before any agent saw it.
            LocalDirectory.Delete(work);
        }
        // With a user for the task, the clone is made where only the controller can read and then handed over. A
        // copy rather than links, which would let the user change the source's files.
        var clonePath = user == null ? work : Path.Combine(run.Directory, "source");
        LocalDirectory.Delete(clonePath);
        // On the same drive Git links the history instead of copying it.
        var clone = await ProjectCommand.ExecuteAsync(run.Directory, "git", commandTimeout, token,
            ["clone", "--quiet", "--no-checkout", .. user == null ? [] : new[] { "--no-hardlinks" }, "--",
                run.Repository, clonePath]);
        if (!clone.Succeeded)
            throw new AgentPreparationException($"The repository could not be cloned. {clone.Output.Trim()}");

        await TakeInAsync(run, clonePath, null, run.Base, token);
        var sha = await LocalRepository.FindCommitAsync(clonePath, run.Base, token)
            ?? throw new AgentPreparationException($"The repository has no commit '{run.Base}'.");
        if (user == null)
        {
            await GitAsync(work, null, token, "checkout", "--quiet", "-b", run.Branch, sha);
            // The agent may run any command. Without a remote it cannot push to the source by accident.
            await GitAsync(work, null, token, "remote", "remove", "origin");
        }
        else
        {
            await UserRepository.CreateAsync(clonePath, sha, work, user, run.Branch, token);
            LocalDirectory.Delete(clonePath);
        }
        // Its commits need an author on any machine, and nothing may stop to ask for a signing passphrase.
        await GitAsync(work, user, token, "config", "user.name", "Factory agent");
        await GitAsync(work, user, token, "config", "user.email", "agent@factory.invalid");
        await GitAsync(work, user, token, "config", "commit.gpgsign", "false");

        if (setup != null)
        {
            var result = await ProjectCommand.ShellAsync(work, setup, commandTimeout, token, user);
            await File.WriteAllTextAsync(Path.Combine(run.Directory, "setup.log"), result.Output, token);
            if (!result.Succeeded)
                throw new AgentPreparationException(result.ExitCode == null
                    ? "The setup command ran out of time." : $"The setup command exited with code {result.ExitCode}.");
        }
        var baseline = await StatusAsync(work, user, token);
        if (prepared != null)
            await File.WriteAllBytesAsync(prepared, JsonSerializer.SerializeToUtf8Bytes(baseline), token);
        return (since ?? sha, baseline);
    }

    // Accepted work is not in the project's repository. Only the one branch is fetched, so that the clone receives
    // no other task's unaccepted work.
    private static async Task TakeInAsync(AgentRun run, string into, TaskUser? user, string commit,
        CancellationToken token)
    {
        if (run.TaskId is not { } task || !System.IO.Directory.Exists(run.CandidateRepository) ||
            await LocalRepository.FindCommitAsync(into, commit, token, user) != null)
            return;
        var incoming = IncomingRef(task);
        if ((await RunAsync(run.CandidateRepository, null, token, "rev-parse", "--verify", "--quiet", incoming))
            .ExitCode != 0)
            return;
        var refspec = $"+{incoming}:refs/heads/{IntegrationRequest.Branch}";
        if (user == null)
            await GitAsync(into, null, token, "fetch", "--quiet", "--no-tags", run.CandidateRepository, refspec);
        else
            await UserRepository.SendAsync(run.CandidateRepository, refspec, into, user, token);
    }

    // What the clone holds now. A commit that builds on the start is kept, finished or not.
    public static async Task<(string? CommitSha, string[] Problems)> InspectAsync(AgentRun run, TaskUsers users,
        CancellationToken token)
    {
        var work = run.WorkDirectory;
        // The clone's own configuration can run programs, so Git reads it as the user who could have written it.
        var user = users.For(work);
        var start = run.StartingSha!;
        var head = await GitAsync(work, user, token, "rev-parse", "HEAD");
        var problems = new List<string>();
        var builds = head != start && (await RunAsync(work, user, token, "merge-base", "--is-ancestor", start, head))
            .ExitCode == 0;
        if (head == start)
            problems.Add("No new commit.");
        else if (!builds)
            problems.Add("The commit does not build on the starting one.");

        var branch = await RunAsync(work, user, token, "symbolic-ref", "--quiet", "HEAD");
        if (branch.Output.Trim() != $"refs/heads/{run.Branch}")
            problems.Add("The clone is no longer on the task's branch.");
        problems.AddRange((await StatusAsync(work, user, token)).Except(run.Baseline).Select(entry =>
            entry.StartsWith("??", StringComparison.Ordinal) ? $"Untracked: {entry[3..]}" : $"Not committed: {entry[3..]}"));
        var stashes = await GitAsync(work, user, token, "stash", "list");
        if (stashes != "")
            problems.Add($"Stashed changes: {stashes.Split('\n').Length}.");

        if (!builds)
            return (null, [.. problems]);
        await StoreAsync(run, user, head, token);
        return (head, [.. problems]);
    }

    private static async Task StoreAsync(AgentRun run, TaskUser? user, string head, CancellationToken token)
    {
        var candidates = run.CandidateRepository;
        System.IO.Directory.CreateDirectory(candidates);
        await GitAsync(candidates, null, token, "init", "--quiet", "--bare");
        // A branch, so that a clone of this repository receives the commit.
        var refspec = $"+HEAD:refs/heads/{run.Branch}";
        if (user == null)
            await GitAsync(candidates, null, token, "fetch", "--quiet", "--no-tags", run.WorkDirectory, refspec);
        else
            await UserRepository.ReceiveAsync(candidates, run.WorkDirectory, user, refspec, token);
        if (await GitAsync(candidates, null, token, "rev-parse", $"refs/heads/{run.Branch}") != head)
            throw new IOException("The clone changed while its commit was being stored.");
    }

    // One entry per changed or untracked path, such as "?? notes.txt". Ignored files are left out.
    private static async Task<string[]> StatusAsync(string directory, TaskUser? user, CancellationToken token)
    {
        var output = await GitAsync(directory, user, token, "status", "--porcelain=v1", "-z", "--untracked-files=all");
        var parts = output.Split('\0', StringSplitOptions.RemoveEmptyEntries);
        var entries = new List<string>();
        for (var i = 0; i < parts.Length; i++)
        {
            entries.Add(parts[i]);
            // A rename or copy is followed by the path it came from.
            if (parts[i].Length > 1 && (parts[i][0] is 'R' or 'C' || parts[i][1] is 'R' or 'C'))
                i++;
        }
        return [.. entries];
    }

    private static async Task<string> GitAsync(string directory, TaskUser? user, CancellationToken token,
        params string[] arguments)
    {
        var result = await RunAsync(directory, user, token, arguments);
        return result.ExitCode == 0 ? result.Output.TrimEnd('\r', '\n')
            : throw new IOException($"Git {arguments[0]} failed. {result.Error.Trim()}");
    }

    // The user's Git configuration applies, so that the factory sees files as the agent's Git does. Hooks and
    // monitors stay off: the agent could have set them in the clone, and these calls are the factory's.
    private static Task<CommandResult> RunAsync(string directory, TaskUser? user, CancellationToken token,
        params string[] arguments)
        => LocalCommand.RunAsAsync(user, directory, "git", userGitConfiguration: true, token,
            ["-c", $"core.hooksPath={(OperatingSystem.IsWindows() ? "NUL" : "/dev/null")}",
             "-c", "core.fsmonitor=false", .. arguments]);
}

internal sealed class AgentPreparationException(string message) : IOException(message);
