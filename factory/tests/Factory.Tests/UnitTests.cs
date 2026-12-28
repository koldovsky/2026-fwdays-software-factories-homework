using System.Text.Json;
using Factory.Agents;
using Factory.Model;
using Factory.Security;

namespace Factory.Tests;

public class HashChainTests
{
    private static List<HistoryEntry> Sample()
    {
        var history = new List<HistoryEntry>();
        HashChain.Append(history, "run.created", new Dictionary<string, string?> { ["b"] = "2", ["a"] = "1", ["skip"] = null });
        HashChain.Append(history, "run.state", new Dictionary<string, string?> { ["to"] = "running" });
        HashChain.Append(history, "run.state", new Dictionary<string, string?> { ["to"] = "succeeded" });
        return history;
    }

    [Fact]
    public void Intact_chain_verifies()
    {
        var history = Sample();
        Assert.Empty(HashChain.Verify(history));
        Assert.Equal(HashChain.Genesis, history[0].Prev);
        Assert.Equal(history[0].Hash, history[1].Prev);
        Assert.False(history[0].Data.ContainsKey("skip"));
    }

    [Fact]
    public void Chain_survives_a_json_round_trip()
    {
        var json = JsonSerializer.Serialize(Sample(), FactoryJson.Options);
        var back = JsonSerializer.Deserialize<List<HistoryEntry>>(json, FactoryJson.Options)!;
        Assert.Empty(HashChain.Verify(back));
    }

    [Fact]
    public void Edited_entry_is_detected()
    {
        var history = Sample();
        history[1].Data["to"] = "failed";
        Assert.Contains(HashChain.Verify(history), p => p.Contains("Entry 2", StringComparison.Ordinal));
    }

    [Fact]
    public void Removed_entry_is_detected()
    {
        var history = Sample();
        history.RemoveAt(1);
        Assert.NotEmpty(HashChain.Verify(history));
    }

    [Fact]
    public void Field_boundaries_cannot_be_shifted()
    {
        var a = new List<HistoryEntry>();
        var b = new List<HistoryEntry>();
        var at = DateTimeOffset.UnixEpoch;
        HashChain.Append(a, "t", new Dictionary<string, string?> { ["k"] = "v;1:x" }, at);
        HashChain.Append(b, "t", new Dictionary<string, string?> { ["k"] = "v", ["x"] = "" }, at);
        Assert.NotEqual(a[0].Hash, b[0].Hash);
    }
}

public class RedactorTests
{
    [Theory]
    [InlineData("token sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUv here")]
    [InlineData("ghp_abcdefghijklmnopqrstuvwxyz0123456789")]
    [InlineData("github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz0123456789ABCD")]
    [InlineData("key AKIAABCDEFGHIJKLMNOP end")]
    [InlineData("-----BEGIN OPENSSH PRIVATE KEY-----\\nabc\\n-----END OPENSSH PRIVATE KEY-----")]
    public void Known_token_formats_are_removed(string text)
    {
        var redacted = new Redactor([]).Redact(text);
        Assert.Contains(Redactor.Mask, redacted, StringComparison.Ordinal);
        Assert.DoesNotContain("abcdefghij", redacted.ToLowerInvariant().Replace("[redacted]", "", StringComparison.Ordinal), StringComparison.Ordinal);
    }

    [Fact]
    public void Exact_secret_values_are_removed_and_json_stays_valid()
    {
        var redactor = new Redactor(["my-very-secret-value", "short"]);
        var line = """{"type":"assistant","text":"value is my-very-secret-value; short stays"}""";
        var redacted = redactor.Redact(line);
        Assert.DoesNotContain("my-very-secret-value", redacted, StringComparison.Ordinal);
        Assert.Contains("short stays", redacted, StringComparison.Ordinal);
        using var _ = JsonDocument.Parse(redacted);
    }
}

public class JudgeAndParseTests
{
    [Fact]
    public void Result_event_is_parsed()
    {
        using var doc = JsonDocument.Parse(FakeRunner.Result);
        var r = AttemptRecorder.ParseResult(doc.RootElement);
        Assert.False(r.IsError);
        Assert.Equal("success", r.Subtype);
        Assert.Equal(3, r.Usage.Turns);
        Assert.Equal(150, r.Usage.InputTokens);
        Assert.Equal(15, r.Usage.OutputTokens);
        Assert.Equal(0.0421m, r.Usage.CostUsd);
    }

