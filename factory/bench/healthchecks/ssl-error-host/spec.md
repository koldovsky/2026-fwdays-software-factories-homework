# SslHealthCheck: name the failed host in the result description when an exception occurs

## Problem
`SslHealthCheck.CheckHealthAsync` in `src/HealthChecks.Network/SslHealthCheck.cs` checks each entry in `SslHealthCheckOptions.ConfiguredHosts`. Three failure paths already put `{host}:{port}` in the description through `errorList.GetHealthState(context)`: connection failure (line 36), invalid certificate (line 48) and certificate expiry (line 58). The fourth path has no description. When `TcpClient.ConnectAsync` throws, for example on connection refused, DNS failure or cancellation, the `catch (Exception ex)` block on lines 68-71 returns `new HealthCheckResult(context.Registration.FailureStatus, exception: ex)`. When more than one host is configured, that result does not show which host failed. Operators see only the exception message, and that message often does not contain the host name.

## Scope
- When an exception escapes the per-host check in `SslHealthCheck.CheckHealthAsync`, `HealthCheckResult.Description` names the host and port that the check was processing, in the format `{host}:{port}`.
- This applies to all exception types that the `catch (Exception ex)` block catches, including `OperationCanceledException`. The current code handles all exceptions in one block, and this work keeps it that way.
- The returned result keeps the original exception in `HealthCheckResult.Exception`.
- The returned result keeps the status `context.Registration.FailureStatus`.
- Add new tests in `test/HealthChecks.Network.Tests` for the new behavior. The tests use only `127.0.0.1` on a port that has no listener.

## Out of scope
- The control flow. In the current code, the `try` block wraps the whole `foreach` loop, so the first exception ends the check. This stays the same, also when `CheckAllHosts` is `true`. The description names only the host that threw.
- The three existing error messages on lines 36, 48 and 58.
- The exception handling in `DnsResolveHealthCheck`, `FtpHealthCheck`, `PingHealthCheck`, `SftpHealthCheck`, `TcpHealthCheck` and the `HealthChecks.System` checks.
- `HealthCheckResultTask.GetHealthState` in `src/HealthCheckResultTask.cs`.
- The cancellation behavior during the TLS handshake (`GetSslCertificateAsync`).
- The existing tests in `test/HealthChecks.Network.Tests/Functional/SslHealthCheckTests.cs`. They use `*.badssl.com` hosts or the host `invalid`, so they need the network or DNS. No acceptance criterion depends on them. This work does not change or remove them.

## Acceptance criteria
- **AC-1**: `SslHealthCheckOptions` has the single host `127.0.0.1` on a port that has no listener, so the connection is refused. `CheckHealthAsync` runs with a registration whose `failureStatus` is `HealthStatus.Unhealthy` and with `CancellationToken.None`. Expected: `result.Status` is `HealthStatus.Unhealthy`, and `result.Description` contains the substring `127.0.0.1:<port>`.
- **AC-2**: The setup is the same as in AC-1. Expected: `result.Exception` is not null, and it is a `System.Net.Sockets.SocketException` (or a subclass of it).
- **AC-3**: `SslHealthCheckOptions` has two hosts in this order: `127.0.0.1` on port A, then `127.0.0.1` on port B. Neither port has a listener, and A differs from B. `CheckAllHosts` is `false` (the default). Expected: `result.Description` contains `127.0.0.1:<A>`, and it does not contain `127.0.0.1:<B>`.
- **AC-4**: `SslHealthCheckOptions` has the single host `127.0.0.1` on a port that has no listener. `CheckHealthAsync` runs with a `CancellationToken` that is already cancelled. Expected: `result.Exception` is an `OperationCanceledException` (or a subclass of it), and `result.Description` contains `127.0.0.1:<port>`.
- **AC-5**: The registration has `failureStatus: HealthStatus.Degraded`. The rest of the setup is the same as in AC-1. Expected: `result.Status` is `HealthStatus.Degraded`.
- **AC-6**: The setup is the same as in AC-1. Expected: `CheckHealthAsync` returns a result and does not throw, and the returned task completes in less than 5 seconds.
- **AC-7**: The setup is the same as in AC-3, but `CheckAllHosts` is `true` (set with `WithCheckAllHosts()`). Expected: `result.Description` contains `127.0.0.1:<A>`, and it does not contain `127.0.0.1:<B>`.
- **AC-8**: The public API of `HealthChecks.Network` does not change. Expected: `ApiApprovalTests` (from `test/_SHARED/ApiApprovalTests.cs`, which runs on `net8.0`) passes for `HealthChecks.Network`, and `test/HealthChecks.Network.Tests/HealthChecks.Network.approved.txt` has no changes.

## Constraints
- Do not change the public API of `SslHealthCheck` or `SslHealthCheckOptions`.
- Keep the build working for all target frameworks of `HealthChecks.Network`: `$(DefaultNetCoreApp)` and `netstandard2.0`. Keep the existing `#if NET5_0_OR_GREATER` branches.
- The description uses the same `{host}:{port}` form as the existing messages on lines 36, 48 and 58. It can also contain the exception message.
- The description contains only the host and port from `ConfiguredHosts`, and optionally the exception message. It contains no other data.
- New tests target `net8.0` and `net9.0`. They use xUnit and Shouldly, as the existing tests do.
- New tests use no host names. They use only `127.0.0.1`, with no DNS and no network. A test can get a port with no listener this way: start a `TcpListener` on `127.0.0.1` port 0, read the assigned port, then stop the listener.
- Each new test finishes in less than 10 seconds.

## Related work
- None

## Open questions
- None
