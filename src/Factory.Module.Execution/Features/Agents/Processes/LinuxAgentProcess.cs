using System.ComponentModel;
using System.Runtime.InteropServices;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Features.Cli;
using Microsoft.Win32.SafeHandles;

namespace Factory.Module.Execution.Features.Agents.Processes;

// The agent leads its own session, so it keeps running without the controller and its processes can be found.
internal sealed class LinuxAgentProcess(LinuxAgent process, ProcessIdentity identity) : AgentProcess
{
    internal override ProcessIdentity Identity => identity;
    internal override bool HasExited => process.WaitForExit(0);
    internal override int? ExitCode => process.ExitCode();

    public override void Dispose() => process.Dispose();

    internal static unsafe LinuxAgentProcess Launch(AgentLaunch launch, string directory, string logs,
        TaskUser? user, bool resume)
    {
        using var input = File.OpenHandle(Path.Combine(logs, InputFile), FileMode.Open, FileAccess.Read);
        using var output = OpenLog(Path.Combine(logs, OutputFile), resume);
        using var error = OpenLog(Path.Combine(logs, ErrorFile), resume);
        var scope = LinuxSession.Scope();
        // The agent writes through files the controller opened, which its user could not open itself.
        var executable = launch.Executable;
        IEnumerable<string> arguments = launch.Arguments;
        var environment = launch.Environment.ToDictionary(e => e.Key, e => (string?)e.Value);
        if (user != null)
        {
            arguments = [.. user.SwitchArguments, launch.Executable, .. launch.Arguments];
            executable = TaskUser.Switch;
            user.Apply(environment);
        }

        // Aligned storage for glibc's opaque spawn types and signal set.
        long* actions = stackalloc long[64];
        long* attributes = stackalloc long[64];
        long* signals = stackalloc long[16];
        int child;
        Check(posix_spawn_file_actions_init(actions));
        try
        {
            Check(posix_spawn_file_actions_addchdir_np(actions, directory));
            Check(posix_spawn_file_actions_adddup2(actions, (int)input.DangerousGetHandle(), 0));
            Check(posix_spawn_file_actions_adddup2(actions, (int)output.DangerousGetHandle(), 1));
            Check(posix_spawn_file_actions_adddup2(actions, (int)error.DangerousGetHandle(), 2));
            Check(posix_spawnattr_init(attributes));
            try
            {
                // .NET ignores SIGPIPE. The agent's shell commands expect the default.
                Check(sigemptyset(signals));
                Check(sigaddset(signals, 13));
                Check(posix_spawnattr_setsigdefault(attributes, signals));
                Check(posix_spawnattr_setflags(attributes, 0x80 | 0x04)); // SETSID, SETSIGDEF
                Check(posix_spawn(out child, executable, actions, attributes,
                    [executable, .. arguments, null],
                    [.. environment.Select(e => $"{e.Key}={e.Value}"), null]));
            }
            finally { posix_spawnattr_destroy(attributes); }
        }
        finally { posix_spawn_file_actions_destroy(actions); }

        var process = LinuxAgent.Adopt(child, executable);
        return new(process, new(child, process.Started, scope));
    }

    // The agent inherits the file's position, so a resumed one must start at the end, on a line of its own.
    private static SafeFileHandle OpenLog(string path, bool resume)
    {
        if (!resume || !File.Exists(path))
            return File.OpenHandle(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
        var log = File.OpenHandle(path, FileMode.Open, FileAccess.ReadWrite, FileShare.Read);
        var length = RandomAccess.GetLength(log);
        var last = new byte[1];
        if (length > 0 && RandomAccess.Read(log, last, length - 1) == 1 && last[0] != (byte)'\n')
            RandomAccess.Write(log, "\n"u8, length);
        if (lseek((int)log.DangerousGetHandle(), 0, 2) < 0) // SEEK_END
            throw new Win32Exception(Marshal.GetLastPInvokeError());
        return log;
    }

    internal static LinuxAgentProcess? Find(ProcessIdentity identity)
    {
        // After a reboot or in a new container the process no longer exists.
        if (identity.Scope != LinuxSession.Scope())
            return null;
        var process = LinuxAgent.Open(identity.Pid);
        if (process == null)
            return null;
        if (Stat(identity.Pid) is not { } stat || stat.Start != identity.Started)
        {
            process.Dispose();
            return null;
        }
        return new(process, identity);
    }

    // The agent's session, and descendants that started sessions of their own.
    internal static void KillAll(ProcessIdentity identity)
    {
        var leader = identity.Pid;
        // A session keeps its number reserved while it has members. Another owner means ours is empty.
        if (identity.Scope != LinuxSession.Scope() || Stat(leader) is { } owner && owner.Start != identity.Started)
            return;

        // Stop each one as it is found, so none can start another or move away while the rest are collected.
        var found = new HashSet<int>();
        bool grew;
        do
        {
            grew = false;
            foreach (var path in Directory.EnumerateDirectories("/proc"))
            {
                if (!int.TryParse(Path.GetFileName(path), out var pid) || pid == Environment.ProcessId ||
                    found.Contains(pid) || Stat(pid) is not { Exited: false } stat ||
                    stat.Session != leader && !found.Contains(stat.Parent))
                    continue;
                _ = kill(pid, 19); // SIGSTOP
                found.Add(pid);
                grew = true;
            }
        } while (grew);

        foreach (var pid in found)
            _ = kill(pid, 9); // SIGKILL
        for (var wait = 0; found.Any(pid => Stat(pid) is { Exited: false }); wait++)
        {
            if (wait == 100)
                throw new IOException("Some of the agent's processes did not stop.");
            Thread.Sleep(50);
        }
    }

    private static (bool Exited, int Session, long Start, int Parent)? Stat(int pid)
    {
        try { return LinuxSession.Read(pid); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null; // It ended, or it is not ours to read.
        }
    }

    private static void Check(int error)
    {
        if (error != 0)
            throw new Win32Exception(error);
    }

    [DllImport("libc")]
    private static extern int kill(int pid, int signal);
    [DllImport("libc", SetLastError = true)]
    private static extern long lseek(int fd, long offset, int origin);
    [DllImport("libc")]
    private static extern unsafe int sigemptyset(long* set);
    [DllImport("libc")]
    private static extern unsafe int sigaddset(long* set, int signal);
    [DllImport("libc")]
    private static extern unsafe int posix_spawnattr_setsigdefault(long* attributes, long* set);
    [DllImport("libc")]
    private static extern unsafe int posix_spawn_file_actions_init(long* actions);
    [DllImport("libc")]
    private static extern unsafe int posix_spawn_file_actions_addchdir_np(long* actions, string directory);
    [DllImport("libc")]
    private static extern unsafe int posix_spawn_file_actions_adddup2(long* actions, int source, int target);
    [DllImport("libc")]
    private static extern unsafe int posix_spawn_file_actions_destroy(long* actions);
    [DllImport("libc")]
    private static extern unsafe int posix_spawnattr_init(long* attributes);
    [DllImport("libc")]
    private static extern unsafe int posix_spawnattr_setflags(long* attributes, short flags);
    [DllImport("libc")]
    private static extern unsafe int posix_spawnattr_destroy(long* attributes);
    [DllImport("libc")]
    private static extern unsafe int posix_spawn(out int pid, string path, long* actions, long* attributes,
        string?[] argv, string?[] envp);
}
