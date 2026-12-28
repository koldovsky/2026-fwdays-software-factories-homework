using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Factory;

/// <summary>An expected failure with a message that is safe to show to the operator.</summary>
/// <summary>The request matches an earlier run, and the run was not started.</summary>
public sealed class DuplicateRequestException(string message, IReadOnlyList<string> runIds) : FactoryException(message)
{
    public IReadOnlyList<string> RunIds { get; } = runIds;
}

public class FactoryException : Exception
{
    public FactoryException() { }
    public FactoryException(string message) : base(message) { }
    public FactoryException(string message, Exception inner) : base(message, inner) { }
}

public static partial class Hashing
{
    public static string Sha256(string text) => Sha256(Encoding.UTF8.GetBytes(text));

    public static string Sha256(ReadOnlySpan<byte> bytes) =>
        "sha256:" + Convert.ToHexStringLower(SHA256.HashData(bytes));

    public static string Sha256File(string path)
    {
        using var stream = File.OpenRead(path);
        return "sha256:" + Convert.ToHexStringLower(SHA256.HashData(stream));
    }

    /// <summary>Hash of a request after trimming, collapsing whitespace and lowercasing, for the exact duplicate check.</summary>
    public static string RequestHash(string request) =>
        Sha256(Whitespace().Replace(request.Trim(), " ").ToLowerInvariant());

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
}

public static class FactoryJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        NewLine = "\n",
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    public static T Read<T>(string path) =>
        JsonSerializer.Deserialize<T>(File.ReadAllText(path), Options)
        ?? throw new FactoryException($"'{path}' is empty or not valid JSON.");

    /// <summary>Writes through a temporary file so a reader never sees half a file.</summary>
    public static void Write<T>(string path, T value) => FileUtil.WriteAtomic(path, JsonSerializer.Serialize(value, Options) + "\n");
}

public static class FileUtil
{
    public static readonly UTF8Encoding Utf8NoBom = new(false);

    public static void WriteAtomic(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, content, Utf8NoBom);
        File.Move(tmp, path, overwrite: true);
    }

    /// <summary>Deletes a directory tree, including read-only files such as git objects.</summary>
    public static void DeleteDirectory(string path)
    {
        if (!Directory.Exists(path))
        {
            return;
        }
        foreach (var file in Directory.EnumerateFiles(path, "*", SearchOption.AllDirectories))
        {
            File.SetAttributes(file, FileAttributes.Normal);
        }
        Directory.Delete(path, recursive: true);
    }
}

/// <summary>Where the factory keeps local working files that are not part of any repository.</summary>
public static class FactoryPaths
{
    /// <summary><c>FACTORY_HOME</c>, or <c>%LOCALAPPDATA%\factory</c>.</summary>
    public static string Home =>
        Environment.GetEnvironmentVariable("FACTORY_HOME") is { Length: > 0 } home
            ? Path.GetFullPath(home)
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "factory");

    public static string WorkspacesRoot => Path.Combine(Home, "workspaces");
}

public static class FactoryInfo
{
    public static string Version { get; } =
        typeof(FactoryInfo).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0]
        ?? "0.0.0";
}
