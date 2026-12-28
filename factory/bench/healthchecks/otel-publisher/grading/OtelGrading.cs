using System.Diagnostics.Metrics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class OtelGrading
{
    private const string MeterName = "HealthChecks.Publisher.OpenTelemetry";

    /// <summary>One listener and one publisher. All tests are in this class, so they run one after the other: meters are global.</summary>
    private sealed class Metrics : IDisposable
    {
        private readonly MeterListener _listener = new();
        private readonly ServiceProvider _provider;
        private readonly List<(string Name, double Value, KeyValuePair<string, object?>[] Tags)> _seen = [];
        public Dictionary<string, Instrument> Instruments { get; } = [];
        public IHealthCheckPublisher Publisher { get; }

        public Metrics()
        {
            _listener.InstrumentPublished = (instrument, listener) =>
            {
                if (instrument.Meter.Name == MeterName)
                {
                    Instruments[instrument.Name] = instrument;
                    listener.EnableMeasurementEvents(instrument);
                }
            };
            _listener.SetMeasurementEventCallback<int>((i, v, tags, _) => _seen.Add((i.Name, v, tags.ToArray())));
            _listener.SetMeasurementEventCallback<double>((i, v, tags, _) => _seen.Add((i.Name, v, tags.ToArray())));
            _listener.Start();
            var services = new ServiceCollection();
            var builder = services.AddHealthChecks();
            Assert.Same(builder, builder.AddOpenTelemetryPublisher());
            _provider = services.BuildServiceProvider();
            Publisher = _provider.GetRequiredService<IHealthCheckPublisher>();
        }

        public Task PublishAsync(params (string Name, HealthStatus Status, double Ms)[] entries) =>
            Publisher.PublishAsync(new HealthReport(entries.ToDictionary(e => e.Name, e => new HealthReportEntry(e.Status, null, TimeSpan.FromMilliseconds(e.Ms), null, null)), TimeSpan.Zero), default);

        public List<(string Name, double Value, KeyValuePair<string, object?>[] Tags)> Read()
        {
            _seen.Clear();
            _listener.RecordObservableInstruments();
            return [.. _seen];
        }

        public Dictionary<string, double> Read(string instrument) =>
            Read().Where(m => m.Name == instrument).ToDictionary(m => (string)m.Tags.Single(t => t.Key == "healthcheck.name").Value!, m => m.Value);

        public void StopPublisher() => _provider.Dispose();

        public void Dispose()
        {
            _provider.Dispose();
            _listener.Dispose();
        }
    }

    [Fact]
    public void The_public_API_is_one_class_with_the_constant_and_the_method()
    {
        Assert.Equal(MeterName, OpenTelemetryHealthCheckBuilderExtensions.METER_NAME);
        var type = Assert.Single(typeof(OpenTelemetryHealthCheckBuilderExtensions).Assembly.GetExportedTypes());
        Assert.Equal(["AddOpenTelemetryPublisher"], type.GetMethods().Where(m => m.DeclaringType == type).Select(m => m.Name));
        Assert.DoesNotContain(type.Assembly.GetReferencedAssemblies(), a => a.Name!.StartsWith("OpenTelemetry", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Status_and_duration_have_their_values_units_and_one_tag()
    {
        using var m = new Metrics();
        await m.PublishAsync(("ok", HealthStatus.Healthy, 250), ("slow", HealthStatus.Degraded, 1500), ("down", HealthStatus.Unhealthy, 0));
        Assert.Equal(new Dictionary<string, double> { ["ok"] = 2, ["slow"] = 1, ["down"] = 0 }, m.Read("healthcheck.status"));
        var durations = m.Read("healthcheck.duration");
        Assert.Equal(0.25, durations["ok"], 9);
        Assert.Equal(1.5, durations["slow"], 9);
        Assert.Equal(0, durations["down"], 9);
        Assert.All(m.Read(), x => Assert.Single(x.Tags));
        Assert.Equal(["healthcheck.duration", "healthcheck.status"], m.Instruments.Keys.Order(StringComparer.Ordinal));
        Assert.Null(m.Instruments["healthcheck.status"].Unit);
        Assert.Equal("s", m.Instruments["healthcheck.duration"].Unit);
        Assert.IsType<ObservableGauge<int>>(m.Instruments["healthcheck.status"]);
        Assert.IsType<ObservableGauge<double>>(m.Instruments["healthcheck.duration"]);
    }

    [Fact]
    public async Task The_last_value_wins_and_a_missing_check_keeps_its_value()
    {
        using var m = new Metrics();
        await m.PublishAsync(("a", HealthStatus.Healthy, 100), ("b", HealthStatus.Degraded, 200));
        await m.PublishAsync(("a", HealthStatus.Unhealthy, 300));
        Assert.Equal(new Dictionary<string, double> { ["a"] = 0, ["b"] = 1 }, m.Read("healthcheck.status"));
        var durations = m.Read("healthcheck.duration");
        Assert.Equal(0.3, durations["a"], 9);
        Assert.Equal(0.2, durations["b"], 9);
    }

    [Fact]
    public async Task Nothing_is_reported_before_the_first_report_or_after_the_dispose()
    {
        using var m = new Metrics();
        Assert.Empty(m.Read());
        await m.PublishAsync(("a", HealthStatus.Healthy, 1));
        Assert.Equal(2, m.Read().Count);
        m.StopPublisher();
        Assert.Empty(m.Read());
    }

    [Fact]
    public async Task A_null_report_throws()
    {
        using var m = new Metrics();
        await Assert.ThrowsAsync<ArgumentNullException>(() => m.Publisher.PublishAsync(null!, default));
    }

    [Fact]
    public async Task Two_providers_do_not_share_values()
    {
        using (var first = new Metrics())
        {
            await first.PublishAsync(("a", HealthStatus.Healthy, 1));
        }
        using var second = new Metrics();
        Assert.Empty(second.Read());
    }

    [Fact]
    public async Task Publishing_while_reading_does_not_throw()
    {
        using var m = new Metrics();
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        var writers = Enumerable.Range(0, 3).Select(w => Task.Run(async () =>
        {
            for (var i = 0; !stop.IsCancellationRequested; i++)
            {
                await m.PublishAsync(($"check-{w}-{i % 200}", HealthStatus.Healthy, i));
            }
        })).ToArray();
        while (!stop.IsCancellationRequested)
        {
            m.Read();
        }
        await Task.WhenAll(writers);
    }
}
