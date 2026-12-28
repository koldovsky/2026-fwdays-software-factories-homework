using System.Text.RegularExpressions;

namespace Factory.Security;

/// <summary>
/// Removes secrets from every line before it is written to the run store (principle 6.1).
/// It removes the exact values of known secret variables, and common token formats.
/// </summary>
public sealed partial class Redactor
{
    public const string Mask = "[REDACTED]";

    /// <summary>Environment variables whose values must never reach a run folder.</summary>
    public static readonly IReadOnlyList<string> SecretVariables =
    [
        "CLAUDE_CODE_OAUTH_TOKEN",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "GITHUB_TOKEN",
        "GH_TOKEN",
        "FACTORY_GITHUB_TOKEN",
    ];

    private readonly string[] _values;

    public Redactor(IEnumerable<string> secretValues)
    {
        // Longest first, so a secret that contains another is removed whole.
        _values = secretValues
            .Where(v => !string.IsNullOrWhiteSpace(v) && v.Length >= 8)
            .Distinct(StringComparer.Ordinal)
            .OrderByDescending(v => v.Length)
            .ToArray();
    }

    public static Redactor FromEnvironment() =>
        new(SecretVariables.Select(Environment.GetEnvironmentVariable).OfType<string>());

    public string Redact(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return text;
        }
        foreach (var value in _values)
        {
            text = text.Replace(value, Mask, StringComparison.Ordinal);
        }
        return TokenPatterns().Replace(text, Mask);
    }

    // Anthropic keys and OAuth tokens, GitHub tokens, AWS access key ids, Slack tokens, private key blocks.
    [GeneratedRegex(
        @"sk-ant-[A-Za-z0-9_\-]{16,}" +
        @"|\bgh[pousr]_[A-Za-z0-9]{30,}" +
        @"|\bgithub_pat_[A-Za-z0-9_]{40,}" +
        @"|\bAKIA[0-9A-Z]{16}\b" +
        @"|\bxox[abposr]-[A-Za-z0-9\-]{10,}" +
        @"|-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
        RegexOptions.Singleline | RegexOptions.CultureInvariant)]
    private static partial Regex TokenPatterns();
}
