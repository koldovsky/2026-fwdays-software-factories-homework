# AI software factory

We are building a C# factory that can delegate a change, check the result independently and pause for a human decision. The first milestone is a reproducible change to a small product. The long-term goal is a tool we can trust with personal and professional projects.

**Plan Step 14 · Several at once.** [Run independent tasks in parallel](#run-independent-tasks-in-parallel), watch the merge queue and decide how to handle a subscription limit.

**Plan Steps 10 and 11.** [Plan a new project](#plan-a-new-project) from a brief, then [build the approved plan](#build-the-approved-plan). Try the tally counter offline with scripted agents.

**Plan Step 9 · Classification.** [Choose models by task rating](#choose-models-by-task-rating) and inspect why a request or a particular change needs human review.

**Plan Step 8 · Control panel.** [Open Factory Control Room](#open-factory-control-room) to register projects, run tasks, review the checked changes and approve a local merge. Try it without calling a model.

**Plan Step 7 · Review.** [Ask the other provider to review a checked commit](#review-a-checked-commit). Blocking findings go back to the author. A disagreement that lasts three rounds comes to you.

**Plan Step 6 · Two providers.** [Choose Codex or Claude Code](#give-an-agent-a-task) for the same workflow. [Compare both on KBD-01](#replay-kbd-01) with one starting commit and one approved set of private tests.

**Plan Steps 4 and 5.** A [setup task](#let-an-agent-draft-the-commands) drafts a new project's commands for your approval. A [holdout task](#judge-a-task-with-private-tests) drafts private checks for a public request.

**Plan Step 3 · The full loop.** [Send a task over HTTP](#take-a-task-to-a-verified-commit) and the factory checks the unchanged project, has an agent do the work, judges the exact commit and sends a failure back to an agent. Claude completed [C#](docs/KBD-01-CSharp.md) and [Python](docs/KBD-01-Python.md) in one attempt each. The dispatcher now recovers the [missing receipt observed in Python](docs/KBD-01-Python.md#why-the-task-needed-recovery) automatically. The stand-in exercised automatic repair. The sections from [event delivery](#check-event-delivery) to [project verification](#check-project-verification) reproduce the earlier rehearsals.

- [Implementation handoff](docs/handoff.md) gives the next session a starting point, the proposed sequence and the reasons behind key decisions.
- [Plan to finish](docs/plan.md) proposes the remaining steps for the whole factory, with the homework last, and lists the decisions they need.
- [Project memory](docs/memory.md) tracks agreed decisions, open questions and the next step.
- [Backend architecture](docs/architecture.md) explains the agreed stack and how to handle a duplicate answer to a quota question.
- [Run history](docs/run-history.md) covers event metadata, private logs and recovery after a restart.
- [KBD-01](docs/KBD-01.md) defines the first product change and the defect the independent checker must catch.
- [Course walkthrough](docs/course.md) explains the example, the proposed human decision flow and what to test.
- [Homework](assignment.md) includes the [task card](task-template.md), [proof pack](proof-pack.md), [self-assessment](checklist.md) and [PR template](.github/pull_request_template.md).
- [CSV-01](.example/README.md) contains the original example from the starter repository.

## Build the controller

From the repository root, use a stable .NET 10 SDK. [global.json](global.json) selects the latest installed stable 10.0 SDK. No database, Docker or provider login is needed.

```powershell
dotnet --version
dotnet sln Factory.slnx list
dotnet build Factory.slnx
dotnet run --project src/Factory.Api --no-build --urls http://127.0.0.1:5080
```

In another PowerShell window, run `Invoke-RestMethod http://127.0.0.1:5080/health`. Expect `Healthy`. This checks only that the host responds. Stop it with Ctrl+C in the first window.

### Why the reference points one way

The solution lists six production projects, four test projects and one offline CLI fixture. Inspect the direct production references with PowerShell.

```powershell
Get-ChildItem src -Directory | ForEach-Object {
    $_.Name
    dotnet reference list --project $_.FullName
}
```

| Project | Direct references |
| --- | --- |
| Api | All four modules and Infrastructure |
| Workflow | Projects, Execution, Verification and Infrastructure |
| Projects, Execution and Verification | Each references only Infrastructure |
| Infrastructure | None |

Workflow requests an attempt and later receives an `AttemptReported` event. Execution defines both contracts. The event travels back to Workflow at runtime, but only [Workflow](src/Factory.Module.Workflow/Factory.Module.Workflow.csproj) needs to reference Execution at build time.

**Try breaking the build.** In a disposable copy, add this line inside the `ItemGroup` in [Execution](src/Factory.Module.Execution/Factory.Module.Execution.csproj).

```xml
<ProjectReference Include="../Factory.Module.Workflow/Factory.Module.Workflow.csproj" />
```

Run `dotnet build Factory.slnx`. MSBuild cannot build either module first because each needs the other. On SDK 10.0.300, restore failed with `MSB4006`. Remove the line and build again.

## Check module visibility

Run the [ArchUnitNET rule](tests/Factory.ArchitectureTests/ModuleVisibilityTests.cs) from the Git root.

```powershell
dotnet build Factory.slnx
dotnet test Factory.slnx --no-build
```

Expect 52 passing cases offline with Git on PATH, including the [KBD-01 checker tests](#check-the-kbd-01-contract). Each visibility test checks that it selected the module's internal context. The 133 [database tests](#check-event-delivery) are skipped outside the PostgreSQL rehearsal.

To reproduce the control failure, change [StartAttemptHandler](src/Factory.Module.Execution/Features/StartAttempt/StartAttemptHandler.cs) from `internal` to `public` and rerun **both** commands. The build succeeds and the Execution case reports `Factory.Module.Execution.Features.StartAttempt.StartAttemptHandler is public`. Restore `internal` and rerun both commands. Using `--no-build` alone after editing would test stale binaries.

The rule checks [compiled visibility](docs/architecture.md#agreed-contract-ownership). A test host timeout or zero discovered tests gives the factory no evidence about the change.

## Check migration ownership

The [five offline cases](tests/Factory.ArchitectureTests/MigrationOwnershipTests.cs) inspect the EF models and generated SQL. Each module must map the shared tables even though its migrations exclude them. Removing `MapSharedTablesForModule()` from [Execution](src/Factory.Module.Execution/Persistence/ExecutionDbContext.cs) should fail its case after a rebuild.

For the [Linux Docker check](#run-the-linux-rehearsal-in-docker), the image includes all prerequisites. To exercise migrations directly on Windows or Linux, use PowerShell 7.4+, `dotnet-ef` 10 and the PostgreSQL utilities `initdb`, `pg_ctl`, `createdb` and `psql` on PATH. Run from the repository root.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1
```

The [rehearsal](tests/Test-Migrations.ps1) starts a separate password-protected PostgreSQL instance on loopback with temporary data and a random port. It checks the table list after each update, then stops the instance and removes its files. Each context creates its own `migration_history`. Infrastructure owns `inbox`, `outbox`, `event_log`, `outbox_routes` and `outbox_deliveries`. The script lists the expected tables for each module.

On the first update EF can log a failed lookup of the missing history table before creating it. Check the script exit code and final 24 tables. The API takes its connection from [appsettings.json](#set-up-a-permanent-database) or `ConnectionStrings__Factory` and [migrates on startup](#set-up-a-permanent-database).

For future migrations use the owning project with `--startup-project src/Factory.Api`, `--context <Name>DbContext` and `--output-dir Persistence/Migrations`. Change the generated migration class to `internal` before rerunning the visibility checks.

## Check event delivery

Use the [migration rehearsal prerequisites](#check-migration-ownership). The switch runs the solution tests against a temporary PostgreSQL cluster. Each database scenario gets a clone of the migrated database.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

The older `-IncludeMessaging` switch remains an alias. [DeliveryTests](tests/Factory.MessagingTests/DeliveryTests.cs) uses a [test module](tests/Factory.MessagingTests/TestModule.cs) to simulate an attempt producing a candidate for verification.

To reproduce the [Python run's missed receipt](docs/KBD-01-Python.md#why-the-task-needed-recovery) without a model, run the messaging tests, [upgrade tests](tests/Factory.WorkflowTests/DeliveryMigrationTests.cs) and HTTP regression after building. The HTTP test recreates the older controller's acknowledgement and verifies that the task reaches `Done` with one run and one report.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~DeliveryTests|FullyQualifiedName~DeliveryMigrationTests|FullyQualifiedName~A_check_acknowledged_by_the_old_controller"
```

| Interruption or duplicate | Check after recovery |
| --- | --- |
| EventLog constraint fails at commit | The attempt remains incomplete. The event, message and both deliveries roll back together. |
| Handler fails to save a follow-up | That handler loses its receipt, effect and event together. The other handler's receipt survives. |
| The first handler commits but its acknowledgement fails | The second handler runs in the same poll. The next poll retries the first acknowledgement without repeating the effect. |
| Both handlers commit but the final Outbox update fails | A fresh dispatcher completes the last acknowledgement and leaves one verification request and one history entry. |
| An older controller acknowledges a message after only one handler commits | The remaining handler's delivery is still pending, so the current controller runs it. The original handler's effect and the event history stay unchanged. |
| Two simultaneous deliveries, then a different message about the same attempt | Each handler runs once per message. The fixture's business constraint allows only one automatic request per attempt. |
| 49 unsupported deliveries push the second handler of a supported event onto the next page | Both supported handlers run. The unsupported deliveries remain pending. |
| A handler is replaced between two publications | Each message goes to the handlers assigned when it was published. |
| 10,000 deliveries have completed | PostgreSQL uses the pending index. An idle poll finishes even with the Outbox and Inbox tables locked. |
| An update, deletion or truncation targets the EventLog | PostgreSQL rejects the statement. |

With a connection string configured, the API [worker](src/Factory.Api/OutboxWorker.cs) polls immediately and waits two seconds between polls. To inspect the first page of pending deliveries in PostgreSQL, use the same filter and order as the worker.

```sql
SELECT occurred_at, message_id, handler_id
FROM infrastructure.outbox_deliveries
WHERE delivered_at IS NULL
ORDER BY occurred_at, message_id, handler_id
LIMIT 50;
```

An older controller can set `outbox.dispatched_at` while a handler is still missing. If a pending delivery already has an Inbox receipt for the same message and handler, only the acknowledgement remains. See [delivery behavior](docs/architecture.md#step-4-delivery-behavior) for upgrade and routing rules.

## Check project history

Use the [full rehearsal](#check-event-delivery) above. [ConfigurationTests](tests/Factory.ProjectsTests/ConfigurationTests.cs) calls the same [registry contract](src/Factory.Module.Projects/Contracts/IProjectRegistry.cs) available to Workflow. Step 5 exposes this through dependency injection only. There are no project HTTP routes yet.

| Action in the test | Evidence after reopening the registry |
| --- | --- |
| Register a mock project with a limit of five | v1 contains five, `Subscription` and `AskHuman`. Saving identical settings keeps v1. |
| Lower the limit to two and change quota handling to `Stop` | Looking up v2 by project and version ID still returns two and `Stop`. |
| Restore the original values | The current read returns v3 with the same settings as v1 and a distinct ID. |

Other cases force a failed first version, race two editors, archive a project and attempt to rewrite stored history. The numbers are test inputs. The [retry scenario](docs/run-history.md#configuration-history) uses the same limits with three recorded mock attempts.

## Check human decisions

Run the [full rehearsal](#check-event-delivery) with `-IncludeTests`. The [restart test](tests/Factory.WorkflowTests/ControllerRestartTests.cs) starts the API host on a random loopback port in a child process. It saves a task, reads the committed checkpoint, kills that child and starts the host in the test process. Compare the task and question IDs, start time, version and prompt across the restart. There should be zero continuations until the answer arrives.

The [decision tests](tests/Factory.WorkflowTests/HumanDecisionTests.cs) exercise the [Workflow contract](src/Factory.Module.Workflow/Contracts/ITaskWorkflow.cs) directly.

| Action | Expected durable outcome |
| --- | --- |
| Submit Continue twice with both requests waiting at the database | One `Applied`, one `AlreadyResolved`, one decision and one continuation |
| Choose Cancel under v2, restore the original settings as v3 and send a late Continue | The task stays cancelled, cites v2 and has no continuation |
| Send another task's question ID or try to resume an archived project | The checkpoint remains pending |
| Force the continuation insert to fail | The answer rolls back too. A retry reads current settings and schedules one continuation. |
| Reuse the same service after a failed Continue | Saving another task leaves the original question pending. The owner can still cancel it. |

The initial checkpoint asks one question. `Ready` means Workflow has recorded work to resume. The contract is available through dependency injection. There are no human decision HTTP routes or dashboard controls yet.

## Check mock execution

Run from the Git root with the [migration prerequisites](#check-migration-ownership). No provider account, code checkout for a target project or permanent database is needed.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

The [restart test](tests/Factory.WorkflowTests/ControllerRestartTests.cs) enables the mock worker in a child controller. The first attempt exhausts a synthetic subscription. After the controller dies, the replacement reads the same quota question. A generic Continue is invalid. Two switch requests compete, one wins and the second attempt finishes on the secondary mock subscription. The original Continue remains in history.

The [mock scenarios](tests/Factory.WorkflowTests/MockExecutionTests.cs) also drive each poll separately to control exactly when a failure or a settings edit occurs.

| Interruption or decision | Expected evidence |
| --- | --- |
| Upgrade a populated Step 6 database | Pending, cancelled and ready tasks retain their question IDs, prompts and earlier decisions |
| Registration commits and Workflow loses the reply | The original attempt survives. Early delivery rolls back its Inbox claim until Workflow acknowledges the registration. |
| Two processors pick up pending work | One outcome, one EventLog entry and a matching Outbox message |
| Outcome publication fails | The registered attempt stays pending. A later poll can finish it. |
| Wait for reset | Only a signal for the exhausted attempt schedules a retry on that subscription |
| Switch permission disappears | A stale answer is rejected. Revocation after an answer blocks the queued switch at dispatch. |
| Lower a five-attempt limit to two after three failures, then restore five | Request four cites v2 and has no attempt ID. Restoring five leaves it blocked. |

The [mock worker](src/Factory.Api/MockExecutionWorker.cs) requires a configured database and explicit `Factory__EnableMockExecution=true`. Leave it off outside a synthetic database. When enabled it polls all ready tasks and pending mock attempts there every two seconds. The tests supply their own settings. The mock never starts a CLI. `MockCompleted` supplies no verification verdict.

## Check independent verification

Use Git on PATH, the stable .NET 10 SDK and the [PostgreSQL rehearsal prerequisites](#check-migration-ownership). Run from the Git root.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

[CandidateReviewTests](tests/Factory.WorkflowTests/CandidateReviewTests.cs) uses a temporary repository with no remote. The test drives explicit in-process calls and supplies synthetic commits in place of an agent. The opt-in worker checks pinned commits from [interrupted](#check-interrupted-candidates) and [completed](#check-a-completed-writer) writers.

| What changes | What the factory can conclude |
| --- | --- |
| The implementation worktree has an untracked `Message.cs` | The local build prints exactly `ready`. No report exists. |
| Only `Program.cs` is committed | The first clean checkout fails with `CS2001`. Its report survives checkout removal. Workflow queues a retry subject to the current settings. |
| The retry commits `Message.cs` | A new checkout at the second SHA builds and emits the five expected bytes. Only this SHA is verified. |
| The task branch advances again before the second check runs | The recorded second SHA still gets the verdict. The later commit has no verdict. |
| A program prints an extra newline | The process exits successfully. Verification rejects its output. |
| The commit is unavailable or the evidence changes before delivery | Workflow enters `NeedsReview` and schedules no retry. |
| Publishing the result fails | No report or outgoing verdict commits. The checkout remains available and another check uses a fresh directory. |

The tests remove their disposable repository, evidence and database at teardown. For the handling of real evidence and the limits of this rehearsal, see [verification history](docs/run-history.md#step-8-verification-evidence).

## Run the Linux rehearsal in Docker

The Linux runner targets modern glibc with pidfd support and readable procfs. The tested image uses Ubuntu 24.04. From the repository root with Docker running Linux containers, build the [test image](tests/Linux.Dockerfile) and run it without external network access.

```sh
docker build -f tests/Linux.Dockerfile -t factory-rehearsal:linux .
docker run --rm --init --network none --cpus 2 --memory 1024m -e DOTNET_PROCESSOR_COUNT=1 -e DOTNET_ThreadPool_ForceMinWorkerThreads=4 -e DOTNET_GCConserveMemory=5 factory-rehearsal:linux
```

The build downloads the SDK, PostgreSQL, Node.js, Python and .NET dependencies. The [build context](tests/Linux.Dockerfile.dockerignore) includes the solution, SDK policy, factory sources and tests. The test process runs as the image's unprivileged user. No database, credentials, bind mount or exposed port is required on the host. The container runs migrations and the full suite with a disposable PostgreSQL cluster. Use `--init` so orphaned fixture processes can be reaped after the controller dies.

This exercises a controller process restart inside a running Linux container. Replacing the whole container also replaces its PID namespace. Recovery pauses on a changed or unreadable scope. The [deployment plan](docs/memory.md#agreed-controller-deployment-plan) uses the existing PostgreSQL server through `ConnectionStrings__Factory` and external named volumes for workspaces, execution logs and verification evidence. The disposable cluster belongs only to the test suite.

## Check CLI recovery

Use the [Linux container](#run-the-linux-rehearsal-in-docker) or run directly with Git and the [migration prerequisites](#check-migration-ownership). Start in the Git root.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

Look for [CliRehearsalTests](tests/Factory.WorkflowTests/CliRehearsalTests.cs). The test project deploys [Factory.ClaudeStandIn](tests/Factory.ClaudeStandIn/Program.cs) beside the test host. The adapter can launch only this fixed file. It has no provider account, network task, agent tools or real repository. The test starts the API with automatic mock execution disabled and enables `Factory__EnableCliRehearsalRecovery` on restart. The switch is off by default. It enables a startup scan of unfinished runs and a polling worker for recovered verification requests. Recovery alone never starts a writer.

| Observation | Factory response |
| --- | --- |
| The controller dies after one line and part of the next. The CLI completes line two during downtime. | Restart reads from the saved byte offset. The same PID finishes with three complete records and one event. The restarted Linux controller lacks the exit code and records `ExitUnknown`. |
| A matching writer is still running beyond its deadline. | Request a stop and pause the task. |
| Creation time differs by one tick, the image differs or the launch has no durable PID. | Leave the process alone and request human review. |
| A complete result remains but the PID is gone and the exit code is unavailable. | Record the missing exit status. The elapsed deadline cannot explain the exit. |
| A final result lacks its newline or the agent exits with an error after reporting success. | Keep an interrupted attempt. No replacement is scheduled. |

The [checkpoint](docs/run-history.md#offline-cli-checkpoint) describes what survives. The test deletes its own temporary logs and repository. `MockCompleted` still needs [independent verification](#check-independent-verification). A Stop answer closes an interrupted task without signalling a process of uncertain identity.

## Check interrupted candidates

Use the [CLI recovery prerequisites](#check-cli-recovery) on Windows or Linux. Run from the Git root.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

The [interrupted candidate tests](tests/Factory.WorkflowTests/InterruptedCandidateTests.cs) use a fresh project, disposable database and local repository with no remote. The test-only stand-in commits through [LibGit2Sharp](https://www.nuget.org/packages/LibGit2Sharp/0.32.0) in its own process. It exits with code 4 without a final result. Only an explicit `RunCandidateAsync` launch enables this experiment. The earlier inspection mode retains its original recovery rules.

| What the fixture does | What to look for |
| --- | --- |
| Commit the correct two-file program during controller downtime | Two restarts, one interrupted attempt, one verification report and a verified task |
| Commit a program with an extra newline, then advance the branch after Execution records the SHA | The first SHA fails. Competing workers leave one evidence file. Lowering the limit before dispatch blocks attempt two. |
| Leave uncommitted edits with the original HEAD | Retry evaluation preserves the edits. The base commit gets no report. |
| Use another attempt's marker or add a second marked commit | The task waits for human review. No automatic check or replacement starts. |
| Lose the recorded repository before verification | The task enters `NeedsReview` without a replacement. |

See the [recovery evidence](docs/run-history.md#interrupted-candidate-evidence) for the ownership assumptions and the records that explain the result. The synthetic fixture has no external tools or remote effects. Do not enable these workers against untrusted repositories.

## Check a surviving tool

Imagine a ten-minute attempt. At minute seven the CLI crashes while a generator still needs thirty seconds to finish. The generator can use the remaining three minutes. The controller checks the final Git state once the writer has exited. A restart does not grant another ten minutes.

On Windows or Linux, run from the Git root with the [migration prerequisites](#check-migration-ownership). The first test exercises platform process tracking without a database. The last command also runs the restart scenarios.

```powershell
dotnet build Factory.slnx
dotnet test tests/Factory.WorkflowTests --no-build --filter FullyQualifiedName~ToolJobTests
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

To isolate the late commit and competing monitors, use `pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter FullyQualifiedName~Surviving_tool`. The other test assemblies can report no matching tests. Check that the Workflow case actually ran.

| [Rehearsal](tests/Factory.WorkflowTests/SurvivingToolTests.cs) | Expected result |
| --- | --- |
| Kill the controller, let the CLI exit and keep its writer alive | `WaitingForTool` survives another interruption. No retry, verification request or outcome appears while the writer is active. |
| Let the writer commit while two monitors compete | One interrupted outcome, one pinned SHA, a passing independent check and no second coding attempt. |
| Move the original deadline into the past | Recovery stops the verified writer. With no commit, Workflow schedules a retry subject to the usual checks. |
| Change the recorded tool creation time by one tick | The tool stays alive. The task waits for review. No automatic retry or checkout reuse follows. |

Only the explicit `RunToolAsync` fixture starts a child. It runs one fixed copy of the test executable in writer mode. See [process evidence](docs/run-history.md#surviving-tool-evidence) for the limits of this check. Live agents and untrusted workspaces remain out of scope.

## Check an interrupted push

Build the solution and run these tests on Windows or Linux with the [migration prerequisites](#check-migration-ownership). The [Docker rehearsal](#run-the-linux-rehearsal-in-docker) includes the same tests.

```powershell
dotnet build Factory.slnx
dotnet test tests/Factory.WorkflowTests --no-build --filter FullyQualifiedName~FixtureRemoteTests
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter FullyQualifiedName~Push_
```

Look for ten Workflow cases in the filtered PostgreSQL run. Other assemblies can report no matches. The [stand-in](tests/Factory.ClaudeStandIn/Program.cs) commits and pushes in-process to a temporary bare repository. No external remote, provider, credentials or PR service is involved.

In the [restart tests](tests/Factory.WorkflowTests/InterruptedPushTests.cs), the controller dies with no recorded outcome. Suppose the task starts at A and the agent creates a marked child B.

| Remote task branch at recovery | Factory response |
| --- | --- |
| Points to B | Record `AtCandidate` and verify B once, even if the local tracking ref still says A. |
| Still at A, or absent both times | Record `Unconfirmed` and verify B locally. Leave the remote alone. |
| Another commit, or an existing branch disappeared | Record `Unexpected` and pause for review. |
| Remote unreadable or candidate identity uncertain | Record `Unknown` and pause for review. |

If there is no new commit and the remote is unchanged, retain edits for retry evaluation. See [push evidence](docs/run-history.md#interrupted-push-evidence) for the distinction between publication and verification.

## Check draft PR recovery

Use the [migration prerequisites](#check-migration-ownership) on Windows or Linux, or run the [full Docker rehearsal](#run-the-linux-rehearsal-in-docker). No hosting account, network access to a PR service or provider credentials are needed.

```powershell
dotnet build Factory.slnx
dotnet test tests/Factory.WorkflowTests --no-build --filter FullyQualifiedName~DraftLookupTests
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter FullyQualifiedName~Draft_
```

Look for two offline cases and eight Workflow cases in the filtered PostgreSQL run, which includes those two. Other assemblies can report no matches. The [tests](tests/Factory.WorkflowTests/InterruptedDraftTests.cs) use a bare Git repository and a task-specific PR response file outside the worktree.

| Observation after interruption | Expected response |
| --- | --- |
| One open draft for this repository, task branch, base and candidate SHA | Save its number and verify that SHA once. Two recovery monitors leave the service file untouched. |
| Git has B and the first draft query returns an empty list | Verify B with draft state `Unconfirmed`. Recovery creates nothing. |
| More than one match, wrong identity, stale SHA or a known draft disappears | Pause for review. A conflict detected before launch prevents the writer from starting. |
| The query response is unreadable | Record `Unknown` and pause for review. |

In the repair scenario, the first candidate fails the exact output check. The next attempt pushes a fix to the same draft #73. Both verdicts remain available under their own SHAs. See [draft evidence](docs/run-history.md#draft-pr-evidence).

## Check a completed writer

Run the [four cases](tests/Factory.WorkflowTests/CompletedCandidateTests.cs) with the [disposable PostgreSQL setup](#check-event-delivery), Git and the .NET SDK. The local stand-in uses the same candidate prompt as Step 9b. A fixture file named `report-success` tells it to emit a complete success record and exit zero. No provider login or network repository is involved.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~Completed_writer_'
```

| What the writer leaves behind | What the factory does |
| --- | --- |
| B prints `ready` followed by a newline | Wait for the independent check. `OutputMismatch` triggers retry evaluation. The second writer receives the public output requirement. C prints exactly `ready` and passes after a controller restart. |
| B is correct, then the branch moves to a broken C before event delivery | Verify B. Leave C untouched and unverified. |
| Only uncommitted changes | Preserve the edits and evaluate a retry. Lowering the limit to one prevents a second attempt. |
| A commit marked for a different attempt | Keep the completed outcome and pause for review. |

See [how the factory records the two verdicts](docs/run-history.md#completed-writer-evidence).

## Check repair feedback

Run these six cases with the [disposable PostgreSQL setup](#check-event-delivery), Git and the .NET SDK.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~Repair_feedback_|FullyQualifiedName~Completed_writer_requires_|FullyQualifiedName~Draft_failed_candidate_'
```

The [tests](tests/Factory.WorkflowTests/CompletedCandidateTests.cs) keep the original defect marker in place for both attempts. A fresh controller can reconstruct the second prompt from the failed report. The stand-in compares the supplied SHA with its checkout before editing. The tests check the complete arguments saved in `request.json`.

| First commit | Public instruction after the failed SHA | Expected repair |
| --- | --- | --- |
| Extra newline | Output mismatch. Print exactly ready without a trailing newline. | Replace `WriteLine` with `Write`. |
| `Message.cs` left untracked | Compilation failed. Check that Program.cs and Message.cs build together. | Include both files in the new commit. |

The [draft case](tests/Factory.WorkflowTests/InterruptedDraftTests.cs) keeps PR #73 through the repair. Three other cases change the branch tip, alter the evidence file or supply an unexpected diagnostic after retry registration. Each leaves a single recovery question and no second CLI run. See [the launch checks](docs/architecture.md#step-9j-repair-feedback) and [the evidence trail](docs/run-history.md#repair-feedback).

## Check automatic repair

Run the [six offline cases](tests/Factory.WorkflowTests/AutomaticRepairTests.cs) with the [disposable PostgreSQL setup](#check-event-delivery), Git and the .NET SDK.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~Automatic_repair_'
```

The test prepares a failed commit B, then starts two controller hosts against the same pending retry. PostgreSQL holds both polls until they compete for the same task. The controllers register one attempt, start one writer and independently verify C, the direct child of B. A second ready task stays untouched.

The harness supplies `Factory__CliRepairTaskId` for the selected task, enables `Factory__EnableCliRehearsalRecovery` and disables `Factory__EnableMockExecution`. Only the test host ships the stand-in. Keep the pure mock on a separate disposable database because its worker consumes pending work across all tasks.

The other cases cover a lost registration reply, a launch without a saved PID, a reduced limit before or after registration and requests outside the repair scope. See the [control flow](docs/architecture.md#step-9k-automatic-offline-repair) and [evidence](docs/run-history.md#automatic-repair).

## Check provider authorization

Run the [full PostgreSQL rehearsal](#check-event-delivery) on Windows or Linux with Git on PATH. Do not set an API key for this exercise. The mock account probe uses synthetic observations only.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -IncludeTests
```

The [billing tests](tests/Factory.WorkflowTests/ProviderAuthorizationTests.cs) exercise these cases.

| Project and configured credentials | Result |
| --- | --- |
| Subscription only, matching login | Subscription route regardless of credit, overage or auto-reload settings |
| API mode with only the matching API key | API route. Supplying the key authorizes paid use. |
| Subscription and API key both configured | Configuration error in either mode, regardless of which login wins at the provider |
| Missing or mismatched credentials, or a probe response for the wrong provider slot | Configuration question |
| Unknown login, incomplete credential information or unavailable probe | Authorization question |
| Project archived, secondary subscription revoked or attempt limit exceeded | Blocked by current project policy |

**Recheck** retries the safety check on the same pending work. It cannot bypass a conflict or switch a subscription to API-key authentication. **Stop** closes the task. A task paused for conflicting credentials still requires Recheck after the conflict is resolved.

The [CLI launch test](tests/Factory.WorkflowTests/CliAuthorizationTests.cs) introduces a second credential after registration. The first launch creates no process, log directory or CLI row. After the credential conflict is resolved, a valid Recheck lets the same attempt proceed once. See [the audit trail](docs/run-history.md#provider-authorization-evidence). The mock runner never reads real credentials.

## Check the KBD-01 contract

Run from the Git root. The [tests](tests/Factory.WorkflowTests/Kbd01CheckTests.cs) need no database, provider or product checkout.

```powershell
dotnet build Factory.slnx
dotnet test tests/Factory.WorkflowTests --no-build --filter FullyQualifiedName~Kbd01CheckTests --logger "console;verbosity=detailed"
```

Find `Whole_line_response_passes_smoke_but_fails_prefix_then_correct_responses_pass` in the output. The test passes when the [checker](src/Factory.Module.Verification/Features/Kbd01Check.cs) rejects the defective response and accepts the corrected set under the same versions.

| Input | First fixture | Corrected fixture |
| --- | --- | --- |
| `Ghbdtn` | `Привет` passes | `Привет` passes |
| `Hello Ghbdtn` | `Руддщ Привет` fails | `Hello Привет` passes |
| Remaining 24 public examples | Stopped on the prefix failure | All pass |

The [test executable](tests/Factory.WorkflowTests/Kbd01Responses.cs) reads stdin to EOF and returns fixed answers from the [public examples](docs/KBD-01.md). It implements no keyboard mapping. Other tests change just the output bytes or interrupt the process. See the [result interpretation](docs/run-history.md#kbd-01-checker-rehearsal). This exercise publishes no candidate report.

## Check KBD-01 evidence by commit

Run the [two integration tests](tests/Factory.WorkflowTests/Kbd01CandidateTests.cs) with Git and the [disposable PostgreSQL setup](#check-event-delivery).

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~CandidateReviewTests.Kbd01_'
```

The harness commits fixed answers in `responses.json` and moves the task branch before each check. Reading the latest branch tip would reverse both results.

| Recorded commit | Branch tip at check time | Expected evidence |
| --- | --- | --- |
| B, whole-line response | C, corrected | Smoke passes, then `PreservePrefix` fails |
| C, corrected | D, whole-line response again | All 26 pass. D stays unverified |

Each verification process exits before Workflow receives the verdict. The test reopens both [evidence files](docs/run-history.md#kbd-01-evidence-by-commit), checks their digests and verifies that the task points to C. A second test requests an unavailable commit and checks that a different checker cannot reuse that report. The temporary repository, evidence and database are removed after the rehearsal.

## Check pinned verification

Use the [migration prerequisites](#check-migration-ownership) and Git. These cases change registration order or the project's choice after capture.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~Pinned_check_|FullyQualifiedName~CandidateReviewTests.Kbd01_'
```

| At capture | Change before verification | Expected outcome |
| --- | --- | --- |
| KBD-01, explicit capture of B | Register the .NET build last on restart | B fails `PreservePrefix` even though C is on the branch |
| Two-file .NET build, recovered writer | Select KBD-01 for the project | The original commit builds and prints exactly `ready`. One attempt and one verdict |

The [additional cases](tests/Factory.WorkflowTests/PinnedCheckTests.cs) change one recorded version at a time before event delivery, then restore it. Workflow schedules a retry only after both match. An upgrade test verifies that older pending requests without a recorded pair go to `NeedsReview`. See the [evidence fields](docs/run-history.md#pinned-verification).

## Check project verification

Use the [migration prerequisites](#check-migration-ownership) and Git. The [registry](src/Factory.Module.Projects/Contracts/IProjectRegistry.cs) accepts `new ProjectSettings(2, Verification: VerificationProfile.Kbd01PublicV1)` in a test controller with both checks installed. Omitting `Verification` selects `TwoFileDotnetV1`. The API ships only the .NET check.

```powershell
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~Project_verification_|FullyQualifiedName~Verification_profile_upgrade_'
```

The [mixed project test](tests/Factory.WorkflowTests/ProjectVerificationTests.cs) deliberately gives B a working .NET program and an incorrect fixed keyboard response. Both projects capture B. The keyboard project switches to the .NET check before either report exists.

| Candidate | Check recorded at capture | Expected result |
| --- | --- | --- |
| B, first project | Two-file .NET | Passes with exactly `ready` |
| B, keyboard project | KBD-01 | Fails `PreservePrefix` on `Hello Ghbdtn` |
| C, keyboard project after the edit | Two-file .NET | Passes the build and output check. The keyboard defect is still present. |

Two CLI cases cover an edit before reconciliation and a change before registration or launch of a repair. A fourth case upgrades a populated Projects database. See [how to trace the decisions](docs/run-history.md#project-verification).

## Check a project's own commands

A project can be any Git repository. Its settings name the repository, the base branch, an optional setup command and one or more checks. Exit code 0 from every command means passed. Anything else, including a timeout, means failed.

Run the three samples without a database. They need Git, the .NET 10 SDK, Node.js 23.6 or later with npm, and Python as `python` on PATH.

```powershell
dotnet build Factory.slnx
dotnet test tests/Factory.WorkflowTests --no-build --filter "FullyQualifiedName~ProjectCheckTests" --logger "console;verbosity=detailed"
```

The [samples](tests/Factory.WorkflowTests/LanguageSample.cs) implement one rule, price times count, in C#, TypeScript and Python. In each, the working commit passes and a commit that adds instead of multiplying fails. The same [factory code](src/Factory.Module.Verification/Features/ProjectCheck.cs) judges all three.

To use it on your own repository, [set up the database connection](#set-up-a-permanent-database).

Describe the project in a JSON file. The repository is an absolute path or a URL. `setup`, `commandTimeoutMinutes` (30) and `attemptLimit` (3) are optional.

```json
{
  "name": "shop",
  "repository": "D:/work/shop",
  "base": "main",
  "setup": "npm ci",
  "checks": ["npm run lint", "npm test"]
}
```

```powershell
dotnet run --project src/Factory.Api --no-build -- project add shop.json
dotnet run --project src/Factory.Api --no-build -- check <projectId>          # the unchanged base
dotnet run --project src/Factory.Api --no-build -- check <projectId> <commit>
```

`check` prints the commit, the verdict, each command's exit code and the evidence file with its checksum. The output of a failed command goes to stderr.

| Exit code of `check` | Meaning |
| --- | --- |
| 0 | Passed |
| 1 | Failed: a command returned a non-zero code or ran past its limit |
| 2 | The request was wrong, for example an unknown project |
| 3 | No verdict: the repository or commit could not be fetched |

Each check clones the repository into `Factory__DataDirectory` (by default `factory` under your local application data), checks out the exact commit, runs the commands there and removes the copy. Evidence stays in `evidence/`. Commands run through `cmd.exe` on Windows and `/bin/sh` on Linux, so a command that must work in both places should use only syntax both accept. They receive a short list of environment variables, not the controller's connection string.

Limits of this step:

- The commands run **with your user rights**. Register only repositories whose code you trust.
- The standalone command runs the tests in the commit. Use a [task with holdouts](#judge-a-task-with-private-tests) to add checks the author cannot edit in that commit.
- A check run by hand is recorded in its evidence file only, not in the database.
- Changing a project's commands has no command-line route yet. The [registry](src/Factory.Module.Projects/Contracts/IProjectRegistry.cs) supports it.

## Set up a permanent database

The factory keeps projects, tasks and runs in PostgreSQL. [appsettings.json](src/Factory.Api/appsettings.json) holds the connection, for a local server. The `ConnectionStrings__Factory` environment variable overrides it. Anyone who can log in to this database can change the commands the factory runs.

The controller prepares the database itself. Both the server and the commands create it if it is missing and apply any new migration before doing anything else. The login needs the right to create databases, or an empty database that it owns. [How](src/Factory.Api/FactoryDatabase.cs). `dotnet ef` commands do not migrate the configured database.

## Run the factory in Docker

The [production image](Dockerfile) runs the controller and panel with Git, .NET, Node, Python, Claude Code and Codex. Its data is on a volume, and every task and check gets [its own Linux user](docs/architecture.md#step-12-of-the-plan--production-container). It uses your existing PostgreSQL. A project that needs a system package means extending the image.

1. Create an empty database login on your PostgreSQL and allow connections from Docker. Copy [.env.example](.env.example) to `.env` and fill it in. Use a database that no factory outside this container uses.
2. For subscription billing, run `claude setup-token` on your computer and put the token in `CLAUDE_CODE_OAUTH_TOKEN`. It lasts a year. For projects with API billing, set `ANTHROPIC_API_KEY`. You can set both.
3. Put project repositories in `repositories/`, or point `FACTORY_REPOSITORIES` at their folder. Then start the factory.

```powershell
docker compose up -d --build
```

Open `http://localhost:5081` and sign in with any user name and your `Factory__Password`. A project's repository is `/factory/repositories/<name>`, an address that needs no login, or a private GitHub repository with its HTTPS address. Each project's `billing` setting, `Subscription` or `Api`, decides which credential its agents get.

For a private repository, or to [publish](#publish-accepted-work-to-github), put a fine-grained GitHub token in `GH_TOKEN` in `.env`, with access to contents and pull requests of those repositories only. The controller's own Git and `gh` calls get it. Agents, checks and your setup commands do not.

To take the accepted work out of the volume, make a bundle and fetch from it. The project ID is in the panel, written here without dashes.

```powershell
docker compose exec factory git -C /data/factory/projects/<projectId>/candidates.git bundle create /tmp/work.bundle factory/work-in-progress
docker compose cp factory:/tmp/work.bundle .
git -C <your repository> fetch ../work.bundle factory/work-in-progress
```

**Check the isolation and a container replacement** with the stand-in agent. It needs Docker and Node, builds the image and uses a throwaway PostgreSQL. No model is called and nothing of yours is touched.

```powershell
node tests/container-proof.mjs
```

It drafts a private test, runs a task judged by it, and runs a task that tries to open that test, another task's folder, the factory's repository, evidence, settings and API. All must be refused. It publishes the accepted work to a bare repository that plays GitHub, approves it, and checks that no agent had the GitHub token. It then removes the container while an agent has an uncommitted file and starts a new one. The same attempt must resume and commit that file.

What it does not protect or prove:

- No real model has run in the container, and nothing has been pushed to the real GitHub from it. Both need your go-ahead.
- Agents and checks have network access. A candidate under a private test can send the test elsewhere. The database is protected by its password alone.
- An agent can read its own token. Use the factory on code you trust.
- Codex works with `CODEX_API_KEY` only. Task users have no ChatGPT login.
- A resumed run keeps its time limit, which includes the downtime. A Codex run is not resumed and counts as a failed attempt.
- Each check downloads its packages again. Memory and CPU are not limited per task.
- The port is published on this computer only. A server needs TLS in front of it.

## Open Factory Control Room

Build the [React panel](src/Factory.Panel) before building the API. Node and npm are needed only to build the panel. Run from the repository root.

```powershell
npm --prefix src/Factory.Panel ci
npm --prefix src/Factory.Panel run build
dotnet build Factory.slnx
```

For an **offline rehearsal**, use the [replay prerequisites](#replay-kbd-01), including the saved Python answer. Run this by itself, separate from the migration tests.

```powershell
pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1 -Panel
```

1. Open the temporary loopback URL printed by the script. Choose **Add project**, name it KBD-01 and paste the printed repository path. Use `main` and the two printed Python checks on separate lines. Tick both **AI providers** and keep Claude Code under **Writes plans and code**.
2. Choose **New task** and **Draft private tests**. Paste the [public request](docs/KBD-01-Python.md#task-sent-to-the-factory). Start the task. Inspect the synthetic test in the pending question and approve the fixture.
3. Start a **Code** task. Select that approved suite under **Private tests**. It supplies the exact request. Check **Always require my approval** to stop before integration.
4. Inspect the diff, both project commands, the private check result, reviewer comments and costs. The offline provider responses are scripted and usage figures are synthetic. Approve the checked commit. Verify that **Done** shows its SHA on `factory/work-in-progress`. Return to the script and press Enter to discard the rehearsal.

For your **persistent controller**, start the API as [below](#take-a-task-to-a-verified-commit) and open [the panel](http://127.0.0.1:5080/). Starting tasks or requesting repairs can call paid providers and run commands with your permissions. Trust the project, review scripts and keep the unauthenticated API on loopback. Closing the page leaves work running. **Stop task** cancels the whole task. An active merge cannot be cancelled.

The browser uses [risk rules](#choose-models-by-task-rating) for new coding tasks. To always require a decision, select **Always require my approval** or set `"requireApproval": true` on `POST /tasks`. A rejection needs feedback and grants another attempt. Approval covers only the checked commit. A combined commit must pass again, including any required approval. This does not publish anything. Publishing is a [separate permission](#publish-accepted-work-to-github).

The [panel endpoints](src/Factory.Api/PanelApi.cs) serve task evidence. The task response includes the permitted answers to the current question.

| GET | Returns |
| --- | --- |
| `/projects` | Active projects with repository settings, commands, agent and limits |
| `/tasks/{id}/activity/{runId}` | Recent author or reviewer activity, excluding private drafting |
| `/tasks/{id}/diff/{number}` | Recorded commit range and a bounded patch for that attempt |
| `/tasks/{id}/checks/{number}` | Commands, output and public holdout results. Use 0 for the baseline |
| `/tasks/{id}/plan/{number}` | The specification and, for a task list, its ordered tasks at the checked commit of a passing attempt |
| `/tasks/{id}/draft/{questionId}` | Private scripts for that open holdout approval only |

Run the [panel tests](tests/Factory.WorkflowTests/FactoryTaskTests.Panel.cs) with disposable PostgreSQL after building.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Panel_"
```

## Choose providers and a default model

Open **Add project**, or **Projects → Providers and models** in the [panel](#open-factory-control-room).

| Setting | What it does |
| --- | --- |
| **AI providers** | Claude Code, Codex or both. Only ticked providers see the project's code |
| **Writes plans and code** | With both ticked. The other one reviews everything and, on subscription billing, may take over when a subscription runs out |
| **Default development model** | Writes the code of every task, whatever its rating. **None** by default |
| **Reviewer model** | With one provider, review is optional. It needs a named author model and two reviewer models. The second reviews what the first one wrote |

With a default model and a [rating table](#choose-models-by-task-rating), the architect accepts or rejects the default for each task it lists, and says why. You read both in the task list before approving it. The table's model is used instead of the default in two cases:

1. The architect rejected the default for that task.
2. The task failed its checks twice.

The reasoning effort comes from the table's row for the task's rating either way. Without a table the default always runs and the architect is not asked. Planning, setup and private test drafts are not development, so they use the table or the provider's default.

**Model lists.** At each start the controller asks every installed CLI for its models, which calls no model, and saves the answer in PostgreSQL. Claude Code is allowed its nonessential traffic for this call, or it would name only its three aliases. A CLI that cannot answer keeps its last list, with a warning in the log. Restart the controller to see a new model. `GET /models` shows the lists.

For the API, `developmentModel` sits beside `models` in the [project settings](#take-a-task-to-a-verified-commit), and `agent`, `review` and `backup` name the providers. `POST /projects/{projectId}/providers` replaces all of these with the current `versionId`, and clears what you leave out. The names below are placeholders.

```json
{
  "versionId": "<current>",
  "agent": "claude-code",
  "developmentModel": "sonnet",
  "models": {
    "low":    { "model": "haiku",  "effort": "low" },
    "medium": { "model": "sonnet", "effort": "medium" },
    "high":   { "model": "opus",   "effort": "high" }
  },
  "review": { "agent": "codex" },
  "backup": { "name": "codex" }
}
```

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Default_model|FullyQualifiedName~FactoryTaskTests.Providers_|FullyQualifiedName~FactoryTaskTests.One_provider"
```

## Choose models by task rating

The **Select model and effort by task rating** table is part of [providers and models](#choose-providers-and-a-default-model). Each project can name three models and set reasoning effort independently. Use effort levels supported by your installed CLI and account. Without a table, the project keeps its configured model and the CLI's default effort. The factory still records the rating and applies review rules.

For the API, add a `models` object to the [project settings](#take-a-task-to-a-verified-commit). These names are placeholders for the offline stand-in.

```json
{
  "models": {
    "low":    { "model": "small",  "effort": "low" },
    "medium": { "model": "middle", "effort": "medium" },
    "high":   { "model": "large",  "effort": "high" },
    "askModel": false
  }
}
```

To change it, send the current `versionId` from `GET /projects` and the new `models` to `POST /projects/{projectId}/models`. Use `null` for `models` to restore the single model. Changing providers through the agent endpoint clears the old provider's table unless you supply a replacement.

Local rules start a short typo fix at Low, a typical feature at Medium and a data-model design at High. **Ask the low-tier model** (`askModel: true`) adds a potentially paid classification run after the baseline passes. It uses the project's author provider, its Low model and a separate clone. Set **Starting rating** or send `"rating": "High"` with the task to skip that call. Plan and final-result requests always start at High. Setup and private drafts default to Medium. Each pair of failed checks raises the next author's rating by one level up to High. This grants no extra attempts.

The [rules](src/Factory.Module.Workflow/Features/Tasks/ClassificationRules.cs) look at the request and compare the entire candidate to the task base. For example, a Low typo fix that edits a login function still needs approval, even with a passing AI review. A classifier can add a reason. The owner can always require approval. English keywords and known filenames are heuristics and can miss risks, especially in other languages. Require approval for sensitive work.

`GET /tasks/{taskId}` shows the initial `classification`, any classifier run and its cost. Each author attempt records its `selection`, failed-check count, actual model, usage and any `reviewReasons` from the diff. The panel's **Cost** tab includes failed attempts. The [implementation notes](docs/architecture.md#step-9-of-the-plan--classification) explain recovery.

After building the panel and solution, run the [classification tests](tests/Factory.WorkflowTests/FactoryTaskTests.Classification.cs) with disposable PostgreSQL and scripted providers.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Classification_"
```

## Plan a new project

Start with a Git repository containing at least one commit. No application, setup script or project checks are needed for planning. In **Add project** select **Plan a new project before coding**. Supply the description, statement of work and stack. With both **AI providers** ticked, choose the architect's one under **Writes plans and code**. The other reviews the plan. With one provider, name the author model and two reviewer models. Projects without a brief keep the existing manual workflow.

Registration saves the brief without starting agents. Use **New task → Write the specification** when ready to share it. The architect uses the High model when configured. On a live controller, starting the specification, approving it and requesting changes can all trigger paid runs with your permissions.

1. Inspect the checked specification, acceptance criteria, diff and AI review. **Reject** with a comment to get a new commit, checks and review. The previous question cannot approve the replacement.
2. **Approve and start task list** merges the specification locally. The controller queues a second planning task using that specification. Open **Write the task list** on the board and check each task's instructions, dependencies, coverage, complexity and risk against the approved specification.
3. **Approve task list** merges that document. You can now [create the tasks](#build-the-approved-plan). Manual code requests need both merges and project checks. If you stop a planning document, use **New task** to restart the missing document.

For the API, include these fields alongside the usual repository, name and base in `POST /projects`.

```json
{
  "brief": {
    "description": "A keyboard converter",
    "statementOfWork": "Convert mistyped words. Preserve correctly typed words and spaces.",
    "stack": "Python"
  },
  "agent": "claude-code",
  "review": { "agent": "codex" }
}
```

Send `{"projectId":"<id>","kind":"Specification"}` to `POST /tasks`. Use the usual [task answers](#take-a-task-to-a-verified-commit) for each document. Find the automatically created `TaskList` in `GET /tasks`. You can explicitly start `TaskList` only to replace a stopped list. The [formats](src/Factory.Module.Workflow/Features/Tasks/Planning.cs) and [checks](src/Factory.Module.Verification/Features/PlanCheck.cs) are independent of the project's stack.

**Offline proof.** Build the panel and solution and start the [temporary panel](#open-factory-control-room). Use the printed repository path, base and checks with the example brief above. Reject the first specification with “Preserve spaces too.” The scripted revision adds spaces. Approve it, reject the task list with “Test mixed input”, then approve the revision. The stand-ins replay fixed examples and cannot assess arbitrary requests. Stop the rehearsal with Enter. To exercise the same workflow and failing document checks on disposable PostgreSQL, run this separately.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Planning_"
```

## Build the approved plan

Choose **New task → Create tasks from the approved list** or send `{"projectId":"<id>","kind":"CreateTasks"}` to `POST /tasks`. The controller reads the approved commit and records the creation step, each coding task, a private test draft and a final check on the board. Repeating the request returns the same creation task ID. Creation uses no model. **The private test draft starts immediately using project billing.**

1. Inspect the private scripts before approving them. Approval releases the first coding task and authorizes subsequent tasks to run as their prerequisites merge. Scripts and project commands run with your rights.
2. The first task builds the skeleton. With no existing checks it also proposes `factory-setup.json`. Inspect the diff and commands before choosing **Allow commands**. After checks and AI review, **Approve merge** saves those settings and releases the skeleton for local integration.
3. A coding task gets instructions, the stack and relevant requirements and criteria. The architect's complexity selects the initial model. High risk, missing private coverage and fixed review rules can require your approval. Each eligible private check runs on the last task contributing to its criterion. Shared criteria impose an order on their contributors.
4. Open **Check the whole project**. Review the diff from the approved list, project commands and full private suite against the combined commit. If a repair is needed, create a manual code task and select **Retry** after its merge. **Approve final result** accepts only the checked local SHA. A moved branch, changed settings or altered evidence triggers a new check and question. This does not publish or push anything.

`GET /tasks/{taskId}` includes `planKey`, the approved `plan.listSha`, dependencies, risk, criterion lines and outstanding `waitingFor` keys. `$suite` means private test approval. Stopping a generated prerequisite permanently blocks its dependents. Use rejection with a comment to request a revision instead. See [workflow and recovery](docs/architecture.md#step-11-of-the-plan--building-the-plan).

### Try the tally counter offline

Build the panel and solution and start the [temporary panel](#open-factory-control-room) with `pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1 -Panel`. This uses the same disposable controller and initial repository as the converter demo. Enter the printed repository and base, leave commands blank and enable planning. The [scripted agent](tests/Factory.ClaudeStandIn/CounterReplay.cs) recognizes this exact description.

| Field | Value |
| --- | --- |
| Description | A tally counter web app |
| Statement of work | Start at zero. Add one with a button and clear the count with Reset. |
| Technology stack | HTML and JavaScript |

Start the specification, approve both documents, then create the tasks. Inspect the two synthetic checks. Approve the draft, the skeleton commands and the skeleton merge. Count merges automatically. Clear has deliberately high risk to exercise human review. Approve it, inspect the combined result and approve the final SHA. The offline providers return fixed answers. They cannot assess new briefs.

To repeat the [HTTP scenarios](tests/Factory.WorkflowTests/FactoryTaskTests.BuildPlan.cs) independently of the interactive panel, stop the panel with Enter first. Have Node.js and Git on PATH.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.BuildPlan_"
```

## Run independent tasks in parallel

By default **three tasks** can run across all projects. Change `Factory__MaxParallelTasks` in the controller environment or Docker's `.env` and restart. Use a positive integer. Set it to 1 for serial work. Reducing the limit lets existing work finish. If two controllers share a database, use the same setting on both.

Each baseline, writer, check or review takes one task slot. Manual tasks are independent, so submit dependent work after its prerequisite merges or use an [approved plan](#build-the-approved-plan). A planned task waits for all its dependencies, including earlier contributors to a shared criterion. A decision or a timed wait frees the slot. The oldest eligible tasks proceed, with priority for ready merges. The panel and `GET /tasks` show which tasks have a slot (`admitted`).

For example, A, B and C start from the same commit while D waits. A merges and D can start from A. If B changes another file, the controller combines B with A and repeats checks, AI review and any required approval on that exact commit. If B conflicts, the author gets the accepted commit in the task clone and instructions to resolve the conflict. [Publishing](#publish-accepted-work-to-github) still needs separate permission.

**The merge queue.** Each project merges one commit at a time. B keeps the queue while its combined commit is checked and reviewed, so C waits and is not checked against a branch that is about to move. A queued task holds no slot and you can still stop it. B gives up the queue if it goes back to its author, asks you or waits for a subscription. Other work can then merge first, so an approval of a combined commit may have to be given again.

**Owner notifications.** The tab title and **Needs you** count include pending questions across all projects and publications. Select the count to see them. **Enable alerts** requests browser permission for desktop notifications while the tab is open. Each new question ID can trigger an alert. The notification includes a count and no project content. Closing the tab leaves the questions in the database.

### Handle subscription limits

Choose **Projects → Subscription settings**. The default is **Ask me**. A refusal leaves the task's files in place and gives no verdict. On resumption the writer gets a new run in the same clone without using a repair attempt. A review resumes on the checked commit. API billing never participates in a subscription switch.

| Project setting | When a subscription refuses a run |
| --- | --- |
| `AskHuman` | Choose Wait for reset, an authorized switch if available, or Stop. |
| `WaitForReset` | Wait until the reported reset time. Without a usable time, confirm availability in the panel. |
| `SwitchProvider` | Continue with the authorized alternative. Ask if none is configured or the other subscription also refuses. |
| `Stop` | Cancel the task and retain the work for inspection. |

For a Claude Code project, these optional fields in the [project file](#take-a-task-to-a-verified-commit) authorize Codex to receive the request and working files. The backup needs its own subscription login. Codex subscription login is unavailable in the production container.

```json
{
  "onQuotaExhaustion": "SwitchProvider",
  "backup": { "name": "codex", "timeLimitMinutes": 30 }
}
```

Only Claude Code reports a reset time the factory can read. Codex words it as local text, so a waiting task asks you to confirm that the subscription is back. Both adapters recognize a limit by the CLI's own message, so a new wording counts as a failed attempt until the adapter knows it.

To change these fields use `POST /projects/{projectId}/quota` with the current `versionId` and the policy. Omitting `backup` revokes it. A backup can specify its own `model`. Review permission alone never authorizes writing. If the backup normally reviews, the original provider reviews its work. A reviewer can switch to the author's provider only with a distinct configured fallback model.

After building, use [disposable PostgreSQL](#check-migration-ownership) and the [scripted scenarios](tests/Factory.WorkflowTests/FactoryTaskTests.Parallel.cs). These exercise the real controller without calling a model.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Parallel_|FullyQualifiedName~FactoryTaskTests.Subscription_|FullyQualifiedName~A_conflict_goes_back|FullyQualifiedName~An_approval_does_not_cover|FullyQualifiedName~BuildPlan_shared_criteria|FullyQualifiedName~Tasks_wait_their_turn|FullyQualifiedName~ArchitectureTests|FullyQualifiedName~ValidationTests"
```

## Take a task to a verified commit

A task is written text for one project. The factory works through these stages. [How the loop works](docs/architecture.md#step-3-of-the-plan-the-full-loop).

| Stage | What happens |
| --- | --- |
| ToDo | Waits its turn. The factory then runs the project's setup and checks on the unchanged project. If they fail, it asks you and starts no agent |
| Classify | If requested, a separate run suggests a rating and additional reasons for review |
| InProgress | An agent works in the task's own clone |
| Checks | The project's commands run on the exact commit in a fresh clone, followed by any approved holdouts attached to this task |
| AiReview | If configured, a second agent reviews the checked commit in a fresh clone |
| HumanReview | A draft or coding task needs approval, or the last allowed review round still has blocking findings |
| Merge | A coding task's commit passed everything and goes onto the project's [integration branch](#take-the-accepted-work) |
| Done | A coding task's commit is on that branch, and the next task starts from it. A setup or holdout draft is approved |

Accepted work reaches GitHub only when you [publish it](#publish-accepted-work-to-github): one pull request, merged at a commit you approve.

An unfinished run or a failed check goes to the next attempt, in the same clone, with a description of what was wrong. After 3 attempts, the default, the task asks you. The [parallel task limit](#run-independent-tasks-in-parallel) is separate from the attempt limit.

**Done covers only the checks selected for this task.** By default these are the project's own commands. Attach [private tests](#judge-a-task-with-private-tests) to cover cases outside the commit and configure [review](#review-a-checked-commit) to catch changes outside the request.

**This calls a paid model and lets it run any command with your user rights**, as [below](#give-an-agent-a-task). The API has no login and answers only this computer.

Start the controller. It creates its database on first start. See [the database](#set-up-a-permanent-database). A current controller [delivers each event to every handler](#check-event-delivery), even if an older controller acknowledged it first.

```powershell
dotnet build Factory.slnx
dotnet src/Factory.Api/bin/Debug/net10.0/Factory.Api.dll --urls http://127.0.0.1:5080
```

In another window, register a project and give it a task. The project needs a repository whose checks already pass, so a new project starts from a few build files that you commit yourself.

```powershell
$api = 'http://127.0.0.1:5080'
# Send UTF-8 bytes. Windows PowerShell would otherwise damage any text that is not Latin.
function Send-Factory($path, $body) {
    Invoke-RestMethod -Method Post -Uri "$api/$path" -ContentType 'application/json' `
        -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json)))
}
$project = Send-Factory projects @{
    name = 'shop'; repository = 'D:/work/shop'; base = 'main'
    setup = 'npm ci'; checks = @('npm test')
}
$task = Send-Factory tasks @{
    projectId = $project.projectId
    text = [IO.File]::ReadAllText((Resolve-Path task.txt))
}
Invoke-RestMethod "$api/tasks/$($task.taskId)"
```

The settings are the [same keys](#check-a-projects-own-commands) as for `project add`. A misspelled key is refused.

| Request | Use |
| --- | --- |
| `GET /tasks` | All tasks with their stage and state |
| `GET /tasks/{taskId}` | Stage, open question, and each attempt's state, problems, commit, verdict, cost and evidence |
| `POST /tasks/{taskId}/answers` with `{ "questionId": "…", "answer": "Retry" }` or `"Stop"` | Answer the open question |
| `POST /tasks/{taskId}/cancel` with `{}` | Stop the task and its agent |

Every POST must be `application/json`. When a coding task is Done, `commitSha` is on the branch named in `mergedInto`, in `candidateRepository`. Read its change with `git -C <candidateRepository> log -p <baseSha>..<commitSha>`.

Restarting the controller loses nothing: tasks carry on, and a running agent keeps running. A restart during a clone or setup costs that attempt.

Test the loop without a model or cost. The [stand-in](tests/Factory.ClaudeStandIn/ScriptedAgent.cs) plays the agent.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests"
```

### Take the accepted work

The factory keeps each project's accepted work on `factory/work-in-progress` in its own repository under the data directory. It never writes to your repository. Fetch the branch when you want it.

```powershell
$done = Invoke-RestMethod "$api/tasks/$($task.taskId)"    # stage is Done
git -C D:/work/shop fetch $done.candidateRepository $done.mergedInto
git -C D:/work/shop merge FETCH_HEAD
```

| What happened | What the factory does |
| --- | --- |
| You committed to the base since the last accepted task | The next task starts from your base and the accepted work merged together, checked like any base |
| Both changed the same lines | The next task asks you. Merge the branch into your base as above, resolve, commit and answer `Retry` |
| Another task was accepted while this one ran | The two are merged, and the new commit passes the checks, holdouts and review again, without an agent |
| That merge conflicts, or the merged commit fails | The author gets another attempt that takes the other work in |
| A check fails, a review blocks or a task is cancelled | The branch does not move |

The data directory holds the only copy of the branch until you fetch it. [How merging works](docs/architecture.md#step-75-of-the-plan--automatic-internal-merges).

Run the stand-in proof after building the solution.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests"
```

### Publish accepted work to GitHub

The controller can keep one pull request with the accepted work and move your target branch to a commit you approved. Agents have no part in it and never get a remote. [How publishing works](docs/architecture.md#step-13-of-the-plan--delivery).

**You need:**

- A project whose `repository` is the GitHub repository itself, because that is where the factory pushes. An address on github.com is recognised. For another way to reach it, such as an SSH host alias, add `"github": "owner/name"`. A project registered with a local path has to be registered again.
- [GitHub CLI](https://cli.github.com/) signed in (`gh auth login`), and Git able to push with your saved login (`gh auth setup-git` for HTTPS).
- Check commands and at least one finished task.
- For a project registered with a brief, **Approve final result** on [Check the whole project](#build-the-approved-plan) first. Even a passing final check waits for that approval. A stopped final task keeps publication blocked.

Press **Publish accepted work** on the project in the [panel](#open-factory-control-room), or send `POST /projects/{projectId}/publish` with `{}`. That permits one pull request. Final approval alone never publishes anything. Moving the target branch still needs a separate merge approval.

| Step | What happens |
| --- | --- |
| Preparing | Combines your target branch and all accepted work, in the factory's own repository |
| Checking | Runs the project's checks on that exact commit in a fresh clone. For a planned project whose final check passed, its approved private checks run too until that work has reached the target branch |
| Pushing | Pushes the commit to `factory/work-in-progress` on GitHub, never forced. Opens the pull request, or takes over the open one |
| Approval | Asks you, naming the commit |
| Merging | Moves the target branch forward to exactly that commit. GitHub should then show the pull request as merged |

| What happened | What the factory does |
| --- | --- |
| Another task was accepted | Checks the newer work, updates the same pull request and replaces the earlier question |
| Your target branch moved | Combines, checks and asks again |
| The commit fails the checks | Pushes nothing and asks. A task that fixes it is checked again |
| GitHub refuses the merge, for example on a protected branch | Asks. Merge the pull request yourself, or allow the login to push, then retry |
| You close the pull request | Stops. Nothing more is pushed until you publish again |
| You merge the pull request on GitHub | Ends this publication. Use a merge commit: after a squash or rebase, later tasks can conflict with their own earlier work |

| Request | Use |
| --- | --- |
| `GET /publications` | The newest publication of each project |
| `GET /publications/{id}` | Step, pull request, open question, history and evidence |
| `POST /publications/{id}/answers` with `{ "questionId": "…", "answer": "Approve" }`, `"Retry"` or `"Stop"` | Answer the open question |
| `POST /publications/{id}/stop` with `{}` | Stop publishing. An open pull request stays on GitHub |

Publication checks run in the same worker as tasks, so a long check delays the next task. Only GitHub is supported.

The [publishing tests](tests/Factory.WorkflowTests/FactoryTaskTests.Publishing.cs) use a local bare repository as GitHub and a stand-in for `gh`. They have not contacted GitHub.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Publishing_"
```

## Let an agent draft the commands

Register a new project with its repository only, then give it a `Setup` task. An agent finds the commands, the factory runs them on the unchanged project, and you approve them. [How setup works](docs/architecture.md#step-4-of-the-plan-the-setup-agent). This calls a paid model, as above.

```powershell
$project = Send-Factory projects @{ name = 'shop'; repository = 'D:/work/shop'; base = 'main' }
$task = Send-Factory tasks @{ projectId = $project.projectId; kind = 'Setup' }   # text = notes for the agent, optional
$details = Invoke-RestMethod "$api/tasks/$($task.taskId)"
$details.question.prompt    # once stage is HumanReview: each command, whether it passed and what it printed
Send-Factory "tasks/$($task.taskId)/answers" @{ questionId = $details.question.questionId; answer = 'Approve' }
```

If every command passes, the question is `Approval`. If the project fails one, it is `Failing`, nothing is saved and no coding task is accepted until you decide.

| Question | Answer | What happens |
| --- | --- | --- |
| `Approval` | `Approve` | The commands become a new settings version. Coding tasks are accepted from now on |
| `Failing` | `Retry` | After you have fixed the repository. The factory runs the same commands on the latest base, without an agent |
| `Failing` | `DropFailing` | Saves only the commands that passed. Offered when at least one did |
| Both | `Reject` with `comment` | The agent drafts again with your comment |
| Both | `Stop` | Nothing is saved |

Read the output under each passing check before approving. A command that runs no tests also passes. If no command can be a check, the question offers `Retry` with a comment, or `Stop`.

The same stand-in tests cover this: the filter above includes them.

## Judge a task with private tests

Use the [local API and Send-Factory helper](#take-a-task-to-a-verified-commit) with a registered project. A separate agent drafts tests from the same public request that the coding agent will receive. Both agents can incur charges. Use only trusted projects on this machine.

```powershell
$draft = Send-Factory tasks @{
    projectId = $project.projectId
    kind = 'Holdout'
    text = [IO.File]::ReadAllText((Resolve-Path task.txt))
}
$details = Invoke-RestMethod "$api/tasks/$($draft.taskId)"  # repeat until HumanReview
$details.question.prompt
```

Open the local JSON file named in the question. Review every command and script, including what it can access and whether it really checks the quoted requirement. **Approved scripts run with your user rights.** Nothing in this draft runs before approval. Answer `Reject` with a `comment` to ask the drafter for a replacement, or `Stop` to discard it.

```powershell
Send-Factory "tasks/$($draft.taskId)/answers" @{ questionId = $details.question.questionId; answer = 'Approve' }
$task = Send-Factory tasks @{ projectId = $project.projectId; holdoutTaskId = $draft.taskId }
Invoke-RestMethod "$api/tasks/$($task.taskId)"
```

The coding task inherits the exact public request. A holdout failure sends the author the failed requirement and commit SHA. The private command, script, inputs and output stay out of repair messages and verification evidence. A missing or changed file blocks verification. Restore the original bytes and answer `Retry` to recheck the same commit without another coding run.

The [implementation](docs/architecture.md#step-5-of-the-plan-holdout-tests) separates the two agents' work. A local agent with your account can still read other files or reach the local API. OS isolation is planned for Step 12.

Run the stand-in proof after building the solution. A hardcoded implementation passes the visible examples, fails a private case and gets repaired.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~Holdout"
```

### Review a checked commit

Include `review` when registering a project to allow a second provider to see its code. The example uses Claude Code to write and Codex to review. Swap the agents and move `haiku` to the Claude Code side to reverse the roles. Omit `review` to keep the checks-only workflow.

```json
{
  "name": "shop",
  "repository": "D:/work/shop",
  "base": "main",
  "checks": ["npm test"],
  "agent": "claude-code",
  "model": "haiku",
  "review": { "agent": "codex", "roundLimit": 3 }
}
```

The same `review` object can accompany the versioned project agent edit. Omitting it on edit keeps the existing reviewer. Set `review.model` to choose a model. An optional `review.fallbackModel` authorizes a different model on the author's provider if the reviewer cannot run. This requires an explicit author model. Both providers use the project's billing mode and per-run time limit. Each reviewer call can incur charges.

Inspect `attempts[].reviews` on `GET /tasks/<taskId>` for the SHA, provider, model, fallback flag, usage and comments. Only blocking comments trigger a repair. Each new commit goes through the project checks, any holdouts and a fresh review. The author attempt limit still applies. [How review recovers](docs/architecture.md#step-7-of-the-plan--review).

| Question | Answers |
| --- | --- |
| `Review` | `Retry` reviews the same checked commit after a failed or invalid reply. `Stop` cancels |
| `Disagreement` | Read both positions. `Approve` accepts this checked SHA. `Reject` with a comment gives the author another attempt. `Stop` cancels |

Use the [normal answers endpoint](#take-a-task-to-a-verified-commit). To exercise the review loop with no provider credentials, build and run the [disposable PostgreSQL harness](#check-migration-ownership).

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.Review_|FullyQualifiedName~Invalid_review"
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~Codex_and_Claude|FullyQualifiedName~An_approval_does_not_cover_the_merged_commit"
pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1 -Agent both -Review
```

Run these commands sequentially. The first plants an unrequested file that passes every automated check. The scripted reviewer detects its presence, then accepts the repair. Another test leaves it in place for three rounds. The second command checks paired holdout repair and fresh review after a merge changes the SHA. The last replays the Python answer with each provider reviewing the other. The summary omits comment text. Adding `-Live` requires separate authorization for paid calls.

### Replay KBD-01

On Windows with a Debug build, Python 3.11+, Git, PowerShell 7.4+ and the [disposable PostgreSQL prerequisites](#check-migration-ownership), run from the repository root.

```powershell
pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1
pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1 -Agent both
pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1 -Language csharp -Review
```

The converter is built from an [empty project](scripts/kbd-01) in `-Language python` (default), `csharp` or `typescript`. The default replays the [saved Python answer](docs/KBD-01-Python.md) from `../KBD-01-Python/candidate`, and C# replays the [saved C# answer](docs/KBD-01-CSharp.md). TypeScript has no recorded replay and needs `-Live`. Use `-Candidate` for another checkout containing that commit. The stand-in returns a synthetic test with a freshly generated input, the harness approves that fixture and the stand-in commits the saved files on an empty package. The disposable database and clones are removed. The printed JSON report path retains the verdict, commit, attempts, elapsed seconds and cost. Replay costs zero.

Choose `-Agent codex` for Codex alone, `-Agent claude-code` (default) for Claude alone, or `-Agent both` to compare. In both mode a single draft is approved once. Two independent tasks start from the same empty package commit with the same request, project commands, holdout digest and limits. The offline stand-ins replay the same recorded answer through the two CLI protocols. That verifies the wiring. Only a live comparison measures what each model can write.

For a **paid live run** with the owner's go-ahead, start the controller as above and add `-Live` to the command. That mode needs no recording. The command waits at each question, including the approval of the private tests, and you answer in the [panel](#open-factory-control-room). Read every drafted script: they decide what passes and they run with your rights. It keeps the source and candidates and excludes your time from the report. With `-Review`, another Claude model reviews if Codex cannot. The [TypeScript run](docs/KBD-01-TypeScript.md) shows one result. Use `-Port` if the controller is not on 5080. With both providers, Claude Haiku drafts the checks and codes first, then Codex uses its default model. See `authors` in the report for separate commits, durations, attempts and usage. A missing cost estimate makes the live total unknown.

## Give an agent a task

One run without checks or repair, from the command line.

The factory clones the project for the task, runs its setup command and starts the agent. The agent works and commits in that clone. The factory follows it, stops it at the time limit, checks that nothing was left uncommitted and keeps the commit. [How a run works](docs/architecture.md#step-2-of-the-plan-a-real-agent).

Set `agent` in the project file or `POST /projects`. The same choice applies to coding, setup and holdout tasks.

| Agent | Installation and subscription login |
| --- | --- |
| `claude-code` (default) | Signed-in Claude Code at `~/.local/bin/claude` (`claude.exe` on Windows). Override with `Factory__ClaudeCodeExecutable` |
| `codex` | Native `codex` or `codex.exe` on PATH, or set `Factory__CodexExecutable` to its absolute path. Use a CLI supporting `exec --json --ignore-user-config --ignore-rules`. Sign in with ChatGPT in the default file profile. Leave `CODEX_API_KEY` unset |

Omit `model` for the provider's default. To switch an existing project, post `{"versionId":"<current versionId>","agent":"codex"}` to `/projects/<projectId>/agent`. This replaces the agent and optional model for future launches, including retries. It preserves project limits and checks. A stale version returns 409. Each task attempt reports the agent it actually used.

Subscription is the default. Explicit `"billing": "Api"` uses the controller's environment key for the selected provider. Codex requires a signed-out file profile and `CODEX_API_KEY`, Claude Code requires `ANTHROPIC_API_KEY`. Never put keys in a project file. See [Codex authentication](https://developers.openai.com/codex/auth/).

**This calls a paid model and lets it run any command with your user rights.** It can read your files and use your saved Git access. Codex ignores user configuration and disables hooks, apps and plugins. Claude Code uses project settings and an empty MCP configuration. **Claude Code does load your personal `~/.claude/CLAUDE.md`** when the run folder is under your home folder, and still offers tools such as `SendMessage` and `RemoteTrigger`. Give either agent only repositories and tasks you trust.

Register the project as [above](#check-a-projects-own-commands), with three more optional keys:

```json
{
  "name": "shop",
  "repository": "D:/work/shop",
  "base": "main",
  "checks": ["npm test"],
  "agent": "claude-code",
  "model": "haiku",
  "agentTimeLimitMinutes": 5
}
```

The agent's time limit defaults to 30 minutes and the model to the agent's own default. Write the task in a text file.

```powershell
$factory = 'src/Factory.Api/bin/Debug/net10.0/Factory.Api.dll'
dotnet $factory project add shop.json
dotnet $factory run <projectId> task.txt
```

`run` prints the run ID, then what the agent does, then a JSON report.

| Command | Use |
| --- | --- |
| `stop <runId>` | Stop the agent and everything it started, from any terminal |
| `follow <runId>` | Watch a run again, for example after closing the first terminal |

Closing or restarting the controller does not stop the agent. **On Windows, start it as above or as `dotnet Factory.Api.dll`, not with `dotnet run`**: that puts the controller in a job that ends every process it started. The factory warns when it finds itself in such a job. A running server follows every unfinished run, and so does `follow`. A time limit that passed while neither was running is enforced when one of them returns.

| State | Meaning |
| --- | --- |
| Finished | A new commit on the task's branch, and nothing left uncommitted, untracked or stashed |
| Unfinished | The agent ended well, but the work is not all committed. `problems` names what is left |
| Failed | The clone or setup failed, or the agent reported an error or crashed |
| TimedOut, Stopped | The factory ended the agent |
| Lost | The controller stopped before the agent was recorded as started |

The exit code of `run` and `follow` is 0 for Finished, 1 for the other endings, 2 for a wrong request and 3 for Lost.

**Finished does not mean correct.** Nothing has run the project's checks yet. The commit is in `candidateRepository`, so read it with `git -C <candidateRepository> show <commitSha>`. The factory never writes to the source repository. An agent allowed any command still could.

Each run keeps its clone, the task, the agent's raw output and `setup.log` under `runs/<runId>` in `Factory__DataDirectory`. Nothing removes them yet.

Test without a model or cost. One [stand-in](tests/Factory.ClaudeStandIn/ScriptedAgent.cs) speaks both CLI protocols.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~AgentRunTests|FullyQualifiedName~Codex"
```

## Check launch environment

The owner chooses which account to use. Switching from one subscription login to another requires no factory approval or Recheck. The factory stores no account ID. The project still selects subscription or API-key authentication. Configuring both remains an error.

```powershell
dotnet test tests/Factory.WorkflowTests --no-build --filter FullyQualifiedName~LaunchEnvironmentTests
```

[These tests](tests/Factory.WorkflowTests/LaunchEnvironmentTests.cs) check both synthetic billing methods. Linux passes only `FACTORY_MOCK_ROUTE`. Windows adds `SystemRoot`. The [full PostgreSQL rehearsal](#check-event-delivery) also checks the route reported by the child process. No real login or key is needed.

## Inspect Claude Code login

This optional diagnostic uses `%USERPROFILE%\.local\bin\claude.exe` on Windows and `$HOME/.local/bin/claude` on Linux. Run it only with a trusted local installation and user profile. It checks the default profile even if the parent shell selects a different one. No database or project is needed.

```powershell
dotnet build Factory.slnx
dotnet run --project src/Factory.Api --no-build --no-launch-profile -- preflight claude
$LASTEXITCODE
```

Example for a Claude account login

```json
{"ProfileLogin":"ClaudeAi","Finding":"ProfileObserved"}
```

**Exit 0** means the diagnostic observed a supported profile login. Exit 1 means a conflict, override or inconclusive login. Exit 2 means invalid preflight arguments. This command never launches a task or grants a future attempt permission.

**Subscription runs may cost money.** The owner controls [usage credits and auto-reload](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans) at the provider. The factory neither changes those settings nor asks for evidence that they are disabled. The quota policy applies when the provider actually reports exhaustion.

| Finding | What the factory learned |
| --- | --- |
| `ProfileObserved` | The default profile reports a Claude account or API key. The project's billing mode determines the required credential method. |
| `ConflictingCredentials` or `EnvironmentOverride` | The factory detected competing login methods or a parent environment that could change the effective login. |
| `SignedOut`, `Expired` or `UnsupportedLogin` | No supported current login was established. |
| `Unavailable` or `InvalidStatus` | Check the installation and CLI version. A timeout, missing executable or inconsistent response gives no permission. |

The [preflight](src/Factory.Module.Execution/Features/Cli/ClaudePreflight.cs) runs only `--setting-sources user auth status --json` in a temporary directory. It suppresses optional traffic, but does not enforce network isolation. The factory discards raw output. Keep provider diagnostics private. The [six offline tests](tests/Factory.WorkflowTests/ClaudePreflightTests.cs) need no Claude installation. See [how the evidence is interpreted](docs/architecture.md#step-9d-claude-code-preflight).

## Try the first experiment

From the repository root with Node.js 22.13 or newer, run the following. The demo uses two fixed candidates and makes no model calls.

```sh
node --test .example/factory.test.mjs review/review.test.mjs
node .example/target/public.test.mjs
node .example/factory.mjs demo
```

Both versions pass the public tests. Why does only one pass acceptance? Open the printed HTML path and select each candidate hash to compare the reports. Look at the requirement and test suite identifiers, then the results and release decision.

Generated reports stay under `.example/runs/` and are ignored by Git. The example is suitable for the supplied teaching fixtures. It provides no production isolation for untrusted code.
