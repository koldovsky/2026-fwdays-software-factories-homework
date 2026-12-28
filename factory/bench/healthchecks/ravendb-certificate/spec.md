# Stop the RavenDB health check from disposing the shared client certificate

## Problem
`RavenDBHealthCheck.CheckHealthAsync` in `src/HealthChecks.RavenDB/RavenDBHealthCheck.cs` creates its own `DocumentStore`. It sets `Certificate = o.Certificate` from `RavenDBOptions.Certificate`. When `store.Initialize()` throws, the `catch` block calls `store.Dispose()`. The `DocumentConventions.DisposeCertificate` convention of RavenDB.Client is `true` by default, so `store.Dispose()` also disposes the `X509Certificate2`. The application often uses the same certificate instance for its own `DocumentStore`. After the health check disposes it, that main store breaks. The only workaround now is to disable the health check. The health check must never dispose a certificate that the caller gives it.

## Scope
- In `RavenDBHealthCheck`, configure each `DocumentStore` that the health check creates so that disposing the store does not dispose `RavenDBOptions.Certificate`. The request asks for `store.Conventions.DisposeCertificate = false`, set before `store.Initialize()`.
- Add unit tests in `test/HealthChecks.RavenDb.Tests` that need no RavenDB server and no network.

## Out of scope
- A new public option on `RavenDBOptions` that lets callers choose whether the certificate is disposed.
- Disposal of the static cached stores in `_stores`. Their lifetime stays as it is now.
- A change of the `RavenDB.Client` package version (6.0.1 in `Directory.Packages.props`).
- Changes to the functional tests in `test/HealthChecks.RavenDb.Tests/Functional`. They need a Docker container.

## Acceptance criteria
- **AC-1**: `RavenDBHealthCheck.CheckHealthAsync` is called with `RavenDBOptions { Urls = [], Certificate = <a self-signed X509Certificate2 with a private key, created in the test> }`. `store.Initialize()` throws for empty URLs, so the store is disposed. Expected: the returned `HealthCheckResult.Status` is `context.Registration.FailureStatus` (`HealthStatus.Unhealthy` in the test), and `HealthCheckResult.Exception` is not null.
- **AC-2**: After the call in AC-1, the test reads the certificate. Expected: `certificate.Thumbprint` throws no exception. It returns the same value that the test read before the call.
- **AC-3**: After the call in AC-1, the test checks the certificate handle and the private key. Expected: `certificate.Handle` is not `IntPtr.Zero`, and `certificate.HasPrivateKey` is `true`.
- **AC-4**: `RavenDBHealthCheck.CheckHealthAsync` is called with `RavenDBOptions { Urls = ["http://localhost:9999"], Database = "Demo", Certificate = <a self-signed X509Certificate2 with a private key> }`. No server listens on that port. Expected: the returned status is `HealthStatus.Unhealthy`, and after the call `certificate.Thumbprint` returns the same value that the test read before the call, with no exception.
- **AC-5**: Existing behavior and public API stay the same. Expected: `ravendb_registration_should` and `ApiApprovalTests` for `HealthChecks.RavenDB` pass, and `test/HealthChecks.RavenDb.Tests/HealthChecks.RavenDB.approved.txt` does not change.

## Constraints
- Do not change the public API of `HealthChecks.RavenDB`: `RavenDBHealthCheck`, `RavenDBOptions` and `RavenDBHealthCheckBuilderExtensions`.
- Keep the target frameworks `$(DefaultLibraryTargetFrameworks)` (`$(DefaultNetCoreApp);netstandard2.0`). The change must build for both.
- Do not add a package reference. Keep `RavenDB.Client` at 6.0.1.
- Each test must use a separate `RavenDBOptions` instance and its own certificate. The reason: `_stores` is a static `ConcurrentDictionary` that uses the options instance as its key.
- Tests must not use the network or Docker. Use only `localhost` URLs or empty URL arrays.
- The build has no warnings. Do not add new suppressions.
- Tests use xUnit and Shouldly, like the other tests in `test/HealthChecks.RavenDb.Tests`. Test class names follow the lower snake case style of that project, for example `ravendb_healthcheck_should`.

## Related work
- None

## Open questions
- None
