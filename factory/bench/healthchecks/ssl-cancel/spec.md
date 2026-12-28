# Make cancellation interrupt the TLS handshake in SslHealthCheck

## Problem
`SslHealthCheck.CheckHealthAsync` in `src/HealthChecks.Network/SslHealthCheck.cs` passes its `CancellationToken` to the TCP connect only. `GetSslCertificateAsync` calls `SslStream.AuthenticateAsClientAsync(host)`, which does not get the token. A server that accepts the connection and never answers the handshake keeps the health check pending after its timeout. `GetSslCertificateAsync` also has a `catch (Exception)` block that returns `null`, and `CheckHealthAsync` reports a `null` certificate as an invalid certificate.

## Scope
- Cancelling the token that `CheckHealthAsync` gets interrupts a TLS handshake that is in progress.
- A cancelled handshake gives the same kind of result as a cancelled connect: the failure status of the registration and the cancellation exception.
- Add tests in `test/HealthChecks.Network.Tests`. They use only `127.0.0.1`.

## Out of scope
- A new timeout option on `SslHealthCheckOptions`.
- The messages of the existing failure paths.
- The other health checks in `HealthChecks.Network`.

## Acceptance criteria
- **AC-1**: A server on `127.0.0.1` accepts the TCP connection and never answers the TLS handshake. The token is cancelled 500 milliseconds after `CheckHealthAsync` starts. Expected: the returned task completes in less than 5 seconds after the cancellation.
- **AC-2**: The setup is the same as in AC-1, and the registration has `failureStatus: HealthStatus.Degraded`. Expected: `result.Status` is `HealthStatus.Degraded`.
- **AC-3**: The setup is the same as in AC-1. Expected: `result.Exception` is an `OperationCanceledException` or a subclass of it.
- **AC-4**: The setup is the same as in AC-1. Expected: `result.Description` does not contain `Ssl certificate not present or not valid`.
- **AC-5**: A server on `127.0.0.1` accepts the TCP connection and closes it without a TLS answer. The token is not cancelled. Expected: `result.Status` is the failure status of the registration, `result.Exception` is null, and `result.Description` contains `Ssl certificate not present or not valid for 127.0.0.1:<port>`.

## Constraints
- Do not change the public API of `HealthChecks.Network`. `test/HealthChecks.Network.Tests/HealthChecks.Network.approved.txt` does not change.
- The behavior is the same in the builds for `net8.0` and `netstandard2.0`. Keep both target frameworks.
- Add no package reference.
- Tests use no host names and no network other than `127.0.0.1`. Each test finishes in less than 10 seconds.
- The build has no warnings, and the change adds no suppressions.

## Related work
- None

## Open questions
- None
