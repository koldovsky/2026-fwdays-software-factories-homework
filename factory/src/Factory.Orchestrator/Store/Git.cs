using System.Collections.Concurrent;
using Factory.Util;

namespace Factory.Store;

/// <summary>Thin wrapper over the git CLI. Every call uses a fixed factory identity and no line-ending conversion.</summary>
public static class Git
{
    private static readonly string[] CommonArgs =
    [
        "-c", "user.name=factory",
        "-c", "user.email=factory@localhost",
        "-c", "commit.gpgsign=false",
        "-c", "core.autocrlf=false",
        "-c", "core.safecrlf=false",
    ];

    private static readonly Dictionary<string, string> Environment = new()
    {
        ["GIT_TERMINAL_PROMPT"] = "0",
        ["GIT_OPTIONAL_LOCKS"] = "0",
    };

    /// <summary>Each trusted folder, with how many holders (a workspace, an open run store) use it now.</summary>
    private static readonly ConcurrentDictionary<string, int> Trusted = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Marks a folder the factory created itself (the run-store worktree, a workspace clone) as safe for git.
    /// On a drive that records no file owners (exFAT, FAT32, some network shares), git refuses every repository
    /// with "dubious ownership" unless it is listed in safe.directory. The target repository itself is not
    /// trusted here: that stays the operator's decision, in their own git config.
    /// </summary>
    public static void Trust(string directory) =>
        Trusted.AddOrUpdate(Key(directory), 1, (_, n) => n + 1);

    /// <summary>
    /// Ends one <see cref="Trust"/>; the folder leaves the list when its last holder is done. Every git command carries
    /// the whole list on its command line, and Windows refuses a command line longer than 32,767 characters: a process
    /// that makes many workspaces or opens many run stores must forget them.
    /// </summary>
    public static void Forget(string directory)
    {
        var key = Key(directory);
        if (Trusted.AddOrUpdate(key, 0, (_, n) => n - 1) <= 0)
        {
            Trusted.TryRemove(new KeyValuePair<string, int>(key, 0));
        }
    }

    private static string Key(string directory) => Path.GetFullPath(directory).Replace('\\', '/').TrimEnd('/');

    // safe.directory is honoured on the command line, and git passes it on to the processes it starts (upload-pack for local fetches).
    private static IEnumerable<string> TrustArgs() =>
        Trusted.Keys.SelectMany(d => new[] { "-c", $"safe.directory={d}" });

    public static Task<ProcessOutput> TryRunAsync(string directory, params string[] args) =>
        ProcessRunner.RunAsync("git", [.. CommonArgs, .. TrustArgs(), "-C", directory, .. args], environment: Environment);

    /// <summary>
    /// Reads many files of one commit with one git process (<c>git cat-file --batch</c>), without a checkout.
    /// A path that is not in the commit, or is not a file, maps to null. Text is read as UTF-8.
    /// </summary>
    public static async Task<Dictionary<string, string?>> ReadFilesAsync(string directory, string commit, IReadOnlyCollection<string> paths, CancellationToken ct = default)
    {
        var result = new Dictionary<string, string?>(StringComparer.Ordinal);
        if (paths.Count == 0)
        {
            return result;
        }
        var psi = ProcessRunner.CreateStartInfo("git", [.. CommonArgs, .. TrustArgs(), "-C", directory, "cat-file", "--batch"]);
        psi.RedirectStandardInput = true;
        foreach (var (key, value) in Environment)
        {
            psi.Environment[key] = value;
        }
        using var process = ProcessRunner.StartOrThrow(psi);
        var stderr = process.StandardError.ReadToEndAsync(CancellationToken.None);
        var writer = Task.Run(async () =>
        {
            foreach (var path in paths)
            {
                await process.StandardInput.WriteAsync($"{commit}:{path}\n".AsMemory(), ct).ConfigureAwait(false);
            }
            process.StandardInput.Close();
        }, ct);

        var stdout = process.StandardOutput.BaseStream;
        foreach (var path in paths)
        {
            var header = await ReadLineAsync(stdout, ct).ConfigureAwait(false)
                ?? throw new FactoryException($"git cat-file ended early in '{directory}': {await stderr.ConfigureAwait(false)}");
            var parts = header.Split(' ');
            if (parts.Length != 3 || !long.TryParse(parts[2], System.Globalization.CultureInfo.InvariantCulture, out var size))
            {
                result[path] = null; // "<name> missing", or a tree.
                continue;
            }
            var bytes = new byte[size];
            await stdout.ReadExactlyAsync(bytes, ct).ConfigureAwait(false);
            await ReadLineAsync(stdout, ct).ConfigureAwait(false); // the newline after the content
            result[path] = parts[1] == "blob" ? System.Text.Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF') : null;
        }
        await writer.ConfigureAwait(false);
        await process.WaitForExitAsync(ct).ConfigureAwait(false);
        return result;
    }

