using System.Net;
using System.Text.Json;
using Factory.Module.Projects.Contracts;
using Factory.Module.Workflow.Contracts;

namespace Factory.Api;

// The factory's HTTP API. It has no login until the factory runs in Docker, so it serves only this computer.
internal static class TaskApi
{
    private static readonly JsonSerializerOptions Json = ProjectSettingsFile.Json;

    private sealed record NewTask(Guid ProjectId, string? Text = null, TaskKind Kind = TaskKind.Code,
        Guid? HoldoutTaskId = null, bool RequireApproval = false, TaskRating? Rating = null);
    private sealed record NewAnswer(Guid QuestionId, TaskAnswer Answer, string? Comment = null);
    private sealed record ChangeAgent(Guid VersionId, string Agent, string? Model = null, ReviewSettings? Review = null,
        ModelTable? Models = null);
    private sealed record ChangeModels(Guid VersionId, ModelTable? Models);

    public static void Map(WebApplication app, string dataDirectory)
    {
        var api = app.MapGroup("").AddEndpointFilter(async (context, next) =>
        {
            var request = context.HttpContext.Request;
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            context.HttpContext.Response.Headers.ContentSecurityPolicy =
                "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'";
            context.HttpContext.Response.Headers.XContentTypeOptions = "nosniff";
            var caller = context.HttpContext.Connection.RemoteIpAddress;
            if (caller == null || !IPAddress.IsLoopback(caller))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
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
                Models = change.Models ?? (agent.Name == change.Agent ? agent.Models : null)
            };
            var settings = current.Settings with { Agent = updatedAgent };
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
