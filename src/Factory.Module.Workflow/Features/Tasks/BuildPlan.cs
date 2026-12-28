using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Workflow.Features.Tasks;

internal static class BuildPlan
{
    private const string Suite = "$suite";

    public static async Task<Guid> CreateAsync(WorkflowDbContext db, ICandidateVerifier verifier,
        ProjectConfiguration project, string directory, CancellationToken token)
    {
        var list = await db.FactoryTasks.AsNoTracking().SingleOrDefaultAsync(t => t.ProjectId == project.ProjectId &&
            t.Kind == TaskKind.TaskList && t.Stage == TaskStage.Done, token);
        if (list?.MergedSha is not { } sha || project.Settings.Source?.Brief == null)
            throw new ArgumentException("Approve and merge the specification and task list first.");
        if (Path.GetFullPath(directory) != list.DataDirectory)
            throw new ArgumentException("Use the data directory that holds the approved list.");
        var repository = IntegrationRequest.Candidates(directory, project.ProjectId);
        ApprovedPlan plan;
        try
        {
            plan = await verifier.ReadApprovedPlanAsync(repository, sha, token);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or TimeoutException)
        {
            throw new ArgumentException($"Cannot read the approved documents at {sha}. Restore that commit and retry.", error);
        }
        var rows = Expand(plan, project, list.DataDirectory, sha);
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        // All creators serialize on the same immutable list. Even a lost HTTP response can be replayed.
        await db.LockFactoryTaskAsync(list.Id, token);
        if (await db.FactoryTasks.SingleOrDefaultAsync(t => t.ProjectId == project.ProjectId &&
            t.Kind == TaskKind.CreateTasks, token) is { } existing)
            return existing.Id;
        db.FactoryTasks.AddRange(rows);
        await db.SaveChangesAsync(token);
        var keys = await db.FactoryTasks.AsNoTracking().Where(t => t.ProjectId == project.ProjectId &&
            t.Kind == TaskKind.Code && t.PlanKey != null).Select(t => t.PlanKey).ToListAsync(token);
        if (!keys.Order().SequenceEqual(plan.List.Tasks.Select(t => t.Id).Order()))
            throw new InvalidOperationException("The board does not match the approved list.");
        await transaction.CommitAsync(token);
        db.ChangeTracker.Clear();
        return rows[0].Id;
    }

    private static List<FactoryTask> Expand(ApprovedPlan plan, ProjectConfiguration project, string directory, string sha)
    {
        var source = project.Settings.Source!;
        var stack = source.Brief!.Stack;
        var tasks = plan.List.Tasks;
        var lines = plan.Spec.Requirements.SelectMany(r => r.Criteria)
            .ToDictionary(c => c.Id, c => $"{c.Id} · {c.Text.ReplaceLineEndings(" ")}");
        string Scope(string[] ids) => string.Join("\n", plan.Spec.Requirements
            .Where(r => r.Criteria.Any(c => ids.Contains(c.Id)))
            .Select(r => $"{r.Id} · {r.Text}\n" +
                string.Join("\n", r.Criteria.Where(c => ids.Contains(c.Id)).Select(c => lines[c.Id]))));
        var all = lines.Values.ToArray();
        var request = $"Stack · {stack}\n{Scope([.. lines.Keys])}";
        var suite = new FactoryTask
        {
            ProjectId = project.ProjectId, CreatedVersionId = project.VersionId, DataDirectory = directory,
            Kind = TaskKind.Holdout, PlanKey = Suite, Plan = new(sha, [], all),
            Text = $"Draft private checks for the approved criteria\n{request}",
            Classification = ClassificationRules.Rate(TaskKind.Holdout, request, null)
        };
        var rows = new List<FactoryTask>
        {
            new()
            {
                ProjectId = project.ProjectId, CreatedVersionId = project.VersionId, DataDirectory = directory,
                Kind = TaskKind.CreateTasks, PlanKey = "$create", Plan = new(sha, [], []), Stage = TaskStage.Done,
                Text = $"Created and verified {tasks.Length} tasks\n" +
                    string.Join("\n", tasks.Select(t => $"{t.Id} · {t.Title}"))
            },
            suite
        };
        var prior = new Dictionary<string, string>();
        foreach (var item in tasks)
        {
            var first = item == tasks[0];
            var dependencies = first ? new[] { Suite } : item.DependsOn.Append(tasks[0].Id)
                .Concat(item.Criteria.Where(prior.ContainsKey).Select(id => prior[id])).Distinct().ToArray();
            foreach (var id in item.Criteria)
                prior[id] = item.Id;
            var risk = Enum.Parse<TaskRating>(item.Risk);
            var complexity = Enum.Parse<TaskRating>(item.Complexity);
            var text = $"{item.Id} · {item.Title}\nStack · {stack}\n{item.Instructions}\n{Scope(item.Criteria)}";
            var reasons = ClassificationRules.Rate(TaskKind.Code, text, complexity).ReviewReasons.ToList();
            if (risk == TaskRating.High)
                reasons.Add("Architect · High risk");
            if (first)
            {
                reasons.Add("Project skeleton and setup");
                text += "\nBuild the empty project skeleton first.";
                if (source.Checks.Count == 0)
                    text += """

                        Commit factory-setup.json at the root with {"setup":null,"checks":["..."]}.
                        Supply a setup command for a fresh clone if needed. Include meaningful repeatable project
                        checks that pass on this skeleton. Each command must be one shell line. Do not install
                        system tools, publish or deploy.
                        """;
            }
            rows.Add(new FactoryTask
            {
                ProjectId = project.ProjectId, CreatedVersionId = project.VersionId, DataDirectory = directory,
                Kind = TaskKind.Code, PlanKey = item.Id, HoldoutTaskId = suite.Id,
                Plan = new(sha, dependencies, item.Criteria.Select(id => lines[id]).ToArray(), risk, first,
                    item.DefaultModel == "Reject" ? item.ModelReason : null),
                Classification = new(complexity, "Architect", [.. reasons]), Text = text.TrimEnd()
            });
        }
        rows.Add(new FactoryTask
        {
            ProjectId = project.ProjectId, CreatedVersionId = project.VersionId, DataDirectory = directory,
            Kind = TaskKind.FinalCheck, PlanKey = "$final", HoldoutTaskId = suite.Id, RequireApproval = true,
            Plan = new(sha, tasks.Select(t => t.Id).ToArray(), all),
            Text = $"Check the whole project\n{request}", BaseSha = sha
        });
        return rows;
    }

