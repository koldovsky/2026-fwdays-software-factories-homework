# Review gate: run 20261227-204556-1fac

The reviewer asks for changes (`steps/04-review/attempt-1/review.md`), and the fixer made no change for its blocking finding. The deterministic checks passed on the change. Decide:

- Approve: the change goes on as it is. The summary of the run lists the findings.
- Reject with a note: the fixer gets the findings and your note. Then the checks and the review run again.
- Cancel: the run stops.

## Review

Verdict: changes

### Findings

- **R-1** blocking `src/HealthChecks.RavenDB/RavenDBHealthCheck.cs:55`: The code sets `DisposeCertificate = false` after `store.Initialize()`. When `Initialize()` throws, line 55 does not run, and the convention keeps its default value `true`. The `catch` block then calls `store.Dispose()`, which disposes the certificate of the caller. This is the defect that the spec describes. The spec asks for the assignment before `store.Initialize()`.
  Counterexample: Call `CheckHealthAsync` with `RavenDBOptions { Urls = [], Certificate = cert }`. `Initialize()` throws at line 54, and control goes to the `catch` block at line 67. `store.Dispose()` at line 71 disposes `cert`. After the call, `cert.Handle` is `IntPtr.Zero` and `cert.Thumbprint` throws. The main `DocumentStore` of the application, which uses the same instance, breaks. To fix this, move the assignment above `store.Initialize()`.
  Criterion: AC-2

### Notes

- R-1 also breaks AC-3, because AC-3 uses the same call as AC-1.
- AC-4 is probably affected too. From my knowledge of RavenDB.Client, `Initialize()` rejects an `http://` URL together with a certificate. That input then takes the same `catch` path. I could not confirm this, because the package is not in the review environment.
- There is a second risk with the present order. From my knowledge of RavenDB.Client, `Initialize()` freezes the conventions, and a later change throws `InvalidOperationException`. If the `DisposeCertificate` setter in 6.0.1 has this check, line 55 throws after each successful `Initialize()`. Then the health check is never healthy, with or without a certificate. I could not confirm this for 6.0.1. The fix for R-1 removes this risk too.
- The passed checks do not show that the change works. The changed-line coverage is 0 of 1, and the proof state is `not_proved`. The 18 functional tests failed before the change and with it, because Docker is not available. No test that passed runs line 55.
- The change does not touch the public API, the package versions, the target frameworks or the lifetime of the stores in `_stores`. This agrees with the spec.


## What the fixer says

The benchmark plays this role. It changes nothing more.
