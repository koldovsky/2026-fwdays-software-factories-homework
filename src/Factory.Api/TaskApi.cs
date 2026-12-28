using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Factory.Module.Execution.Contracts;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;

namespace Factory.Api;

// The factory's HTTP API and panel. Without a password it serves only this computer. With one, which the container
// requires, it serves whoever signs in.
internal static class TaskApi
{
    private static readonly JsonSerializerOptions Json = ProjectSettingsFile.Json;

    private sealed record NewTask(Guid ProjectId, string? Text = null, TaskKind Kind = TaskKind.Code,
        Guid? HoldoutTaskId = null, bool RequireApproval = false, TaskRating? Rating = null);
    private sealed record NewAnswer(Guid QuestionId, TaskAnswer Answer, string? Comment = null);
    private sealed record ChangeAgent(Guid VersionId, string Agent, string? Model = null, ReviewSettings? Review = null,
        ModelTable? Models = null);
    private sealed record ChangeQuota(Guid VersionId, QuotaPolicy OnQuotaExhaustion, BackupSubscription? Backup = null);
    private sealed record ChangeModels(Guid VersionId, ModelTable? Models);
    // Everything about who works on a project and with which models. What is left out is cleared.
    private sealed record ChangeProviders(Guid VersionId, string Agent, string? Model = null,
        string? DevelopmentModel = null, ModelTable? Models = null, ReviewSettings? Review = null,
        BackupSubscription? Backup = null);

