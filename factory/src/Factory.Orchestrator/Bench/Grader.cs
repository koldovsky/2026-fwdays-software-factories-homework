using System.Globalization;
using Factory.Agents;
using Factory.Checks;
using Factory.Store;
using Factory.Util;
using Factory.Workspaces;

namespace Factory.Bench;

public interface IGrader
{
    Task<GradeResult> GradeAsync(TargetRepo repo, string branch, string commit, BenchTask task, IReadOnlyList<string> patches, string evidenceDir, CancellationToken ct);
}

/// <summary>
/// Runs a task's grading tests on a state of the target repository, in the sandbox. The tests are in projects of their
/// own, outside the repository's test projects and build settings, so nothing that an agent changed there can stop or
/// skip them, and they need nothing from its tests.
/// </summary>
public sealed class Grader(DockerOptions docker) : IGrader
{
    private const string Folder = ".bench-grading";

    private readonly SemaphoreSlim _egress = new(1);

    /// <summary>Grades <paramref name="commit"/> with <paramref name="patches"/> applied in order. Logs go to <paramref name="evidenceDir"/>.</summary>
    public async Task<GradeResult> GradeAsync(TargetRepo repo, string branch, string commit, BenchTask task, IReadOnlyList<string> patches, string evidenceDir, CancellationToken ct)
    {
        if (docker.Network is null)
        {
            // One at a time: parallel grades would each start the proxy.
            await _egress.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                await EgressProxy.EnsureAsync(docker.Egress, ct).ConfigureAwait(false);
            }
            finally
            {
                _egress.Release();
            }
        }
        var name = $"bench-{task.Name}-{Guid.NewGuid().ToString("N")[..8]}";
        // A volume for each grade: code of the change could write into the packages folder.
        var volume = $"factory-nuget-{name}";
        Workspace? ws = null;
        try
        {
            var created = await ProcessRunner.RunAsync("docker", ["volume", "create", "--label", "factory.role=checks", volume], ct: ct).ConfigureAwait(false);
            if (created.ExitCode != 0)
            {
                throw new FactoryException($"Could not create the Docker volume '{volume}': {created.StdErr.Trim()}");
            }
            ws = await Workspace.CreateAsync(repo, name, branch, commit, "factory/bench-grade").ConfigureAwait(false);
            foreach (var patch in patches)
            {
                await Git.RunAsync(ws.Path, "apply", "--whitespace=nowarn", patch).ConfigureAwait(false);
            }
            Directory.CreateDirectory(evidenceDir);
            return new[] { task.Project }.Concat(task.MoreProjects).FirstOrDefault(p => !File.Exists(Path.Combine(ws.Path, p.Replace('/', Path.DirectorySeparatorChar)))) is { } missing
                ? new GradeResult(GradeStates.NotBuilt, 0, 0, [$"{missing} does not exist"])
                : await RunAsync(ws, name, volume, task, evidenceDir, ct).ConfigureAwait(false);
        }
        finally
        {
            ws?.Delete();
            await ProcessRunner.RunAsync("docker", ["volume", "rm", "--force", volume]).ConfigureAwait(false);
        }
    }

    private async Task<GradeResult> RunAsync(Workspace ws, string name, string volume, BenchTask task, string evidenceDir, CancellationToken ct)
    {
        var projects = WriteProjects(ws.Path, task);
        var outDir = Path.Combine(ws.Root, "out");
        Directory.CreateDirectory(outDir);
        var container = new CheckContainer(docker);
        async Task<IReadOnlyList<CommandOutcome>> Step(string step, bool network, IEnumerable<string> of, Func<string, int, IReadOnlyList<string>> command)
        {
            var outcomes = await container.RunAsync($"factory-{name}-{step}", ws.Path, outDir, volume, step, network,
                [.. of.Select((p, i) => new ProjectCommand(p, command(p, i)))], TimeSpan.FromMinutes(10), ct).ConfigureAwait(false);
            foreach (var o in outcomes)
            {
                File.WriteAllText(Path.Combine(evidenceDir, $"{step}-{Path.GetFileNameWithoutExtension(o.Project)}.log"), o.Output, FileUtil.Utf8NoBom);
            }
            return outcomes;
        }

        var restored = await Step("restore", true, projects, (p, _) => ["dotnet", "restore", p, "-nologo"]).ConfigureAwait(false);
        if (restored.FirstOrDefault(o => o.ExitCode != 0) is { } bad)
        {
            // A package that the change asks for may not exist, or the network may be down: a person must look.
            return new GradeResult(GradeStates.Error, 0, 0, [$"restore failed for {bad.Project} (exit code {bad.ExitCode?.ToString(CultureInfo.InvariantCulture) ?? "none"})"]);
        }
        var built = await Step("build", false, projects, (p, _) => ["dotnet", "build", p, "--no-restore", "-nologo", "-v", "q", "-clp:NoSummary"]).ConfigureAwait(false);
        if (built.Any(o => o.ExitCode is null))
        {
            return new GradeResult(GradeStates.Error, 0, 0, ["the build did not end in time"]);
        }
        if (built.Any(o => o.ExitCode != 0))
        {
            return new GradeResult(GradeStates.NotBuilt, 0, 0,
                [.. built.Where(o => o.ExitCode != 0).SelectMany(o => ToolOutput.ReadBuildErrors(o.Output, CheckContainer.Workspace)).Select(f => $"{f.File}: {f.Rule}: {f.Message}").Distinct().Take(10)]);
        }
        var ran = await Step("test", false, projects, (p, i) =>
            ["dotnet", "test", p, "--no-build", "-nologo", "--logger", "trx;LogFileName=results.trx", "--results-directory", $"{CheckContainer.Out}/test/results-{i + 1}", "--blame-hang-timeout", "3m"]).ConfigureAwait(false);
        var runs = ran.Select((o, i) =>
        {
            var trx = Path.Combine(outDir, "test", $"results-{i + 1}", "results.trx");
            IReadOnlyList<TestOutcome> results = [];
            if (File.Exists(trx))
            {
                File.Copy(trx, Path.Combine(evidenceDir, $"{Path.GetFileNameWithoutExtension(o.Project)}.trx"), overwrite: true);
                results = ToolOutput.ReadTrx(File.ReadAllText(trx));
            }
            return (o.Project, o.ExitCode, Results: results);
        }).ToList();
        return Judge(runs);
    }

    /// <summary>Solved only when each project's tests ran, all of them passed, and the test command agrees.</summary>
    internal static GradeResult Judge(IReadOnlyList<(string Project, int? ExitCode, IReadOnlyList<TestOutcome> Results)> runs)
    {
        var passed = runs.Sum(r => r.Results.Count(t => t.Outcome == "Passed"));
        List<string> problems = [];
        foreach (var (project, exit, results) in runs)
        {
            var of = Path.GetFileNameWithoutExtension(project);
            problems.AddRange(results.Where(t => t.Outcome != "Passed").Select(t => $"{of}: {t.Key}: {t.Message ?? t.Outcome}"));
            // A crash or a hang leaves no result for the test that caused it: the change fails, not the grader.
            if (results.Count == 0 || (exit != 0 && results.All(t => t.Outcome == "Passed")))
            {
                problems.Add($"{of}: the test run did not end normally (exit code {exit?.ToString(CultureInfo.InvariantCulture) ?? "none"}, {results.Count} results)");
            }
        }
        return new GradeResult(problems.Count == 0 && runs.Count > 0 ? GradeStates.Solved : GradeStates.Failed, passed, problems.Count, problems);
    }

    /// <summary>One project for each framework of the library, all with the same tests. Its own build files stop the repository's.</summary>
    private static List<string> WriteProjects(string repoDir, BenchTask task)
    {
        var root = Path.Combine(repoDir, Folder);
        FileUtil.DeleteDirectory(root);
        Directory.CreateDirectory(root);
        File.WriteAllText(Path.Combine(root, "Directory.Build.props"), "<Project />\n", FileUtil.Utf8NoBom);
        File.WriteAllText(Path.Combine(root, "Directory.Build.targets"), "<Project />\n", FileUtil.Utf8NoBom);
        File.WriteAllText(Path.Combine(root, "Directory.Packages.props"), "<Project />\n", FileUtil.Utf8NoBom);
        File.WriteAllText(Path.Combine(root, ".editorconfig"), "root = true\n", FileUtil.Utf8NoBom);
        List<string> projects = [];
        foreach (var framework in task.Frameworks)
        {
            var dir = Path.Combine(root, framework);
            Directory.CreateDirectory(dir);
            foreach (var file in task.GradingFiles)
            {
                File.Copy(file, Path.Combine(dir, Path.GetFileName(file)));
            }
            var project = $"{Folder}/{framework}/grading-{framework}.csproj";
            File.WriteAllText(Path.Combine(repoDir, project.Replace('/', Path.DirectorySeparatorChar)), $"""
                <Project Sdk="Microsoft.NET.Sdk">
                  <PropertyGroup>
                    <TargetFramework>net8.0</TargetFramework>
                    <Nullable>enable</Nullable>
                    <ImplicitUsings>enable</ImplicitUsings>
                    <IsPackable>false</IsPackable>
                    <NuGetAudit>false</NuGetAudit>
                    <ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>
                  </PropertyGroup>
                  <ItemGroup>
                    <!-- Dependency injection and HTTP come from the framework: a package version here could clash with the change's. -->
                    <FrameworkReference Include="Microsoft.AspNetCore.App" />
                  </ItemGroup>
                  <ItemGroup>
                    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.8.0" />
                    <PackageReference Include="xunit" Version="2.9.2" />
                    <PackageReference Include="xunit.runner.visualstudio" Version="2.8.2" />
                  </ItemGroup>
                  <ItemGroup>
                    {string.Concat(new[] { task.Project }.Concat(task.MoreProjects).Select(p => $"<ProjectReference Include=\"../../{p}\" SetTargetFramework=\"TargetFramework={framework}\" />"))}
                  </ItemGroup>
                </Project>

                """, FileUtil.Utf8NoBom);
            projects.Add(project);
        }
        return projects;
    }
}

