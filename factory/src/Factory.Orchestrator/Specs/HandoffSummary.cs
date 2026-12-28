namespace Factory.Specs;

/// <summary>
/// The final summary of an agent, in the headings of the handoff contract: Changes, Verification, Not done and
/// Open questions. The orchestrator reads it only to find a question for the human; the step is decided by evidence.
/// </summary>
public sealed class HandoffSummary
{
    private readonly List<(string Name, List<string> Body)> _sections = [];

    private HandoffSummary(string text)
    {
        var intro = new List<string>();
        var fence = false;
        foreach (var raw in text.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n'))
        {
            var line = raw.TrimEnd();
            if (line.TrimStart().StartsWith("```", StringComparison.Ordinal))
            {
                fence = !fence;
            }
            if (!fence && line.StartsWith("## ", StringComparison.Ordinal))
            {
                _sections.Add((line[3..].Trim(), []));
            }
            else if (_sections.Count > 0)
            {
                _sections[^1].Body.Add(line);
            }
            else
            {
                intro.Add(line);
            }
        }
        Intro = string.Join('\n', intro).Trim();
        OpenQuestions = Section("Open questions") is { } questions
            ? SpecDocument.Items(questions).Where(q => !SpecDocument.IsNone(q)).ToList()
            : [];
    }

    /// <summary>The text before the first heading.</summary>
    public string Intro { get; }

    /// <summary>The items under "Open questions" that are not "None".</summary>
    public IReadOnlyList<string> OpenQuestions { get; }

    public bool HasQuestions => OpenQuestions.Count > 0;

    public static HandoffSummary Parse(string text) => new(text ?? "");

    /// <summary>The lines of a section, or null when the summary does not have it.</summary>
    public List<string>? Section(string name) =>
        _sections.FirstOrDefault(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase)).Body;

    /// <summary>The text of a section, trimmed; empty when the summary does not have it.</summary>
    public string SectionText(string name) => Section(name) is { } body ? string.Join('\n', body).Trim() : "";
}
