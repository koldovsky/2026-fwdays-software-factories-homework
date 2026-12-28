using System.Globalization;
using System.Text;

namespace Factory.Checks;

/// <summary>The test policy of the .NET stack pack (stack.json, "testPolicy").</summary>
public sealed class TestPolicyConfig
{
    /// <summary>
    /// "block": a run does not start on a repository whose test projects break the policy, and the conformance check
    /// fails. "warn": both only warn. "off": no policy.
    /// </summary>
    public string Enforce { get; set; } = TestPolicy.Block;

    /// <summary>Versions for required packages that the repository does not reference yet.</summary>
    public Dictionary<string, string> Versions { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    public bool IsOn => Enforce != TestPolicy.Off;

    public void Validate()
    {
        if (Enforce is not (TestPolicy.Block or TestPolicy.Warn or TestPolicy.Off))
        {
            throw new FactoryException($"testPolicy.enforce is '{Enforce}'; it must be block, warn or off.");
        }
    }
}

/// <summary>A test project that does not follow the policy.</summary>
public sealed class PolicyViolation
{
    public required string Project { get; set; }

    /// <summary>Required packages that the project does not reference.</summary>
    public List<string> Missing { get; set; } = [];

    /// <summary>Set when the project's test framework is not allowed. Adding packages does not fix that.</summary>
    public string? Framework { get; set; }

    public bool Fixable => Framework is null;

    /// <summary>What is wrong, without the project.</summary>
    public string Problem => Framework is not null
        ? $"uses {Framework}; the factory needs xUnit"
        : $"missing {string.Join(", ", Missing)}";

    public override string ToString() => $"{Project}: {Problem}";
}

/// <summary>
/// The one way the factory measures tests: xUnit tests, with per-test results and coverlet coverage from every test
/// project. Which packages that takes depends on the mode of dotnet test that global.json selects.
/// </summary>
public static class TestPolicy
{
    public const string Block = "block";
    public const string Warn = "warn";
    public const string Off = "off";

    /// <summary>The packages every test project must reference, in this mode of dotnet test.</summary>
    public static IReadOnlyList<string> Required(string runner) => runner == TestRunners.Mtp
        ? ["coverlet.MTP"]
        : ["Microsoft.NET.Test.Sdk", "xunit.runner.visualstudio", "coverlet.collector"];

    /// <summary>The test frameworks allowed in this mode. xUnit v2 has no Microsoft.Testing.Platform runner.</summary>
    public static IReadOnlyList<string> Frameworks(string runner) => runner == TestRunners.Mtp
        ? [TestFrameworks.XunitV3]
        : [TestFrameworks.Xunit, TestFrameworks.XunitV3];

    public static string Describe(string runner) => runner == TestRunners.Mtp
        ? "xUnit v3 tests on Microsoft.Testing.Platform (global.json selects it), with coverlet.MTP for coverage; results come from --report-xunit-trx"
        : "xUnit tests (v2 or v3), run by dotnet test in VSTest mode with Microsoft.NET.Test.Sdk and xunit.runner.visualstudio, with coverlet.collector for coverage; results come from the TRX logger";

    public static List<PolicyViolation> Evaluate(StackSurvey survey)
    {
        var required = Required(survey.TestRunner);
        var frameworks = Frameworks(survey.TestRunner);
        var violations = new List<PolicyViolation>();
        foreach (var project in survey.TestProjects)
        {
            if (!frameworks.Contains(project.Framework))
            {
                violations.Add(new PolicyViolation { Project = project.Path, Framework = project.Framework });
                continue;
            }
            var missing = required
                .Where(r => !project.Packages.Contains(r, StringComparer.OrdinalIgnoreCase))
                .ToList();
            if (missing.Count > 0)
            {
                violations.Add(new PolicyViolation { Project = project.Path, Missing = missing });
            }
        }
        return violations;
    }

    /// <summary>
    /// Splits the violations at the head commit: those the change caused, and those that were there on the base
    /// commit (the same project, with no more missing packages). With <paramref name="strict"/>, a violation that
    /// packages can fix always counts as the change's.
    /// </summary>
    public static (List<PolicyViolation> Broken, List<PolicyViolation> Known) Compare(
        IReadOnlyList<PolicyViolation> head, IReadOnlyList<PolicyViolation> baseline, bool strict)
    {
        var before = baseline.ToDictionary(v => v.Project, StringComparer.Ordinal);
        var broken = new List<PolicyViolation>();
        var known = new List<PolicyViolation>();
        foreach (var v in head)
        {
            var old = before.GetValueOrDefault(v.Project);
            var wasThere = old is not null
                && (v.Framework is not null ? old.Framework == v.Framework : old.Framework is not null || v.Missing.All(m => old.Missing.Contains(m, StringComparer.OrdinalIgnoreCase)));
            (wasThere && !(strict && v.Fixable) ? known : broken).Add(v);
        }
        return (broken, known);
    }

