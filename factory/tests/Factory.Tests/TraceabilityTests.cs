using Factory.Checks;
using Factory.Specs;

namespace Factory.Tests;

public class TraceabilityTests
{
    private static TestOutcome Pass(string key) => new(key, "Passed", null);

    private static TestOutcome Fail(string key) => new(key, "Failed", "boom");

    [Theory]
    [InlineData("N.C.AC1_names_the_host", "1", true)]
    [InlineData("N.C.Ac_1_names_the_host", "1", true)]
    [InlineData("N.C.AC-1 names the host", "1", true)]
    [InlineData("N.AC1Tests.names_the_host", "1", true)]
    [InlineData("N.C.AC12_names_the_host", "1", false)]
    [InlineData("N.C.MAC1_address", "1", false)]
    [InlineData("N.C.names_the_host", "1", false)]
    public void A_test_name_carries_a_criterion_id_in_the_usual_spellings(string name, string number, bool expected) =>
        Assert.Equal(expected, Traceability.HasId(name, number));

    [Fact]
    public void Criteria_get_their_tests_by_id_or_by_a_named_existing_test()
    {
        // The shape of run d317: new tests named after AC-1 and AC-2, and AC-3 relies on an existing test.
        AcceptanceCriterion[] criteria =
        [
            new("AC-1", "The description names the host.", "it contains `127.0.0.1:<port>`"),
            new("AC-2", "The exception stays.", "it is a `SocketException`"),
            new("AC-3", "The public API does not change.", "`ApiApprovalTests.public_api_should_not_change` passes for `HealthChecks.Network`"),
            new("AC-4", "A criterion nobody tested.", "something"),
            new("AC-5", "A criterion whose test fails.", "something"),
        ];
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["t/T.csproj"] =
            [
                Pass("N.Desc.AC1_names_host [net8.0]"), Pass("N.Desc.AC1_names_host [net9.0]"),
                Pass("N.Desc.AC2_keeps_exception [net8.0]"),
                Pass("N.Tests.ApiApprovalTests.public_api_should_not_change [net8.0]"),
                Fail("N.Desc.AC5_does_it(x: 1) [net8.0]"),
                Pass("N.Other.SocketException_is_not_a_test_name_match [net8.0]"),
            ],
        };
        HashSet<string> proving = ["N.Desc.AC1_names_host [net8.0]", "N.Desc.AC1_names_host [net9.0]"];

        var traces = Traceability.Build(criteria, results, proving);

        Assert.Equal(["proved", "tested", "tested", "untested", "failing"], traces.Select(t => t.State));
        Assert.Equal(2, traces[0].Tests.Count);
        Assert.Equal("named", Assert.Single(traces[2].Tests).Link);
        // A backticked type name links only to a test whose class or method is exactly that name.
        Assert.Single(traces[1].Tests);
        Assert.Equal("proved AC-1, tested AC-2 AC-3, failing AC-5, untested AC-4", Traceability.Summary(traces));
    }

    [Fact]
    public void A_passing_test_in_a_project_that_does_not_build_without_the_change_proves_its_criterion()
    {
        // The shape of run 09e4: the new test project calls a publisher that does not exist before the change.
        AcceptanceCriterion[] criteria =
        [
            new("AC-1", "The meter is named.", "it is `HealthChecks.Publisher.OpenTelemetry`"),
            new("AC-2", "A failing test in that project.", "something"),
            new("AC-3", "A test elsewhere that passes both ways.", "something"),
            new("AC-4", "One test fails without the change, one is in the new project.", "something"),
        ];
        var results = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["new/New.csproj"] = [Pass("N.Reg.AC1_meter_name [net8.0]"), Pass("N.Reg.AC1_meter_name [net9.0]"), Fail("N.Reg.AC2_x [net8.0]"), Pass("N.Reg.AC4_y [net8.0]")],
            ["old/Old.csproj"] = [Pass("N.Old.AC3_z [net8.0]"), Pass("N.Old.AC4_w [net8.0]")],
        };

        var traces = Traceability.Build(criteria, results, new HashSet<string> { "N.Old.AC4_w [net8.0]" }, new HashSet<string> { "new/New.csproj" });

        Assert.Equal(["proved", "failing", "tested", "proved"], traces.Select(t => t.State));
        Assert.All(traces[0].Tests, t => Assert.True(t.Proves && t.NoBuild));
        Assert.False(traces[2].Tests[0].Proves);
        Assert.Equal("2 do not build", Traceability.WithoutTheChange(traces[0]));
        Assert.Equal("0 fail", Traceability.WithoutTheChange(traces[2]));
        Assert.Equal("1 fails, 1 does not build", Traceability.WithoutTheChange(traces[3]));

        // Without the list of projects, as in reports from before, nothing changes.
        Assert.Equal(["tested", "failing", "tested", "proved"], Traceability.Build(criteria, results, new HashSet<string> { "N.Old.AC4_w [net8.0]" }).Select(t => t.State));
    }

    [Fact]
    public void Only_single_identifiers_in_backticks_name_a_test()
    {
        Assert.Equal(["ApiApprovalTests", "HealthChecks", "Network", "SocketException", "public_api"],
            Traceability.BacktickNames("`ApiApprovalTests.public_api` in `test/_SHARED/ApiApprovalTests.cs` for `HealthChecks.Network`, a `SocketException`, `127.0.0.1:<port>`").Order(StringComparer.Ordinal));
        // Only the class and the method of a test count, so `Network` does not match a namespace.
        Assert.Equal(["ApiApprovalTests", "public_api"], Traceability.ClassAndMethod("HealthChecks.Network.Tests.ApiApprovalTests.public_api(x: 1) [net8.0]"));
    }
}
