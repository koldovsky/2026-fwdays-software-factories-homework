using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using Factory.Agents;
using Factory.Security;
using Factory.Store;
using Factory.Util;
using Factory.Workspaces;

namespace Factory.Checks;

/// <summary>
/// The .NET stack pack: restore, format and analyzers, secret scan, build, tests, in that order.
/// The first check that fails stops the gate (principle 3.2).
/// <para>
/// The checks cover the projects the change touches and every project that depends on them, and they
/// judge only what the change did. Format findings count on changed lines only; the secret scan reads
/// only the new commits. When a project fails to restore, build or pass its tests, the same project runs
/// on the base commit: a failure there too is not the change's fault, and a test that failed before
/// does not count against the change.
/// </para>
/// </summary>
public sealed class DotnetChecks(DockerOptions docker, Redactor redactor) : IChecksRunner
{
    public async Task<ChecksReport> RunAsync(ChecksRequest request, IProgress<string>? progress, CancellationToken ct)
    {
        if (docker.Network is null)
        {
            await EgressProxy.EnsureAsync(docker.Egress, ct).ConfigureAwait(false);
        }
        var session = new Session(docker, redactor, request, progress, ct);
        try
        {
            return await session.ExecuteAsync().ConfigureAwait(false);
        }
        finally
        {
            await session.CleanUpAsync().ConfigureAwait(false);
        }
    }

    /// <summary>
    /// The test command of one project. dotnet test takes a different syntax in Microsoft.Testing.Platform mode
    /// (<c>--project</c>, options for the test app) than in VSTest mode (a path, and <c>--logger</c>).
    /// </summary>
    internal static IReadOnlyList<string> TestCommand(string runner, string results, string project, string resultsDir, int hangMinutes, string? coverage = null) =>
        [.. TestCommandCore(runner, results, project, resultsDir, hangMinutes), .. CoverageArgs(runner, results, coverage)];

    /// <summary>
    /// The coverlet options of a test project, or none. coverlet.collector is a VSTest data collector, and coverlet.MTP
    /// a Microsoft.Testing.Platform extension: each works only in its own mode. Both write Cobertura into the results
    /// folder.
    /// </summary>
    internal static IReadOnlyList<string> CoverageArgs(string runner, string results, string? coverage) => (runner, coverage) switch
    {
        (TestRunners.VSTest, "coverlet.collector") when results == TestResults.TrxLogger => ["--collect", "XPlat Code Coverage"],
        (TestRunners.Mtp, "coverlet.MTP") => ["--coverlet", "--coverlet-output-format", "cobertura"],
        _ => [],
    };

    private static IReadOnlyList<string> TestCommandCore(string runner, string results, string project, string resultsDir, int hangMinutes) =>
        (runner, results) switch
        {
            (TestRunners.Mtp, TestResults.Trx) => ["dotnet", "test", "--project", project, "--no-build", "--report-trx", "--results-directory", resultsDir],
            (TestRunners.Mtp, TestResults.XunitTrx) => ["dotnet", "test", "--project", project, "--no-build", "--report-xunit-trx", "--results-directory", resultsDir],
            (TestRunners.Mtp, _) => ["dotnet", "test", "--project", project, "--no-build", "--results-directory", resultsDir],
            (_, TestResults.TrxLogger) =>
            [
                "dotnet", "test", project, "--no-build", "-nologo",
                "--logger", "trx;LogFilePrefix=results",
                "--results-directory", resultsDir,
                "--blame-hang-timeout", $"{hangMinutes}m",
            ],
            _ => ["dotnet", "test", project, "--no-build", "-nologo"],
        };

    private sealed class Session(DockerOptions docker, Redactor redactor, ChecksRequest request, IProgress<string>? progress, CancellationToken ct)
    {
        private const int MaxLogChars = 1_000_000;
        private static readonly string[] SourceExtensions = [".cs", ".vb"];
        private static readonly string[] ScannerSettings = [".gitleaks.toml", ".gitleaksignore"];

        private readonly CheckContainer _container = new(docker);
        private readonly string _volume = $"factory-nuget-{request.Name}";
        private readonly ChecksReport _report = new() { Stack = request.Stack.Name, BaseCommit = request.BaseCommit, HeadCommit = request.HeadCommit };
        private readonly Dictionary<string, int?> _baseRestore = new(StringComparer.Ordinal);
        private readonly Dictionary<string, int?> _baseBuild = new(StringComparer.Ordinal);
        private Workspace? _head;
        private Workspace? _base;
        private ChangeSet _changes = null!;
        private ProjectGraph _graph = null!;
        private List<string> _live = [];
        private StackSurvey _survey = null!;
        private StackSurvey? _baseSurvey;
        private Workspace? _proof;
        private Workspace? _hidden;

        /// <summary>When set, logs go here instead of the evidence folder: the holdout check's, which agents never read.</summary>
        private string? _evidenceRoot;
        private List<TestRun>? _headTests;
        private string _checkFolder = "";

        private Workspace Head => _head!;

        public async Task<ChecksReport> ExecuteAsync()
        {
            var volume = await DockerAsync("volume", "create", "--label", "factory.role=checks", _volume).ConfigureAwait(false);
            if (volume.ExitCode != 0)
            {
                throw new FactoryException($"Could not create the Docker volume '{_volume}': {volume.StdErr.Trim()}");
            }
            _head = await Workspace.CreateAsync(request.Repo, $"{request.Name}-head", request.HeadBranch, request.HeadCommit, "factory/checks").ConfigureAwait(false);
            Directory.CreateDirectory(OutDir(Head));
            _changes = await ChangeSet.ReadAsync(Head.Path, request.BaseCommit, request.HeadCommit).ConfigureAwait(false);
            _graph = ProjectGraph.Scan(Head.Path);
            _live = [.. _graph.Affected(_changes, await CentralPackageChangesAsync().ConfigureAwait(false))];
            _survey = StackSurvey.ReadFolder(Head.Path, request.Stack);
            if (_survey.Suggestions.FirstOrDefault(s => s.Id == "sdk") is { } sdk)
            {
                _report.Warnings.Add(sdk.Text);
            }
            _report.ChangedFiles = [.. _changes.Files.Select(f => f.Path)];
            _report.AffectedProjects = [.. _live];
            progress?.Report($"checks: {_changes.Files.Count} changed files, {_live.Count} affected projects");

            (string Name, Func<CheckResult, Task> Run)[] checks = request.Mode is ChecksModes.Red or ChecksModes.Holdout
                ?
                [
                    ("conformance", ConformanceAsync),
                    ("guard", GuardAsync),
                    ("scope", ScopeAsync),
                    ("restore", RestoreAsync),
                    ("format", FormatAsync),
                    ("secrets", SecretsAsync),
                    ("red", RedAsync),
                ]
                :
                [
                    ("conformance", ConformanceAsync),
                    ("guard", GuardAsync),
                    .. request.Decided is not { Files.Count: > 0 } ? Array.Empty<(string, Func<CheckResult, Task>)>() : [("adr", AdrAsync)],
                    ("restore", RestoreAsync),
                    ("audit", AuditAsync),
                    ("format", FormatAsync),
                    ("secrets", SecretsAsync),
                    ("build", BuildAsync),
                    ("analyzers", AnalyzersAsync),
                    ("test", TestAsync),
                    .. request.Protected is null ? Array.Empty<(string, Func<CheckResult, Task>)>() : [("kept", KeptAsync)],
                    .. request.Holdout is null ? Array.Empty<(string, Func<CheckResult, Task>)>() : [("holdout", HoldoutAsync)],
                    ("proof", ProofAsync),
                ];
            CheckResult? failed = null;
            for (var i = 0; i < checks.Length; i++)
            {
                var result = new CheckResult { Name = checks[i].Name };
                _report.Checks.Add(result);
                if (failed is not null)
                {
                    result.Summary = $"not run: {failed.Name} failed";
                    continue;
                }
                _checkFolder = $"checks/{i + 1:D2}-{result.Name}";
                var watch = Stopwatch.StartNew();
                await checks[i].Run(result).ConfigureAwait(false);
                result.DurationMs = watch.ElapsedMilliseconds;
                progress?.Report($"check {result.Name}: {result.State} ({result.Summary}, {watch.Elapsed.TotalSeconds:0}s)");
                if (result.State == CheckStates.Failed)
                {
                    failed = result;
                }
            }

            _report.State = failed is null ? CheckStates.Passed : CheckStates.Failed;
            _report.Outcome = failed is null
                ? $"all checks passed ({_live.Count} of {_report.AffectedProjects.Count} affected projects checked to the end)"
                : $"{failed.Name} failed: {FirstNewFinding(failed) ?? failed.Summary}";
            return _report;
        }

        // ---- restore ---------------------------------------------------------------------------

