using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;

namespace Factory.Infrastructure.Local;

// In the production container every folder an agent's code runs in has a Linux user of its own. The controller
// runs as root and starts everything there as that user. Elsewhere this is off and all of it runs as the controller.
public sealed class TaskUsers
{
    private const int First = 20000;
    // The group of users that run checks, made by the image.
    private const string CheckGroup = "factory-check";
    private static readonly string[] SharedTemp = ["/tmp", "/var/tmp", "/dev/shm"];
    private readonly Lock gate = new();
    private readonly string? data;

    private TaskUsers(string? data) => this.data = data;

    public static TaskUsers Off { get; } = new(null);

    public bool Enabled => data != null;

    // From here on every file the controller creates is private to it, unless it is opened up on purpose.
    public static TaskUsers Isolated(string dataDirectory)
    {
        if (!OperatingSystem.IsLinux() || Environment.UserName != "root")
            throw new InvalidOperationException(
                "A user for each task needs Linux and a controller that runs as root, as in the container.");
        _ = umask(0b000_111_111);
        var data = Path.GetFullPath(dataDirectory);
        Directory.CreateDirectory(data);
        Traversable(data);
        return new(data);
    }

    // The user of a working folder. The same folder keeps its number when the container is replaced, so the
    // files on the volume still belong to it.
    public TaskUser? For(string folder, bool check = false)
    {
        if (data == null)
            return null;
        folder = Path.GetFullPath(folder);
        var home = folder + ".home";
        lock (gate)
        {
            var number = Number(folder, add: true)!.Value;
            var name = $"factory-{number}";
            // The account list is part of the container, not of the volume.
            if (!File.ReadLines("/etc/passwd").Any(line => line.StartsWith(name + ":", StringComparison.Ordinal)))
            {
                var id = number.ToString(CultureInfo.InvariantCulture);
                Run("groupadd", "--gid", id, name);
                Run("useradd", ["--uid", id, "--gid", id, "--home-dir", home, "--no-create-home", "--no-log-init",
                    "--shell", "/bin/sh", .. check ? new[] { "--groups", CheckGroup } : [], name]);
            }
            // Its parents may be passed through but not listed.
            var parent = Path.GetDirectoryName(folder)!;
            Directory.CreateDirectory(parent);
            for (var open = parent; open.Length > data.Length; open = Path.GetDirectoryName(open)!)
                Traversable(open);
            var user = new TaskUser(number, home);
            if (!Directory.Exists(home))
            {
                Directory.CreateDirectory(home);
                user.Give(home);
            }
            return user;
        }
    }

    // The folder's user, when it has one already.
    public TaskUser? Find(string folder)
    {
        if (data == null)
            return null;
        folder = Path.GetFullPath(folder);
        lock (gate)
            return Number(folder, add: false) is { } number ? new(number, folder + ".home") : null;
    }

    // Ends every process of the user and removes what it left in folders that everyone can write to.
    public static void CleanUp(TaskUser user)
    {
        for (var wait = 0; Processes(user.Id).Any(); wait++)
        {
            if (wait == 100)
                throw new IOException($"Some processes of user {user.Id} did not stop.");
            // A signal to -1 reaches every process the user may signal, which is its own and not the sender.
            Start(TaskUser.Switch, [.. user.SwitchArguments, "/bin/bash", "-c", "kill -9 -1"]);
            Thread.Sleep(50);
        }
        foreach (var folder in SharedTemp.Where(Directory.Exists))
            Start("find", folder, "-xdev", "-mindepth", "1", "-user",
                user.Id.ToString(CultureInfo.InvariantCulture), "-delete");
    }

    private static IEnumerable<string> Processes(int user)
    {
        var owner = $"Uid:\t{user}\t";
        foreach (var path in Directory.EnumerateDirectories("/proc"))
        {
            if (!int.TryParse(Path.GetFileName(path), out _))
                continue;
            string[] status;
            try { status = File.ReadAllLines(Path.Combine(path, "status")); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { continue; }
            // An ended process waiting to be collected can no longer do anything.
            if (status.Any(line => line.StartsWith(owner, StringComparison.Ordinal)) &&
                !status.Any(line => line.StartsWith("State:\tZ", StringComparison.Ordinal)))
                yield return path;
        }
    }

    // One line per folder: its user number and path. A command and the server may both add to it.
    private int? Number(string folder, bool add)
    {
        var path = Path.Combine(data!, "users");
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                using var file = new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                using var reader = new StreamReader(file);
                var lines = reader.ReadToEnd().Split('\n', StringSplitOptions.RemoveEmptyEntries);
                foreach (var line in lines)
                    if (line.Split('\t', 2) is [var found, var owned] && owned == folder)
                        return int.Parse(found, CultureInfo.InvariantCulture);
                if (!add)
                    return null;
                var number = First + lines.Length;
                using var writer = new StreamWriter(file);
                writer.Write($"{number}\t{folder}\n");
                writer.Flush();
                file.Flush(flushToDisk: true);
                return number;
            }
            catch (IOException) when (attempt < 100)
            {
                Thread.Sleep(50);
            }
        }
    }

    private static void Traversable(string directory)
    {
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(directory, UnixFileMode.UserRead | UnixFileMode.UserWrite |
                UnixFileMode.UserExecute | UnixFileMode.GroupExecute | UnixFileMode.OtherExecute);
    }

    internal static void Run(string executable, params string[] arguments)
    {
        if (Start(executable, arguments) is var code && code != 0)
            throw new IOException($"{executable} exited with code {code}.");
    }

    private static int Start(string executable, params string[] arguments)
    {
        // A folder every user can enter. The controller's own is closed to the task's user.
        using var process = Process.Start(new ProcessStartInfo(executable, arguments) { WorkingDirectory = "/" })
            ?? throw new IOException($"Could not start {executable}.");
        process.WaitForExit();
        return process.ExitCode;
    }

    [DllImport("libc")]
    private static extern int umask(int mask);
}

public sealed record TaskUser(int Id, string Home)
{
    // Changes the user and then becomes the command, so the process keeps its number.
    public const string Switch = "/usr/bin/setpriv";

    public string[] SwitchArguments => [$"--reuid={Id}", $"--regid={Id}", "--init-groups", "--"];

    // What the user's programs get instead of the controller's own home and caches.
    public void Apply(IDictionary<string, string?> environment)
    {
        environment["HOME"] = Home;
        environment["USER"] = environment["LOGNAME"] = $"factory-{Id}";
        environment.Remove("NUGET_PACKAGES");
    }

    // For a tool that takes a command as one line of shell, such as Git's --upload-pack.
    public string CommandLine(string program) =>
        $"/usr/bin/env HOME='{Home.Replace("'", "'\\''")}' {Switch} {string.Join(' ', SwitchArguments)} {program}";

    // Symbolic links are changed themselves, never what they point to.
    public void Give(string directory)
    {
        TaskUsers.Run("chown", "-R", "-h", $"{Id}:{Id}", directory);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
    }
}
