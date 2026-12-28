using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class PrometheusGrading
{
    private static string New(string prefix) => prefix + Guid.NewGuid().ToString("N")[..10];

    private static HealthReport Report(params (string Name, HealthStatus Status)[] checks) =>
        new(checks.ToDictionary(c => c.Name, c => new HealthReportEntry(c.Status, null, TimeSpan.FromSeconds(3), null, null)), TimeSpan.FromSeconds(3));

    private static async Task<string> WriteAsync(string package, HealthReport report)
    {
        var context = new DefaultHttpContext();
        using var body = new MemoryStream();
        context.Response.Body = body;
        await (package == "metrics"
            ? HealthChecks.Prometheus.Metrics.PrometheusResponseWriter.WritePrometheusResultText(context, report)
            : HealthChecks.Publisher.Prometheus.PrometheusResponseWriter.WritePrometheusResultText(context, report));
        return System.Text.Encoding.UTF8.GetString(body.ToArray());
    }

    private static void AssertSeries(string output, string check, int value)
    {
        Assert.Matches($"(?m)^healthcheck\\{{healthcheck=\"{check}\"\\}} {value}\\r?$", output);
        Assert.Matches($"(?m)^healthcheck_duration_seconds\\{{healthcheck=\"{check}\"\\}} 3\\r?$", output);
    }

    private static IEnumerable<string> Checks(string output) => Regex.Matches(output, "healthcheck=\"([^\"]+)\"").Select(m => m.Groups[1].Value).Distinct().Order();

    private static void AssertOneTypeEach(string output)
    {
        var types = Regex.Matches(output, "(?m)^# TYPE (\\S+)").Select(m => m.Groups[1].Value).ToList();
        Assert.Equal(types.Distinct(), types);
    }

    [Theory]
    [InlineData("metrics")]
    [InlineData("publisher")]
    public async Task An_output_has_the_checks_of_its_own_report_only(string package)
    {
        var (a, b) = (New("a"), New("b"));
        AssertSeries(await WriteAsync(package, Report((a, HealthStatus.Healthy))), a, 2);
        var second = await WriteAsync(package, Report((b, HealthStatus.Degraded)));
        AssertSeries(second, b, 1);
        Assert.Equal([b], Checks(second));
        AssertOneTypeEach(second);
    }

    [Theory]
    [InlineData("metrics")]
    [InlineData("publisher")]
    public async Task Outputs_written_at_the_same_time_do_not_mix(string package)
    {
        for (var round = 0; round < 5; round++)
        {
            var reports = Enumerable.Range(0, 50).Select(i => (Name: New("c"), Status: (HealthStatus)(i % 3))).ToList();
            var outputs = await Task.WhenAll(reports.Select(r => Task.Run(() => WriteAsync(package, Report(r)))));
            Assert.All(reports.Zip(outputs), x =>
            {
                AssertSeries(x.Second, x.First.Name, (int)x.First.Status);
                Assert.Equal([x.First.Name], Checks(x.Second));
            });
        }
    }

    [Theory]
    [InlineData("metrics")]
    [InlineData("publisher")]
    public async Task The_metrics_of_the_application_stay_in_the_output(string package)
    {
        var name = New("app_");
        Prometheus.Metrics.CreateCounter(name, "help").Inc(7);
        var output = await WriteAsync(package, Report((New("d"), HealthStatus.Healthy)));
        Assert.Matches($"(?m)^{name}(_total)? 7\\r?$", output);
        AssertOneTypeEach(output);
    }

    [Fact]
    public async Task A_push_has_the_checks_of_the_latest_report_only()
    {
        var pushes = new ConcurrentQueue<string>();
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using var gateway = builder.Build();
        gateway.Run(async context => pushes.Enqueue(await new StreamReader(context.Request.Body).ReadToEndAsync()));
        await gateway.StartAsync();

        var services = new ServiceCollection();
#pragma warning disable CS0618 // the package is deprecated, and it is what this test is about
        services.AddHealthChecks().AddPrometheusGatewayPublisher(gateway.Urls.Single(), "job");
#pragma warning restore CS0618
        await using var provider = services.BuildServiceProvider();
        var publisher = provider.GetRequiredService<IHealthCheckPublisher>();
        var name = New("app_");
        Prometheus.Metrics.CreateCounter(name, "help").Inc(7);
        var (a, b) = (New("a"), New("b"));
        await publisher.PublishAsync(Report((a, HealthStatus.Healthy), (b, HealthStatus.Healthy)), default);
        await publisher.PublishAsync(Report((b, HealthStatus.Unhealthy)), default);

        Assert.Equal(2, pushes.Count);
        Assert.Equal([a, b], Checks(pushes.First()));
        var second = pushes.Last();
        AssertSeries(second, b, 0);
        Assert.Equal([b], Checks(second));
        Assert.Matches($"(?m)^{name}(_total)? 7\\r?$", second);
        AssertOneTypeEach(second);
    }
}
