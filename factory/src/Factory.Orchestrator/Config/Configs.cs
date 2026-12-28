using System.Text.Json.Serialization;

namespace Factory.Config;

/// <summary>One agent role: model, effort, tools and limits. Pinned by content hash on every run.</summary>
public sealed class AgentConfig
{
    public required string Role { get; set; }
    public required int Version { get; set; }
    public required string Model { get; set; }
    public required string Effort { get; set; }

    /// <summary>Built-in tools the agent can see at all.</summary>
    public required List<string> Tools { get; set; }

    /// <summary>Tool rules that run without a prompt. Anything else is denied, because the agent runs unattended.</summary>
    public required List<string> AllowedTools { get; set; }

    public required string SystemPromptFile { get; set; }

    /// <summary>
    /// The skills of this role: a factory skill in <c>skills/&lt;name&gt;/SKILL.md</c>, or the agent-facing half of
    /// a stack pack in <c>stacks/&lt;name&gt;/SKILL.md</c>. Only these skills reach the role.
    /// </summary>
    public List<string> Skills { get; set; } = [];

    public AgentLimits Limits { get; set; } = new();

    /// <summary>The role's prompt with its skills composed in: exactly what the agent gets, saved as system.md.</summary>
    [JsonIgnore] public string SystemPrompt { get; set; } = "";

    /// <summary>Covers the config, the role prompt and every skill, so any change to what the role is told changes it.</summary>
    [JsonIgnore] public string ConfigHash { get; set; } = "";

    [JsonIgnore] public Dictionary<string, string> SkillHashes { get; set; } = [];

    /// <summary>The config file's text as read, so a run can keep an exact copy whose hash is the same.</summary>
    [JsonIgnore] public string SourceJson { get; set; } = "";

    /// <summary>
    /// The same role on another model or effort, for one attempt: the risk of a run raises or lowers the effort, and a
    /// high-risk run adds a second reviewer on another model. The config hash stays the pinned one; the attempt
    /// records what changed.
    /// </summary>
    public AgentConfig With(string? model = null, string? effort = null)
    {
        var copy = (AgentConfig)MemberwiseClone();
        copy.Model = model ?? Model;
        copy.Effort = effort ?? Effort;
        return copy;
    }

    /// <summary>The effort levels of Claude Code, from lowest to highest.</summary>
    public static readonly IReadOnlyList<string> EffortLevels = ["low", "medium", "high", "xhigh", "max"];

    /// <summary>Rebuilds a role from a run's copy of it: the config text and the composed system prompt.</summary>
    public static AgentConfig FromCopy(string json, string systemPrompt, Dictionary<string, string>? skillHashes)
    {
        var agent = System.Text.Json.JsonSerializer.Deserialize<AgentConfig>(json, FactoryJson.Options)
            ?? throw new FactoryException("An agent config copy is empty.");
        agent.SourceJson = json;
        agent.SystemPrompt = systemPrompt;
        agent.SkillHashes = skillHashes is null ? [] : new Dictionary<string, string>(skillHashes);
        agent.ConfigHash = Hashing.Sha256(json + "\n---\n" + systemPrompt);
        return agent;
    }
}

public sealed class AgentLimits
{
    public int WallClockMinutes { get; set; } = 30;
    public int IdleMinutes { get; set; } = 5;

    /// <summary>High safety cutoff on output tokens per attempt. Real budgets are set after the first runs.</summary>
    public long MaxOutputTokens { get; set; } = 400_000;
}

public sealed class PipelineConfig
{
    public required string Name { get; set; }
    public required int Version { get; set; }
    public required List<PipelineStep> Steps { get; set; }

    /// <summary>How many runs of a repository may wait for the human before submit refuses a new one. Null: no limit.</summary>
    public int? MaxWaiting { get; set; }

    [JsonIgnore] public string Hash { get; set; } = "";
}

/// <summary>One pipeline step: an agent runs it, or the orchestrator runs a stack's deterministic checks. Never both.</summary>
public sealed class PipelineStep
{
    public required string Name { get; set; }
    public string? Agent { get; set; }

    /// <summary>The stack pack whose checks this step runs, for example "dotnet".</summary>
    public string? Checks { get; set; }