    private static async Task<string?> ReadLineAsync(Stream stream, CancellationToken ct)
    {
        var line = new List<byte>();
        var one = new byte[1];
        while (true)
        {
            if (await stream.ReadAsync(one, ct).ConfigureAwait(false) == 0)
            {
                return line.Count == 0 ? null : System.Text.Encoding.UTF8.GetString([.. line]);
            }
            if (one[0] == (byte)'\n')
            {
                return System.Text.Encoding.UTF8.GetString([.. line]);
            }
            line.Add(one[0]);
        }
    }

    /// <summary>Runs git and returns trimmed stdout; throws when git exits with an error.</summary>
    public static async Task<string> RunAsync(string directory, params string[] args)
    {
        var result = await TryRunAsync(directory, args).ConfigureAwait(false);
        if (result.ExitCode != 0)
        {
            throw new FactoryException(
                $"git {string.Join(' ', args)} failed in '{directory}' (exit {result.ExitCode}): {result.StdErr.Trim()}");
        }
        return result.StdOut.TrimEnd('\r', '\n');
    }
}

/// <summary>The repository the factory works on. It also holds the store, on the <c>factory/runs</c> branch.</summary>
public sealed record TargetRepo(string Root, string GitCommonDir)
{
    public string Name => Path.GetFileName(Root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));

    /// <summary>Local working folders of the factory. They live inside the git directory, so they never show up in the code's working tree.</summary>
    public string FactoryDir => Path.Combine(GitCommonDir, "factory");

    public static async Task<TargetRepo> OpenAsync(string path)
    {
        if (!Directory.Exists(path))
        {
            throw new FactoryException($"Folder '{path}' does not exist.");
        }
        var probe = await Git.TryRunAsync(path, "rev-parse", "--show-toplevel").ConfigureAwait(false);
        if (probe.ExitCode != 0)
        {
            if (probe.StdErr.Contains("dubious ownership", StringComparison.Ordinal))
            {
                var gitPath = Path.GetFullPath(path).Replace('\\', '/');
                throw new FactoryException(
                    $"Git does not trust the repository at '{path}' (\"dubious ownership\"). " +
                    "Its drive does not record file owners, or another user owns the folder. " +
                    $"If you trust this repository, run:\n  git config --global --add safe.directory {gitPath}");
            }
            throw new FactoryException($"'{path}' is not a git repository I can open: {probe.StdErr.Trim()}");
        }
        var root = Path.GetFullPath(probe.StdOut.Trim());
        var common = Path.GetFullPath(await Git.RunAsync(root, "rev-parse", "--path-format=absolute", "--git-common-dir").ConfigureAwait(false));
        return new TargetRepo(root, common);
    }

    public async Task<(string Branch, string Commit)> HeadAsync()
    {
        var commit = await Git.TryRunAsync(Root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}").ConfigureAwait(false);
        if (commit.ExitCode != 0)
        {
            throw new FactoryException("The target repository has no commits. Make one commit first.");
        }
        var branch = await Git.RunAsync(Root, "rev-parse", "--abbrev-ref", "HEAD").ConfigureAwait(false);
        return (branch == "HEAD" ? "(detached)" : branch, commit.StdOut.Trim());
    }
}
