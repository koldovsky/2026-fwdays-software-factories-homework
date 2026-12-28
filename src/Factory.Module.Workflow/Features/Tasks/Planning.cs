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

    // The default development model that a task list must accept or reject. Without a table there is no other
    // model to fall back to, so the architect is not asked.
    public static string? JudgedModel(AgentSettings agent) => agent.Models == null ? null : agent.DevelopmentModel;

    public static string Assignment(FactoryTask task, AgentSettings agent) => $"""
        Act as the project architect. Plan only. Do not implement anything or run project code.
        {Format(task.Kind)}
        {(task.Kind == TaskKind.TaskList ? Verdicts(agent) : "")}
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
            "complexity and risk ratings, and that a default model is rejected only for a strong reason.",
        _ => ""
    };

    private static string Verdicts(AgentSettings agent) => JudgedModel(agent) is not { } own ? "" : $"""
        The owner's default development model is {own}. Also give every task "defaultModel" and "modelReason".
        "defaultModel":"Accept" means {own} implements the task. Accept unless there is a strong reason not to.
        "defaultModel":"Reject" means it is not suited to the task. The factory then takes the model for the task's
        complexity: Low {agent.Models!.Low.Model}, Medium {agent.Models.Medium.Model}, High {agent.Models.High.Model}.
        "modelReason" is one sentence saying why.
        """;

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
