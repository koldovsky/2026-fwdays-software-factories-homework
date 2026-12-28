using System.Diagnostics;
using System.Text;

namespace Factory.Module.Execution.Features.Agents;

// A short question to a CLI that calls no model. Unlike a project command, whose output only needs its end,
// the whole answer is read: a model catalog is close to a megabyte.
internal static class AgentQuery
{
    private static readonly TimeSpan Limit = TimeSpan.FromSeconds(60);
    private const int LargestAnswer = 8 * 1024 * 1024;

    public static async Task<string> RunAsync(AgentLaunch launch, CancellationToken token)
    {
        var start = new ProcessStartInfo(launch.Executable, launch.Arguments)
        {
            // Away from any project, so that no project's settings shape the answer.
            WorkingDirectory = Path.GetTempPath(), UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false), StandardOutputEncoding = Encoding.UTF8
        };
        start.Environment.Clear();
        foreach (var (key, value) in launch.Environment)
            start.Environment[key] = value;

        using var process = Process.Start(start) ?? throw new IOException($"Could not start {launch.Executable}.");
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(token);
        limit.CancelAfter(Limit);
        try
        {
            // Read while writing, so that neither side waits on a full pipe.
            var output = ReadAsync(process.StandardOutput, limit.Token);
            var errors = process.StandardError.BaseStream.CopyToAsync(Stream.Null, limit.Token);
            await process.StandardInput.WriteAsync(launch.Input.AsMemory(), limit.Token);
            process.StandardInput.Close();
            var answer = await output;
            await errors;
            await process.WaitForExitAsync(limit.Token);
            return process.ExitCode == 0 ? answer
                : throw new InvalidOperationException($"The CLI ended with exit code {process.ExitCode}.");
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new TimeoutException($"The CLI did not answer within {Limit.TotalSeconds:0} seconds.");
        }
        finally
        {
            if (!process.HasExited)
                process.Kill(entireProcessTree: true);
        }
    }

    private static async Task<string> ReadAsync(StreamReader reader, CancellationToken token)
    {
        var text = new StringBuilder();
        var buffer = new char[4096];
        int count;
        while ((count = await reader.ReadAsync(buffer, token)) > 0)
        {
            if (text.Length + count > LargestAnswer)
                throw new InvalidOperationException("The CLI's answer is too large.");
            text.Append(buffer, 0, count);
        }
        return text.ToString();
    }
}
