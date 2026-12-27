using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Factory.Module.Workflow.Contracts;
using Factory.Tests;
using Xunit;
using static Factory.Infrastructure.Local.LocalRepository;

namespace Factory.WorkflowTests;

// A local bare repository plays GitHub, and the stand-in plays its command line. Nothing leaves this computer.
public partial class FactoryTaskTests
{
    private string Remote => Path.Combine(fixture.Repository.Root, "remote.git");

    [PostgresFact]
    public async Task Publishing_keeps_one_pull_request_and_moves_main_only_to_the_approved_commit()
    {
        var project = await GitHubProjectAsync();
        var first = await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        // Accepted work stays here until the owner permits publishing.
        Assert.Null(await RemoteAsync(Integration));

        var id = await PublishAsync(project);
        Assert.Equal(id, await PublishAsync(project));
        var asked = await ApprovalAsync(id);
        Assert.Equal(first.CommitSha, asked.PublishedSha);
        Assert.Equal(first.CommitSha, await RemoteAsync(Integration));
        Assert.Equal(fixture.BaseSha, await RemoteAsync("main"));
        Assert.Contains(first.CommitSha!, asked.Question!.Prompt);
        Assert.True(File.Exists(asked.EvidencePath));

        // Newer work goes to the same pull request without another click, and the old question is gone.
        var second = await WaitAsync(await TaskAsync(project, "write b.txt two\ncommit b"), Done);
        var again = await ApprovalAsync(id, second.CommitSha);
        Assert.Equal(second.CommitSha, await RemoteAsync(Integration));
        Assert.Equal(asked.PullRequestNumber, again.PullRequestNumber);
        Assert.Single(PullRequests(project));
        Assert.Equal(HttpStatusCode.Conflict,
            (await AnswerPublicationAsync(id, asked.Question.QuestionId, TaskAnswer.Approve)).StatusCode);
        Assert.Equal(fixture.BaseSha, await RemoteAsync("main"));

        Assert.Equal(HttpStatusCode.OK,
            (await AnswerPublicationAsync(id, again.Question!.QuestionId, TaskAnswer.Approve)).StatusCode);
        await PublicationAsync(id, p => p.State == PublicationStatus.Merged);
        Assert.Equal(second.CommitSha, await RemoteAsync("main"));

        // The permission ended with that pull request. GitHub marks it merged once main holds its commits.
        MarkPullRequest(project, "MERGED");
        var third = await WaitAsync(await TaskAsync(project, "write c.txt three\ncommit c"), Done);
        await Task.Delay(2500);
        Assert.Equal(second.CommitSha, await RemoteAsync(Integration));
        var next = await ApprovalAsync(await PublishAsync(project));
        Assert.Equal(third.CommitSha, next.PublishedSha);
        Assert.Equal(2, PullRequests(project).Count);
    }

    [PostgresFact]
    public async Task Publishing_combines_a_moved_main_and_asks_again()
    {
        var project = await GitHubProjectAsync();
        var accepted = await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        var id = await PublishAsync(project);
        var asked = await ApprovalAsync(id);
        var theirs = await CommitToMainAsync("other.txt", "someone else");

        await AnswerPublicationAsync(id, asked.Question!.QuestionId, TaskAnswer.Approve);
        var again = await PublicationAsync(id, p => p.Question != null && p.Question.QuestionId !=
            asked.Question.QuestionId);

        // What was approved is not what main would receive, so main stayed and a combined commit was judged.
        Assert.Equal(theirs, await RemoteAsync("main"));
        Assert.Equal(PublicationStep.Approval, again.Step);
        var combined = again.PublishedSha!;
        Assert.NotEqual(asked.PublishedSha, combined);
        Assert.Equal(combined, await RemoteAsync(Integration));
        await GitAsync(Remote, default, "merge-base", "--is-ancestor", theirs, combined);
        await GitAsync(Remote, default, "merge-base", "--is-ancestor", accepted.CommitSha!, combined);
        Assert.NotEqual(asked.EvidencePath, again.EvidencePath);

        await AnswerPublicationAsync(id, again.Question!.QuestionId, TaskAnswer.Approve);
        await PublicationAsync(id, p => p.State == PublicationStatus.Merged);
        Assert.Equal(combined, await RemoteAsync("main"));
    }

