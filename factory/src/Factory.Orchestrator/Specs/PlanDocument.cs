using System.Text.RegularExpressions;
using Factory.Risk;

namespace Factory.Specs;

/// <summary>
/// The fixed validator of the planner's plan. It checks structure only, with no model: one risk level with the
/// reasons for it, the changes the plan expects, and the risks it sees. Whether the plan is good is for the human,
/// who reads it at the plan gate when the run is high risk.
/// </summary>
public sealed partial class PlanDocument
{
    public const int MaxLength = 20_000;

    public static readonly IReadOnlyList<string> Required = ["Reasons", "Changes", "Risks"];
    public static readonly IReadOnlyList<string> Sections = ["Reasons", "Changes", "Risks", "Notes"];

    private PlanDocument(string text) => Text = text;

    public string Text { get; }

    /// <summary>The planner's level. The run's level is never lower than the static rules give.</summary>
    public string? Risk { get; private set; }

    public List<string> Reasons { get; } = [];

    public List<string> Changes { get; } = [];

    public List<string> Risks { get; } = [];

    public List<string> Errors { get; } = [];

    public bool IsValid => Errors.Count == 0;

    public static PlanDocument Parse(string raw)
    {
        var text = (raw ?? "").Replace("\r\n", "\n", StringComparison.Ordinal).Trim();
        var doc = new PlanDocument(text + "\n");
        doc.Read(text);
        return doc;
    }

    private void Read(string text)
    {
        if (text.Length > MaxLength)
        {
            Errors.Add($"The plan is {text.Length} characters long. The limit is {MaxLength}.");
            return;
        }
        var lines = text.Split('\n');
        if (lines.Length == 0 || !lines[0].Trim().Equals("# Plan", StringComparison.Ordinal))
        {
            Errors.Add("The first line must be '# Plan'.");
        }
        var found = new List<(string Name, List<string> Body)>();
        var head = new List<string>();
        foreach (var line in lines.Skip(1))
        {
            if (line.StartsWith("## ", StringComparison.Ordinal))
            {
                found.Add((line[3..].Trim(), []));
            }
            else if (found.Count > 0)
            {
                found[^1].Body.Add(line);
            }
            else
            {
                head.Add(line);
            }
        }

        var risks = head.Select(l => RiskLine().Match(l.Trim())).Where(m => m.Success).ToList();
        if (risks.Count != 1)
        {
            Errors.Add("Give one line 'Risk: low', 'Risk: medium' or 'Risk: high' after the title, before '## Reasons'.");
        }
        else
        {
            Risk = risks[0].Groups[1].Value.ToLowerInvariant();
        }
        foreach (var name in found.Select(f => f.Name).Where(n => !Sections.Contains(n, StringComparer.OrdinalIgnoreCase)))
        {
            Errors.Add($"Unknown section '## {name}'. The sections are: {string.Join(", ", Sections)}.");
        }
        foreach (var name in Required)
        {
            var sections = found.Where(f => f.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).ToList();
            if (sections.Count != 1)
            {
                Errors.Add(sections.Count == 0 ? $"The '## {name}' section is missing." : $"The '## {name}' section is there {sections.Count} times.");
                continue;
            }
            var items = Bullets(sections[0].Body);
            var target = name switch { "Reasons" => Reasons, "Changes" => Changes, _ => Risks };
            target.AddRange(items);
            if (items.Count == 0)
            {
                Errors.Add(name == "Risks"
                    ? "The '## Risks' section has no items. Write '- None' when you see none."
                    : $"The '## {name}' section has no items. Write each as a line that starts with '- '.");
            }
        }
        if (Changes.Count == 1 && IsNone(Changes[0]))
        {
            Errors.Add("'## Changes' says None. Name the files or parts that the change touches.");
        }
        if (Reasons.Count == 1 && IsNone(Reasons[0]))
        {
            Errors.Add("'## Reasons' says None. Say why the risk has this level.");
        }
    }

    private static bool IsNone(string item) => item.TrimEnd('.').Equals("None", StringComparison.OrdinalIgnoreCase);

    /// <summary>The items of a section: each line that starts with "- ", with its indented lines after it.</summary>
    private static List<string> Bullets(List<string> body)
    {
        var items = new List<string>();
        foreach (var line in body)
        {
            if (line.StartsWith("- ", StringComparison.Ordinal))
            {
                items.Add(line[2..].Trim());
            }
            else if (items.Count > 0 && line.StartsWith(' ') && line.Trim().Length > 0)
            {
                items[^1] += " " + line.Trim();
            }
        }
        return items;
    }

    /// <summary>The level the run gets: the planner's when it is higher than the static floor, else the floor.</summary>
    public string LevelOver(string floor) => Risk is { } r && RiskLevels.IsLevel(r) ? RiskLevels.Max(floor, r) : floor;

    [GeneratedRegex(@"^Risk:\s*(low|medium|high)\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex RiskLine();
}
