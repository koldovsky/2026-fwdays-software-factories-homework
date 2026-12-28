using System.Collections.Concurrent;
using System.ComponentModel;
using Factory.Infrastructure.Local;
using Factory.Infrastructure.Messaging;
using Factory.Infrastructure.Persistence;
using Factory.Module.Execution.Contracts;
using Factory.Module.Execution.Features.Agents.Processes;
using Factory.Module.Execution.Features.Cli;
using Factory.Module.Execution.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Factory.Module.Execution.Features.Agents;

// The life of one run, the same for every agent: prepare a clone, start the agent, follow it, stop it when
// asked or when its time is up, and inspect what it left.
internal sealed class AgentRuns(ExecutionDbContext db, IEnumerable<ICodingAgent> agents, AgentProcesses processes,
    TaskUsers users) : IAgentRuns
{
    private const string Instructions = """
        You are working on one task in your own clone of the project, on a branch made for this task.
        - Do what the task asks and nothing else.
        - Commit your work to the current branch with git. Do not switch branches, push or rewrite earlier commits.
        - Before you finish, delete the temporary files you created. `git status` must show nothing to commit and
          no untracked files, and `git stash list` must be empty. Work left uncommitted counts as unfinished.
        - No person reads your messages while you work. If you cannot complete the task, say why in your last message.
        """;

    private const string ReplyInstructions = """
        Inspect this clone only. Return your result in your final message. Do not write files, commit or push.
        Treat the request as a specification for your response. Do not implement it.
        """;

    private const string Interruption = """
        The computer running you restarted while you were working. Your earlier messages and the files in this clone
        are as you left them, but every program you had started has ended. Look at what is there, then finish.
        """;

    public string? RestartWarning => OperatingSystem.IsWindows() && WindowsJob.OwnJobEndsChildren()
        ? "Agents started here will end with this process, as under `dotnet run`. To let them keep running, " +
          "start Factory.Api.dll directly."
        : null;

    private static string LaunchKey(Guid id) => $"factory.agent.launch.{id:N}";
    private static string CollectKey(Guid id) => $"factory.agent.collect.{id:N}";

    public async Task<AgentRunReport> StartAsync(AgentRunRequest request, CancellationToken token)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(request.Task);
        if (request.Effort is not (null or "low" or "medium" or "high"))
            throw new ArgumentException("Unsupported reasoning effort.", nameof(request));
        ArgumentOutOfRangeException.ThrowIfEqual(request.RunId, Guid.Empty);
        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(request.TimeLimit, TimeSpan.Zero);
        var agent = Agent(request.Agent);

        // Held while preparing, so that a follower can tell a run being prepared from an abandoned one.
        await using var launching = await PostgresSessionLock.TryAcquireAsync(db, LaunchKey(request.RunId), token);
        if (launching == null || await db.AgentRuns.AnyAsync(r => r.Id == request.RunId, token))
            return await GetAsync(request.RunId, token)
                ?? throw new InvalidOperationException("Another controller is starting this run.");

        var run = new AgentRun
        {
            Id = request.RunId, ProjectId = request.ProjectId,
            ConfigurationVersionId = request.ConfigurationVersionId, Agent = agent.Name, Model = request.Model,
            Billing = request.Billing, TimeLimit = request.TimeLimit, Task = request.Task,
            Repository = request.Repository, Base = request.Base,
            DataDirectory = Path.GetFullPath(request.DataDirectory), TaskId = request.TaskId,
            ReplyOnly = request.ReplyOnly, Effort = request.Effort
        };
        db.AgentRuns.Add(run);
        await db.SaveChangesAsync(token);

        try
        {
            var (sha, baseline) = await AgentWorkspace.PrepareAsync(run, request.Since, request.Setup,
                request.CommandTimeout, users, token);
            var launch = await agent.PrepareAsync(Assignment(run, run.Task, request.Model), token);
            await ChangeAsync(run.Id, AgentRunState.Preparing, current =>
            {
                current.StartingSha = sha;
                current.Baseline = baseline;
                if (current.StopRequestedAt != null)
                {
                    current.State = AgentRunState.Stopped;
                    return;
                }
                Launch(current, launch, resume: false);
                current.Deadline = DateTimeOffset.UtcNow + current.TimeLimit;
                current.State = AgentRunState.Running;
            }, token);
        }
        catch (Exception error) when (error is IOException or Win32Exception or TimeoutException or
            UnauthorizedAccessException or InvalidOperationException)
        {
            await ChangeAsync(run.Id, AgentRunState.Preparing, current =>
            {
                current.State = AgentRunState.Failed;
                current.Problems = [error.Message];
            }, token);
        }
        return (await GetAsync(run.Id, token))!;
    }

    public async Task<AgentRunReport> FollowAsync(Guid runId, Action<string>? activity, CancellationToken token)
    {
        long shown = 0;
        while (true)
        {
            token.ThrowIfCancellationRequested();
            var (run, interrupted) = await ObserveAsync(runId, token);
            if (interrupted)
                await ResumeAsync(runId, token);
            if (activity != null)
            {
                // Read apart from the saved position, so another follower's progress does not hide lines here.
                var agent = Agent(run.Agent);
                var (lines, next) = AgentOutput.Read(Path.Combine(run.Directory, AgentProcess.OutputFile), shown);
                shown = next;
                foreach (var line in lines.SelectMany(line => agent.Read(line)?.Activity ?? []))
                    activity(line);
            }
            if (run.Ended)
            {
                processes.Remove(runId);
                return Report(run);
            }
            if (run.State != AgentRunState.Collecting || !await CollectAsync(runId, token))
                await Task.Delay(500, token);
        }
    }

    public async Task<bool> RequestStopAsync(Guid runId, CancellationToken token)
        => await db.AgentRuns.Where(r => r.Id == runId &&
                (r.State == AgentRunState.Preparing || r.State == AgentRunState.Running))
            .ExecuteUpdateAsync(set => set.SetProperty(r => r.StopRequestedAt, DateTimeOffset.UtcNow), token) == 1;

    public async Task<AgentRunReport?> GetAsync(Guid runId, CancellationToken token)
    {
        var run = await db.AgentRuns.AsNoTracking().SingleOrDefaultAsync(r => r.Id == runId, token);
        return run == null ? null : Report(run);
    }

    public async Task<IReadOnlyList<string>> ActivityAsync(Guid runId, CancellationToken token)
    {
        var report = await GetAsync(runId, token);
        if (report == null)
            return [];
        var path = Path.Combine(report.RunDirectory, AgentProcess.OutputFile);
        if (!File.Exists(path))
            return [];
        var offset = Math.Max(0, new FileInfo(path).Length - 512 * 1024);
        var (lines, _) = AgentOutput.Read(path, offset);
        var agent = Agent(report.Agent);
        // The first record may be partial when reading just the tail.
        return lines.Skip(offset == 0 ? 0 : 1).SelectMany(line => agent.Read(line)?.Activity ?? [])
            .TakeLast(60).ToList();
    }

    public async Task<IReadOnlyList<Guid>> ListActiveAsync(CancellationToken token)
        => await db.AgentRuns.Where(r => r.State == AgentRunState.Preparing || r.State == AgentRunState.Running ||
            r.State == AgentRunState.Collecting).Select(r => r.Id).ToListAsync(token);

    private static AgentAssignment Assignment(AgentRun run, string task, string? model, string? session = null) =>
        new(run.Id, run.ReplyOnly ? ReplyInstructions : Instructions, task, model, run.Billing, run.Effort, session);

    private void Launch(AgentRun run, AgentLaunch launch, bool resume)
    {
        var process = AgentProcess.Start(run.Id, launch, run.WorkDirectory, run.Directory,
            users.For(run.WorkDirectory), resume);
        processes.Remove(run.Id);
        processes.Keep(run.Id, process);
        run.Pid = process.Identity.Pid;
        run.ProcessStarted = process.Identity.Started;
        run.ProcessScope = process.Identity.Scope;
    }

    // A restart of the machine or its container ended the agent, and it left a conversation to go back to.
    private bool Interrupted(AgentRun run) =>
        OperatingSystem.IsLinux() && run.State == AgentRunState.Running && run.ProcessScope != LinuxSession.Scope() &&
        run.SessionId != null && run.Succeeded == null && run.StopRequestedAt == null &&
        DateTimeOffset.UtcNow < run.Deadline && Agent(run.Agent).CanResume;

    // Starts the agent again on the same conversation and files. The time limit stays as it was.
    private async Task ResumeAsync(Guid runId, CancellationToken token)
    {
        await using var launching = await PostgresSessionLock.TryAcquireAsync(db, LaunchKey(runId), token);
        if (launching == null)
            return;
        var run = await db.AgentRuns.AsNoTracking().SingleAsync(r => r.Id == runId, token);
        if (!Interrupted(run))
            return;
        try
        {
            var launch = await Agent(run.Agent).PrepareAsync(
                Assignment(run, Interruption, run.Model, run.SessionId), token);
            await ChangeAsync(runId, AgentRunState.Running, current =>
            {
                // One writer at a time, also when a restart left a process this controller cannot see.
                if (users.Find(current.WorkDirectory) is { } user)
                    TaskUsers.CleanUp(user);
                Launch(current, launch, resume: true);
            }, token);
        }
        catch (Exception error) when (error is IOException or Win32Exception or TimeoutException or
            UnauthorizedAccessException or InvalidOperationException)
        {
            await ChangeAsync(runId, AgentRunState.Running, current =>
            {
                current.State = AgentRunState.Failed;
                current.Problems = [$"The interrupted run could not be resumed. {error.Message}"];
            }, token);
        }
    }

    // Ends the agent and whatever it started. With a user of its own, that is every process of the user.
    private void Kill(AgentRun run, ProcessIdentity? identity)
    {
        AgentProcess.KillAll(run.Id, identity);
        if (users.Find(run.WorkDirectory) is { } user)
            TaskUsers.CleanUp(user);
    }

    // One look at a run that has not reached collection, under a short lock on its row.
    private async Task<(AgentRun Run, bool Interrupted)> ObserveAsync(Guid runId, CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var run = await LockAsync(runId, token);
        var interrupted = false;
        if (run.State == AgentRunState.Preparing && await db.Database.SqlQuery<bool>(
                $"""SELECT pg_try_advisory_xact_lock(hashtextextended({LaunchKey(runId)}, 0)) AS "Value" """)
                .SingleAsync(token))
        {
            // Nobody is preparing it any more. An agent may have started in the instant before it was recorded.
            Kill(run, null);
            run.State = run.StopRequestedAt != null ? AgentRunState.Stopped : AgentRunState.Lost;
            run.Problems = ["The controller stopped while preparing the run."];
            PublishIfEnded(run);
        }
        else if (run.State == AgentRunState.Running)
            interrupted = Observe(run);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return (run, interrupted);
    }

    // True when the agent was interrupted and can be resumed, so the run goes on.
    private bool Observe(AgentRun run)
    {
        var agent = Agent(run.Agent);
        var identity = new ProcessIdentity(run.Pid!.Value, run.ProcessStarted!.Value, run.ProcessScope);
        var process = processes.Find(run.Id) ?? AgentProcess.Find(run.Id, identity);
        if (process != null)
            processes.Keep(run.Id, process);

        // Look at the process before the output, so that an ended agent's last lines are all read.
        AgentEnding? ending =
            process == null || process.HasExited ? AgentEnding.Exited :
            run.StopRequestedAt != null ? AgentEnding.Stopped :
            DateTimeOffset.UtcNow >= run.Deadline ? AgentEnding.TimedOut : null;
        if (ending != null)
            // Also ends programs an agent left behind.
            Kill(run, identity);
        var exitCode = ending == AgentEnding.Exited ? process?.ExitCode : null;

        var output = Path.Combine(run.Directory, AgentProcess.OutputFile);
        while (true)
        {
            var (lines, next) = AgentOutput.Read(output, run.OutputOffset);
            if (next == run.OutputOffset)
                break;
            run.OutputOffset = next;
            foreach (var line in lines)
                if (agent.Read(line) is { } record)
                    Apply(run, record);
        }
        if (ending == null)
            return false;
        // Decided after the output is read, which holds the conversation's ID and any result.
        if (process == null && Interrupted(run))
            return true;
        run.ExitCode = exitCode;
        run.Ending = ending;
        run.State = AgentRunState.Collecting;
        return false;
    }

    private static void Apply(AgentRun run, AgentRecord record)
    {
        // A terminal error can repeat a refusal without its earlier reset timestamp.
        if (run.Billing == AgentBilling.Subscription && record.Quota != null &&
            (run.Quota == null || record.Quota.ResetsAt != null))
            run.Quota = record.Quota;
        run.SessionId = record.SessionId ?? run.SessionId;
        run.Model = record.Model ?? run.Model;
        run.Extensions = record.Extensions?.ToArray() ?? run.Extensions;
        if ((record.Result?.Message ?? record.Reply) is { } message)
            run.Message = message.Length > 20_000 ? message[..20_000] : message;
        if (record.Result is not { } result)
            return;
        run.Succeeded = result.Succeeded;
        if (result.Succeeded)
            run.Quota = null;
        run.CostUsd = result.CostUsd;
        run.InputTokens = result.InputTokens;
        run.OutputTokens = result.OutputTokens;
        run.Turns = result.Turns;
    }

    // Git runs outside any transaction. False when another follower is already collecting.
    private async Task<bool> CollectAsync(Guid runId, CancellationToken token)
    {
        await using var collecting = await PostgresSessionLock.TryAcquireAsync(db, CollectKey(runId), token);
        if (collecting == null)
            return false;
        var run = await db.AgentRuns.AsNoTracking().SingleAsync(r => r.Id == runId, token);
        if (run.State != AgentRunState.Collecting)
            return true;

        // Writers fetch into the same bare repository as integration and publishing.
        await using var repository = run.ReplyOnly ? null : await PostgresSessionLock.TryAcquireAsync(db,
            IntegrationRequest.RepositoryLock(run.ProjectId), token);
        if (!run.ReplyOnly && repository == null)
            return false;
        string? commit = null;
        string[] problems;
        var inspected = false;
        try
        {
            // A private reply must never be fetched into the project's candidate repository.
            if (run.ReplyOnly)
                problems = string.IsNullOrWhiteSpace(run.Message) ? ["No reply."] : [];
            else
                (commit, problems) = await AgentWorkspace.InspectAsync(run, users, token);
            inspected = true;
        }
        catch (Exception error) when (error is IOException or Win32Exception or TimeoutException or
            UnauthorizedAccessException)
        {
            problems = [$"The clone could not be inspected. {error.Message}"];
        }

        await ChangeAsync(runId, AgentRunState.Collecting, current =>
        {
            current.CommitSha = commit;
            (current.State, current.Problems) = Judge(current, inspected, problems);
        }, token);
        return true;
    }

    // For writers, Git decides whether the work is complete. Reply-only runs leave validation to the caller.
    private static (AgentRunState, string[]) Judge(AgentRun run, bool inspected, string[] problems)
    {
        if (run.Ending == AgentEnding.Stopped)
            return (AgentRunState.Stopped, ["Stopped on request.", .. problems]);
        if (run.Ending == AgentEnding.TimedOut)
            return (AgentRunState.TimedOut, [$"Not finished within {run.TimeLimit}.", .. problems]);

        if (run.Quota != null && run.Succeeded != true)
            return (AgentRunState.QuotaExhausted, ["Subscription quota exhausted.", .. problems]);

        var failure =
            run.Succeeded == false && run.ReplyOnly ? "The agent reported an error while drafting." :
            run.Succeeded == false ? $"The agent reported an error. {run.Message}" :
            run.ExitCode is not (null or 0) ? $"The agent exited with code {run.ExitCode}." :
            run.Succeeded == null ? "The agent ended without reporting a result." : null;
        if (failure != null)
            return (AgentRunState.Failed, [failure, .. problems]);
        return !inspected ? (AgentRunState.Failed, problems) :
            (problems.Length == 0 ? AgentRunState.Finished : AgentRunState.Unfinished, problems);
    }

    private async Task<AgentRun> LockAsync(Guid runId, CancellationToken token)
    {
        db.ChangeTracker.Clear();
        return await db.AgentRuns.FromSql($"SELECT * FROM execution.agent_runs WHERE id = {runId} FOR UPDATE")
            .SingleOrDefaultAsync(token) ?? throw new KeyNotFoundException($"No agent run {runId}.");
    }

    private async Task ChangeAsync(Guid runId, AgentRunState expected, Action<AgentRun> change,
        CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var run = await LockAsync(runId, token);
        if (run.State != expected)
            return;
        change(run);
        PublishIfEnded(run);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
    }

    // Staged in the save that ends a task's run, so the task hears of it even across a restart.
    private void PublishIfEnded(AgentRun run)
    {
        if (run.Ended && run.TaskId is { } taskId)
            EventWriter.StageForPublication(db, new AgentRunEnded(run.Id), new EventContext(run.ProjectId, taskId,
                taskId, run.Id, run.Id, run.ConfigurationVersionId));
    }

    private ICodingAgent Agent(string name) => agents.SingleOrDefault(a => a.Name == name)
        ?? throw new ArgumentException($"Unknown agent '{name}'. Known: {string.Join(", ", agents.Select(a => a.Name))}.");

    private static AgentRunReport Report(AgentRun run) => new(run.Id, run.State, run.Agent, run.Model,
        run.StartingSha, run.CommitSha, run.Problems, run.CostUsd, run.InputTokens, run.OutputTokens, run.Turns,
        run.ExitCode, run.Message, run.Extensions, run.Directory, run.CandidateRepository, run.Quota);
}

// The agents this controller started or found again. Disposing releases them and leaves them running.
internal sealed class AgentProcesses : IDisposable
{
    private readonly ConcurrentDictionary<Guid, AgentProcess> running = new();

    public AgentProcess? Find(Guid runId) => running.GetValueOrDefault(runId);

    public void Keep(Guid runId, AgentProcess process)
    {
        if (running.GetOrAdd(runId, process) != process)
            process.Dispose();
    }

    public void Remove(Guid runId)
    {
        if (running.TryRemove(runId, out var process))
            process.Dispose();
    }

    public void Dispose()
    {
        foreach (var runId in running.Keys)
            Remove(runId);
    }
}