    [PostgresFact]
    public async Task Publishing_holds_back_a_combination_that_fails_the_checks()
    {
        var project = await GitHubProjectAsync();
        await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        var theirs = await CommitToMainAsync("app.txt", "broken");

        var id = await PublishAsync(project);
        var asked = await PublicationAsync(id, p => p.Question != null);

        Assert.Equal(PublicationStep.Checking, asked.Step);
        Assert.Equal([TaskAnswer.Retry, TaskAnswer.Stop], asked.Question!.Answers);
        Assert.Contains("CheckFailed", asked.Question.Prompt);
        Assert.Null(await RemoteAsync(Integration));
        Assert.Equal(theirs, await RemoteAsync("main"));
        Assert.Empty(PullRequests(project));
        await AnswerPublicationAsync(id, asked.Question.QuestionId, TaskAnswer.Stop);
        Assert.Equal(PublicationStatus.Stopped, (await GetPublicationAsync(id)).State);
    }

    [PostgresFact]
    public async Task Publishing_ends_when_the_pull_request_is_closed()
    {
        var project = await GitHubProjectAsync();
        await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        var id = await PublishAsync(project);
        var asked = await ApprovalAsync(id);

        MarkPullRequest(project, "CLOSED");
        await AnswerPublicationAsync(id, asked.Question!.QuestionId, TaskAnswer.Approve);

        await PublicationAsync(id, p => p.State == PublicationStatus.Closed);
        Assert.Equal(fixture.BaseSha, await RemoteAsync("main"));
    }

    [PostgresFact]
    public async Task Publishing_takes_over_the_pull_request_after_a_restart()
    {
        var project = await GitHubProjectAsync();
        await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        var id = await PublishAsync(project);
        var asked = await ApprovalAsync(id);

        // As if the controller had died after GitHub opened the pull request and before that was saved.
        await StopControllerAsync();
        await ExecuteAsync("""
            UPDATE workflow.publications SET step = 'Pushing', question_id = NULL, prompt = NULL,
                pull_request_number = NULL, pull_request_url = NULL, published_sha = NULL
            """);
        await StartControllerAsync();
        var again = await ApprovalAsync(id);

        Assert.Equal(asked.PullRequestNumber, again.PullRequestNumber);
        Assert.Equal(asked.PublishedSha, again.PublishedSha);
        Assert.Single(PullRequests(project));
        Assert.Equal(1, await CountAsync($"""
            SELECT count(*) FROM verification.reports WHERE task_id = '{id}'
            """));
    }

    [PostgresFact]
    public async Task Publishing_asks_when_a_merge_is_refused_and_retries_the_same_commit()
    {
        var project = await GitHubProjectAsync();
        await WaitAsync(await TaskAsync(project, "write a.txt one\ncommit a"), Done);
        var id = await PublishAsync(project);
        var asked = await ApprovalAsync(id);
        // A protected branch.
        var hook = Path.Combine(Remote, "hooks", "pre-receive");
        File.WriteAllText(hook, "#!/bin/sh\nwhile read old new ref; do\n" +
            "  if [ \"$ref\" = refs/heads/main ]; then echo protected >&2; exit 1; fi\ndone\n");
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(hook, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);

        await AnswerPublicationAsync(id, asked.Question!.QuestionId, TaskAnswer.Approve);
        var refused = await PublicationAsync(id, p => p.Question != null);

        Assert.Equal(PublicationStep.Merging, refused.Step);
        Assert.Contains("protected", refused.Question!.Prompt);
        Assert.Equal(fixture.BaseSha, await RemoteAsync("main"));
        File.Delete(hook);
        await AnswerPublicationAsync(id, refused.Question.QuestionId, TaskAnswer.Retry);
        await PublicationAsync(id, p => p.State == PublicationStatus.Merged);
        Assert.Equal(asked.PublishedSha, await RemoteAsync("main"));
    }

