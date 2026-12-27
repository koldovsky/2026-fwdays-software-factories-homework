using System.Text.Json;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;

namespace Factory.Module.Execution.Features;

// Git does the pushing and the GitHub CLI handles pull requests, both with the login saved on this computer.
internal sealed class GitHubPublisher(PublishingTools tools) : IPublisher
{
    private const string Fields = "number,url,state";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private string Executable => tools.GitHubExecutable ?? "gh";

    private sealed record Listed(int Number, string Url, string State);

    public async Task<string?> HeadAsync(string candidates, string repository, string branch,
        CancellationToken token)
    {
        var listed = await GitAsync(candidates, token, "ls-remote", "--", repository, $"refs/heads/{branch}");
        if (listed.ExitCode != 0)
            throw new IOException($"The repository could not be read. {listed.Error.Trim()}");
        return listed.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line => line.Split('\t'))
            .Where(parts => parts is [_, var name] && name.Trim() == $"refs/heads/{branch}")
            .Select(parts => parts[0]).SingleOrDefault();
    }

    public async Task<bool> ContainsAsync(string candidates, string repository, string branch, string sha,
        CancellationToken token)
    {
        LocalRepository.RequireCommitId(sha);
        if (await HeadAsync(candidates, repository, branch, token) is not { } head)
            return false;
        if (head == sha)
            return true;
        // The commits behind the remote head may be unknown here.
        var fetch = await GitAsync(candidates, token, "fetch", "--quiet", "--no-tags", "--", repository,
            $"+refs/heads/{branch}:refs/publish/remote");
        if (fetch.ExitCode != 0)
            throw new IOException($"The repository could not be read. {fetch.Error.Trim()}");
        var ancestor = await GitAsync(candidates, token, "merge-base", "--is-ancestor", sha, "refs/publish/remote");
        return ancestor.ExitCode switch
        {
            0 => true,
            1 => false,
            _ => throw new IOException($"Git merge-base failed. {ancestor.Error.Trim()}")
        };
    }

    public async Task<string?> PushAsync(string candidates, string repository, string sha, string branch,
        CancellationToken token)
    {
        LocalRepository.RequireCommitId(sha);
        // No force, ever: a branch that has moved elsewhere refuses the push.
        var push = await GitAsync(candidates, token, "push", "--quiet", "--", repository,
            $"{sha}:refs/heads/{branch}");
        return push.ExitCode == 0 ? null : push.Error.Trim();
    }

    public async Task<PullRequest?> FindAsync(string candidates, string gitHubRepository, string head,
        string baseBranch, CancellationToken token)
    {
        var output = await GitHubAsync(candidates, token, "pr", "list", "--repo", gitHubRepository, "--head", head,
            "--base", baseBranch, "--state", "open", "--json", Fields);
        var listed = Read<Listed[]>(output);
        return listed.Length == 0 ? null : Convert(listed[0]);
    }

    public async Task<PullRequest> ViewAsync(string candidates, string gitHubRepository, int number,
        CancellationToken token)
        => Convert(Read<Listed>(await GitHubAsync(candidates, token, "pr", "view",
            number.ToString(System.Globalization.CultureInfo.InvariantCulture), "--repo", gitHubRepository,
            "--json", Fields)));

    public async Task<PullRequest> OpenAsync(string candidates, string gitHubRepository, string head,
        string baseBranch, string title, string body, CancellationToken token)
    {
        await GitHubAsync(candidates, token, "pr", "create", "--repo", gitHubRepository, "--head", head,
            "--base", baseBranch, "--title", title, "--body", body);
        return await FindAsync(candidates, gitHubRepository, head, baseBranch, token)
            ?? throw new IOException("GitHub does not list the pull request it was asked to open.");
    }

    private static PullRequest Convert(Listed listed) => new(listed.Number, listed.Url, listed.State switch
    {
        "OPEN" => PullRequestState.Open,
        "MERGED" => PullRequestState.Merged,
        "CLOSED" => PullRequestState.Closed,
        _ => throw new IOException($"Unknown pull request state '{listed.State}'.")
    });

    private static T Read<T>(string output)
    {
        try
        {
            return JsonSerializer.Deserialize<T>(output, Json) ?? throw new JsonException();
        }
        catch (JsonException error)
        {
            throw new IOException("The GitHub CLI's answer could not be read.", error);
        }
    }

    private async Task<string> GitHubAsync(string directory, CancellationToken token, params string[] arguments)
    {
        CommandResult result;
        try
        {
            result = await LocalCommand.RunAsync(directory, Executable, userGitConfiguration: true, token, arguments);
        }
        catch (System.ComponentModel.Win32Exception error)
        {
            throw new IOException($"The GitHub CLI could not be started. Install it and run `gh auth login`.", error);
        }
        return result.ExitCode == 0 ? result.Output
            : throw new IOException($"GitHub refused. {result.Error.Trim()}");
    }

    // Hooks stay off: nothing in a repository may run inside the controller.
    private static Task<CommandResult> GitAsync(string directory, CancellationToken token, params string[] arguments)
        => LocalCommand.RunAsync(directory, "git", userGitConfiguration: true, token,
            ["-c", $"core.hooksPath={(OperatingSystem.IsWindows() ? "NUL" : "/dev/null")}",
             "-c", "core.fsmonitor=false", .. arguments]);
}
