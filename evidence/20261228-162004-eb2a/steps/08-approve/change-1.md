# Change approval: run 20261228-162004-eb2a

Commit `74c3f5c3bad7e9af8c0e3a0dea1b1309fcdc2a51` on `factory/work/20261228-162004-eb2a`, from `master` at `3b6abbd374a5`.

You approve exactly this commit. A later commit of the work branch needs a new approval.

## Risk: high

- Before coding: high (the static rules on the spec: high; the planner: high). You approved the plan.
- The change: high, 270 changed lines in 2 files.
  - security (high): Authentication, authorization, cryptography, certificates or TLS: src/HealthChecks.Network/SslHealthCheck.cs:44: `…var certificate = await GetSslCertificateAsync(tcpClient, host, cancell…`; src/HealthChecks.Network/SslHealthCheck.cs:74: `private async Task<X509Certificate2?> GetSslCertifica…`; src/HealthChecks.Network/SslHealthCheck.cs (removed line): `…var certificate = await GetSslCertificateAsync(tcpClient, host).Configu…`; 1 more

## What changed

```
 src/HealthChecks.Network/SslHealthCheck.cs                                 |  16 ++-
 test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs | 254 +++++++++++++++++++++++++++++++++++++
 2 files changed, 267 insertions(+), 3 deletions(-)
```

The diff: `git diff 3b6abbd374a5 74c3f5c3bad7`

## Checks

- all checks passed (2 of 3 affected projects checked to the end) (`steps/06-checks/attempt-2/checks.json`)
- Acceptance criteria: proved AC-1 AC-2 AC-3 AC-4, tested AC-5 AC-6
- Proof: proved: 8 tests fail without the change and pass with it
- Coverage: changed-line coverage 7 of 7 (100%)
- Packages: 3 known vulnerabilities in the packages of the checked projects, 0 new
- Hidden tests: 24 of 24 hidden tests pass (`steps/06-checks/holdout-2/holdout.json`)

## Review

- the reviewer approves (1 minor findings) (`steps/07-review/attempt-1/review.md`)
  - **R-1** minor `src/HealthChecks.Network/SslHealthCheck.cs:90`: The `netstandard2.0` branch uses `WithCancellationTokenAsync`, which registers a callback on the token and never disposes the registration. The change adds one more registration for each host in each run. If a caller reuses one long-lived token without a registration timeout, these callbacks stay in memory until its source is disposed. The TCP connect on line 32 and `MailConnection` already have this problem, so a fix belongs in `TaskExtensions`, as separate work.
- the second reviewer (claude-sonnet-5-6) approves (1 minor findings) (`steps/07-review/attempt-2/review.md`)
  - **R-1** minor `src/HealthChecks.Network/SslHealthCheck.cs:90`: On `netstandard2.0`, a cancellation leaves the handshake task running. The disposal of the stream and the client then makes this task fail, and no code observes its exception. A host application that logs `TaskScheduler.UnobservedTaskException` can see this entry after a timeout. The helper also keeps its token registration until the token source is disposed. The TCP connect at line 32 and `MailConnection` use the same helper, so this pattern is not new.

## Decide

- Approve: `factory approve 20261228-162004-eb2a --sha 74c3f5c3bad7`
- Send it back with a note: `factory reject 20261228-162004-eb2a --reason "<what to change>"`. The fixer gets the note; then the checks, the review and this gate run again.
- Stop: `factory cancel 20261228-162004-eb2a --reason "<why>"`
