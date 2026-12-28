using System.Globalization;
using System.Text.Json;
using Factory.Agents;
using Factory.Store;
using Factory.Util;

namespace Factory.Tests;

/// <summary>A throwaway git repository with one commit on main.</summary>
public sealed class TempRepo : IAsyncLifetime
{
    public string Root { get; } = Path.Combine(Path.GetTempPath(), "factory-tests", Guid.NewGuid().ToString("N")[..12]);

    public async ValueTask InitializeAsync()
    {
        Directory.CreateDirectory(Root);
        await Git.RunAsync(Root, "init", "--quiet", "--initial-branch=main");
        File.WriteAllText(Path.Combine(Root, "README.md"), "# Sample\n");
        await Git.RunAsync(Root, "add", "README.md");
        await Git.RunAsync(Root, "commit", "--quiet", "-m", "initial");
    }

    public Task<string> GitAsync(params string[] args) => Git.RunAsync(Root, args);

    public ValueTask DisposeAsync()
    {
        try
        {
            FileUtil.DeleteDirectory(Root);
        }
        catch (IOException)
        {
            // Best effort on Windows; the temp folder is cleaned later.
        }
        return ValueTask.CompletedTask;
    }
}

/// <summary>Stands in for the Docker checks: returns a fixed verdict and records what it was asked to check.</summary>
/// <summary>Gives the states in order, one for each checks run; the last state repeats.</summary>
public sealed class FakeChecks(params string[] states) : Factory.Checks.IChecksRunner
{
    public List<Factory.Checks.ChecksRequest> Requests { get; } = [];

    public List<Factory.Checks.ChecksRequest> RedRequests { get; } = [];

    /// <summary>When set, a failed full check fails on the guard instead: a suppression in this file.</summary>
    public string? GuardFile { get; init; }

    /// <summary>The verdicts of the red checks, one per call, in order; passed when the list runs out.</summary>
    public string[] RedStates { get; init; } = [];

    /// <summary>The verdicts of the hidden tests in the full checks, one per call; passed when the list runs out.</summary>
    public string[] HoldoutStates { get; init; } = [];

    public const string HiddenFile = "tests/HelloHoldoutTests.cs";

    private int _holdout;

    private int _red;

