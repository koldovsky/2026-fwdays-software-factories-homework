using System.Globalization;
using System.Text.RegularExpressions;

namespace Factory.Specs;

/// <summary>One acceptance criterion: its ID, what must be true, and the exact expected result.</summary>
public sealed record AcceptanceCriterion(string Id, string Text, string Expected);

/// <summary>
/// The fixed spec validator of the spec gate. It checks structure only, with no model: the title, the sections in
/// order, and acceptance criteria with sequential IDs and an exact expected result each. What the spec says is
/// for the human who approves it.
/// </summary>
public sealed partial class SpecDocument
{
    public const int MaxLength = 40_000;

    /// <summary>The sections of the template, in this order. Each one must have text; "None" is text.</summary>
    public static readonly IReadOnlyList<string> Sections =
        ["Problem", "Scope", "Out of scope", "Acceptance criteria", "Constraints", "Related work", "Open questions"];

    private SpecDocument(string text) => Text = text;

    /// <summary>The spec as it is hashed and approved: from its title to its end, with LF line endings.</summary>
    public string Text { get; }

    public string Title { get; private set; } = "";
    public IReadOnlyList<AcceptanceCriterion> Criteria { get; private set; } = [];

    /// <summary>The items under "Open questions", or none when it says "None".</summary>
    public IReadOnlyList<string> OpenQuestions { get; private set; } = [];

    public List<string> Errors { get; } = [];
    public bool IsValid => Errors.Count == 0;

    /// <summary>
    /// Reads a spec. An agent's final message may start with a sentence before the spec, so the spec starts at the
    /// first level-1 heading. A file from a human is read the same way.
    /// </summary>
    public static SpecDocument Parse(string raw)
    {
        var normalized = raw.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var lines = normalized.Split('\n');
        var start = Array.FindIndex(lines, l => l.StartsWith("# ", StringComparison.Ordinal));
        var text = start < 0 ? normalized.Trim() + "\n" : string.Join('\n', lines[start..]).TrimEnd() + "\n";
        var doc = new SpecDocument(text);
        doc.Validate(start < 0 ? lines : lines[start..], start < 0);
        return doc;
    }

    private void Validate(string[] lines, bool noTitle)
    {
        if (noTitle)
        {
            Errors.Add("The spec has no title: the first heading must be a level-1 heading, '# <title>'.");
            return;
        }
        if (Text.Length > MaxLength)
        {
            Errors.Add($"The spec has {Text.Length} characters; the limit is {MaxLength}. Keep it short.");
        }
        Title = lines[0][2..].Trim();
        if (Title.Length == 0)
        {
            Errors.Add("The title is empty.");
        }
        if (lines.Skip(1).Any(l => l.StartsWith("# ", StringComparison.Ordinal)))
        {
            Errors.Add("The spec has more than one level-1 heading.");
        }

        // Level-2 headings split the spec into sections. Deeper headings stay inside their section.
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
        var missing = Sections.Where(s => !names.Contains(s, StringComparer.OrdinalIgnoreCase)).ToList();
        foreach (var name in missing)
        {
            Errors.Add($"Section '## {name}' is missing.");
        }
        var known = names.Where(n => Sections.Contains(n, StringComparer.OrdinalIgnoreCase)).ToList();
        var expectedOrder = Sections.Where(s => known.Contains(s, StringComparer.OrdinalIgnoreCase)).ToList();
        if (!known.SequenceEqual(expectedOrder, StringComparer.OrdinalIgnoreCase))
        {
            Errors.Add($"The sections are not in order. The order is: {string.Join(", ", Sections)}.");
        }

        foreach (var (name, body) in found)
        {
            if (body.All(string.IsNullOrWhiteSpace))
            {
                Errors.Add($"Section '## {name}' is empty. Write 'None' if it has nothing.");
            }
        }

        if (Section(found, "Acceptance criteria") is { } criteria)
        {
            ReadCriteria(criteria);
        }
        if (Section(found, "Open questions") is { } questions)
        {
            // Only top-level items are questions: indented lines under an item belong to it. "None." with an
            // explanation under it still means none.
            var top = questions.Where(l => l.Length > 0 && !char.IsWhiteSpace(l[0])).ToList();
            OpenQuestions = Items(top).Where(q => !IsNone(q)).ToList();
        }
    }

