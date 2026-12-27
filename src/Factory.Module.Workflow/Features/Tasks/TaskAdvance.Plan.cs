using Factory.Infrastructure.Local;
using Factory.Module.Projects.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Workflow.Features.Tasks;

internal sealed partial class TaskAdvance
{
    // A row marked Done is necessary, but an accidentally reset branch must not lose a prerequisite.
    private async Task<bool> ContainsPlanAsync(FactoryTask task, string sha, CancellationToken token)
    {
        var dependencies = task.Plan!.DependsOn;
        var requiredMerges = await db.FactoryTasks.AsNoTracking().Where(t => t.ProjectId == task.ProjectId &&
            t.Kind == TaskKind.Code && dependencies.Contains(t.PlanKey!) && t.MergedSha != null)
            .Select(t => t.MergedSha!).ToListAsync(token);
        foreach (var required in requiredMerges.Append(task.Plan.ListSha))
        {
            var result = await LocalCommand.RunAsync(BuildPlan.Repository(task), "git", token,
                "merge-base", "--is-ancestor", required, sha);
            if (result.ExitCode != 0)
                return false;
        }
        return true;
    }

    // Only the first task may bootstrap missing project commands. Inspect them before executing anything.
    private async Task<SetupDraft?> SkeletonCommandsAsync(FactoryTask task, string repository, CancellationToken token)
    {
        var sha = task.LatestAttempt!.CommitSha!;
        var (draft, problem) = await SetupDraft.ReadAsync(repository, sha, token);
        if (draft == null || !draft.Commands().Any())
        {
            await ChangeAsync(task.Id, TaskStage.Checks, locked =>
            {
                locked.LatestAttempt!.Verdict = Verdict.Failed;
                locked.LatestAttempt.VerdictReason = "DraftUnusable";
                locked.NextAttempt(sha, SetupMessages.Unusable(problem ?? "Include a project check in factory-setup.json."));
            }, token);
            return null;
        }
        var commands = new SetupDraft(draft.Commands().ToArray(), draft.Setup);
        var json = commands.ToJson();
        if (json == task.Draft)
            return commands;
        await ChangeAsync(task.Id, TaskStage.Checks, locked =>
        {
            locked.Draft = json;
            locked.Stage = TaskStage.HumanReview;
            locked.Ask(TaskQuestionKind.Commands,
                $"Inspect the skeleton diff on {sha}. Allow these commands to run with your rights? " +
                "They will become project settings only after passing checks and merge approval.\n" + json);
        }, token);
        return null;
    }

    private async Task PrepareFinalAsync(FactoryTask task, CancellationToken token)
    {
        var current = await projects.GetCurrentAsync(task.ProjectId, token);
        var tip = await BuildPlan.TipAsync(task, token);
        if (current?.Settings.Source is not { Checks.Count: > 0 } || tip == null ||
            task.HoldoutVersion == null || !await ContainsPlanAsync(task, tip, token))
        {
            await AskAsync(task.Id, TaskStage.ToDo, TaskQuestionKind.Project,
                "Restore project commands, the private suite and all accepted merges before retrying.", token);
            return;
        }
        await ChangeAsync(task.Id, TaskStage.ToDo, locked =>
        {
            var versions = locked.Versions();
            locked.Attempts.Add(new TaskAttempt
            {
                Number = locked.Attempts.Count + 1, SinceSha = locked.Plan!.ListSha,
                CommitSha = tip, VerificationVersionId = current.VersionId,
                RequirementsVersion = versions.RequirementsVersion, CheckerVersion = versions.CheckerVersion
            });
            locked.Stage = TaskStage.Checks;
        }, token);
    }

    private async Task VerifyFinalAsync(FactoryTask task, TaskAttempt attempt, ProjectSource source, CancellationToken token)
    {
        await verifier.VerifyCommitAsync(BuildPlan.Repository(task), task.DataDirectory,
            new VerificationRequest(task.ProjectId, task.Id, attempt.CheckId, attempt.VerificationVersionId!.Value,
                attempt.CommitSha!, new(attempt.RequirementsVersion!, attempt.CheckerVersion!))
            {
                Commands = Commands(source), HoldoutVersion = task.HoldoutVersion, ApprovedListSha = task.Plan!.ListSha
            }, token);
    }
}