    [Fact]
    public void Steps_pass_only_on_evidence()
    {
        var ok = new AgentResultEvent(false, "success", "done", new UsageTotals());
        var err = new AgentResultEvent(true, "error_during_execution", null, new UsageTotals());
        Assert.Equal(StepStates.Succeeded, Orchestrator.Judge(0, null, ok).State);
        Assert.Equal(StepStates.Failed, Orchestrator.Judge(0, null, null).State);
        Assert.Equal(StepStates.Failed, Orchestrator.Judge(0, null, err).State);
        var notLoggedIn = new AgentResultEvent(true, "success", "Not logged in · Please run /login", new UsageTotals());
        Assert.Equal("agent reported an error: Not logged in · Please run /login", Orchestrator.Judge(0, null, notLoggedIn).Outcome);
        Assert.Equal(StepStates.Failed, Orchestrator.Judge(1, null, ok).State);
        Assert.Equal(StepStates.Failed, Orchestrator.Judge(0, StepControl.IdleTimeout, ok).State);
        Assert.Equal(StepStates.Cancelled, Orchestrator.Judge(137, StepControl.Cancelled, null).State);
    }
}

public class SkillTests
{
    [Fact]
    public void Role_prompt_composes_its_skills_and_pins_each_skill_hash()
    {
        var agent = Factory.Config.ConfigCatalog.LoadDefault().Agent("fixer");

        Assert.StartsWith("You are the fixer", agent.SystemPrompt, StringComparison.Ordinal);
        Assert.Contains("## Skill: factory-handoff-contract", agent.SystemPrompt, StringComparison.Ordinal);
        Assert.Contains("## Skill: dotnet", agent.SystemPrompt, StringComparison.Ordinal);
        // The front matter is for Claude Code's skill loader, not for a composed prompt.
        Assert.DoesNotContain("description:", agent.SystemPrompt, StringComparison.Ordinal);
        Assert.Equal(["factory-handoff-contract", "factory-implement-to-tests", "dotnet"], agent.SkillHashes.Keys);
    }

