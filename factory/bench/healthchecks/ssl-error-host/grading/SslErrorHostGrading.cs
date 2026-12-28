using System.Net.Sockets;
using HealthChecks.Network;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class SslErrorHostGrading
{
    private static Task<HealthCheckResult> CheckAsync(SslHealthCheckOptions options, HealthStatus failure = HealthStatus.Degraded, CancellationToken ct = default)
    {
        var check = new SslHealthCheck(options);
        return check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("ssl", check, failure, null) }, ct).WaitAsync(TimeSpan.FromSeconds(10));
    }

    [Theory]
    [InlineData(HealthStatus.Degraded)]
    [InlineData(HealthStatus.Unhealthy)]
    public async Task A_refused_connection_names_the_host_and_keeps_the_exception_and_status(HealthStatus failure)
    {
        var port = LocalServer.ClosedPort();
        var result = await CheckAsync(new SslHealthCheckOptions().AddHost("127.0.0.1", port), failure);
        Assert.Equal(failure, result.Status);
        Assert.IsAssignableFrom<SocketException>(result.Exception);
        Assert.Contains($"127.0.0.1:{port}", result.Description, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Only_the_first_host_that_threw_is_named(bool all)
    {
        var (a, b) = (LocalServer.ClosedPort(), LocalServer.ClosedPort());
        var options = new SslHealthCheckOptions().AddHost("127.0.0.1", a).AddHost("127.0.0.1", b);
        var result = await CheckAsync(all ? options.WithCheckAllHosts() : options);
        Assert.Contains($"127.0.0.1:{a}", result.Description, StringComparison.Ordinal);
        Assert.DoesNotContain($"127.0.0.1:{b}", result.Description, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_host_that_threw_is_named_when_it_is_not_the_first_one()
    {
        using var closes = new LocalServer(Answer.Close);
        var port = LocalServer.ClosedPort();
        var options = new SslHealthCheckOptions().AddHost("127.0.0.1", closes.Port).AddHost("127.0.0.1", port).WithCheckAllHosts();
        var result = await CheckAsync(options);
        Assert.IsAssignableFrom<SocketException>(result.Exception);
        Assert.Contains($"127.0.0.1:{port}", result.Description, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_cancelled_check_names_the_host()
    {
        var port = LocalServer.ClosedPort();
        var result = await CheckAsync(new SslHealthCheckOptions().AddHost("127.0.0.1", port), ct: new CancellationToken(canceled: true));
        Assert.IsAssignableFrom<OperationCanceledException>(result.Exception);
        Assert.Contains($"127.0.0.1:{port}", result.Description, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_invalid_certificate_is_still_reported_as_before()
    {
        using var server = new LocalServer(Answer.SelfSigned);
        var result = await CheckAsync(new SslHealthCheckOptions().AddHost("127.0.0.1", server.Port));
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.Null(result.Exception);
        Assert.Contains($"Ssl certificate not present or not valid for 127.0.0.1:{server.Port}", result.Description, StringComparison.Ordinal);
    }
}
