using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Factory.Risk;

public static class RiskLevels
{
    public const string Low = "low";
    public const string Medium = "medium";
    public const string High = "high";

    public static readonly IReadOnlyList<string> All = [Low, Medium, High];

    public static int Rank(string? level) => level switch
    {
        Low => 0,
        Medium => 1,
        High => 2,
        _ => throw new FactoryException($"'{level}' is not a risk level. The levels: low, medium, high."),
    };

    public static string Max(string a, string b) => Rank(a) >= Rank(b) ? a : b;

    public static bool IsLevel(string? level) => level is Low or Medium or High;
}

/// <summary>
/// The static risk rules: fixed, versioned with the factory, pinned by hash on every run. A rule names what makes a
/// change risky and the level it sets. The rating of a change is the highest level of the rules it matches; with no
/// match it is medium, and low only when every changed file is text. Nothing at run time lowers it: a repository's
/// own rules can only add rules, and the planner can only raise the level.
/// </summary>
public sealed class RiskRules
{
    public required int Version { get; set; }

    /// <summary>Paths of test code. A rule with <see cref="RiskRule.ProductOnly"/> skips them.</summary>
    public List<string> TestPaths { get; set; } = [];

    /// <summary>A change this large is high risk, whatever it touches.</summary>
    public RiskSize Size { get; set; } = new();

    public List<RiskRule> Rules { get; set; } = [];

    /// <summary>What a low-risk change may touch: only these, and nothing a rule matches.</summary>
    public LowRisk Low { get; set; } = new();

    [JsonIgnore] public string Hash { get; set; } = "";

    [JsonIgnore] public string SourceJson { get; set; } = "";

    /// <summary>The repository's own rules from <c>.factory/risk.json</c>, added to these. Null when it has none.</summary>
    [JsonIgnore] public RepoRiskRules? Repo { get; set; }

    /// <summary>The factory's rules and the repository's, in that order.</summary>
    [JsonIgnore] public IEnumerable<RiskRule> AllRules => Repo is null ? Rules : Rules.Concat(Repo.Rules);

    public static RiskRules Parse(string json)
    {
        var rules = System.Text.Json.JsonSerializer.Deserialize<RiskRules>(json, FactoryJson.Options)
            ?? throw new FactoryException("The risk rules are empty.");
        rules.SourceJson = json;
        rules.Hash = Hashing.Sha256(json);
        rules.Validate("the factory's risk rules");
        return rules;
    }

    private void Validate(string where)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var rule in Rules)
        {
            rule.Validate(where);
            if (!ids.Add(rule.Id))
            {
                throw new FactoryException($"{where}: rule '{rule.Id}' is there twice.");
            }
        }
        if (Size.Lines < 1 || Size.Files < 1)
        {
            throw new FactoryException($"{where}: size.lines and size.files must be 1 or more.");
        }
        foreach (var p in TestPaths.Concat(Low.Paths))
        {
            Glob.Compile(p);
        }
    }

    /// <summary>Adds a repository's rules. They may add rules and raise levels; they cannot lower anything.</summary>
    public void AddRepo(string json)
    {
        var repo = System.Text.Json.JsonSerializer.Deserialize<RepoRiskRules>(json, FactoryJson.Options)
            ?? throw new FactoryException(".factory/risk.json is empty.");
        repo.Hash = Hashing.Sha256(json);
        repo.SourceJson = json;
        foreach (var rule in repo.Rules)
        {
            if (rule.Level == RiskLevels.Low)
            {
                throw new FactoryException($".factory/risk.json: rule '{rule.Id}' sets the level low. A repository's rules can only raise the risk: use medium or high.");
            }
            rule.Validate(".factory/risk.json");
            if (Rules.Any(r => r.Id == rule.Id) || repo.Rules.Count(r => r.Id == rule.Id) > 1)
            {
                throw new FactoryException($".factory/risk.json: rule '{rule.Id}' has the id of another rule. Give it its own id.");
            }
        }
        Repo = repo;
    }
}

/// <summary>The content of <c>.factory/risk.json</c> in a repository: rules that add to the factory's.</summary>
public sealed class RepoRiskRules
{
    public List<RiskRule> Rules { get; set; } = [];

    [JsonIgnore] public string Hash { get; set; } = "";

    [JsonIgnore] public string SourceJson { get; set; } = "";
}

public sealed class RiskSize
{
    /// <summary>Added and removed lines, over all files.</summary>
    public int Lines { get; set; } = 400;

    public int Files { get; set; } = 15;
}

public sealed class LowRisk
{
    /// <summary>Files that are text: documentation.</summary>
    public List<string> Paths { get; set; } = [];

