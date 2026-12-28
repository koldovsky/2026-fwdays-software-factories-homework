# Plan

Risk: high

## Reasons
- The change replaces the TLS handshake call in `SslHealthCheck.GetSslCertificateAsync`, a private method with one caller, `CheckHealthAsync`. A mistake can weaken the certificate validation, or report a wrong status for every user of `AddSslHealthCheck`.
- Behavior visible to users changes: a `timeout` that had no effect during the handshake now applies. A host with a slow handshake and a short `timeout` can go from healthy to the failure status. The spec asks for this.
- No test runs the `netstandard2.0` branch, and the existing healthy and "about to expire" tests need the public internet. Only a review can check these parts.
- Static rule `security` (high): it applies. The code change touches `SslStream`, `AuthenticateAsClientAsync`, the remote certificate callback and the certificate result, so I expect the rule to match the code too.
- The spread is small: one library file, with no new package and no change to the public API, options or defaults.

## Changes
- `src/HealthChecks.Network/SslHealthCheck.cs`: `CheckHealthAsync` passes its `cancellationToken` to `GetSslCertificateAsync`, which gets a `CancellationToken` as its last parameter.
- `src/HealthChecks.Network/SslHealthCheck.cs`: under `NET5_0_OR_GREATER`, the handshake uses the `AuthenticateAsClientAsync` overload that takes `SslClientAuthenticationOptions` and the token, with only `TargetHost` set. The other branch keeps `AuthenticateAsClientAsync(host)` and wraps it with the existing `WithCancellationTokenAsync`.
- `src/HealthChecks.Network/SslHealthCheck.cs`: the `catch` in `GetSslCertificateAsync` throws an `OperationCanceledException` when the token is canceled, and returns `null` in all other cases, as now. The outer `catch` in `CheckHealthAsync` already turns the exception into the failure status with a `null` description, so it does not change.
- `test/HealthChecks.Network.Tests/Functional/SslHealthCheckTests.cs`: new tests for AC-1 to AC-6 with local listeners, here or in a new file beside it (the test writer decides). The existing tests stay unchanged.

## Risks
- The validation gets weaker, or revocation behavior changes. The reviewer checks that the callback in the `SslStream` constructor is unchanged, and that the new options set no callback, protocol or revocation mode. The default revocation mode is `NoCheck`, the same as today. AC-6 covers an untrusted certificate, but not the revocation mode.
- A cancellation is still swallowed and looks like an invalid certificate. AC-2 and AC-3 catch this.
- Normal handshake failures start to surface as exceptions instead of the "not present or not valid" message. AC-5 and AC-6 catch this.
- With `WithCheckAllHosts()`, the loop goes on to the next host after a cancellation. AC-4 catches this on `net8.0`. On `netstandard2.0` the connect starts before the token is observed, so the reviewer must check that the cancellation leaves the loop there.
- On `netstandard2.0`, `WithCancellationTokenAsync` stops the wait, not the handshake itself. Disposing the `SslStream` and `TcpClient` then ends the abandoned task, which can fault unobserved. The TCP connect step and `MailConnection` already work this way.
- The healthy path cannot be tested in the sandbox. The reviewer checks that the code after the handshake (`RemoteCertificate`, `Verify()`, the expiry check) is unchanged.

## Notes
- `MailConnection.GetStreamAsync` in `src/HealthChecks.Network/Core/MailConnection.cs` has the same two-branch handshake. Follow its pattern, but do not change that file.
- Trap: do not set `RemoteCertificateValidationCallback` in the options as well. `SslStream` throws an `InvalidOperationException` when a different callback is set in both places, and the broad `catch` would hide it as an invalid certificate for every host.
- Calling `cancellationToken.ThrowIfCancellationRequested()` at the start of the existing `catch` is enough. It also covers a handshake that fails with another exception type while the token is canceled, and it keeps `null` for a cancellation that did not come from the token.
- `TaskExtensions` is public and part of `HealthChecks.Network.approved.txt`. Use it as it is.
- The `using HealthChecks.Network.Extensions` line is already there for the non-`NET5_0_OR_GREATER` branch.
- `TreatWarningsAsErrors` is on, so build both `net8.0` and `netstandard2.0`. `test/FunctionalTests/FunctionalTests.csproj` also references the library.