        private async Task RestoreAsync(CheckResult result)
        {
            if (_live.Count == 0)
            {
                Pass(result, "no .NET project changed");
                return;
            }
            var outcomes = await RunAsync(Head, "restore", network: true, Restore(_live), request.Stack.Timeouts.RestoreMinutes).ConfigureAwait(false);
            await JudgeProjectsAsync(result, outcomes, BaseRestoreAsync, o => ToolOutput.ReadBuildErrors(o.Output, CheckContainer.Workspace)).ConfigureAwait(false);
        }

        private async Task<IReadOnlyDictionary<string, int?>> BaseRestoreAsync(IReadOnlyList<string> projects)
        {
            var missing = projects.Where(p => !_baseRestore.ContainsKey(p)).ToList();
            if (missing.Count > 0)
            {
                var outcomes = await RunAsync(await BaseAsync().ConfigureAwait(false), "restore", network: true, Restore(missing), request.Stack.Timeouts.RestoreMinutes).ConfigureAwait(false);
                foreach (var o in outcomes)
                {
                    _baseRestore[o.Project] = o.ExitCode;
                }
            }
            return projects.ToDictionary(p => p, p => _baseRestore[p], StringComparer.Ordinal);
        }

        private static List<ProjectCommand> Restore(IEnumerable<string> projects) =>
            [.. projects.Select(p => new ProjectCommand(p, ["dotnet", "restore", p, "-nologo"]))];

        // ---- format and analyzers --------------------------------------------------------------

        private async Task FormatAsync(CheckResult result)
        {
            var groups = _changes.Files
                .Where(f => !f.Deleted && SourceExtensions.Contains(Path.GetExtension(f.Path), StringComparer.OrdinalIgnoreCase))
                .Select(f => (File: f.Path, Owner: _graph.OwnersOf(f.Path).FirstOrDefault(_live.Contains)))
                .Where(x => x.Owner is not null)
                .GroupBy(x => x.Owner!, StringComparer.Ordinal)
                .ToList();
            if (groups.Count == 0)
            {
                Pass(result, "no C# or VB file changed in a checked project");
                return;
            }
            var commands = groups.Select((g, i) => new ProjectCommand(g.Key,
            [
                "dotnet", "format", g.Key, "--verify-no-changes", "--no-restore",
                "--report", $"{CheckContainer.Out}/format/report-{i + 1}",
                "--include", .. g.Select(x => x.File),
            ])).ToList();
            var outcomes = await RunAsync(Head, "format", network: false, commands, request.Stack.Timeouts.FormatMinutes).ConfigureAwait(false);

            var onChangedLines = 0;
            var elsewhere = 0;
            for (var i = 0; i < outcomes.Count; i++)
            {
                var o = outcomes[i];
                var project = AddProject(result, o);
                var reportFile = Path.Combine(OutDir(Head), "format", $"report-{i + 1}", "format-report.json");
                var findings = File.Exists(reportFile) ? ToolOutput.ReadFormatReport(File.ReadAllText(reportFile), CheckContainer.Workspace) : [];
                var mine = findings.Where(f => f.File is not null && f.Line is { } line && _changes.Find(f.File)?.HasChangedLine(line) == true).ToList();
                elsewhere += findings.Count - mine.Count;
                onChangedLines += mine.Count;
                mine.ForEach(result.AddFinding);

                // 0: nothing to change. 2: changes wanted (judged above, by line). Anything else: the tool could not run.
                if (o.ExitCode is not (0 or 2))
                {
                    project.State = ProjectStates.Failed;
                    project.Detail = o.ExitCode is null ? "timed out" : $"dotnet format could not run (exit code {o.ExitCode})";
                    result.AddFinding(new Finding("format", project.Detail, o.Project));
                }
                else
                {
                    project.State = mine.Count == 0 ? ProjectStates.Passed : ProjectStates.Failed;
                    project.Detail = $"{mine.Count} on changed lines, {findings.Count - mine.Count} on other lines (ignored)";
                }
            }
            result.State = result.Projects.Any(p => p.State == ProjectStates.Failed) ? CheckStates.Failed : CheckStates.Passed;
            result.Summary = $"{onChangedLines} problems on changed lines in {groups.Sum(g => g.Count())} files" +
                (elsewhere > 0 ? $", {elsewhere} on lines the change did not touch (ignored)" : "");
        }

        // ---- secrets ---------------------------------------------------------------------------

        private async Task SecretsAsync(CheckResult result)
        {
            // The agent must not be able to switch the scanner off: its settings files and inline allow comments count as findings.
            foreach (var file in _changes.Files.Where(f => ScannerSettings.Contains(Path.GetFileName(f.Path), StringComparer.OrdinalIgnoreCase)))
            {
                result.AddFinding(new Finding("guardrail", "the change edits the secret scanner's settings", file.Path));
            }
            foreach (var file in _changes.Files.Where(f => !f.Deleted && f.AddedLines.Count > 0))
            {
                var full = Path.Combine(Head.Path, file.Path);
                if (!File.Exists(full) || new FileInfo(full).Length > 5_000_000)
                {
                    continue;
                }
                var lines = File.ReadAllLines(full);
                for (var n = 1; n <= lines.Length; n++)
                {
                    if (file.HasChangedLine(n) && lines[n - 1].Contains("gitleaks:allow", StringComparison.OrdinalIgnoreCase))
                    {
                        result.AddFinding(new Finding("guardrail", "the change adds a gitleaks:allow comment", file.Path, n));
                    }
                }
            }

            var command = new ProjectCommand("(new commits)",
            [
                "gitleaks", "git", $"--log-opts={request.BaseCommit}..{request.HeadCommit}",
                "--redact", "--no-banner", "--no-color", "--exit-code", "1",
                "--report-format", "json", "--report-path", $"{CheckContainer.Out}/secrets/gitleaks.json",
                CheckContainer.Workspace,
            ]);
            var outcome = (await RunAsync(Head, "secrets", network: false, [command], request.Stack.Timeouts.SecretsMinutes).ConfigureAwait(false))[0];
            result.Log = WriteLog("gitleaks.log", outcome.Output);
            var report = Path.Combine(OutDir(Head), "secrets", "gitleaks.json");
            var leaks = outcome.ExitCode == 1 && File.Exists(report) ? ToolOutput.ReadGitleaksReport(File.ReadAllText(report)) : [];
            foreach (var leak in leaks)
            {
                result.AddFinding(leak);
            }
            if (outcome.ExitCode is not (0 or 1))
            {
                result.AddFinding(new Finding("secrets", outcome.ExitCode is null ? "gitleaks timed out" : $"gitleaks could not run (exit code {outcome.ExitCode})"));
            }
            result.State = result.Findings.Count == 0 ? CheckStates.Passed : CheckStates.Failed;
            result.Summary = $"{leaks.Count} possible secrets in {request.BaseCommit[..Math.Min(7, request.BaseCommit.Length)]}..{request.HeadCommit[..Math.Min(7, request.HeadCommit.Length)]}" +
                (result.Findings.Count > leaks.Count ? $", {result.Findings.Count - leaks.Count} other findings" : "");
        }

        // ---- build -----------------------------------------------------------------------------

        private async Task BuildAsync(CheckResult result)
        {
            if (_live.Count == 0)
            {
                Pass(result, "no .NET project to build");
                return;
            }
            var outcomes = await RunAsync(Head, "build", network: false, Build(_live), request.Stack.Timeouts.BuildMinutes).ConfigureAwait(false);
            await JudgeProjectsAsync(result, outcomes, BaseBuildAsync, o => ToolOutput.ReadBuildErrors(o.Output, CheckContainer.Workspace)).ConfigureAwait(false);
        }

