using Factory.Infrastructure.Local;
using Factory.Infrastructure.Persistence;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Factory.Module.Workflow.Features.Publishing;

// Moves a publication one step on. Each step first reads what GitHub already has, so it can be repeated after a
// restart: a push of the same commit changes nothing, and an open pull request is taken over, not opened again.
internal sealed class PublicationAdvance(WorkflowDbContext db, IProjectRegistry projects, IPublisher publisher,
    IIntegrationBranch integration, ICandidateVerifier verifier, ILogger<PublicationAdvance> logger)
{
    // How often an idle publication asks GitHub whether the pull request or the target branch changed.
    private static readonly TimeSpan LookEvery = TimeSpan.FromMinutes(1);

    internal const string PlanRequired = "Approve the plan's final result before publishing to GitHub.";

    // Only the owner's approval of the current, checked integration commit marks FinalCheck Done.
    internal static Task<bool> PlanApprovedAsync(WorkflowDbContext db, Guid projectId, CancellationToken token) =>
        db.FactoryTasks.AnyAsync(t => t.ProjectId == projectId && t.Kind == TaskKind.FinalCheck &&
            t.Stage == TaskStage.Done && t.State == TaskState.Active, token);

    public async Task AdvancePendingAsync(CancellationToken token)
    {
        var active = await db.Publications.AsNoTracking().Where(p => p.State == PublicationStatus.Active)
            .OrderBy(p => p.CreatedAt).Select(p => p.Id).ToListAsync(token);
        foreach (var id in active)
        {
            try
            {
                await AdvanceAsync(id, token);
            }
            catch (Exception error) when (!token.IsCancellationRequested)
            {
                logger.LogError("Publication {PublicationId} could not move on ({ErrorType}). Will retry.", id,
                    error.GetType().Name);
            }
            finally
            {
                db.ChangeTracker.Clear();
            }
        }
    }

    public static async Task<string?> TipAsync(string candidates, CancellationToken token)
    {
        if (!Directory.Exists(candidates))
            return null;
        var found = await LocalCommand.RunAsync(candidates, "git", token, "rev-parse", "--verify", "--quiet",
            $"refs/heads/{IntegrationRequest.Branch}^{{commit}}");
        return found.ExitCode == 0 ? found.Output.Trim() : null;
    }

    private async Task AdvanceAsync(Guid id, CancellationToken token)
    {
        await using var claim = await PostgresSessionLock.TryAcquireAsync(db, $"factory.publication.{id:N}", token);
        if (claim == null)
            return;
        var publication = await db.Publications.AsNoTracking().SingleAsync(p => p.Id == id, token);
        if (publication.State != PublicationStatus.Active)
            return;

        var current = await projects.GetCurrentAsync(publication.ProjectId, token);
        if (current?.Settings.Source is not { } source || source.Repository != publication.Repository ||
            source.Base != publication.Base || source.FindGitHubRepository() != publication.GitHubRepository)
        {
            if (publication.QuestionId == null)
                await AskAsync(publication, "The project's repository or target branch changed since you permitted " +
                    "publishing, or the project is gone. Restore it and retry, or stop and publish again.", token);
            return;
        }

        // A controller upgrade can find a permission granted while a plan was still incomplete.
        // Retire that permission before any GitHub call. Finishing the plan alone must never start a push.
        if (source.Brief != null && !await PlanApprovedAsync(db, publication.ProjectId, token))
        {
            await ChangeAsync(publication, locked => locked.Finish(PublicationStatus.Stopped, PlanRequired), token);
            return;
        }
        var candidates = IntegrationRequest.Candidates(publication.DataDirectory, publication.ProjectId);
        if (await LookAsync(publication, candidates, token) || publication.QuestionId != null)
            return;
        try
        {
            switch (publication.Step)
            {
                case PublicationStep.Preparing:
                    await PrepareAsync(publication, current, candidates, token);
                    break;
                case PublicationStep.Checking:
                    await CheckAsync(publication, candidates, token);
                    break;
                case PublicationStep.Pushing:
                    await PushAsync(publication, candidates, token);
                    break;
                case PublicationStep.Merging:
                    await MergeAsync(publication, candidates, token);
                    break;
            }
        }
        catch (Exception error) when (error is IOException or TimeoutException or UnauthorizedAccessException)
        {
            await AskAsync(publication, $"{error.Message} Retry, or stop publishing?", token);
        }
    }

    // What happened meanwhile: newer accepted work, a pull request someone closed or merged, a target branch that
    // moved. True when that changed the publication.
    private async Task<bool> LookAsync(Publication publication, string candidates, CancellationToken token)
    {
        // The approved commit is being merged. That step reads GitHub itself.
        if (publication is { Step: PublicationStep.Merging, QuestionId: null })
            return false;
        if (publication.Step != PublicationStep.Preparing && publication.Tip != null &&
            await TipAsync(candidates, token) != publication.Tip)
            return await ChangeAsync(publication, locked => locked.StartOver("Newer work was accepted."), token);

        if (publication.PullRequestNumber is not { } number || publication.LookedAt > DateTimeOffset.UtcNow - LookEvery)
            return false;
        try
        {
            var request = await publisher.ViewAsync(candidates, publication.GitHubRepository, number, token);
            if (request.State != PullRequestState.Open)
                return await EndedAsync(publication, request, token);
            if (publication is { Step: PublicationStep.Approval, CandidateSha: { } approvable } &&
                await publisher.HeadAsync(candidates, publication.Repository, publication.Base, token) is { } head &&
                !await IsAncestorAsync(candidates, head, approvable, token))
                return await ChangeAsync(publication,
                    locked => locked.StartOver($"'{locked.Base}' moved. Checking the combination."), token);
        }
        catch (Exception error) when (error is IOException or TimeoutException)
        {
            // Nothing is being done now, so there is nothing to ask. Look again later.
            logger.LogWarning("Could not look at pull request {Number}. {Error}", number, error.Message);
        }
        await ChangeAsync(publication, locked => locked.LookedAt = DateTimeOffset.UtcNow, token);
        return false;
    }

    private Task<bool> EndedAsync(Publication publication, PullRequest request, CancellationToken token)
        => ChangeAsync(publication, locked =>
        {
            if (request.State == PullRequestState.Merged)
                locked.Finish(PublicationStatus.Merged, $"Pull request #{request.Number} was merged on GitHub.");
            else
                locked.Finish(PublicationStatus.Closed,
                    $"Pull request #{request.Number} was closed on GitHub. Nothing more goes to it.");
        }, token);

    // The candidate holds the target branch and all accepted work. A moved target branch is merged in here.
    private async Task PrepareAsync(Publication publication, ProjectConfiguration current, string candidates,
        CancellationToken token)
    {
        // The tip and the candidate made from it belong together.
        await using var repository = await LockRepositoryAsync(publication, token);
        if (repository == null)
            return;
        if (await TipAsync(candidates, token) is not { } tip)
        {
            await AskAsync(publication, $"The accepted work is missing from {candidates}. Restore it, or stop.", token);
            return;
        }
        var start = await integration.StartAsync(Integration(publication), token);
        if (start.Problem != null)
        {
            await AskAsync(publication, start.Problem, token);
            return;
        }
        if (start.Repository == publication.Repository)
        {
            await ChangeAsync(publication, locked => locked.Finish(PublicationStatus.Merged,
                $"'{locked.Base}' already holds all accepted work."), token);
            return;
        }

        // A planned stage's private checks apply until the stage has reached the target branch.
        var final = await db.FactoryTasks.AsNoTracking().Include(t => t.Attempts).SingleOrDefaultAsync(t =>
            t.ProjectId == publication.ProjectId && t.Kind == TaskKind.FinalCheck && t.Stage == TaskStage.Done, token);
        if (final?.LatestAttempt?.CommitSha is { } finalSha && await publisher.ContainsAsync(candidates,
                publication.Repository, publication.Base, finalSha, token))
            final = null;

        await ChangeAsync(publication, locked =>
        {
            locked.Tip = tip;
            locked.CandidateSha = start.Revision;
            locked.CheckId = Guid.CreateVersion7();
            locked.VerificationVersionId = current.VersionId;
            locked.HoldoutVersion = final?.HoldoutVersion;
            locked.PlanListSha = final?.Plan!.ListSha;
            locked.EvidencePath = null;
            locked.Step = PublicationStep.Checking;
        }, token);
    }

    private async Task CheckAsync(Publication publication, string candidates, CancellationToken token)
    {
        var pinned = await projects.GetVersionAsync(publication.ProjectId, publication.VerificationVersionId!.Value,
            token);
        var source = pinned?.Settings.Source
            ?? throw new InvalidOperationException("The recorded settings have no project commands.");
        var sha = publication.CandidateSha!;
        var report = await verifier.VerifyCommitAsync(candidates, publication.DataDirectory,
            new VerificationRequest(publication.ProjectId, publication.Id, publication.CheckId,
                publication.VerificationVersionId.Value, sha, CheckVersions.ProjectCommands(publication.HoldoutVersion))
            {
                Commands = new(source.Setup, source.Checks, TimeSpan.FromMinutes(source.CommandTimeoutMinutes)),
                HoldoutVersion = publication.HoldoutVersion, ApprovedListSha = publication.PlanListSha
            }, token);

        if (report.Verdict != Verdict.Passed || !await verifier.EvidenceIntactAsync(report, token))
        {
            await ChangeAsync(publication, locked =>
            {
                locked.EvidencePath = report.EvidencePath;
                locked.Record($"Commit {sha} did not pass ({report.Reason}).");
                locked.Ask($"Commit {sha} did not pass the checks ({report.Reason}), so it was not published. " +
                    $"Evidence: {report.EvidencePath}. A task that fixes it is checked again once it is done. " +
                    "Retry this check, or stop publishing?");
            }, token);
            return;
        }

        // Tasks carried on during the check. Moving the branch needs the repository, and the stored report is
        // reused if it is busy now.
        await using var repository = await LockRepositoryAsync(publication, token);
        if (repository == null)
            return;
        if (await TipAsync(candidates, token) != publication.Tip)
        {
            await ChangeAsync(publication, locked => locked.StartOver("Newer work was accepted."), token);
            return;
        }

        // The factory's branch takes the judged commit, so that later tasks and pushes build on it.
        var merged = await integration.MergeAsync(Integration(publication), sha, token);
        if (merged.Outcome == MergeOutcome.Blocked)
        {
            await AskAsync(publication, merged.Problem!, token);
            return;
        }
        var tip = await TipAsync(candidates, token);
        await ChangeAsync(publication, locked =>
        {
            if (merged.Outcome != MergeOutcome.Merged)
            {
                locked.StartOver($"The accepted work or '{locked.Base}' changed during the check.");
                return;
            }
            locked.EvidencePath = report.EvidencePath;
            locked.Tip = tip;
            locked.Step = PublicationStep.Pushing;
            locked.Record($"Commit {sha} passed the checks.");
        }, token);
    }

    private async Task PushAsync(Publication publication, string candidates, CancellationToken token)
    {
        var sha = publication.CandidateSha!;
        PullRequest? request = null;
        if (publication.PullRequestNumber is { } number)
        {
            request = await publisher.ViewAsync(candidates, publication.GitHubRepository, number, token);
            if (request.State != PullRequestState.Open)
            {
                await EndedAsync(publication, request, token);
                return;
            }
        }
        if (await publisher.ContainsAsync(candidates, publication.Repository, publication.Base, sha, token))
        {
            await ChangeAsync(publication, locked => locked.Finish(PublicationStatus.Merged,
                $"'{locked.Base}' already holds {sha}."), token);
            return;
        }
        // The owner may have stopped publishing while the checks ran.
        if (!await ChangeAsync(publication, _ => { }, token))
            return;
        if (await publisher.PushAsync(candidates, publication.Repository, sha, IntegrationRequest.Branch, token)
            is { } refused)
        {
            await AskAsync(publication, $"GitHub refused the push of {sha} to {IntegrationRequest.Branch}. {refused} " +
                "Someone else may have committed to that branch. Retry, or stop publishing?", token);
            return;
        }

        // One left by an earlier publication, or opened just before a restart, is taken over.
        request ??= await publisher.FindAsync(candidates, publication.GitHubRepository, IntegrationRequest.Branch,
            publication.Base, token);
        if (request == null)
        {
            var name = (await projects.ListAsync(token))
                .SingleOrDefault(p => p.ProjectId == publication.ProjectId)?.Name ?? "Project";
            request = await publisher.OpenAsync(candidates, publication.GitHubRepository, IntegrationRequest.Branch,
                publication.Base, $"{name} · work from the factory",
                "Accepted work from the software factory. Each commit on this branch passed the project's checks. " +
                "Approve it in the factory's panel, and the target branch receives exactly the approved commit.",
                token);
        }

        await ChangeAsync(publication, locked =>
        {
            locked.PublishedSha = sha;
            locked.PullRequestNumber = request.Number;
            locked.PullRequestUrl = request.Url;
            locked.LookedAt = DateTimeOffset.UtcNow;
            locked.Step = PublicationStep.Approval;
            locked.Record($"Pushed {sha} to pull request #{request.Number}.");
            locked.Ask($"{request.Url} holds commit {sha}. It passed the project's checks" +
                (locked.HoldoutVersion == null ? "" : " and the approved private checks") + ". " +
                $"Approve to move '{locked.Base}' to exactly this commit. Newer accepted work, or a change of " +
                $"'{locked.Base}', replaces this question.");
        }, token);
    }

    // The owner approved CandidateSha. Only that commit may reach the target branch, and only by moving it forward.
    private async Task MergeAsync(Publication publication, string candidates, CancellationToken token)
    {
        var sha = publication.CandidateSha!;
        var target = publication.Base;
        if (await publisher.ContainsAsync(candidates, publication.Repository, target, sha, token))
        {
            await ChangeAsync(publication, locked => locked.Finish(PublicationStatus.Merged,
                $"'{target}' holds the approved commit {sha}."), token);
            return;
        }
        var request = await publisher.ViewAsync(candidates, publication.GitHubRepository,
            publication.PullRequestNumber!.Value, token);
        // Closing the pull request withdraws the permission.
        if (request.State != PullRequestState.Open)
        {
            await EndedAsync(publication, request, token);
            return;
        }
        var head = await publisher.HeadAsync(candidates, publication.Repository, target, token)
            ?? throw new IOException($"The repository has no branch '{target}'.");
        if (!await IsAncestorAsync(candidates, head, sha, token))
        {
            await ChangeAsync(publication, locked => locked.StartOver(
                $"'{target}' moved after you approved. Checking the combination, then asking again."), token);
            return;
        }
        if (await publisher.PushAsync(candidates, publication.Repository, sha, target, token) is { } refused)
        {
            if (await publisher.HeadAsync(candidates, publication.Repository, target, token) != head)
                await ChangeAsync(publication, locked => locked.StartOver($"'{target}' moved during the merge."), token);
            else
                await AskAsync(publication, $"GitHub refused to move '{target}' to {sha}. {refused} If the branch is " +
                    "protected, merge the pull request on GitHub yourself, or allow this login to push. Then retry, " +
                    "or stop publishing.", token);
            return;
        }
        await ChangeAsync(publication, locked => locked.Finish(PublicationStatus.Merged,
            $"Moved '{target}' to the approved commit {sha}."), token);
    }

    // Shared with the tasks of the project. Held only around Git writes, never while checks run.
    private Task<PostgresSessionLock?> LockRepositoryAsync(Publication publication, CancellationToken token)
        => PostgresSessionLock.TryAcquireAsync(db, IntegrationRequest.RepositoryLock(publication.ProjectId), token);

    private static IntegrationRequest Integration(Publication publication)
        => new(publication.ProjectId, publication.Id, publication.Repository, publication.Base,
            publication.DataDirectory);

    // False also for a commit this repository has never seen, which is then not part of the descendant.
    private static async Task<bool> IsAncestorAsync(string candidates, string ancestor, string descendant,
        CancellationToken token)
        => (await LocalCommand.RunAsync(candidates, "git", token, "merge-base", "--is-ancestor", ancestor,
            descendant)).ExitCode == 0;

    private Task<bool> AskAsync(Publication seen, string prompt, CancellationToken token)
        => ChangeAsync(seen, locked =>
        {
            locked.Ask(prompt);
            locked.Record(prompt);
        }, token);

    // A short decision. False when the publication was stopped or answered while we worked.
    private async Task<bool> ChangeAsync(Publication seen, Action<Publication> change, CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var publication = await db.LockPublicationAsync(seen.Id, token);
        if (publication is not { State: PublicationStatus.Active } || publication.Step != seen.Step ||
            publication.QuestionId != seen.QuestionId || publication.CandidateSha != seen.CandidateSha)
            return false;
        change(publication);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        db.ChangeTracker.Clear();
        return true;
    }
}
