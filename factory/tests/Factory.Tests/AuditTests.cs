using Factory.Checks;

namespace Factory.Tests;

public class AuditTests
{
    // dotnet list package --vulnerable --include-transitive --format json on HealthChecks.Network with SSH.NET 2024.2.0,
    // in the sandbox (one target framework kept).
    private const string HealthChecksNetwork = """
        {
          "version": 1,
          "parameters": "--vulnerable --include-transitive",
          "sources": [
            "https://api.nuget.org/v3/index.json"
          ],
          "projects": [
            {
              "path": "/workspace/src/HealthChecks.Network/HealthChecks.Network.csproj",
              "frameworks": [
                {
                  "framework": "netstandard2.0",
                  "topLevelPackages": [
                    {
                      "id": "SSH.NET",
                      "requestedVersion": "2024.2.0",
                      "resolvedVersion": "2024.2.0",
                      "vulnerabilities": [
                        {
                          "severity": "High",
                          "advisoryurl": "https://github.com/advisories/GHSA-q939-rpr3-3284"
                        },
                        {
                          "severity": "High",
                          "advisoryurl": "https://github.com/advisories/GHSA-mggc-4xg6-vcxf"
                        }
                      ]
                    }
                  ],
                  "transitivePackages": [
                    {
                      "id": "Microsoft.Build.Tasks.Git",
                      "resolvedVersion": "8.0.0",
                      "vulnerabilities": [
                        {
                          "severity": "Moderate",
                          "advisoryurl": "https://github.com/advisories/GHSA-23fw-v26w-5fgq"
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
        """;

    [Fact]
    public void The_audit_output_gives_each_vulnerable_package_with_its_advisory()
    {
        var (found, problem) = Audit.Read("Some restore noise\n" + HealthChecksNetwork, "/workspace");

        Assert.Null(problem);
        Assert.Equal(
            ["Microsoft.Build.Tasks.Git 8.0.0 GHSA-23fw-v26w-5fgq Moderate True", "SSH.NET 2024.2.0 GHSA-mggc-4xg6-vcxf High False", "SSH.NET 2024.2.0 GHSA-q939-rpr3-3284 High False"],
            found.Select(v => $"{v.Package} {v.Version} {v.Id} {v.Severity} {v.Transitive}").Order(StringComparer.Ordinal));
        Assert.All(found, v => Assert.Equal("src/HealthChecks.Network/HealthChecks.Network.csproj", v.Project));
    }

    [Fact]
    public void A_restore_problem_is_no_evidence()
    {
        var (found, problem) = Audit.Read("""{ "version": 1, "problems": [ { "text": "Restore failed.", "level": "error" } ] }""", "/workspace");
        Assert.Empty(found);
        Assert.Equal("Restore failed.", problem);
        Assert.Equal("the audit gave no JSON output", Audit.Read("error NU1605", "/workspace").Problem);
    }

    [Fact]
    public void An_upgrade_fixes_advisories_and_a_new_package_with_an_advisory_is_new()
    {
        var (atBase, _) = Audit.Read(HealthChecksNetwork, "/workspace");
        var tasksGit = atBase.Single(v => v.Package == "Microsoft.Build.Tasks.Git");

        var upgraded = Audit.Compare([tasksGit], atBase);
        Assert.Empty(upgraded.New);
        Assert.Equal(["GHSA-mggc-4xg6-vcxf", "GHSA-q939-rpr3-3284"], upgraded.Fixed.Select(v => v.Id).Order(StringComparer.Ordinal));
        Assert.Equal("1 known vulnerability in the packages of the checked projects, 0 new; fixed: SSH.NET GHSA-q939-rpr3-3284, SSH.NET GHSA-mggc-4xg6-vcxf", upgraded.Summary);

        // Another version of a package that keeps the advisory is not new; a package that brings one is.
        var other = new Vulnerability("p.csproj", "Newtonsoft.Json", "12.0.1", "https://github.com/advisories/GHSA-5crp-9r3c-p9vr", "High", false);
        var added = Audit.Compare([tasksGit with { Version = "8.0.1" }, other], [tasksGit]);
        Assert.Equal("Newtonsoft.Json", Assert.Single(added.New).Package);
    }
}
