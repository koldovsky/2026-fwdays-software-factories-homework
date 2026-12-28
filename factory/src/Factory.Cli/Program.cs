using System.Globalization;
using Factory;
using Factory.Agents;
using Factory.Bench;
using Factory.Checks;
using Factory.Config;
using Factory.Model;
using Factory.Security;
using Factory.Specs;
using Factory.Store;

return await Cli.RunAsync(args);

internal static class Cli
{
    private const string Usage = """
        Usage:
          factory submit "<request>" [--repo <path>] [--image <name>] [--force]
          factory submit --spec <file> [--repo <path>] [--image <name>] [--force]
          factory approve <run> [--sha <hash, or the commit at the change gate>] [--repin] [--repo <path>] [--image <name>]
          factory reject <run> --reason "<text>" [--repin] [--repo <path>] [--image <name>]
          factory answer <run> [--sha <question hash> "<answer>"] [--allow <locked or hidden file>]... [--repin] [--repo <path>] [--image <name>]
          factory cancel <run> [--reason "<text>"] [--repo <path>]
          factory resume <run> [--wait | --now] [--repin] [--repo <path>] [--image <name>]
          factory status [<run>] [--repo <path>]
          factory inspect <run> [--repo <path>]
          factory verify <run> [--repo <path>]
          factory check <run> [--repo <path>] [--image <name>]
          factory check --head <branch> [--base <commit>] [--spec <file>] [--red | --holdout | --tests-from <checks.json>] [--holdout-from <checks.json>] [--adr-commit <commit>] [--repo <path>] [--image <name>]
          factory survey [--base <commit>] [--repo <path>]
          factory risk <run> | --head <commit> [--base <commit>] [--spec <file>] [--repo <path>]
          factory conform [--repo <path>]
          factory bench check [<task>]... [--tasks <folder>] [--jobs <n>] [--repo <path>] [--image <name>]
          factory bench run [<task>]... [--config <folder>] [--repeat <n>] [--tasks <folder>] [--wait] [--repo <path>] [--image <name>]
          factory bench run --resume <benchmark> [--wait] [--image <name>]
          factory bench planted [<task>]... [--config <folder>] [--repeat <n>] [--tasks <folder>] [--wait] [--repo <path>] [--image <name>]
          factory bench compare <benchmark A> <benchmark B>

        check runs the deterministic checks again on a run's work commit. It does not change the run;
        its evidence goes to a folder under %LOCALAPPDATA%\factory\checks. --red runs the test writer's red
        check instead: only test projects changed, each criterion of the spec has a test, and the tests fail.
        --tests-from takes the checks.json of a red check, and holds the change to those tests (the kept check);
        check <run> does that by itself when the run has a test-writer step. --adr-commit names a commit whose
        files a human accepted, like an ADR: the red check allows them, and the adr check fails if they changed.
        check <run> does that by itself when the run has an accepted ADR.

        submit with a request starts the spec writer, and the run waits for you at the spec gate. When the
        request raises an architecture question, the spec writer drafts an ADR first, and the run waits for you
        at the ADR gate; after you approve the ADR, the factory commits it to the work branch and the spec
        writer writes the spec within it.
        approve without --sha shows the draft that waits (ADR, spec or review gate) and its hash; with --sha it approves it.
        reject sends the draft back to the spec writer with your reason. submit --spec <file> skips the spec
        writer: the validator checks your spec, and submitting it approves it.
        A run continues on the configs it was pinned to. When its sandbox changed, or its configs changed and it
        has no copy of them, approve and reject stop; --repin continues on the current ones and records it.

        When the checks fail and the fixer finds that no change its rules allow fixes them, for example because
        the approved spec breaks a rule of the repository, it changes nothing and asks you. The run waits at the
        fix gate. answer without --sha shows the question; with --sha and your answer, the fixer runs once more
        and follows the answer, and the checks run again. --allow lets the fixer change one of the test writer's
        locked files (repeat it for more); their tests must keep their names and pass. Or stop: cancel.

        After the checks pass, the reviewer reads the change, read-only. Its blocking findings go to the fixer,
        and the checks and the review run again, at most 2 rounds. When blocking findings remain, or the fixer
        changes nothing for them, the run waits at the review gate: approve shows the review; approve --sha
        accepts the change with those findings, reject --reason sends it to the fixer once more with your note.

        Risk: after the spec gate, fixed rules (risk/rules.json in the factory, plus the repository's own
        .factory/risk.json, which can only add) rate the spec, and the planner plans the change and can raise
        the level, never lower it. A high-risk plan waits for you: approve shows it, approve --sha starts the
        tests, reject --reason sends it back to the planner. After every passing checks run the rules rate the
        change itself. At the end a medium- or high-risk change waits at the change gate: approve shows the
        commit, its risk, checks and review; approve --sha <commit> approves exactly that commit; reject
        --reason sends it to the fixer with your note, and the checks, the review and the gate run again.
        A low-risk change needs no approval. High risk also raises the implementer's effort one level and adds
        a second reviewer on another model; low risk lowers the effort one level.
        risk rates a run's work commit, or any commit against a base, with the current rules, and changes
        nothing: to see what the rules say, or to try a rule in .factory/risk.json before you commit it.

        submit stops when an earlier run on the repository had the same request (case and spacing are
        ignored). --force starts a new run anyway, but not while the earlier run is still running.

        <run> is a run id or a unique prefix of one. --repo defaults to the current folder.
        Claude Code auth: set CLAUDE_CODE_OAUTH_TOKEN (from 'claude setup-token') before submit.
        """;

    public static async Task<int> RunAsync(string[] args)
    {
        if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
        {
            Console.WriteLine(Usage);
            return args.Length == 0 ? 2 : 0;
        }
        try
        {
            var options = Options.Parse(args[1..]);
            return args[0] switch
            {
                "submit" => await SubmitAsync(options),
                "approve" => await ApproveAsync(options),
                "resume" => await ResumeAsync(options),
                "reject" => await RejectAsync(options),
                "answer" => await AnswerAsync(options),
                "cancel" => await CancelAsync(options),
                "status" => await StatusAsync(options),
                "inspect" => await InspectAsync(options),
                "verify" => await VerifyAsync(options),
                "check" => await CheckAsync(options),
                "survey" => await SurveyAsync(options),
                "conform" => await ConformAsync(options),
                "bench" => await BenchAsync(options),
                "risk" => await RiskAsync(options),
                _ => UsageError($"Unknown command '{args[0]}'."),
            };
        }
        catch (UsageException ex)
        {
            return UsageError(ex.Message);
        }
        catch (FactoryException ex)
        {
            Console.Error.WriteLine($"error: {ex.Message}");
            return 1;
        }
    }

    private static int UsageError(string message)
    {
        Console.Error.WriteLine($"error: {message}\n");
        Console.Error.WriteLine(Usage);
        return 2;
    }

    private static async Task<RunStore> OpenStoreAsync(Options options) =>
        await RunStore.OpenAsync(await TargetRepo.OpenAsync(Path.GetFullPath(options.Repo)));

