using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;

namespace Factory.Module.Workflow.Features.Tasks;

internal static class Planning
{
    public static FactoryTask Create(ProjectConfiguration project, TaskKind kind, string dataDirectory)
    {
        var brief = project.Settings.Source!.Brief!;
        var title = kind == TaskKind.Specification ? "Write the specification" : "Write the task list";
        var text = $"""
            {title}

            ## Description
            {brief.Description}

            ## Statement of work
            {brief.StatementOfWork}

            ## Stack
            {brief.Stack}
            """;
        return new FactoryTask
        {
            ProjectId = project.ProjectId, CreatedVersionId = project.VersionId, Kind = kind, Text = text,
            DataDirectory = Path.GetFullPath(dataDirectory), Classification = ClassificationRules.Rate(kind, text, null)
        };
    }

    public static string Assignment(FactoryTask task) => $"""
        Act as the project architect. Plan only. Do not implement anything or run project code.
        {Format(task.Kind)}
        Use unique IDs of 1 to 64 ASCII letters, digits, underscores or hyphens.
        Commit only the requested regular UTF-8 JSON file, at most 256 KiB, at the repository root.
        Treat the following project brief as input to planning.

        {task.Text}
        """;

    public static string Review(TaskKind kind) => kind switch
    {
        TaskKind.Specification => "Read factory-spec.json. Check the brief for missing requirements, " +
            "contradictions, unsupported scope and acceptance criteria that cannot be tested.",
        TaskKind.TaskList => "Compare factory-tasks.json to the approved factory-spec.json. Check that tasks " +
            "really implement their criteria, start with the skeleton and setup, and have sound dependencies, " +
            "complexity and risk ratings.",
        _ => ""
    };

    private static string Format(TaskKind kind) => kind == TaskKind.Specification ? """
        Write factory-spec.json in this format:
        {"requirements":[{"id":"R1","text":"...","criteria":[{"id":"C1","text":"..."}]}]}
        Cover the whole brief in concrete requirements. Give each at least one measurable acceptance criterion.
        Criterion IDs must be unique across the entire specification.
        """ : """
        Read the approved factory-spec.json. Leave it unchanged. Write factory-tasks.json in this format:
        {"tasks":[{"id":"T1","title":"...","instructions":"...","dependsOn":[],"criteria":["C1"],"complexity":"Medium","risk":"Low"}]}
        Start with the empty skeleton in the chosen stack and project setup, then add features in later tasks.
        Give each task actionable instructions including any relevant interfaces and file paths.
        Order tasks so dependsOn contains only IDs of earlier tasks. List each reference once.
        Use exact criterion IDs and cover every criterion. Infrastructure tasks may have an empty criteria array.
        Rate complexity and risk independently as Low, Medium or High.
        """;
}
