using System.Diagnostics;
using HealthChecks.Network;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class SslCancelGrading
{
    private const string Invalid = "Ssl certificate not present or not valid for 127.0.0.1:";

    private static Task<HealthCheckResult> CheckAsync(SslHealthCheckOptions options, CancellationToken ct)
    {
        var check = new SslHealthCheck(options);
        return check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("ssl", check, HealthStatus.Degraded, null) }, ct);
    }

    /// <summary>Cancels only when the server has the connection, so the handshake is what the cancellation meets.</summary>
    private static async Task<(HealthCheckResult Result, TimeSpan After)> CancelInHandshakeAsync(SslHealthCheckOptions options, LocalServer silent)
    {
        using var cts = new CancellationTokenSource();
        var pending = CheckAsync(options, cts.Token);
        var wait = Stopwatch.StartNew();
        while (silent.Connections == 0 && wait.Elapsed < TimeSpan.FromSeconds(10))
        {
            await Task.Delay(20);
        }
        Assert.Equal(1, silent.Connections);
        await Task.Delay(300);
        Assert.False(pending.IsCompleted, "the check must wait for the handshake");
        var clock = Stopwatch.StartNew();
        cts.Cancel();
        return (await pending.WaitAsync(TimeSpan.FromSeconds(5)), clock.Elapsed);
    }

    private static void AssertCancelled(HealthCheckResult result)
    {
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.IsAssignableFrom<OperationCanceledException>(result.Exception);
        Assert.DoesNotContain(Invalid, result.Description ?? "", StringComparison.Ordinal);
    }

    [Fact]
    public async Task Cancelling_a_silent_handshake_ends_the_check_with_the_cancellation()
    {
        using var silent = new LocalServer(Answer.Never);
        var (result, after) = await CancelInHandshakeAsync(new SslHealthCheckOptions().AddHost("127.0.0.1", silent.Port), silent);
        AssertCancelled(result);
        Assert.True(after < TimeSpan.FromSeconds(5), $"took {after}");
    }

    [Fact]
    public async Task Cancelling_the_handshake_of_the_second_host_ends_the_check_too()
    {
        using var closes = new LocalServer(Answer.Close);
        using var silent = new LocalServer(Answer.Never);
        var options = new SslHealthCheckOptions().AddHost("127.0.0.1", closes.Port).AddHost("127.0.0.1", silent.Port).WithCheckAllHosts();
        var (result, _) = await CancelInHandshakeAsync(options, silent);
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.IsAssignableFrom<OperationCanceledException>(result.Exception);
        Assert.DoesNotContain($"{Invalid}{silent.Port}", result.Description ?? "", StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(Answer.Close)]
    [InlineData(Answer.SelfSigned)]
    public async Task Another_handshake_failure_is_still_an_invalid_certificate(Answer answer)
    {
        using var server = new LocalServer(answer);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var result = await CheckAsync(new SslHealthCheckOptions().AddHost("127.0.0.1", server.Port), cts.Token);
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.Null(result.Exception);
        Assert.Contains($"{Invalid}{server.Port}", result.Description, StringComparison.Ordinal);
    }

    [Fact]
    public void The_public_members_of_the_check_did_not_change() =>
        Assert.Equal(["CheckHealthAsync"], typeof(SslHealthCheck).GetMethods().Where(m => m.DeclaringType == typeof(SslHealthCheck)).Select(m => m.Name));
}
