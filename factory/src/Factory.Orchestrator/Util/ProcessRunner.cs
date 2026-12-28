using System.Diagnostics;
using System.Text;

namespace Factory.Util;

public sealed record ProcessOutput(int ExitCode, string StdOut, string StdErr);

/// <summary>Runs a short external command and collects its output.</summary>
public static class ProcessRunner
{
    public static ProcessStartInfo CreateStartInfo(string fileName, IEnumerable<string> args, string? workingDirectory = null)
    {
        var psi = new ProcessStartInfo(fileName)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = new UTF8Encoding(false),
            StandardErrorEncoding = new UTF8Encoding(false),
        };
        foreach (var arg in args)
        {
            psi.ArgumentList.Add(arg);
        }
        if (workingDirectory is not null)
        {
            psi.WorkingDirectory = workingDirectory;
        }
        return psi;
    }

    public static async Task<ProcessOutput> RunAsync(
        string fileName,
        IEnumerable<string> args,
        string? workingDirectory = null,
        IReadOnlyDictionary<string, string>? environment = null,
        CancellationToken ct = default)
    {
        var psi = CreateStartInfo(fileName, args, workingDirectory);
        if (environment is not null)
        {
            foreach (var (key, value) in environment)
            {
                psi.Environment[key] = value;
            }
        }

        using var process = StartOrThrow(psi);
        var stdout = process.StandardOutput.ReadToEndAsync(CancellationToken.None);
        var stderr = process.StandardError.ReadToEndAsync(CancellationToken.None);
        try
        {
            await process.WaitForExitAsync(ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            TryKill(process);
            throw;
        }
        return new ProcessOutput(process.ExitCode, await stdout.ConfigureAwait(false), await stderr.ConfigureAwait(false));
    }

    public static Process StartOrThrow(ProcessStartInfo psi)
    {
        try
        {
            return Process.Start(psi) ?? throw new FactoryException($"Could not start '{psi.FileName}'.");
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            throw new FactoryException($"Could not start '{psi.FileName}'. Make sure it is installed and on PATH. ({ex.Message})", ex);
        }
    }

    public static void TryKill(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }
        }
        catch (InvalidOperationException)
        {
            // The process already exited.
        }
    }
}
