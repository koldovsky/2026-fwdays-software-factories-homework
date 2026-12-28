using System.Collections.Concurrent;
using System.Net;
using HealthChecks.Uris;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class UrisParallelGrading
{
    /// <summary>Holds each request until the test answers it, and records what happened to it.</summary>
    private sealed class Server : HttpMessageHandler
    {
        private readonly ConcurrentDictionary<int, TaskCompletionSource<HttpStatusCode>> _answers = new();
        private int _active;
        private int _most;

        public ConcurrentQueue<int> Started { get; } = new();
        public ConcurrentDictionary<int, bool> Cancelled { get; } = new();
        public int Active => Volatile.Read(ref _active);
        public int Most => Volatile.Read(ref _most);

        public void Answer(int uri, HttpStatusCode code = HttpStatusCode.OK) => Of(uri).TrySetResult(code);

        private TaskCompletionSource<HttpStatusCode> Of(int uri) => _answers.GetOrAdd(uri, _ => new(TaskCreationOptions.RunContinuationsAsynchronously));

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var uri = int.Parse(request.RequestUri!.AbsolutePath.TrimStart('/'));
            var now = Interlocked.Increment(ref _active);
            for (int most; now > (most = Volatile.Read(ref _most)) && Interlocked.CompareExchange(ref _most, now, most) != most;)
            {
            }
            Started.Enqueue(uri);
            try
            {
                return new HttpResponseMessage(await Of(uri).Task.WaitAsync(cancellationToken));
            }
            catch (OperationCanceledException)
            {
                Cancelled[uri] = true;
                throw;
            }
            finally
            {
                Interlocked.Decrement(ref _active);
            }
        }
    }

    private readonly Server _server = new();

    private Task<HealthCheckResult> Start(int uris, int? parallel, CancellationToken ct = default, Action<int, IUriOptions>? setup = null)
    {
        var options = new UriHealthCheckOptions().UseTimeout(TimeSpan.FromSeconds(60));
        if (parallel is { } n)
        {
            Assert.Same(options, options.UseParallelChecks(n));
        }
        for (var i = 0; i < uris; i++)
        {
            var index = i;
            options.AddUri(new Uri($"http://test/{i}"), o => setup?.Invoke(index, o));
        }
        var check = new UriHealthCheck(options, () => new HttpClient(_server, disposeHandler: false));
        return check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("uris", check, HealthStatus.Degraded, null) }, ct);
    }

    private static async Task Until(Func<bool> condition)
    {
        for (var i = 0; !condition() && i < 500; i++)
        {
            await Task.Delay(10);
        }
        Assert.True(condition(), "the expected state did not come in 5 seconds");
    }

    /// <summary>Time for something that must not happen.</summary>
    private static Task Settle() => Task.Delay(300);

    private async Task<HealthCheckResult> End(Task<HealthCheckResult> check)
    {
        var result = await check.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(0, _server.Active);
        return result;
    }

    private static string NotExpected(int index, HttpStatusCode code) => $"Discover endpoint #{index} is not responding with code in 200...299 range, the current status is {code}.";

    [Fact]
    public async Task As_many_requests_as_the_limit_run_at_once_and_never_more()
    {
        var check = Start(6, 3);
        await Until(() => _server.Active == 3);
        await Settle();
        Assert.Equal(3, _server.Active);
        for (var i = 0; i < 6; i++)
        {
            _server.Answer(i);
            if (i < 3)
            {
                await Until(() => _server.Started.Count == 4 + i);
            }
        }
        Assert.Equal(HealthStatus.Healthy, (await End(check)).Status);
        Assert.Equal(3, _server.Most);
        Assert.Equal([0, 1, 2, 3, 4, 5], _server.Started.Order());
    }

    [Fact]
    public async Task The_first_failure_in_order_wins_over_the_first_in_time()
    {
        var check = Start(3, 3);
        await Until(() => _server.Active == 3);
        _server.Answer(2, HttpStatusCode.InternalServerError);
        await Until(() => _server.Active == 2);
        await Settle();
        _server.Answer(0, HttpStatusCode.ServiceUnavailable);
        _server.Answer(1);
        var result = await End(check);
        Assert.Equal((HealthStatus.Degraded, NotExpected(0, HttpStatusCode.ServiceUnavailable)), (result.Status, result.Description));
        Assert.False(_server.Cancelled.ContainsKey(0));
    }

    [Fact]
    public async Task A_failure_cancels_the_later_requests_and_starts_no_new_ones()
    {
        var check = Start(8, 3);
        await Until(() => _server.Active == 3);
        _server.Answer(0, HttpStatusCode.NotFound);
        var result = await End(check);
        Assert.Equal((HealthStatus.Degraded, NotExpected(0, HttpStatusCode.NotFound)), (result.Status, result.Description));
        Assert.Equal([1, 2], _server.Cancelled.Keys.Order());
        await Settle();
        Assert.Equal([0, 1, 2], _server.Started.Order());
    }

    [Fact]
    public async Task A_failure_waits_for_the_earlier_requests_and_reports_the_later_one_when_they_pass()
    {
        var check = Start(6, 3);
        await Until(() => _server.Active == 3);
        _server.Answer(1, HttpStatusCode.BadGateway);
        await Until(() => _server.Active == 1);
        await Settle();
        Assert.False(check.IsCompleted, "the first request has no answer yet");
        Assert.Equal([2], _server.Cancelled.Keys);
        _server.Answer(0);
        var result = await End(check);
        Assert.Equal(NotExpected(1, HttpStatusCode.BadGateway), result.Description);
        Assert.Equal([0, 1, 2], _server.Started.Order());
    }

    [Fact]
    public async Task A_timeout_is_the_failure_of_its_own_uri()
    {
        var check = Start(3, 3, setup: (i, o) =>
        {
            if (i == 1)
            {
                o.UseTimeout(TimeSpan.FromMilliseconds(300));
            }
        });
        await Until(() => _server.Cancelled.ContainsKey(1) && _server.Active == 1);
        await Settle();
        Assert.False(_server.Cancelled.ContainsKey(0));
        Assert.False(check.IsCompleted);
        _server.Answer(0);
        var result = await End(check);
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.IsAssignableFrom<OperationCanceledException>(result.Exception);
    }

    [Fact]
    public async Task Cancelling_the_check_cancels_its_requests_and_ends_it()
    {
        using var cts = new CancellationTokenSource();
        var check = Start(6, 2, cts.Token);
        await Until(() => _server.Active == 2);
        await cts.CancelAsync();
        var result = await End(check);
        Assert.Equal(HealthStatus.Degraded, result.Status);
        await Settle();
        Assert.Equal([0, 1], _server.Started.Order());
    }

    [Theory]
    [InlineData(null)]
    [InlineData(1)]
    public async Task Without_parallel_checks_nothing_changes(int? parallel)
    {
        var check = Start(3, parallel);
        await Until(() => _server.Active == 1);
        await Settle();
        _server.Answer(0);
        await Until(() => _server.Started.Count == 2);
        _server.Answer(1, HttpStatusCode.Forbidden);
        var result = await End(check);
        Assert.Equal(NotExpected(1, HttpStatusCode.Forbidden), result.Description);
        Assert.Equal(1, _server.Most);
        Assert.Equal([0, 1], _server.Started);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public void A_limit_below_one_is_refused(int limit) =>
        Assert.Throws<ArgumentOutOfRangeException>(() => new UriHealthCheckOptions().UseParallelChecks(limit));
}
