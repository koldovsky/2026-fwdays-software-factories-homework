# Fixer question: run 20261228-162004-eb2a

The checks failed (checks attempt 1), and the fixer (implement attempt 2) made no change. It says that no change its rules allow fixes them, and it asks you.

## What failed

analyzers failed: test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs:168: CA5359 The ServerCertificateValidationCallback is set to a function that accepts any server certificate, by always returning true. Ensure that server certificates are validated to verify the identity of the server receiving requests. [Security] (https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca5359). Fix the cause; do not suppress it.

- test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs:168: CA5359: The ServerCertificateValidationCallback is set to a function that accepts any server certificate, by always returning true. Ensure that server certificates are validated to verify the identity of the server receiving requests. [Security] (https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca5359). Fix the cause; do not suppress it.
- test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs:190: S8949: Pass the 'this._stopping.Token' to this method to allow cancellation of the operation, or use 'CancellationToken.None' to opt out explicitly. [Major Bug]. Fix the cause; do not suppress it.

## What the fixer says

The checks still fail. I changed no files, because both failing findings are in the locked test file and only a human can allow a change there. I tried a three-line fix in a copy of the repository, and it clears both findings.

## What the fixer did not do

- CA5359 at `test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs:168`: not fixed. The certificate callback of the AC-6 test client always returns `true`. The cause is in this file, and the rules do not let me change it.
- S8949 at line 190 of the same file: not fixed, for the same reason. `Task.Run(AcceptAsync)` passes no token.
- No change outside this file removes the cause. A suppression or an analyzer setting would only hide the findings, and the rules forbid both.
- I did not run the other tests of `HealthChecks.Network.Tests`. Some of them need the public internet.
- No test covers the `netstandard2.0` code. A reviewer must check that code.

## The fixer's questions

- May the fixer change `test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs`?
  - **Option 1 (recommended): allow these three edits in this file only.** All test names, assertions and expected values stay the same.
    - Line 129: call `GetServerCertificateHashAsync(server.Port, certificate.GetCertHashString())`.
    - Lines 164 and 168: add the parameter `string expectedHash`, and use the callback `(_, certificate, _, _) => certificate?.GetCertHashString() == expectedHash`. The test client then accepts only the certificate that the test created.
    - Line 190: use `Task.Run(AcceptAsync, CancellationToken.None)`. `AcceptAsync` observes `_stopping.Token` already. If `Task.Run` also gets that token, an early stop can cancel the task before it starts, and then `DisposeAsync` throws.
  - **Option 2: allow the fixer to remove the second handshake from the AC-6 test, and to make the line 190 edit.** This removes line 129 and the method `GetServerCertificateHashAsync`. The test is then weaker: it also passes when the local server cannot do a TLS handshake.
  - **Option 3: keep the file and accept both findings for this run.** No file changes. The human must then override the analyzers check, because it fails again on the same lines.
  - I recommend option 1. It fixes both causes and keeps the full strength of the AC-6 test. The library uses the same pattern in `src/HealthChecks.Network/SslHealthCheck.cs:78`: its callback checks a condition and does not always return `true`.

## The test writer's locked files

Your answer can let the fixer change some of them, with --allow <file>. Their tests must keep their names and pass.

- test/HealthChecks.Network.Tests/Functional/SslHealthCheckHandshakeTests.cs
