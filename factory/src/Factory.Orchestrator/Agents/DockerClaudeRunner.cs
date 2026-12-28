using System.Diagnostics;
using Factory.Security;
using Factory.Util;

namespace Factory.Agents;

public sealed class DockerOptions
{
    /// <summary>The tag names the Claude Code version, as in sandbox/Dockerfile. Claude 5.6 models need 2.1.354 or later.</summary>
    public const string DefaultImage = "factory-sandbox:cc-2.1.357";

    public string Image { get; set; } = DefaultImage;
    public string Cpus { get; set; } = "4";
    public string Memory { get; set; } = "8g";
    public int PidsLimit { get; set; } = 1024;

    /// <summary>
    /// Leave it null for the default: the internal sandbox network, with the egress proxy as the only way out.
    /// Set a Docker network name (for example "none") to use that network instead, with no proxy.
    /// </summary>
    public string? Network { get; set; }

    public EgressOptions Egress { get; set; } = new();
}

/// <summary>
/// Runs one step as a headless Claude Code process in a fresh Docker container.
/// The workspace is mounted read-write and the step inputs read-only. Claude Code streams
/// JSON lines on stdout; this runner passes each line to the sink and does not interpret it.
/// </summary>
public sealed class DockerClaudeRunner(DockerOptions options) : IAgentRunner
{
    private const string InputMount = "/factory/input";

    /// <summary>Variables that can authenticate Claude Code in the container.</summary>
    public static readonly IReadOnlyList<string> CredentialVariables = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"];

