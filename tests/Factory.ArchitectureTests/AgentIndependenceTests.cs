using System.Reflection;
using ArchUnitNET.Loader;
using ArchUnitNET.xUnit;
using Xunit;
using static ArchUnitNET.Fluent.ArchRuleDefinition;

namespace Factory.ArchitectureTests;

public class AgentIndependenceTests
{
    // Another agent is added by another folder and one registration, with no change to how runs work.
    [Theory]
    [InlineData("ClaudeCode")]
    [InlineData("Codex")]
    public void Only_registration_depends_on_a_particular_agent(string agent)
    {
        const string root = "Factory.Module.Execution";
        var provider = $"{root}.Features.Agents.{agent}";
        var assembly = Assembly.Load(root);
        var architecture = new ArchLoader().LoadAssemblies(assembly).Build();
        var specific = Types().That().ResideInNamespaceOrBelow(provider);
        Assert.NotEmpty(specific.GetObjects(architecture));

        Types().That().ResideInAssembly(assembly)
            .And().DoNotResideInNamespaceOrBelow(provider)
            .And().DoNotHaveFullName($"{root}.ExecutionModule")
            .Should().NotDependOnAny(specific)
            .Because("what differs between agents stays behind ICodingAgent")
            .Check(architecture);
    }
}
