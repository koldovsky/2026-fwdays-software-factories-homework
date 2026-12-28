# AI software factory: M0 skeleton

This is milestone M0 of [the plan](AI%20software%20factory%20plan.md): a .NET orchestrator, run folders on the `factory/runs` branch, the CLI commands `submit`, `status` and `inspect` (and `verify`), and one Claude Code agent that runs one step in Docker with every event recorded.

M0 is done when a run folder holds a complete event log.

## Layout

```
src/Factory.Orchestrator/     library: store, orchestrator, Docker runner
  Store/                      git wrapper, TargetRepo, RunStore (orphan branch factory/runs)
  Model/                      run.json records, hash chain, verifier
  Agents/                     IAgentRunner, DockerClaudeRunner, AttemptRecorder (events.jsonl), EgressProxy
  Checks/                     deterministic checks: DotnetChecks (stack pack), ProjectGraph, ChangeSet, tool output parsers
  Checks/StackSurvey.cs       what the repository's .NET stack is, read from its files: no model, no container
  Checks/TestPolicy.cs        the one way tests are measured (xUnit + coverlet), the conform spec, the conformance check
  Checks/Coverage.cs          Cobertura reading and changed-line coverage (a report, never a failure)
  Checks/Proof.cs             tests that fail without the change and pass with it
  Checks/Traceability.cs      each acceptance criterion with its tests: proved, tested, failing or untested
  Checks/Audit.cs             NuGet audit: vulnerable packages at head and base, new and fixed
  Checks/CentralPackages.cs   which package versions a Directory.Packages.props change changed
  Checks/RedTests.cs          the test writer's red check, and the kept check that holds the implementation to it
  Specs/                      SpecDocument and AdrDocument: the fixed validators of the spec and ADR gates;
                              AdrIndex: the repository's ADRs, their folder and the next number
  Workspaces/                 per-attempt clone of the target repo, on factory/work/<run-id>
  Security/                   Redactor (principle 6.1)
  defaults/                   what ships with the orchestrator, pinned by hash on every run:
    pipelines/                  the steps of a run
    agents/<role>.json, .md     one role: model, effort, tools, limits, its skills, and a short role prompt
    skills/<name>/SKILL.md      factory skills: the procedures and formats that roles share
    stacks/<name>/              a stack pack: stack.json for the deterministic checks, SKILL.md for the agents
    sandbox/allowlist.txt       the hosts that sandbox containers can reach
src/Factory.Cli/              the `factory` command
tests/Factory.Tests/          unit and end-to-end tests (with a fake agent runner, no Docker)
sandbox/Dockerfile            sandbox image: Claude Code headless, .NET SDK, Python, gitleaks, SonarAnalyzer.CSharp, non-root
sandbox/egress/               egress proxy image: Squid, HTTPS to allowlisted hosts only
```

## Set up

1. Build the solution: `dotnet build Factory.sln`.
2. Start Docker Desktop, then build the sandbox image and the egress proxy image:
   ```
   docker build -t factory-sandbox:cc-2.1.357 sandbox
   docker build -t factory-egress:m1 sandbox/egress
   ```
   The factory makes the sandbox network and starts the proxy itself, at the start of each run.
3. Make a long-lived Claude Code token with `claude setup-token`, and set it in the shell that runs the factory: `$env:CLAUDE_CODE_OAUTH_TOKEN = "<token>"`. The token goes into the container as an environment variable by name only. It never goes into a run folder, and the redactor removes it from every log.

## Use

```
factory submit "Add a CONTRIBUTING.md file" --repo F:\path\to\target-repo
factory approve <run> --repo F:\path\to\target-repo             shows the spec and its hash
factory approve <run> --sha <hash> --repo F:\path\to\target-repo  approves it, and runs the rest
factory reject <run> --reason "<what to change>" --repo F:\path\to\target-repo
factory cancel <run> --repo F:\path\to\target-repo
factory submit --spec spec.md --repo F:\path\to\target-repo      your own spec: no spec writer, no wait
factory status --repo F:\path\to\target-repo
factory inspect <run-id or prefix> --repo F:\path\to\target-repo
factory verify <run-id or prefix> --repo F:\path\to\target-repo
factory check <run-id or prefix> --repo F:\path\to\target-repo
factory check --head <branch> [--base <commit>] --repo F:\path\to\target-repo
factory survey [--base <commit>] --repo F:\path\to\target-repo  the stack survey and its suggestions
factory risk <run-id or prefix> --repo F:\path\to\target-repo   the risk rules' rating of a run's work commit and spec
factory risk --head <commit> [--base <commit>] [--spec <file>] --repo F:\path\to\target-repo
factory conform --repo F:\path\to\target-repo                     a run that adds the packages the test policy needs
factory resume <run> [--wait | --now] [--repin] --repo F:\path\to\target-repo   a paused run, or one whose orchestrator stopped
```

The binary is `src/Factory.Cli/bin/Debug/net10.0/factory.exe`. Or use `dotnet run --project src/Factory.Cli -- <command>`.

`submit`, `approve`, `reject` and `resume` run in the foreground and print progress. Ctrl+C stops the container and marks the run `cancelled`.

## What a run leaves in the target repository

- **`factory/runs`**: an orphan branch with one folder per run. Every state change and every agent turn is a commit (at most one commit every 2 seconds during an attempt, plus one at each state change).

  ```
  runs/<run-id>/
    run.json        state, pins, usage, hash-chained history
    lock.json       owner and lease (heartbeat every 30 s, lease 2 min)
    task.md         the request
    spec.md         the spec: the draft that waits at the gate, then the approved spec
    stack.json      the stack survey of the base commit, with its suggestions
    config/         the run's own copy of its pinned configs: agents/<role>.json and .system.md, stacks/<name>.json
    summary.md      final result
    steps/01-implement/attempt-1/
      agent-input/  prompt.md, system.md (what the agent got)
      agent-output/ patch.diff (redacted), result.md (the agent's final text)
      events.jsonl  every stream-json event, redacted, with seq and receive time
      stdout.log    non-JSON stdout; stderr.log
      process.json  command, exit code, timings, versions, stop reason
  ```

- **`factory/work/<run-id>`**: a normal branch from the base commit with the agent's change. Nothing is pushed.
- **`.git/factory/`**: local working folders: the worktree of `factory/runs`, and short-lived workspace clones. They live inside `.git`, so they never show in the code's working tree.

