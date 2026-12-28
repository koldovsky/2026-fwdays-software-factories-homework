using System.Globalization;
using System.Text.RegularExpressions;

namespace Factory.Specs;

/// <summary>One option of an ADR: its name, from its level-3 heading, and what the ADR says about it.</summary>
public sealed record AdrOption(string Name, string Text);

/// <summary>
/// The fixed validator of the ADR gate. It checks structure only, with no model: the title, the sections in order,
/// at least two options, and a decision that names one of them. Whether the decision is right is for the human.
/// </summary>
public sealed partial class AdrDocument
{
    public const int MaxLength = 30_000;

    /// <summary>The title of an ADR draft starts with this, so the orchestrator can tell an ADR from a spec.</summary>
    public const string TitlePrefix = "ADR:";

    public static readonly IReadOnlyList<string> Sections =
        ["Context", "Options considered", "Decision", "Consequences", "Related ADRs", "Open questions"];

    private AdrDocument(string text) => Text = text;

    /// <summary>The draft as it is hashed and approved: from its title to its end, with LF line endings.</summary>
    public string Text { get; }

    /// <summary>The title without the "ADR:" prefix.</summary>
    public string Title { get; private set; } = "";

    public IReadOnlyList<AdrOption> Options { get; private set; } = [];

    /// <summary>The option that the Decision section names on its "Chosen:" line.</summary>
    public string? Chosen { get; private set; }

    /// <summary>The numbers of earlier ADRs that this one replaces, from "Supersedes NNNN" under Related ADRs.</summary>
    public IReadOnlyList<int> Supersedes { get; private set; } = [];

    public IReadOnlyList<string> OpenQuestions { get; private set; } = [];

    public List<string> Errors { get; } = [];
    public bool IsValid => Errors.Count == 0;

    /// <summary>True when the first level-1 heading of the text starts with "ADR:": the writer drafted an ADR, not a spec.</summary>
    public static bool IsAdr(string raw)
    {
        var title = raw.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n')
            .FirstOrDefault(l => l.StartsWith("# ", StringComparison.Ordinal));
        return title is not null && title[2..].TrimStart().StartsWith(TitlePrefix, StringComparison.OrdinalIgnoreCase);
    }

    public static AdrDocument Parse(string raw)
    {
        var normalized = raw.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var lines = normalized.Split('\n');
        var start = Array.FindIndex(lines, l => l.StartsWith("# ", StringComparison.Ordinal));
        var text = start < 0 ? normalized.Trim() + "\n" : string.Join('\n', lines[start..]).TrimEnd() + "\n";
        var doc = new AdrDocument(text);
        doc.Validate(start < 0 ? lines : lines[start..], start < 0);
        return doc;
    }

    private void Validate(string[] lines, bool noTitle)
    {
        if (noTitle)
        {
            Errors.Add($"The ADR has no title: the first heading must be '# {TitlePrefix} <title>'.");
            return;
        }
        if (Text.Length > MaxLength)
        {
            Errors.Add($"The ADR has {Text.Length} characters; the limit is {MaxLength}. Keep it short.");
        }
        var title = lines[0][2..].Trim();
        if (!title.StartsWith(TitlePrefix, StringComparison.OrdinalIgnoreCase))
        {
            Errors.Add($"The title must start with '{TitlePrefix}': '# {TitlePrefix} <title>'.");
        }
        else
        {
            Title = title[TitlePrefix.Length..].Trim();
        }
        if (Title.Length == 0)
        {
            Errors.Add("The title is empty.");
        }
        if (lines.Skip(1).Any(l => l.StartsWith("# ", StringComparison.Ordinal)))
        {
            Errors.Add("The ADR has more than one level-1 heading.");
        }

        var found = new List<(string Name, List<string> Body)>();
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
        }
        var names = found.Select(f => f.Name).ToList();
        foreach (var name in names.Where(n => !Sections.Contains(n, StringComparer.OrdinalIgnoreCase)))
        {
            Errors.Add($"Unknown section '## {name}'. The sections are: {string.Join(", ", Sections)}.");
        }
        foreach (var name in names.GroupBy(n => n, StringComparer.OrdinalIgnoreCase).Where(g => g.Count() > 1))
        {
            Errors.Add($"Section '## {name.Key}' is there more than once.");
        }
        foreach (var name in Sections.Where(s => !names.Contains(s, StringComparer.OrdinalIgnoreCase)))
        {
            Errors.Add($"Section '## {name}' is missing.");
        }
        var known = names.Where(n => Sections.Contains(n, StringComparer.OrdinalIgnoreCase)).ToList();
        if (!known.SequenceEqual(Sections.Where(s => known.Contains(s, StringComparer.OrdinalIgnoreCase)), StringComparer.OrdinalIgnoreCase))
        {
            Errors.Add($"The sections are not in order. The order is: {string.Join(", ", Sections)}.");
        }
        foreach (var (name, body) in found.Where(f => f.Body.All(string.IsNullOrWhiteSpace)))
        {
            Errors.Add($"Section '## {name}' is empty. Write 'None' if it has nothing.");
        }