        /// <summary>
        /// The projects that own a changed C# or VB file build once more with the extra analyzers, through an import that
        /// exists only in this sandbox. Findings count only on changed lines; see <see cref="Analyzers"/>.
        /// </summary>
        private async Task AnalyzersAsync(CheckResult result)
        {
            var config = request.Stack.Analyzers;
            if (!config.On)
            {
                Pass(result, "off in the stack pack");
                return;
            }
            var projects = _changes.Files
                .Where(f => !f.Deleted && f.AddedLines.Count > 0 && SourceExtensions.Contains(Path.GetExtension(f.Path), StringComparer.OrdinalIgnoreCase))
                .Select(f => _graph.OwnersOf(f.Path).FirstOrDefault(_live.Contains))
                .OfType<string>().Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
            if (projects.Count == 0)
            {
                Pass(result, "no C# or VB line changed in a checked project");
                return;
            }
            var sarifDir = $"{CheckContainer.Out}/analyzers";
            var targets = $"{CheckContainer.Out}/{Analyzers.TargetsFile}";
            await File.WriteAllTextAsync(Path.Combine(OutDir(Head), Analyzers.TargetsFile), Analyzers.Targets(config, sarifDir), FileUtil.Utf8NoBom, ct).ConfigureAwait(false);
            List<ProjectCommand> commands = [new("(sonar)", ["test", "-f", Analyzers.SonarPath])];
            commands.AddRange(projects.Select(p => new ProjectCommand(p, Analyzers.BuildArgs(p, config, targets))));
            var outcomes = await RunAsync(Head, "analyzers", network: false, commands, request.Stack.Timeouts.BuildMinutes).ConfigureAwait(false);

            var sonar = config.Sonar && outcomes[0].ExitCode == 0;
            if (config.Sonar && !sonar)
            {
                _report.Warnings.Add($"analyzers: SonarAnalyzer.CSharp is not in the sandbox image ({docker.Image}); only the SDK's analyzers ran. Build the image from sandbox/Dockerfile.");
            }
            foreach (var o in outcomes.Skip(1))
            {
                var project = AddProject(result, o);
                if (o.ExitCode == 0)
                {
                    project.State = ProjectStates.Passed;
                    continue;
                }
                project.State = ProjectStates.Failed;
                project.Detail = o.ExitCode is null ? "timed out" : $"the build with the extra analyzers failed (exit code {o.ExitCode}), after the build check passed";
                result.AddFinding(new Finding("analyzers", $"{project.Detail}. See the log; an analyzer that crashes or a setting that the extra build cannot take causes this.", o.Project));
            }

            var diagnostics = Directory.EnumerateFiles(Path.Combine(OutDir(Head), "analyzers"), "*.sarif")
                .SelectMany(f => Analyzers.ReadSarif(File.ReadAllText(f), CheckContainer.Workspace)).ToList();
            var (blocking, reported, elsewhere) = Analyzers.Judge(diagnostics, _changes, config);
            blocking.ForEach(result.AddFinding);
            foreach (var f in reported.Take(CheckResult.MaxFindings / 2))
            {
                result.AddFinding(f);
            }
            var which = sonar ? "NetAnalyzers and Sonar" : "NetAnalyzers";
            var counts = $"{Analyzers.Count(blocking.Count, "failing finding", "failing findings")} and {reported.Count} reported on changed lines in {Analyzers.Count(projects.Count, "project", "projects")} ({which})" +
                (elsewhere > 0 ? $", {elsewhere} on other lines (ignored)" : "");
            if (blocking.Count > 0 || result.Projects.Any(p => p.State == ProjectStates.Failed))
            {
                result.State = CheckStates.Failed;
                result.Summary = counts;
                return;
            }
            Pass(result, counts);
        }

        private async Task<IReadOnlyDictionary<string, int?>> BaseBuildAsync(IReadOnlyList<string> projects)
        {
            var restored = await BaseRestoreAsync(projects).ConfigureAwait(false);
            var missing = projects.Where(p => !_baseBuild.ContainsKey(p)).ToList();
            foreach (var p in missing.Where(p => restored[p] != 0))
            {
                _baseBuild[p] = restored[p];
            }
            var toBuild = missing.Where(p => restored[p] == 0).ToList();
            if (toBuild.Count > 0)
            {
                var outcomes = await RunAsync(await BaseAsync().ConfigureAwait(false), "build", network: false, Build(toBuild), request.Stack.Timeouts.BuildMinutes).ConfigureAwait(false);
                foreach (var o in outcomes)
                {
                    _baseBuild[o.Project] = o.ExitCode;
                }
            }
            return projects.ToDictionary(p => p, p => _baseBuild[p], StringComparer.Ordinal);
        }

        /// <summary>For each changed Directory.Packages.props: the packages whose version alone it changed.</summary>
        private async Task<Dictionary<string, IReadOnlySet<string>>> CentralPackageChangesAsync()
        {
            var result = new Dictionary<string, IReadOnlySet<string>>(StringComparer.Ordinal);
            foreach (var file in _changes.Files.Where(f => Path.GetFileName(f.Path).Equals(CentralPackages.FileName, StringComparison.OrdinalIgnoreCase)))
            {
                var before = await Git.TryRunAsync(Head.Path, "show", $"{request.BaseCommit}:{file.Path}").ConfigureAwait(false);
                var after = file.Deleted ? null : await File.ReadAllTextAsync(Path.Combine(Head.Path, file.Path.Replace('/', Path.DirectorySeparatorChar)), ct).ConfigureAwait(false);
                if (CentralPackages.ChangedVersions(before.ExitCode == 0 ? before.StdOut : null, after) is { } ids)
                {
                    result[file.Path] = ids;
                    progress?.Report($"checks: {file.Path} changes the version of {string.Join(", ", ids)} only");
                }
            }
            return result;
        }

        // ---- audit: known vulnerabilities of the packages ---------------------------------------

        private static readonly string[] PackageFiles = ["Directory.Packages.props", "Directory.Build.props", "Directory.Build.targets", "packages.lock.json", "nuget.config", "NuGet.Config", "global.json"];

        /// <summary>
        /// NuGet's audit of the restored projects. A vulnerability that the change adds fails the check; one that was
        /// there before is reported, and one that the change removes is reported as fixed. The base commit is audited
        /// only when the head has a vulnerability, or the change touches project or package files.
        /// </summary>
        private async Task AuditAsync(CheckResult result)
        {
            if (_live.Count == 0)
            {
                _report.Audit = new AuditReport { Reason = "no .NET project changed" };
                Pass(result, _report.Audit.Summary);
                return;
            }
            var (found, problem) = Merge(await RunAsync(Head, "audit", network: true, ListVulnerable(_live), request.Stack.Timeouts.RestoreMinutes).ConfigureAwait(false));
            if (problem is not null)
            {
                // The audit needs the advisory feed. Without it there is no evidence either way: a report, not a failure.
                _report.Audit = new AuditReport { Reason = problem };
                _report.Warnings.Add($"The vulnerability audit did not run: {problem}");
                Pass(result, _report.Audit.Summary);
                return;
            }
            var packagesChanged = _changes.Files.Any(f =>
                PackageFiles.Contains(Path.GetFileName(f.Path), StringComparer.OrdinalIgnoreCase)
                || Path.GetExtension(f.Path) is ".csproj" or ".vbproj" or ".fsproj" or ".props" or ".targets");
            List<Vulnerability> baseline = [];
            if (found.Count > 0 || packagesChanged)
            {
                var atBase = await AtBaseAsync(_live).ConfigureAwait(false);
                var restored = await BaseRestoreAsync(atBase).ConfigureAwait(false);
                var auditable = atBase.Where(p => restored[p] == 0).ToList();
                if (auditable.Count > 0)
                {
                    (baseline, problem) = Merge(await RunAsync(await BaseAsync().ConfigureAwait(false), "audit", network: true, ListVulnerable(auditable), request.Stack.Timeouts.RestoreMinutes).ConfigureAwait(false));
                    if (problem is not null)
                    {
                        _report.Audit = new AuditReport { Reason = $"the base commit could not be audited: {problem}", Found = found };
                        _report.Warnings.Add(_report.Audit.Summary);
                        Pass(result, _report.Audit.Summary);
                        return;
                    }
                }
            }
            var audit = Audit.Compare(found, baseline);
            _report.Audit = audit;
            foreach (var v in audit.New)
            {
                result.AddFinding(new Finding("audit", Describe(v), v.Project));
            }
            foreach (var v in found.Except(audit.New))
            {
                result.AddFinding(new Finding("audit", Describe(v), v.Project, IsNew: false));
            }
            result.State = audit.New.Count > 0 ? CheckStates.Failed : CheckStates.Passed;
            result.Summary = audit.Summary;

            static string Describe(Vulnerability v) =>
                $"{v.Package} {v.Version}{(v.Transitive ? " (transitive)" : "")}: {v.Severity} vulnerability {v.Id}, {v.Advisory}";
        }

        private static List<ProjectCommand> ListVulnerable(IEnumerable<string> projects) =>
            [.. projects.Select(p => new ProjectCommand(p, ["dotnet", "list", p, "package", "--vulnerable", "--include-transitive", "--format", "json"]))];

        private (List<Vulnerability> Found, string? Problem) Merge(IReadOnlyList<CommandOutcome> outcomes)
        {
            var found = new List<Vulnerability>();
            var problems = new List<string>();
            foreach (var o in outcomes)
            {
                var (list, problem) = Audit.Read(o.Output, CheckContainer.Workspace);
                found.AddRange(list);
                if (problem is not null)
                {
                    problems.Add($"{o.Project}: {problem}");
                    WriteLog(Slug(o.Project) + ".audit.log", o.Output);
                }
            }
            // One project that could not be audited leaves the others measured; none at all is no evidence.
            return problems.Count == outcomes.Count && outcomes.Count > 0 ? ([], problems[0]) : ([.. found.Distinct()], null);
        }

        // ---- red: the test writer's step --------------------------------------------------------

