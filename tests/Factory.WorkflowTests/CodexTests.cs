using System.Text;
using Factory.Infrastructure.Local;
using Factory.Module.Execution.Contracts;
using Factory.Module.Execution.Features.Agents;
using Factory.Module.Execution.Features.Agents.Codex;
using Xunit;

namespace Factory.WorkflowTests;

public class CodexTests
{
    private static AgentRecord? Read(string json) =>
        new CodexAgent(new()).Read(Encoding.UTF8.GetBytes(json));

    [Fact]
    public void Only_completion_signals_success_and_cache_hits_are_already_counted()
    {
        Assert.Null(Read("broken"));
        Assert.Null(Read("[]"));
        Assert.Null(Read("""{"type":"item.completed","item":42}"""));
        Assert.Equal("abc", Read("""{"type":"thread.started","thread_id":"abc"}""")!.SessionId);
        Assert.Null(Read("""{"type":"error","message":"reconnecting"}""")!.Result);
        var message = Read("""{"type":"item.completed","item":{"type":"agent_message","text":"Привет"}}""");
        Assert.Equal("Привет", message!.Reply);
        Assert.Null(message.Result);
        var end = Read("""
            {"type":"turn.completed","usage":{"input_tokens":60,"cached_input_tokens":30,"output_tokens":40}}
            """);
        Assert.Equal(new AgentResult(true, null, null, 60, 40, 1), end!.Result);
        Assert.Null(Read("""{"type":"turn.completed"}""")!.Result!.InputTokens);
    }

    [Fact]
    public void Each_billing_uses_only_its_own_credential()
    {
        var chat = new ProjectCommandResult("", 0, "Logged in using ChatGPT\r\n");
        var signedOut = new ProjectCommandResult("", 1, "Not logged in\n");
        var unknown = new ProjectCommandResult("", 0, "Logged in using an API key");
        Assert.Null(CodexAgent.ApiKey(AgentBilling.Subscription, chat, null));
        Assert.Equal("fixture", CodexAgent.ApiKey(AgentBilling.ApiKey, signedOut, "fixture"));
        // A key kept for other projects is not passed to a subscription run.
        Assert.Null(CodexAgent.ApiKey(AgentBilling.Subscription, chat, "fixture"));
        Assert.Throws<InvalidOperationException>(() => CodexAgent.ApiKey(AgentBilling.ApiKey, chat, "fixture"));
        foreach (var billing in new[] { AgentBilling.Subscription, AgentBilling.ApiKey })
        {
            Assert.Throws<InvalidOperationException>(() => CodexAgent.ApiKey(billing, signedOut, null));
            Assert.Throws<InvalidOperationException>(() => CodexAgent.ApiKey(billing, unknown, null));
        }
    }
}
