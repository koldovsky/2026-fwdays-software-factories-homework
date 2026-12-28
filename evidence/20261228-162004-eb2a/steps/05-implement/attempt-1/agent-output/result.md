## Changes
- `src/HealthChecks.Network/SslHealthCheck.cs`: `CheckHealthAsync` now passes its `cancellationToken` to the private method `GetSslCertificateAsync`.
- `src/HealthChecks.Network/SslHealthCheck.cs`: on `net8.0`, the handshake uses the `AuthenticateAsClientAsync` overload that takes the options and the token. The options set only `TargetHost`.
- `src/HealthChecks.Network/SslHealthCheck.cs`: on `netstandard2.0`, the handshake uses the existing `WithCancellationTokenAsync`, as the TCP connect does.
- `src/HealthChecks.Network/SslHealthCheck.cs`: the `catch` in `GetSslCertificateAsync` throws an `OperationCanceledException` when the token is canceled. In all other cases it returns `null`, as before.
- The remote certificate callback, `Verify()` and the expiry check did not change.
- The change adds no package and follows the plan.

## Verification
- `dotnet build` of `HealthChecks.Network.csproj` (`net8.0` and `netstandard2.0`) and `HealthChecks.Network.Tests.csproj`: 0 errors. The visible warnings come from SourceLink, because the clone has no git remote.
- `dotnet format src/HealthChecks.Network/HealthChecks.Network.csproj --verify-no-changes --no-restore --include src/HealthChecks.Network/SslHealthCheck.cs`: exit code 0.
- `dotnet test` with the filter `ssl_healthcheck_handshake_should`: all 6 tests (AC-1 to AC-6) pass on `net8.0` and `net9.0`. Five more runs also passed.
- The same tests on the code before the change: AC-1, AC-2, AC-3 and AC-4 fail. AC-5 and AC-6 pass.
- `ApiApprovalTests`: passes on `net8.0`. `HealthChecks.Network.approved.txt` did not change.
- All tests of `HealthChecks.Network.Tests`, on each framework: 27 tests fail with the change, and 31 fail before the change. No test fails only with the change. The 4 fixed tests are AC-1 to AC-4.
- Extra check in `/tmp`: the 6 handshake tests also pass against the `netstandard2.0` build of the library, on the .NET 8 and .NET 9 runtimes.
- Extra check in `/tmp`: with a trusted local certificate, the healthy result and the `is about to expire` result are correct for both library builds.

## Not done
- I added no tests to the repository: the test writer's file covers AC-1 to AC-6.
- I did not fix the 27 tests that failed before the change. They are in the DNS, FTP, IMAP, ping, SFTP, SMTP, SSL and TCP test classes. I did not examine the cause of each failure.
- I did not build `test/FunctionalTests/FunctionalTests.csproj`, which also references the library. Its restore fails with NU1504 (duplicate `PackageReference` items). It fails in the same way on the base commit.
- I did not run gitleaks.
- A reviewer must still check the `netstandard2.0` code, because no repository test covers it. On that target, a cancellation stops the wait. The handshake itself ends when the check disposes the stream and the client.

## Open questions
- None
