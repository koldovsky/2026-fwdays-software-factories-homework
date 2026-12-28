using System.Text.Json;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;

namespace Factory.Module.Execution.Features.Agents.Codex;

// One non-interactive turn. https://developers.openai.com/codex/noninteractive/
internal sealed class CodexAgent(AgentExecutables executables) : ICodingAgent
{
    public string Name => "codex";
    // Its runs are ephemeral, so no conversation is saved.
    public bool CanResume => false;

    private const string store = "cli_auth_credentials_store=\"file\"";

    public async Task<AgentLaunch> PrepareAsync(AgentAssignment assignment, CancellationToken token)
    {
        var executable = Executable();

        // Check the same credential store the clean exec configuration uses. Never log the status text
        // (it can identify the account), or enforce a login method by signing the owner out.
        var status = await ProjectCommand.ExecuteAsync(AppContext.BaseDirectory, executable,
            TimeSpan.FromSeconds(15), token, "login", "status", "-c", store);
        var environment = ProjectCommand.ToolEnvironment();
        var key = ApiKey(assignment.Billing, status, Environment.GetEnvironmentVariable("CODEX_API_KEY"));
        if (key != null)
            environment["CODEX_API_KEY"] = key;

        List<string> arguments =
        [
            "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
            "--disable", "hooks", "--disable", "apps", "--disable", "plugins",
            "--sandbox", "danger-full-access", "-c", store,
            "-c", "developer_instructions=" + JsonSerializer.Serialize(assignment.Instructions)
        ];
        if (assignment.Model != null)
            arguments.AddRange(["--model", assignment.Model]);
        if (assignment.Effort != null)
            arguments.AddRange(["--effort", assignment.Effort]);
        arguments.Add("-");
        return new(executable, arguments, environment, assignment.Task);
    }

    // The catalog the CLI itself chooses from. Models it hides from its own picker are left out.
    public async Task<IReadOnlyList<AgentModel>> ListModelsAsync(CancellationToken token)
    {
        var answer = await AgentQuery.RunAsync(new AgentLaunch(Executable(), ["debug", "models", "-c", store],
            ProjectCommand.ToolEnvironment(), ""), token);
        using var document = JsonDocument.Parse(answer);
        var models = Field(document.RootElement, "models");
        if (models.ValueKind != JsonValueKind.Array)
            throw new InvalidOperationException("Codex did not list its models.");
        return models.EnumerateArray()
            .Where(m => Text(m, "visibility") == "list" && Text(m, "slug") is { Length: > 0 })
            .Select(m => new AgentModel(Text(m, "slug")!, Text(m, "display_name") ?? Text(m, "slug")!))
            .ToArray();
    }

    private string Executable()
    {
        var executable = executables.Codex ?? FindExecutable();
        return executable != null && Path.IsPathFullyQualified(executable) && File.Exists(executable) ? executable
            : throw new FileNotFoundException("Set Factory__CodexExecutable to the absolute path of the Codex binary.");
    }

    private static string? FindExecutable()
    {
        var name = OperatingSystem.IsWindows() ? "codex.exe" : "codex";
        return (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator)
            .Where(Path.IsPathFullyQualified).Select(directory => Path.Combine(directory, name))
            .FirstOrDefault(File.Exists);
    }

    internal static string? ApiKey(AgentBilling billing, ProjectCommandResult status, string? key)
    {
        var lines = status.Output.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries);
        var hasKey = !string.IsNullOrWhiteSpace(key);
        // A key held for other projects is not passed on, so the subscription is what gets billed.
        if (billing == AgentBilling.Subscription && status.Succeeded && lines.Contains("Logged in using ChatGPT"))
            return null;
        if (billing == AgentBilling.ApiKey && hasKey && status.ExitCode == 1 && lines.Contains("Not logged in"))
            return key;
        throw new InvalidOperationException(billing == AgentBilling.Subscription
            ? "Codex needs a ChatGPT login for subscription billing."
            : "Codex API billing needs CODEX_API_KEY and a signed-out CLI profile.");
    }

    public AgentRecord? Read(ReadOnlyMemory<byte> line)
    {
        try
        {
            using var document = JsonDocument.Parse(line);
            var record = document.RootElement;
            var item = Field(record, "item");
            var usage = Field(record, "usage");
            return Text(record, "type") switch
            {
                "thread.started" => new() { SessionId = Text(record, "thread_id"), Model = Text(record, "model") },
                "item.started" when Text(item, "type") == "command_execution" =>
                    new() { Activity = Activity(Text(item, "command")) },
                "item.completed" when Text(item, "type") == "agent_message" =>
                    new() { Reply = Text(item, "text"), Activity = Activity(Text(item, "text")) },
                // Cached input is already included in input_tokens. No USD estimate is provided.
                "turn.completed" => new() { Result = new(true, null, null,
                    Tokens(usage, "input_tokens"), Tokens(usage, "output_tokens"), 1) },
                "turn.failed" => Failure(Field(record, "error")),
                // A stream error can be followed by a successful reconnect.
                "error" => new() { Activity = Activity(Text(record, "message")) },
                _ => null
            };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static readonly string[] Limits =
        ["You've hit your usage limit", "Your workspace is out of credits", "You hit your spend cap"];

    // A failed turn carries only its message. Codex writes it with a typographic apostrophe, and any reset time
    // in it is local text, so the owner confirms when the subscription is back.
    private static AgentRecord Failure(JsonElement error)
    {
        var message = Text(error, "message") ?? "Codex turn failed.";
        var plain = message.Replace('\u2019', '\'');
        var exhausted = Limits.Any(limit => plain.StartsWith(limit, StringComparison.Ordinal));
        return new()
        {
            Result = new(false, message, null, null, null, 1),
            Quota = exhausted ? new(null) : null
        };
    }

    private static JsonElement Field(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) ? value : default;

    private static string? Text(JsonElement element, string name) =>
        Field(element, name) is { ValueKind: JsonValueKind.String } value ? value.GetString() : null;

    private static long? Tokens(JsonElement usage, string name) =>
        Field(usage, name) is { ValueKind: JsonValueKind.Number } value && value.TryGetInt64(out var count)
            ? count : null;

    private static string[] Activity(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
            return [];
        return [(text.Length > 160 ? text[..160] + "..." : text).ReplaceLineEndings(" ")];
    }
}