    public static void Map(WebApplication app, string dataDirectory, string? password)
    {
        var expected = string.IsNullOrWhiteSpace(password)
            ? null : SHA256.HashData(Encoding.UTF8.GetBytes(password));
        var api = app.MapGroup("").AddEndpointFilter(async (context, next) =>
        {
            var request = context.HttpContext.Request;
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            context.HttpContext.Response.Headers.ContentSecurityPolicy =
                "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'";
            context.HttpContext.Response.Headers.XContentTypeOptions = "nosniff";
            var caller = context.HttpContext.Connection.RemoteIpAddress;
            if (expected == null && (caller == null || !IPAddress.IsLoopback(caller)))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            if (expected != null && !SignedIn(request, expected))
            {
                // The browser asks for the password itself and then sends it with every request of the panel.
                context.HttpContext.Response.Headers.WWWAuthenticate = "Basic realm=\"Factory\", charset=\"UTF-8\"";
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }
            // A web page open in a browser cannot send this type here without permission, so it cannot act for you.
            if (HttpMethods.IsPost(request.Method) && !request.HasJsonContentType())
                return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
            return await next(context);
        });

        PanelApi.Map(api);
        api.MapGet("/projects", async (IProjectRegistry projects, CancellationToken token) =>
            Results.Json(await projects.ListAsync(token), Json));

        api.MapPost("/projects", async (HttpRequest request, IProjectRegistry projects, CancellationToken token) =>
            await HandleAsync(async () =>
            {
                var file = await ReadAsync<ProjectSettingsFile>(request, token);
                var project = await projects.RegisterAsync(file.Name, file.ToSettings(), token);
                return Results.Json(new { project.ProjectId, project.VersionId }, Json,
                    statusCode: StatusCodes.Status201Created);
            }));

        // A comparison keeps the project's checks, limits and approved suites.
        api.MapPost("/projects/{projectId:guid}/agent", async (Guid projectId, HttpRequest request,
            IProjectRegistry projects, CancellationToken token) => await HandleAsync(async () =>
        {
            var change = await ReadAsync<ChangeAgent>(request, token);
            var current = await projects.GetCurrentAsync(projectId, token)
                ?? throw new KeyNotFoundException($"No active project with ID {projectId}.");
            var agent = current.Settings.Agent ?? new AgentSettings();
            var updatedAgent = agent with
            {
                Name = change.Agent, Model = change.Model, Review = change.Review ?? agent.Review,
                Backup = agent.Name == change.Agent ? agent.Backup : null,
                // A model belongs to one provider.
                DevelopmentModel = agent.Name == change.Agent ? agent.DevelopmentModel : null,
                Models = change.Models ?? (agent.Name == change.Agent ? agent.Models : null)
            };
            var settings = current.Settings with { Agent = updatedAgent };
            var updated = await projects.UpdateSettingsAsync(projectId, change.VersionId, settings, token);
            return Results.Json(new { updated.ProjectId, updated.VersionId }, Json);
        }));

        api.MapPost("/projects/{projectId:guid}/quota", async (Guid projectId, HttpRequest request,
            IProjectRegistry projects, CancellationToken token) => await HandleAsync(async () =>
        {
            var change = await ReadAsync<ChangeQuota>(request, token);
            var current = await projects.GetCurrentAsync(projectId, token)
                ?? throw new KeyNotFoundException($"No active project with ID {projectId}.");
            var agent = current.Settings.Agent ?? new AgentSettings();
            var settings = current.Settings with
            {
                OnQuotaExhaustion = change.OnQuotaExhaustion, Agent = agent with { Backup = change.Backup }
            };
            var updated = await projects.UpdateSettingsAsync(projectId, change.VersionId, settings, token);
            return Results.Json(new { updated.ProjectId, updated.VersionId }, Json);
        }));

        api.MapPost("/projects/{projectId:guid}/models", async (Guid projectId, HttpRequest request,
            IProjectRegistry projects, CancellationToken token) => await HandleAsync(async () =>
        {
            var change = await ReadAsync<ChangeModels>(request, token);
            var current = await projects.GetCurrentAsync(projectId, token)
                ?? throw new KeyNotFoundException($"No active project with ID {projectId}.");
            var agent = current.Settings.Agent ?? new AgentSettings();
            var settings = current.Settings with { Agent = agent with { Models = change.Models } };
            var updated = await projects.UpdateSettingsAsync(projectId, change.VersionId, settings, token);
            return Results.Json(new { updated.ProjectId, updated.VersionId }, Json);
        }));

        api.MapPost("/projects/{projectId:guid}/providers", async (Guid projectId, HttpRequest request,
            IProjectRegistry projects, CancellationToken token) => await HandleAsync(async () =>
        {
            var change = await ReadAsync<ChangeProviders>(request, token);
            var current = await projects.GetCurrentAsync(projectId, token)
                ?? throw new KeyNotFoundException($"No active project with ID {projectId}.");
            var agent = (current.Settings.Agent ?? new AgentSettings()) with
            {
                Name = change.Agent, Model = change.Model, DevelopmentModel = change.DevelopmentModel,
                Models = change.Models, Review = change.Review, Backup = change.Backup
            };
            var updated = await projects.UpdateSettingsAsync(projectId, change.VersionId,
                current.Settings with { Agent = agent }, token);
            return Results.Json(new { updated.ProjectId, updated.VersionId }, Json);
        }));

        api.MapGet("/models", async (IAgentModels models, CancellationToken token) =>
            Results.Json(await models.ListAsync(token), Json));

        api.MapPost("/tasks", async (HttpRequest request, IFactoryTasks tasks, CancellationToken token) =>
            await HandleAsync(async () =>
            {
                var task = await ReadAsync<NewTask>(request, token);
                var id = await tasks.CreateAsync(task.ProjectId, task.Kind, task.Text ?? "", dataDirectory, token,
                    task.HoldoutTaskId, task.RequireApproval, task.Rating);
                return Results.Json(new { taskId = id }, Json, statusCode: StatusCodes.Status201Created);
            }));

        api.MapGet("/tasks", async (IFactoryTasks tasks, CancellationToken token) =>
            Results.Json(await tasks.ListAsync(token), Json));

        api.MapGet("/tasks/{taskId:guid}", async (Guid taskId, IFactoryTasks tasks, CancellationToken token) =>
            await tasks.GetAsync(taskId, token) is { } task ? Results.Json(task, Json) : Results.NotFound());

        api.MapPost("/tasks/{taskId:guid}/answers",
            async (Guid taskId, HttpRequest request, IFactoryTasks tasks, CancellationToken token) =>
                await HandleAsync(async () =>
                {
                    var answer = await ReadAsync<NewAnswer>(request, token);
                    var result = await tasks.AnswerAsync(taskId, answer.QuestionId, answer.Answer, answer.Comment,
                        token);
                    return Results.Json(new { result }, Json, statusCode: result switch
                    {
                        AnswerResult.Applied => StatusCodes.Status200OK,
                        AnswerResult.QuestionNotFound => StatusCodes.Status404NotFound,
                        _ => StatusCodes.Status409Conflict
                    });
                }));

        api.MapPost("/tasks/{taskId:guid}/cancel",
            async (Guid taskId, IFactoryTasks tasks, CancellationToken token) =>
                await tasks.CancelAsync(taskId, token) ? Results.Ok() : Results.Conflict());

        MapPublications(api, dataDirectory);
    }

