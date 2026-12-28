using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

// Behaves like Claude Code or Codex, without a model. The task on standard input is a script with one
// step per line, and each step is reported as a tool call, its result included. A step starting with "first:"
// runs only on a task's first attempt, one starting with "retry:" only when the factory tells of an earlier one,
// one starting with "merged:" only when the factory names a commit to merge.
// A setup task's assignment starts with the factory's own brief, so its script is the owner's notes.
// Like a real agent it keeps its conversation in its home folder, here the steps still to do, and takes them up
// again when resumed. A wait that was cut off is not repeated.
internal static class ScriptedAgent
{
    // As the CLIs word them. Codex uses a typographic apostrophe.
    private const string ClaudeLimit = "You've hit your session limit · resets 3pm";
    private const string CodexLimit = "You\u2019ve hit your usage limit. Visit https://chatgpt.com/settings/usage " +
        "to purchase more credits or try again at 3:05 PM.";

    public static async Task<int> RunAsync(string[] args)
    {
        // For assertions on how it was launched. Values of secrets are never written.
        await Console.Error.WriteLineAsync("args " + JsonSerializer.Serialize(args));
        await Console.Error.WriteLineAsync("environment " + JsonSerializer.Serialize(
            Environment.GetEnvironmentVariables().Keys.Cast<string>().Order()));

        var codex = args[0] == "exec";
        var resumed = Value(args, "--resume");
        var session = resumed ?? Value(args, "--session-id");
        if (codex)
        {
            Emit(new { type = "thread.started", thread_id = Guid.NewGuid() });
            Emit(new { type = "turn.started" });
        }
        else Emit(new
        {
            type = "system", subtype = "init", session_id = session, model = Value(args, "--model"),
            mcp_servers = Array.Empty<object>(), plugins = Array.Empty<object>()
        });

        // Claude Code reads UTF-8, whatever the console's code page is.
        using var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
        var assignment = await input.ReadToEndAsync();
        await Console.Error.WriteLineAsync("assignment " + JsonSerializer.Serialize(assignment));
        // Only on Linux, where the home is the task's own or the test container's.
        var memory = OperatingSystem.IsLinux() && !codex && Environment.GetEnvironmentVariable("HOME") is { } home
            ? Path.Combine(home, ".standin", session!) : null;
        if (resumed != null)
        {
            if (memory == null || !File.Exists(memory))
            {
                Emit(Result(session, "error_during_execution", true, "No conversation found.", 0));
                return 1;
            }
            assignment = await File.ReadAllTextAsync(memory);
        }
        // What the factory appends for a later attempt is not part of the script.
        var sections = assignment.Split("## Earlier attempts", 2);
        var retry = sections.Length > 1;

        // A recorded response belongs to the test harness, outside both agents' clones and prompts.
        var replay = Path.GetFullPath("../../../replay");
        var shared = File.Exists(Path.Combine(replay, "shared-criterion"));
        if (assignment.StartsWith("Act as the project architect.", StringComparison.Ordinal))
        {
            var list = assignment.Contains("Write factory-tasks.json in this format:");
            var file = list ? "factory-tasks.json" : "factory-spec.json";
            var scripted = Path.Combine(replay, retry ? "retry-" + file : file);
            var content = list ? """
                {"tasks":[
                  {"id":"T1","title":"Create the skeleton","instructions":"Set up the project and checks.","dependsOn":[],"criteria":[],"complexity":"Low","risk":"Low"},
                  {"id":"T2","title":"Convert text","instructions":"Convert each word separately.","dependsOn":["T1"],"criteria":["C1"],"complexity":"Medium","risk":"Low"}
                ]}
                """ : """
                {"requirements":[
                  {"id":"R1","text":"Convert mistyped words.","criteria":[{"id":"C1","text":"Keep correctly typed words unchanged."}]}
                ]}
                """;
            if (assignment.Contains(CounterReplay.Description))
                content = CounterReplay.Document(list, shared);
            else if (File.Exists(scripted))
                content = await File.ReadAllTextAsync(scripted);
            else if (retry)
                content = content.Replace("Convert each word separately.", "Convert each word and test mixed input.")
                    .Replace("Keep correctly typed words unchanged.", "Keep correctly typed words and spaces unchanged.");
            // Where the brief names a default model, a scripted architect rejects it for the risky tasks.
            if (list && assignment.Contains("default development model") && !content.Contains("defaultModel"))
                content = Verdicts(content);
            await File.WriteAllTextAsync(file, content);
            if (File.Exists(Path.Combine(replay, "extra-code")) && !retry)
                await File.WriteAllTextAsync("extra.txt", "out of scope");
            else if (retry && File.Exists("extra.txt"))
                File.Delete("extra.txt");
            Git("add", "--all");
            Git("commit", "--quiet", "--message", "Draft " + file);
            Finish("Drafted " + file, 1);
            return 0;
        }
        if (assignment.StartsWith("Rate the coding task below.", StringComparison.Ordinal))
        {
            if (assignment.Contains("slow rating"))
                await Task.Delay(6000);
            Finish(assignment.Contains("invalid rating") ? "{}" : JsonSerializer.Serialize(new
            {
                rating = "Low",
                reviewReason = assignment.Contains("needs eyes") ? "Check the visual result." : ""
            }), 1);
            return 0;
        }
        if (assignment.StartsWith("Review the checked commit", StringComparison.Ordinal))
        {
            // Judge what the reviewer can actually see in its checkout, independently of the prompt.
            if (Value(args, "--model") == "offline-quota")
            {
                Finish(codex ? CodexLimit : ClaudeLimit, 1, error: true);
                return 1;
            }
            if (Value(args, "--model") == "offline-unavailable")
                return 3;
            if (File.Exists("slow-review.txt"))
                await Task.Delay(6000);
            // Held once the named file is in the checkout, so that only a combined commit waits for the test.
            if (File.Exists("hold-review.txt") && File.Exists((await File.ReadAllTextAsync("hold-review.txt")).Trim()))
                while (!File.Exists(Path.Combine(replay, "review")))
                    await Task.Delay(100);
            var extra = File.Exists("unrequested.txt");
            var reply = File.Exists("invalid-review.txt") ? "{}" : JsonSerializer.Serialize(new
            {
                summary = extra ? "Unexpected scope." : "Within scope.",
                comments = extra
                    ? new[] { new { blocking = true, text = "Remove the unrequested file." },
                        new { blocking = false, text = "Consider a clearer name." } }
                    : [new { blocking = false, text = "Consider a clearer name." }]
            });
            Finish(reply, 1);
            return 0;
        }
        if (assignment.StartsWith("Draft private acceptance tests", StringComparison.Ordinal))
        {
            var reply = assignment.Contains("C1 · Add one per click.") ? CounterReplay.Draft(shared) :
                await File.ReadAllTextAsync(Path.Combine(replay, "draft.json"));
            Finish(reply, 1);
            return 0;
        }
        var answer = Path.Combine(replay, "answer");
        var planned = assignment.StartsWith("Implement only the assigned task", StringComparison.Ordinal);
        if (!planned && Directory.Exists(answer) && File.Exists(Path.Combine(replay, "draft.json")))
        {
            foreach (var path in Directory.EnumerateFiles(answer, "*", SearchOption.AllDirectories))
            {
                var target = Path.GetRelativePath(answer, path);
                Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(target))!);
                File.Copy(path, target, overwrite: true);
            }
            Git("add", "--all");
            Git("commit", "--quiet", "--message", "Replay recorded answer");
            Finish("Replayed.", 1);
            return 0;
        }

        var script = sections[0].Split("## Notes from the owner") is [_, var notes] ? notes : sections[0];
        if (planned)
        {
            var key = Regex.Match(assignment, @"\n([a-zA-Z0-9_-]+) · ").Groups[1].Value;
            script = CounterReplay.Script(key);
        }

        var turns = 0;
        var steps = script.Split('\n');
        for (var index = 0; index < steps.Length; index++)
        {
            var line = steps[index].Trim();
            if (memory != null)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(memory)!);
                var left = steps.Skip(line.StartsWith("wait ", StringComparison.Ordinal) ? index + 1 : index);
                await File.WriteAllTextAsync(memory, string.Join('\n', left));
            }
            if (line.StartsWith(retry ? "retry:" : "first:", StringComparison.Ordinal))
                line = line[6..];
            else if (line.StartsWith("first:", StringComparison.Ordinal) || line.StartsWith("retry:", StringComparison.Ordinal))
                continue;
            var named = Regex.Match(assignment, "git merge ([0-9a-f]{40,64})");
            if (line.StartsWith("merged:", StringComparison.Ordinal))
                line = named.Success ? line[7..] : "";
            if (string.IsNullOrWhiteSpace(line))
                continue;
            var parts = line.Trim().Split(' ', 2);
            var (step, value) = (parts[0], parts.Length > 1 ? parts[1] : "");
            turns++;
            if (codex)
                Emit(new { type = "item.started", item = new { type = "command_execution", command = line } });
            else Emit(new
            {
                type = "assistant",
                message = new { content = new[] { new { type = "tool_use", name = step, input = new { command = value } } } }
            });
            switch (step)
            {
                case "write":
                    var file = value.Split(' ', 2);
                    await File.AppendAllTextAsync(file[0], (file.Length > 1 ? file[1] : "") + "\n");
                    break;
                case "requirement":
                    break; // Public text that accompanies a scripted coding assignment.
                case "probe":
                    // What a curious program in this task could reach.
                    await File.AppendAllTextAsync("probe.txt", $"{value} {await ProbeAsync(value)}\n");
                    break;
                case "whoami":
                    await File.AppendAllTextAsync("probe.txt", $"user {Environment.UserName}\n");
                    break;
                case "commit":
                    Git("add", "--all");
                    Git("commit", "--quiet", "--message", value);
                    break;
                case "merge":
                    // The commit the factory names, if it names one. Its side wins where both changed a line.
                    if (named.Success)
                        Git("merge", "--quiet", "--no-edit", "-X", "theirs", named.Groups[1].Value);
                    break;
                case "stash":
                    Git("stash", "push", "--quiet", "--include-untracked");
                    break;
                case "git":
                    Git(value.Split(' '));
                    break;
                case "wait":
                    await Task.Delay(int.Parse(value));
                    break;
                case "spawn":
                    // A program that outlives this step, like a dev server a real agent starts.
                    var start = new ProcessStartInfo(Environment.ProcessPath!, ["--sleep", "60000"]);
                    if (value == "detached" && OperatingSystem.IsLinux())
                        start = new("setsid", [Environment.ProcessPath!, "--sleep", "60000"]);
                    start.UseShellExecute = false;
                    using (var child = Process.Start(start)!)
                        await Console.Error.WriteLineAsync($"child {child.Id}");
                    break;
                case "large":
                    Emit(new { type = "user", message = new { content = new string('x', int.Parse(value)) } });
                    break;
                case "gate":
                    while (!File.Exists(Path.Combine(replay, value)))
                        await Task.Delay(100);
                    break;
                case "quota":
                    if (!codex && int.TryParse(value, out var seconds))
                        Emit(new { type = "rate_limit_event", rate_limit_info = new { status = "rejected",
                            resetsAt = DateTimeOffset.UtcNow.AddSeconds(seconds).ToUnixTimeSeconds() } });
                    Finish(codex ? CodexLimit : ClaudeLimit, turns, error: true);
                    return 1;
                case "crash":
                    return 3;
                case "fail":
                    Finish("API Error: scripted", turns, error: true);
                    return 1;
                default:
                    throw new InvalidOperationException($"Unknown step '{step}'.");
            }
            if (!codex)
                Emit(new { type = "user", message = new { content = new[] { new { type = "tool_result", content = "ok" } } } });
        }
        Finish("Done.", turns);
        return 0;

        void Finish(string message, int count, bool error = false)
        {
            if (!codex)
                Emit(Result(session, "success", error, message, count));
            else if (error)
                Emit(new { type = "turn.failed", error = new { message } });
            else
            {
                Emit(new { type = "item.completed", item = new { type = "agent_message", text = message } });
                Emit(new { type = "turn.completed", usage = new { input_tokens = 60, cached_input_tokens = 30, output_tokens = 40 } });
            }
        }
    }

    private static string Verdicts(string content)
    {
        var list = JsonNode.Parse(content)!;
        foreach (var task in list["tasks"]!.AsArray())
        {
            var risky = (string?)task!["risk"] == "High";
            task["defaultModel"] = risky ? "Reject" : "Accept";
            task["modelReason"] = risky ? "A mistake here is costly." : "A routine change.";
        }
        return list.ToJsonString();
    }

    private static async Task<string> ProbeAsync(string target)
    {
        try
        {
            if (target.StartsWith("http", StringComparison.Ordinal))
            {
                using var client = new HttpClient();
                using var response = await client.GetAsync(target);
                return response.StatusCode == System.Net.HttpStatusCode.Unauthorized ? "refused" : "opened";
            }
            // A folder is opened by listing it and a file by reading it.
            try
            {
                _ = Directory.GetFileSystemEntries(target);
            }
            catch (IOException) when (File.Exists(target))
            {
                _ = await File.ReadAllBytesAsync(target);
            }
            return "opened";
        }
        catch (UnauthorizedAccessException)
        {
            return "refused";
        }
        catch (IOException)
        {
            return "missing";
        }
    }

    private static object Result(string? session, string subtype, bool error, string result, int turns) => new
    {
        type = "result", subtype, is_error = error, result, session_id = session, num_turns = turns,
        total_cost_usd = 0.0123m,
        usage = new { input_tokens = 10, cache_creation_input_tokens = 20, cache_read_input_tokens = 30, output_tokens = 40 }
    };

    private static void Emit(object record)
    {
        Console.WriteLine(JsonSerializer.Serialize(record));
        Console.Out.Flush();
    }

    private static string? Value(string[] args, string name)
    {
        var index = Array.IndexOf(args, name);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
    }

    private static void Git(params string[] arguments)
    {
        using var process = Process.Start(new ProcessStartInfo("git", arguments) { UseShellExecute = false })!;
        process.WaitForExit();
        if (process.ExitCode != 0)
            throw new InvalidOperationException($"git {arguments[0]} failed.");
    }
}
