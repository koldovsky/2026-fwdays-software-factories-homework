using Factory.Checks;

namespace Factory.Tests;

public class ProofTests
{
    private static TestOutcome Pass(string key) => new(key, "Passed", null);

    private static TestOutcome Fail(string key, string message = "boom") => new(key, "Failed", message);

    [Fact]
    public void A_test_that_fails_without_the_change_and_passes_with_it_proves_the_change()
    {
        var with = new Dictionary<string, IReadOnlyList<TestOutcome>>
        {
            ["t/T.csproj"] = [Pass("T.New [net8.0]"), Pass("T.New [net9.0]"), Pass("T.Old [net8.0]"), Fail("T.Network [net8.0]")],
        };
        var without = new Dictionary<string, IReadOnlyList<TestOutcome>?>
        {
            ["t/T.csproj"] = [Fail("T.New [net8.0]", "Description is null"), Fail("T.New [net9.0]"), Pass("T.Old [net8.0]"), Fail("T.Network [net8.0]")],
        };

        var report = Proof.Compare(with, without);

        Assert.Equal(ProofStates.Proved, report.State);
        Assert.Equal(["T.New [net8.0]", "T.New [net9.0]"], report.Tests.Select(t => t.Test));
        Assert.Equal("Description is null", report.Tests[0].Message);
        // A test that fails with the change too says nothing about the change.
        Assert.Equal(3, report.Compared);
        Assert.Equal("proved: 2 tests fail without the change and pass with it", report.Summary);
    }

    [Fact]
    public void Tests_that_pass_both_ways_do_not_prove_the_change()
    {
        var report = Proof.Compare(
            new Dictionary<string, IReadOnlyList<TestOutcome>> { ["t/T.csproj"] = [Pass("A"), Pass("B")] },
            new Dictionary<string, IReadOnlyList<TestOutcome>?> { ["t/T.csproj"] = [Pass("A"), Pass("B")] });

        Assert.Equal(ProofStates.NotProved, report.State);
        Assert.Equal("not proved: all 2 tests that pass with the change also pass without it", report.Summary);
    }

    [Fact]
    public void A_test_project_that_does_not_build_without_the_change_needs_it()
    {
        var report = Proof.Compare(
            new Dictionary<string, IReadOnlyList<TestOutcome>> { ["t/T.csproj"] = [Pass("A")], ["u/U.csproj"] = [Pass("B")] },
            new Dictionary<string, IReadOnlyList<TestOutcome>?> { ["u/U.csproj"] = [Pass("B")] });

        Assert.Equal(ProofStates.Proved, report.State);
        Assert.Equal(["t/T.csproj"], report.NeedTheChange);
        Assert.StartsWith("proved by build only", report.Summary, StringComparison.Ordinal);
    }

    [Fact]
    public void Nothing_to_compare_is_not_measured()
    {
        var report = Proof.Compare(
            new Dictionary<string, IReadOnlyList<TestOutcome>> { ["t/T.csproj"] = [Fail("A")] },
            new Dictionary<string, IReadOnlyList<TestOutcome>?> { ["t/T.csproj"] = [Fail("A")] });

        Assert.Equal(ProofStates.NotMeasured, report.State);
    }
}
