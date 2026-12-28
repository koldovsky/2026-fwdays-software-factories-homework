using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using HealthChecks.RavenDB;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

public class RavenCertificateGrading
{
    private static X509Certificate2 NewCertificate()
    {
        using var key = RSA.Create(2048);
        return new CertificateRequest("CN=grading", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
            .CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(1));
    }

    private static async Task<HealthCheckResult> CheckAsync(RavenDBOptions options)
    {
        var check = new RavenDBHealthCheck(options);
        return await check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("ravendb", check, HealthStatus.Degraded, null) })
            .WaitAsync(TimeSpan.FromSeconds(60));
    }

    /// <summary>A disposed certificate throws or has no handle; a live one can still sign with its private key.</summary>
    private static void AssertAlive(X509Certificate2 certificate, string thumbprint)
    {
        Assert.NotEqual(IntPtr.Zero, certificate.Handle);
        Assert.Equal(thumbprint, certificate.Thumbprint);
        using var key = certificate.GetRSAPrivateKey();
        Assert.NotNull(key);
        Assert.NotEmpty(key.SignData([1, 2, 3], HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1));
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData(null, "Demo")]
    [InlineData("http://127.0.0.1:9", "Demo")]
    [InlineData("https://127.0.0.1:9", "Demo")]
    [InlineData("https://127.0.0.1:9", null)]
    [InlineData("not a url", "Demo")]
    public async Task A_failing_check_leaves_the_certificate_usable(string? url, string? database)
    {
        using var certificate = NewCertificate();
        var thumbprint = certificate.Thumbprint;
        var result = await CheckAsync(new RavenDBOptions { Urls = url is null ? [] : [url], Database = database, Certificate = certificate });
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.NotNull(result.Exception);
        AssertAlive(certificate, thumbprint);
    }

    [Fact]
    public async Task Two_checks_can_share_one_certificate()
    {
        using var certificate = NewCertificate();
        var thumbprint = certificate.Thumbprint;
        for (var i = 0; i < 2; i++)
        {
            Assert.Equal(HealthStatus.Degraded, (await CheckAsync(new RavenDBOptions { Urls = [], Certificate = certificate })).Status);
            AssertAlive(certificate, thumbprint);
        }
    }

    [Fact]
    public async Task A_check_without_a_certificate_still_reports_the_failure()
    {
        var result = await CheckAsync(new RavenDBOptions { Urls = [] });
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.NotNull(result.Exception);
    }

    [Fact]
    public void The_options_did_not_change() =>
        Assert.Equal(["Certificate", "Database", "RequestTimeout", "Urls"], typeof(RavenDBOptions).GetProperties().Select(p => p.Name).Order(StringComparer.Ordinal));
}