    [PostgresFact]
    public async Task Publishing_is_refused_without_a_GitHub_repository_or_accepted_work()
    {
        var local = await ProjectAsync();
        Assert.Equal(HttpStatusCode.BadRequest,
            (await http.PostAsJsonAsync($"projects/{local}/publish", new { })).StatusCode);
        var project = await GitHubProjectAsync();
        Assert.Equal(HttpStatusCode.BadRequest,
            (await http.PostAsJsonAsync($"projects/{project}/publish", new { })).StatusCode);
        // A form, which a page elsewhere could send, permits nothing.
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("projects",
            new { name = "x", repository = Source, @base = "main", github = "--repo" })).StatusCode);
        Assert.Empty((await http.GetFromJsonAsync<List<PublicationDetails>>("publications", Json))!);
    }

    private async Task<Guid> GitHubProjectAsync()
    {
        await CreateRemoteAsync();
        var response = await http.PostAsJsonAsync("projects", new
        {
            name = "published", repository = Remote, @base = "main", github = "test/sample", checks = new[] { Check }
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projectId").GetGuid();
    }

    private Task CreateRemoteAsync()
        => GitAsync(fixture.Repository.Root, default, "clone", "--quiet", "--bare", "--no-hardlinks", "--",
            Source, Remote);

    // Someone else's commit, straight onto the remote main branch.
    private async Task<string> CommitToMainAsync(string file, string text)
    {
        var other = Path.Combine(fixture.Repository.Root, "colleague");
        await GitAsync(fixture.Repository.Root, default, "clone", "--quiet", "--no-hardlinks", "--", Remote, other);
        SyntheticRepository.Write(other, file, text);
        var sha = await SyntheticRepository.CommitAsync(other, file);
        await GitAsync(other, default, "push", "--quiet", "origin", "main");
        return sha;
    }

    private async Task<string?> RemoteAsync(string branch)
    {
        var sha = await GitAsync(Remote, default, "for-each-ref", "--format=%(objectname)", $"refs/heads/{branch}");
        return sha == "" ? null : sha;
    }

    private async Task<Guid> PublishAsync(Guid project)
    {
        var response = await http.PostAsJsonAsync($"projects/{project}/publish", new { });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("publicationId").GetGuid();
    }

    private async Task<PublicationDetails> GetPublicationAsync(Guid id)
        => (await http.GetFromJsonAsync<PublicationDetails>($"publications/{id}", Json))!;

    private async Task<PublicationDetails> PublicationAsync(Guid id, Func<PublicationDetails, bool> reached)
    {
        PublicationDetails publication = null!;
        for (var wait = 0; wait < 300; wait++)
        {
            publication = await GetPublicationAsync(id);
            if (reached(publication))
                return publication;
            await Task.Delay(200);
        }
        throw new TimeoutException("Publishing did not get there: " + JsonSerializer.Serialize(publication, Json));
    }

    private Task<PublicationDetails> ApprovalAsync(Guid id, string? sha = null)
        => PublicationAsync(id, p => p is { Step: PublicationStep.Approval, Question: not null } &&
            (sha == null || p.PublishedSha == sha));

    private Task<HttpResponseMessage> AnswerPublicationAsync(Guid id, Guid questionId, TaskAnswer answer)
        => http.PostAsJsonAsync($"publications/{id}/answers", new { questionId, answer }, Json);

    private string PullRequestFile(Guid project) => Path.Combine(Data, "projects", project.ToString("N"),
        "candidates.git", "pull-requests.json");

    // What a person, or GitHub itself, does to the first pull request.
    private void MarkPullRequest(Guid project, string state)
    {
        var requests = PullRequests(project);
        requests[0]!["state"] = state;
        File.WriteAllText(PullRequestFile(project), requests.ToJsonString());
    }

    private JsonArray PullRequests(Guid project) => File.Exists(PullRequestFile(project))
        ? JsonNode.Parse(File.ReadAllText(PullRequestFile(project)))!.AsArray() : [];
}