    /// <summary>
    /// The spec of the change that makes the repository follow the policy: the request of a factory conform run.
    /// It is plain text made from the survey, so the same repository state gives the same request.
    /// </summary>
    public static string ConformSpec(StackSurvey survey, TestPolicyConfig config)
    {
        var fixable = survey.Violations.Where(v => v.Fixable).ToList();
        var other = survey.Violations.Where(v => !v.Fixable).ToList();
        var required = Required(survey.TestRunner);
        var missing = fixable.SelectMany(v => v.Missing).Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.OrdinalIgnoreCase).ToList();
        var sb = new StringBuilder();
        sb.Append("# Test projects follow the factory's test policy\n\n");
        sb.Append("## Problem\n");
        sb.Append(CultureInfo.InvariantCulture, $"The factory measures tests in one way: {Describe(survey.TestRunner)}. ");
        sb.Append(CultureInfo.InvariantCulture, $"{fixable.Count} test projects lack packages for it, so the factory starts no run on this repository:\n");
        foreach (var v in fixable)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- `{v.Project}`: add {string.Join(", ", v.Missing)}\n");
        }
        sb.Append("\n## Scope\n");
        sb.Append(CultureInfo.InvariantCulture, $"- Add the missing package references, so that each test project above references {string.Join(", ", required)}.\n");
        sb.Append("- Where these projects inherit one `Directory.Build.props` that only test projects inherit (such as `test/Directory.Build.props`), add the references there; otherwise add them to each project file.\n");
        sb.Append("- With central package management (`Directory.Packages.props`), add a `PackageVersion` for each package that has none there, and no `Version` on the references.\n");
        sb.Append("- Keep the version the repository already has for a package. For a package it does not have yet, use: ");
        sb.Append(string.Join(", ", missing.Select(p => config.Versions.TryGetValue(p, out var v) ? $"{p} {v}" : $"{p} (the latest stable version)")));
        sb.Append(".\n\n## Out of scope\n");
        sb.Append("- Test code, production code, and what the tests do.\n");
        sb.Append("- Version changes of packages the repository already references.\n");
        foreach (var v in other)
        {
            sb.Append(CultureInfo.InvariantCulture, $"- `{v.Project}`: it uses {v.Framework}. Moving its tests to xUnit is a task of its own.\n");
        }
        sb.Append("\n## Acceptance criteria\n");
        sb.Append("- **AC-1**: Each test project listed under Problem references the required packages. Expected: `factory survey` lists no test policy violation for these projects, and the conformance check passes.\n");
        sb.Append("- **AC-2**: The changed projects restore and build. Expected: the restore and build checks pass.\n");
        sb.Append("- **AC-3**: The tests give the same results as on the base commit. Expected: the test check reports no new failures.\n");
        sb.Append("\n## Constraints\n");
        sb.Append("- Change only `*.csproj`, `Directory.Build.props`, `Directory.Build.targets` and `Directory.Packages.props` files.\n");
        sb.Append("- Add no package to a project that is not a test project.\n");
        sb.Append("\n## Related work\n- None\n\n## Open questions\n- None\n");
        return sb.ToString();
    }

    /// <summary>What a human reads when the policy blocks a run.</summary>
    public static string BlockMessage(StackSurvey survey, string repo)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"The test projects of this repository do not follow the factory's test policy, so the run was not started.\n");
        sb.Append(CultureInfo.InvariantCulture, $"The policy: {Describe(survey.TestRunner)}.\n\n");
        foreach (var v in survey.Violations.Take(20))
        {
            sb.Append(CultureInfo.InvariantCulture, $"  {v}\n");
        }
        if (survey.Violations.Count > 20)
        {
            sb.Append(CultureInfo.InvariantCulture, $"  and {survey.Violations.Count - 20} more\n");
        }
        sb.Append('\n');
        if (survey.Violations.Any(v => v.Fixable))
        {
            sb.Append(CultureInfo.InvariantCulture, $"To have the factory add the missing packages (a run of its own, with the checks): factory conform --repo \"{repo}\"\n");
        }
        if (survey.Violations.Any(v => !v.Fixable))
        {
            sb.Append("A project with another test framework needs its tests moved to xUnit. That is a task of its own: submit it.\n");
        }
        sb.Append("To run anyway, set \"testPolicy\": { \"enforce\": \"warn\" } in the dotnet stack pack.");
        return sb.ToString();
    }
}

/// <summary>The policy blocked a run before it started.</summary>
public sealed class TestPolicyException(string message, IReadOnlyList<PolicyViolation> violations) : FactoryException(message)
{
    public IReadOnlyList<PolicyViolation> Violations { get; } = violations;
}
