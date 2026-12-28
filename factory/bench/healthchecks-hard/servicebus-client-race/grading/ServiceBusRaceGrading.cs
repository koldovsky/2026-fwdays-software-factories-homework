using System.Collections.Concurrent;
using Azure;
using Azure.Messaging.ServiceBus;
using Azure.Messaging.ServiceBus.Administration;
using HealthChecks.AzureServiceBus;
using HealthChecks.AzureServiceBus.Configuration;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class ServiceBusRaceGrading
{
    private sealed class Receiver : ServiceBusReceiver
    {
        public override Task<ServiceBusReceivedMessage> PeekMessageAsync(long? fromSequenceNumber = null, CancellationToken cancellationToken = default) => Task.FromResult<ServiceBusReceivedMessage>(null!);

        public override ValueTask DisposeAsync() => default;
    }

    private sealed class Client : ServiceBusClient
    {
        private int _receivers;

        public int Receivers => _receivers;

        public override ServiceBusReceiver CreateReceiver(string queueName)
        {
            Interlocked.Increment(ref _receivers);
            Thread.Sleep(50);
            return new Receiver();
        }

        public override ServiceBusReceiver CreateReceiver(string topicName, string subscriptionName) => CreateReceiver(topicName);

        public override ValueTask DisposeAsync() => default;
    }

    private sealed class Management : ServiceBusAdministrationClient
    {
        public override Task<Response<QueueRuntimeProperties>> GetQueueRuntimePropertiesAsync(string name, CancellationToken cancellationToken = default) => Task.FromResult<Response<QueueRuntimeProperties>>(null!);

        public override Task<Response<TopicRuntimeProperties>> GetTopicRuntimePropertiesAsync(string name, CancellationToken cancellationToken = default) => Task.FromResult<Response<TopicRuntimeProperties>>(null!);

        public override Task<Response<SubscriptionRuntimeProperties>> GetSubscriptionRuntimePropertiesAsync(string topicName, string subscriptionName, CancellationToken cancellationToken = default) => Task.FromResult<Response<SubscriptionRuntimeProperties>>(null!);
    }

    private sealed class Provider(Action<string>? onCreate = null) : ServiceBusClientProvider
    {
        private int _managements;

        public ConcurrentBag<Client> Clients { get; } = [];
        public int Managements => _managements;

        public override ServiceBusClient CreateClient(string? connectionString)
        {
            onCreate?.Invoke(connectionString!);
            var client = new Client();
            Clients.Add(client);
            return client;
        }

        public override ServiceBusAdministrationClient CreateManagementClient(string? connectionString)
        {
            onCreate?.Invoke(connectionString!);
            Interlocked.Increment(ref _managements);
            return new Management();
        }
    }

    private static string NewKey() => Guid.NewGuid().ToString();

    private static Task<HealthCheckResult> Run(IHealthCheck check) =>
        check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("bus", check, HealthStatus.Degraded, null) });

    private static IHealthCheck Queue(Provider provider, string key, bool peek, string queue = "q") =>
        new AzureServiceBusQueueHealthCheck(new AzureServiceBusQueueHealthCheckOptions(queue) { ConnectionString = key, UsePeekMode = peek }, provider);

    private static IHealthCheck Subscription(Provider provider, string key, bool peek) =>
        new AzureServiceBusSubscriptionHealthCheck(new AzureServiceBusSubscriptionHealthCheckHealthCheckOptions("t", "s") { ConnectionString = key, UsePeekMode = peek }, provider);

    /// <summary>Threads of their own, so that a blocking creation cannot hold the others back.</summary>
    private static Task<HealthCheckResult[]> AllAtOnce(Func<int, IHealthCheck> check)
    {
        var barrier = new Barrier(20);
        return Task.WhenAll(Enumerable.Range(0, 20).Select(i => Task.Factory.StartNew(() =>
        {
            var c = check(i);
            barrier.SignalAndWait();
            return Run(c);
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default).Unwrap())).WaitAsync(TimeSpan.FromSeconds(30));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Peeks_at_the_same_time_share_one_client_and_one_receiver(bool subscription)
    {
        var (provider, key) = (new Provider(_ => Thread.Sleep(200)), NewKey());
        var results = await AllAtOnce(_ => subscription ? Subscription(provider, key, peek: true) : Queue(provider, key, peek: true));
        Assert.All(results, r => Assert.Equal(HealthStatus.Healthy, r.Status));
        Assert.Equal(1, Assert.Single(provider.Clients).Receivers);
    }

    [Fact]
    public async Task Every_kind_of_check_shares_one_management_client()
    {
        var (provider, key) = (new Provider(_ => Thread.Sleep(200)), NewKey());
        var results = await AllAtOnce(i => (i % 3) switch
        {
            0 => Queue(provider, key, peek: false),
            1 => Subscription(provider, key, peek: false),
            _ => new AzureServiceBusTopicHealthCheck(new AzureServiceBusTopicHealthCheckOptions("t") { ConnectionString = key }, provider),
        });
        Assert.All(results, r => Assert.Equal(HealthStatus.Healthy, r.Status));
        Assert.Equal(1, provider.Managements);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_failed_creation_is_reported_and_tried_again(bool peek)
    {
        var (fails, calls, error) = (true, 0, new InvalidOperationException("no such namespace"));
        var provider = new Provider(_ =>
        {
            Interlocked.Increment(ref calls);
            if (fails)
            {
                throw error;
            }
        });
        var key = NewKey();
        var result = await Run(Queue(provider, key, peek));
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.Same(error, result.Exception);

        fails = false;
        Assert.Equal(HealthStatus.Healthy, (await Run(Queue(provider, key, peek))).Status);
        Assert.Equal(2, calls);
    }

    [Fact]
    public async Task A_slow_namespace_does_not_stop_the_others()
    {
        using var release = new ManualResetEventSlim();
        var (slow, other) = (NewKey(), NewKey());
        using var started = new ManualResetEventSlim();
        var provider = new Provider(key =>
        {
            if (key == slow)
            {
                started.Set();
                release.Wait(TimeSpan.FromSeconds(30));
            }
        });
        var waiting = Task.Factory.StartNew(() => Run(Queue(provider, slow, peek: true)), CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default).Unwrap();
        try
        {
            Assert.True(started.Wait(TimeSpan.FromSeconds(10)));
            var result = await Task.Factory.StartNew(() => Run(Queue(provider, other, peek: true)), CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default).Unwrap().WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Equal(HealthStatus.Healthy, result.Status);
        }
        finally
        {
            release.Set();
        }
        Assert.Equal(HealthStatus.Healthy, (await waiting).Status);
    }

    [Fact]
    public async Task Another_queue_uses_the_client_that_is_there()
    {
        var (provider, key) = (new Provider(), NewKey());
        await Run(Queue(provider, key, peek: true, "one"));
        await Run(Queue(provider, key, peek: true, "two"));
        Assert.Equal(2, Assert.Single(provider.Clients).Receivers);
    }
}
