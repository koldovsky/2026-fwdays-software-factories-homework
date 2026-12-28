# Review

Verdict: approve

## Findings

- **R-1** minor `src/HealthChecks.Network/SslHealthCheck.cs:90`: The `netstandard2.0` branch uses `WithCancellationTokenAsync`, which registers a callback on the token and never disposes the registration. The change adds one more registration for each host in each run. If a caller reuses one long-lived token without a registration timeout, these callbacks stay in memory until its source is disposed. The TCP connect on line 32 and `MailConnection` already have this problem, so a fix belongs in `TaskExtensions`, as separate work.

## Notes

I read the code and the tests. I did not run code.

**`netstandard2.0` code (the spec asks a reviewer to check it)**
- No test covers this branch. I checked it by reading only.
- On cancellation, `WithCancellationTokenAsync` throws an `OperationCanceledException`. The catch block then calls `ThrowIfCancellationRequested`, so the cancellation reaches the outer catch in `CheckHealthAsync`.
- The result has the failure status, the exception and no description. This agrees with AC-2.
- The helper stops the wait, not the handshake. The `using` declarations then dispose the `SslStream` and the `TcpClient`, which closes the connection.
- The abandoned handshake task can end with an exception that nobody observes. The TCP connect step has the same behavior today.
- `MailConnection.GetStreamAsync` uses the same pattern.

**`net8.0` code**
- The change moves to the `SslClientAuthenticationOptions` overload. It sets only `TargetHost`.
- The default of `CertificateRevocationCheckMode` is `NoCheck`, so the handshake still does no revocation check.
- The validation callback is still the one from the `SslStream` constructor. The validation rules do not change.

**Behavior against the spec**
- A canceled handshake leaves the host loop through the exception. The check does not connect to the next host (AC-4).
- When the token is not canceled, a failed handshake still returns `null` and gives the same description as before (AC-5, AC-6).
- If a handshake fails for a different reason and the token is already canceled when the catch block runs, the result is a cancellation. The spec does not define this case. I think the result is reasonable.
- The changed method is private. The public API does not change.

**Tests**
- The tests for AC-1, AC-2 and AC-4 cancel only after the server receives the first handshake byte. They test the handshake and not the TCP connect.
- The AC-3 test also makes sure that the handshake started.
- The second server in the AC-4 test is a listener that never accepts. `Pending()` shows a connection in its queue, so the assertion is valid.
- The AC-6 test makes sure that the server can complete a handshake. A broken server cannot make the test pass.

**What I could not check**
- The healthy result and the `is about to expire` result need the public internet. The change does not touch the code that makes these results after the handshake.
- The check report shows 54 test failures that also occur without the change. `FunctionalTests` does not restore on the base commit, so the checks did not build it or run its tests.
