using System.Xml;
using System.Xml.Linq;

namespace Factory.Checks;

/// <summary>Reads what a change to Directory.Packages.props (central package management) changed.</summary>
public static class CentralPackages
{
    public const string FileName = "Directory.Packages.props";

    /// <summary>
    /// The packages whose PackageVersion the change added, removed or changed, when that is all it changed. Null when
    /// anything else changed (a property such as transitive pinning, a global package reference, a condition,
    /// a comment), or a version is set from a property: then the file can affect every project.
    /// </summary>
    public static IReadOnlySet<string>? ChangedVersions(string? before, string? after)
    {
        var (oldVersions, oldOthers) = Split(before);
        var (newVersions, newOthers) = Split(after);
        if (oldVersions is null || newVersions is null || !XNode.DeepEquals(oldOthers, newOthers))
        {
            return null;
        }
        var changed = oldVersions.Keys.Union(newVersions.Keys, StringComparer.OrdinalIgnoreCase)
            .Where(key => oldVersions.GetValueOrDefault(key) != newVersions.GetValueOrDefault(key))
            .ToList();
        if (changed.Any(key => (oldVersions.GetValueOrDefault(key) ?? "").Contains("$(", StringComparison.Ordinal)
            || (newVersions.GetValueOrDefault(key) ?? "").Contains("$(", StringComparison.Ordinal)))
        {
            return null;
        }
        return changed.Select(key => key.Split('|')[0]).ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>
    /// The PackageVersion items, keyed by package and condition (a version for one target framework is its own item),
    /// and the document without them.
    /// </summary>
    private static (Dictionary<string, string>? Versions, XDocument? Others) Split(string? text)
    {
        if (text is null)
        {
            return (new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase), new XDocument());
        }
        XDocument doc;
        try
        {
            doc = XDocument.Parse(text);
        }
        catch (XmlException)
        {
            return (null, null);
        }
        var versions = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var e in doc.Descendants().Where(e => e.Name.LocalName == "PackageVersion").ToList())
        {
            var key = $"{(string?)e.Attribute("Include")}|{(string?)e.Attribute("Condition")}|{(string?)e.Parent?.Attribute("Condition")}";
            if ((string?)e.Attribute("Include") is null || (string?)e.Attribute("Version") is not { } version || e.HasElements
                || !versions.TryAdd(key, version))
            {
                return (null, null);
            }
            e.Remove();
        }
        return (versions, doc);
    }
}