        /// <summary>The test writer changes only test projects: files that a test project owns, and new test projects.</summary>
        private async Task ScopeAsync(CheckResult result)
        {
            // The accepted ADR is on the work branch before the test writer starts: the human put it there, not the test writer.
            foreach (var file in _changes.Files.Where(f => !IsDecided(f.Path)))
            {
                var owners = _graph.OwnersOf(file.Path);
                if (owners.Count == 0 || owners.Any(o => _survey.TestProject(o) is null))
                {
                    result.AddFinding(new Finding("scope", "The test writer may change only test projects. Leave the production code to the implementer.", file.Path));
                }
                else if (request.Mode == ChecksModes.Holdout
                    && (file.Deleted || (await Git.TryRunAsync(Head.Path, "cat-file", "-e", $"{request.BaseCommit}:{file.Path}").ConfigureAwait(false)).ExitCode == 0))
                {
                    // The hidden files are copied onto each work commit: a changed or deleted file there would undo the implementer's work.
                    result.AddFinding(new Finding("scope", "The holdout writer only adds new files. Do not change or delete a file that is there: put your tests in new files.", file.Path));
                }
            }
            var own = _changes.Files.Count(f => !IsDecided(f.Path));
            var adr = own == _changes.Files.Count ? "" : $", besides {_changes.Files.Count - own} accepted ADR files";
            if (result.Findings.Count > 0)
            {
                result.State = CheckStates.Failed;
                result.Summary = $"{result.Findings.Count} of {own} changed files are outside the test projects or change a file that is there{adr}";
                return;
            }
            Pass(result, own == 0 ? $"no file changed{adr}" : $"all {own} changed files are in test projects{adr}");
        }

        /// <summary>
        /// Builds the test projects that the test writer changed, on the code as it is, and runs those that build.
        /// The tests must fail, or need code that does not exist yet.
        /// </summary>
        private async Task RedAsync(CheckResult result)
        {
            var projects = _live.Where(p => _survey.TestProject(p) is not null).ToList();
            var red = new RedReport { Commit = request.HeadCommit };
            _report.Red = red;
            if (projects.Count == 0)
            {
                result.AddFinding(new Finding("red", "The test writer changed no test project."));
                result.State = CheckStates.Failed;
                result.Summary = "no test project changed";
                return;
            }

            var built = await RunAsync(Head, "build", network: false, Build(projects), request.Stack.Timeouts.BuildMinutes).ConfigureAwait(false);
            var notBuilt = new Dictionary<string, IReadOnlyList<Finding>>(StringComparer.Ordinal);
            foreach (var o in built)
            {
                var project = AddProject(result, o);
                if (o.ExitCode == 0)
                {
                    project.State = ProjectStates.Passed;
                    continue;
                }
                notBuilt[o.Project] = ToolOutput.ReadBuildErrors(o.Output, CheckContainer.Workspace);
                project.State = ProjectStates.Failed;
                project.Detail = $"does not build: {notBuilt[o.Project].Count} errors";
            }
            var runs = await RunTestsAsync(Head, [.. built.Where(o => o.ExitCode == 0).Select(o => o.Project)], _survey).ConfigureAwait(false);
            var results = runs.ToDictionary(r => r.Outcome.Project, r => r.Results, StringComparer.Ordinal);

            var sources = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var file in _changes.Files.Where(f => !f.Deleted && SourceExtensions.Contains(Path.GetExtension(f.Path), StringComparer.OrdinalIgnoreCase)))
            {
                sources[file.Path] = await File.ReadAllTextAsync(Path.Combine(Head.Path, file.Path.Replace('/', Path.DirectorySeparatorChar)), ct).ConfigureAwait(false);
            }
            // The hidden tests share their projects with the test writer's: only failures in the hidden classes count.
            var classes = request.Mode == ChecksModes.Holdout ? Holdout.DeclaredClasses(sources.Values) : null;
            var (judged, findings) = RedTests.Judge(request.Criteria ?? [], sources, results, notBuilt, await ExistingTestsAsync().ConfigureAwait(false), classes);
            if (classes is { Count: 0 })
            {
                findings.Add(new Finding("red", "The holdout writer's files declare no test class. Put the hidden tests in new classes, in new files."));
                judged.State = RedStates.NotRed;
            }
            judged.Commit = request.HeadCommit;
            foreach (var file in _changes.Files.Where(f => !IsDecided(f.Path)))
            {
                judged.Files.Add(new ProtectedFile(file.Path, file.Deleted ? null : await BlobAsync(file.Path).ConfigureAwait(false)));
            }
            _report.Red = judged;
            findings.ForEach(result.AddFinding);
            foreach (var p in result.Projects)
            {
                if (judged.NeedTheChange.Contains(p.Project))
                {
                    p.State = ProjectStates.Passed;
                    p.Detail = "does not build: it calls code that does not exist yet";
                }
                else if (results.TryGetValue(p.Project, out var r))
                {
                    p.Detail = $"{r.Count(x => x.IsFailure)} of {r.Count} tests fail";
                }
            }
            result.State = judged.State == RedStates.Red ? CheckStates.Passed : CheckStates.Failed;
            result.Summary = judged.State == RedStates.Red ? judged.Summary : $"not red: {findings.Count} problems";
            progress?.Report($"red: {judged.Summary}; criteria {string.Join(" ", judged.Criteria.Select(c => c.Tests.Count > 0 ? c.Id : c.Existing is not null ? $"{c.Id}(existing)" : $"{c.Id}(none)"))}");
        }

        /// <summary>
        /// The names in backticks in the criteria that a test project declares as a class or method: existing tests
        /// that a criterion relies on. Read from git, so a test project that the red check does not run counts too.
        /// </summary>
        private async Task<HashSet<string>> ExistingTestsAsync()
        {
            var found = new HashSet<string>(StringComparer.Ordinal);
            foreach (var name in (request.Criteria ?? []).SelectMany(c => Traceability.BacktickNames(c.Text + " " + c.Expected)).Distinct(StringComparer.Ordinal))
            {
                var grep = await Git.TryRunAsync(Head.Path, "grep", "-l", "-E", $@"(class|void|Task)\s+{name}\b", request.HeadCommit, "--", "*.cs", "*.vb").ConfigureAwait(false);
                var files = grep.StdOut.Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(l => l.Trim()[(request.HeadCommit.Length + 1)..]);
                // A test project owns the file, or no project does: shared test sources (test/_SHARED) that test
                // projects include from outside their folder.
                if (files.Any(f => _graph.OwnersOf(f) is var owners && (owners.Count == 0 || owners.Any(o => _survey.TestProject(o) is not null))))
                {
                    found.Add(name);
                }
            }
            return found;
        }

        /// <summary>The git blob of a file at the head commit, or null when it does not exist there.</summary>
        private async Task<string?> BlobAsync(string path)
        {
            var r = await Git.TryRunAsync(Head.Path, "rev-parse", "--verify", "--quiet", $"{request.HeadCommit}:{path}").ConfigureAwait(false);
            return r.ExitCode == 0 ? r.StdOut.Trim() : null;
        }

        private bool IsDecided(string path) => request.Decided?.Files.ContainsKey(path) == true;

