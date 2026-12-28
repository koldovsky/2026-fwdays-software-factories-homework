using System.Text;
using Factory.Agents;
using Factory.Util;

namespace Factory.Checks;

/// <summary>One command of a check: the project it is for, and its argument list.</summary>
internal sealed record ProjectCommand(string Project, IReadOnlyList<string> Args);

/// <summary>What one command left: its exit code (null if the container ended first) and its output.</summary>
internal sealed record CommandOutcome(string Project, int? ExitCode, string Output);

/// <summary>
/// Runs the commands of one check in one fresh sandbox container, one after the other. Each command
/// writes its output and exit code to its own file, so every project keeps its own evidence.
/// <para>
/// The workspace is mounted read-write, and the NuGet packages folder is a Docker volume that lives for
/// one checks attempt. Only restore gets the egress proxy; every other check runs with no network,
/// because it runs code the agent wrote.
/// </para>
/// </summary>
internal sealed class CheckContainer(DockerOptions docker)
{
    public const string Workspace = "/workspace";
    public const string Out = "/factory/out";

    public async Task<IReadOnlyList<CommandOutcome>> RunAsync(
        string containerName,
        string workspaceDir,
        string outDir,
        string nugetVolume,
        string check,
        bool network,
        IReadOnlyList<ProjectCommand> commands,
        TimeSpan timeout,
        CancellationToken ct)
    {
        var checkOut = Path.Combine(outDir, check);
        FileUtil.DeleteDirectory(checkOut);
        Directory.CreateDirectory(checkOut);
        File.WriteAllText(Path.Combine(outDir, check + ".sh"), Script(check, commands), FileUtil.Utf8NoBom);

        List<string> args =
        [
            "run", "--rm",
            "--name", containerName,
            "--label", "factory.role=checks",
            "--cpus", docker.Cpus,
            "--memory", docker.Memory,
            "--pids-limit", docker.PidsLimit.ToString(System.Globalization.CultureInfo.InvariantCulture),
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--mount", $"type=bind,source={workspaceDir},target={Workspace}",
            "--mount", $"type=bind,source={outDir},target={Out}",
            "--mount", $"type=volume,source={nugetVolume},target=/home/node/.nuget/packages",
            "--workdir", Workspace,
        ];
        args.AddRange(NetworkArgs(docker, network));
        args.AddRange([docker.Image, "sh", $"{Out}/{check}.sh"]);

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(timeout);
        try
        {
            await ProcessRunner.RunAsync("docker", args, ct: limit.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // The docker client is gone; stop the container too. A timeout leaves commands with no exit code.
            await ProcessRunner.RunAsync("docker", ["kill", containerName]).ConfigureAwait(false);
            ct.ThrowIfCancellationRequested();
        }

        return commands.Select((c, i) =>
        {
            var exitFile = Path.Combine(checkOut, $"{i + 1}.exit");
            var logFile = Path.Combine(checkOut, $"{i + 1}.log");
            int? exit = File.Exists(exitFile) && int.TryParse(File.ReadAllText(exitFile).Trim(), out var code) ? code : null;
            return new CommandOutcome(c.Project, exit, File.Exists(logFile) ? File.ReadAllText(logFile) : "");
        }).ToList();
    }

    /// <summary>
    /// The network of a check, and what goes with it. With no network a download can only fail, so npm, which some
    /// builds call, does not try again: its retries wait 70 seconds for each project.
    /// </summary>
    internal static IReadOnlyList<string> NetworkArgs(DockerOptions docker, bool network)
    {
        if (!network)
        {
            return ["--network", "none", "--env", "NPM_CONFIG_FETCH_RETRIES=0"];
        }
        if (docker.Network is not null)
        {
            return ["--network", docker.Network];
        }
        var proxy = docker.Egress.ProxyUrl;
        return ["--network", docker.Egress.Network, "--env", $"HTTPS_PROXY={proxy}", "--env", $"HTTP_PROXY={proxy}"];
    }

    private static string Script(string check, IReadOnlyList<ProjectCommand> commands)
    {
        var sb = new StringBuilder();
        sb.Append("#!/bin/sh\n");
        sb.Append(System.Globalization.CultureInfo.InvariantCulture,
            $"run() {{ i=\"$1\"; shift; \"$@\" > \"{Out}/{check}/$i.log\" 2>&1; echo $? > \"{Out}/{check}/$i.exit\"; }}\n");
        for (var i = 0; i < commands.Count; i++)
        {
            sb.Append(System.Globalization.CultureInfo.InvariantCulture, $"run {i + 1}");
            foreach (var arg in commands[i].Args)
            {
                sb.Append(' ').Append(Quote(arg));
            }
            sb.Append('\n');
        }
        return sb.ToString();
    }

    /// <summary>Single-quotes an argument for sh, so paths from the repository are passed as they are.</summary>
    internal static string Quote(string arg) => "'" + arg.Replace("'", "'\\''", StringComparison.Ordinal) + "'";
}