    public async Task<RuntimeInfo> DescribeAsync(CancellationToken ct)
    {
        if (!CredentialVariables.Any(v => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable(v))))
        {
            throw new FactoryException(
                "No Claude credentials for the agent. Make a token with 'claude setup-token', then set it in this shell: " +
                "$env:CLAUDE_CODE_OAUTH_TOKEN = \"<token>\"");
        }
        var info = await ProcessRunner.RunAsync("docker", ["info", "--format", "{{.ServerVersion}}"], ct: ct).ConfigureAwait(false);
        if (info.ExitCode != 0)
        {
            throw new FactoryException("Docker is not running. Start Docker Desktop and try again.");
        }
        var image = await ProcessRunner.RunAsync("docker", ["image", "inspect", "--format", "{{.Id}}", options.Image], ct: ct).ConfigureAwait(false);
        if (image.ExitCode != 0)
        {
            throw new FactoryException(
                $"Sandbox image '{options.Image}' not found. Build it with: docker build -t {options.Image} sandbox");
        }
        var version = await ProcessRunner.RunAsync("docker", ["run", "--rm", "--network", "none", options.Image, "claude", "--version"], ct: ct).ConfigureAwait(false);
        var egress = options.Network is null ? await EgressProxy.EnsureAsync(options.Egress, ct).ConfigureAwait(false) : null;
        return new RuntimeInfo(
            options.Image,
            image.StdOut.Trim(),
            version.ExitCode == 0 ? version.StdOut.Trim().Split(' ')[0] : null,
            egress?.Network ?? options.Network,
            egress);
    }

    /// <summary>The docker command for one attempt. Secrets pass by variable name only, so they never appear in the command.</summary>
    public IReadOnlyList<string> BuildCommand(AgentInvocation inv, IEnumerable<string> secretVariablesToPass)
    {
        var agent = inv.Agent;
        List<string> args =
        [
            "run", "--rm", "-i",
            "--name", inv.ContainerName,
            "--label", $"factory.run={inv.RunId}",
            "--label", $"factory.step={inv.StepName}",
            "--cpus", options.Cpus,
            "--memory", options.Memory,
            "--pids-limit", options.PidsLimit.ToString(System.Globalization.CultureInfo.InvariantCulture),
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--mount", $"type=bind,source={inv.WorkspaceDir},target=/workspace",
            "--mount", $"type=bind,source={inv.InputDir},target={InputMount},readonly",
            "--workdir", "/workspace",
        ];
        if (options.Network is not null)
        {
            args.AddRange(["--network", options.Network]);
        }
        else
        {
            // Claude Code, .NET (NuGet) and curl all read these. The proxy URL is not a secret.
            var proxy = options.Egress.ProxyUrl;
            args.AddRange(
            [
                "--network", options.Egress.Network,
                "--env", $"HTTPS_PROXY={proxy}",
                "--env", $"HTTP_PROXY={proxy}",
                "--env", "NO_PROXY=localhost,127.0.0.1,::1",
            ]);
        }
        foreach (var name in secretVariablesToPass)
        {
            args.AddRange(["--env", name]);
        }
        args.AddRange(
        [
            options.Image,
            "claude", "-p",
            "--output-format", "stream-json",
            "--verbose",
            "--no-session-persistence",
            // Only the image's own user settings: the target repo's .claude settings and hooks are untrusted input.
            "--setting-sources", "user",
            "--model", agent.Model,
            "--effort", agent.Effort,
            // Unattended: anything not in the allowlist is denied, never prompted.
            "--permission-mode", "dontAsk",
            "--tools", string.Join(',', agent.Tools),
            "--allowedTools", string.Join(',', agent.AllowedTools),
            // The role prompt with its skills composed in. A file, because it is too long for a command line.
            "--append-system-prompt-file", $"{InputMount}/system.md",
        ]);
        // The prompt goes in on stdin: it can be long, and variadic flags above must not swallow it.
        return args;
    }

    public async Task<AgentRunResult> RunAsync(AgentInvocation invocation, IAgentEventSink sink, StepControl control)
    {
        var secrets = Redactor.SecretVariables.Where(v => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable(v))).ToList();
        var args = BuildCommand(invocation, secrets);
        var psi = ProcessRunner.CreateStartInfo("docker", args);
        psi.RedirectStandardInput = true;

        var startedAt = DateTimeOffset.UtcNow;
        using var process = ProcessRunner.StartOrThrow(psi);
        await process.StandardInput.WriteAsync(invocation.Prompt).ConfigureAwait(false);
        process.StandardInput.Close();

        var stdout = PumpAsync(process.StandardOutput, sink.OnStdoutLineAsync);
        var stderr = PumpAsync(process.StandardError, sink.OnStderrLineAsync);
        var exited = process.WaitForExitAsync(CancellationToken.None);

        var stopRequested = Task.Delay(Timeout.Infinite, control.Token);
        if (await Task.WhenAny(exited, stopRequested).ConfigureAwait(false) == stopRequested)
        {
            await StopContainerAsync(invocation.ContainerName, process, exited).ConfigureAwait(false);
        }
        await Task.WhenAll(exited, stdout, stderr).ConfigureAwait(false);

        return new AgentRunResult(RecordedCommand(args), process.ExitCode, startedAt, DateTimeOffset.UtcNow);
    }

    public async Task<IReadOnlyList<string>> RemoveLeftoversAsync(string runId, CancellationToken ct)
    {
        var list = await ProcessRunner.RunAsync("docker", ["ps", "-a", "--filter", $"label=factory.run={runId}", "--format", "{{.Names}}"], ct: ct).ConfigureAwait(false);
        var names = list.StdOut.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
        foreach (var name in names)
        {
            await ProcessRunner.RunAsync("docker", ["rm", "-f", name], ct: ct).ConfigureAwait(false);
        }
        return names;
    }

    private static async Task StopContainerAsync(string containerName, Process process, Task exited)
    {
        await ProcessRunner.RunAsync("docker", ["kill", containerName]).ConfigureAwait(false);
        if (await Task.WhenAny(exited, Task.Delay(TimeSpan.FromSeconds(30))).ConfigureAwait(false) != exited)
        {
            ProcessRunner.TryKill(process);
        }
    }

    private static async Task PumpAsync(StreamReader reader, Func<string, Task> onLine)
    {
        while (await reader.ReadLineAsync().ConfigureAwait(false) is { } line)
        {
            await onLine(line).ConfigureAwait(false);
        }
    }

    /// <summary>The command as stored in process.json. It holds no secret and no prompt text.</summary>
    private static List<string> RecordedCommand(IReadOnlyList<string> args) => ["docker", .. args];
}
