using Factory.Util;

namespace Factory.Agents;

public sealed class EgressOptions
{
    public const string DefaultNetwork = "factory-sandbox";
    public const string DefaultProxyContainer = "factory-egress";
    public const string DefaultProxyImage = "factory-egress:m1";
    public const int Port = 3128;

    /// <summary>The internal Docker network that agent containers join. It has no route out.</summary>
    public string Network { get; set; } = DefaultNetwork;

    /// <summary>The proxy container: on <see cref="Network"/> and on the default bridge, so it is the only way out.</summary>
    public string ProxyContainer { get; set; } = DefaultProxyContainer;

    public string ProxyImage { get; set; } = DefaultProxyImage;

    /// <summary>The allowlist that ships with the orchestrator.</summary>
    public string AllowlistFile { get; set; } = Path.Combine(AppContext.BaseDirectory, "defaults", "sandbox", "allowlist.txt");

    public string ProxyUrl => $"http://{ProxyContainer}:{Port}";
}

/// <summary>What a run's agent containers could reach: pinned on the run.</summary>
public sealed record EgressInfo(string Network, string ProxyImageId, string AllowlistHash);

/// <summary>
/// Keeps the sandbox network in place: an internal Docker network, and an allowlisting proxy that is its only way out.
/// <para>
/// Docker Desktop has no per-domain egress filter, so the filter is a proxy. Agent containers join only the internal
/// network, which has no gateway; the proxy container joins it and the default bridge. Tools in the sandbox reach
/// the internet through <c>HTTPS_PROXY</c>; a tool that ignores the variable reaches nothing.
/// </para>
/// <para>
/// The proxy is long-lived and shared by runs. It carries the allowlist hash as a label, and the orchestrator
/// recreates it when the allowlist or the proxy image changes, so a run never uses a stale allowlist.
/// </para>
/// </summary>
public static class EgressProxy
{
    private const string AllowlistLabel = "factory.allowlist";

    /// <summary>The folder mounted into the proxy. It is on the system drive, which Docker Desktop can always mount.</summary>
    public static string AllowlistDir => Path.Combine(FactoryPaths.Home, "egress");

    public static async Task<EgressInfo> EnsureAsync(EgressOptions options, CancellationToken ct)
    {
        if (!File.Exists(options.AllowlistFile))
        {
            throw new FactoryException($"Sandbox allowlist '{options.AllowlistFile}' not found.");
        }
        var allowlist = await File.ReadAllTextAsync(options.AllowlistFile, ct).ConfigureAwait(false);
        var allowlistHash = Hashing.Sha256(allowlist);

        var image = await DockerAsync(ct, "image", "inspect", "--format", "{{.Id}}", options.ProxyImage).ConfigureAwait(false);
        if (image.ExitCode != 0)
        {
            throw new FactoryException(
                $"Egress proxy image '{options.ProxyImage}' not found. Build it with: docker build -t {options.ProxyImage} sandbox/egress");
        }
        var imageId = image.StdOut.Trim();

        await EnsureNetworkAsync(options.Network, ct).ConfigureAwait(false);

        var state = await DockerAsync(ct, "container", "inspect", "--format",
            $"{{{{.State.Running}}}}|{{{{.Image}}}}|{{{{index .Config.Labels \"{AllowlistLabel}\"}}}}|{{{{range $k, $v := .NetworkSettings.Networks}}}}{{{{$k}}}},{{{{end}}}}",
            options.ProxyContainer).ConfigureAwait(false);
        var current = state.ExitCode == 0 ? state.StdOut.Trim().Split('|') : null;
        var upToDate = current is [var running, var id, var hash, var networks]
            && running == "true" && id == imageId && hash == allowlistHash
            && networks.Split(',').Contains(options.Network);
        if (!upToDate)
        {
            await StartProxyAsync(options, allowlist, allowlistHash, ct).ConfigureAwait(false);
        }
        return new EgressInfo(options.Network, imageId, allowlistHash);
    }

