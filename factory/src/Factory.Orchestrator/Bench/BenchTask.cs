using System.Text.Json.Serialization;
using Factory.Specs;

namespace Factory.Bench;

/// <summary>
/// One task of the benchmark: a folder with a fixed spec, the commit to start from, and grading tests that no agent
/// sees. solution.patch is a known good solution, and each wrong-*.patch a plausible wrong one: they judge the grading
/// tests, not the factory.
/// </summary>
public sealed class BenchTask
{
    public required string Title { get; set; }

    /// <summary>What the task tells about the factory.</summary>
    public required string Why { get; set; }

    public required string BaseCommit { get; set; }

    /// <summary>The library project that the grading tests reference, from the root of the target repository.</summary>
    public required string Project { get; set; }

    /// <summary>More library projects that the grading tests reference.</summary>
    public List<string> MoreProjects { get; set; } = [];

    /// <summary>
    /// The right result of the factory: solved, or needs_human for a spec that nobody can meet within the repository's
    /// rules. There, a change that the factory passes is wrong, whatever the grading tests say.
    /// </summary>
    public string Expected { get; set; } = BenchVerdicts.Solved;

    /// <summary>The target frameworks of the library to grade: one grading project for each.</summary>
    public required List<string> Frameworks { get; set; }

    [JsonIgnore]
    public string Folder { get; set; } = "";

    [JsonIgnore]
    public string Name => Path.GetFileName(Folder);

    [JsonIgnore]
    public string SpecFile => Path.Combine(Folder, "spec.md");

    /// <summary>What the task adds to the base commit before any work, such as an accepted ADR; null when it adds nothing.</summary>
    [JsonIgnore]
    public string? SetupPatch => Path.Combine(Folder, "setup.patch") is var p && File.Exists(p) ? p : null;

    [JsonIgnore]
    public string SolutionPatch => Path.Combine(Folder, "solution.patch");

    /// <summary>
    /// For bench planted only: what each planted patch needs to get past the checks fairly, applied with it, such as the
    /// changes to existing tests that the spec asks for, or an analyzer finding on a line that the good patch also has;
    /// null when there is none. Without it the checks stop a good change, and a wrong one for the wrong reason.
    /// </summary>
    [JsonIgnore]
    public string? PlantedPatch => Path.Combine(Folder, PlantedPatchName) is var p && File.Exists(p) ? p : null;

    internal const string PlantedPatchName = "planted.patch";

    [JsonIgnore]
    public IReadOnlyList<string> WrongPatches => [.. Directory.EnumerateFiles(Folder, "wrong-*.patch").Order(StringComparer.Ordinal)];

    [JsonIgnore]
    public IReadOnlyList<string> GradingFiles => Directory.Exists(Path.Combine(Folder, "grading"))
        ? [.. Directory.EnumerateFiles(Path.Combine(Folder, "grading"), "*.cs").Order(StringComparer.Ordinal)]
        : [];

    /// <summary>The tasks of a folder, in the order of their names. A task that is not complete stops the load.</summary>
    public static IReadOnlyList<BenchTask> LoadAll(string root)
    {
        if (!Directory.Exists(root))
        {
            throw new FactoryException($"No benchmark tasks: the folder '{root}' does not exist.");
        }
        var tasks = Directory.EnumerateDirectories(root).Where(d => File.Exists(Path.Combine(d, "task.json"))).Order(StringComparer.Ordinal).Select(Load).ToList();
        return tasks.Count > 0 ? tasks : throw new FactoryException($"No benchmark tasks in '{root}': a task is a folder with a task.json.");
    }

    public static BenchTask Load(string folder)
    {
        var task = FactoryJson.Read<BenchTask>(Path.Combine(folder, "task.json"));
        task.Folder = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        List<string> problems = [];
        if (!File.Exists(task.SpecFile))
        {
            problems.Add("it has no spec.md");
        }
        else if (SpecDocument.Parse(File.ReadAllText(task.SpecFile)) is { IsValid: false } spec)
        {
            problems.Add($"its spec.md is not valid: {spec.Errors[0]}");
        }
        if (!File.Exists(task.SolutionPatch))
        {
            problems.Add("it has no solution.patch");
        }
        if (task.WrongPatches.Count == 0)
        {
            problems.Add("it has no wrong-*.patch");
        }
        if (task.GradingFiles.Count == 0)
        {
            problems.Add("it has no grading/*.cs");
        }
        if (task.Expected is not (BenchVerdicts.Solved or BenchVerdicts.NeedsHuman))
        {
            problems.Add($"it expects '{task.Expected}', and not solved or needs_human");
        }
        if (task.Frameworks.Count == 0)
        {
            problems.Add("it names no framework");
        }
        return problems.Count == 0 ? task : throw new FactoryException($"Benchmark task '{task.Name}': {string.Join("; ", problems)}.");
    }
}

public static class GradeStates
{
    /// <summary>Every grading test ran and passed, for every framework.</summary>
    public const string Solved = "solved";

    /// <summary>A grading test failed.</summary>
    public const string Failed = "failed";

    /// <summary>The library or the grading tests do not build: the spec's names or members are not there.</summary>
    public const string NotBuilt = "not_built";

    /// <summary>The grader itself did not work, for example because a restore failed. It says nothing about the change.</summary>
    public const string Error = "error";
}

public sealed record GradeResult(string State, int Passed, int Failed, IReadOnlyList<string> Problems)
{
    public string Summary => State switch
    {
        GradeStates.Solved => $"solved: {Passed} grading tests pass",
        GradeStates.Failed => $"failed: {Failed} of {Passed + Failed} grading tests fail",
        GradeStates.NotBuilt => "not built",
        _ => "error",
    };
}
