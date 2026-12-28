namespace Factory.Infrastructure.Local;

// A repository owned by a task's user. The factory's repositories stay unreadable to that user, so commits are
// moved in and out, and the side that touches the user's repository runs as the user.
public static class UserRepository
{
    // A new repository holding one commit and what it builds on, and nothing else of the source.
    public static async Task CreateAsync(string source, string sha, string work, TaskUser user, string? branch,
        CancellationToken token)
    {
        Directory.CreateDirectory(work);
        user.Give(work);
        await GitAsync(user, work, token, "init", "--quiet");
        await SendAsync(source, $"{sha}:refs/heads/{branch ?? "factory/check"}", work, user, token);
        await SendAsync(source, "refs/tags/*:refs/tags/*", work, user, token);
        await GitAsync(user, work, token,
            branch == null ? ["checkout", "--quiet", "--detach", sha] : ["checkout", "--quiet", branch]);
    }

    // Copies refs from a repository of the factory into the user's.
    public static Task SendAsync(string source, string refspec, string work, TaskUser user, CancellationToken token)
        => GitAsync(null, source, token, "push", "--quiet",
            $"--receive-pack={user.CommandLine("git-receive-pack")}", work, refspec);

    // Copies refs from the user's repository into one of the factory's.
    public static Task ReceiveAsync(string target, string work, TaskUser user, string refspec, CancellationToken token)
        => GitAsync(null, target, token, "fetch", "--quiet", "--no-tags",
            $"--upload-pack={user.CommandLine("git-upload-pack")}", work, refspec);

    private static async Task GitAsync(TaskUser? user, string directory, CancellationToken token,
        params string[] arguments)
    {
        var result = await LocalCommand.RunAsAsync(user, directory, "git", userGitConfiguration: true, token,
            ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", .. arguments]);
        if (result.ExitCode != 0)
            throw new IOException($"Git {arguments[0]} failed. {result.Error.Trim()}");
    }
}