    public Task<Factory.Checks.ChecksReport> RunAsync(Factory.Checks.ChecksRequest request, IProgress<string>? progress, CancellationToken ct)
    {
        if (request.Mode != Factory.Checks.ChecksModes.Full)
        {
            var hidden = request.Mode == Factory.Checks.ChecksModes.Holdout;
            RedRequests.Add(request);
            var red = _red < RedStates.Length ? RedStates[_red] : Factory.Checks.CheckStates.Passed;
            _red++;
            var redCheck = new Factory.Checks.CheckResult { Name = "red", State = red, Summary = red };
            if (red == Factory.Checks.CheckStates.Failed)
            {
                redCheck.AddFinding(new Factory.Checks.Finding("criterion", "AC-1 has no test. Write a test that checks it, with AC1 in its name."));
            }
            return Task.FromResult(new Factory.Checks.ChecksReport
            {
                Stack = request.Stack.Name,
                BaseCommit = request.BaseCommit,
                HeadCommit = request.HeadCommit,
                State = red,
                Outcome = red == Factory.Checks.CheckStates.Passed ? "all checks passed" : "red failed: AC-1 has no test",
                Checks = [redCheck],
                Red = new Factory.Checks.RedReport
                {
                    State = red == Factory.Checks.CheckStates.Passed ? Factory.Checks.RedStates.Red : Factory.Checks.RedStates.NotRed,
                    Commit = request.HeadCommit,
                    Files = [new(hidden ? HiddenFile : "tests/HelloTests.cs", "0123456789abcdef0123456789abcdef01234567")],
                    Tests = [new("tests/Tests.csproj", hidden ? "Tests.HelloHoldoutTests.AC1_says_hello_twice [net10.0]" : "Tests.Hello.AC1_says_hello [net10.0]", "Assert.Equal() Failure")],
                },
            });
        }
        Requests.Add(request);
        var state = states.Length == 0 ? Factory.Checks.CheckStates.Passed : states[Math.Min(Requests.Count, states.Length) - 1];
        var failed = state == Factory.Checks.CheckStates.Failed;
        var build = new Factory.Checks.CheckResult { Name = "build", State = state, Summary = failed ? "1 failed" : "1 passed" };
        if (failed && GuardFile is { } guardFile)
        {
            var guard = new Factory.Checks.CheckResult { Name = "guard", State = state, Summary = "1 change weakens the checks" };
            guard.AddFinding(new Factory.Checks.Finding(Factory.Checks.Guard.Suppression, "Adds a `#pragma warning disable`, which hides compiler and analyzer findings.", guardFile, 15));
            return Task.FromResult(new Factory.Checks.ChecksReport
            {
                Stack = request.Stack.Name,
                BaseCommit = request.BaseCommit,
                HeadCommit = request.HeadCommit,
                State = state,
                Outcome = $"guard failed: {guardFile}:15: {Factory.Checks.Guard.Suppression}",
                Checks = [guard],
            });
        }
        if (failed)
        {
            build.AddFinding(new Factory.Checks.Finding("CS1002", "; expected", "src/A.cs", 3));
        }
        var report = new Factory.Checks.ChecksReport
        {
            Stack = request.Stack.Name,
            BaseCommit = request.BaseCommit,
            HeadCommit = request.HeadCommit,
            State = state,
            Outcome = failed ? "build failed: src/A.cs:3: CS1002 ; expected" : "all checks passed",
            Checks = [build],
        };
        if (request.Holdout is { } holdout && !failed)
        {
            // As the real check does: the evidence in the holdout folder, only the criterion and the message in the report.
            var hiddenState = _holdout < HoldoutStates.Length ? HoldoutStates[_holdout] : Factory.Checks.CheckStates.Passed;
            _holdout++;
            var hiddenFailed = hiddenState == Factory.Checks.CheckStates.Failed;
            Directory.CreateDirectory(request.HoldoutDir!);
            var evidence = Path.Combine(request.HoldoutDir!, "holdout.json");
            Factory.FactoryJson.Write(evidence, new Factory.Checks.HoldoutEvidence
            {
                HeadCommit = request.HeadCommit,
                HoldoutCommit = holdout.Commit!,
                Tests = [new("tests/Tests.csproj", holdout.Tests[0].Test, "AC-1", hiddenFailed ? "Failed" : "Passed", hiddenFailed ? $"Assert.Equal() Failure at {holdout.Files[0].Path}:12" : null)],
            });
            var check = new Factory.Checks.CheckResult { Name = "holdout", State = hiddenState, Summary = hiddenFailed ? "0 of 1 hidden tests pass" : "1 of 1 hidden tests pass" };
            if (hiddenFailed)
            {
                check.AddFinding(new Factory.Checks.Finding(Factory.Checks.Holdout.Rule, "A hidden test of AC-1 fails: Assert.Equal() Failure: Expected: hello hello, Actual: hello"));
                report.State = Factory.Checks.CheckStates.Failed;
                report.Outcome = "holdout failed: A hidden test of AC-1 fails";
            }
            report.Checks.Add(check);
            report.Holdout = new Factory.Checks.HoldoutReport
            {
                State = hiddenState,
                Summary = check.Summary,
                Criteria = [new("AC-1", hiddenFailed ? 0 : 1, hiddenFailed ? 1 : 0)],
                EvidenceHash = Factory.Hashing.Sha256File(evidence),
            };
        }
        return Task.FromResult(report);
    }
}

/// <summary>Stands in for Docker and Claude Code: plays a script against the sink and the workspace.</summary>
public sealed class FakeRunner(Func<AgentInvocation, IAgentEventSink, StepControl, Task<int>> script) : IAgentRunner
{
    public List<AgentInvocation> Invocations { get; } = [];

    public RuntimeInfo Runtime { get; set; } = new("fake-sandbox:test", "sha256:fakeimage", "9.9.9");

    /// <summary>When set, the runner has no credentials or sandbox, as in a shell without the token.</summary>
    public string? Unavailable { get; set; }

    public Task<RuntimeInfo> DescribeAsync(CancellationToken ct) =>
        Unavailable is null ? Task.FromResult(Runtime) : Task.FromException<RuntimeInfo>(new FactoryException(Unavailable));

    public async Task<AgentRunResult> RunAsync(AgentInvocation invocation, IAgentEventSink sink, StepControl control)
    {
        Invocations.Add(invocation);
        var started = DateTimeOffset.UtcNow;
        var exit = await script(invocation, sink, control);
        return new AgentRunResult(["fake", invocation.ContainerName], exit, started, DateTimeOffset.UtcNow);
    }

    public const string Init = """{"type":"system","subtype":"init","model":"claude-opus-5-6","claude_code_version":"9.9.9","tools":["Read","Edit"]}""";

    public static string Assistant(string text, long outputTokens = 10) =>
        """{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":""" + JsonSerializer.Serialize(text) +
        """}],"usage":{"input_tokens":100,"output_tokens":""" + outputTokens.ToString(CultureInfo.InvariantCulture) + "}}}";

    public const string ToolUse = """{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Write","input":{"file_path":"/workspace/hello.txt"}}],"usage":{"input_tokens":50,"output_tokens":5}}}""";

    public static string ResultWith(string text) =>
        """{"type":"result","subtype":"success","is_error":false,"result":""" + JsonSerializer.Serialize(text) +
        ""","num_turns":2,"duration_ms":1000,"total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5}}""";