    private static async Task EnsureNetworkAsync(string network, CancellationToken ct)
    {
        var inspect = await DockerAsync(ct, "network", "inspect", "--format", "{{.Internal}}", network).ConfigureAwait(false);
        if (inspect.ExitCode != 0)
        {
            var create = await DockerAsync(ct, "network", "create", "--internal", "--label", "factory.role=sandbox", network).ConfigureAwait(false);
            if (create.ExitCode == 0)
            {
                return;
            }
            // Another orchestrator may have made it at the same moment: look again before failing.
            inspect = await DockerAsync(ct, "network", "inspect", "--format", "{{.Internal}}", network).ConfigureAwait(false);
            if (inspect.ExitCode != 0)
            {
                throw new FactoryException($"Could not create the sandbox network '{network}': {FirstLine(create.StdErr)}");
            }
        }
        // A network that can route out would make the allowlist pointless: refuse it rather than run open.
        if (inspect.StdOut.Trim() != "true")
        {
            throw new FactoryException(
                $"Docker network '{network}' exists but is not internal, so agents could bypass the egress proxy. " +
                $"Remove it with 'docker network rm {network}', and the factory makes it again.");
        }
    }

    private static async Task StartProxyAsync(EgressOptions options, string allowlist, string allowlistHash, CancellationToken ct)
    {
        Directory.CreateDirectory(AllowlistDir);
        await File.WriteAllTextAsync(Path.Combine(AllowlistDir, "allowlist.txt"), allowlist, FileUtil.Utf8NoBom, ct).ConfigureAwait(false);

        await DockerAsync(ct, "rm", "--force", options.ProxyContainer).ConfigureAwait(false);
        var run = await DockerAsync(ct,
            "run", "--detach",
            "--name", options.ProxyContainer,
            "--restart", "unless-stopped",
            "--label", "factory.role=egress",
            "--label", $"{AllowlistLabel}={allowlistHash}",
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--memory", "256m",
            "--pids-limit", "256",
            "--mount", $"type=bind,source={AllowlistDir},target=/etc/squid/allowlist,readonly",
            options.ProxyImage).ConfigureAwait(false);
        if (run.ExitCode != 0)
        {
            throw new FactoryException($"Could not start the egress proxy: {FirstLine(run.StdErr)}");
        }
        var connect = await DockerAsync(ct, "network", "connect", options.Network, options.ProxyContainer).ConfigureAwait(false);
        if (connect.ExitCode != 0)
        {
            throw new FactoryException($"Could not connect the egress proxy to '{options.Network}': {FirstLine(connect.StdErr)}");
        }
        await WaitUntilReadyAsync(options.ProxyContainer, ct).ConfigureAwait(false);
    }

    /// <summary>Squid logs one line when it listens. If it exits first, its log says why (most often a bad allowlist line).</summary>
    private static async Task WaitUntilReadyAsync(string container, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(20);
        string log = "";
        while (DateTime.UtcNow < deadline)
        {
            var logs = await DockerAsync(ct, "logs", container).ConfigureAwait(false);
            log = logs.StdOut + logs.StdErr;
            if (log.Contains("Accepting HTTP Socket connections", StringComparison.Ordinal))
            {
                return;
            }
            var running = await DockerAsync(ct, "container", "inspect", "--format", "{{.State.Running}}", container).ConfigureAwait(false);
            if (running.StdOut.Trim() != "true")
            {
                break;
            }
            await Task.Delay(250, ct).ConfigureAwait(false);
        }
        var tail = string.Join('\n', log.Split('\n', StringSplitOptions.RemoveEmptyEntries).TakeLast(5));
        throw new FactoryException($"The egress proxy did not start. Last lines of 'docker logs {container}':\n{tail}");
    }

    private static Task<ProcessOutput> DockerAsync(CancellationToken ct, params string[] args) =>
        ProcessRunner.RunAsync("docker", args, ct: ct);

    private static string FirstLine(string text) =>
        text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault() ?? "no output";
}
