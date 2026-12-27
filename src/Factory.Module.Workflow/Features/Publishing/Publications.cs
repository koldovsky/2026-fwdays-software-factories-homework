using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;
using Factory.Module.Workflow.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Workflow.Features.Publishing;

// What a person does with publications. What the factory does with them is in PublicationAdvance.
internal sealed class Publications(WorkflowDbContext db, IProjectRegistry projects, IPublisher publisher,
    PublicationAdvance advance) : IPublications
{
    public async Task<Guid> PublishAsync(Guid projectId, string dataDirectory, CancellationToken token)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(dataDirectory);
        var current = await projects.GetCurrentAsync(projectId, token)
            ?? throw new KeyNotFoundException($"No active project with ID {projectId}.");
        var source = current.Settings.Source;
        var gitHub = source?.FindGitHubRepository() ?? throw new ArgumentException(
            "Only a project on GitHub can be published. Register it with its GitHub address.");
        if (source.Brief != null && !await PublicationAdvance.PlanApprovedAsync(db, projectId, token))
            throw new ArgumentException(PublicationAdvance.PlanRequired);
        if (source.Checks.Count == 0)
            throw new ArgumentException("The project has no check commands, so nothing can be checked for publication.");
        var directory = Path.GetFullPath(dataDirectory);

        if (await ActiveAsync(projectId, token) is { } active)
            return active;
        var candidates = IntegrationRequest.Candidates(directory, projectId);
        var tip = await PublicationAdvance.TipAsync(candidates, token)
            ?? throw new ArgumentException("No accepted work yet. Publish after a task is done.");
        try
        {
            if (await publisher.HeadAsync(candidates, source.Repository, source.Base, token) == null)
                throw new ArgumentException($"The repository has no branch '{source.Base}' to open a pull request into.");
            if (await publisher.ContainsAsync(candidates, source.Repository, source.Base, tip, token))
                throw new ArgumentException($"'{source.Base}' already holds all accepted work.");
        }
        catch (Exception error) when (error is IOException or TimeoutException)
        {
            throw new ArgumentException(error.Message, error);
        }

        var publication = new Publication
        {
            ProjectId = projectId, DataDirectory = directory, Repository = source.Repository,
            GitHubRepository = gitHub, Base = source.Base
        };
        publication.Record($"You permitted publishing to {gitHub}, for one pull request into {source.Base}.");
        db.Publications.Add(publication);
        try
        {
            await db.SaveChangesAsync(token);
        }
        catch (DbUpdateException)
        {
            // A second click arrived while the first was being saved. The index allows one.
            db.ChangeTracker.Clear();
            return await ActiveAsync(projectId, token) ?? throw new InvalidOperationException("Publishing failed.");
        }
        db.ChangeTracker.Clear();
        return publication.Id;
    }

    private async Task<Guid?> ActiveAsync(Guid projectId, CancellationToken token)
        => await db.Publications.AsNoTracking()
            .Where(p => p.ProjectId == projectId && p.State == PublicationStatus.Active)
            .Select(p => (Guid?)p.Id).SingleOrDefaultAsync(token);

    public async Task<IReadOnlyList<PublicationDetails>> ListAsync(CancellationToken token)
    {
        var all = await db.Publications.AsNoTracking().OrderByDescending(p => p.CreatedAt).ToListAsync(token);
        return all.DistinctBy(p => p.ProjectId).Select(Details).ToList();
    }

    public async Task<PublicationDetails?> GetAsync(Guid publicationId, CancellationToken token)
        => await db.Publications.AsNoTracking().SingleOrDefaultAsync(p => p.Id == publicationId, token) is { } found
            ? Details(found) : null;

    private static PublicationDetails Details(Publication p) => new(p.Id, p.ProjectId, p.State, p.Step,
        p.GitHubRepository, p.Base, p.CandidateSha, p.PublishedSha, p.PullRequestNumber, p.PullRequestUrl,
        p.EvidencePath, p.QuestionId is { } id ? new(id, p.Prompt!, p.Answers()) : null, p.History, p.CreatedAt);

    public async Task<AnswerResult> AnswerAsync(Guid publicationId, Guid questionId, TaskAnswer answer,
        CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var publication = await db.LockPublicationAsync(publicationId, token);
        if (publication == null)
            return AnswerResult.QuestionNotFound;
        // An answered or replaced question is gone, so a repeat or a late answer changes nothing.
        if (publication.State != PublicationStatus.Active || publication.QuestionId != questionId)
            return AnswerResult.AlreadyResolved;
        if (!publication.Answers().Contains(answer))
            return AnswerResult.AnswerNotAllowed;

        switch (answer)
        {
            case TaskAnswer.Stop:
                publication.Finish(PublicationStatus.Stopped, "You stopped publishing.");
                break;
            case TaskAnswer.Approve:
                publication.ClearQuestion();
                publication.Step = PublicationStep.Merging;
                publication.Record($"You approved {publication.CandidateSha} for {publication.Base}.");
                break;
            default:
                publication.ClearQuestion();
                // A new judgement of the commit, with a report of its own.
                if (publication.Step == PublicationStep.Checking)
                    publication.Step = PublicationStep.Preparing;
                publication.Record("You asked to retry.");
                break;
        }
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        db.ChangeTracker.Clear();
        return AnswerResult.Applied;
    }

    public async Task<bool> StopAsync(Guid publicationId, CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var publication = await db.LockPublicationAsync(publicationId, token);
        // Once the target branch is being moved, the approval is being carried out.
        if (publication is not { State: PublicationStatus.Active } ||
            publication is { Step: PublicationStep.Merging, QuestionId: null })
            return false;
        publication.Finish(PublicationStatus.Stopped, "You stopped publishing.");
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        db.ChangeTracker.Clear();
        return true;
    }

    public Task AdvanceAsync(CancellationToken token) => advance.AdvancePendingAsync(token);
}
