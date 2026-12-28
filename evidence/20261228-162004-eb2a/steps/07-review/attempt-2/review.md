# Review

Verdict: approve

## Findings

- **R-1** minor `src/HealthChecks.Network/SslHealthCheck.cs:90`: On `netstandard2.0`, a cancellation leaves the handshake task running. The disposal of the stream and the client then makes this task fail, and no code observes its exception. A host application that logs `TaskScheduler.UnobservedTaskException` can see this entry after a timeout. The helper also keeps its token registration until the token source is disposed. The TCP connect at line 32 and `MailConnection` use the same helper, so this pattern is not new.

## Notes

- I found no blocking problem. I read the code and ran nothing.
- **`netstandard2.0` code (the spec asks for this review):**
  - The `using` directive for `HealthChecks.Network.Extensions` has the correct condition.
  - A cancellation makes `WithCancellationTokenAsync` throw an `OperationCanceledException`.
  - The `catch` block throws a cancellation again, and the outer `catch` returns the failure status with the exception.
  - A token that is already canceled also gives this result.
- **`net8.0` handshake options:** The new `SslClientAuthenticationOptions` overload keeps the earlier behavior, based on my knowledge of the .NET defaults. The defaults are no revocation check and the system TLS protocols. The certificate callback from the `SslStream` constructor still applies.
- **`WithCheckAllHosts()`:** A canceled handshake leaves the host loop through the exception. The check does not connect to the next host. Errors from earlier hosts are not in the result, which is also true for a canceled TCP connect.
- **Token canceled during a real handshake failure:** If the handshake fails for another reason and the token is already canceled, the result reports a cancellation. I consider this acceptable.
- **Limit that the tests do not cover:** .NET validates the certificate chain synchronously inside the handshake. The token probably cannot stop that step, for example during a slow download of an intermediate certificate. The silent-server tests do not reach this step.
