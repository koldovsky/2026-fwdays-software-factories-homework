# What the change must do

The human approved this spec. The change must do what it says, and nothing it rules out.

# SslHealthCheck stops the TLS handshake when the cancellation token is canceled

## Problem
`SslHealthCheck.CheckHealthAsync` passes its `cancellationToken` to the TCP connect step only. The private method `GetSslCertificateAsync` in `src/HealthChecks.Network/SslHealthCheck.cs` has no token parameter, and it calls `ssl.AuthenticateAsClientAsync(host)` without a token. If a server accepts the TCP connection but does not answer the TLS handshake, the check does not end when the token is canceled. The `timeout` argument of `AddSslHealthCheck` has no effect in this state, so the full health report can hang. `GetSslCertificateAsync` also catches every `Exception` and returns `null`, so a canceled handshake would look like a certificate that is not valid.

## Scope
- `SslHealthCheck.CheckHealthAsync` observes its `cancellationToken` during the TLS handshake, on both library target frameworks (`net8.0` and `netstandard2.0`).
- `SslHealthCheck` reports a canceled handshake as a cancellation, in the same way as it reports a canceled TCP connect now: a result with the registration's failure status and the exception.
- New tests in `test/HealthChecks.Network.Tests` cover the criteria with local TCP listeners.

## Out of scope
- Cancellation of `X509Certificate2.Verify()`. This call is synchronous and accepts no token.
- A new default timeout for `SslHealthCheck`, or a new timeout option in `SslHealthCheckOptions`.
- Changes to the other checks in `HealthChecks.Network`. `MailConnection.GetStreamAsync` passes the token to its handshake already.
- Changes to the existing tests in `ssl_healthcheck_should`, which use `badssl.com` hosts or the host name `invalid`.
- A change of the package version.

## Acceptance criteria
- **AC-1**: `CheckHealthAsync` runs against a silent server, and the caller cancels the token after the server accepted the connection. A silent server is a TCP listener on `127.0.0.1` that accepts the connection, keeps it open and never sends data. Expected: the task that `CheckHealthAsync` returned completes in less than 5 seconds after the cancellation.
- **AC-2**: The handshake with a silent server (as in AC-1) is canceled, and the registration has `failureStatus: HealthStatus.Degraded`. Expected: `CheckHealthAsync` does not throw, and it returns a result with `Status` equal to `HealthStatus.Degraded`, `Exception` that is an `OperationCanceledException` or a type derived from it, and `Description` equal to `null`.
- **AC-3**: A check is registered with `AddSslHealthCheck`, a silent server (as in AC-1) as its only host, and `timeout: TimeSpan.FromSeconds(1)`. `HealthCheckService.CheckHealthAsync` runs with a token that is never canceled. Expected: the report is returned in less than 6 seconds, and the entry of the check has `Status` equal to `HealthStatus.Unhealthy` and `Exception` that is an `OperationCanceledException` or a type derived from it.
- **AC-4**: `WithCheckAllHosts()` is set, two silent servers (as in AC-1) are configured, and the caller cancels the token during the handshake with the first server. Expected: `CheckHealthAsync` returns in less than 5 seconds after the cancellation, and the second server received 0 connections.
- **AC-5**: The token is not canceled, and the server on `127.0.0.1` closes the connection immediately after it accepts it. Expected: the result has `Status` equal to the registration's failure status, `Description` equal to `Ssl certificate not present or not valid for 127.0.0.1:<port>`, and `Exception` equal to `null`. This is the behavior before the change.
- **AC-6**: The token is not canceled, and the server on `127.0.0.1` does the TLS handshake with a self-signed certificate that is not trusted. Expected: the result has `Status` equal to the registration's failure status, `Description` equal to `Ssl certificate not present or not valid for 127.0.0.1:<port>`, and `Exception` equal to `null`. This is the behavior before the change.

## Constraints
- The public API of `HealthChecks.Network` does not change. `ApiApprovalTests` passes with `HealthChecks.Network.approved.txt` unchanged.
- The library continues to build for `net8.0` and `netstandard2.0`. The tests run on `net8.0` and `net9.0` only, so no test covers the `netstandard2.0` code. A reviewer must check that code.
- The work adds no new package.
- The certificate validation rules do not change: the remote certificate callback accepts a certificate only when `sslPolicyErrors` is `SslPolicyErrors.None`, and the handshake does no certificate revocation check.
- The healthy result and the `is about to expire` result do not change. The existing tests for them need the public internet, so they cannot run in the sandbox.
- The new tests use `127.0.0.1` with a free port that the system assigns. They use no DNS and no public host.
- Each new test has its own time limit, so that a check that hangs fails the test and does not block the test run.
- New names follow the `.editorconfig` rules: constants are ALL_UPPER, private fields are camelCase with the prefix `_`, and async methods in the library end in `Async`.

## Related work
- None. The input has no earlier runs, the titles in the recent commits list do not mention `SslHealthCheck`, and the repository has no ADRs.

## Open questions
- None

# Review the change

Another agent wrote the change. The deterministic checks passed on it: build, analyzers, tests, the tests written first, and the proof that the tests need the change. Find what they cannot find: logic errors, missed cases, wrong behavior against the spec, and risks.

- /workspace holds the repository at the head commit 74c3f5c3bad7e9af8c0e3a0dea1b1309fcdc2a51. Read it. Do not change it.
- /factory/input/change.diff is the whole change: `git diff 3b6abbd374a5d7bc8d209ff48bc38df947266054 74c3f5c3bad7e9af8c0e3a0dea1b1309fcdc2a51`.
- /factory/input/checks/checks.json is the check report (checks attempt 2): the criteria table, the changed-line coverage, and the analyzer findings that did not fail the checks.
- /factory/input/spec.md is the approved spec.

Write your final message as the review report that your skill describes. It is your whole output.

# Context

- Run: 20261228-162004-eb2a
- Step: review
- Repository: AspNetCore.Diagnostics.HealthChecks, base commit 3b6abbd374a5d7bc8d209ff48bc38df947266054