    private void ReadCriteria(List<string> body)
    {
        // An item starts with "- **AC-<n>**"; indented lines under it continue it.
        var items = new List<(string Id, List<string> Lines)>();
        foreach (var line in body)
        {
            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }
            var m = CriterionStart().Match(line);
            if (m.Success)
            {
                items.Add((m.Groups["id"].Value, [m.Groups["rest"].Value]));
            }
            else if (items.Count > 0 && (line.StartsWith(' ') || line.StartsWith('\t')))
            {
                items[^1].Lines.Add(line.Trim());
            }
            else
            {
                Errors.Add($"Acceptance criteria: this line is not part of a criterion: '{Shorten(line)}'. Start each criterion with '- **AC-<n>**:', and indent its other lines.");
            }
        }
        if (items.Count == 0)
        {
            Errors.Add("Acceptance criteria: there are none. Write at least one, as '- **AC-1**: <what must be true>. Expected: <exact result>'.");
            return;
        }

        var list = new List<AcceptanceCriterion>();
        for (var i = 0; i < items.Count; i++)
        {
            var (id, itemLines) = items[i];
            var want = string.Create(CultureInfo.InvariantCulture, $"AC-{i + 1}");
            if (!string.Equals(id, want, StringComparison.Ordinal))
            {
                Errors.Add($"Acceptance criteria: criterion {i + 1} has ID {id}; the IDs must be AC-1, AC-2, … in order.");
            }
            var all = string.Join(' ', itemLines).Trim();
            var e = Expected().Match(all);
            if (!e.Success || string.IsNullOrWhiteSpace(e.Groups["result"].Value))
            {
                Errors.Add($"Acceptance criteria: {id} has no expected result. Add 'Expected: <the exact result>'.");
                continue;
            }
            var text = all[..e.Index].Trim().TrimEnd('.', ';', ',').Trim();
            if (text.Length == 0)
            {
                Errors.Add($"Acceptance criteria: {id} does not say what must be true before 'Expected:'.");
            }
            list.Add(new AcceptanceCriterion(id, text, e.Groups["result"].Value.Trim()));
        }
        Criteria = list;
    }

    private static List<string>? Section(List<(string Name, List<string> Body)> found, string name) =>
        found.FirstOrDefault(f => string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)).Body;

    /// <summary>The list items of a section, or its text as one item when it has no list.</summary>
    internal static List<string> Items(List<string> body)
    {
        var items = body.Where(l => ListItem().IsMatch(l)).Select(l => ListItem().Replace(l, "").Trim()).ToList();
        if (items.Count == 0)
        {
            var text = string.Join(' ', body.Where(l => !string.IsNullOrWhiteSpace(l)).Select(l => l.Trim()));
            return text.Length == 0 ? [] : [text];
        }
        return items;
    }

    /// <summary>"None", or "None." / "None:" followed by an explanation.</summary>
    internal static bool IsNone(string text)
    {
        var t = text.Trim();
        return t.TrimEnd('.').Equals("None", StringComparison.OrdinalIgnoreCase)
            || (t.StartsWith("None", StringComparison.OrdinalIgnoreCase) && t.Length > 4 && t[4] is '.' or ':');
    }

    internal static string Shorten(string line) => line.Trim() is { Length: > 80 } t ? t[..80] + "…" : line.Trim();

    [GeneratedRegex(@"^[-*]\s+\*\*(?<id>AC-\d+)\*\*:?\s*(?<rest>.*)$")]
    private static partial Regex CriterionStart();

    [GeneratedRegex(@"\bExpected:\s*(?<result>.*)$", RegexOptions.IgnoreCase)]
    private static partial Regex Expected();

    [GeneratedRegex(@"^\s*[-*]\s+")]
    internal static partial Regex ListItem();
}