    private static async Task<int> SubmitAsync(Options options)
    {
        string request;
        if (options.Get("spec") is { } specFile)
        {
            if (!File.Exists(specFile))
            {
                throw new FactoryException($"Spec file '{specFile}' not found.");
            }
            request = await File.ReadAllTextAsync(specFile);
        }
        else
        {
            request = options.Positional.Count == 1
                ? options.Positional[0]
                : throw new UsageException("submit needs one request in quotes, or --spec <file>.");
        }

        using var store = await OpenStoreAsync(options);
        var orchestrator = NewOrchestrator(store, options);
        using var cts = CancelOnCtrlC();
        var run = options.Get("spec") is null
            ? await orchestrator.SubmitAsync(request, options.Has("force"), cts.Token)
            : await orchestrator.SubmitSpecAsync(request, options.Has("force"), cts.Token);
        return Report(store, run);
    }

    /// <summary>
    /// Continues a run paused at the usage limit, or takes over a run whose orchestrator stopped. With --wait it
    /// first sleeps until the limit resets.
    /// </summary>
    private static async Task<int> ResumeAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        var id = store.ResolveId(OneRun(options, "resume"));
        using var cts = CancelOnCtrlC();
        if (options.Has("wait") && store.Load(id) is { State: RunStates.PausedQuota, PausedUntil: { } until })
        {
            // A minute after the reset, so the first request does not race the limit's clock.
            var delay = until + TimeSpan.FromMinutes(1) - DateTimeOffset.UtcNow;
            if (delay > TimeSpan.Zero)
            {
                Console.WriteLine($"Waiting until {until.ToLocalTime().AddMinutes(1):yyyy-MM-dd HH:mm} for the usage limit to reset. Ctrl+C stops waiting; the run stays paused.");
                await Task.Delay(delay, cts.Token);
            }
        }
        var orchestrator = NewOrchestrator(store, options);
        var run = await orchestrator.ResumeAsync(id, options.Has("now") || options.Has("wait"), options.Has("repin"), cts.Token);
        return Report(store, run);
    }

    private static async Task<int> ApproveAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        var id = store.ResolveId(OneRun(options, "approve"));
        if (options.Get("sha") is not { } sha)
        {
            // Show what would be approved. The approval names this hash, so it binds to what the human read.
            var run = store.Load(id)!;
            var (gate, file, hash) = Orchestrator.WaitingDraft(run);
            var path = Path.Combine(store.RunDir(id), file);
            if (run.State != RunStates.WaitingForHuman || !File.Exists(path) || hash is null)
            {
                throw new FactoryException($"Run {id} is {run.State}; it does not wait for an approval.");
            }
            if (gate == Gates.Fix)
            {
                return ShowQuestion(store, run);
            }
            var what = gate switch { Gates.Adr => "ADR", Gates.Review => "Review gate", Gates.Plan => "Plan", Gates.Change => "Change gate", _ => "Spec" };
            Console.WriteLine(File.ReadAllText(path));
            Console.WriteLine("----");
            if (gate == Gates.Change)
            {
                Console.WriteLine($"{what} hash: {hash}");
                Console.WriteLine($"Approve:   factory approve {id} --sha {run.WorkCommit![..12]}   (exactly this commit)");
                Console.WriteLine($"Send back: factory reject {id} --reason \"<what to change>\"   (the fixer, then the checks, the review and this gate)");
                Console.WriteLine($"Stop:      factory cancel {id} --reason \"<why>\"");
                Console.WriteLine($"File:      {path}");
                return 0;
            }
            if (gate == Gates.Plan)
            {
                Console.WriteLine($"The run is high risk ({run.Risk?.Level}): the static rules on the spec say {run.Risk?.Spec}, the planner says {run.Risk?.Planner}.");
                Console.WriteLine($"The rules: {Path.Combine(store.RunDir(id), "risk", "spec.json")}");
                Console.WriteLine("When you approve the plan, the test writer starts. The implementer reads the plan after the tests are written.");
            }
            if (gate == Gates.Review)
            {
                Console.WriteLine($"{what} hash: {hash}");
                Console.WriteLine($"Accept:    factory approve {id} --sha {hash["sha256:".Length..][..12]}   (the change goes on with these findings)");
                Console.WriteLine($"Send back: factory reject {id} --reason \"<what the fixer must do>\"   (one more fix, then the checks and the review)");
                Console.WriteLine($"Stop:      factory cancel {id} --reason \"<why>\"");
                Console.WriteLine($"File:      {path}");
                return 0;
            }
            if (gate == Gates.Adr)
            {
                Console.WriteLine("This is an architecture decision. When you approve it, the factory commits it to the work branch,");
                Console.WriteLine("and the spec writer then writes the spec within it. The spec waits for your approval too.");
            }
            Console.WriteLine($"{what} hash: {hash}");
            Console.WriteLine($"Approve:   factory approve {id} --sha {hash["sha256:".Length..][..12]}");
            Console.WriteLine($"Reject:    factory reject {id} --reason \"<what to change>\"");
            Console.WriteLine($"File:      {path}");
            return 0;
        }
        var orchestrator = NewOrchestrator(store, options);
        using var cts = CancelOnCtrlC();
        return Report(store, await orchestrator.ApproveAsync(id, sha, options.Has("repin"), cts.Token));
    }

    /// <summary>Shows the fixer's question that waits, or answers it: the answer binds to the question's hash.</summary>
    private static async Task<int> AnswerAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        if (options.Positional.Count == 0)
        {
            throw new UsageException("answer needs a run id.");
        }
        var id = store.ResolveId(options.Positional[0]);
        if (options.Get("sha") is not { } sha)
        {
            if (options.Positional.Count > 1 || options.GetAll("allow").Count > 0)
            {
                throw new UsageException("answer needs --sha <question hash> with the answer, so the answer binds to the question you read.");
            }
            return ShowQuestion(store, store.Load(id) ?? throw new FactoryException($"Run '{id}' not found."));
        }
        var answer = options.Positional.Count == 2
            ? options.Positional[1]
            : throw new UsageException("answer needs the run id and one answer in quotes: factory answer <run> --sha <hash> \"<answer>\"");
        var orchestrator = NewOrchestrator(store, options);
        using var cts = CancelOnCtrlC();
        return Report(store, await orchestrator.AnswerAsync(id, sha, answer, options.GetAll("allow"), options.Has("repin"), cts.Token));
    }

    private static int ShowQuestion(RunStore store, RunRecord run)
    {
        var (gate, file, hash) = Orchestrator.WaitingDraft(run);
        var path = Path.Combine(store.RunDir(run.Id), file.Replace('/', Path.DirectorySeparatorChar));
        if (run.State != RunStates.WaitingForHuman || gate != Gates.Fix || hash is null || !File.Exists(path))
        {
            throw new FactoryException(run.State == RunStates.WaitingForHuman
                ? Orchestrator.WaitingMessage(run)
                : $"Run {run.Id} is {run.State}; it does not wait for an answer.");
        }
        Console.WriteLine(File.ReadAllText(path));
        PrintHiddenTests(store, run);
        Console.WriteLine("----");
        Console.WriteLine("The fixer made no change and asks you. Your answer goes to the fixer, which runs once more and follows it;");
        Console.WriteLine("then the checks run again. The answer is recorded in the run, next to the approved spec.");
        Console.WriteLine($"Question hash: {hash}");
        Console.WriteLine($"Answer:    factory answer {run.Id} --sha {hash["sha256:".Length..][..12]} \"<your answer>\" [--allow <locked or hidden file>]...");
        Console.WriteLine($"Stop:      factory cancel {run.Id} --reason \"<why>\"");
        Console.WriteLine($"File:      {path}");
        return 0;
    }

    /// <summary>The hidden test files that --allow drops. Only the terminal shows them: question.md is evidence that quotes the fixer, and names no hidden file.</summary>
    private static void PrintHiddenTests(RunStore store, RunRecord run)
    {
        var attempt = run.Steps.Where(s => s.Holdout).SelectMany(s => s.Attempts).LastOrDefault(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
        if (attempt is null || FactoryJson.Read<ChecksReport>(Path.Combine(store.RunDir(run.Id), attempt.Folder, "checks.json")).Red is not { } hidden)
        {
            return;
        }
        var released = Orchestrator.Released(run);
        Console.WriteLine("## The hidden test files (only you see this list)");
        Console.WriteLine();
        Console.WriteLine($"Your answer can drop some of them, with --allow <file>: their tests no longer run. They are on {run.HoldoutBranch}.");
        Console.WriteLine();
        foreach (var f in hidden.Files)
        {
            Console.WriteLine($"- {f.Path}{(released?.Contains(f.Path) == true ? " (already dropped)" : "")}");
        }
        Console.WriteLine();
    }

    private static async Task<int> RejectAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        var id = store.ResolveId(OneRun(options, "reject"));
        var reason = options.Get("reason") ?? throw new UsageException("reject needs --reason \"<what to change>\".");
        var orchestrator = NewOrchestrator(store, options);
        using var cts = CancelOnCtrlC();
        return Report(store, await orchestrator.RejectAsync(id, reason, options.Has("repin"), cts.Token));
    }

    private static async Task<int> CancelAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        var id = store.ResolveId(OneRun(options, "cancel"));
        var run = await NewOrchestrator(store, options).CancelAsync(id, options.Get("reason"));
        Console.WriteLine($"Run {run.Id}: {run.State}. {run.Outcome}");
        return 0;
    }

    private static string OneRun(Options options, string command) =>
        options.Positional.Count == 1 ? options.Positional[0] : throw new UsageException($"{command} needs one run id.");

    private static Orchestrator NewOrchestrator(RunStore store, Options options)
    {
        var docker = Docker(options);
        var redactor = Redactor.FromEnvironment();
        var progress = new SyncProgress(line => Console.WriteLine($"{DateTime.Now:HH:mm:ss}  {line}"));
        return new Orchestrator(store, ConfigCatalog.LoadDefault(), new DockerClaudeRunner(docker), redactor, progress, new DotnetChecks(docker, redactor));
    }

    private static CancellationTokenSource CancelOnCtrlC()
    {
        var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            if (!cts.IsCancellationRequested)
            {
                e.Cancel = true;
                Console.Error.WriteLine("Stopping the run. Press Ctrl+C again to quit at once.");
                cts.Cancel();
            }
        };
        return cts;
    }

    private static int Report(RunStore store, RunRecord run)
    {
        Console.WriteLine();
        Console.WriteLine($"Run {run.Id}: {run.State}. {run.Outcome}");
        Console.WriteLine($"Folder: {store.RunDir(run.Id)}");
        if (run.State == RunStates.WaitingForHuman)
        {
            var (gate, _, _) = Orchestrator.WaitingDraft(run);
            var what = gate switch { Gates.Fix => "the fixer's question", Gates.Adr => "the ADR", Gates.Review => "the review", Gates.Plan => "the plan", Gates.Change => "the change", _ => "the spec" };
            Console.WriteLine($"Read {what}: {Orchestrator.ReadCommand(run, gate)}");
            return 0;
        }
        if (run.State == RunStates.PausedQuota)
        {
            var when = run.PausedUntil is { } at ? $"after {at.ToLocalTime():yyyy-MM-dd HH:mm}" : "after the usage limit resets";
            Console.WriteLine($"Continue it {when}: factory resume {run.Id}   (or wait for the reset and resume: factory resume {run.Id} --wait)");
            return 2;
        }
        Console.WriteLine($"Inspect: factory inspect {run.Id}");
        return run.State == RunStates.Succeeded ? 0 : 1;
    }

    private static DockerOptions Docker(Options options) => new() { Image = options.Get("image") ?? DockerOptions.DefaultImage };

    /// <summary>Prints the stack survey of a commit: what submit records at the start of a run, with its suggestions.</summary>
    private static async Task<int> SurveyAsync(Options options)
    {
        var repo = await TargetRepo.OpenAsync(Path.GetFullPath(options.Repo));
        var commit = await Git.RunAsync(repo.Root, "rev-parse", options.Get("base") ?? "HEAD");
        var stack = ConfigCatalog.LoadDefault().Stack("dotnet");
        var s = await StackSurvey.ReadAsync(repo.Root, commit, stack);
        Console.WriteLine($"Stack survey of {repo.Name} at {Short(commit)}");
        Console.WriteLine($"  SDK:        global.json {s.Sdk.Requested ?? "(none)"}{(s.Sdk.RollForward is null ? "" : $", rollForward {s.Sdk.RollForward}")}; sandbox {s.Sdk.Sandbox}: {(s.Sdk.Compatible ? "compatible" : "NOT compatible")}");
        Console.WriteLine($"  dotnet test: {s.TestRunner}");
        Console.WriteLine($"  projects:   {s.ProjectCount}, of which {s.TestProjects.Count} test projects");
        Console.WriteLine($"  format:     .editorconfig {(s.EditorConfig ? "yes" : "no")}; central package versions {(s.CentralPackageManagement ? "yes" : "no")}");
        Console.WriteLine($"  analyzers:  {(s.Analyzers.Count == 0 ? "none found" : string.Join(", ", s.Analyzers))}");
        foreach (var g in s.TestProjects.GroupBy(p => (p.Framework, p.Platform, p.Results, p.Coverage)).OrderByDescending(g => g.Count()))
        {
            Console.WriteLine($"  tests:      {g.Count(),3} x {g.Key.Framework} on {g.Key.Platform}, results by {g.Key.Results}, coverage {g.Key.Coverage ?? "none"}");
        }
        Console.WriteLine();
        if (s.Policy == TestPolicy.Off)
        {
            Console.WriteLine("Test policy: off.");
        }
        else if (s.Violations.Count == 0)
        {
            Console.WriteLine($"Test policy ({s.Policy}): {(s.TestProjects.Count == 1 ? "the test project follows it" : $"all {s.TestProjects.Count} test projects follow it")}.");
        }
        else
        {
            Console.WriteLine($"Test policy ({s.Policy}): {s.Violations.Count} of {s.TestProjects.Count} test projects break it. The policy: {TestPolicy.Describe(s.TestRunner)}.");
            foreach (var v in s.Violations)
            {
                Console.WriteLine($"  {v}");
            }
            if (s.Violations.Any(v => v.Fixable))
            {
                Console.WriteLine($"  To have the factory add the missing packages: factory conform --repo \"{repo.Root}\"");
            }
        }
        Console.WriteLine();
        Console.WriteLine(s.Suggestions.Count == 0 ? "No suggestions." : "Suggestions:");
        foreach (var suggestion in s.Suggestions)
        {
            Console.WriteLine($"  - [{suggestion.Id}] {suggestion.Text}");
        }
        return 0;
    }

    /// <summary>
    /// Rates a change with the current static risk rules and prints the rating. It changes nothing. The repository's
    /// own rules come from .factory/risk.json at the base commit, as in a run, or from the working tree with --head
    /// when the file is not committed yet.
    /// </summary>
    private static async Task<int> RiskAsync(Options options)
    {
        TargetRepo repo;
        string baseCommit, headCommit;
        string? spec = null;
        var hasAdr = false;
        RunStore? store = null;
        try
        {
            if (options.Get("head") is { } head)
            {
                if (options.Positional.Count != 0)
                {
                    throw new UsageException("risk takes a run id or --head <commit>, not both.");
                }
                repo = await TargetRepo.OpenAsync(Path.GetFullPath(options.Repo));
                headCommit = await Git.RunAsync(repo.Root, "rev-parse", "--verify", $"{head}^{{commit}}");
                baseCommit = options.Get("base") is { } b
                    ? await Git.RunAsync(repo.Root, "rev-parse", "--verify", $"{b}^{{commit}}")
                    : await Git.RunAsync(repo.Root, "merge-base", "HEAD", headCommit);
            }
            else
            {
                if (options.Positional.Count != 1)
                {
                    throw new UsageException("risk needs one run id, or --head <commit>.");
                }
                store = await OpenStoreAsync(options);
                var run = store.Load(store.ResolveId(options.Positional[0]))!;
                repo = store.Repo;
                baseCommit = run.Pins.BaseCommit;
                headCommit = run.WorkCommit ?? throw new FactoryException($"Run {run.Id} has no work commit to rate.");
                hasAdr = run.Adr is not null;
                var specPath = Path.Combine(store.RunDir(run.Id), "spec.md");
                spec = File.Exists(specPath) ? File.ReadAllText(specPath) : null;
            }
            if (options.Get("spec") is { } specFile)
            {
                spec = File.ReadAllText(specFile);
            }

            var rules = ConfigCatalog.LoadDefault().Risk();
            var repoRules = (await Git.ReadFilesAsync(repo.Root, baseCommit, [Orchestrator.RepoRiskFile])).GetValueOrDefault(Orchestrator.RepoRiskFile);
            var fromTree = false;
            if (repoRules is null && options.Get("head") is not null && File.Exists(Path.Combine(repo.Root, Orchestrator.RepoRiskFile)))
            {
                repoRules = File.ReadAllText(Path.Combine(repo.Root, Orchestrator.RepoRiskFile));
                fromTree = true;
            }
            if (repoRules is not null)
            {
                rules.AddRepo(repoRules);
            }
            var change = await Factory.Risk.RiskChange.ReadAsync(repo.Root, baseCommit, headCommit, rules.Low.TextOnlyCode);
            var rated = Factory.Risk.RiskRater.RateChange(rules, change, hasAdr, headCommit);

            Console.WriteLine($"Rules: risk/rules.json v{rules.Version} ({Short(rules.Hash)}){(rules.Repo is null ? "" : $", and {Orchestrator.RepoRiskFile} ({Short(rules.Repo.Hash)}{(fromTree ? ", from the working tree" : "")})")}");
            Console.WriteLine();
            Console.WriteLine($"Change {headCommit[..12]} against {baseCommit[..12]}: {rated.Level}, {rated.Lines} changed lines in {rated.Files} files");
            PrintMatches(rated);
            if (spec is not null)
            {
                var specRated = Factory.Risk.RiskRater.RateSpec(rules, spec, hasAdr);
                Console.WriteLine();
                Console.WriteLine($"Spec: {specRated.Level}");
                PrintMatches(specRated);
            }
            return 0;
        }
        finally
        {
            store?.Dispose();
        }

        static void PrintMatches(Factory.Risk.RiskAssessment rated)
        {
            if (rated.Matches.Count == 0)
            {
                Console.WriteLine($"  {rated.LowReason ?? "no rule matches"}");
            }
            foreach (var m in rated.Matches)
            {
                Console.WriteLine($"  {m.Rule} ({m.Level}): {m.What}");
                foreach (var e in m.Evidence)
                {
                    Console.WriteLine($"    {e}");
                }
                if (m.Count > m.Evidence.Count)
                {
                    Console.WriteLine($"    … {m.Count - m.Evidence.Count} more");
                }
            }
        }
    }

    /// <summary>bench check: do the grading tests of the benchmark's tasks tell a good solution from a wrong one? No agent runs.</summary>
    private static async Task<int> BenchAsync(Options options)
    {
        if (options.Positional.FirstOrDefault() is "run" or "planted")
        {
            return await BenchRunAsync(options);
        }
        if (options.Positional.FirstOrDefault() == "compare")
        {
            if (options.Positional.Count != 3)
            {
                throw new UsageException("bench compare takes two benchmark ids.");
            }
            var root = Path.Combine(FactoryPaths.Home, "bench");
            var (a, b) = (BenchRunner.Load(root, options.Positional[1]), BenchRunner.Load(root, options.Positional[2]));
            Console.WriteLine(BenchCompare.Render(a, b, BenchCompare.ChangedFiles(Path.Combine(root, a.Id, "config"), Path.Combine(root, b.Id, "config"))));
            return 0;
        }
        if (options.Positional.FirstOrDefault() != "check")
        {
            throw new UsageException("bench needs a command: check, run, planted or compare.");
        }
        var jobs = 3;
        if (options.Get("jobs") is { } n && (!int.TryParse(n, NumberStyles.None, CultureInfo.InvariantCulture, out jobs) || jobs < 1))
        {
            throw new UsageException("--jobs takes a number, 1 or more.");
        }
        var tasks = BenchTask.LoadAll(BenchTasks(options));
        var names = options.Positional.Skip(1).ToList();
        if (names.Except(tasks.Select(t => t.Name)).ToList() is { Count: > 0 } unknown)
        {
            throw new UsageException($"No benchmark task {string.Join(", ", unknown)}. The tasks: {string.Join(", ", tasks.Select(t => t.Name))}");
        }
        var repo = await TargetRepo.OpenAsync(Path.GetFullPath(options.Repo));
        var docker = Docker(options);
        docker.Cpus = "2";
        docker.Memory = "2g";
        var evidence = Path.Combine(FactoryPaths.Home, "bench", "check-" + DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture));
        using var cts = CancelOnCtrlC();
        var checks = await BenchChecks.RunAsync(new Grader(docker), repo, [.. tasks.Where(t => names.Count == 0 || names.Contains(t.Name))], evidence, jobs, new BenchProgress(), cts.Token);
        var wrong = checks.Count(c => !c.Ok);
        Console.WriteLine();
        Console.WriteLine(wrong == 0
            ? $"The grading tests are good: {checks.Count} of {checks.Count} states judged as they must be."
            : $"{wrong} of {checks.Count} states judged wrongly.");
        Console.WriteLine($"Evidence: {evidence}");
        return wrong == 0 ? 0 : 1;
    }

    /// <summary>--tasks, or the factory's own tasks: bench/healthchecks in the current folder or the nearest one above it.</summary>
    private static string BenchTasks(Options options)
    {
        if (options.Get("tasks") is { } tasks)
        {
            return Path.GetFullPath(tasks);
        }
        for (var dir = Directory.GetCurrentDirectory(); dir is not null; dir = Path.GetDirectoryName(dir))
        {
            if (Path.Combine(dir, "bench", "healthchecks") is var found && Directory.Exists(found))
            {
                return found;
            }
        }
        throw new UsageException("No bench/healthchecks folder here or above. Start in the factory's repository, or give --tasks <folder>.");
    }

    /// <summary>bench run: the factory on the benchmark's tasks, with real agents. bench planted: only the reviewers are agents, and they judge known changes. Both use the subscription.</summary>
    private static async Task<int> BenchRunAsync(Options options)
    {
        var repeat = 1;
        if (options.Get("repeat") is { } n && (!int.TryParse(n, NumberStyles.None, CultureInfo.InvariantCulture, out repeat) || repeat < 1))
        {
            throw new UsageException("--repeat takes a number, 1 or more.");
        }
        var root = Path.Combine(FactoryPaths.Home, "bench");
        var docker = Docker(options);
        var graderDocker = Docker(options);
        (graderDocker.Cpus, graderDocker.Memory) = ("2", "2g"); // as in bench check, which proved the grading tests
        var redactor = Redactor.FromEnvironment();
        var progress = new SyncProgress(line => Console.WriteLine($"{DateTime.Now:HH:mm:ss}  {line}"));
        var runner = new BenchRunner(root, new DockerClaudeRunner(docker), new DotnetChecks(docker, redactor), new Grader(graderDocker), redactor, progress);
        using var cts = CancelOnCtrlC();
        BenchRecord record;
        if (options.Get("resume") is { } id)
        {
            if (options.Positional.Count > 1 || options.Get("config") is not null || options.Get("tasks") is not null || options.Get("repeat") is not null)
            {
                throw new UsageException("--resume continues a benchmark as it started: it takes no tasks, --config, --tasks or --repeat.");
            }
            record = runner.Load(id);
        }
        else
        {
            record = await runner.CreateAsync(
                await TargetRepo.OpenAsync(Path.GetFullPath(options.Repo)),
                Path.GetFullPath(options.Get("config") ?? ConfigCatalog.LoadDefault().Root),
                BenchTasks(options),
                [.. options.Positional.Skip(1)], repeat, cts.Token, planted: options.Positional[0] == "planted");
        }
        Console.WriteLine($"Benchmark {record.Id}: {record.Entries.Count} runs");
        while (true)
        {
            try
            {
                await runner.RunAsync(record, cts.Token);
            }
            catch (OperationCanceledException)
            {
                Console.WriteLine($"Stopped. The task that ran starts again: factory bench run --resume {record.Id}");
                return 1;
            }
            if (!options.Has("wait") || record.Entries.FirstOrDefault(e => e.State == BenchStates.Paused) is not { PausedUntil: { } until })
            {
                break;
            }
            until = until.AddMinutes(1);
            Console.WriteLine($"Waiting until {until.ToLocalTime():yyyy-MM-dd HH:mm} for the usage limit to reset. Ctrl+C stops waiting; the benchmark stays paused.");
            if (until - DateTimeOffset.UtcNow is { Ticks: > 0 } delay)
            {
                try
                {
                    await Task.Delay(delay, cts.Token);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
        Console.WriteLine();
        Console.WriteLine(record.Summary());
        Console.WriteLine($"Folder: {Path.Combine(root, record.Id)}");
        if (record.Entries.All(e => e.State == BenchStates.Done))
        {
            return 0;
        }
        Console.WriteLine($"Continue it: factory bench run --resume {record.Id}{(record.Entries.Any(e => e.State == BenchStates.Paused) ? " --wait" : "")}");
        return 2;
    }

    private sealed class BenchProgress : IProgress<BenchCheck>
    {
        public void Report(BenchCheck value)
        {
            lock (this)
            {
                Console.WriteLine($"{DateTime.Now:HH:mm:ss}  {(value.Ok ? "ok   " : "WRONG")}  {value.Task,-20} {value.Variant,-28} {value.Result.Summary}");
                foreach (var p in value.Result.Problems.Take(value.Ok ? 2 : 8))
                {
                    Console.WriteLine($"                 {FirstLine(p, 170)}");
                }
            }
        }
    }

    /// <summary>Starts the run that adds the packages the test policy needs. Running this command approves its spec.</summary>
    private static async Task<int> ConformAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        var orchestrator = NewOrchestrator(store, options);
        using var cts = CancelOnCtrlC();
        return Report(store, await orchestrator.ConformAsync(cts.Token));
    }

    private static async Task<int> CheckAsync(Options options)
    {
        var stamp = DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
        var stack = ConfigCatalog.LoadDefault().Stack(
            ConfigCatalog.LoadDefault().Pipeline("default").Steps.Select(s => s.Checks).OfType<string>().FirstOrDefault() ?? "dotnet");
        string label, baseBranch, baseCommit, headBranch, headCommit;
        IReadOnlyList<AcceptanceCriterion>? criteria = null;
        RedReport? red = null;
        RedReport? hidden = null;
        DecidedFiles? decided = null;
        IReadOnlySet<string>? released = null;
        TargetRepo repo;
        if (options.Get("head") is { } head)
        {
            // Any branch against a base commit, with no run: for trying a stack pack on a repository.
            if (options.Positional.Count != 0)
            {
                throw new UsageException("check takes a run id or --head <branch>, not both.");
            }
            repo = await TargetRepo.OpenAsync(Path.GetFullPath(options.Repo));
            headBranch = head;
            headCommit = await Git.RunAsync(repo.Root, "rev-parse", "--verify", $"refs/heads/{head}^{{commit}}");
            baseCommit = options.Get("base") is { } b
                ? await Git.RunAsync(repo.Root, "rev-parse", "--verify", $"{b}^{{commit}}")
                : await Git.RunAsync(repo.Root, "merge-base", "HEAD", headCommit);
            // The head branch holds the base commit too, so the base workspace can be cloned from it.
            baseBranch = head;
            label = new string([.. head.Select(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.' ? c : '-')]);
            if (options.Get("tests-from") is { } redFile)
            {
                red = FactoryJson.Read<ChecksReport>(Path.GetFullPath(redFile)).Red
                    ?? throw new UsageException($"{redFile} is not the report of a red check.");
            }
            if (options.Get("holdout-from") is { } hiddenFile)
            {
                // The report of a holdout red check (--holdout): its hidden tests run on the head commit.
                hidden = FactoryJson.Read<ChecksReport>(Path.GetFullPath(hiddenFile)).Red
                    ?? throw new UsageException($"{hiddenFile} is not the report of a holdout red check.");
            }
            if (options.Get("adr-commit") is { } adrCommit)
            {
                // The files of one commit, as a human accepted them: what an ADR commit is in a run.
                var sha = await Git.RunAsync(repo.Root, "rev-parse", "--verify", $"{adrCommit}^{{commit}}");
                var files = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var path in (await Git.RunAsync(repo.Root, "diff-tree", "--no-commit-id", "--name-only", "-r", "-z", sha)).Split('\0', StringSplitOptions.RemoveEmptyEntries))
                {
                    files[path] = await Git.RunAsync(repo.Root, "rev-parse", $"{sha}:{path}");
                }
                decided = new DecidedFiles(sha, files);
            }
            if (options.Get("spec") is { } specFile)
            {
                var spec = SpecDocument.Parse(File.ReadAllText(specFile));
                criteria = spec.IsValid ? spec.Criteria : throw new UsageException($"The spec is not valid: {spec.Errors[0]}");
            }
        }
        else
        {
            if (options.Positional.Count != 1)
            {
                throw new UsageException("check needs one run id, or --head <branch>.");
            }
            using var store = await OpenStoreAsync(options);
            var run = store.Load(store.ResolveId(options.Positional[0]))!;
            repo = store.Repo;
            (label, baseBranch, baseCommit, headBranch) = (run.Id, run.Pins.BaseBranch, run.Pins.BaseCommit, run.WorkBranch);
            headCommit = run.WorkCommit ?? throw new FactoryException($"Run {run.Id} has no work commit to check.");
            var redAttempt = run.Steps.Where(s => s.Red is not null && !s.Holdout).SelectMany(s => s.Attempts).LastOrDefault(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
            red = redAttempt is null ? null : FactoryJson.Read<ChecksReport>(Path.Combine(store.RunDir(run.Id), redAttempt.Folder, "checks.json")).Red;
            var specPath = Path.Combine(store.RunDir(run.Id), "spec.md");
            criteria = File.Exists(specPath) ? SpecDocument.Parse(File.ReadAllText(specPath)).Criteria : null;
            decided = run.Adr is { } adr ? new DecidedFiles(adr.Commit, adr.Files) : null;
            released = Orchestrator.Released(run);
            var hiddenAttempt = run.Steps.Where(s => s.Holdout).SelectMany(s => s.Attempts).LastOrDefault(a => a.State == StepStates.Succeeded && a.ReportHash is not null);
            hidden = hiddenAttempt is null ? null : FactoryJson.Read<ChecksReport>(Path.Combine(store.RunDir(run.Id), hiddenAttempt.Folder, "checks.json")).Red;
        }
        var evidence = Path.Combine(FactoryPaths.Home, "checks", $"{label}-{stamp}");
        Directory.CreateDirectory(evidence);

        // --holdout judges a holdout writer's commit against --base, the test writer's commit.
        var mode = options.Has("red") ? ChecksModes.Red : options.Has("holdout") ? ChecksModes.Holdout : ChecksModes.Full;
        var request = new ChecksRequest(repo, stack, baseBranch, baseCommit, headBranch, headCommit, evidence, $"check-{label}-{stamp}", Criteria: criteria,
            Mode: mode, Protected: mode == ChecksModes.Full ? red : null, Decided: decided, Released: released,
            Holdout: mode == ChecksModes.Full ? hidden : null, HoldoutDir: Path.Combine(evidence, "holdout"));
        var progress = new SyncProgress(line => Console.WriteLine($"{DateTime.Now:HH:mm:ss}  {line}"));
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };
        var report = await new DotnetChecks(Docker(options), Redactor.FromEnvironment()).RunAsync(request, progress, cts.Token);
        FactoryJson.Write(Path.Combine(evidence, "checks.json"), report);

        Console.WriteLine();
        Console.WriteLine($"Checks on {Short(report.HeadCommit)} against base {Short(report.BaseCommit)}: {report.State}. {report.Outcome}");
        foreach (var check in report.Checks)
        {
            Console.WriteLine($"  {check.Name,-8} {check.State,-8} {check.Summary}");
            foreach (var project in check.Projects.Where(p => p.State != ProjectStates.Passed || p.Detail is not null))
            {
                Console.WriteLine($"           {project.State,-15} {project.Project}{(project.Detail is null ? "" : $": {project.Detail}")}");
            }
            foreach (var f in check.Findings.Where(f => f.IsNew).Take(10))
            {
                Console.WriteLine($"           new: {f.File}{(f.Line is null ? "" : $":{f.Line}")} {f.Rule} {FirstLine(f.Message, 140)}");
            }
        }
        if (request.Mode != ChecksModes.Full)
        {
            if (report.Red is { } judged)
            {
                PrintRed(judged);
            }
        }
        else
        {
            if (report.Holdout is { } h)
            {
                Console.WriteLine($"  hidden   {h.Summary}{string.Concat(h.Criteria.Select(c => $"; {c.Id}: {c.Passed} pass, {c.Failed} fail"))} (holdout/holdout.json)");
            }
            PrintAudit(report.Audit);
            PrintCoverage(report.Coverage);
            PrintProof(report.Proof);
            PrintCriteria(report.Criteria);
        }
        Console.WriteLine($"Evidence: {evidence}");
        return report.State == CheckStates.Passed ? 0 : 1;
    }

    private static void PrintAudit(AuditReport a)
    {
        Console.WriteLine($"  audit    {a.Summary}");
        foreach (var v in a.Found.DistinctBy(v => (v.Package, v.Id)).Take(10))
        {
            var isNew = a.New.Any(n => n.Package == v.Package && n.Id == v.Id) ? "new: " : "";
            Console.WriteLine($"           {isNew}{v.Package} {v.Version}{(v.Transitive ? " (transitive)" : "")}: {v.Severity} {v.Id}");
        }
    }

    private static void PrintRed(RedReport red)
    {
        Console.WriteLine($"  red      {red.Summary}");
        foreach (var t in red.Tests.Take(10))
        {
            Console.WriteLine($"           fails now: {t.Test}  ({FirstLine(t.Message ?? "failed", 90)})");
        }
        foreach (var p in red.NeedTheChange)
        {
            Console.WriteLine($"           needs code that does not exist yet: {p}");
        }
        foreach (var c in red.Criteria)
        {
            var tests = c.Tests.Count > 0 ? string.Join(", ", c.Tests) : c.Existing is { } e ? $"existing test {e}" : "no test";
            Console.WriteLine($"           {c.Id,-6} {tests}");
        }
    }

    private static void PrintCriteria(List<CriterionTrace> criteria)
    {
        if (criteria.Count == 0)
        {
            return;
        }
        Console.WriteLine($"  criteria {Traceability.Summary(criteria)}");
        foreach (var t in criteria)
        {
            var passed = t.Tests.Count(x => x.Outcome == "Passed");
            var tests = t.Tests.Count == 0 ? "no test" : $"{passed} of {t.Tests.Count} tests pass; without the change {Traceability.WithoutTheChange(t)}";
            var named = t.Tests.Any(x => x.Link == "named") ? $" (named: {string.Join(", ", t.Tests.Where(x => x.Link == "named").Select(x => x.Test.Split(" [")[0].Split('.')[^2]).Distinct())})" : "";
            Console.WriteLine($"           {t.Id,-6} {t.State,-9} {tests}{named}");
        }
    }

    private static void PrintProof(ProofReport p)
    {
        Console.WriteLine($"  proof    {p.Summary}");
        foreach (var t in p.Tests.Take(10))
        {
            Console.WriteLine($"           fails without the change: {t.Test}  ({FirstLine(t.Message ?? "failed", 90)})");
        }
        if (p.Tests.Count > 10)
        {
            Console.WriteLine($"           and {p.Tests.Count - 10} more");
        }
        foreach (var project in p.NeedTheChange)
        {
            Console.WriteLine($"           does not build without the change: {project}");
        }
    }

    private static void PrintCoverage(CoverageReport c)
    {
        Console.WriteLine($"  coverage {c.Summary}");
        foreach (var f in c.Files)
        {
            Console.WriteLine($"           {f.Covered,4}/{f.Lines,-4} {f.Path}{(f.Uncovered.Count == 0 ? "" : $"  not run: lines {string.Join(", ", f.Uncovered)}")}");
        }
        foreach (var f in c.NoData)
        {
            Console.WriteLine($"           no data   {f}");
        }
        if (c.Unmeasured.Count > 0)
        {
            Console.WriteLine($"           without coverage: {string.Join(", ", c.Unmeasured)}");
        }
    }

    private static async Task<int> StatusAsync(Options options)
    {
        using var store = await OpenStoreAsync(options);
        if (options.Positional.Count == 1)
        {
            var run = store.Load(store.ResolveId(options.Positional[0]))!;
            var step = run.CurrentStep;
            Console.WriteLine($"{run.Id}  {DisplayState(store, run)}");
            Console.WriteLine($"  step:    {(step is null ? "-" : $"{step.Name} ({step.State}, attempt {step.Attempts.Count})")}");
            Console.WriteLine($"  waits:   {WaitsFor(store, run)}");
            Console.WriteLine($"  request: {FirstLine(run.Request, 100)}");
            return 0;
        }

        var runs = store.ListRuns()
            .OrderBy(r => r.State == RunStates.WaitingForHuman ? 0 : 1)
            .ThenByDescending(r => r.CreatedAt)
            .ToList();
        if (runs.Count == 0)
        {
            Console.WriteLine("No runs yet.");
            return 0;
        }
        Console.WriteLine($"{"RUN",-22} {"STATE",-28} {"STEP",-18} {"AGE",-6} REQUEST");
        foreach (var run in runs)
        {
            var step = run.CurrentStep;
            var stepText = step is null ? "-" : $"{step.Name}#{Math.Max(step.Attempts.Count, 1)}";
            Console.WriteLine($"{run.Id,-22} {DisplayState(store, run),-28} {stepText,-18} {Age(run.CreatedAt),-6} {FirstLine(run.Request, 60)}");
        }
        return 0;
    }

    private static async Task<int> InspectAsync(Options options)
    {
        if (options.Positional.Count != 1)
        {
            throw new UsageException("inspect needs one run id.");
        }
        using var store = await OpenStoreAsync(options);
        var run = store.Load(store.ResolveId(options.Positional[0]))!;
        var p = run.Pins;

        Console.WriteLine($"Run {run.Id}: {DisplayState(store, run)}");
        if (run.Outcome is not null)
        {
            Console.WriteLine($"  outcome:   {run.Outcome}");
        }
        Console.WriteLine($"  request:   {FirstLine(run.Request, 100)}");
        Console.WriteLine($"  hash:      {run.RequestHash}");
        if (run.SpecHash is not null)
        {
            Console.WriteLine($"  spec:      spec.md ({Short(run.SpecHash)})");
        }
        if (run.Risk is { } risk)
        {
            var change = risk.Change is null ? "" : $", change at {Short(risk.ChangeCommit)}: {risk.Change}";
            Console.WriteLine($"  risk:      {risk.Level} (spec rules: {risk.Spec}, planner: {risk.Planner ?? "-"}{change})");
        }
        if (run.PlanHash is not null)
        {
            Console.WriteLine($"  plan:      plan.md ({Short(run.PlanHash)}){(run.PlanGated ? ", gated (high risk)" : "")}");
        }
        if (run.StackSurveyHash is not null && File.Exists(Path.Combine(store.RunDir(run.Id), "stack.json")))
        {
            var survey = FactoryJson.Read<StackSurvey>(Path.Combine(store.RunDir(run.Id), "stack.json"));
            Console.WriteLine($"  stack:     stack.json ({Short(run.StackSurveyHash)}), {survey.TestProjects.Count} test projects, {survey.Suggestions.Count} suggestions");
            foreach (var suggestion in survey.Suggestions)
            {
                Console.WriteLine($"  suggest:   [{suggestion.Id}] {FirstLine(suggestion.Text, 110)}");
            }
        }
        foreach (var d in run.Decisions)
        {
            Console.WriteLine($"  decision:  {d.Gate} {d.Decision} by {d.By} at {d.At.ToLocalTime():yyyy-MM-dd HH:mm} on {Short(d.Hash)}{(d.Commit is null ? "" : $" (commit {Short(d.Commit)})")}{(d.Reason is null ? "" : $": {FirstLine(d.Reason, 80)}")}");
        }
        Console.WriteLine($"  base:      {p.BaseBranch} @ {Short(p.BaseCommit)}");
        Console.WriteLine($"  work:      {run.WorkBranch} @ {(run.WorkCommit is null ? "-" : Short(run.WorkCommit))}");
        if (run.HoldoutBranch is not null)
        {
            Console.WriteLine($"  hidden:    {run.HoldoutBranch} @ {(run.HoldoutCommit is null ? "-" : Short(run.HoldoutCommit))} (the hidden tests; no agent after the holdout writer sees them)");
        }
        Console.WriteLine($"  created:   {run.CreatedAt.ToLocalTime():yyyy-MM-dd HH:mm:ss}   updated: {run.UpdatedAt.ToLocalTime():yyyy-MM-dd HH:mm:ss}");
        Console.WriteLine();
        Console.WriteLine("Pins");
        Console.WriteLine($"  orchestrator {p.OrchestratorVersion}, pipeline {p.Pipeline} v{p.PipelineVersion} ({Short(p.PipelineHash)})");
        Console.WriteLine($"  sandbox {p.SandboxImage} ({Short(p.SandboxImageId)}), Claude Code {p.ClaudeCodeVersion ?? "unknown"}");
        foreach (var (role, pin) in p.Agents)
        {
            Console.WriteLine($"  agent {role} v{pin.Version}: {pin.Model}, effort {pin.Effort} ({Short(pin.ConfigHash)})");
        }
        Console.WriteLine();
        Console.WriteLine("Steps");
        foreach (var step in run.Steps)
        {
            Console.WriteLine($"  {step.Index:D2} {step.Name,-12} {step.State}");
            foreach (var a in step.Attempts)
            {
                var duration = a.EndedAt is { } end ? Duration(end - a.StartedAt) : "running";
                var overrides = string.Join(", ", new[] { a.Model, a.Effort is null ? null : $"effort {a.Effort}" }.OfType<string>());
                var evidence = step.Checks is null
                    ? $"{a.Agent ?? step.Agent}{(overrides.Length == 0 ? "" : $" ({overrides})")}: {a.EventCount} events, exit {a.ExitCode?.ToString(CultureInfo.InvariantCulture) ?? "-"}"
                    : $"{step.Checks} checks on {Short(a.Commit)}{(a.Risk is null ? "" : $", risk {a.Risk}")}{HiddenOf(store, run, a)}";
                Console.WriteLine($"     attempt {a.Number}  {a.State,-10} {duration,-8} {evidence}  {a.Outcome}");
                Console.WriteLine($"                {a.Folder}/");
            }
        }
        var u = run.Usage;
        Console.WriteLine();
        Console.WriteLine($"Usage: {u.Turns} turns, {u.InputTokens:N0} in / {u.OutputTokens:N0} out tokens, cache read {u.CacheReadTokens:N0}, {u.CostUsd:0.####} USD at API price");
        Console.WriteLine();
        Console.WriteLine("Timeline");
        foreach (var h in run.History)
        {
            var data = string.Join(", ", h.Data.Where(kv => !kv.Key.EndsWith("Hash", StringComparison.Ordinal)).Select(kv => $"{kv.Key}={FirstLine(kv.Value, 50)}"));
            Console.WriteLine($"  #{h.Seq,-3} {h.At}  {h.Type,-16} {data}");
        }
        Console.WriteLine();
        Console.WriteLine($"Folder: {store.RunDir(run.Id)} (branch {RunStore.Branch})");
        return 0;
    }

    /// <summary>The hidden tests' result of a checks attempt, from its checks.json.</summary>
    private static string HiddenOf(RunStore store, RunRecord run, AttemptRecord a)
    {
        var path = Path.Combine(store.RunDir(run.Id), a.Folder, "checks.json");
        return a.ReportHash is not null && File.Exists(path) && FactoryJson.Read<ChecksReport>(path).Holdout is { } hidden
            ? $", hidden tests: {hidden.Summary}"
            : "";
    }

    private static async Task<int> VerifyAsync(Options options)
    {
        if (options.Positional.Count != 1)
        {
            throw new UsageException("verify needs one run id.");
        }
        using var store = await OpenStoreAsync(options);
        var id = store.ResolveId(options.Positional[0]);
        var problems = RunVerifier.Verify(store.RunDir(id), store.Load(id)!);
        if (problems.Count == 0)
        {
            Console.WriteLine($"Run {id}: history chain, event logs, check reports and spec are intact.");
            return 0;
        }
        foreach (var problem in problems)
        {
            Console.WriteLine($"FAIL  {problem}");
        }
        return 1;
    }

    private static string DisplayState(RunStore store, RunRecord run)
    {
        if (RunStates.IsFinal(run.State) || run.State == RunStates.WaitingForHuman)
        {
            return run.State;
        }
        if (run.State == RunStates.PausedQuota)
        {
            return run.PausedUntil is { } at ? $"{run.State} (until {at.ToLocalTime():MM-dd HH:mm})" : run.State;
        }
        var lease = store.LoadLock(run.Id);
        return lease is not null && !lease.IsLive(DateTimeOffset.UtcNow) ? $"{run.State} (lease expired)" : run.State;
    }

    private static string WaitsFor(RunStore store, RunRecord run) => run.State switch
    {
        RunStates.Queued or RunStates.Running when store.LoadLock(run.Id) is { } lease && !lease.IsLive(DateTimeOffset.UtcNow) =>
            $"nobody: its orchestrator stopped. Take it over: factory resume {run.Id}",
        RunStates.Queued => "the orchestrator",
        RunStates.Running => "the agent",
        RunStates.WaitingForHuman => Orchestrator.WaitingDraft(run) switch
        {
            (Gates.Fix, _, _) => $"your answer to the fixer's question: factory answer {run.Id}",
            (Gates.Review, _, _) => $"your decision on the review: factory approve {run.Id}",
            (Gates.Adr, _, _) => $"your decision on the ADR: factory approve {run.Id}",
            (Gates.Plan, _, _) => $"your decision on the high-risk plan: factory approve {run.Id}",
            (Gates.Change, _, _) => $"your approval of commit {run.WorkCommit?[..12]}: factory approve {run.Id}",
            _ => $"your decision on the spec: factory approve {run.Id}",
        },
        RunStates.PausedQuota => $"the usage limit to reset{(run.PausedUntil is { } at ? $" at {at.ToLocalTime():yyyy-MM-dd HH:mm}" : "")}: factory resume {run.Id}",
        _ => "nothing",
    };

    private static string Age(DateTimeOffset at)
    {
        var age = DateTimeOffset.UtcNow - at;
        return age.TotalMinutes < 1 ? "now"
            : age.TotalHours < 1 ? $"{(int)age.TotalMinutes}m"
            : age.TotalDays < 1 ? $"{(int)age.TotalHours}h"
            : $"{(int)age.TotalDays}d";
    }

    private static string Duration(TimeSpan d) =>
        d.TotalHours >= 1 ? $"{(int)d.TotalHours}h{d.Minutes:D2}m" : d.TotalMinutes >= 1 ? $"{(int)d.TotalMinutes}m{d.Seconds:D2}s" : $"{d.TotalSeconds:0.0}s";

    private static string Short(string? hash) =>
        hash is null ? "-" : hash.StartsWith("sha256:", StringComparison.Ordinal) ? hash[..19] : hash.Length > 10 ? hash[..10] : hash;

    private static string FirstLine(string text, int max)
    {
        var line = text.Trim().Split('\n', 2)[0].Trim();
        return line.Length > max ? line[..(max - 1)] + "…" : line;
    }
}

internal sealed class UsageException(string message) : Exception(message);

/// <summary>Reports on the calling thread, so progress lines stay in order.</summary>
internal sealed class SyncProgress(Action<string> report) : IProgress<string>
{
    public void Report(string value) => report(value);
}

internal sealed class Options
{
    private readonly Dictionary<string, string> _named = new(StringComparer.Ordinal);
    private readonly HashSet<string> _flags = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<string>> _lists = new(StringComparer.Ordinal);

    public List<string> Positional { get; } = [];
    public string Repo => Get("repo") ?? Directory.GetCurrentDirectory();

    public string? Get(string name) => _named.TryGetValue(name, out var v) ? v : null;

    public bool Has(string flag) => _flags.Contains(flag);

    /// <summary>Every value of an option that can repeat, such as --allow.</summary>
    public IReadOnlyList<string> GetAll(string name) => _lists.TryGetValue(name, out var v) ? v : [];

    public static Options Parse(string[] args)
    {
        var o = new Options();
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i].StartsWith("--", StringComparison.Ordinal))
            {
                var name = args[i][2..];
                if (name is "force" or "repin" or "now" or "wait" or "red" or "holdout")
                {
                    o._flags.Add(name);
                    continue;
                }
                if (name is not ("repo" or "spec" or "image" or "head" or "base" or "sha" or "reason" or "tests-from" or "holdout-from" or "adr-commit" or "allow" or "tasks" or "jobs" or "config" or "repeat" or "resume"))
                {
                    throw new UsageException($"Unknown option '{args[i]}'.");
                }
                if (i + 1 >= args.Length)
                {
                    throw new UsageException($"Option '{args[i]}' needs a value.");
                }
                if (name == "allow")
                {
                    (o._lists.TryGetValue(name, out var list) ? list : o._lists[name] = []).Add(args[++i]);
                    continue;
                }
                o._named[name] = args[++i];
            }
            else
            {
                o.Positional.Add(args[i]);
            }
        }
        return o;
    }
}