    public const string Result = """{"type":"result","subtype":"success","is_error":false,"result":"I added hello.txt.","num_turns":3,"duration_ms":1234,"total_cost_usd":0.0421,"usage":{"input_tokens":150,"output_tokens":15,"cache_read_input_tokens":7,"cache_creation_input_tokens":3}}""";

    public const string Approves = "# Review\n\nVerdict: approve\n\n## Findings\n\n- None\n";

    public static string Plan(string risk = "low") =>
        $"# Plan\n\nRisk: {risk}\n\n## Reasons\n- A small change in one place, with tests.\n\n## Changes\n- `src/A.cs`: the fix.\n\n## Risks\n- None\n";

    /// <summary>
    /// For the read-only agents of the default pipeline: the reviewer changes nothing and ends with
    /// <paramref name="review"/>, an approving review by default; the planner ends with <paramref name="plan"/>, a
    /// low-risk plan by default. Returns false for the other roles, which the script then plays.
    /// </summary>
    public static async Task<bool> ReviewsAsync(AgentInvocation inv, IAgentEventSink sink, string review = Approves, string? plan = null)
    {
        if (inv.Agent.Role is not ("reviewer" or "planner"))
        {
            return false;
        }
        await sink.OnStdoutLineAsync(Init);
        await sink.OnStdoutLineAsync(ResultWith(inv.Agent.Role == "planner" ? plan ?? Plan() : review));
        return true;
    }

    /// <summary>A normal successful agent: it writes one file and reports a result.</summary>
    public static FakeRunner Succeeding(string fileName = "hello.txt", string content = "hello\n") => new(async (inv, sink, _) =>
    {
        await sink.OnStdoutLineAsync(Init);
        await sink.OnStdoutLineAsync(ToolUse);
        File.WriteAllText(Path.Combine(inv.WorkspaceDir, fileName), content);
        await sink.OnStdoutLineAsync(Assistant("Done."));
        await sink.OnStderrLineAsync("a warning on stderr");
        await sink.OnStdoutLineAsync(Result);
        return 0;
    });
}

/// <summary>A copy of the default configs with one more pipeline, "nospec": implement and checks, with no spec gate.</summary>
public static class TestCatalog
{
    private static readonly Lazy<string> Root = new(() =>
    {
        var from = Factory.Config.ConfigCatalog.LoadDefault().Root;
        var root = Path.Combine(Path.GetTempPath(), "factory-test-catalog-" + Guid.NewGuid().ToString("N"));
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(root, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target);
        }
        File.WriteAllText(Path.Combine(root, "pipelines", "nospec.json"), """
            {
              "name": "nospec",
              "version": 1,
              "steps": [
                { "name": "implement", "agent": "implementer" },
                { "name": "checks", "checks": "dotnet", "fix": { "agent": "fixer", "attempts": 2 } }
              ]
            }
            """);
        return root;
    });

    public static Factory.Config.ConfigCatalog NoSpec() => Factory.Config.ConfigCatalog.Load(Root.Value);

    private static readonly Lazy<string> NoRiskRoot = new(() =>
    {
        var from = Factory.Config.ConfigCatalog.LoadDefault().Root;
        var root = Path.Combine(Path.GetTempPath(), "factory-test-catalog-norisk-" + Guid.NewGuid().ToString("N"));
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var target = Path.Combine(root, Path.GetRelativePath(from, file));
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target);
        }
        File.WriteAllText(Path.Combine(root, "pipelines", "default.json"), """
            {
              "name": "default",
              "version": 6,
              "steps": [
                { "name": "spec", "agent": "spec-writer", "gate": "spec" },
                { "name": "tests", "agent": "test-writer", "red": "dotnet" },
                { "name": "implement", "agent": "implementer" },
                { "name": "checks", "checks": "dotnet", "fix": { "agent": "fixer", "attempts": 2 } },
                { "name": "review", "agent": "reviewer", "review": "checks", "fix": { "agent": "fixer", "attempts": 2 } }
              ]
            }
            """);
        return root;
    });

    /// <summary>
    /// The default configs, with the default pipeline as it was before the risk rating (version 6): no plan step and
    /// no change gate. The tests of the spec, ADR, fix and review gates run on it; the risk tests run on the real one.
    /// </summary>
    public static Factory.Config.ConfigCatalog NoRisk() => Factory.Config.ConfigCatalog.Load(NoRiskRoot.Value);
}

public static class Specs
{
    public const string Valid = """
        # SslHealthCheck stops on cancellation

        ## Problem
        `SslHealthCheck.CheckHealthAsync` does not pass its token to the TLS handshake.

        ## Scope
        - Pass the token to the handshake.

        ## Out of scope
        - None

        ## Acceptance criteria
        - **AC-1**: The token is cancelled during the handshake. Expected: the result has the failure status and an `OperationCanceledException`.
        - **AC-2**: The handshake succeeds.
          The token is not cancelled. Expected: status `Healthy`.

        ## Constraints
        - No public API change.

        ## Related work
        - None

        ## Open questions
        - None
        """;
}
