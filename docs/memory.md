# Project memory

**Resume here.** Follow the [direction](#direction-set-by-the-owner--25-december-2026) and [plan](plan.md). The old Step 9 stops at 9o. Steps 1 to 14 of the current plan are implemented. See [next session](#next-session) for pending live proofs.

**Update on 26 December 2026.** The owner agreed to [automatic internal merges and one external PR per top-level request](#agreed-git-and-pr-workflow). [Step 7.5](#plan-step-75--local-integration--26-december-2026) added local integration. Step 13 adds external delivery.

## Direction set by the owner · 25 December 2026

This takes precedence over older entries below where they conflict.

- Finish the whole factory before the homework, including the control panel, holdout tests, daily use on any project and work on large tasks.
- The factory must build anything in any technology and at any project size. Nothing in its core may assume .NET.
- KBD-01 is the etalon project. Build it again after changing the factory, to see that the factory still works.
- An architect agent handles large tasks first. It writes a specification and splits it into tasks.
- Develop, debug and test directly on Windows. It is only a development environment, so agent isolation there does not matter. Production runs the factory in Docker with a dedicated Linux user per task. That user has full access to its work folder on the persistent volume and none to holdout tests or other tasks. See [the consequences](plan.md#where-agents-and-checks-run).
- The first main use is new small and medium projects. The owner registers a project with a description, a statement of work and a stack. "Write the specification" and "curate the task list" are ordinary tasks with the same stages as coding. Both go to human review after the AI reviewer accepts them. A third task creates the listed tasks, and only then does coding start. See [planning](plan.md#planning-a-new-project). The first real ones will be small internal tools for the owner's team.
- The second main use is a large existing work project with many developers. It starts only after new projects are fully supported and in production. Its tasks will come from a task provider, for example Jira tasks with a specific label, found by a webhook or by polling. See [Stage 6](plan.md#stage-6--large-existing-projects). Keep the names of work projects and the company out of this public repository.
- A model from another provider reviews specifications, task lists and code, when available. For example, Opus writes and Astra reviews, or the reverse. Comments are fixed until the reviewer accepts. See [review](plan.md#review-by-another-provider).
- The factory classifies each task to choose its [model and reasoning level](plan.md#choosing-the-model) and to decide whether it [needs human review](plan.md#when-a-person-must-review).
- Agents never set up their own tools. A setup agent drafts each project's setup once, the owner approves it, and all tasks share it. See [project setup](plan.md#project-setup).
- Do not work on unlikely failures until the factory works in production on arbitrary projects. The owner's examples were a missing or broken .NET installation and someone else committing to the task worktree. Rank such cases afterwards. The [parked list](plan.md#parked-until-the-factory-is-in-daily-use) collects them.

- Each task works in [its own clone](plan.md#where-agents-and-checks-run). This replaces the linked worktrees agreed earlier in this file. The owner chose it after comparing both layouts.
- On Windows the agent may run [any command](plan.md#where-agents-and-checks-run) as the owner. The owner's personal MCP servers and hooks are not loaded into it.
- A running agent keeps running when the controller restarts, and the new controller resumes following it. This keeps the earlier [local restart policy](run-history.md#agreed-local-restart-policy) for the real agent.
- The factory core is agent-agnostic. Code specific to one agent lives in dedicated classes, because Codex support comes later.
- The Step 2 proof runs Haiku with a 5-minute limit. The default limit for projects is still a proposal.
- The agent commits its own work and removes its temporary files, and its instructions say so. The factory verifies that nothing is left uncommitted or untracked. If the work still looks unfinished, the factory runs the next attempt. See [when work counts as finished](plan.md#when-the-agents-work-counts-as-finished).
- **No checker written by hand for one project** (26 December 2026). A generic factory will not have one for, say, a casino simulator or a team statistics website. A task is judged by the project's own commands. Holdout tests drafted by an agent and review by another model add independence later. Propose only mechanisms that work for any project.
- In Step 1 the check commands come from project settings and the tests they run come from the judged commit. The owner confirmed that this is by design: holdout tests cover a commit that weakens its own tests.

## Agreed with the owner

- Build a production-quality AI software factory for both professional and personal projects, starting with the Fwdays homework.
- Use C# for the backend. Base the UI on [Factory Control Room](https://github.com/koldovsky/project-factory-dashboard), including its task workspace as a reference for human decisions. Preserve the MIT notice when reusing code.
- Use dim autonomy so an agent can ask a question and a task can wait for its owner.
- Discuss one decision at a time. Include a concrete factory example in every question and explain the options and trade-offs before asking the owner to choose. Record a choice only after confirmation.
- Build together in small steps. Discuss factory principles, patterns and operational decisions in detail. Skip general software development explanations. Keep durable project knowledge here.
- Prefer explicit control flow. Make side effects visible at the call site and encapsulate repeated work in named methods.
- Prefer the simplest design that meets a demonstrated need. Revisit additional mechanisms when a concrete problem justifies them.
- Work in the fork's `homework` branch. Keep the course factory under `.example/`.
- Start with a very small, controlled reference project, then use the factory to implement a small pet project.

## Agreed backend architecture

Use the latest installed stable .NET 10.0 SDK. The repository [global.json](../global.json) allows newer 10.0 feature bands and patches while excluding previews. Each project targets `net10.0`.

Build a C# modular monolith on .NET 10 LTS and ASP.NET Core. Use vertical slices, Clean Architecture dependency rules and domain-driven design selectively. Check module dependencies with architecture tests.

Use one class library per controller module with vertical slices inside it. Name module projects `Factory.Module.<Name>`. Keep public contracts in each module's own `Contracts/` folder. Only contracts and module registration entry points are public. Enforce [contract ownership](architecture.md#agreed-contract-ownership) with architecture tests.

Use one [`Factory.Infrastructure` library](architecture.md#shared-infrastructure) for shared messaging and persistence. It contains no business rules or references to business modules. Domain entities stay independent of it. Modules own their business event contracts.

`Factory.Module.Projects` owns project registration, updates, archival and project-level settings for repositories, agents, execution and verification. The other modules apply these settings within their responsibilities.

Use current project settings at each decision, including retries and resumes. Projects creates an immutable version of the effective configuration on every change, excluding secrets. Task starts, execution attempts and workflow decisions (including denied retries) each reference the version they used. See [configuration history](run-history.md#configuration-history).

`Factory.Module.Workflow` owns the task lifecycle, orchestration, retry decisions and human decisions. A task waiting for input requires a valid decision to resume. Duplicate answers cannot schedule duplicate continuations. Cancelled tasks cannot resume.

The owner chose “Continue this task?” with Continue and Cancel for the first checkpoint. Add quota-specific choices with the mock runner.

`Factory.Module.Execution` runs inside the controller. It launches the coding agent CLI directly through a provider adapter, monitors attempt files and reports outcomes to Workflow. Only Workflow changes task status.

`Factory.Module.Verification` owns independent checks, evidence and verdicts tied to the exact commit SHA and versions of the requirements and checks. Workflow decides how to act on a verdict.

The owner asked us to assume a fully configured factory with everything installed. Use that assumption when designing the normal flow and discussing choices. In particular, a restart can change the default while the intended check remains available.

Use direct calls through public module contracts for immediate answers and registering work. Report asynchronous outcomes such as attempt completion, quota exhaustion and verification verdicts through durable events. See [module communication](architecture.md#agreed-module-communication).

Use an [explicit event writer](architecture.md#agreed-explicit-publication). The feature handler selects the event, calls `StageForPublication` to prepare paired Outbox and EventLog entries in its context, then saves. The writer never commits or dispatches. Avoid automatic domain event collection.

Use a PostgreSQL transactional outbox. Commit each event with its state change. A controller `BackgroundService` polls and dispatches events in process without a separate broker. Handlers must tolerate redelivery after a crash. See [delivery and recovery tests](architecture.md#agreed-delivery-mechanism).

Use a transactional Inbox keyed by `(MessageId, HandlerId)` plus business-level duplicate protection. Include `TaskId` and `AttemptId` where applicable so events and handler receipts can be traced to the work they describe.

Keep a separate append-only PostgreSQL `EventLog` with the [standard event envelope](run-history.md#standard-event-envelope). Commit one history entry per published event alongside the state change and Outbox message. Redelivery leaves the original entry unchanged. Current state remains in relational tables.

Use PostgreSQL with EF Core 10 and Npgsql, SignalR for live updates, Serilog and OpenTelemetry for diagnostics, and xUnit for tests. Use ArchUnitNET with xUnit for architecture checks. See [backend architecture](architecture.md) for the reasoning and an example.

Use one PostgreSQL database with a separate schema, internal EF Core `DbContext` and migrations per business module. Each module maps the shared Inbox, Outbox and EventLog tables for atomic writes and excludes them from its migrations. Only `InfrastructureDbContext` owns [shared table migrations](architecture.md#shared-mappings-and-migration-ownership).

## Agreed controller deployment plan

Support the factory on native Windows and Linux. The owner confirmed that Windows verification alone is sufficient when a change touches no OS-specific code. For OS-specific changes, implement and test both platforms in the same step, using Docker for Linux. Keep shared workflow decisions and evidence rules consistent. KBD-01 remains a Windows target.

1. Run the controller and dashboard directly on the owner's Windows machine for easy startup and debugging. Connect to the existing PostgreSQL server. The first version must run without Docker.
2. Once the local version works, package and test it using the existing local Docker installation.
3. Once stable, deploy the containerized factory to the owner's existing Docker VPS alongside other applications.

Use the owner's existing PostgreSQL server for native and Docker deployments. Configure the controller through `ConnectionStrings__Factory`. The factory deployment includes no PostgreSQL container or database volume. Integration tests keep using isolated disposable clusters. Keep deployment-specific paths and connection details out of the application logic and credentials out of Git.

## Agreed local execution

The owner chose `stream-json` with checkpoints after complete lines for the first offline Claude Code rehearsal.

For Step 9b the owner chose one direct child of the recorded starting SHA on the assigned task branch, marked with the current attempt ID. This is a [controlled fixture rule](run-history.md#interrupted-candidate-evidence). An untrusted writer can forge the marker.

Use [direct CLI execution](architecture.md#direct-cli-execution) with per-attempt files outside the implementation worktree. This replaces the earlier plan for a dedicated .NET worker and a custom startup protocol. Defer remote execution and a separate supervisor until a concrete need arises.

Local Windows and Linux agents may continue during controller downtime. Accept delayed timeouts without a separate watchdog. Enforce deadlines while online and at startup. Verify PID, OS creation time and executable path before resuming monitoring or stopping an overdue agent. Check for surviving writers and reconcile external effects before retrying. Use `AskHuman` if ownership is uncertain. Revisit the [local restart policy](run-history.md#agreed-local-restart-policy) before unattended VPS deployment.

A verified tool can finish after the CLI exits, within the original attempt deadline. For example, a generator running at minute seven of a ten-minute attempt has three minutes left. Do not start a competing writer, capture a candidate or schedule a retry until the original writer is gone. Stop an overdue tool only after verifying ownership. Uncertain ownership requires human review.

After reconciliation, [verify a new eligible commit](run-history.md#agreed-recovery-of-candidate-commits) before launching another coding agent. Preserve the attempt's original completed or interrupted outcome. A pass returns to the normal workflow, a failure or confirmed absence of a candidate triggers retry evaluation, and an inconclusive verdict requires human input.

The owner chose to preserve edits and evaluate a retry even if the [writer reported success](run-history.md#completed-writer-evidence) but left no new commit. Never verify the unchanged starting SHA as the attempt's work. Uncertain attribution still requires review.

## Agreed isolation roadmap

Use logical isolation on native Windows and Linux for controlled, synthetic projects. Use separate workspaces, restricted tools and minimal agent environments. Processes running as the same user may still access the same files. Do not claim OS-enforced separation on this basis.

Use separate, restricted Linux users as the primary VPS agent isolation approach for now. Revisit it if testing reveals gaps. The Docker rollout for the controller and dashboard still stands. How a containerized controller requests short-lived processes under host identities is an open deployment detail.

Before VPS deployment, test file and network restrictions under the actual identities, including access to the other hosted applications, Docker socket, private checks, evidence and database. Review shared Git metadata and resource limits separately.

## Agreed storage responsibilities

- PostgreSQL holds structured workflow state, checkpoints, execution history, decisions, metrics and artifact references.
- A protected filesystem outside worktrees holds detailed execution logs and artifacts. Preserve them independently of agent process lifetime for later investigation.
- Git holds versioned project knowledge, source code, public tests and reviewed lessons. Keep private cases and raw traces out of Git.

Use external named Docker volumes for workspaces, execution logs and verification evidence. Mount them at stable paths across deployments.

Proposed Docker deployment test — replace the controller container during an attempt. Reattach the same storage at stable paths and reconnect to the same database. Confirm the attempt logs, parser checkpoint, uncommitted edits and prior verification evidence remain readable. Require review if process ownership cannot be established.

See [run history](run-history.md) for course evidence and the proposed recovery test. Trace detail, retention, disk quotas and backups remain open.

## Agreed workspace strategy

**Current policy.** Give each task its own clone and reuse it across attempts. From Step 7.5, start each task from the [integration branch](plan.md#task-merges-and-delivery) for its top-level request.

**Earlier rehearsal.** The original implementation used linked Git worktrees. Worktrees share branch references and, by default, repository configuration. See [Git worktree sharing rules](https://git-scm.com/docs/git-worktree#_refs).

- Keep one implementation worktree and task branch across attempts, agent changes, pauses and review. Retain failed and cancelled work for inspection. Merged tasks are eligible for cleanup.
- An authorized retry [continues in place](run-history.md#agreed-recovery-of-uncommitted-edits). Preserve staged, unstaged and untracked files for the next agent to inspect. Skip automatic snapshots and checkpoint commits.
- For each candidate commit, create a fresh verification worktree at the exact recorded SHA. Build and test there. Persist the evidence before removing the verification worktree. A verdict applies only to the tested SHA.

The owner chose a factory-owned .NET build and exact output check for the Step 8 synthetic rehearsal. The [missing source experiment](../README.md#check-independent-verification) is separate from the KBD-01 whole-line conversion defect.

## Agreed Git and PR workflow

**Agreed on 26 December 2026.** [Task merges and delivery](plan.md#task-merges-and-delivery) supersedes the earlier rule to open a draft PR after each internal task's first commit.

- **Where the branch lives (decided 26 December 2026, during Step 7.5):** in the factory's own repository for the project, not in the project's repository. The owner first picked their repository, then changed to the factory's copy.
- Use `factory/work-in-progress` for a new project. In an existing repository, use `factory/<feature-name>` or `factory/<task-id>` for each top-level request. All subtasks of that request share the integration branch.
- **Step 7.5.** Agents commit in their own clones. The controller automatically merges the checked and reviewed result locally once any required human approval is in place. If the branch moves, recheck the combined result and renew approvals for the new SHA. Dependent tasks use the integrated commit.
- **Step 13.** Keep one external PR per top-level request. Publishing requires permission. Only the controller may merge the PR after the owner approves the exact final SHA. Release is a separate decision.
- **Owner, 27 December 2026.** A new medium or large project gets one PR per stage, such as a proof of concept. An existing project gets a PR per feature, each merged after approval (Stage 6). **The permission to publish is given once per pull request:** nothing reaches GitHub before it, later accepted work goes to the same PR without asking, and the target branch moves only after approval of the exact commit.
- Keep project PRs separate from the [single upstream homework submission](../assignment.md).

**Earlier push and draft recovery rehearsals.** The following decisions describe the original per-task experiments.

The owner chose to verify an eligible local candidate when the remote task branch is unchanged, including a first push where the branch is still absent. Record publication as unconfirmed. Recovery must leave the remote untouched. An unreadable remote or unexpected change requires review.

After an interruption, look up the existing draft by repository, head and base and check its SHA. Recovery never creates a replacement. The owner chose to verify an eligible B and record the draft as unconfirmed if the first query returns a valid empty list. Conflicting or unreadable records require human review.

## Agreed agent integration strategy

Use a provider-independent C# runner interface with CLI adapters. Keep provider commands and output parsing in the adapters. This lets us exercise the same workflow and independent checks with different coding agents.

1. Use a deterministic mock runner to test controller behavior without model calls.
2. Integrate Claude Code CLI first and run KBD-01 end to end.
3. Integrate Codex CLI second and repeat KBD-01 under the same acceptance rules to verify that the controller works with either provider.

This order is for implementation. It does not set a permanent provider preference for projects.

Custom agents built on model APIs and local model integrations are out of scope.

## Agreed billing policy

- Both Codex CLI and Claude Code must support subscription and API-key authentication. The default is subscription mode.
- The owner decides whether to enable credits, overages or auto-reload at the provider. Subscription runs may incur charges. Never block registration, launch, retry or resume because paid use is possible or these settings are unknown. Do not change the provider settings.
- The owner chooses and manages the provider account. Do not store, compare or enforce user identities. A change of signed-in account alone never pauses work, including pending attempts, retries and resumes. The owner is responsible for data sharing and charges on that account.
- Subscription authentication and API-key authentication are mutually exclusive for a provider slot. Configuring both is a configuration error. Never resolve it by credential precedence.
- API mode is an explicit choice through the same CLI adapters. Providing the API key authorizes paid runs in that mode. Do not add a second spending approval. A key cannot silently change a subscription task to API billing.

The synthetic probe checks credentials at registration and launch. Unknown credential state still pauses the task. The implementation uses Recheck or Stop as the provisional recovery choices. Recheck never overrides a denial. No real credential was supplied for this rehearsal.

Provider references for implementation — [Claude usage credits](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans) and [Codex credits](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business). Usage settings belong to the account owner.

**Production container · decided 27 December 2026.** The agent signs in with a subscription token from `claude setup-token`, given to the controller as `CLAUDE_CODE_OAUTH_TOKEN`. The owner stressed that subscription or API key is a **setting of each project**. One controller therefore holds both credentials when its projects differ, and gives each agent only the one its project chose. This replaces "configuring both is a configuration error" for real agents. The old rehearsal keeps its rule.

## Agreed subscription quota policy

Configure quota handling per project. Save a checkpoint when the selected subscription runs out. The default is `AskHuman`. Quota exhaustion alone gives no verdict on the candidate.

| Policy | Behavior |
| --- | --- |
| `AskHuman` | Pause and request a decision in Factory Control Room. Offer waiting for reset, switching to an authorized provider when available, or stopping. Keep the task paused until the owner decides. |
| `WaitForReset` | Wait for the selected provider's included allowance to become available before resuming. |
| `SwitchProvider` | Resume from the checkpoint using another subscription allowed by the project. |
| `Stop` | End execution and retain progress for inspection. |

Every policy preserves subscription authentication. A switch cannot grant new data-sharing permissions or select API-key authentication. The selected subscription's provider settings apply. The factory reacts to a quota refusal only if the provider reports one.

Proposed first mock test — exhaust the quota, restart the controller and verify that the same decision is still pending. No new attempt starts before the answer. Deliver the same valid switch decision twice and verify a single continuation on the selected subscription.

## Reference project and later ideas

- The owner chose a Windows-only Russian ↔ English keyboard layout converter as the reference project. See the [draft task card](KBD-01.md). The Windows-only requirement applies to the target application.
- Use a reusable C# conversion library with a thin Windows CLI. The [CLI contract](KBD-01.md#agreed-cli-contract) reads UTF-8 stdin to EOF, converts the final word of the whole input once and writes exact UTF-8 stdout without an added newline. Defer desktop integration.
- Conversion is bidirectional. Swap each original letter independently within the last word, including mixed scripts. Examples include `Ghbdtn мир` ↔ `Ghbdtn vbh` and `Gривет` ↔ `Пhbdtn`.
- Resolve each ambiguous punctuation mark using the nearest English or Russian letter in the original last word. Prefer the preceding letter on ties. Preserve the mark if there is no such letter. A round trip can lose information.
- Map standard Windows US English QWERTY ↔ Russian ЙЦУКЕН by physical key position and Shift state, including punctuation and shifted symbols.
- Convert only the final uninterrupted sequence of non-whitespace characters, including punctuation. Preserve the prefix, trailing whitespace and unmapped characters exactly. Never search earlier words for a match. Empty and whitespace-only inputs stay unchanged. For the later desktop app, apply this rule to text before the cursor.
- The agreed KBD-01 control defect is whole-line conversion. The independent checker must reject `Руддщ Привет` for input `Hello Ghbdtn` because the prefix changed. The required result is `Hello Привет`. This is a planned experiment.
- Later pet project ideas include a desktop tool for correcting text already typed and an Instagram profile tool that takes a profile URL and retrieves profile information and the ten most recent posts with text and images.

## Preparation

Created `homework` from `main` at `6dbfbfc`. Moved CSV-01, its tests, package and guide under `.example/`. Kept the assignment, templates, rubric, PR workflow and reviewer where the course expects them. See the [walkthrough](course.md) for theory, sources and the [README](../README.md) for reproduction commands.

Reviewed the assignment, both lecture notes, starter and assessment tooling, the lab's 35 result logs and sampled video frames, the public replays and the course dashboard references. Full lecture recordings were not present in the fork or supplied links. The starter tests passed and the demo reproduced both expected verdicts. No product implementation or homework evidence yet.

## Step 1 · solution setup

[Factory.slnx](../Factory.slnx) contains the API, Infrastructure and four module projects under `src/`. Only the host has application code. Verified all six direct reference lists and a clean build with SDK 10.0.300, zero warnings and zero errors. The host answered `200 Healthy` on loopback. The course tests passed again. See the [build and failure exercise](../README.md#build-the-controller).

Adding Execution → Workflow in a disposable copy failed restore with `MSB4006`. Removing the cycle restored the build.

## Step 2 · module visibility

[Module visibility](../README.md#check-module-visibility) is checked with ArchUnitNET and xUnit. The build passed with zero warnings and errors. The test run went from four passes to one expected Execution failure when `StartAttemptHandler` was public, then back to four passes after restoring `internal`. This handler has no behavior. The other three modules have no implementation types yet. Project dependency checks and independent verification remain open.

## Step 3 · persistence

The API registers five internal EF Core contexts. The [migration rehearsal](../README.md#check-migration-ownership) applied the four initial business migrations first to a disposable PostgreSQL 14 instance. Each created only its own migration history. Infrastructure then added its history and the only Inbox, Outbox and EventLog tables. The rehearsal stopped and removed the temporary instance. No persistent database was changed.

The build passed with zero warnings and errors. All nine tests passed. Removing Execution's shared mappings in a control build failed only its ownership case, even though EF detected no pending migration. Restoring the mapping returned the suite to green. The API still returned HTTP 200 and `Healthy`. No event writer, delivery or recovery behavior has been tested.

The [schema names](architecture.md#agreed-database-boundaries) in the working tree are proposed. Confirm them before adopting this layout in a persistent database.

## Step 4 · durable events

The [writer](../src/Factory.Infrastructure/Messaging/EventWriter.cs) stages one envelope in the Outbox and EventLog in the caller's context. A PostgreSQL migration guards append-only history. With a configured connection, the API polls pending messages. Each handler claims and commits its own Inbox receipt with its effects. See [delivery behavior](architecture.md#step-4-delivery-behavior).

The build passed with zero warnings and errors. The API returned HTTP 200 and `Healthy` without a database. The [full rehearsal](../README.md#check-event-delivery) passed all 17 tests, including six PostgreSQL scenarios. A failed publishing transaction left the original attempt unchanged. A lost acknowledgement left two committed receipts and one verification request after redelivery. Two concurrent Inbox writers and a new message ID for the same attempt still produced a single automatic request under the fixture's business rule. The temporary server stopped and no persistent database was changed.

The tests use synthetic handlers and fresh service providers. Real business handlers, CLI launch recovery and a controller process restart remain untested. Polling every two seconds and retaining unroutable events are initial implementation choices. No limits on delivery retries have been agreed.

## Step 5 · project history

The [Projects registry](architecture.md#step-5-registry) registers a project with v1, reads current or historical settings, rejects stale edits and supports archival. Step 5 uses an in-process contract. The proposed mock settings are an explicit attempt limit, billing mode and quota policy. The owner has agreed the defaults of subscription billing and `AskHuman`. Confirmation of the field selection is pending. The limits in the tests are synthetic. Repository, provider and verification settings are deferred.

The solution built with zero warnings and errors. The API returned HTTP 200 and `Healthy`. Offline tests passed 12 and skipped 11. The [full PostgreSQL rehearsal](../README.md#check-project-history) passed all 23 tests. A fresh registry resolved v2 after the original settings were restored as v3. A failed v1 left no project, two competing edits produced one new version, and archival preserved history. PostgreSQL rejected direct updates, deletes and truncation of versions. The temporary server stopped and its files were removed. No persistent database was changed.

The Step 5 tests cover decision inputs. No live execution or paid use was attempted.

## Step 6 · human decisions

The [Workflow contract](../src/Factory.Module.Workflow/Contracts/ITaskWorkflow.cs) saves a task paused at one question. It reads current project settings at start and again when resolving the question. Continue creates a pending continuation in the same transaction. Cancel closes the question with no work scheduled. The first valid answer wins. See the [checkpoint rules](architecture.md#step-6-human-checkpoint).

The solution built with zero warnings and errors. The API returned HTTP 200 and `Healthy` without a database. Offline tests passed 13 and skipped 17. The [full PostgreSQL rehearsal](../README.md#check-human-decisions) passed 30 tests with no skips. After killing the child controller process, a new host in another process read the identical pending question. Two concurrent answers produced one continuation. A v2 cancellation survived a v3 edit and a late Continue. A failed continuation left the question open, even when the same service saved unrelated work. The temporary server stopped and its files were removed. No persistent database was changed.

Step 6 left continuation consumption and quota choices to Step 7. Archival policy for outstanding work remains open.

## Step 7 · deterministic mock execution

[Workflow dispatch](architecture.md#step-7-dispatch-and-recovery) reconciles existing registrations before applying current settings to new attempts. Execution registers work independently. Its mock processor stages an outcome, Outbox message and EventLog entry together. Workflow handles the durable event and owns the quota decision. The opt-in worker uses only synthetic subscriptions. The provisional settings are attempt limit, billing, quota policy and a default-off secondary mock subscription. No real provider permission or paid use follows from them.

The build had zero warnings and errors. The API returned HTTP 200 and `Healthy`. Offline tests passed 13 and skipped 27. The [full PostgreSQL rehearsal](../README.md#check-mock-execution) verified fifteen tables and passed all 40 tests. A populated Step 6 upgrade retained pending, ready and cancelled tasks. Restart recovered the same quota question and two switch answers created one secondary attempt. Losing the registration acknowledgement, retrying publication and competing processors preserved one outcome. After three failures under v1, a fourth request was denied under v2 and stayed blocked under v3. Revoking a switch before dispatch prevented the secondary attempt. The temporary server stopped and was removed. No persistent database, model or external agent was used.

## Step 8 · independent verification

[Candidate review](architecture.md#step-8-candidate-review) captures the full task commit in Workflow, verifies it in a new detached worktree and publishes a durable `CandidateChecked` event. Verification preserves the report, configuration, requirement and checker versions and [evidence digest](run-history.md#step-8-verification-evidence). Workflow checks that evidence before acting. The synthetic expected output is exactly `ready`.

Verified a clean build with no warnings, HTTP 200 `Healthy`, 15 offline tests passed with 31 skipped, and all 46 tests passed with 16 tables in the [full rehearsal](../README.md#check-independent-verification). The untracked file hid a missing source locally. The first commit failed with CS2001 after reopening services. The repaired SHA passed even after the branch advanced. The next commit remained unverified. An extra newline failed, an unavailable commit and damaged evidence each paused for review, and a publication rollback retained the checkout. The disposable cluster and Git fixtures were removed.

The harness supplies the trusted repository and drives capture and verification explicitly. No live agent, remote push or persistent database was used. Same-user worktrees do not enforce security boundaries. Step 9 extends process recovery. Review resolution and live project authorization remain open.

## Step 9a · offline CLI recovery

The [rehearsal](../README.md#check-cli-recovery) uses a local Windows executable, no model calls and no provider credentials. Execution commits the launch claim, then captures the OS identity and follows [complete output records](run-history.md#offline-cli-checkpoint). Only the test host deploys the fixture. The opt-in API startup scan recovers unfinished runs. A recovery question allows Stop only in this slice. No automatic retry follows an uncertain exit.

Build succeeded with zero warnings and errors. The API returned HTTP 200 `Healthy`. Offline tests passed 15 and skipped 39. The disposable PostgreSQL rehearsal verified 17 tables and passed 54 tests with no skips. After controller death, the stand-in completed a line during downtime. The new host recovered the original PID, read three records in total, published one outcome and issued no verdict. Overdue matching execution stopped. Mismatched creation time or path and the simulated lost PID checkpoint left the process untouched. Missing exit status, a torn final record and a nonzero exit all paused the task. The disposable server stopped and the fixtures were removed.

The initial Windows launch failed before writing output. Detached launch with the same child restriction succeeded. Cache the original identity only for the lifetime of the open handle because image lookup can fail after exit. Step 9b adds checks for recovered commits. Real descendants, remote effects, billing safeguards and bounded storage remain untested.

## Step 9b · interrupted candidate recovery

The [synthetic writing rehearsal](../README.md#check-interrupted-candidates) uses the test-only CLI to commit with an attempt trailer and exit before its final result. A nullable migration extends `execution.cli_runs`. Existing inspection runs retain their original behavior. Execution records the reconciliation result with the interruption. Workflow pins the recovered commit when it consumes the event. The opt-in worker verifies that SHA with the Step 8 checker. The original attempt remains interrupted even when its task becomes verified.

The build passed with zero warnings and errors and the API returned HTTP 200 `Healthy`. Offline tests passed 15 and skipped 45. The full disposable PostgreSQL 14 rehearsal verified 17 tables and passed all 60 tests. Two controller restarts produced one passing report and no second coding attempt. Competing workers checked the broken SHA once despite a later fix. The new attempt limit blocked the retry. Uncommitted edits survived, a foreign marker and a marked grandchild each required review, and missing repository input paused verification. The temporary cluster stopped and was removed.

The fixture is local, trusted and child-restricted. It cannot establish who authored a change on an untrusted machine or whether a real CLI left tools, pushes or a PR behind. No persistent database, live model, paid usage, push or KBD-01 implementation was involved.

## Step 9c provider authorization

The [offline rehearsal](../README.md#check-provider-authorization) uses a synthetic account probe, the pure runner and the CLI stand-in. The owner confirmed mutually exclusive credential methods and API-key spending approval. Workflow records [authorization decisions](run-history.md#provider-authorization-evidence) at registration and launch. Execution asks through its own gate contract. This initial version could pause for configuration or billing evidence. The provisional Recheck action keeps the original request and any reserved attempt. Stop prevents launch. Old answers cannot release a later pause.

The build passed with zero warnings and errors. Health returned HTTP 200. Offline tests passed 15 and skipped 52. The full disposable PostgreSQL rehearsal verified 18 tables and passed 67 tests. Configuring both credentials paused the task in either mode. API-only login succeeded in API mode. The launch check caught an account change before the CLI created files. Repeated denials, stale answers, lost registration acknowledgement, retry, quota reset, switching, Stop and migration of existing questions were exercised. The temporary server stopped and was removed.

Before the Step 9d policy change, the default mock assumed an included-only subscription. The tests supply different account observations. The probe never reads environment credentials or a real account. The stand-in records the chosen route and has no model integration. No real provider was called, no cost was incurred and no persistent database was changed.

## Step 9d Claude Code preflight

[Inspect the default Claude Code profile](../README.md#inspect-claude-code-login) on Windows or Linux. The explicit command bypasses web startup and has no model or database dependency. [Profile status](architecture.md#step-9d-claude-code-preflight) cannot establish the exact account or credentials of a future launch. The synthetic account probe remains separate.

The owner superseded the Step 9c requirement to prove that subscription spending is disabled. Credentials remain mutually exclusive. Subscription authorization now records `Subscription` at registration and launch. The audit can still read earlier results. Enabling or hiding paid usage settings cannot prevent execution. If the provider continues on credits, the factory may receive no quota interruption.

Verified on Windows with Claude Code 2.1.327. The profile diagnostic returned exit 0, adding a synthetic environment key produced a conflict and exit 1, and extra arguments returned exit 2. Build succeeded with zero warnings and errors. The API returned HTTP 200 Healthy. Offline tests passed 21 with 53 skipped. The disposable PostgreSQL rehearsal verified 18 tables and passed all 74 tests. A subscription reached the mock quota checkpoint without spending evidence. A second credential before CLI launch paused the same reservation until a successful recheck. The temporary server stopped. No live model call, provider settings change or persistent database was involved.

## Step 9e owner-selected accounts

[Reproduce the launch environment check](../README.md#check-launch-environment). The owner declined account verification. The provisional account ID, identity comparison and migration were removed. The synthetic CLI receives the current billing method and, on Windows, SystemRoot. It reports the method in the initial record. The factory still checks project mode and rejects conflicting credentials. Process ownership and Git recovery checks remain in place.

The revised build passed with zero warnings and errors. The API returned HTTP 200 Healthy. Offline tests passed 23 and skipped 53. Disposable PostgreSQL verified 18 tables and passed all 76 tests. Both mock launch environments excluded account identity. The CLI test caught conflicting credentials and reported the subscription route on the corrected attempt. The temporary server stopped. No live model, real credentials or persistent database was used.

## Step 9f surviving tools

The [Windows rehearsal](../README.md#check-a-surviving-tool) delegates one fixed local writer. [Execution](architecture.md#step-9f-surviving-tools) checkpoints its PID and creation time, checks job membership and executable identity, and keeps the original deadline. The existing inspection and candidate modes still disallow child processes. If an observation is uncertain, the task waits for review. The user chose to let the tool finish within the remaining time.

Verified a clean build with no warnings, HTTP 200 Healthy and 24 offline passes with 56 skips. All 80 tests passed on disposable PostgreSQL with 18 tables. The late commit passed independent verification after controller death, interrupted monitoring and two competing monitors. No second coding attempt ran. A confirmed overdue writer stopped before retry. A mismatched creation time left the writer untouched and paused the task. The isolated Windows job check also passed three repeated runs. The temporary server stopped.

Early runs exposed a missing job name after handle closure and an exited CLI whose executable path was unavailable. A later combined assertion failed once during normal tool exit and passed in isolation. Recovery now confirms exit on the same handle when observations overlap shutdown. The final full suite passed. See the [recovery evidence](run-history.md#surviving-tool-evidence).

This covers a trusted synthetic writer only. Same-user file access, unrelated processes, real CLI tools, live credentials and remote effects remain open. No real model or product code is required.

### Linux and Windows support

The [Linux rehearsal](../README.md#run-the-linux-rehearsal-in-docker) runs the full solution in an unprivileged Ubuntu container. Use the same evidence rules and original deadline on both platforms. [Linux recovery](architecture.md#linux-execution-and-recovery) checks the boot and PID namespace, native process start ticks, executable and session. A restarted Linux controller can observe exit without a status code. The read-only rehearsal then pauses with `ExitUnknown`. An interrupted candidate can still be checked independently after the session empties.

Verified on Docker with .NET SDK 10.0.405 and PostgreSQL 16. The build had zero warnings and errors, the API returned HTTP 200 Healthy and all 80 tests passed with 18 tables. The late commit, ownership mismatch, deadline and controller restart checks passed. The native Windows rerun also had a clean build, HTTP 200 Healthy and all 80 passes with 18 tables on PostgreSQL 14. Both temporary servers stopped. Running both suites at once exhausted available memory. Sequential runs passed with the documented Docker limits. The Linux diagnostic was tested with synthetic inputs only. The test runs inside one container and does not establish recovery across container replacement.

## Step 9g interrupted pushes

The [local push rehearsal](../README.md#check-an-interrupted-push) records the remote baseline before launch. After interruption it compares the actual task branch with that baseline and the eligible candidate. The original attempt stays interrupted. [Publication evidence](run-history.md#interrupted-push-evidence) stays separate from the independent verdict. Only the test stand-in pushes. Recovery leaves the remote untouched. No live model, hosted repository or PR creation is involved.

Both builds were clean and both APIs returned HTTP 200 Healthy. All 90 tests passed on native Windows with PostgreSQL 14 and in Linux Docker with PostgreSQL 16. The migration rehearsal verified 18 tables. Two monitors reconciled a push despite a stale tracking ref and produced one report. A missing first branch still allowed local verification. Deleting a previously present branch, advancing the remote independently, corrupting its config or using a wrong attempt marker paused the task.

The first Linux run lost contact with Docker before completing. Restarting Docker and reducing concurrency with the [documented command](../README.md#run-the-linux-rehearsal-in-docker) produced a full pass. Both disposable servers stopped. Windows dotnet-ef 10.0.12 still warns about runtime 10.0.16. This trusted fixture observes the current branch tip and cannot determine who pushed or whether a previous update was rolled back.

## Step 9h draft PR recovery

The [rehearsal](../README.md#check-draft-pr-recovery) saves a draft in a task-specific response file outside the worktree, then interrupts the controller before it records the number. Execution looks up the draft after reconciling the pushed SHA. [Draft identity](run-history.md#draft-pr-evidence) survives across attempts. A repair updates the original PR and receives a new verdict. Recovery reads the service without changing it. The fixture assumes a trusted writer, a complete response and a fixed main base. No live agent, hosted PR or persistent database is involved.

Windows passed all 98 tests. The first Linux run lost contact with Docker. Subsequent runs hit the shared 18-second test timeout while waiting for cold controller startup. The test now allows up to 60 seconds for the first checkpoint and checks the specific attempt. The actual attempt deadline is unchanged. All eight draft cases then passed on both platforms and the complete Linux rerun passed all 98 tests. Both builds were clean and both health checks returned HTTP 200 Healthy. The disposable PostgreSQL clusters stopped. Windows dotnet-ef 10.0.12 still warns about runtime 10.0.16.

Two competing monitors recovered one verified draft. A valid empty first query left the draft unconfirmed while Git showed the candidate. Ambiguous and unreadable responses paused the task. The repair retained #73 across separate failing and passing verdicts.

## Step 9i completed writers

The [offline rehearsal](../README.md#check-a-completed-writer) separates a successful process exit from a verified task. Execution records an eligible SHA before event delivery. Both interrupted and completed writers reuse the same independent verification worker. The factory can reject one commit and accept the next while preserving both successful CLI outcomes. No schema change or live provider access is required.

Windows build passed with zero warnings and errors. The API returned HTTP 200 Healthy. All 102 tests passed, including four new completed-writer cases. The disposable PostgreSQL rehearsal verified 18 tables and stopped cleanly. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. Shared code only changed, so Windows verification was sufficient.

The extra newline produced `OutputMismatch`. The repaired child commit passed after restart. Moving HEAD before delivery left the new tip unverified. A mismatched attempt marker paused the task. Uncommitted edits survived a retry denial under a lowered attempt limit.

At this checkpoint the test selected the repair by removing a fixture marker. Step 9j replaces that intervention.

## Step 9j repair feedback

The [offline rehearsal](../README.md#check-repair-feedback) keeps the defect marker across attempts. After a failed verdict, the next writer gets the full SHA and a fixed public instruction about compilation or exact output. Workflow checks the immediately preceding attempt and the evidence digest at launch. Execution receives a repair enum. The new commit needs a fresh verdict. See the [evidence trail](run-history.md#repair-feedback).

The owner expects one writer on the task branch. The rehearsal treats an unexpected tip change as inconsistent evidence and uses the existing recovery pause. This is a conservative implementation choice. No policy for concurrent contributors has been agreed.

The stand-in is deterministic. The feedback test invokes the second launch explicitly. Same-user filesystem isolation remains limited. No live model calls or hosted repository operations are involved.

Windows verification passed with a clean build, HTTP 200 Healthy and all 106 tests. Both repairs passed independent verification. Draft #73 survived the output repair. A changed tip, altered evidence and an unknown diagnostic each produced one recovery question without another launch. The disposable PostgreSQL 14 rehearsal verified 18 tables and stopped cleanly. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. Only shared code changed, so Windows verification was sufficient.

## Step 9k automatic offline repair

The [rehearsal](../README.md#check-automatic-repair) authorizes repair of one local test task via `Factory__CliRepairTaskId` with recovery enabled and the pure mock disabled. This is a fixture choice. The test supplies the initial writer. After B fails, a restarted controller can register and launch the repair. Verification checks C independently. Only the test host deploys the fixed stand-in.

The [dispatcher](architecture.md#step-9k-automatic-offline-repair) recovers a lost reply using the request ID. Execution protects the gap between the launch claim and process identity commits with a PostgreSQL session lock. A lost session without a saved PID requires review. See the [evidence](run-history.md#automatic-repair). Tool, remote and no-commit retries still require explicit handling. Keep any host running the pure mock on a separate disposable database.

Windows verified a clean build, HTTP 200 Healthy and all 112 tests. Two competing controllers launched one repair and verified C. Lowering the limit before or after registration prevented a second launch. The standalone API rejected the repair setting without the stand-in. Disposable PostgreSQL 14 verified 18 tables and stopped cleanly. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. Only shared code changed. No migration, live model call or hosted repository operation was needed.

## Step 9l offline KBD-01 checker

The [offline rehearsal](../README.md#check-the-kbd-01-contract) tests the checker itself. The whole-line response passes the smoke test and fails on `Hello Ghbdtn`. The corrected fixture passes all 26 distinct public examples under the same versions. Cross-checked the example pairs against [KBD-01](KBD-01.md), including the two standalone punctuation examples in the prose.

The [checker](architecture.md#step-9l-offline-kbd-01-checker) uses exact bytes and stops at the first failure or inconclusive result. For this trusted fixture the default limit is 15 seconds per case, stderr is drained separately and nonzero exits follow the synthetic checker's inconclusive policy. These are rehearsal choices. The [observations](run-history.md#kbd-01-checker-rehearsal) stay in memory. No converter, candidate binding, live call, external write or migration was added.

Windows build passed with zero warnings and errors. The API returned HTTP 200 Healthy. The offline solution run passed 37 tests and skipped 85 database cases. A focused disposable PostgreSQL 14 run verified 18 tables and passed all ten checker tests plus both controller restart tests. The server stopped. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. The full database suite was not rerun. Only shared code changed.

## Step 9m KBD-01 evidence by commit

The [integration rehearsal](../README.md#check-kbd-01-evidence-by-commit) moves the branch to C before checking B, then to D before checking C. Each verification process exits before Workflow receives the verdict. The [evidence](run-history.md#kbd-01-evidence-by-commit) preserves B's prefix mismatch and C's 26 passes after checkout cleanup. D has no verdict. Both versions belong to the selected checker, including for unavailable commits. A duplicate check with different versions cannot reuse a stored report.

The [checker adapter](architecture.md#step-9m-kbd-01-evidence-by-commit) is test-only. It reads committed public responses. The default .NET build, automatic repair scope and live execution settings are unchanged. The controller does not yet save which checker to use before the first report. No converter, model call, external push or migration was added.

Windows build passed with zero warnings and errors. The API returned HTTP 200 Healthy. The full disposable PostgreSQL 14 rehearsal verified all 18 tables and passed 124 tests with no skips, including both new cases. The temporary server stopped. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. Only shared code changed, so verification ran on Windows.

## Step 9n pinned verification

The [restart rehearsal](../README.md#check-pinned-verification) installs both checks. Workflow stores the SHA, project configuration and both versions on explicit capture or CLI reconciliation. After a restart [Verification](architecture.md#step-9n-pinned-verification) uses the recorded pair even when the new default differs. A report and event that agree with each other must also match the captured inputs. Only the synthetic .NET writer can receive automatic repair instructions.

The [migration](run-history.md#pinned-verification) adds two nullable columns to `workflow.continuations`. As a conservative upgrade choice, older tasks still awaiting verification go to `NeedsReview` because their original check was never recorded. Step 9o replaces the registration order used in this rehearsal with explicit project settings. The KBD-01 response fixture remains test-only.

Windows build passed with zero warnings and errors. The API returned HTTP 200 Healthy. Disposable PostgreSQL 14 verified all 18 tables and the full suite passed 127 tests with no skips, including five cases covering the restart, report and migration behavior. The test server stopped. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. Only shared code changed. No live model call, external push or persistent database change was involved.

## Current checkpoint · Step 9o project verification

The [two-project rehearsal](../README.md#check-project-verification) gives the same B a .NET pass and a KBD-01 failure. [Workflow](architecture.md#step-9o-project-verification) reads the current project profile at explicit capture or while consuming `AttemptReported`. The next capture sees later edits. Changing the keyboard project to .NET lets C pass even though its prefix defect remains. The recorded pair defines what that pass covers.

Implementation choices for this rehearsal include two named v1 profiles, `TwoFileDotnetV1` as the default for new and existing settings, and a Configuration question with Recheck or Stop if the synthetic writer encounters a different profile. A KBD-01 failure never supplies a .NET repair instruction. The KBD-01 adapter remains test-only. See [configuration and repair evidence](run-history.md#project-verification).

Windows build passed with zero warnings and errors. The API returned HTTP 200 Healthy. Disposable PostgreSQL verified all 18 tables, including the new Projects migration and an upgrade from populated settings. The full suite passed 131 tests with no skips. The server stopped. The existing dotnet-ef 10.0.12 warning about runtime 10.0.16 remains. Only shared code changed. No live model call, external push or persistent database change was involved.

## Review · 25 December 2026

Claude reviewed the code, the assignment and both lecture notes and proposed a plan that put the homework first. The owner then changed the priorities, and the [plan](plan.md) was rewritten the same day. Only documentation changed.

At commit `d62c9b8` the Windows build passed with zero warnings and errors. The API returned HTTP 200 Healthy. All 131 tests passed with no skips on disposable PostgreSQL 14. They ran as three filtered parts at the same time, and each part verified all 18 tables. The profile diagnostic returned `ProfileObserved`. The Linux suite was not rerun. No live model call, external push or persistent database change was involved.

Findings to settle before a live run:

- The output parser marks a documented Claude Code stream as corrupt once the agent uses a tool or reaches a limit. Sample streams confirmed this against the compiled parser.
- The controller does not register the KBD-01 check, so such a task would stay in `AwaitingVerification`.
- The agreed workflow has the agent commit and push. The Windows launcher forbids child processes, so a real agent could not do that there.
- Verification runs the candidate's program with the owner's user rights.

## Plan Step 1 · any project · 25 December 2026

A project's settings now name a repository, base branch, setup command and checks. [`ProjectCheck`](../src/Factory.Module.Verification/Features/ProjectCheck.cs) clones the repository, checks out one commit and runs the commands there. Exit code 0 passes. Anything else, including a timeout, fails. No verdict is given when the repository or commit cannot be fetched. Two controller commands, `project add` and `check`, use it by hand. A task captured under such settings is judged by the commands of the recorded version. See [how to reproduce](../README.md#check-a-projects-own-commands) and the [design](architecture.md#step-1-of-the-plan-project-commands).

Choices made while building, not discussed with the owner: a clone instead of a worktree for these checks, commands through `cmd.exe` or `/bin/sh`, a 30-minute default limit for each command, a JSON settings file, and rewritten committed files recorded without failing the check.

Verified on 25 December 2026. The build had zero warnings and errors and the API returned `Healthy`. All 147 tests passed on Windows with disposable PostgreSQL 14 and in Linux Docker with PostgreSQL 16, Node.js 24 and Python 3. C#, TypeScript and Python samples each passed a working commit and failed a broken one with the same code. The new migration applied to a disposable database only.

Not shown: a repository of the owner's, a private remote, a setup that downloads packages, or a large repository. Git steps still have a 60-second limit after the clone. The commands run with the user's rights. A program they leave running is not stopped. Changing a project's commands has no command-line route.

## Open decisions

The [plan](plan.md#decisions) lists each decision, when it is needed and what Claude recommends. Isolation tests for the VPS also remain open and come after daily local use.

## Plan Step 2 · real agent · 25 December 2026

`run`, `follow` and `stop` on the command line give an agent a written task in its own clone. See [how to use it](../README.md#give-an-agent-a-task) and the [design](architecture.md#step-2-of-the-plan-a-real-agent). The owner asked for an agent-agnostic core, so Claude Code sits behind `ICodingAgent` in its own folder and an architecture test keeps it there.

Choices made while building, not discussed with the owner: the factory removes the clone's remote, commits as `Factory agent` with signing off, keeps results in a separate bare repository per project, counts a stash or a switched branch as unfinished, passes the task on standard input and fixes the agent's instructions in code. A running server follows every unfinished run without an opt-in. The new settings keys are `agent`, `model` and `agentTimeLimitMinutes`.

Found while checking by hand: on Windows, `dotnet run` puts the controller in a job that ends every process it started, so the agent did not survive a restart there. The controller started as `dotnet Factory.Api.dll` is in no such job and the agent survives. The factory now warns when it is in such a job. Other launchers may do the same without being detected.

Verified on 25 December 2026 with the stand-in. The build had zero warnings and errors. All 159 tests passed on Windows with disposable PostgreSQL 14 and in Linux Docker with PostgreSQL 16. By hand on Windows, a run survived its controller being killed, `stop` from a second command ended another, and `dotnet run` printed the warning. `preflight claude` observed a Claude login without calling a model. The new migrations applied to disposable databases only. Two earlier runs failed because of the computer, not the code: it slept during a Windows run, and it ran out of virtual memory during a Linux run.

Proven on a real model on 25 December 2026, with the owner's go-ahead: two runs of Claude Code 2.1.327 on Haiku 5.5, subscription billing, a synthetic repository and a disposable database, on Windows. A one-file change arrived as a commit in 16 seconds, at an estimated 0.0046 USD, 39,440 input and 735 output tokens. `stop` ended the second run and both its `claude.exe` and the `ping` it had started. The token field names match what the factory reads. No tool servers loaded, only built-in plugins and skills.

Found by those runs:
- **The owner's `~/.claude/CLAUDE.md` is loaded** despite `--setting-sources project`, so a run depends on a personal file. The documentation does not say which switch prevents it. `claudeMdExcludes` passed through `--settings` is the candidate and needs a real run to verify.
- **The agent's tool list includes tools that reach outside its clone**, such as `SendMessage`, `ListAgents` and `RemoteTrigger`. Whether they work in a headless run was not tried. `--disallowedTools` can remove them.

**Decided by the owner on 25 December 2026: leave both as they are.** Agent runs keep loading the owner's `CLAUDE.md` and keep those tools.

Not shown: a real model run on Linux, API key billing, a private remote, a large repository or a setup that downloads packages. A run stopped or timed out records no cost. Run folders are never removed.

## Plan Step 3 · database · 25 December 2026

**Decided by the owner:**

- Real work lives in a database on the owner's installed PostgreSQL 14, rather than a separate server or a container.
- The connection string works as in the owner's other .NET service: a local value in [appsettings.json](../src/Factory.Api/appsettings.json), overridden by `ConnectionStrings__Factory`. The controller reads the file from beside its DLL.
- The database is local, and committing its login in that file is accepted.
- The controller migrates on start. [FactoryDatabase](../src/Factory.Api/FactoryDatabase.cs) creates a missing database and applies pending migrations, for the server and every command. It runs after the point where `dotnet ef` stops the program, so design-time commands never touch the configured database.

An agent runs as the owner's user and can read the connection, so it can change the factory's records, its own task status included.

Verified on 25 December 2026: all 162 tests passed on Windows with disposable PostgreSQL, and `dotnet ef` left the configured database alone. The controller created the owner's database, applied 24 migrations and started healthy, and a second start applied none. Not shown: Linux, though nothing here is specific to an operating system.

## Plan Step 3 · the full loop · 26 December 2026

A written task sent over the [HTTP API](../README.md#take-a-task-to-a-verified-commit) goes to a verified commit: a check of the unchanged project, agent runs in one clone per task, the project's commands on the exact commit, and repair until the attempt limit. See the [design](architecture.md#step-3-of-the-plan-the-full-loop).

Asked before coding what should judge the converter, the owner rejected a per-task acceptance script. See the [direction](#direction-set-by-the-owner--25-december-2026). The plan's limits of 3 attempts and 30 minutes were proposed with it and not changed.

Choices made while building, not discussed with the owner: tasks have their own tables beside the rehearsal's, one task is worked on at a time, each attempt is a new conversation that gets the task and what was wrong, a verified commit is kept but not merged, the only task kind is `Code`, and the API has no login but refuses callers from other computers, other host names and requests that are not JSON.

Verified on 26 December 2026 with the stand-in. The build had zero warnings and errors. All 170 tests passed on Windows with disposable PostgreSQL: 168 in one full run, then two rehearsal tests after their event receipt counts were narrowed to their own handler, since `CandidateChecked` now has two. The README commands ran in Windows PowerShell 5.1 against a built controller: the first commit failed the check, the second passed, Russian text arrived intact and the source was untouched.

**Live C# proof on Windows, 26 December 2026.** With the owner's approval, the factory ran [KBD-01](KBD-01-CSharp.md) via HTTP using the local PostgreSQL database and Claude Haiku 5.5 on subscription. The controller applied two pending migrations. One attempt produced `4ced0cd`. The factory and a separate checkout each passed 190 tests. All 24 distinct public examples matched the CLI bytes. A separate probe raised an open question about punctuation distance across emoji. The local base stayed unchanged.

**Live Python proof on Windows, 26 December 2026.** The owner approved the second run. [Python](KBD-01-Python.md) produced `65ec71d` in one attempt. All 48 tests passed, including one metadata test added because empty discovery exits with code 5. Both CLIs passed all 24 distinct public examples. The extra emoji probe confirmed the implementations measure punctuation distance differently.

The Python task reached `Done` after [manual redelivery](KBD-01-Python.md#why-the-task-needed-recovery) of one missed verification event. The likely cause is two controller versions consuming the same outbox. The task handler validated the original report. The temporary controller was stopped after verification. The older service was left running.

Neither live run exercised repair, exhausted subscription, inconclusive verification or timeout. Step 3 was tested on Windows. No OS-specific factory code changed.

## Missing handler receipts · 26 December 2026

The first fix compared receipts against retained messages on every poll. The [per-handler upgrade](architecture.md#step-4-delivery-behavior) does that comparison once. A trigger now adds one pending row for each handler when an event is published. A new handler needs a route in a migration and receives later messages only unless explicitly backfilled.

The owner committed the first implementation as `eb8de79`. A clean clone of that commit passed 176 of 177 tests on Windows with disposable PostgreSQL, the delivery and upgrade tests included. A C# project check left its temporary copy behind once. Its group of 12 passed on rerun.

After Step 4 landed in `bf17abe`, the dispatcher was changed to isolate a failed acknowledgement so the next handler can still run in the same poll. The stored Inbox receipt prevents a repeat of the first handler's changes on retry. The migration is unchanged.

The [regressions](../README.md#check-event-delivery) confirmed that PostgreSQL chose the pending index for the page query with 10,000 completed deliveries. An idle poll finished with both Inbox and Outbox locked. The old-controller scenario reached `Done` with one agent run and one verification report. The upgrade recovered the missing handler while preserving committed receipts.

Verified on Windows after Step 4. The Release build had zero warnings and errors. Offline, 52 passed and 133 database cases were skipped. With disposable PostgreSQL, all 61 selected tests passed across messaging (13), architecture (10) and workflow (38, including all 16 factory task cases). These runs overlap. The full database suite and live model were not rerun for this fix.

## Plan Step 4 · setup agent · 26 December 2026

A [setup task](../README.md#let-an-agent-draft-the-commands) has an agent draft a project's commands, runs them on the unchanged project and saves them only after the owner approves. See the [design](architecture.md#step-4-of-the-plan-the-setup-agent).

**Decided by the owner:** if the project has problems, work must not start. A failing check blocks setup and waits for the owner, who fixes the project and retries, or drops the check with the separate `DropFailing` answer. The owner first chose to leave failing checks out, then reversed that after a concrete example of a lint error.

**Also decided by the owner:** during setup every failing command comes to the owner, even one the agent called passing, so the agent's own mistakes need a `Reject`. Returning it to the agent first would let the agent drop the check from its own list. In a coding task, a check that passed before the agent and fails after it goes back to the agent, as built in Step 3.

Choices made while building, not discussed with the owner: setup is a task kind rather than something registration starts, the draft is a committed `factory-setup.json`, approval can only accept or reject with a comment, a rejection grants its own attempt, and a project with no checks gets no coding task.

Verified on 26 December 2026 on Windows with the stand-in. The build had zero warnings and errors. Without a database 52 tests passed and 132 were skipped. With disposable PostgreSQL the final run passed all 184, the seven setup tests included. One test is intermittent: a C# project check left its temporary copy behind in three of four full runs, the first of them before these changes. The verdicts were right and the cause is unknown. Linux was not run.

**Live run on Windows, 26 December 2026.** With the owner's approval, Claude Code 2.1.327 on Haiku 5.5, subscription billing, set up a synthetic TypeScript project kept outside this repository. Its two tests passed and ESLint reported one unused constant. The local factory database took two migrations.

One attempt finished in under a minute at an estimated 0.0083 USD, 136,304 input and 3,999 output tokens. Its only commit, `1e1fcfb`, added `factory-setup.json` with `npm ci`, `npm test` as passing and `npm run lint` as failing with the reason. It left the code alone, noted that the unused `tax` constant may be a real bug, and listed no type check because it did not run. The factory ran the commands on base `5612b95`, confirmed the failure, saved nothing and asked with a `Failing` question (task `01a2b2a0-4dd1-7c08-a9a6-33390d39f751`). The source repository did not change.

With the owner's approval the unused line was then deleted and committed in that project, and the question answered `Retry`. No model ran. All three commands passed on `2b22818` and the factory asked with an `Approval` question. The prompt still showed the agent's notes from the first draft, which say lint fails.

Fixed afterwards: when the factory checks a newer commit than the one the agent worked on, its notes and reasons are labelled as being about the older commit. The build had zero warnings and errors and the 16 factory task tests passed; the full suite was not run again.

The owner then approved, and the project's second settings version holds `npm ci`, `npm test` and `npm run lint`. The question had been written before the label fix.

With a new go-ahead, a coding task then asked for a `totalWithTax` function with a test. The factory passed all three approved commands on base `2b22818`, started one Haiku agent with no setup agent, and passed them again on its commit `164ca03`: one function and two tests. It took one attempt at an estimated 0.0031 USD, 102,316 input and 1,552 output tokens (task `01a2b2b6-92f2-7c0d-872c-4552ff6622f8`). The source repository did not change.

That completes Step 4's live proof, on a small synthetic project with npm only.

## Plan Step 5 · holdout tests · 26 December 2026

The [implementation](architecture.md#step-5-of-the-plan-holdout-tests) follows the proposal for a separate drafting agent and owner approval. Implementation choices pending owner feedback include opt-in attachment by `holdoutTaskId`, one suite per public request, a reply in JSON with a script per check and a verbatim public quote as repair feedback. Existing coding tasks still use only their project commands.

The [stand-in proof](../README.md#judge-a-task-with-private-tests) rejected an implementation that passed both visible examples, kept the private case out of repair feedback and evidence, and accepted the repair. A changed suite blocked approval and later paused a check. Restoring the file allowed the same commit to pass without another agent. The Execution and Workflow migrations were exercised on disposable PostgreSQL only.

The [one-command replay](../README.md#replay-kbd-01) on Windows started from an empty Python package. One stand-in drafted a synthetic case with a fresh prefix, the harness approved the fixture, and one coding attempt replayed the Step 3 answer `65ec71d`. Commit `87008ad` passed both project commands and the holdout in 23.28 seconds overall at zero model cost. Replay removes its data after writing a summary.

The second replay passed on `06c4197` in 64.87 seconds with another generated input and zero model cost. The final Windows build had zero warnings and errors. The last disposable PostgreSQL run passed all 34 selected tests, including 10 architecture and 10 holdout cases. The earlier 59-test selection caught two public generated migrations, now internal, and the known intermittent C# checkout cleanup failure. All three passed on rerun. The earlier run also passed the existing task, agent and delivery migration cases. The full suite and Linux were not run.

No live agent, remote action or production isolation test. Local agents, checks and the controller still share an identity. A paid run needs a fresh go-ahead. The separate drafting agent's ability to write useful, runnable checks remains unproven with a live model.

## Plan Step 6 · Second provider · 26 December 2026

[Choose Codex or Claude Code](../README.md#give-an-agent-a-task) through project settings. The [adapter](architecture.md#step-6-of-the-plan--second-provider) checkpoints replies independently of successful completion. The agent and optional model can be changed through a version-checked project edit. A task records the actual agent on each attempt. No schema change.

Implementation choices pending feedback include using the default file login for Codex, requiring a signed-out CLI plus an explicit key for API billing, and comparing providers sequentially on one project. Claude Code remains the default. Codex reports token counts but no dollar estimate. The local user can still read other tasks and private checks.

[Offline KBD-01](../README.md#replay-kbd-01) used the same saved Step 3 answer, base, commands, approved synthetic suite and limits with both CLI formats. The stand-ins passed on commits `2e342f4` and `0aba090` in one attempt each, 31.28 seconds total. Their token numbers are synthetic.

Windows built with no warnings or errors. All 45 selected tests passed against disposable PostgreSQL, including architecture, agent runs and factory tasks. Both scripted authors failed the same holdout and repaired it. The first Linux Docker run disconnected with an unexpected EOF. With the same image and an 800 MB container limit all 16 selected agent, architecture and comparison tests passed. No live Linux provider was used.

The owner authorized a live subscription comparison on the synthetic Python task. Both CLI logins reported subscriptions. Claude Haiku produced a 13-check draft on the first run. The owner then asked to leave task `01a2b2eb-3951-773a-b431-6b8340e6e8e0` pending and finish Step 7 verification. The temporary controller was stopped without submitting an answer. Neither live coding run started. Keep the scripts and transcripts out of Git.

## Plan Step 7 · Review · 26 December 2026

The owner asked to commit Step 6 and proceed to Step 7. Commit `01d8750` contains the provider work. [Review](architecture.md#step-7-of-the-plan--review) follows the plan for fresh context, blocking comments and human resolution. Review is opt-in. The project names a second provider and can allow a different model on the author's provider if the first reviewer cannot run. These settings, the JSON reply format and manual retry after an invalid review are implementation choices pending feedback.

[Paired KBD-01 replay with review](../README.md#review-a-checked-commit) took 45.97 seconds on Windows. The Codex stand-in accepted `5868ec4` from the Claude stand-in. The roles reversed for `c15ae14`. Both ran the same saved Python implementation, with one approved fixture and two successful project commands. This proves routing and SHA binding. Whether a live reviewer catches the planted change is unproven. No paid Step 7 call was made.

## Plan Step 7.5 · Local integration · 26 December 2026

The owner asked to build Step 7.5 and to leave Step 7 as it is, although it may not be fully tested. An accepted coding task now [merges onto `factory/work-in-progress`](../README.md#take-the-accepted-work) before it is `Done`, and the next task starts from there. See the [design](architecture.md#step-75-of-the-plan--automatic-internal-merges). One Workflow migration.

Choices made while building, not discussed with the owner: a `Merge` stage, a controller merge recorded as an attempt that does not count towards the limit, a conflict that does count, your base merged into the start of the next task, setup tasks reading the base only, and no cancel while a merge is running.

Verified on Windows on 26 December 2026 with the stand-in and disposable PostgreSQL. The build had zero warnings and errors. The suite has 215 tests. In three sequential parts, 213 passed and two failed. One failure was a comparison test that expected two authors to start from the same commit, which now needs the branch removed between them, as the replay script does too. The other was `Review_resumes_after_restart_without_another_reviewer`: it stops the controller after the reviewer's input file appears, which is just before the run is recorded, so the run can be lost and the fallback reviews. Both passed on rerun. The race is in the Step 7 test and was left. Offline, 61 passed and 154 were skipped. The [KBD-01 replay](../README.md#replay-kbd-01) passed with both providers and review. The eight new tests caught one defect before this: with the base and the branch diverged, the merge step repeated without end.

Not shown: a real model resolving a conflict or repairing a merged commit, a remote repository, a large repository or Linux. No OS-specific code changed. No model was called.

## Step 7 verification after local integration · 26 December 2026

The [review tests](../tests/Factory.WorkflowTests/FactoryTaskTests.Review.cs) now wait for Execution to report `Running` for the recorded reviewer ID before restarting the controller or cancelling. The old file check could interrupt launch before the process identity was saved. No production behavior changed.

Before Step 7.5, all seven review scenarios passed on rerun after correcting two tests to expect HTTP 409 for conflicting answers. The focused run passed 22 checks including architecture and validation. The separate offline suite passed 61 and skipped 146.

On top of `fe08bd9`, Windows built without warnings or errors. Nine distinct cases passed with disposable PostgreSQL. The seven review scenarios and paired holdout repair ran together. The changed-merge approval test ran separately with a second pass of restart and cancellation. The [paired replay](../README.md#review-a-checked-commit) took 46.97 seconds. The Codex stand-in accepted `fce2a49` and the Claude stand-in accepted `3501f92`, each at the exact checked SHA. The full database suite and Linux were not rerun for this test-only change.

Run the test harness and replay sequentially on this machine. Overlapping disposable clusters exhausted memory. A retry that redirected output inside the same PowerShell process stalled at cluster startup. The successful commands used separate `pwsh -NoProfile -File` invocations. The temporary clusters were stopped and removed. The live private suite remains pending.

## Plan Step 8 · Control panel · 27 December 2026

The [control panel](../README.md#open-factory-control-room) runs inside the local API. Build the React client first, then the solution. The [design](architecture.md#step-8-of-the-plan--control-panel) uses polling, reads activity without following the process and shows evidence per attempt. It includes controller merges, fallback reviews and the distinction between incomplete and zero estimates.

Implementation choice pending feedback: the panel defaults to asking for approval of a coding task before local merge. A caller can opt out. Existing tasks and API requests without `requireApproval` keep automatic merging. A Workflow migration adds the flag. The panel serves only local callers. It has no login or protection from other processes running as the same user.

Windows browser rehearsal using `-Panel` on disposable PostgreSQL, 26–27 December. Registered the Python skeleton, requested and inspected a single synthetic check, approved the fixture, then attached it to a coding task. Both project checks passed on baseline `0cb96765` and commit `44b33185`. The latter also passed the synthetic private check. The Claude Code stand-in replayed the recorded solution and the Codex stand-in accepted it. Inspected diff, results, review and partial estimate in the browser. Approving the SHA put it on `factory/work-in-progress`. Reload showed Done. Also checked a 390 px viewport and stopped a separate queued task. Closed the browser and stopped the temporary server. No paid calls, persistent database changes or remote work.

Clean npm installation, TypeScript build and .NET build on Windows. The offline suite passed 61 and skipped 157. Two runs against disposable PostgreSQL passed 21 selected tests including 11 architecture checks. The [new cases](../tests/Factory.WorkflowTests/FactoryTaskTests.Panel.cs) covered inspection of a draft, rejection after restart, stale decisions, evidence tampering and renewed approval after a controller merge. Also checked valid setup answers, reading a running author's activity, stopping the author and stopping a reviewer. No full database run or Linux run. The change uses the existing cross-platform Git and agent adapters.

## Plan Step 9 · Classification · 27 December 2026

The owner chose **local rules by default, with an optional small-model rating per project**. [Model settings](../README.md#choose-models-by-task-rating) are versioned with the agent. Configuring a table selects a model and reasoning effort for each author launch. The single-model path remains available. Every two failed verdicts raise the next attempt's rating by one level up to High. The [workflow](architecture.md#step-9-of-the-plan--classification) records the classifier run separately from the author budget. One Workflow migration adds nullable classification, selection and review reasons.

Implementation choices pending feedback include English patterns and request length for local ratings, Medium for setup and holdout drafts, and using the Low entry for a model suggestion after a passing baseline. An invalid classifier reply retains the local rating and requires review. The Step 8 browser checkbox now allows an explicit additional approval request. By default risk findings, disagreements and limits decide when to ask. Automatic checks of changed paths and patch content can miss risks. Require approval for sensitive work. Planning will supply explicit task types and criteria in later steps.

The [offline browser rehearsal](../README.md#open-factory-control-room) used the saved KBD-01 answer, an updated model table with model assistance enabled, one synthetic private check and explicit owner approval. The scripted classifier suggested Low, the Claude Code stand-in used the small model with low effort, and the Codex stand-in accepted commit `565a6bb6`. Both project commands passed on `23f780c9` and the candidate. The private check passed. The cost view separated classification, author and reviewer usage, and marked the estimate as partial. Approval put that SHA on the disposable integration branch. The browser and temporary controller were stopped. No live model or permanent database was used.

Windows verification passed the TypeScript panel build and .NET solution build. Two disposable PostgreSQL runs passed 21 distinct tests, with two cases repeated after the final risk pattern changes. The [seven classification scenarios](../tests/Factory.WorkflowTests/FactoryTaskTests.Classification.cs) cover both CLI argument sets, a versioned table edit, escalation after two failures, classifier restart, a failed baseline, invalid replies, overrides, plans and a login edit hidden behind a typo request. Review fallback and fresh approval for a combined commit passed too. The full database suite and Linux were not run. No OS-specific code changed. Live model selection quality and support for each model and effort pairing remain unverified.

## Plan Step 10 · Planning · 27 December 2026

The [planning flow](../README.md#plan-a-new-project) takes a description, statement of work and stack. Implementation choices include an optional fixed brief at registration, an explicit start after registration and a single planning sequence per project. A registered brief requires a reviewer. Projects without one retain their manual workflow. The agent selected for High work acts as architect. Planning uses no classifier or project setup and needs an initial Git commit. Existing JSON settings and string task kinds support this without a migration.

The [two document checks](architecture.md#step-10-of-the-plan--planning) read committed Git objects. The reviewer and owner judge meaning and feasibility. Rejection needs a comment. A new commit needs its own checks and review. Marking the specification Done queues its task list atomically. The task list must preserve the approved specification. Both approvals are required before the controller accepts coding requests for that project. The listed tasks are still data in `factory-tasks.json`.

Windows verification passed the TypeScript panel build, the .NET solution build and 21 focused tests on the final run with disposable PostgreSQL. The [four planning scenarios](../tests/Factory.WorkflowTests/FactoryTaskTests.Planning.cs) cover rejection of both documents, a restart, stale answers, duplicate starts, cancellation, missing coverage, cycles, unrelated edits and a combined SHA requiring fresh review. The other cases cover architecture, validation, classification and AI review. No OS-specific code changed. The full database suite and Linux were not run.

In the offline browser rehearsal the KBD-01 specification went from `96df4719` to `25169949` after requesting preservation of spaces. The list went from `6e836540` to `4a7771eb` after requesting mixed input tests. The 390 px view showed both documents. No coding task appeared until explicitly requested. The recorded Python answer started on `4a7771eb`. Both project commands, the disposable synthetic private check and scripted Codex review passed. Approval merged `7bf8ba8a` locally. The browser, controller and disposable cluster were closed. No paid providers or permanent database were used. This confirms workflow behavior only. The stand-ins use fixed example documents and cannot demonstrate live planning or reviewer quality.

## Plan Step 11 · Building the plan · 27 December 2026

The owner chose to run each private check when all tasks covering its criterion have merged or are under test, then repeat the full suite on the combined project. [Create tasks](../README.md#build-the-approved-plan) reads both documents from the approved list SHA. A Workflow migration adds the plan metadata and unique key per project. The explicit start lets the owner choose when to begin private drafting. Approving that draft releases the skeleton. The first task proposes commands if needed. The controller asks before running them and saves them on merge approval.

The [implementation](architecture.md#step-11-of-the-plan--building-the-plan) orders contributors to a shared criterion by list order. High risk and missing private coverage require owner review alongside the usual fixed rules. Scope is limited in prompts. The plan files remain in Git. Stopping a generated prerequisite blocks dependent work permanently.

Before Steps 12 and 13, Windows passed 20 focused tests with disposable PostgreSQL after the architecture test caught a generated public migration and it was made internal. [The counter cases](../tests/Factory.WorkflowTests/FactoryTaskTests.BuildPlan.cs) exercised concurrent creation, restart, separate command and merge approvals, shared criteria and uncovered work. A separate task regressed the counter while the final decision was pending. The stale approval triggered fresh checks, the suite failed and a repair needed a new approval.

After Steps 12 and 13 the owner asked to continue verification. In the [offline panel](../README.md#try-the-tally-counter-offline), approved specification `6426b77b` and list `2c7b43fb` produced three coding tasks. The skeleton waited for approval of two disposable private checks, then its commands and merge. Count merged automatically. Clear required approval for high risk. The final review showed both project commands and both private checks passing on `78bff82d`. At a 390 px viewport the committed app displayed 0, 1, 2 and 0 after two Add clicks and Reset. The KBD-01 replay passed both Python commands and a disposable synthetic private check on `21c88911`. Closed the browser and stopped the temporary server and cluster. These are scripted proofs. The live Step 6 draft remains pending.

## Plan Step 12 · Production container · 27 December 2026

The factory [runs in Docker](../README.md#run-the-factory-in-docker) with a Linux user for each task and check. The [design notes](architecture.md#step-12-of-the-plan--production-container) say who can read what. Choices made while building, open to change: the API asks for a password and accepts any user name, the panel is published on this computer at port 5081, the container uses the existing PostgreSQL with a database of its own, Codex works there with an API key only, and the old rehearsals refuse to start there.

Verified with the stand-in. The Windows build had zero warnings and errors and all 231 tests passed with disposable PostgreSQL 14. The [container proof](../tests/container-proof.mjs) passed on the final code. A caller without the password was refused, an agent was refused all 13 places it tried, and after the container was replaced the same attempt resumed and committed the file it had left uncommitted. No process of a task or check user was left.

The full Linux suite passed 229 of 231 with PostgreSQL 16. One failure came from the test image, which left out the `appsettings.json` that limits host names. The image now includes it. In the other, a lost-registration repair test found no completed run. That test then passed five times in a row, and the cause is unknown. The full Linux suite was not repeated after these fixes.

Not shown: a real model in the container, the owner's PostgreSQL reached from Docker, or a repository that needs a login. A Windows build ran out of memory while the Docker VM held several gigabytes of file cache. Dropping that cache fixed it.

## Plan Step 13 · Delivery · 27 December 2026

The controller [publishes accepted work](../README.md#publish-accepted-work-to-github) as one pull request and moves the target branch only to the approved commit. The [design notes](architecture.md#step-13-of-the-plan--delivery) cover the steps, recovery and credentials. Choices made while building, open to change: GitHub only, through `gh`. A planned stage asks twice, at its final check and again before the merge. A repository must be registered with its GitHub address, and no API route changes it later. A merge made on GitHub by squash or rebase leaves the integration branch different from the target.

Verified offline, with a local bare repository as GitHub and a stand-in for `gh`. The [publishing tests](../tests/Factory.WorkflowTests/FactoryTaskTests.Publishing.cs) cover a second commit needing fresh approval, a moved target, a failed combination, a closed pull request, a restart and a refused merge. The [container proof](../tests/container-proof.mjs) passed with publishing, and no agent saw the GitHub token. A browser rehearsal went from a finished task through approval to the moved branch. The full Linux suite passed 236 of 238. The two failures were in the older CLI rehearsal, where a run was not recorded as completed. Both then passed five times in a row, and the cause is unknown. The full Windows suite with disposable PostgreSQL passed 237 of 238. The C# project check gave both expected verdicts and left a temporary copy behind. It then passed three times in a row, and the cause is unknown.

Not shown: any contact with the real GitHub or the real `gh`, its branch protection, or whether it marks the pull request merged.

## Steps 11 and 13 · Approval before publication · 27 December 2026

The owner requires approval of the [whole plan](../README.md#build-the-approved-plan) before even opening a pull request. A project with a brief needs FinalCheck Done before the factory accepts a publish request. Passing checks alone is insufficient. A worker finding an earlier active publication for an unfinished plan stops it before contacting GitHub. Once the owner approves the local result, publishing and moving the target branch still need separate decisions. Manual projects keep the Step 13 behavior.

On Windows the TypeScript panel and .NET solution built successfully. All 19 focused tests passed with disposable PostgreSQL. [The counter test](../tests/Factory.WorkflowTests/FactoryTaskTests.BuildPlan.cs) rejected early publication before task creation, after the skeleton, at final review and after a regression. The worker retired an old permission on restart. After local approval a separate publication ran the private checks and delivered the approved SHA to the local GitHub stand-in. The other cases included shared criteria, manual publication, architecture and validation. In the browser, simulated API responses confirmed that Publish stayed disabled for pending and cancelled plans, became available after approval and remained available for a manual project. The browser and test cluster were closed. No paid calls, real GitHub operations or permanent database changes. No OS-specific changes. The full database suite and Linux were not rerun for this follow-up.

```powershell
npm --prefix src/Factory.Panel run build
dotnet build Factory.slnx
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter "FullyQualifiedName~FactoryTaskTests.BuildPlan_|FullyQualifiedName~ArchitectureTests|FullyQualifiedName~ValidationTests|FullyQualifiedName~Publishing_keeps_one_pull_request|FullyQualifiedName~Publishing_is_refused"
```

## Plan Step 14 · Several at once · 27 December 2026

[Parallel tasks](../README.md#run-independent-tasks-in-parallel) use durable PostgreSQL admission and a merge queue per project. The [design](architecture.md#step-14-of-the-plan--several-at-once) covers repository locking, restarts and subscription checkpoints. The subscription policies follow the [earlier agreement](#agreed-subscription-quota-policy). Implementation choices open to change include a default of three tasks across the factory, explicit backup author settings, owner confirmation if there is no reset time and opt-in desktop alerts while the panel is open.

A review on 28 December 2026 found defects that the 27 existing step 14 tests did not catch. All are fixed.

- The merge queue did not hold while a combined commit was being checked, so the next task combined with a branch that was about to move. That repeats checks, paid reviews and approvals. A new test fails on the old scheduler.
- A task queued to merge could not be stopped.
- A publication held the project's repository lock during its checks, which stalled other tasks in that project.
- Neither CLI's quota refusal was fully recognized. Codex words it with a typographic apostrophe and Claude Code names session and weekly limits differently. The stand-in had matched the code, not the CLIs. It now uses wording read from the Claude Code 2.1.327 binary and Codex's public source.

**Verified on Windows, 28 December 2026.** All 247 tests passed with disposable PostgreSQL in two sequential runs, and 61 passed with 186 skipped without a database. The panel was exercised in a browser against a controller running the scripted agent: queued work, the queued merge and its Stop button, the reset wait, the quota question, the subscription form and an alert carrying only the number of decisions. The browser's notification permission was stubbed, so no real desktop notification was seen.

**Not proven.** No live model or live quota refusal. The Linux suite and the container proof did not run: the step changes no OS-specific code, but parallel work in the container is untested. The narrower publication lock has no concurrency test of its own.

Choices open to change: a decision, a quota wait or a return to the author gives up the place in the merge queue, so an approval of a combined commit can go stale and be asked again. A publication starts over if work merges during its check. A task that hit a quota keeps requiring subscription billing and an authorized author. Publication checks do not count against the task limit.

## TypeScript etalon and live quota probe · 28 December 2026

The owner chose TypeScript as the third etalon language, approved paid runs for it and said the emoji distance case does not matter. [One script](../README.md#replay-kbd-01) now builds KBD-01 from an empty Python, C# or TypeScript project. Python and C# replayed offline with their saved answers. The [live TypeScript run](KBD-01-TypeScript.md) passed private tests and a Codex review.

- The private test drafter wrote two wrong expected values in its first draft. Reading the scripts before approval is a real safeguard, not a formality.
- The other provider's review found a case that the private tests did not cover.
- The first live AI reviews ran, in both directions.
- The owner reported that Codex was out of limits. Two probes through the factory, on the default model and `gpt-6.3-astra`, succeeded, as did both reviews. A live quota refusal is therefore still unproven. Project `quota-probe-2026-12-28` in the local database is ready: give it any small task when Codex shows the limit.
- Read from the code, not observed: if Codex writes and Claude reviews, switching to Claude as backup author leaves the review waiting for Codex, with no other reviewer to choose.

The local database now has the Step 13 and 14 migrations.

## Providers and a default development model · 28 December 2026

**Decided by the owner.** A project chooses Claude Code, Codex or both, and may name a default development model. None by default. The architect still rates complexity and risk, and also accepts or rejects the default with a reason. The rating table then picks the model: the default whatever the rating, unless the architect rejected it. The controller reads model lists from the CLIs at start and saves them, so a new model needs no configuration change. See [how to use it](../README.md#choose-providers-and-a-default-model) and the [design](architecture.md#providers-and-the-default-development-model).

Choices made while building, open to change:

- The table also takes over from the default after two failed checks, even if its row names a weaker model.
- Without a table the default always runs and the architect is not asked.
- The default covers coding tasks only. Effort still comes from the table row. A backup author does not get it.
- With one provider, review is optional except for planning. It needs a named author model and two reviewer models.
- Providers are derived from the author, reviewer and backup, with no separate stored field.
- The task list check is now `task-list/v2`.
- Listing allows Claude Code's nonessential traffic for that one call. Without it the CLI named its three aliases only.

**Verified on Windows.** Both real CLIs gave their lists through the controller on a disposable database: four Claude Code models and nine Codex models. The panel forms saved a project with both providers and one with a single provider, and a task list showed the verdicts, all with the stand-in. A full run with disposable PostgreSQL passed 252 of 253 tests. The failure was `Subscription_stop_and_automatic_switch_apply_only_to_refusals`: the first stand-in run ended as an ordinary failure instead of a quota refusal. It passed seven reruns and the cause is unknown. The model listing environment, the single-provider validation and the panel changed after that run. The provider, architecture and offline tests passed afterwards. Offline 61 passed and 192 were skipped.

**Not proven.** No live model was run, so the quality of an architect's verdict is untested. Linux and the container did not run. The migration `AgentModels` has not reached the local database, and applies when the controller next starts.

## Homework demo · 28 December 2026

The owner chose KBD-01 in TypeScript with a planted defect as the homework scenario, with captions in English (Russian at first, changed after the first recording). [One script](../scripts/Demo-Homework.ps1) performs it and [the storyboard](demo-script.md) lists the scenes. The author of the defect and of the fix is the stand-in, and the script presses the buttons. The defective commit also guts its own tests: without that the project's `npm test` catches the defect before the private tests run.

**Rehearsed on Windows without a window.** 170 seconds with screenshots, after the captions became English and the scripted scrolling slower. The project commands passed on the defect, a private test failed it, the accepted files passed all 13 and were merged. The full database suite passed 243 of 253. Eight failures came with the temporary PostgreSQL going into recovery mode, one with HTTP 500 and one with a Git temporary folder error. All ten passed when rerun alone.

**Found.** The factory keeps [20,000 characters of an agent's reply](../src/Factory.Module.Execution/Features/Agents/AgentRuns.cs). A longer private test draft is cut and fails as `DraftUnusable`. The approved TypeScript suite is longer when indented. Not fixed.

The local database now has the `AgentModels` migration, because the rehearsal started the permanent controller.

## Next session

The owner had the waiting Step 6 private suite stopped on 28 December 2026. The live Claude and Codex comparison never ran. Meet the conditions to be [ready for new projects](plan.md#ready-for-new-projects) before Stage 6. The owner dropped the C# and Python live runs with private tests on 28 December 2026 and will test the factory on a real project. A real planned application and the first internal tool built in production still need proof. Step 15 needs separate approval. Any live trial needs a same-day go-ahead, and so does every push and pull request.
