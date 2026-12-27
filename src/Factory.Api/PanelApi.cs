using System.Security.Cryptography;
using System.Text.Json;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;
using Factory.Module.Verification.Contracts;
using Factory.Module.Workflow.Contracts;

namespace Factory.Api;

// Every read goes through the same loopback filter as task commands. The browser never supplies a path or SHA.
internal static class PanelApi
{
    private static readonly JsonSerializerOptions Json = ProjectSettingsFile.Json;

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/", () => FileResult("index.html", "text/html; charset=utf-8"));
        api.MapGet("/factory.svg", () => FileResult("factory.svg", "image/svg+xml"));
        api.MapGet("/main.js", () => FileResult("main.js", "text/javascript"));
        api.MapGet("/main.css", () => FileResult("main.css", "text/css"));
        api.MapGet("/main.js.LEGAL.txt", () => FileResult("main.js.LEGAL.txt", "text/plain"));
        api.MapGet("/tasks/{taskId:guid}/activity/{runId:guid}", ActivityAsync);
        api.MapGet("/tasks/{taskId:guid}/diff/{number:int}", DiffAsync);
        api.MapGet("/tasks/{taskId:guid}/checks/{number:int}", ChecksAsync);
        api.MapGet("/tasks/{taskId:guid}/plan/{number:int}", PlanAsync);
        api.MapGet("/tasks/{taskId:guid}/draft/{questionId:guid}",
            async (Guid taskId, Guid questionId, IFactoryTasks tasks, CancellationToken token) =>
                await tasks.InspectDraftAsync(taskId, questionId, token) is { } draft
                    ? Results.Json(draft, Json) : Results.NotFound());
    }

    private static IResult FileResult(string name, string type)
    {
        var root = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        if (!File.Exists(Path.Combine(root, "main.js")))
            return Results.Text("Build the panel with npm --prefix src/Factory.Panel ci and " +
                "npm --prefix src/Factory.Panel run build, then rebuild the controller.", statusCode: 503);
        var path = Path.Combine(root, name);
        return File.Exists(path) ? Results.File(path, type) : Results.NotFound();
    }

    private static async Task<IResult> ActivityAsync(Guid taskId, Guid runId, IFactoryTasks tasks,
        IAgentRuns runs, CancellationToken token)
    {
        var task = await tasks.GetAsync(taskId, token);
        if (task == null || task.Kind == TaskKind.Holdout || (task.Classification?.Classifier?.RunId != runId &&
            !task.Attempts.Any(a => a.MergeOf == null && a.RunId == runId || a.Reviews.Any(r => r.RunId == runId))))
            return Results.NotFound();
        return Results.Json(await runs.ActivityAsync(runId, token), Json);
    }

    private static async Task<IResult> PlanAsync(Guid taskId, int number, IFactoryTasks tasks, CancellationToken token)
    {
        var task = await tasks.GetAsync(taskId, token);
        var attempt = task?.Attempts.SingleOrDefault(a => a.Number == number);
        if (task?.CandidateRepository == null || task.Kind is not (TaskKind.Specification or TaskKind.TaskList) ||
            attempt is not { CommitSha: { } sha, Verdict: "Passed" })
            return Results.NotFound();
        try
        {
            LocalRepository.RequireCommitId(sha);
            async Task<JsonElement> ReadAsync(string file)
            {
                var content = await LocalRepository.GitAsync(task.CandidateRepository, token,
                    "cat-file", "blob", $"{sha}:{file}");
                return JsonSerializer.Deserialize<JsonElement>(content.TrimStart('\uFEFF'));
            }
            return Results.Json(new
            {
                commitSha = sha, specification = await ReadAsync("factory-spec.json"),
                list = task.Kind == TaskKind.TaskList ? await ReadAsync("factory-tasks.json") : (JsonElement?)null
            }, Json);
        }
        catch (Exception error) when (error is IOException or TimeoutException or UnauthorizedAccessException or JsonException)
        {
            return Results.Problem("Could not read the checked planning documents.");
        }
    }

    private static async Task<IResult> DiffAsync(Guid taskId, int number, IFactoryTasks tasks, CancellationToken token)
    {
        var task = await tasks.GetAsync(taskId, token);
        var attempt = task?.Attempts.SingleOrDefault(a => a.Number == number);
        if (task?.CandidateRepository == null || attempt?.CommitSha == null || attempt.SinceSha == null)
            return Results.NotFound();
        // Full change for the current decision. Older attempts show their own contribution, even after a rebase.
        var from = attempt == task.Attempts.Last() ? task.BaseSha! : attempt.SinceSha;
        try
        {
            LocalRepository.RequireCommitId(from);
            LocalRepository.RequireCommitId(attempt.CommitSha);
            var diff = await LocalRepository.GitAsync(task.CandidateRepository, token, "diff", "--no-ext-diff",
                "--no-textconv", "--no-color", from, attempt.CommitSha, "--");
            const int limit = 512 * 1024;
            return Results.Json(new { from, to = attempt.CommitSha, truncated = diff.Length > limit,
                patch = diff[..Math.Min(limit, diff.Length)] }, Json);
        }
        catch (Exception error) when (error is IOException or TimeoutException or UnauthorizedAccessException)
        {
            return Results.Problem("Could not read the recorded commits from the local candidate repository.");
        }
    }

    // Zero selects the initial project check. Only candidate reports have a durable digest.
    private static async Task<IResult> ChecksAsync(Guid taskId, int number, IFactoryTasks tasks, CancellationToken token)
    {
        var task = await tasks.GetAsync(taskId, token);
        var attempt = task?.Attempts.SingleOrDefault(a => a.Number == number);
        var path = number == 0 ? task?.BaselineEvidence : attempt?.EvidencePath;
        if (path == null)
            return Results.NotFound();
        try
        {
            var bytes = await File.ReadAllBytesAsync(path, token);
            if (attempt?.EvidenceSha256 is { } digest && Convert.ToHexString(SHA256.HashData(bytes)) != digest)
                return Results.Conflict(new { error = "Check evidence has changed. Its contents cannot be trusted." });
            using var file = JsonDocument.Parse(bytes);
            if (!file.RootElement.TryGetProperty("result", out var value) ||
                value.Deserialize<CheckResult>() is not { } result)
                throw new JsonException();
            return Results.Json(new { result.Verdict, result.Reason, result.Steps, result.Holdouts,
                result.ModifiedFiles, commitSha = file.RootElement.TryGetProperty("commitSha", out var sha)
                    ? sha.GetString() : attempt?.CommitSha }, Json);
        }
        catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException)
        {
            return Results.Problem("Check evidence is missing or unreadable.");
        }
    }
}