    public static IQueryable<FactoryTask> Completed(WorkflowDbContext db) =>
        db.FactoryTasks.AsNoTracking().Where(t => t.PlanKey != null && t.Stage == TaskStage.Done &&
            (t.Kind == TaskKind.Code && t.MergedSha != null || t.Kind == TaskKind.Holdout && t.Draft != null));

    public static async Task<string[]> WaitingAsync(WorkflowDbContext db, FactoryTask task, CancellationToken token)
    {
        if (task.Plan is not { DependsOn.Length: > 0 } plan || task.Stage != TaskStage.ToDo)
            return [];
        var done = await Completed(db).Where(t => t.ProjectId == task.ProjectId)
            .Select(t => t.PlanKey!).ToListAsync(token);
        return plan.DependsOn.Except(done).ToArray();
    }

    // Earlier contributors to a shared criterion are prerequisites of the next contributor. Test it on the last.
    public static async Task AttachAsync(WorkflowDbContext db, FactoryTask draft, HoldoutSuite suite,
        CancellationToken token)
    {
        var tasks = await db.FactoryTasks.Where(t => t.HoldoutTaskId == draft.Id && t.PlanKey != null)
            .ToListAsync(token);
        foreach (var task in tasks)
        {
            if (task.Kind == TaskKind.FinalCheck)
            {
                task.HoldoutVersion = draft.Draft;
                continue;
            }
            var criteria = task.Plan!.Criteria;
            var missing = criteria.Except(suite.Checks.Select(c => c.Requirement)).ToArray();
            if (missing.Length > 0)
                task.Classification = task.Classification! with
                {
                    ReviewReasons = [.. task.Classification!.ReviewReasons,
                        .. missing.Select(c => $"No private check · {c}")]
                };
            var later = tasks.Where(t => t.Kind == TaskKind.Code && t.Plan!.DependsOn.Contains(task.PlanKey!))
                .SelectMany(t => t.Plan!.Criteria);
            var ready = criteria.Except(later).ToHashSet();
            var checks = suite.Checks.Where(c => ready.Contains(c.Requirement)).ToArray();
            if (checks.Length != 0)
                task.HoldoutVersion = checks.Length == suite.Checks.Count ? draft.Draft :
                    await new HoldoutSuite(checks).SaveAsync(task.DataDirectory, token);
        }
    }

    public static string Repository(FactoryTask task) =>
        IntegrationRequest.Candidates(task.DataDirectory, task.ProjectId);

    public static async Task<string?> TipAsync(FactoryTask task, CancellationToken token)
    {
        var result = await LocalCommand.RunAsync(Repository(task), "git", token, "rev-parse", "--verify",
            $"refs/heads/{IntegrationRequest.Branch}");
        return result.ExitCode == 0 ? result.Output.Trim() : null;
    }
}
