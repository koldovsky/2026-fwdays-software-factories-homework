using System.Net;
using System.Text;
using HealthChecks.OpenIdConnectServer;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Xunit;

namespace Grading;

/// <summary>Through the public health check only, so any design of the internals can pass.</summary>
public class OidcGrading
{
    private const string Message = "Invalid discovery response - 'id_token_signing_alg_values_supported' must be one of the following values: RS256,PS256!";

    private static async Task<HealthCheckResult> CheckAsync(string? algorithms, string subjects = "[\"public\"]", bool dynamic = true)
    {
        var json = $$"""
            { "issuer": "https://a.test", "authorization_endpoint": "https://a.test/auth", "jwks_uri": "https://a.test/jwks",
              "response_types_supported": ["code", "id_token", "token id_token"], "subject_types_supported": {{subjects}}
              {{(algorithms is null ? "" : ", \"id_token_signing_alg_values_supported\": " + algorithms)}} }
            """;
        using var client = new HttpClient(new Stub(json)) { BaseAddress = new Uri("http://127.0.0.1/") };
        var check = new OpenIdConnectServerHealthCheck(() => client, ".well-known/openid-configuration", dynamic);
        return await check.CheckHealthAsync(new HealthCheckContext { Registration = new HealthCheckRegistration("oidc", check, HealthStatus.Degraded, null) });
    }

    [Theory]
    [InlineData("[\"PS256\"]", true)]
    [InlineData("[\"PS256\"]", false)]
    [InlineData("[\"RS256\"]", true)]
    [InlineData("[\"RS256\"]", false)]
    [InlineData("[\"PS256\", \"RS256\"]", true)]
    [InlineData("[\"ES512\", \"HS256\", \"PS256\"]", true)]
    public async Task One_accepted_algorithm_is_enough(string algorithms, bool dynamic) =>
        Assert.Equal(HealthStatus.Healthy, (await CheckAsync(algorithms, dynamic: dynamic)).Status);

    [Theory]
    [InlineData("[\"ES256\"]")]
    [InlineData("[\"PS384\", \"RS512\"]")]
    [InlineData("[\"XPS256\"]")]
    [InlineData("[\"\"]")]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData(null)]
    public async Task Without_an_accepted_algorithm_the_check_fails_with_the_message(string? algorithms)
    {
        var result = await CheckAsync(algorithms);
        Assert.Equal(HealthStatus.Degraded, result.Status);
        Assert.Equal(Message, Assert.IsType<ArgumentException>(result.Exception).Message);
    }

    [Fact]
    public async Task The_other_validations_did_not_change()
    {
        var result = await CheckAsync("[\"PS256\"]", subjects: "[\"other\"]");
        Assert.Equal("Invalid discovery response - 'subject_types_supported' must be one of the following values: pairwise,public!", result.Exception?.Message);
    }

    [Fact]
    public void The_public_types_did_not_change() =>
        Assert.Equal(["OpenIdConnectServerHealthCheck", "OpenIdConnectServerHealthCheckBuilderExtensions"],
            typeof(OpenIdConnectServerHealthCheck).Assembly.GetExportedTypes().Select(t => t.Name).Order(StringComparer.Ordinal));

    private sealed class Stub(string json) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") });
    }
}