    /// <summary>
    /// Code files whose change counts as text when only comments and the contents of string literals change, and the
    /// code is the same token for token. Only ".cs" is supported.
    /// </summary>
    public List<string> TextOnlyCode { get; set; } = [];
}

/// <summary>One static rule. It matches when any of its conditions matches.</summary>
public sealed class RiskRule
{
    public required string Id { get; set; }
    public required string Level { get; set; }

    /// <summary>What the rule is about, in a few words, for the human and the planner.</summary>
    public required string What { get; set; }

    /// <summary>Changed files with these paths match.</summary>
    public List<string> Paths { get; set; } = [];

    /// <summary>Added or removed lines that match one of these regular expressions match.</summary>
    public List<string> Content { get; set; } = [];

    /// <summary>The content patterns skip test code (<see cref="RiskRules.TestPaths"/>).</summary>
    public bool ProductOnly { get; set; }

    /// <summary>"added": a package reference that the base did not have. "changed": a package whose version changed.</summary>
    public string? Dependency { get; set; }

    /// <summary>The run has an accepted ADR.</summary>
    public bool Adr { get; set; }

    /// <summary>Regular expressions on the approved spec, case ignored: the rating before any code is written.</summary>
    public List<string> Spec { get; set; } = [];

    [JsonIgnore] private List<Regex>? _content;
    [JsonIgnore] private List<Regex>? _spec;
    [JsonIgnore] private List<Regex>? _paths;

    [JsonIgnore] public IReadOnlyList<Regex> ContentPatterns => _content ??= [.. Content.Select(c => new Regex(c, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)))];

    [JsonIgnore] public IReadOnlyList<Regex> SpecPatterns => _spec ??= [.. Spec.Select(c => new Regex(c, RegexOptions.CultureInvariant | RegexOptions.IgnoreCase, TimeSpan.FromSeconds(1)))];

    [JsonIgnore] public IReadOnlyList<Regex> PathPatterns => _paths ??= [.. Paths.Select(Glob.Compile)];

    internal void Validate(string where)
    {
        if (string.IsNullOrWhiteSpace(Id) || string.IsNullOrWhiteSpace(What))
        {
            throw new FactoryException($"{where}: every rule needs an id and a \"what\".");
        }
        if (!RiskLevels.IsLevel(Level) || Level == RiskLevels.Low)
        {
            throw new FactoryException($"{where}: rule '{Id}' has the level '{Level}'. A rule sets medium or high; low is only for text, in \"low\".");
        }
        if (Dependency is not (null or "added" or "changed"))
        {
            throw new FactoryException($"{where}: rule '{Id}': \"dependency\" is \"added\" or \"changed\".");
        }
        if (Paths.Count == 0 && Content.Count == 0 && Dependency is null && !Adr && Spec.Count == 0)
        {
            throw new FactoryException($"{where}: rule '{Id}' has nothing to match.");
        }
        try
        {
            _ = ContentPatterns;
            _ = SpecPatterns;
            _ = PathPatterns;
        }
        catch (ArgumentException ex)
        {
            throw new FactoryException($"{where}: rule '{Id}' has a pattern that is not valid: {ex.Message}");
        }
    }
}

/// <summary>
/// Path patterns, as in .gitignore: "*" and "?" stay within a folder, "**" crosses folders, and a pattern without a
/// "/" matches the file name in any folder. Case is ignored.
/// </summary>
public static class Glob
{
    public static Regex Compile(string pattern)
    {
        var p = pattern.Trim().Replace('\\', '/');
        if (p.Length == 0)
        {
            throw new FactoryException("A path pattern is empty.");
        }
        if (!p.Contains('/', StringComparison.Ordinal))
        {
            p = "**/" + p;
        }
        p = p.TrimStart('/');
        var sb = new System.Text.StringBuilder("^");
        for (var i = 0; i < p.Length; i++)
        {
            var c = p[i];
            if (c == '*' && i + 1 < p.Length && p[i + 1] == '*')
            {
                var slash = i + 2 < p.Length && p[i + 2] == '/';
                sb.Append(slash ? "(?:.*/)?" : ".*");
                i += slash ? 2 : 1;
            }
            else if (c == '*')
            {
                sb.Append("[^/]*");
            }
            else if (c == '?')
            {
                sb.Append("[^/]");
            }
            else
            {
                sb.Append(Regex.Escape(c.ToString()));
            }
        }
        sb.Append('$');
        return new Regex(sb.ToString(), RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
    }

    public static bool Matches(IEnumerable<Regex> patterns, string path) => patterns.Any(r => r.IsMatch(path));
}