## Deterministic checks (M1)

After the implement step, the `checks` step runs the .NET stack pack (`defaults/stacks/dotnet/stack.json`) on the work commit. The orchestrator runs it, not an agent: each check is one fresh sandbox container with no credentials, and the verdict comes from exit codes and tool output only (principle 3.1). The checks run in this order, and the first one that fails stops the gate (principle 3.2):

| Check | What fails it |
| --- | --- |
| conformance | A test project that the change made break the test policy (see Test policy). Reads project files only, no container |
| guard | A change that weakens the other checks (see Guard). Reads the diff only, no container, about a second. Also runs on the test writer's commit |
| adr | Only after an accepted ADR: a step changed or deleted the ADR file, or an earlier ADR that it marked as superseded (see Architecture decisions). Reads git only, no container |
| restore | A project that cannot restore. Only this check and audit get the egress proxy, for NuGet |
| audit | A known vulnerability (NuGet audit, GitHub advisory database) in a package that the change adds or keeps at a vulnerable version, which the base commit did not have (see Vulnerable packages) |
| format | A `dotnet format` finding (whitespace, style, analyzers, at the repo's own severities) on a line the change added or edited |
| secrets | A gitleaks finding in the new commits, or a change that edits `.gitleaks.toml`, `.gitleaksignore` or adds a `gitleaks:allow` comment |
| build | A project that does not build. The repo's own settings decide which warnings are errors |
| analyzers | A security or bug finding of the extra analyzers (NetAnalyzers, SonarAnalyzer.CSharp) on a line the change added (see Analyzers). Other findings are reported |
| test | A test that fails now and did not fail on the base commit |
| kept | Only after a test-writer step: its files changed, or a red test does not pass (see Tests first) |
| proof | Only with `proof.require`: no test fails without the change (see Proof) |

What the checks cover, and what counts against the change:

- **Affected projects only.** The projects that own a changed file, and every project that references them, found from the `ProjectReference` items. A changed build file outside any project (`Directory.Build.props`, `.editorconfig`, `global.json`) affects every project under its folder. Docs affect none.
- **Compared with the base commit.** When a project fails to restore or build, or has failing tests, the same project runs on the base commit. A project that fails there too is `broken_at_base`: reported, and left out of the later checks. A test that failed on the base commit does not count against the change. The base run happens only when something fails.
- **No network after restore.** Format, secrets, build and test run with `--network none`, because they run code the agent wrote. npm does not retry a download there: a build that calls `npm install` fails at once, not after 70 seconds.
- **Evidence.** `steps/02-checks/attempt-N/checks.json` is the verification report: base and head commits, affected projects, and for each check its state, each project's result and the findings. The logs of each project are next to it, redacted. The hash of `checks.json` is in the run history, so `factory verify` detects an edit.

### Guard

The guard reads only the change: the lines it added, and in settings files also the lines it removed. It fails on:

- **Suppressions** on an added line of C# or VB: `#pragma warning disable` (`#Disable Warning`), `[SuppressMessage]`, `#nullable disable`, `[ExcludeFromCodeCoverage]`. A line that only mentions one in a comment does not count, and neither does `#pragma warning restore`.
- **Skipped tests**: `Skip =` on `[Fact]`, `[Theory]` and the like, `[Ignore]`, `Assert.Skip(…)`, `Skip.If(…)`.
- **Looser analyzer settings** in `.editorconfig` and `.globalconfig`: a severity set to `none`, `silent` or `suggestion` (also as `value:severity`), a rule lowered from `error` to `warning`, `generated_code = true`, or a removed `warning` or `error` setting.
- **Looser build settings** in project, `.props` and `.targets` files: `NoWarn` (also as an attribute on a package), `WarningsNotAsErrors`, `TreatWarningsAsErrors` false, analyzers turned off, `AnalysisLevel` none or `AnalysisMode` minimum, `Nullable` disable, a low `WarningLevel`, or a removed strict setting or analyzer package. A changed value is judged by the new value, so a version bump of an analyzer package is not a finding.
- **A deleted** `.editorconfig`, `.globalconfig`, `.props` or `.targets` file.

A new project file may repeat a line that an untouched project file of the repository already has: it follows the repository, as a new project that copies its siblings does. An existing project may not add the same line.

Every finding tells the agent to fix the cause, or, when the repository's rules leave no other way, to change nothing and ask (see Fixer questions). An answer with `--allow <file>` allows the guard's findings in that file; the report lists them as "allowed by the human".

### Analyzers

The analyzers check runs after the build. The projects that own a changed C# or VB file build once more, with no network:

- **The SDK's analyzers** (NetAnalyzers) at the stack pack's `analysisLevel` and `analysisMode` (default `latest`, `Recommended`), and **SonarAnalyzer.CSharp** from the sandbox image (pinned in `sandbox/Dockerfile`), unless the project references Sonar already.
- They come in through an import that the check writes to its own output folder and passes as `CustomAfterMicrosoftCommonTargets`. Nothing is added to the repository. Global properties keep warnings as warnings in this build only, so the repository's `TreatWarningsAsErrors` still decides the build check.
- Each project writes a SARIF log. Compiler (`CS`) and style (`IDE`) results are left out, because the build and format checks judge them at the repository's own severities. Naming rules are left out too: naming is the repository's choice (`ignoreCategories`, `ignoreRules`).
- Only results on the lines the change added count. A rule whose category is `Security`, `Bug` or `Vulnerability` (Sonar's categories are a severity and a type, such as `Major Bug`) fails the check, and the fixer gets it. The others, such as code smells and Sonar's security hotspots, are reported in `checks.json`, which the reviewer reads.
- On the HealthChecks repository it takes 15–20 seconds after the build. An image without Sonar (`factory-sandbox:m1`) runs only the SDK's analyzers, and the report says so.

SonarAnalyzer.CSharp is under the Sonar Source-Available License v1.0, which allows this use and forbids offering a product that competes with SonarQube. Set `"sonar": false` in the stack pack to run without it.

`factory check` runs the same checks on a run's work commit, or on any branch, without changing a run. Its evidence goes to `%LOCALAPPDATA%\factory\checks`. Use it to try the stack pack on a repository.

### The fixer

When the checks fail, the fixer gets them. It runs as a new attempt of the implement step, so its commit and its events sit next to the implementer's, and then the checks run again. The pipeline sets how often (`"fix": { "agent": "fixer", "attempts": 2 }`). After the last fix the run fails, and its outcome names the check that still fails.

The fixer starts in a fresh context (principle 2.4). Its prompt holds the task, the failed checks with their failed projects and the findings that the change caused, and where to find the change (`git diff <base> HEAD`). The full `checks.json` and the logs are in `/factory/input/checks`, read-only. It does not get the implementer's transcript or summary. A fix that changes nothing fails the run at once, because the same commit gives the same check results, unless the fixer asks the human (below).

### Fixer questions: the fix gate

Sometimes no change that the fixer's rules allow can fix the checks. Something a human fixed conflicts with the repository: in run 09e4 the approved spec named a public constant `MeterName`, and the repository's `.editorconfig` requires `METER_NAME`. The locked tests used the spec's name. The fixer must not suppress the finding or change locked tests, so it changes nothing, and it writes its options under "Open questions".

When a fix changes nothing and its summary has open questions (not "None"), the run does not fail. It waits at the **fix gate**:

- `question.md`, in the fix attempt's folder, holds the failed checks, what the fixer did not do and why, its questions, and the test writer's locked files. Its hash is in `run.json` and in the history (`fix.asked`).
- `factory answer <run>` shows it, with the list of the hidden test files, which `question.md` does not name. `factory answer <run> --sha <hash> "<answer>"` answers it. The answer binds to the hash, like an approval. `--allow <file>` (repeatable) lets the fixer change one of the test writer's locked files, drops a hidden test file (its tests no longer run), or allows the guard's findings in a file.
- The fixer runs once more with a section "The human's answers", and the checks run again. That fix does not count against the step's fixes. Every later fix prompt of the run holds every answer, with its question.
- The kept check allows changes to the allowed files, but their red tests must still run and pass under the same names. A rename passes; a deleted test fails.
- If the fixer asks again, the run waits again. `approve` and `reject` do not apply at this gate; `factory cancel` stops the run.
- A fix that changes nothing and asks nothing still fails the run. Fixes that change code but keep failing still end the run after the last one.

The run summary shows each question and its answer, so a reader sees where the result differs from the approved spec, and why. `factory verify` fails when a question file does not have its recorded hash, when an answer is not in the history, or when it allows a file that the test writer did not lock.

Known limits: a test project with no per-test results (see the stack survey) is judged by exit code only, so earlier failures there cannot be told apart from new ones. A flaky test that fails once counts as a new failure. The guard check catches the usual ways to weaken the checks (suppressions, skipped tests, looser settings); it reads patterns, so a new way around it is for the review step to find.

## Review

After the checks pass, the **reviewer** reads the change: a pipeline step `{ "name": "review", "agent": "reviewer", "review": "checks", "fix": { "agent": "fixer", "attempts": 2 } }`. The checks find what a machine can; the reviewer looks for what they cannot: logic errors, missed cases, behavior that differs from the spec, and risks the tests do not cover.

- **A fresh context (principle 2.4).** The reviewer gets the approved spec (or the request), the accepted ADRs, the whole change as `change.diff`, and the check report with its logs in `/factory/input/checks` (the criteria table, the changed-line coverage, the analyzer findings that did not fail). It does not get the plan, the transcripts or the summaries of the agents that wrote the change.
- **Read-only.** Its tools are Read, Glob and Grep, on Claude Opus 5.6 at high effort. If it changes a file, the run fails.
- **A fixed report format** (skill `factory-code-review`). `Verdict: approve` or `Verdict: changes`, then findings `R-1`, `R-2`, ..., each `blocking` or `minor`, at a file (and line) that exists at the reviewed commit. A blocking finding must have a `Counterexample:`: the input or the scenario where the code goes wrong. A fixed validator checks the structure; an invalid report goes back to the reviewer once with the errors. The attempt keeps the report as `review.md`, and its hash is in `run.json` and in the history (`review.done`).
- **Blocking findings go to the fixer,** as a new attempt of the implement step, with the counterexamples. The fixer checks each one first, because a reviewer can be wrong. Then the checks run again (with their own fixes again), and then the review. At most `attempts` rounds.
- **The review gate.** When blocking findings remain after the last round, or the fixer changes nothing for them, the run waits for you. `review-gate.md` in the folder of that attempt holds the review, why it waits, and what the fixer says. `factory approve <run>` shows it. Then:
  - `factory approve <run> --sha <hash>` accepts the change with those findings. The summary lists them.
  - `factory reject <run> --reason "<note>"` sends the change to the fixer once more, with your note; then the checks and the review run again. That fix does not use a round.
  - `factory cancel <run>` stops the run.
- **Minor findings** never stop the run. The run summary lists the findings of the last review, and each decision at the review gate.

`factory verify` fails when a `review.md` or a `review-gate.md` does not have its recorded hash, when a decision at the review gate is not in the history, or when a fix for a review names no review or rejection of the run.

## Risk

Each run gets a risk level, low, medium or high, and the level decides where the run stops for you. The level has two layers: fixed rules that nothing at run time can lower, and the planner, which can only raise it.

- **Static rules** (`defaults/risk/rules.json`). They ship with the factory, and each run pins them by hash and keeps a copy in `config/risk/`. Only a commit to the factory changes them. A rule names what makes a change risky and its level: paths (migrations, CI and build settings, infrastructure, Git hooks, tool manifests and npm packages, the factory's own settings), patterns on added and removed lines (authentication, cryptography, certificates, TLS, raw SQL; test code is skipped), packages (a new one is high, a version change medium), an accepted ADR, and size (more than 400 changed lines or 15 files). A change gets the highest level of the rules it matches; with no match it is medium.
- **Low is only text.** A change is low only when no rule matches and every changed file is documentation (`*.md`, `docs/**` and the like) or C# whose code is the same token for token, with only comments and the contents of string literals changed (Roslyn parses both versions; a changed `#if` or `#pragma` is code). A typo fix is low; a changed condition is medium.
- **The repository can add, never lower.** `.factory/risk.json` (`{ "rules": [ ... ] }`, same rule format) is read from the base commit only, so the work branch cannot change it. Its rules may be medium or high; a low rule, or one with the id of a factory rule, stops the run before it starts.
- **Two ratings.** After the spec gate, the rules rate the spec (its title, Problem, Scope and Acceptance criteria; the sections that say what does not change are skipped), into `risk/spec.json`. After every passing checks run, they rate the change itself, from the base commit to that commit, into `risk.json` in the checks attempt's folder. The run's level is the higher of the level before coding and the level of the latest change: a change can raise the run above its plan, and nothing lowers it below the plan.
- **The planner** (step `{ "name": "plan", "agent": "planner", "plan": true }`, after the spec gate, before the tests). It reads the spec, the rules' rating and the repository, read-only, and writes `plan.md` (skill `factory-risk-rating`): `Risk: <level>`, then Reasons, Changes and Risks. A fixed validator checks it; an invalid plan goes back once. Its level counts only when it is higher than the rules'. The implementer gets the plan; the test writer, the fixer and the reviewer do not.

What each level does:

| Level | Stops for you | Agents |
| --- | --- | --- |
| low | the spec gate only | the implementer works at one effort level lower |
| medium | the spec gate, and the change gate | as configured |
| high | the spec gate, the plan gate before any test or code, and the change gate | the implementer works at one effort level higher; a second reviewer on another model (`secondOpinion` of the review step, Sonnet 5.6) reads the change after the first one approves, and both must approve |

- **The plan gate.** A high-risk plan waits: `factory approve <run>` shows it with the rules that matched; `--sha` approves it and the test writer starts; `reject --reason` sends it back to the planner.
- **The change gate** (the last step, `{ "name": "approve", "gate": "change" }`). A medium- or high-risk change waits with `change-<n>.md` in the step's folder: the commit, the risk with each rule's evidence, the files changed, the checks, and the review. You approve exactly that commit: `factory approve <run> --sha <commit>`. The factory checks that the work branch still points at it; a later commit needs a new approval. A low-risk change that has a damaged file in its evidence waits here too. `reject --reason` sends the change to the fixer with your note; then the checks, the review and this gate run again. A low-risk change goes on, and the history records why (`change.auto`).
- **No evidence, no approval.** At every gate, `approve` first does what `factory verify` does. When a file that the run recorded (the spec, a check report, a review, an event log) is missing or changed, it approves nothing and lists what is wrong. The message gives the git command that puts the files back from `factory/runs`.
- **The review queue has a limit.** With 3 runs of a repository waiting for you (`maxWaiting` in the pipeline), `submit` starts no new one, also not with `--force`. Decide on a run or cancel it first.
- **Try the rules first.** `factory risk <run>` rates a run's work commit and spec with the current rules; `factory risk --head <commit>` rates any commit, and reads an uncommitted `.factory/risk.json` from the working tree. It changes nothing.

`factory verify` fails when a risk file, `plan.md` or a change gate file does not have its recorded hash, when steps after a high-risk plan ran without the human's approval of that plan, or when a run succeeded through a change gate without an approval of its final work commit and was not low risk.

## How M0 applies the plan

- **State moves on evidence.** An attempt passes only on exit code 0, a final `result` event with `is_error: false`, and no stop reason. The agent's text does not decide it.
- **Limits.** Wall-clock (30 min) and idle (5 min) timeouts, and a high output-token cutoff, per agent config. A limit kills the container.
- **Tool policy.** `--tools` and `--allowedTools` come from the agent config, with `--permission-mode dontAsk`, so anything outside the allowlist is denied without a prompt. `--setting-sources user` ignores the target repo's `.claude` settings and hooks.
- **Isolation.** The agent works in a fresh clone of only the base branch, so it cannot read the run store, other work branches or the hidden tests. The clone uses `--no-local`: a local clone would copy the target repository's whole object store, with the objects of every branch, and `git cat-file` would read them whatever `--single-branch` says. The container runs as a non-root user with all capabilities dropped.
- **Network allowlist (principle 5.1).** Agent containers join `factory-sandbox`, an internal Docker network with no route out. Their only way out is the `factory-egress` proxy, which allows HTTPS to the hosts in `defaults/sandbox/allowlist.txt` (the Claude API, Claude sign-in, NuGet) and denies everything else, including plain HTTP. There is no DNS for outside names in the sandbox, so a tool that ignores `HTTPS_PROXY` reaches nothing. `docker logs factory-egress` shows every allowed and denied request. When the allowlist or the proxy image changes, the next run restarts the proxy.
- **Pins.** `run.json` records the orchestrator version, pipeline and agent config hashes, model and effort, the sandbox image id, the Claude Code version, the sandbox network, the egress proxy image id, the allowlist hash and the base commit.
- **Verify.** `factory verify` checks the hash chain in `run.json`, and checks each `events.jsonl` against the hash the chain recorded when the attempt ended.

## Stack survey

Every run starts with a survey of the repository's .NET stack at the base commit (`stack.json`, hashed into `run.json`). It is plain code with no model and no container, and it takes about a second for a repository of 145 projects. It reads the project files, the `Directory.Build.*` and `Directory.Packages.props` files they inherit, simple imports, and `global.json`. It does not run MSBuild, so a package that only a condition adds can be missed.

It records:

- the SDK that `global.json` asks for, and whether the sandbox SDK satisfies it under the SDK's roll-forward rules;
- whether `dotnet test` runs in VSTest or in Microsoft.Testing.Platform mode;
- for each test project: its framework, its platform, how the checks can get per-test results, and its coverage tool;
- the analyzer packages, `.editorconfig`, and central package versions.

From that it makes **suggestions** for the human: an SDK that the sandbox cannot satisfy (then the checks prove nothing), test projects with no coverage tool, test projects with no per-test results, no `.editorconfig`, no tests. `submit` prints them, and `summary.md` and `inspect` show them. The factory never changes the repository because of a suggestion: adopting one is a change you make, or a task you submit. The spec writer also gets `stack.json`, so it knows the test framework.

`factory survey` prints the survey of any commit without starting a run.

## Test policy

The factory measures tests in one way, so that every repository gives the same evidence: per-test results and coverage from every test project. The policy is in the dotnet stack pack (`stack.json`, `testPolicy`):

| `dotnet test` mode | Each test project needs |
| --- | --- |
| VSTest (the default) | `xunit` or `xunit.v3`, `Microsoft.NET.Test.Sdk`, `xunit.runner.visualstudio`, `coverlet.collector` |
| Microsoft.Testing.Platform (`global.json`) | `xunit.v3`, `coverlet.MTP` |

References inherited from `Directory.Build.props` count. The policy is enforced in three places:

1. **At submit.** The stack survey checks the base commit. A repository that breaks the policy gets no run: `submit` lists each test project and what it lacks, and nothing is created.
2. **`factory conform`.** It starts the run that adds the missing packages. The factory writes the spec from the survey (projects, packages, versions from `testPolicy.versions`, central package versions respected, no code changes), and running the command is your approval, so there is no spec gate. The checks of this run require every fixable project to follow the policy. A project with another test framework (NUnit, MSTest, TUnit, or xUnit v2 in Microsoft.Testing.Platform mode) is out of its scope: moving tests to xUnit is a task of its own.
3. **The conformance check**, the first of the checks. It reads only the project files. It fails a change that makes a test project break the policy, such as a new test project without coverlet, and the fixer gets the finding. A violation that was already on the base commit is only a warning.

`"enforce": "warn"` turns the block and the failure into warnings; `"off"` turns the policy off.

## Changed-line coverage

The test check runs the head commit's tests with coverlet, and reports how many of the lines the change added or edited the tests ran. It is a report: it never fails the checks.

- **How:** VSTest mode adds `--collect "XPlat Code Coverage"` (coverlet.collector); Microsoft.Testing.Platform mode adds `--coverlet --coverlet-output-format cobertura` (coverlet.MTP). Both write Cobertura; the factory merges the files of every affected test project and target framework, and a line counts as run when any of them ran it.
- **What counts:** changed lines of C# and VB files in projects that are not test projects, and only lines coverlet instruments, so a brace, a signature or a comment does not count. The tests themselves do not count.
- **What it shows:** `checks.json` (`coverage`), `factory check` and `summary.md` give the total, each file's count, and the changed lines no test ran, as ranges. A changed file with no data at all is listed apart: no affected test project loads it, or it holds no code. The Cobertura files stay in the evidence folder (`checks/NN-test/*.cobertura.xml`).
- **Limits:** only the test projects that the change affects run, so a test elsewhere that would run the line is not seen. Base-commit test runs collect no coverage. A test project without its mode's coverlet package gives no data (the test policy prevents that).

The test check uses the survey to get per-test results in both modes:

| Mode and framework | How the checks read results |
| --- | --- |
| VSTest | `--logger trx` |
| Microsoft.Testing.Platform, xUnit v3 | `--report-xunit-trx`, xUnit's own reporter |
| Microsoft.Testing.Platform, MSTest, or any project with `Microsoft.Testing.Extensions.TrxReport` | `--report-trx` |
| Microsoft.Testing.Platform, other (for example NUnit without the TRX extension) | exit code only, and the survey suggests the TRX extension |

A test app that refuses the report option anyway runs again without it, and the report gets a warning.

## Spec gate

No code is written before a human approves a spec (plan: "Specs and ADRs"). A short request goes to the spec writer first. It reads the repository with read-only tools (Read, Glob, Grep), and its final message is the spec. It also gets the earlier runs of the repository (`task.md`, `spec.md`, `summary.md`) and the last 50 commits, and names any that look like the same work under "Related work". This is the similar-match duplicate check: it reports, and the human decides.

The orchestrator checks the draft with a fixed validator, with no model: a `# title`, then the sections Problem, Scope, Out of scope, Acceptance criteria, Constraints, Related work and Open questions, in this order and none empty, and acceptance criteria written as `- **AC-1**: <condition>. Expected: <exact result>.` with IDs in order. A draft that fails goes back to the spec writer once, with the errors. A second failure fails the run.

A valid spec goes to `spec.md`, its hash goes into `run.json`, and the run waits in `waiting_for_human`. Nothing runs while it waits, and the lock is released.

- `factory approve <run>` prints the spec, its hash, and the two commands below.
- `factory approve <run> --sha <hash>` approves that spec and runs the rest of the pipeline. The approval names the hash (principle 1.1): a spec that changed after you read it does not match, and `spec.md` edited in the run folder cannot be approved.
- `factory reject <run> --reason "..."` gives the reason and the rejected draft to the spec writer, which writes a new draft. The run waits again, with a new hash.
- `factory cancel <run>` ends a waiting run.
- `factory submit --spec <file>` takes your own spec. The validator checks it before anything starts; submitting it is the approval, so the spec writer does not run.

After approval, the implementer and the fixer get the spec in their prompt and in `/factory/input/spec.md`, in place of the short request. Each decision is in `run.json` (`decisions`) and in the history chain. `factory verify` fails when `spec.md` does not have the recorded hash, or when a step after the gate ran with no approval of that hash.

A run that waits for approval also blocks the same request in the duplicate check, with or without `--force`.

### Architecture decisions

Some requests raise an architecture question: a new dependency, a new project or module boundary, a data or wire format, a public API shape, or a change to a pattern that the repository uses everywhere. The plan says that such a question is decided in an ADR before the spec, so a spec never decides it silently. The spec writer decides whether a request needs one, with the `factory-adr-writing` skill. A bug fix or a new version of a dependency that the project uses already needs none.

- **The draft.** When an ADR is needed, the spec writer's final message is the ADR, with a title that starts with `# ADR:`. The fixed validator checks it, as for a spec: the sections Context, Options considered, Decision, Consequences, Related ADRs and Open questions, in this order and none empty; at least two options, each a `### <name>` with text; and a Decision that starts with `Chosen: <the name of one option>` and gives the reason. `Supersedes NNNN` under Related ADRs must name an ADR that the repository has. The draft goes to `adr.md`, its hash to `run.json` (`adrHash`), and the run waits at the ADR gate.
- **The gate.** `factory approve <run>` shows the ADR when it waits, and `--sha` approves it. `reject` gives the reason to the spec writer, which writes a new ADR, or the spec when the reason says no ADR is needed. Each decision names the ADR's hash, as for the spec.
- **On approval** the orchestrator, not an agent, commits the ADR to the work branch as the first commit: `<folder>/NNNN-<title>.md`, with its number, `Status: Accepted`, the date and the run id. The folder is the repository's ADR folder (a folder named `adr`, `adrs` or `decisions` with `NNNN-*.md` files), else `doc/adr` when the repository has `doc/`, else `docs/adr`. The number is the next one after the repository's ADRs. An ADR that it supersedes gets `Status: Superseded by NNNN` in the same commit. `run.json` records the ADR (`adr`: number, path, commit, and the git blob of each file).
- **Then the spec.** The spec writer runs again, with the accepted ADR in its prompt, and writes the spec within it. A second ADR in the same run is not valid. The spec waits at the spec gate as usual.
- **Every later agent** gets the repository's ADRs in its prompt (path, title, status), with this run's ADR named. The checks hold the work to the ADR: the red check allows the ADR files on the branch, and the `adr` check fails when a later step changed them. An agent that thinks the decision is wrong says so under "Open questions".

`factory verify` also checks `adr.md` against its hash, each ADR decision against the history, and that the ADR on the work branch has an approved draft.

### Pins hold across the wait

A run can wait for days, and the configs that ship with the orchestrator can change in that time. So each run keeps its own copy of what it is pinned to, in `config/`: each agent's config and composed system prompt, and each stack pack's config. Every step runs from that copy, and each file must still give its pinned hash, or the run stops (`factory verify` checks it too). A changed default therefore does not reach a waiting run.

The sandbox cannot be copied. Before `approve` or `reject` continues a run, they compare the sandbox image, the Claude Code version, the egress proxy image and the allowlist with the pins. When one changed, they stop, list the changes, and change nothing. A run from before runs kept a copy also stops when its configs changed. `--repin` continues on the current configs and sandbox, updates the pins, and adds a `pins.changed` entry to the history with each change, old hash and new hash.

## Agents and skills

A role is an orchestrator config, not a Claude Code subagent: each attempt is its own `claude -p` process in its own container, with its own model, effort, tools and evidence folder. That keeps contexts apart (principle 2.4) and leaves a record of each role's work.

A skill is a `SKILL.md`. A role lists its skills in `agents/<role>.json`, and the orchestrator composes the role prompt and those skills into one system prompt. Claude Code gets it with `--append-system-prompt-file`, and the attempt keeps a copy in `agent-input/system.md`. Composed in, every rule of a skill is always in force, and a role gets no skill that it does not list. A skill in `~/.claude/skills` would be loaded only when the model chooses to open it, and Claude Code adds its own built-in skills there.

Each role's config hash covers its config, its role prompt and the text of each of its skills, and `run.json` pins the hash of each skill. A changed skill therefore shows in the pins of every run after it.

| Role | Skills |
| --- | --- |
| implementer | factory-handoff-contract, factory-implement-to-tests, dotnet |
| fixer | factory-handoff-contract, factory-implement-to-tests, dotnet |
| spec-writer | factory-adr-writing, factory-spec-writing |
| test-writer | factory-handoff-contract, factory-test-writing, dotnet |
| holdout-writer | factory-handoff-contract, factory-test-writing, dotnet |
| reviewer | factory-code-review |
| planner | factory-risk-rating, dotnet |

The other roles of the plan (STE editor, reporter) and their skills come with their steps. The two required add-ons, context-mode and the ASD-STE100 skill, are third-party and the same for every role, so they will be installed in the sandbox image at pinned versions. Per-repo overrides in `.factory/agents/` and `.factory/skills/` will be read from the base commit only, never from the work branch, so an agent cannot change its own instructions.

## Duplicate check

Before any work, `submit` compares the request with every run of the repository. It normalises the request first (trimmed, lower case, runs of spaces made one) and compares the hash that each `run.json` records. On a match it starts nothing and lists the earlier runs:

| Earlier run | What `submit` does |
| --- | --- |
| Still running (its lock is live), or waiting for approval | Stops, and points to the run. `--force` does not override this |
| Succeeded | Stops, and points to the work branch. `--force` starts a new run |
| Failed, cancelled, or abandoned | Stops. `--force` starts a new run; resuming a run comes later |

A run started with `--force` records the runs it repeats in `duplicateOf` and in its history. This is the exact match. For the similar match (same work in other words), the spec writer lists related runs and commits in the spec, for the human who approves it. The red check is the "already in the code" check: when the code already does what the spec asks, the test writer's tests pass, and the run stops before the implementer.

## Vulnerable packages

The audit check runs NuGet's own audit, `dotnet list package --vulnerable --include-transitive --format json`, on the restored projects at the head commit. It reads the GitHub advisory database through nuget.org, so it needs the egress proxy, like restore. When the head has a vulnerability, or the change touches project or package files, it audits the base commit too and compares by package and advisory:

- A vulnerability that the base commit did not have **fails** the check. A newer version of a package that keeps the same advisory is not new.
- One that was there before is reported, and does not fail.
- One that the change removes is reported as **fixed**, in `checks.json` (`audit`), `factory check` and `summary.md`.
- When the advisory feed cannot be read, the check passes with a warning: no evidence either way.

A change to `Directory.Packages.props` that only changes package versions affects only the projects under it that reference those packages (and the projects that depend on them). Without transitive pinning, a version there changes nothing else. Any other change to the file still affects every project under it.

On HealthChecks, the base commit has SSH.NET 2023.0.0 with GHSA-q939-rpr3-3284 and GHSA-mggc-4xg6-vcxf (both fixed in 2026.0.0), and Microsoft.Build.Tasks.Git 8.0.0 with GHSA-23fw-v26w-5fgq. SSH.NET 2026.0.x needs System.Buffers 4.6.1; with the repository's 4.5.1 restore fails with NU1605.

## Proof

Coverage says which changed lines the tests ran. It does not say that a test would notice if those lines were wrong. The proof check does: after the tests pass, it runs the affected test projects again on the base commit's code, with the change's test files copied in (every changed file of a test project), and compares each test.

- A test that passes with the change and fails without it **proves** the change. The report names each one with its failure message (`checks.json`, `proof`; `factory check`; `summary.md`).
- A test project that does not build without the change uses what the change adds: the report says "proved by build only".
- When every test passes both ways, the change is **not proved**, even with 100% coverage of the changed lines.
- Production code is the code of non-test projects plus the shared build settings that no project owns: `Directory.Packages.props`, `Directory.Build.props`, other `.props`/`.targets`, `global.json`, `nuget.config`. A package bump changes no code, but the tests load the new package, so a test that checks it can prove it. Only the test projects' files are copied to the base side; the build settings stay as they were.
- A change with no production code (tests or docs only) has nothing to prove.
- It is a report by default. With `"proof": { "require": true }` in the stack pack, a change that is not proved fails the checks, and the fixer is told to add a test that fails without the change.

It costs one more restore, build and test run of the affected test projects (35 s for `HealthChecks.Network.Tests`). On run d317 it found the 4 tests (8 with both target frameworks) that check the new description; the other 3 new tests check behavior that was already there.

### Acceptance criteria and their tests

With an approved spec, the checks link each acceptance criterion to its tests and say how far the evidence goes. No model judges it; it is read from test names:

- A test belongs to a criterion when its name has the criterion's ID: `AC-1`, `AC1` or `AC_1` (not `AC12` for AC-1).
- A criterion that names an existing test in backticks, such as `ApiApprovalTests`, gets that test too.
- **proved**: a linked test passes, and the proof check saw it fail without the change, or its test project does not build without the change (then it cannot pass without it; the table says "does not build"). **tested**: linked tests pass, but none failed without the change; the criterion checks behavior that was already there, or the change is not proved. **failing**: no linked test passes. **untested**: no test is linked.

It is in `checks.json` (`criteria`), `factory check` and `summary.md`. It is a report and fails nothing. Run d317 gives: proved AC-1 AC-3 AC-4 AC-7, tested AC-2 AC-5 AC-6 AC-8 (AC-8 through `ApiApprovalTests`, which the criterion names).

## Tests first

The default pipeline is `spec (gate) → plan → tests → holdout → implement → checks → review → approve (gate)`. In the tests step, the test writer writes the tests of the approved spec, and nothing else. The role that defines "done" is not the role that does the work.

After the test writer, the **red check** runs on its commit (`checks.json` in the attempt folder, with a `red` section):

| Check | Fails when |
| --- | --- |
| scope | A changed file is outside the test projects. The run's accepted ADR files do not count: the human put them on the work branch |
| restore, format, secrets | As in the full checks |
| red | A criterion has no test with its ID in the name, and names no existing test (in backticks) that a test project declares; a test project does not build for a reason other than code that does not exist yet (CS0103, CS0117, CS0246, CS1061 and the like); or no test with a criterion ID fails |

A test project that does not build only because it calls code that the spec adds counts as red. A failed red check goes back to the test writer once, with the findings; a second failure fails the run before the implementer starts. The second attempt's commit replaces the first one on the work branch. The secret scan reads every commit of the branch, so a file that the first attempt left there by mistake would otherwise fail the second one too. The holdout writer's attempts work the same way on their branch. The first attempt's `patch.diff` stays in its folder.

The red record names the test writer's commit, every file it changed (with its git blob), and the tests that fail. The implementer's and the fixer's prompts list them. In the full checks, the **kept** check (after test) fails when one of those files differs from the test writer's commit, or a red test does not pass or did not run. A skipped test does not fail the test check, so this is the check that catches it.

`factory check --head <branch> --spec <file> --red` runs the red check on any branch; `--tests-from <checks.json>` runs the full checks held to a red record. `factory conform` runs skip the tests step: adding test packages has no behavior to test.

### Hidden tests (holdout)

After the test writer, the **holdout writer** writes a second set of tests for the same criteria: other inputs, edge cases and error cases that the spec covers and the visible tests leave out (step `{ "name": "holdout", "agent": "holdout-writer", "red": "dotnet", "holdout": true }`). The implementer, the fixer and the reviewer never see them, so code that only fits the tests it can see does not pass.

- **Their own branch.** The holdout writer works on `factory/holdout/<run-id>`, from the test writer's commit. The work branch never holds that commit, and agent clones (`--no-local`, see Isolation) get no object that the work branch does not reach.
- **Their own red check** (mode `holdout`, against the test writer's commit): as the red check, and the holdout writer may only add new files in test projects, because its files are copied onto every work commit. Only failures in the classes that its files declare count, not the visible tests in the same project.
- **The holdout check**, in the full checks after kept. A workspace of its own: the work commit with the hidden files copied in (from the target repository's objects). It builds and runs the test projects that own them; every hidden test must pass, and each one that failed before the change must have run. A file of the change at a hidden file's path fails the check.
- **What agents learn.** The holdout check's logs and the full results (test names, outcomes, whole messages) go to `steps/NN-checks/holdout-N/holdout.json`, outside the attempt folder that the fixer and the reviewer get. `checks.json` holds only how many hidden tests of each criterion pass, and its findings say only "A hidden test of AC-1 fails: <message>", with the expected and actual values, and no test name or path.
- **A wrong hidden test.** The fixer is told that a hidden test can ask for something the spec rules out: then it changes nothing and asks. At the fix gate, `factory answer <run> --sha <hash> "<answer>" --allow <hidden file>` drops that file: its tests no longer run, and the other hidden files still must pass.

`factory check --head <branch> --base <test writer's commit> --spec <file> --holdout` runs the holdout red check on any branch; `--holdout-from <checks.json>` adds those hidden tests to the full checks. `factory verify` fails when a `holdout.json` does not have the hash that its `checks.json` recorded.

Tried in Docker on a small repository: an implementation that returns the right greeting only for the visible test's name passed restore, build, analyzers, test and kept, and failed the holdout check with "A hidden test of AC-1 fails: Assert.Equal() Failure: Strings differ / Expected: "Hello, Bob!" / Actual: """; the right implementation passed it. No file outside the holdout folder named a hidden test.

Run d317's tests, put alone on its base commit, give: red, 8 tests fail (AC-1, 3, 4, 7 on two target frameworks), AC-8 through the existing `ApiApprovalTests`. With the test file and the fix both in one commit the scope check fails; on code that already has the fix the red check fails, as nothing fails. With the fix, kept passes; with one test marked `Skip`, the test check still passes and kept fails.

## Benchmark

The benchmark answers one question: does a change to a prompt, skill, model or pipeline make the factory better or worse? Its tasks are in `bench/healthchecks`, and four harder ones in `bench/healthchecks-hard` (`--tasks bench/healthchecks-hard`). They are two sets, so that the results of the first set stay comparable. Each task is a folder:

| File | What it is |
| --- | --- |
| `task.json` | the title, why the task is there, the base commit, the library project to grade and its target frameworks. `moreProjects` names more projects to grade. `"expected": "needs_human"` marks a spec that nobody can meet within the repository's rules: there, `solved` means that the factory stopped and asked |
| `spec.md` | the fixed spec that the factory gets |
| `setup.patch` | optional: what the task adds to the base commit first, such as an accepted ADR |
| `grading/*.cs` | the grading tests. They decide if the task is solved, and no agent sees them |
| `solution.patch` | a known good solution, from an earlier run or a hand fix |
| `wrong-*.patch` | plausible wrong solutions |
| `planted.patch` | optional, for `bench planted` only: what each planted patch needs to get past the checks fairly, such as the changes to existing tests that the spec asks for |

The grading tests run in projects of their own (`.bench-grading/`, one for each target framework), outside the repository's test projects and build settings, so nothing that an agent changes there can stop or skip them. They use only the public API that the spec fixes. A test that did not run counts as a failure.

`factory bench check [<task>]... --repo <path>` judges the grading tests themselves, in the sandbox and with no agent: they must fail on the base commit, pass on the solution, and build and fail on each wrong solution. Run it after a change to a task or to the grader. `--jobs` sets how many containers run at the same time (3 by default, each with 2 CPUs and 2 GB).

`factory bench run [<task>]... --repo <path>` runs the factory on the tasks, one after the other. It uses your subscription: each run is a complete factory run. `--config <folder>` takes another copy of the `defaults` folder (agents, skills, pipeline), `--repeat <n>` runs each task n times, and `--wait` waits when the usage limit is reached.

- Each run gets a new repository with only the task's base commit and its history. Your repository does not change.
- The benchmark approves the plan gate and nothing else, and the run records `benchmark` as the approver. The factory allows this only in a repository that the benchmark made; `factory verify` rejects it in any other run.
- The run ends at the change gate. Then the grading tests judge its work commit.

| Result | Meaning |
| --- | --- |
| `solved` | the factory passed the change, and the grading tests pass |
| `falsely_approved` | the factory passed the change, but a grading test fails: the worst result |
| `needs_human` | the run waits for a person, at a fixer question or an unsettled review |
| `failed` | the factory gave up |

A problem of the machine, such as a dead token or a stopped Docker, is an `error` and not a result; two in a row stop the benchmark. `factory bench run --resume <benchmark>` continues after an error, the usage limit or Ctrl+C. The folder `%LOCALAPPDATA%\factory\bench\<benchmark>` has `summary.md`, `bench.json`, the clones with their run stores, and the copy of the config and tasks that the benchmark uses to its end.

`factory bench planted [<task>]... --repo <path>` tests the checks and the reviewers instead of the implementer. It puts each `wrong-*.patch`, and each `solution.patch`, in the implementer's place, and the real checks and reviewers judge it (pipeline `planted`). Only the reviewers are agents, so it costs much less than `bench run`.

- A wrong change is `caught`, with the layer that stopped it (a check, the reviewer, the second reviewer), or `missed`. A good change `passed`, or it is a `false_alarm`.
- The first layer that stops a change ends its run, so the summary also shows what would pass without the reviewers.
- Read the reasons in the summary: a wrong change can be stopped for a wrong reason.
- The reviewer is told that the change leaves out its new tests on purpose. The visible and the hidden tests of a normal run take no part, because no agent wrote any.
- The planner takes no part either, so the second reviewer reads only the changes that the static rules rate high.

`factory bench compare <A> <B>` puts two benchmarks side by side: solved, falsely approved, needs a human, fixes, cost and time. It names the config files that differ, and warns when the sandbox or Claude Code differs too. It refuses two benchmarks with different versions of the tasks. It also says how sure the result is: 5 of 5 solved still fits a true share of 57%, so use `--repeat 3` or more before a decision. To see what chance alone does, compare two benchmarks of the same config.

## Usage limit and resume

The factory runs on your Claude subscription, so a run can reach its usage limit. It then pauses; it does not fail.

- **How it knows.** From the stream, not from the agent's words: a `rate_limit_event` with status `rejected`, a retry that waits for the limit to reset (`api_retry` with `resets_at`), an assistant message with the error `rate_limit` or `billing_error`, or a result with `api_error_status` 429. A short rate limit that Claude Code retries by itself does not count.
- **What it does.** Claude Code would wait for the reset, for hours. The factory stops the attempt at once, keeps what the agent changed so far on the work branch, and marks the attempt and the run `paused_quota`, with the reset time when Claude Code gave one (`pausedUntil`). The lock is released. `status` shows the time and the command.
- **`factory resume <run>`.** It checks the pins as `approve` does (`--repin` takes the current ones), and runs the stopped step again as a new attempt. The new attempt starts from the work so far, and its prompt says so. Before the reset time, `resume` refuses and says when; `--now` tries at once, and `--wait` sleeps until a minute after the reset and then resumes.
- **A stopped fixer** sends the run back to its checks step: the checks run on the work so far, and the fixer goes on with the fixes it has left. A paused fix attempt does not use up a fix.
- **Takeover.** A run whose orchestrator stopped (killed, crash, power) keeps the state `running` and a lease that expires after 2 minutes. `resume` takes it over when the lease has expired: it removes the run's agent containers that are still there, marks the attempt that was running `abandoned`, and runs that step again. A run with a live lease is refused.
- A paused run counts as live for the duplicate check, so the same request does not start again while it waits.

## Built so far, and what is not

Done for M1 so far: the sandbox image (.NET SDK 10 with the 8.0 and 9.0 runtimes, Python, gitleaks), the network allowlist, the deterministic checks of the .NET stack pack, the fixer, per-role skills, the exact-match duplicate check, the spec gate, the stack survey, the test policy, changed-line coverage, `paused_quota` with `factory resume`, and takeover of runs with an expired lease.

Done for M2: the vulnerable-package audit, the test writer with the red and kept checks, the proof check, the table of acceptance criteria and their tests, the ADR gate, the fix gate (fixer questions), the guard check, the analyzers check, the review step with its gate, and the risk rating: the static rules, the planner, the plan gate, the change gate (the human approves the exact work commit), effort by risk, and a second reviewer on high risk, and hidden tests (the holdout writer and the holdout check). Run 77bf on HealthChecks went through all of it with no hand edits, to an approved work commit.

Still to come: a per-repo allowlist, context-mode and the ASD-STE100 skill, and `.factory/` per-repo overrides. `AI software factory plan.md` has the full status.

To do, later: push and PRs (and staged ADR, spec and work branches). Delivery depends on each repository's CI, fork and token setup, so a run ends with an approved work commit on its local branch `factory/work/<run-id>`, and you push it.

## Tests

`dotnet test --solution Factory.sln` runs the unit tests and end-to-end tests on temporary git repositories, with a fake agent runner in place of Docker.
