using System.Xml;
using System.Xml.Linq;

namespace Factory.Checks;

/// <summary>
/// The .NET projects of a repository and their <c>ProjectReference</c> links, read from the project files
/// without MSBuild. It answers one question: which projects can a change affect?
/// </summary>
public sealed class ProjectGraph
{
    private static readonly string[] ProjectExtensions = [".csproj", ".fsproj", ".vbproj"];
    private static readonly HashSet<string> SkippedDirs = new(StringComparer.OrdinalIgnoreCase) { ".git", "bin", "obj", "node_modules" };

    // Files outside any project that still change how the projects under their folder build.
    private static readonly HashSet<string> BuildFileExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".props", ".targets", ".editorconfig", ".globalconfig", ".ruleset", ".cs", ".vb", ".fs",
    };
    private static readonly HashSet<string> BuildFileNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "global.json", "nuget.config", ".editorconfig",
    };

    private readonly Dictionary<string, HashSet<string>> _references;
    private readonly Dictionary<string, HashSet<string>> _packages;
    private readonly HashSet<string> _sharedPackages;
    private readonly Dictionary<string, List<string>> _projectsByDir;

    private ProjectGraph(List<string> projects, Dictionary<string, HashSet<string>> references, Dictionary<string, HashSet<string>> packages, HashSet<string> sharedPackages)
    {
        Projects = projects;
        _references = references;
        _packages = packages;
        _sharedPackages = sharedPackages;
        _projectsByDir = projects.GroupBy(DirOf, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.ToList(), StringComparer.Ordinal);
    }

    /// <summary>Repository-relative paths with forward slashes, sorted.</summary>
    public IReadOnlyList<string> Projects { get; }

    public IReadOnlySet<string> ReferencesOf(string project) => _references.GetValueOrDefault(project) ?? [];

    public static ProjectGraph Scan(string repoRoot)
    {
        var root = Path.GetFullPath(repoRoot);
        var projects = new List<string>();
        Walk(root, root, projects);
        projects.Sort(StringComparer.Ordinal);

        var byLowerPath = projects.ToDictionary(p => p.ToLowerInvariant(), p => p, StringComparer.Ordinal);
        var references = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        var packages = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var project in projects)
        {
            var doc = Load(Path.Combine(root, project));
            packages[project] = Includes(doc, "PackageReference");
            var refs = new HashSet<string>(StringComparer.Ordinal);
            foreach (var include in ReadReferences(doc))
            {
                var full = Path.GetFullPath(Path.Combine(root, DirOf(project), include.Replace('\\', '/')));
                if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                var relative = Path.GetRelativePath(root, full).Replace('\\', '/');
                if (byLowerPath.TryGetValue(relative.ToLowerInvariant(), out var known))
                {
                    refs.Add(known);
                }
            }
            references[project] = refs;
        }
        // Packages that a shared build file references for many projects at once.
        var shared = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in SharedBuildFiles(root))
        {
            shared.UnionWith(Includes(Load(file), "PackageReference"));
            shared.UnionWith(Includes(Load(file), "GlobalPackageReference"));
        }
        return new ProjectGraph(projects, references, packages, shared);
    }

    /// <summary>The projects whose folder holds the file, at the nearest level up. Empty if no folder above it has a project.</summary>
    public IReadOnlyList<string> OwnersOf(string file)
    {
        for (var dir = DirOf(file); ; dir = DirOf(dir))
        {
            if (_projectsByDir.TryGetValue(dir, out var owners))
            {
                return owners;
            }
            if (dir.Length == 0)
            {
                return [];
            }
        }
    }

    /// <summary>
    /// The projects that own a changed file, and every project that depends on them, dependencies first.
    /// A build file outside any project (Directory.Build.props, .editorconfig, global.json) affects every
    /// project under its folder. Other files outside projects (docs, images) affect none.
    /// </summary>
    /// <param name="centralPackages">
    /// For a changed Directory.Packages.props: the packages whose version it changed, when nothing else in it changed
    /// (see <see cref="CentralPackages.ChangedVersions"/>). Such a change affects only the projects under its folder
    /// that reference one of those packages; without transitive pinning, a version there changes nothing else.
    /// </param>
    public IReadOnlyList<string> Affected(ChangeSet changes, IReadOnlyDictionary<string, IReadOnlySet<string>>? centralPackages = null)
    {
        var start = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in changes.Files)
        {
            var owners = OwnersOf(file.Path);
            if (owners.Count > 0)
            {
                start.UnionWith(owners);
            }
            else if (centralPackages?.GetValueOrDefault(file.Path) is { } ids && !ids.Any(_sharedPackages.Contains))
            {
                var dir = DirOf(file.Path);
                start.UnionWith(Projects.Where(p => (dir.Length == 0 || p.StartsWith(dir + "/", StringComparison.Ordinal)) && _packages[p].Overlaps(ids)));
            }
            else if (IsBuildFile(file.Path))
            {
                var dir = DirOf(file.Path);
                start.UnionWith(Projects.Where(p => dir.Length == 0 || p.StartsWith(dir + "/", StringComparison.Ordinal)));
            }
        }

        // Everything that references an affected project is affected too.
        var dependents = Projects.ToDictionary(p => p, _ => new List<string>(), StringComparer.Ordinal);
        foreach (var (project, refs) in _references)
        {
            foreach (var r in refs)
            {
                dependents[r].Add(project);
            }
        }
        var affected = new HashSet<string>(start, StringComparer.Ordinal);
        var queue = new Queue<string>(start);
        while (queue.Count > 0)
        {
            foreach (var d in dependents[queue.Dequeue()])
            {
                if (affected.Add(d))
                {
                    queue.Enqueue(d);
                }
            }
        }
        return TopologicalOrder(affected);
    }

    /// <summary>Dependencies before the projects that use them, so each build reuses the output of the one before.</summary>
    private List<string> TopologicalOrder(HashSet<string> set)
    {
        var pending = set.ToDictionary(p => p, p => ReferencesOf(p).Count(set.Contains), StringComparer.Ordinal);
        var ordered = new List<string>(set.Count);
        while (pending.Count > 0)
        {
            var ready = pending.Where(kv => kv.Value == 0).Select(kv => kv.Key).Order(StringComparer.Ordinal).ToList();
            if (ready.Count == 0)
            {
                // A reference cycle: MSBuild reports it; keep the rest in name order.
                ordered.AddRange(pending.Keys.Order(StringComparer.Ordinal));
                break;
            }
            foreach (var p in ready)
            {
                ordered.Add(p);
                pending.Remove(p);
            }
            foreach (var p in pending.Keys.ToList())
            {
                pending[p] = ReferencesOf(p).Count(pending.ContainsKey);
            }
        }
        return ordered;
    }

    /// <summary>
    /// A build setting that is not code: MSBuild .props/.targets (Directory.Packages.props among them), analyzer settings,
    /// global.json, nuget.config. Code files are left out: an unowned one is linked into projects, often test projects.
    /// </summary>
    public static bool IsBuildSetting(string path) =>
        IsBuildFile(path) && Path.GetExtension(path).ToLowerInvariant() is not (".cs" or ".vb" or ".fs");

    private static bool IsBuildFile(string path)
    {
        var name = Path.GetFileName(path);
        return BuildFileNames.Contains(name) || BuildFileExtensions.Contains(Path.GetExtension(name));
    }

    private static void Walk(string root, string dir, List<string> projects)
    {
        IEnumerable<string> files, dirs;
        try
        {
            files = Directory.EnumerateFiles(dir);
            dirs = Directory.EnumerateDirectories(dir);
        }
        catch (UnauthorizedAccessException)
        {
            return;
        }
        projects.AddRange(files
            .Where(f => ProjectExtensions.Contains(Path.GetExtension(f), StringComparer.OrdinalIgnoreCase))
            .Select(f => Path.GetRelativePath(root, f).Replace('\\', '/')));
        foreach (var sub in dirs.Where(d => !SkippedDirs.Contains(Path.GetFileName(d))))
        {
            Walk(root, sub, projects);
        }
    }

    private static XDocument? Load(string file)
    {
        try
        {
            return XDocument.Load(file);
        }
        catch (Exception e) when (e is XmlException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static HashSet<string> Includes(XDocument? doc, string item) =>
        new((doc?.Descendants() ?? []).Where(e => e.Name.LocalName == item).Select(e => (string?)e.Attribute("Include")).OfType<string>(), StringComparer.OrdinalIgnoreCase);

    /// <summary>The .props and .targets files outside the projects' own files, such as Directory.Build.props.</summary>
    private static IEnumerable<string> SharedBuildFiles(string root)
    {
        var stack = new Stack<string>([root]);
        while (stack.Count > 0)
        {
            var dir = stack.Pop();
            string[] files, dirs;
            try
            {
                files = Directory.GetFiles(dir);
                dirs = Directory.GetDirectories(dir);
            }
            catch (UnauthorizedAccessException)
            {
                continue;
            }
            foreach (var f in files.Where(f => Path.GetExtension(f) is ".props" or ".targets"))
            {
                yield return f;
            }
            foreach (var d in dirs.Where(d => !SkippedDirs.Contains(Path.GetFileName(d))))
            {
                stack.Push(d);
            }
        }
    }

    private static IEnumerable<string> ReadReferences(XDocument? doc)
    {
        if (doc is null)
        {
            return [];
        }
        return doc.Descendants()
            .Where(e => e.Name.LocalName == "ProjectReference")
            .Select(e => (string?)e.Attribute("Include"))
            .OfType<string>()
            .SelectMany(v => v.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            // A path built from MSBuild properties or wildcards cannot be resolved without MSBuild.
            .Where(v => !v.Contains("$(", StringComparison.Ordinal) && !v.Contains('*', StringComparison.Ordinal))
            .ToList();
    }

    private static string DirOf(string path)
    {
        var i = path.LastIndexOf('/');
        return i < 0 ? "" : path[..i];
    }
}