/// <summary>One state of a task that the grading tests must tell apart, and what they said.</summary>
public sealed record BenchCheck(string Task, string Variant, bool MustBeSolved, GradeResult Result)
{
    /// <summary>
    /// The solution is solved. The base commit is not; there, a missing project or member is a fair reason. A wrong
    /// solution must build and fail a test: one that does not build shows nothing about the tests.
    /// </summary>
    public bool Ok => MustBeSolved ? Result.State == GradeStates.Solved
        : Result.State == GradeStates.Failed || (Variant == BenchChecks.Base && Result.State == GradeStates.NotBuilt);
}

/// <summary>Judges the grading tests of tasks: they must fail on the base commit, pass on the solution, and fail on each wrong solution.</summary>
public static class BenchChecks
{
    public const string Base = "base";

    public static async Task<IReadOnlyList<BenchCheck>> RunAsync(Grader grader, TargetRepo repo, IReadOnlyList<BenchTask> tasks, string evidenceDir, int parallel, IProgress<BenchCheck>? progress, CancellationToken ct)
    {
        var variants = tasks.SelectMany(t => new (BenchTask Task, string Name, bool Solved, string? Patch)[]
        {
            (t, Base, false, null),
            (t, "solution", true, t.SolutionPatch),
        }.Concat(t.WrongPatches.Select(p => (Task: t, Name: Path.GetFileNameWithoutExtension(p), Solved: false, Patch: (string?)p)))).ToList();
        using var slots = new SemaphoreSlim(parallel);
        return await Task.WhenAll(variants.Select(async v =>
        {
            await slots.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                List<string> patches = [.. new[] { v.Task.SetupPatch, v.Patch }.OfType<string>()];
                var result = await grader.GradeAsync(repo, "(detached)", v.Task.BaseCommit, v.Task, patches, Path.Combine(evidenceDir, v.Task.Name, v.Name), ct).ConfigureAwait(false);
                var check = new BenchCheck(v.Task.Name, v.Name, v.Solved, result);
                progress?.Report(check);
                return check;
            }
            finally
            {
                slots.Release();
            }
        })).ConfigureAwait(false);
    }
}