        /// <summary>
        /// Does the change weaken the other checks: a suppression, a skipped test, a looser analyzer or build setting?
        /// It reads only the change. A finding in a file that the human allowed in an answer at the fix gate does not fail.
        /// </summary>
        private async Task GuardAsync(CheckResult result)
        {
            var head = new Dictionary<string, string>(StringComparer.Ordinal);
            var before = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var file in _changes.Files.Where(f => !IsDecided(f.Path)))
            {
                var path = Path.Combine(Head.Path, file.Path.Replace('/', Path.DirectorySeparatorChar));
                if (!file.Deleted && File.Exists(path))
                {
                    head[file.Path] = await File.ReadAllTextAsync(path, ct).ConfigureAwait(false);
                }
                var old = await Git.TryRunAsync(Head.Path, "show", $"{request.BaseCommit}:{file.Path}").ConfigureAwait(false);
                if (old.ExitCode == 0)
                {
                    before[file.Path] = old.StdOut;
                }
            }
            var changed = _changes.Files.Select(f => f.Path).ToHashSet(StringComparer.Ordinal);
            var findings = Guard.Scan(_changes, head, before, () => KnownSettings(changed));
            var allowed = request.Released ?? new HashSet<string>(StringComparer.Ordinal);
            foreach (var f in findings)
            {
                result.AddFinding(allowed.Contains(f.File ?? "") ? f with { Message = $"{f.Message} (allowed by the human)", IsNew = false } : f);
            }
            var blocking = result.Findings.Count(f => f.IsNew);
            var accepted = result.Findings.Count - blocking;
            var acceptedText = accepted == 0 ? "" : $"; {accepted} allowed by the human";
            if (blocking > 0)
            {
                result.State = CheckStates.Failed;
                result.Summary = $"{blocking} {(blocking == 1 ? "change weakens" : "changes weaken")} the checks{acceptedText}";
                return;
            }
            Pass(result, accepted == 0 ? $"no change weakens the checks ({head.Count + _changes.Files.Count(f => f.Deleted)} files read)" : $"no other change weakens the checks{acceptedText}");
        }

        private HashSet<string>? _knownSettings;

        /// <summary>The trimmed lines of every MSBuild file that the change did not touch.</summary>
        private HashSet<string> KnownSettings(HashSet<string> changed)
        {
            if (_knownSettings is not null)
            {
                return _knownSettings;
            }
            _knownSettings = new HashSet<string>(StringComparer.Ordinal);
            foreach (var path in Directory.EnumerateFiles(Head.Path, "*", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true }))
            {
                var rel = Path.GetRelativePath(Head.Path, path).Replace('\\', '/');
                if (!Guard.IsBuildFile(rel) || changed.Contains(rel) || rel.StartsWith(".git/", StringComparison.Ordinal)
                    || rel.Split('/').Any(p => p is "bin" or "obj"))
                {
                    continue;
                }
                foreach (var line in File.ReadLines(path))
                {
                    _knownSettings.Add(line.Trim());
                }
            }
            return _knownSettings;
        }

        /// <summary>The accepted ADR, and the earlier ADRs it marked as superseded, are as the human accepted them.</summary>
        private async Task AdrAsync(CheckResult result)
        {
            foreach (var (path, blob) in request.Decided!.Files)
            {
                var now = await BlobAsync(path).ConfigureAwait(false);
                if (now != blob)
                {
                    result.AddFinding(new Finding("adr",
                        $"{(now is null ? "The accepted ADR file is deleted" : "The accepted ADR file is changed")}. The human accepted it as it was; " +
                        $"restore it: git checkout {request.Decided.Commit[..Math.Min(12, request.Decided.Commit.Length)]} -- {path}. If the decision is wrong, say so under \"Open questions\" in your summary.", path));
                }
            }
            if (result.Findings.Count > 0)
            {
                result.State = CheckStates.Failed;
                result.Summary = $"{result.Findings.Count} accepted ADR files changed";
                return;
            }
            Pass(result, $"the accepted ADR files are unchanged ({request.Decided.Files.Count})");
        }

        /// <summary>The test writer's tests are as it left them, and the ones that failed before the implementation pass now.</summary>
        private async Task KeptAsync(CheckResult result)
        {
            var red = request.Protected!;
            var blobs = new Dictionary<string, string?>(StringComparer.Ordinal);
            foreach (var file in red.Files)
            {
                blobs[file.Path] = await BlobAsync(file.Path).ConfigureAwait(false);
            }
            var results = (_headTests ?? []).ToDictionary(r => r.Outcome.Project, r => r.Results, StringComparer.Ordinal);
            var released = request.Released ?? new HashSet<string>(StringComparer.Ordinal);
            var findings = RedTests.Kept(red, blobs, results, released);
            findings.ForEach(result.AddFinding);
            if (findings.Count > 0)
            {
                result.State = CheckStates.Failed;
                result.Summary = $"{findings.Count} problems with the test writer's tests";
                return;
            }
            var allowed = red.Files.Count(f => released.Contains(f.Path));
            var changed = red.Files.Count(f => released.Contains(f.Path) && blobs.GetValueOrDefault(f.Path) != f.Blob);
            Pass(result, allowed == 0
                ? $"the test writer's {red.Files.Count} files are unchanged, and its {red.Tests.Count} red tests pass"
                : $"the test writer's {red.Files.Count - allowed} locked files are unchanged, {changed} of the {allowed} files that the human allowed changed, and its {red.Tests.Count} red tests pass");
        }

        // ---- holdout ---------------------------------------------------------------------------

        /// <summary>
        /// The hidden tests on the head commit, in a workspace of their own: the head commit with the holdout writer's
        /// files copied in. Their logs and results go to the holdout folder, where agents never look; the check's
        /// findings name only the criterion and the failure message.
        /// </summary>
        private async Task HoldoutAsync(CheckResult result)
        {
            var hidden = request.Holdout!;
            var root = request.HoldoutDir ?? throw new FactoryException("The holdout check needs a folder for its evidence.");
            var released = request.Released ?? new HashSet<string>(StringComparer.Ordinal);
            var files = hidden.Files.Where(f => f.Blob is not null && !released.Contains(f.Path)).ToList();
            var evidence = new HoldoutEvidence
            {
                HeadCommit = request.HeadCommit,
                HoldoutCommit = hidden.Commit ?? "",
                Dropped = [.. hidden.Files.Where(f => released.Contains(f.Path)).Select(f => f.Path)],
            };
            Directory.CreateDirectory(root);
            var (evidenceRoot, checkFolder) = (_evidenceRoot, _checkFolder);
            (_evidenceRoot, _checkFolder) = (root, "logs");
            try
            {
                HoldoutReport report;
                var logs = new CheckResult { Name = "holdout" };
                if (files.Count == 0)
                {
                    report = new HoldoutReport { State = CheckStates.Skipped, Summary = "the human dropped every hidden test file" };
                }
                else
                {
                    progress?.Report($"checks: running {files.Count} hidden test files");
                    _hidden = await Workspace.CreateAsync(request.Repo, $"{request.Name}-holdout", request.HeadBranch, request.HeadCommit, "factory/holdout-check").ConfigureAwait(false);
                    Directory.CreateDirectory(OutDir(_hidden));
                    var sources = new List<string>();
                    foreach (var file in files)
                    {
                        var target = Path.Combine(_hidden.Path, file.Path.Replace('/', Path.DirectorySeparatorChar));
                        if (File.Exists(target))
                        {
                            evidence.Findings.Add(new Finding(Holdout.Rule, "The change adds a file at the path of a hidden test file.", file.Path));
                            continue;
                        }
                        // The target repository holds the holdout writer's objects; the head workspace does not.
                        var text = await Git.RunAsync(request.Repo.Root, "cat-file", "blob", file.Blob!).ConfigureAwait(false) + "\n";
                        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                        await File.WriteAllTextAsync(target, text, ct).ConfigureAwait(false);
                        if (SourceExtensions.Contains(Path.GetExtension(file.Path), StringComparer.OrdinalIgnoreCase))
                        {
                            sources.Add(text);
                        }
                    }
                    if (evidence.Findings.Count > 0)
                    {
                        report = new HoldoutReport { State = CheckStates.Failed, Summary = $"{evidence.Findings.Count} files of the change are where hidden test files are" };
                        foreach (var f in evidence.Findings)
                        {
                            result.AddFinding(new Finding(Holdout.Rule, $"{f.File}: the change adds this file, and a hidden test file has the same path. Move or rename your file."));
                        }
                    }
                    else
                    {
                        var droppedSources = new List<string>();
                        foreach (var file in hidden.Files.Where(f => f.Blob is not null && released.Contains(f.Path)
                            && SourceExtensions.Contains(Path.GetExtension(f.Path), StringComparer.OrdinalIgnoreCase)))
                        {
                            droppedSources.Add(await Git.RunAsync(request.Repo.Root, "cat-file", "blob", file.Blob!).ConfigureAwait(false));
                        }
                        var remaining = Holdout.WithoutDropped(hidden, released, Holdout.DeclaredClasses(droppedSources), Holdout.DeclaredClasses(sources));
                        (report, evidence.Tests, var findings) = await RunHiddenAsync(remaining, files, sources, logs).ConfigureAwait(false);
                        evidence.Findings = findings;
                        findings.ForEach(result.AddFinding);
                    }
                }
                evidence.Projects = logs.Projects;
                var path = Path.Combine(root, "holdout.json");
                FactoryJson.Write(path, evidence);
                report.EvidenceHash = Hashing.Sha256File(path);
                _report.Holdout = report;
                result.State = report.State == CheckStates.Failed ? CheckStates.Failed : CheckStates.Passed;
                result.Summary = report.Summary;
            }
            finally
            {
                (_evidenceRoot, _checkFolder) = (evidenceRoot, checkFolder);
            }
        }

        private async Task<(HoldoutReport, List<HoldoutResult>, List<Finding>)> RunHiddenAsync(RedReport hidden, List<ProtectedFile> files, List<string> sources, CheckResult logs)
        {
            var ws = _hidden!;
            var graph = ProjectGraph.Scan(ws.Path);
            var survey = StackSurvey.ReadFolder(ws.Path, request.Stack);
            var projects = files.SelectMany(f => graph.OwnersOf(f.Path)).Where(p => survey.TestProject(p) is not null)
                .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
            var notBuilt = new Dictionary<string, IReadOnlyList<Finding>>(StringComparer.Ordinal);
            var restored = await RunAsync(ws, "holdout-restore", network: true, Restore(projects), request.Stack.Timeouts.RestoreMinutes).ConfigureAwait(false);
            foreach (var o in restored.Where(o => o.ExitCode != 0))
            {
                AddProject(logs, o).State = ProjectStates.Failed;
                notBuilt[o.Project] = [new Finding("restore", "the test project does not restore", o.Project)];
            }
            var buildable = restored.Where(o => o.ExitCode == 0).Select(o => o.Project).ToList();
            var built = buildable.Count == 0 ? [] : await RunAsync(ws, "holdout-build", network: false, Build(buildable), request.Stack.Timeouts.BuildMinutes).ConfigureAwait(false);
            foreach (var o in built.Where(o => o.ExitCode != 0))
            {
                AddProject(logs, o).State = ProjectStates.Failed;
                notBuilt[o.Project] = ToolOutput.ReadBuildErrors(o.Output, CheckContainer.Workspace);
            }
            var runnable = built.Where(o => o.ExitCode == 0).Select(o => o.Project).ToList();
            var results = new Dictionary<string, IReadOnlyList<TestOutcome>>(StringComparer.Ordinal);
            foreach (var run in runnable.Count == 0 ? [] : await RunTestsAsync(ws, runnable, survey).ConfigureAwait(false))
            {
                var project = AddProject(logs, run.Outcome);
                project.Results = run.Method;
                project.State = run.Outcome.ExitCode == 0 ? ProjectStates.Passed : ProjectStates.Failed;
                results[run.Outcome.Project] = run.Results;
            }
            return Holdout.Judge(hidden, request.Criteria ?? [], Holdout.DeclaredClasses(sources), results, notBuilt, [.. files.Select(f => f.Path)]);
        }

        // ---- proof -----------------------------------------------------------------------------

        /// <summary>
        /// Do the change's tests prove it? The affected test projects run again on the base commit's code, with the
        /// change's test project files copied in. A test that passed with the change and fails without it proves it.
        /// A report unless the stack pack requires a proof.
        /// </summary>
        private async Task ProofAsync(CheckResult result)
        {
            var proof = await MeasureProofAsync().ConfigureAwait(false);
            _report.Proof = proof;
            if (request.Criteria is { Count: > 0 } criteria && _headTests is not null)
            {
                _report.Criteria = Traceability.Build(
                    criteria,
                    _headTests.ToDictionary(r => r.Outcome.Project, r => r.Results, StringComparer.Ordinal),
                    proof.Tests.Select(t => t.Test).ToHashSet(StringComparer.Ordinal),
                    proof.NeedTheChange.ToHashSet(StringComparer.Ordinal));
                progress?.Report($"criteria: {Traceability.Summary(_report.Criteria)}");
            }
            foreach (var t in proof.Tests)
            {
                result.AddFinding(new Finding("proof", $"{t.Test} fails without the change: {t.Message}", t.Project, IsNew: false));
            }
            if (proof.State == ProofStates.NotProved && request.Stack.Proof.Require)
            {
                result.AddFinding(new Finding("proof",
                    "No test fails without the change. Add a test that fails on the base commit's code and passes with the change, " +
                    "and name it after the acceptance criterion it proves.", null));
                result.State = CheckStates.Failed;
                result.Summary = proof.Summary;
                return;
            }
            Pass(result, proof.Summary);
        }

        private async Task<ProofReport> MeasureProofAsync()
        {
            if (_headTests is null)
            {
                return new ProofReport { Reason = "no test project affected" };
            }
            bool IsTestFile(string path) => _graph.OwnersOf(path) is { Count: > 0 } owners && owners.Any(o => _survey.TestProject(o) is not null);
            // Production is what the tests run against: code of non-test projects, and shared build files that no project
            // owns, such as Directory.Packages.props. A package bump changes no code but changes what the tests load.
            var production = _changes.Files.Where(f => _graph.OwnersOf(f.Path) is { Count: > 0 } owners
                ? owners.All(o => _survey.TestProject(o) is null)
                : ProjectGraph.IsBuildSetting(f.Path)).ToList();
            if (production.Count == 0)
            {
                return new ProofReport { Reason = "the change has no production code to prove" };
            }
            var runs = _headTests.Where(r => r.Results.Count > 0).ToList();
            if (runs.Count == 0)
            {
                return new ProofReport { Reason = "no affected test project gave per-test results" };
            }

            // The base commit's code with the change's test files: what the tests say about the code before the change.
            progress?.Report("checks: running the change's tests without the change");
            _proof = await Workspace.CreateAsync(request.Repo, $"{request.Name}-proof", request.BaseBranch, request.BaseCommit, "factory/proof").ConfigureAwait(false);
            Directory.CreateDirectory(OutDir(_proof));
            foreach (var file in _changes.Files.Where(f => IsTestFile(f.Path)))
            {
                var target = Path.Combine(_proof.Path, file.Path.Replace('/', Path.DirectorySeparatorChar));
                if (file.Deleted)
                {
                    File.Delete(target);
                    continue;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                File.Copy(Path.Combine(Head.Path, file.Path.Replace('/', Path.DirectorySeparatorChar)), target, overwrite: true);
            }

            var projects = runs.Select(r => r.Outcome.Project).ToList();
            var without = new Dictionary<string, IReadOnlyList<TestOutcome>?>(StringComparer.Ordinal);
            var restored = await RunAsync(_proof, "proof-restore", network: true, Restore(projects), request.Stack.Timeouts.RestoreMinutes).ConfigureAwait(false);
            var buildable = restored.Where(o => o.ExitCode == 0).Select(o => o.Project).ToList();
            var built = buildable.Count == 0 ? [] : await RunAsync(_proof, "proof-build", network: false, Build(buildable), request.Stack.Timeouts.BuildMinutes).ConfigureAwait(false);
            foreach (var o in restored.Where(o => o.ExitCode != 0).Concat(built.Where(o => o.ExitCode != 0)))
            {
                WriteLog(Slug(o.Project) + ".without-change.log", o.Output);
            }
            var runnable = built.Where(o => o.ExitCode == 0).Select(o => o.Project).ToList();
            if (runnable.Count > 0)
            {
                var proofSurvey = StackSurvey.ReadFolder(_proof.Path, request.Stack);
                foreach (var run in await RunTestsAsync(_proof, runnable, proofSurvey).ConfigureAwait(false))
                {
                    without[run.Outcome.Project] = run.Results;
                }
            }
            return Proof.Compare(runs.ToDictionary(r => r.Outcome.Project, r => r.Results, StringComparer.Ordinal), without);
        }

        private static List<ProjectCommand> Build(IEnumerable<string> projects) =>
            [.. projects.Select(p => new ProjectCommand(p, ["dotnet", "build", p, "--no-restore", "-nologo", "-v", "q", "-clp:NoSummary"]))];

        // ---- test ------------------------------------------------------------------------------

        private async Task TestAsync(CheckResult result)
        {
            var projects = _live.Where(p => IsTestProject(Head.Path, p)).ToList();
            if (projects.Count == 0)
            {
                Pass(result, "no test project affected");
                _report.Coverage.Reason = "no test project affected";
                return;
            }
            var head = await RunTestsAsync(Head, projects, _survey, coverage: true).ConfigureAwait(false);
            _headTests = head;
            _report.Coverage = MeasureCoverage(head);

            var failing = head.Where(h => h.Outcome.ExitCode != 0).Select(h => h.Outcome.Project).ToList();
            var atBase = new Dictionary<string, (int? Exit, IReadOnlyList<TestOutcome> Results)>(StringComparer.Ordinal);
            if (failing.Count > 0)
            {
                atBase = await BaseTestAsync(await AtBaseAsync(failing).ConfigureAwait(false)).ConfigureAwait(false);
            }

            int passed = 0, before = 0, isNew = 0;
            foreach (var (o, results, method) in head)
            {
                var project = AddProject(result, o);
                project.Results = method;
                passed += results.Count(r => r.Outcome == "Passed");
                if (o.ExitCode == 0)
                {
                    project.State = ProjectStates.Passed;
                    project.Detail = $"{results.Count(r => r.Outcome == "Passed")} passed";
                    continue;
                }
                var hasBase = atBase.TryGetValue(o.Project, out var b);
                if (hasBase)
                {
                    project.BaseLog = WriteLog(Slug(o.Project) + ".base.log", BaseLog(o.Project));
                }
                var failures = results.Where(r => r.IsFailure).ToList();
                if (failures.Count > 0)
                {
                    // Per-test results: a test that also failed on the base commit is not the change's fault.
                    var failedBefore = hasBase
                        ? b.Results.Where(r => r.IsFailure).Select(r => r.Key).ToHashSet(StringComparer.Ordinal)
                        : [];
                    var newOnes = failures.Where(f => !failedBefore.Contains(f.Key)).ToList();
                    var oldOnes = failures.Where(f => failedBefore.Contains(f.Key)).ToList();
                    newOnes.ForEach(f => result.AddFinding(new Finding("test", $"{f.Key}: {f.Message ?? f.Outcome}", o.Project)));
                    oldOnes.ForEach(f => result.AddFinding(new Finding("test", $"{f.Key}: {f.Message ?? f.Outcome}", o.Project, IsNew: false)));
                    before += oldOnes.Count;
                    isNew += newOnes.Count;
                    project.State = newOnes.Count > 0 ? ProjectStates.Failed : ProjectStates.Passed;
                    project.Detail = $"{results.Count(r => r.Outcome == "Passed")} passed, {oldOnes.Count} failed before the change too, {newOnes.Count} new failures";
                }
                else
                {
                    // No per-test results (a crash, a hang, or a runner without TRX): only the exit code is evidence.
                    project.State = ProjectStates.Failed;
                    var why = method == TestResults.ExitCode ? " (this test project gives no per-test results; see the stack survey)" : "";
                    project.Detail = o.ExitCode is null ? "timed out"
                        : hasBase && b.Exit != 0 && method == TestResults.ExitCode
                            ? $"test run failed (exit code {o.ExitCode}), and it fails on the base commit too; new failures cannot be told apart{why}"
                        : hasBase && b.Exit != 0 ? $"test run failed (exit code {o.ExitCode}) with no per-test results, and it fails on the base commit too, so new failures cannot be told apart"
                        : $"test run failed (exit code {o.ExitCode}) with no per-test results";
                    result.AddFinding(new Finding("test", project.Detail, o.Project));
                }
            }
            result.State = result.Projects.Any(p => p.State == ProjectStates.Failed) ? CheckStates.Failed : CheckStates.Passed;
            result.Summary = $"{passed} passed, {before} failed before the change too, {isNew} new failures in {projects.Count} test projects; {_report.Coverage.Summary}";
        }

        private async Task<Dictionary<string, (int? Exit, IReadOnlyList<TestOutcome> Results)>> BaseTestAsync(IReadOnlyList<string> projects)
        {
            var result = new Dictionary<string, (int?, IReadOnlyList<TestOutcome>)>(StringComparer.Ordinal);
            if (projects.Count == 0)
            {
                return result;
            }
            var built = await BaseBuildAsync(projects).ConfigureAwait(false);
            var runnable = projects.Where(p => built[p] == 0).ToList();
            foreach (var p in projects.Where(p => built[p] != 0))
            {
                // It does not build on the base commit: there are no earlier results to compare with.
                result[p] = (built[p], []);
            }
            if (runnable.Count > 0)
            {
                var ws = await BaseAsync().ConfigureAwait(false);
                foreach (var run in await RunTestsAsync(ws, runnable, _baseSurvey!).ConfigureAwait(false))
                {
                    result[run.Outcome.Project] = (run.Outcome.ExitCode, run.Results);
                }
            }
            return result;
        }

        private sealed record TestRun(CommandOutcome Outcome, IReadOnlyList<TestOutcome> Results, string Method);

        /// <summary>
        /// Runs the tests of each project with the result format that the stack survey found for it. A test app
        /// that refuses its report option runs again without it, and then only its exit code counts.
        /// </summary>
        private async Task<List<TestRun>> RunTestsAsync(Workspace ws, IReadOnlyList<string> projects, StackSurvey survey, bool coverage = false)
        {
            var methods = projects.ToDictionary(p => p, p => ResultsOf(survey, p), StringComparer.Ordinal);
            var tools = projects.ToDictionary(p => p, p => coverage ? survey.TestProject(p)?.Coverage : null, StringComparer.Ordinal);
            var outcomes = await RunAsync(ws, "test", network: false, Test(projects, survey.TestRunner, methods, "test", tools), request.Stack.Timeouts.TestMinutes).ConfigureAwait(false);
            var runs = outcomes.Select((o, i) => new TestRun(o, ReadTrx(ws, "test", i), methods[o.Project])).ToList();

            var refused = runs.Where(r => r.Method is TestResults.Trx or TestResults.XunitTrx && ToolOutput.RefusesReportOption(r.Outcome.Output))
                .Select(r => r.Outcome.Project).ToList();
            if (refused.Count == 0)
            {
                return runs;
            }
            foreach (var p in refused)
            {
                methods[p] = TestResults.ExitCode;
                _report.Warnings.Add($"{p}: the test app does not know the report option that the stack survey chose, so it ran again without it. Only its exit code counts.");
            }
            var again = await RunAsync(ws, "test-again", network: false, Test(refused, survey.TestRunner, methods, "test-again"), request.Stack.Timeouts.TestMinutes).ConfigureAwait(false);
            return [.. runs.Select(r => refused.Contains(r.Outcome.Project)
                ? new TestRun(again.First(a => a.Project == r.Outcome.Project), [], TestResults.ExitCode)
                : r)];
        }

        /// <summary>The survey's answer, or the safe default for a test project that the survey did not see.</summary>
        private static string ResultsOf(StackSurvey survey, string project) =>
            survey.TestProject(project)?.Results ?? (survey.TestRunner == TestRunners.Mtp ? TestResults.ExitCode : TestResults.TrxLogger);

        private List<ProjectCommand> Test(IReadOnlyList<string> projects, string runner, IReadOnlyDictionary<string, string> methods, string check,
            IReadOnlyDictionary<string, string?>? coverage = null) =>
            [.. projects.Select((p, i) => new ProjectCommand(p,
                TestCommand(runner, methods[p], p, $"{CheckContainer.Out}/{check}/results-{i + 1}", request.Stack.TestHangMinutes, coverage?.GetValueOrDefault(p))))];

        /// <summary>The coverage of the changed lines, from the Cobertura files of the head commit's test run.</summary>
        private CoverageReport MeasureCoverage(IReadOnlyList<TestRun> runs)
        {
            var measured = new List<string>();
            var evidence = new List<string>();
            var unmeasured = new List<string>();
            var hits = new LineHits();
            for (var i = 0; i < runs.Count; i++)
            {
                var run = runs[i];
                var tool = _survey.TestProject(run.Outcome.Project)?.Coverage;
                if (CoverageArgs(_survey.TestRunner, run.Method, tool).Count == 0)
                {
                    unmeasured.Add(run.Outcome.Project);
                    continue;
                }
                var dir = Path.Combine(OutDir(Head), "test", $"results-{i + 1}");
                var files = Directory.Exists(dir) ? Directory.EnumerateFiles(dir, "*cobertura*.xml", SearchOption.AllDirectories).ToList() : [];
                if (files.Count == 0)
                {
                    unmeasured.Add(run.Outcome.Project);
                    continue;
                }
                measured.Add(run.Outcome.Project);
                // VSTest writes the same file twice (the run's copy and the attachment): keep one of each.
                var seen = new HashSet<string>(StringComparer.Ordinal);
                foreach (var file in files)
                {
                    var xml = File.ReadAllText(file);
                    if (seen.Add(Hashing.Sha256(xml)))
                    {
                        hits.AddCobertura(xml, CheckContainer.Workspace);
                        // Kept as evidence: the raw data behind the coverage numbers.
                        evidence.Add(WriteEvidence($"{Slug(run.Outcome.Project)}.{seen.Count}.cobertura.xml", xml));
                    }
                }
            }
            if (measured.Count == 0)
            {
                return new CoverageReport
                {
                    Reason = "no affected test project gave coverage data (see the test policy)",
                    Unmeasured = unmeasured,
                };
            }
            var coverage = hits.ChangedLines(_changes, IsProductionSource);
            coverage.Unmeasured = unmeasured;
            coverage.Evidence = evidence;
            return coverage;
        }

        /// <summary>A C# or VB file of a project that is not a test project: the code whose coverage counts.</summary>
        private bool IsProductionSource(string path)
        {
            if (!SourceExtensions.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase))
            {
                return false;
            }
            var owners = _graph.OwnersOf(path);
            return owners.Count > 0 && owners.All(o => _survey.TestProject(o) is null);
        }

        private static IReadOnlyList<TestOutcome> ReadTrx(Workspace ws, string check, int index)
        {
            var dir = Path.Combine(OutDir(ws), check, $"results-{index + 1}");
            return Directory.Exists(dir)
                ? [.. Directory.EnumerateFiles(dir, "*.trx", SearchOption.AllDirectories).SelectMany(f => ToolOutput.ReadTrx(File.ReadAllText(f)))]
                : [];
        }

        /// <summary>A built test project has a test host next to its assembly. No build output found: run it to be safe.</summary>
        private static bool IsTestProject(string root, string project)
        {
            var dir = Path.Combine(root, Path.GetDirectoryName(project) ?? "");
            var candidates = new[]
            {
                Path.Combine(dir, "bin"),
                Path.Combine(root, "artifacts", "bin", Path.GetFileNameWithoutExtension(project)),
            }.Where(Directory.Exists).ToList();
            if (candidates.Count == 0)
            {
                return true;
            }
            return candidates.Any(c => Directory.EnumerateFiles(c, "*.dll", SearchOption.AllDirectories)
                .Select(Path.GetFileName)
                .Any(n => n is "testhost.dll" or "Microsoft.Testing.Platform.dll"));
        }

        // ---- shared ----------------------------------------------------------------------------

        /// <summary>
        /// Records each project's result. A project that fails runs again on the base commit: if it fails
        /// there too, it is broken at base, and later checks leave it out. Otherwise the change broke it.
        /// </summary>
        private async Task JudgeProjectsAsync(
            CheckResult result,
            IReadOnlyList<CommandOutcome> outcomes,
            Func<IReadOnlyList<string>, Task<IReadOnlyDictionary<string, int?>>> runOnBase,
            Func<CommandOutcome, IReadOnlyList<Finding>> findingsOf)
        {
            var failing = outcomes.Where(o => o.ExitCode != 0).Select(o => o.Project).ToList();
            var atBase = failing.Count == 0
                ? new Dictionary<string, int?>()
                : await runOnBase(await AtBaseAsync(failing).ConfigureAwait(false)).ConfigureAwait(false);

            foreach (var o in outcomes)
            {
                var project = AddProject(result, o);
                if (o.ExitCode == 0)
                {
                    project.State = ProjectStates.Passed;
                    continue;
                }
                var findings = findingsOf(o);
                if (atBase.TryGetValue(o.Project, out var baseExit) && baseExit != 0)
                {
                    project.State = ProjectStates.BrokenAtBase;
                    project.Detail = "fails on the base commit too; not checked further";
                    project.BaseLog = WriteLog(Slug(o.Project) + ".base.log", BaseLog(o.Project));
                    findings.Take(3).ToList().ForEach(f => result.AddFinding(f with { IsNew = false, File = f.File ?? o.Project }));
                    _live.Remove(o.Project);
                }
                else
                {
                    project.State = ProjectStates.Failed;
                    project.Detail = o.ExitCode is null ? "timed out" : findings.FirstOrDefault()?.Message ?? $"exit code {o.ExitCode}";
                    if (findings.Count == 0)
                    {
                        result.AddFinding(new Finding(result.Name, project.Detail, o.Project));
                    }
                    findings.ToList().ForEach(f => result.AddFinding(f with { File = f.File ?? o.Project }));
                }
            }
            var counts = result.Projects.GroupBy(p => p.State).ToDictionary(g => g.Key, g => g.Count());
            result.State = counts.ContainsKey(ProjectStates.Failed) ? CheckStates.Failed : CheckStates.Passed;
            result.Summary = string.Join(", ", new[]
            {
                counts.TryGetValue(ProjectStates.Passed, out var p) ? $"{p} passed" : null,
                counts.TryGetValue(ProjectStates.BrokenAtBase, out var b) ? $"{b} broken at base" : null,
                counts.TryGetValue(ProjectStates.Failed, out var f) ? $"{f} failed" : null,
            }.OfType<string>());
        }

        private async Task<IReadOnlyList<CommandOutcome>> RunAsync(Workspace ws, string check, bool network, IReadOnlyList<ProjectCommand> commands, int timeoutMinutes)
        {
            var side = ws == _head ? "head" : ws == _proof ? "proof" : ws == _hidden ? "holdout" : "base";
            var outcomes = await _container.RunAsync(
                $"factory-{request.Name}-{check}-{side}", ws.Path, OutDir(ws), _volume, check, network, commands,
                TimeSpan.FromMinutes(timeoutMinutes), ct).ConfigureAwait(false);
            if (side == "base")
            {
                // The last base command of a project explains its base result: a failed restore stops before build and test.
                foreach (var o in outcomes)
                {
                    _baseLogs[o.Project] = $"$ {string.Join(' ', commands.First(c => c.Project == o.Project).Args)}\n{o.Output}";
                }
            }
            return outcomes;
        }

        private readonly Dictionary<string, string> _baseLogs = new(StringComparer.Ordinal);

        private string BaseLog(string project) => _baseLogs.GetValueOrDefault(project) ?? "(no output on the base commit)";

        private async Task<Workspace> BaseAsync()
        {
            if (_base is null)
            {
                progress?.Report("checks: comparing with the base commit");
                _base = await Workspace.CreateAsync(request.Repo, $"{request.Name}-base", request.BaseBranch, request.BaseCommit, "factory/baseline").ConfigureAwait(false);
                Directory.CreateDirectory(OutDir(_base));
                _report.BaselineUsed = true;
                _baseSurvey = StackSurvey.ReadFolder(_base.Path, request.Stack);
            }
            return _base;
        }

        /// <summary>The projects that exist on the base commit. Read from git, so no base workspace is made for this.</summary>
        private async Task<List<string>> AtBaseAsync(IEnumerable<string> projects)
        {
            var existing = new List<string>();
            foreach (var project in projects)
            {
                var exists = await Git.TryRunAsync(Head.Path, "cat-file", "-e", $"{request.BaseCommit}:{project}").ConfigureAwait(false);
                if (exists.ExitCode == 0)
                {
                    existing.Add(project);
                }
            }
            return existing;
        }

        private ProjectResult AddProject(CheckResult result, CommandOutcome o)
        {
            var project = new ProjectResult
            {
                Project = o.Project,
                State = ProjectStates.Skipped,
                ExitCode = o.ExitCode,
                Log = WriteLog(Slug(o.Project) + ".log", o.Output),
            };
            result.Projects.Add(project);
            return project;
        }

        /// <summary>A data file for the evidence folder: redacted like a log, but never cut, so it stays readable.</summary>
        private string WriteEvidence(string name, string text)
        {
            var dir = Path.Combine(_evidenceRoot ?? request.EvidenceDir, _checkFolder.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir, name), redactor.Redact(text), FileUtil.Utf8NoBom);
            return $"{_checkFolder}/{name}";
        }

        private string WriteLog(string name, string text)
        {
            var dir = Path.Combine(_evidenceRoot ?? request.EvidenceDir, _checkFolder.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(dir);
            var redacted = redactor.Redact(text);
            if (redacted.Length > MaxLogChars)
            {
                var cut = redacted.Length - MaxLogChars;
                redacted = redacted[..(MaxLogChars / 4)] + $"\n\n[... {cut} characters cut ...]\n\n" + redacted[^(MaxLogChars * 3 / 4)..];
            }
            File.WriteAllText(Path.Combine(dir, name), redacted, FileUtil.Utf8NoBom);
            return $"{_checkFolder}/{name}";
        }

        /// <summary>
        /// The test policy (see <see cref="TestPolicy"/>), from the project files alone: a change must not make a test
        /// project break it. A test project that broke it on the base commit already is not the change's fault, unless
        /// the run is the one that makes the repository follow it.
        /// </summary>
        private async Task ConformanceAsync(CheckResult result)
        {
            var policy = request.Stack.TestPolicy;
            if (!policy.IsOn)
            {
                Pass(result, "test policy off");
                return;
            }
            var baseSurvey = await StackSurvey.ReadAsync(request.Repo.Root, request.BaseCommit, request.Stack, ct).ConfigureAwait(false);
            var (broken, known) = TestPolicy.Compare(_survey.Violations, baseSurvey.Violations, request.StrictPolicy);
            foreach (var v in known)
            {
                _report.Warnings.Add($"test policy, already broken on the base commit: {v}");
            }
            if (broken.Count == 0)
            {
                Pass(result, known.Count == 0
                    ? (_survey.TestProjects.Count == 1 ? "the test project follows the test policy" : $"{_survey.TestProjects.Count} test projects follow the test policy")
                    : $"no new test policy violation; {known.Count} from the base commit");
                return;
            }
            if (policy.Enforce == TestPolicy.Warn)
            {
                _report.Warnings.AddRange(broken.Select(v => $"test policy: {v}"));
                Pass(result, $"{broken.Count} test policy violations (enforce: warn)");
                return;
            }
            foreach (var v in broken)
            {
                result.AddFinding(new Finding("test-policy", $"{v.Problem}. The policy: {TestPolicy.Describe(_survey.TestRunner)}.", v.Project));
            }
            result.State = CheckStates.Failed;
            result.Summary = broken.Count == 1 ? "1 test project breaks the test policy" : $"{broken.Count} test projects break the test policy";
        }

        private static void Pass(CheckResult result, string summary)
        {
            result.State = CheckStates.Passed;
            result.Summary = summary;
        }

        private static string? FirstNewFinding(CheckResult result) =>
            result.Findings.FirstOrDefault(f => f.IsNew) is { } f
                ? (f.File is null ? $"{f.Rule}: {f.Message}" : $"{f.File}{(f.Line is null ? "" : $":{f.Line}")}: {f.Rule} {f.Message}").Trim()
                : null;

        private static string Slug(string project) =>
            Path.ChangeExtension(project, null).Replace('/', '_').Replace('\\', '_');

        private static string OutDir(Workspace ws) => Path.Combine(ws.Root, "out");

        private Task<ProcessOutput> DockerAsync(params string[] args) => ProcessRunner.RunAsync("docker", args, ct: ct);

        public async Task CleanUpAsync()
        {
            foreach (var ws in new[] { _head, _base, _proof, _hidden }.OfType<Workspace>())
            {
                try
                {
                    ws.Delete();
                }
                catch (IOException)
                {
                    // Best effort; the next attempt with this name deletes it first.
                }
                catch (UnauthorizedAccessException)
                {
                    // Same.
                }
            }
            await ProcessRunner.RunAsync("docker", ["volume", "rm", "--force", _volume]).ConfigureAwait(false);
        }
    }
}