        if (Section(found, "Options considered") is { } options)
        {
            ReadOptions(options);
        }
        if (Section(found, "Decision") is { } decision)
        {
            ReadDecision(decision);
        }
        if (Section(found, "Related ADRs") is { } related)
        {
            Supersedes = related.SelectMany(l => SupersedesRef().Matches(l))
                .Select(m => int.Parse(m.Groups["n"].Value, CultureInfo.InvariantCulture)).Distinct().ToList();
        }
        if (Section(found, "Open questions") is { } questions)
        {
            var top = questions.Where(l => l.Length > 0 && !char.IsWhiteSpace(l[0])).ToList();
            OpenQuestions = SpecDocument.Items(top).Where(q => !SpecDocument.IsNone(q)).ToList();
        }
    }

    private void ReadOptions(List<string> body)
    {
        var list = new List<(string Name, List<string> Lines)>();
        foreach (var line in body)
        {
            if (line.StartsWith("### ", StringComparison.Ordinal))
            {
                list.Add((line[4..].Trim(), []));
            }
            else if (list.Count > 0)
            {
                list[^1].Lines.Add(line);
            }
            else if (!string.IsNullOrWhiteSpace(line))
            {
                Errors.Add($"Options considered: this line is before the first option: '{SpecDocument.Shorten(line)}'. Start each option with '### <name>'.");
            }
        }
        if (list.Count < 2)
        {
            Errors.Add($"Options considered: there {(list.Count == 1 ? "is 1 option" : "are none")}. Give at least two, each as '### <name>' with its good and bad points. Doing nothing, or keeping what the code does now, can be one.");
        }
        foreach (var (name, lines) in list.Where(o => o.Lines.All(string.IsNullOrWhiteSpace)))
        {
            Errors.Add($"Options considered: option '{name}' has no text. Say what it is, and its good and bad points.");
        }
        foreach (var name in list.GroupBy(o => o.Name, StringComparer.OrdinalIgnoreCase).Where(g => g.Count() > 1))
        {
            Errors.Add($"Options considered: two options have the name '{name.Key}'.");
        }
        Options = list.Select(o => new AdrOption(o.Name, string.Join('\n', o.Lines).Trim())).ToList();
    }

    private void ReadDecision(List<string> body)
    {
        var lines = body.Where(l => !string.IsNullOrWhiteSpace(l)).ToList();
        var m = lines.Count == 0 ? Match.Empty : ChosenLine().Match(lines[0]);
        if (!m.Success)
        {
            Errors.Add("Decision: the first line must be 'Chosen: <option name>', with the name of one option under Options considered.");
            return;
        }
        var chosen = m.Groups["name"].Value.Trim().Trim('*', '`', '"').Trim();
        var option = Options.FirstOrDefault(o => string.Equals(o.Name, chosen, StringComparison.OrdinalIgnoreCase));
        if (option is null)
        {
            Errors.Add($"Decision: 'Chosen: {chosen}' names no option. The options are: {string.Join(", ", Options.Select(o => o.Name))}.");
            return;
        }
        Chosen = option.Name;
        if (lines.Count < 2)
        {
            Errors.Add("Decision: say why this option, after the 'Chosen:' line.");
        }
    }

    private static List<string>? Section(List<(string Name, List<string> Body)> found, string name) =>
        found.FirstOrDefault(f => string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)).Body;

    [GeneratedRegex(@"^\s*(?:[-*]\s+)?(?:\*\*)?Chosen:?(?:\*\*)?:?\s*(?<name>.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex ChosenLine();

    [GeneratedRegex(@"\bSupersedes\s+(?:ADR[- ]?)?(?<n>\d{1,4})\b", RegexOptions.IgnoreCase)]
    private static partial Regex SupersedesRef();
}
