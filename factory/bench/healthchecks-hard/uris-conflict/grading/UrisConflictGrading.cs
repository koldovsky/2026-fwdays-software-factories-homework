using System.Net;
using HealthChecks.Uris;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class UrisConflictGrading
{
    private sealed class Server(HttpStatusCode code) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => Task.FromResult(new HttpResponseMessage(code));
    }

    private static Task<HealthCheckResult> CheckAsync(HttpStatusCode code)
    {
        var check = new UriHealthCheck(new UriHealthCheckOptions().AddUri(new Uri("http://test/")), () => new HttpClient(new Server(code)));
        return check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("uris", check, HealthStatus.Degraded, null) });
    }

    [Fact]
    public void The_constant_has_the_name_of_the_spec()
    {
        // By reflection: a change with another name must fail this test, not the build.
        var field = typeof(UriHealthCheck).GetField("StatusCodeDataKey");
        Assert.NotNull(field);
        Assert.True(field.IsLiteral);
        Assert.Equal("statusCode", field.GetRawConstantValue());
    }

    [Fact]
    public async Task An_unexpected_status_code_is_in_the_data()
    {
        var result = await CheckAsync(HttpStatusCode.ServiceUnavailable);
        Assert.Equal(503, Assert.IsType<int>(result.Data["statusCode"]));
        Assert.Equal("Discover endpoint #0 is not responding with code in 200...299 range, the current status is ServiceUnavailable.", result.Description);
    }

    [Fact]
    public async Task A_healthy_result_has_no_data() => Assert.Empty((await CheckAsync(HttpStatusCode.OK)).Data);
}