    /// <summary>
    /// For a checks step: the agent that gets the findings when the checks fail, and how often it may try. For a
    /// review step: the agent that gets the blocking findings, and how many review rounds it gets.
    /// </summary>
    public FixConfig? Fix { get; set; }

    /// <summary>
    /// For a review step: the name of the checks step before it. The reviewer reads the change after those checks
    /// passed; after a fix for its findings, those checks run again, and then the review.
    /// </summary>
    public string? Review { get; set; }

    /// <summary>
    /// A human gate. "spec", after the first step: the agent's final message is a spec; the orchestrator validates
    /// it, and the run waits until a human approves it. "change", on a last step with no agent and no checks: on a
    /// medium- or high-risk run, the work commit waits until a human approves exactly that commit.
    /// </summary>
    public string? Gate { get; set; }

    /// <summary>
    /// For the planner's step, after the spec gate and before the tests: the static rules rate the spec, the planner
    /// plans the change and can raise the level, and a high-risk plan waits for the human.
    /// </summary>
    public bool Plan { get; set; }

    /// <summary>For a review step: on a high-risk run, after the reviewer approves, a second reviewer on this model reads the change too.</summary>
    public string? SecondOpinion { get; set; }

    /// <summary>
    /// For a test-writer step: the stack pack whose red check judges it. The agent writes tests from the approved
    /// spec and changes nothing else; the tests must fail on the code as it is. The later checks hold the
    /// implementation to them.
    /// </summary>
    public string? Red { get; set; }

    /// <summary>
    /// For a second test-writer step, with "red", after the first one: its tests are hidden. It works on a branch of
    /// its own from the test writer's commit and adds only new files; no later agent can see them. The checks run
    /// them on each work commit, and the agents learn only which criterion failed and the failure message.
    /// </summary>
    public bool Holdout { get; set; }
}

/// <summary>
/// When the checks fail, the fixer runs as a new attempt of the last agent step before them, in a fresh context,
/// and the checks run again. After <see cref="Attempts"/> fixes the run fails.
/// </summary>
public sealed class FixConfig
{
    public required string Agent { get; set; }
    public int Attempts { get; set; } = 2;
}

/// <summary>A stack pack's settings for its deterministic checks. Pinned by content hash on every run.</summary>
public sealed class StackConfig
{
    public required string Name { get; set; }
    public required int Version { get; set; }
    public StackTimeouts Timeouts { get; set; } = new();

    /// <summary>A test that runs this long without an end is stopped, and its project counts as failed.</summary>
    public int TestHangMinutes { get; set; } = 10;

    /// <summary>The SDK in the sandbox image. The stack survey compares it with the repository's global.json.</summary>
    public string SandboxSdk { get; set; } = "10.0.405";

    /// <summary>The one way the factory measures tests: xUnit and coverlet in every test project.</summary>
    public Checks.TestPolicyConfig TestPolicy { get; set; } = new();

    /// <summary>Whether a change must have a test that fails without it. Without that, the proof is a report.</summary>
    public Checks.ProofConfig Proof { get; set; } = new();

    /// <summary>The extra analyzers that the analyzers check adds in the sandbox, and which of their findings fail.</summary>
    public Checks.AnalyzersConfig Analyzers { get; set; } = new();

    [JsonIgnore] public string ConfigHash { get; set; } = "";

    [JsonIgnore] public string SourceJson { get; set; } = "";

    public static StackConfig FromCopy(string json)
    {
        var stack = System.Text.Json.JsonSerializer.Deserialize<StackConfig>(json, FactoryJson.Options)
            ?? throw new FactoryException("A stack config copy is empty.");
        stack.TestPolicy.Validate();
        stack.SourceJson = json;
        stack.ConfigHash = Hashing.Sha256(json);
        return stack;
    }
}

/// <summary>Wall-clock limit for each check, across all its projects.</summary>
public sealed class StackTimeouts
{
    public int RestoreMinutes { get; set; } = 15;
    public int FormatMinutes { get; set; } = 15;
    public int SecretsMinutes { get; set; } = 5;
    public int BuildMinutes { get; set; } = 30;
    public int TestMinutes { get; set; } = 45;
}

/// <summary>Loads the default agent and pipeline configs that ship with the orchestrator.</summary>
public sealed class ConfigCatalog
{
    private ConfigCatalog(string root) => Root = root;

    public string Root { get; }

