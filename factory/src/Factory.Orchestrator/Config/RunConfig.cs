using Factory.Model;

namespace Factory.Config;

/// <summary>
/// A run's own copy of the configs it is pinned to, in <c>runs/&lt;id&gt;/config/</c>: each agent's config text
/// and composed system prompt, and each stack pack's config text. A run that continues later (after a gate)
/// runs on this copy, not on the configs that ship with the orchestrator at that time.
/// </summary>
public static class RunConfig
{
    public static string Dir(string runDir) => Path.Combine(runDir, "config");

    public static bool Exists(string runDir) => Directory.Exists(Path.Combine(Dir(runDir), "agents"));

    public static void Save(string runDir, IEnumerable<AgentConfig> agents, IEnumerable<StackConfig> stacks)
    {
        var agentsDir = Path.Combine(Dir(runDir), "agents");
        var stacksDir = Path.Combine(Dir(runDir), "stacks");
        Directory.CreateDirectory(agentsDir);
        Directory.CreateDirectory(stacksDir);
        foreach (var agent in agents)
        {
            File.WriteAllText(Path.Combine(agentsDir, agent.Role + ".json"), agent.SourceJson, FileUtil.Utf8NoBom);
            File.WriteAllText(Path.Combine(agentsDir, agent.Role + ".system.md"), agent.SystemPrompt, FileUtil.Utf8NoBom);
        }
        foreach (var stack in stacks)
        {
            File.WriteAllText(Path.Combine(stacksDir, stack.Name + ".json"), stack.SourceJson, FileUtil.Utf8NoBom);
        }
    }

    /// <summary>Loads a role from the run's copy. Its hash must be the pinned hash, or the copy was changed.</summary>
    public static AgentConfig Agent(string runDir, string role, AgentPin pin)
    {
        var json = Path.Combine(Dir(runDir), "agents", role + ".json");
        var prompt = Path.Combine(Dir(runDir), "agents", role + ".system.md");
        if (!File.Exists(json) || !File.Exists(prompt))
        {
            throw new FactoryException($"The run's copy of agent '{role}' is missing in {Dir(runDir)}.");
        }
        var agent = AgentConfig.FromCopy(File.ReadAllText(json), File.ReadAllText(prompt), pin.Skills);
        return agent.ConfigHash == pin.ConfigHash
            ? agent
            : throw new FactoryException($"The run's copy of agent '{role}' does not match its pin ({pin.ConfigHash}).");
    }

    public static StackConfig Stack(string runDir, string name, StackPin pin)
    {
        var path = Path.Combine(Dir(runDir), "stacks", name + ".json");
        if (!File.Exists(path))
        {
            throw new FactoryException($"The run's copy of stack pack '{name}' is missing in {Dir(runDir)}.");
        }
        var stack = StackConfig.FromCopy(File.ReadAllText(path));
        return stack.ConfigHash == pin.ConfigHash
            ? stack
            : throw new FactoryException($"The run's copy of stack pack '{name}' does not match its pin ({pin.ConfigHash}).");
    }

    /// <summary>Keeps the run's risk rules: the factory's, and the repository's own when it has them.</summary>
    public static void SaveRisk(string runDir, Factory.Risk.RiskRules rules)
    {
        var dir = Path.Combine(Dir(runDir), "risk");
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "rules.json"), rules.SourceJson, FileUtil.Utf8NoBom);
        var repo = Path.Combine(dir, "repo.json");
        if (rules.Repo is { } r)
        {
            File.WriteAllText(repo, r.SourceJson, FileUtil.Utf8NoBom);
        }
        else if (File.Exists(repo))
        {
            File.Delete(repo);
        }
    }

    /// <summary>Loads the run's risk rules from its copy. Their hashes must be the pinned ones.</summary>
    public static Factory.Risk.RiskRules Risk(string runDir, RiskPin pin)
    {
        var dir = Path.Combine(Dir(runDir), "risk");
        var path = Path.Combine(dir, "rules.json");
        if (!File.Exists(path))
        {
            throw new FactoryException($"The run's copy of the risk rules is missing in {dir}.");
        }
        var rules = Factory.Risk.RiskRules.Parse(File.ReadAllText(path));
        var repo = Path.Combine(dir, "repo.json");
        if (File.Exists(repo))
        {
            rules.AddRepo(File.ReadAllText(repo));
        }
        return rules.Hash == pin.Hash && rules.Repo?.Hash == pin.RepoHash
            ? rules
            : throw new FactoryException($"The run's copy of the risk rules does not match its pin ({pin.Hash}{(pin.RepoHash is null ? "" : $", repository {pin.RepoHash}")}).");
    }

    /// <summary>The problems with the copy, for factory verify: each file must still give its pinned hash.</summary>
    public static IEnumerable<string> Verify(string runDir, RunPins pins)
    {
        if (!Exists(runDir))
        {
            yield break;
        }
        foreach (var (role, pin) in pins.Agents)
        {
            string? problem = null;
            try
            {
                Agent(runDir, role, pin);
            }
            catch (FactoryException ex)
            {
                problem = ex.Message;
            }
            if (problem is not null)
            {
                yield return problem;
            }
        }
        if (pins.Risk is { } riskPin)
        {
            string? problem = null;
            try
            {
                Risk(runDir, riskPin);
            }
            catch (FactoryException ex)
            {
                problem = ex.Message;
            }
            if (problem is not null)
            {
                yield return problem;
            }
        }
        foreach (var (name, pin) in pins.Stacks ?? [])
        {
            string? problem = null;
            try
            {
                Stack(runDir, name, pin);
            }
            catch (FactoryException ex)
            {
                problem = ex.Message;
            }
            if (problem is not null)
            {
                yield return problem;
            }
        }
    }
}