    [Fact]
    public void A_changed_skill_changes_the_config_hash_of_every_role_that_uses_it()
    {
        var root = Path.Combine(Path.GetTempPath(), "factory-skills-" + Guid.NewGuid().ToString("N"));
        CopyTree(Factory.Config.ConfigCatalog.LoadDefault().Root, root);
        try
        {
            var before = Factory.Config.ConfigCatalog.Load(root).Agent("implementer").ConfigHash;
            File.AppendAllText(Path.Combine(root, "stacks", "dotnet", "SKILL.md"), "\n- One more rule.\n");
            var after = Factory.Config.ConfigCatalog.Load(root).Agent("implementer");

            Assert.NotEqual(before, after.ConfigHash);
            Assert.Contains("One more rule.", after.SystemPrompt, StringComparison.Ordinal);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void An_unknown_skill_or_a_misplaced_fix_is_a_config_error()
    {
        var root = Path.Combine(Path.GetTempPath(), "factory-skills-" + Guid.NewGuid().ToString("N"));
        CopyTree(Factory.Config.ConfigCatalog.LoadDefault().Root, root);
        try
        {
            var agentPath = Path.Combine(root, "agents", "fixer.json");
            File.WriteAllText(agentPath, File.ReadAllText(agentPath).Replace("\"dotnet\"", "\"no-such-skill\"", StringComparison.Ordinal));
            var ex = Assert.Throws<Factory.FactoryException>(() => Factory.Config.ConfigCatalog.Load(root).Agent("fixer"));
            Assert.Contains("no-such-skill", ex.Message, StringComparison.Ordinal);

            var pipelinePath = Path.Combine(root, "pipelines", "default.json");
            File.WriteAllText(pipelinePath, File.ReadAllText(pipelinePath).Replace(
                "\"agent\": \"implementer\" }", "\"agent\": \"implementer\", \"fix\": { \"agent\": \"fixer\" } }", StringComparison.Ordinal));
            ex = Assert.Throws<Factory.FactoryException>(() => Factory.Config.ConfigCatalog.Load(root).Pipeline("default"));
            Assert.Contains("only for a checks step", ex.Message, StringComparison.Ordinal);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static void CopyTree(string from, string to)
    {
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(to, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target);
        }
    }
}

public class DockerCommandTests
{
    [Fact]
    public void Command_passes_secrets_by_name_and_keeps_the_prompt_off_the_command_line()
    {
        var catalog = Factory.Config.ConfigCatalog.LoadDefault();
        var agent = catalog.Agent("implementer");
        var inv = new AgentInvocation("r1", "implement", 1, agent, "SECRET PROMPT TEXT", @"C:\ws", @"C:\in");
        var cmd = new DockerClaudeRunner(new DockerOptions()).BuildCommand(inv, ["CLAUDE_CODE_OAUTH_TOKEN"]);

        Assert.Contains("CLAUDE_CODE_OAUTH_TOKEN", cmd);
        Assert.DoesNotContain(cmd, a => a.Contains('=', StringComparison.Ordinal) && a.StartsWith("CLAUDE_CODE_OAUTH_TOKEN", StringComparison.Ordinal));
        Assert.DoesNotContain(cmd, a => a.Contains("SECRET PROMPT TEXT", StringComparison.Ordinal));
        Assert.Equal("dontAsk", cmd[cmd.ToList().IndexOf("--permission-mode") + 1]);
        Assert.Equal(agent.Model, cmd[cmd.ToList().IndexOf("--model") + 1]);
        Assert.Contains("type=bind,source=C:\\in,target=/factory/input,readonly", cmd);
        // The composed system prompt reaches Claude Code as a file in the read-only input mount.
        Assert.Equal("/factory/input/system.md", cmd[cmd.ToList().IndexOf("--append-system-prompt-file") + 1]);
        Assert.DoesNotContain(cmd, a => a.Contains("You are the implementer", StringComparison.Ordinal));
    }

    private static List<string> Command(DockerOptions options)
    {
        var agent = Factory.Config.ConfigCatalog.LoadDefault().Agent("implementer");
        var inv = new AgentInvocation("r1", "implement", 1, agent, "prompt", @"C:\ws", @"C:\in");
        return [.. new DockerClaudeRunner(options).BuildCommand(inv, [])];
    }

    [Fact]
    public void Default_command_joins_the_internal_network_and_goes_out_through_the_egress_proxy()
    {
        var cmd = Command(new DockerOptions());

        Assert.Equal(EgressOptions.DefaultNetwork, cmd[cmd.IndexOf("--network") + 1]);
        Assert.Single(cmd, a => a == "--network");
        Assert.Contains("HTTPS_PROXY=http://factory-egress:3128", cmd);
        Assert.Contains("HTTP_PROXY=http://factory-egress:3128", cmd);
        // Docker options come before the image name, or docker passes them to the container's command.
        Assert.True(cmd.IndexOf("HTTPS_PROXY=http://factory-egress:3128") < cmd.IndexOf(DockerOptions.DefaultImage));
    }

    [Fact]
    public void An_explicit_network_replaces_the_proxy()
    {
        var cmd = Command(new DockerOptions { Network = "none" });

        Assert.Equal("none", cmd[cmd.IndexOf("--network") + 1]);
        Assert.Single(cmd, a => a == "--network");
        Assert.DoesNotContain(cmd, a => a.Contains("PROXY", StringComparison.Ordinal));
    }

    [Fact]
    public void Default_allowlist_ships_with_the_orchestrator_and_names_only_hosts()
    {
        var file = new EgressOptions().AllowlistFile;
        Assert.True(File.Exists(file), $"{file} is missing from the build output");

        var entries = File.ReadAllLines(file).Select(l => l.Trim()).Where(l => l.Length > 0 && !l.StartsWith('#')).ToList();
        Assert.Contains("api.anthropic.com", entries);
        Assert.Contains("api.nuget.org", entries);
        // Squid reads each line as one domain: no schemes, paths, ports or spaces.
        Assert.All(entries, e => Assert.Matches(@"^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$", e));
    }
}