    // Publishing is the only thing that leaves this computer. Each route takes the ID of something already recorded.
    private static void MapPublications(RouteGroupBuilder api, string dataDirectory)
    {
        api.MapGet("/publications", async (IPublications publications, CancellationToken token) =>
            Results.Json(await publications.ListAsync(token), Json));

        api.MapGet("/publications/{publicationId:guid}",
            async (Guid publicationId, IPublications publications, CancellationToken token) =>
                await publications.GetAsync(publicationId, token) is { } found
                    ? Results.Json(found, Json) : Results.NotFound());

        // The body is empty JSON, which a page elsewhere cannot send here.
        api.MapPost("/projects/{projectId:guid}/publish",
            async (Guid projectId, IPublications publications, CancellationToken token) => await HandleAsync(async () =>
            {
                var id = await publications.PublishAsync(projectId, dataDirectory, token);
                return Results.Json(new { publicationId = id }, Json, statusCode: StatusCodes.Status201Created);
            }));

        api.MapPost("/publications/{publicationId:guid}/answers",
            async (Guid publicationId, HttpRequest request, IPublications publications, CancellationToken token) =>
                await HandleAsync(async () =>
                {
                    var answer = await ReadAsync<NewAnswer>(request, token);
                    var result = await publications.AnswerAsync(publicationId, answer.QuestionId, answer.Answer, token);
                    return Results.Json(new { result }, Json, statusCode: result switch
                    {
                        AnswerResult.Applied => StatusCodes.Status200OK,
                        AnswerResult.QuestionNotFound => StatusCodes.Status404NotFound,
                        _ => StatusCodes.Status409Conflict
                    });
                }));

        api.MapPost("/publications/{publicationId:guid}/stop",
            async (Guid publicationId, IPublications publications, CancellationToken token) =>
                await publications.StopAsync(publicationId, token) ? Results.Ok() : Results.Conflict());
    }

    // Basic authentication. Any user name is accepted. Comparing digests takes the same time for every guess.
    private static bool SignedIn(HttpRequest request, byte[] expected)
    {
        if (!AuthenticationHeaderValue.TryParse(request.Headers.Authorization, out var header) ||
            !"Basic".Equals(header.Scheme, StringComparison.OrdinalIgnoreCase) || header.Parameter == null)
            return false;
        var bytes = new byte[header.Parameter.Length];
        if (!Convert.TryFromBase64String(header.Parameter, bytes, out var length))
            return false;
        var parts = Encoding.UTF8.GetString(bytes, 0, length).Split(':', 2);
        return parts.Length == 2 &&
            CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(parts[1])), expected);
    }

    private static async Task<T> ReadAsync<T>(HttpRequest request, CancellationToken token) =>
        await JsonSerializer.DeserializeAsync<T>(request.Body, Json, token)
            ?? throw new ArgumentException("The request is empty.");

    private static async Task<IResult> HandleAsync(Func<Task<IResult>> handle)
    {
        try
        {
            return await handle();
        }
        catch (ProjectVersionConflictException error)
        {
            return Results.Json(new { error = error.Message }, Json, statusCode: StatusCodes.Status409Conflict);
        }
        catch (KeyNotFoundException error)
        {
            return Results.Json(new { error = error.Message }, Json, statusCode: StatusCodes.Status404NotFound);
        }
        catch (Exception error) when (error is ArgumentException or JsonException)
        {
            return Results.Json(new { error = error.Message }, Json, statusCode: StatusCodes.Status400BadRequest);
        }
    }
}