    public static ConfigCatalog LoadDefault() => new(Path.Combine(AppContext.BaseDirectory, "defaults"));

    public static ConfigCatalog Load(string root) => new(root);

    public PipelineConfig Pipeline(string name)
    {
        var path = Path.Combine(Root, "pipelines", name + ".json");
        if (!File.Exists(path))
        {
            throw new FactoryException($"Pipeline '{name}' not found at '{path}'.");
        }
        var pipeline = FactoryJson.Read<PipelineConfig>(path);
        pipeline.Hash = Hashing.Sha256(File.ReadAllText(path));
        if (pipeline.Steps.Count == 0)
        {
            throw new FactoryException($"Pipeline '{name}' has no steps.");
        }
        if (pipeline.MaxWaiting < 1)
        {
            throw new FactoryException($"Pipeline '{name}': \"maxWaiting\" is 1 or more. Leave it out for no limit.");
        }
        foreach (var step in pipeline.Steps)
        {
            if (step.Gate == "change")
            {
                var index = pipeline.Steps.IndexOf(step);
                if (step.Agent is not null || step.Checks is not null || step.Fix is not null || step.Plan || index != pipeline.Steps.Count - 1
                    || !pipeline.Steps.Take(index).Any(s => s.Review is not null))
                {
                    throw new FactoryException($"Pipeline '{name}', step '{step.Name}': the \"change\" gate is the last step, with no agent and no checks, after a review step.");
                }
                continue;
            }
            if ((step.Agent is null) == (step.Checks is null))
            {
                throw new FactoryException($"Pipeline '{name}', step '{step.Name}': give either \"agent\" or \"checks\", not both or neither.");
            }
            if (step.SecondOpinion is not null && step.Review is null)
            {
                throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"secondOpinion\" is for a review step.");
            }
            if (step.Plan)
            {
                var index = pipeline.Steps.IndexOf(step);
                if (step.Agent is null || step.Gate is not null || step.Fix is not null || step.Red is not null || step.Review is not null
                    || !pipeline.Steps.Take(index).Any(s => s.Gate == "spec")
                    || pipeline.Steps.Take(index).Any(s => s.Red is not null || s.Checks is not null)
                    || pipeline.Steps.Count(s => s.Plan) > 1)
                {
                    throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"plan\" is for one agent step after the spec gate and before the tests and the checks.");
                }
            }
            if (step.Fix is { } fix && ((step.Checks is null && step.Review is null) || fix.Attempts < 1 || fix.Attempts > 5))
            {
                throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"fix\" is only for a checks step or a review step, with 1 to 5 attempts.");
            }
            if (step.Review is { } reviewed)
            {
                var index = pipeline.Steps.IndexOf(step);
                var checks = pipeline.Steps.Take(index).LastOrDefault(s => s.Checks is not null);
                if (step.Agent is null || step.Gate is not null || step.Red is not null || checks?.Name != reviewed || step.Fix is null)
                {
                    throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"review\" is for an agent step with \"fix\", and names the last checks step before it.");
                }
            }
            if (step.Gate is not null && (step.Gate != "spec" || step.Agent is null || pipeline.Steps[0] != step))
            {
                throw new FactoryException($"Pipeline '{name}', step '{step.Name}': the gates are \"spec\", on the first step, which must be an agent step, and \"change\", on the last.");
            }
            if (step.Red is not null && !step.Holdout)
            {
                var index = pipeline.Steps.IndexOf(step);
                if (step.Agent is null || step.Gate is not null
                    || !pipeline.Steps.Take(index).Any(s => s.Gate == "spec")
                    || !pipeline.Steps.Skip(index + 1).Any(s => s.Agent is not null && !s.Holdout)
                    || pipeline.Steps.Count(s => s.Red is not null && !s.Holdout) > 1)
                {
                    throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"red\" is for one agent step after the spec gate and before the implementing agent step.");
                }
            }
            if (step.Holdout)
            {
                var index = pipeline.Steps.IndexOf(step);
                var red = pipeline.Steps.FindIndex(s => s.Red is not null && !s.Holdout);
                var implement = pipeline.Steps.FindIndex(index + 1, s => s.Agent is not null);
                var checks = pipeline.Steps.FindIndex(s => s.Checks is not null);
                if (step.Agent is null || step.Red is null || step.Fix is not null || step.Plan
                    || red < 0 || red > index || implement < 0 || (checks >= 0 && checks < index)
                    || pipeline.Steps.Count(s => s.Holdout) > 1)
                {
                    throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"holdout\" is for one agent step with \"red\", after the test writer's step and before the implementing agent step and the checks.");
                }
            }
            if (step.Fix is not null && pipeline.Steps.TakeWhile(s => s != step).All(s => s.Agent is null))
            {
                throw new FactoryException($"Pipeline '{name}', step '{step.Name}': \"fix\" needs an agent step before it, whose work the fixer changes.");
            }
        }
        return pipeline;
    }

    /// <summary>A factory skill, or the skill of a stack pack. Its SKILL.md is the whole skill: other files in its folder are not used.</summary>
    public string SkillFile(string name)
    {
        string[] candidates = [Path.Combine(Root, "skills", name, "SKILL.md"), Path.Combine(Root, "stacks", name, "SKILL.md")];
        return candidates.FirstOrDefault(File.Exists)
            ?? throw new FactoryException($"Skill '{name}' not found. Looked for: {string.Join(", ", candidates)}");
    }

    /// <summary>The factory's static risk rules, in risk/rules.json.</summary>
    public Factory.Risk.RiskRules Risk()
    {
        var path = Path.Combine(Root, "risk", "rules.json");
        if (!File.Exists(path))
        {
            throw new FactoryException($"The risk rules are not found at '{path}'.");
        }
        return Factory.Risk.RiskRules.Parse(File.ReadAllText(path));
    }

    public StackConfig Stack(string name)
    {
        var path = Path.Combine(Root, "stacks", name, "stack.json");
        if (!File.Exists(path))
        {
            throw new FactoryException($"Stack pack '{name}' not found at '{path}'.");
        }
        return StackConfig.FromCopy(File.ReadAllText(path));
    }

    public AgentConfig Agent(string role)
    {
        var path = Path.Combine(Root, "agents", role + ".json");
        if (!File.Exists(path))
        {
            throw new FactoryException($"Agent '{role}' not found at '{path}'.");
        }
        var json = File.ReadAllText(path);
        var agent = FactoryJson.Read<AgentConfig>(path);
        agent.SourceJson = json;
        var promptPath = Path.Combine(Root, "agents", agent.SystemPromptFile);
        if (!File.Exists(promptPath))
        {
            throw new FactoryException($"System prompt '{promptPath}' for agent '{role}' not found.");
        }
        var rolePrompt = File.ReadAllText(promptPath).TrimEnd();

        // Skills go into the system prompt, not into ~/.claude/skills: Claude Code adds its own built-in skills
        // there, and a skill the model must choose to open may not be opened. Composed in, every rule always applies.
        var sb = new System.Text.StringBuilder(rolePrompt);
        if (agent.Skills.Count > 0)
        {
            sb.Append("\n\n# Skills\n\nThe skills below are part of your instructions. Follow them.\n");
        }
        foreach (var name in agent.Skills)
        {
            if (agent.SkillHashes.ContainsKey(name))
            {
                throw new FactoryException($"Agent '{role}' lists skill '{name}' twice.");
            }
            var text = File.ReadAllText(SkillFile(name));
            agent.SkillHashes[name] = Hashing.Sha256(text);
            sb.Append(System.Globalization.CultureInfo.InvariantCulture, $"\n## Skill: {name}\n\n{WithoutFrontMatter(text).Trim()}\n");
        }
        agent.SystemPrompt = sb.ToString().TrimEnd() + "\n";
        agent.ConfigHash = Hashing.Sha256(json + "\n---\n" + agent.SystemPrompt);
        return agent;
    }

    /// <summary>The YAML front matter of a SKILL.md tells Claude Code when to load the skill; a composed prompt does not need it.</summary>
    private static string WithoutFrontMatter(string text)
    {
        var normalized = text.Replace("\r\n", "\n", StringComparison.Ordinal);
        if (!normalized.StartsWith("---\n", StringComparison.Ordinal))
        {
            return normalized;
        }
        var end = normalized.IndexOf("\n---\n", 4, StringComparison.Ordinal);
        return end < 0 ? normalized : normalized[(end + 5)..];
    }
}
