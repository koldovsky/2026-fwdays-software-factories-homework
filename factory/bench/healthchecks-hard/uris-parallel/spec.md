# Check the URIs of a UriHealthCheck in parallel

## Problem
`UriHealthCheck.CheckHealthAsync` in `src/HealthChecks.Uris/UriHealthCheck.cs` requests its URIs one after the other. A group of slow URIs takes the sum of their times and often passes the timeout of the health check.

## Scope
- Add `public UriHealthCheckOptions UseParallelChecks(int maxParallelChecks)` to `UriHealthCheckOptions`. It returns the same options object.
- With `maxParallelChecks` of 2 or more, the check requests up to that many URIs at the same time.
- The result of a parallel check is the result that the sequential check gives for the same answers: the failure of the first URI, in the order of the `AddUri` calls, that fails.
- Add tests in `test/HealthChecks.Uris.Tests`, and update `HealthChecks.Uris.approved.txt` with the new method.

## Out of scope
- A change of the check when `UseParallelChecks` is not called, or is called with 1.
- A new parameter on the `AddUrlGroup` extension methods.
- The messages of the existing results.

## Acceptance criteria
- **AC-1**: Six URIs, `UseParallelChecks(3)`, and no request has an answer yet. Expected: exactly 3 requests are in progress. During the whole check there are never more than 3.
- **AC-2**: All URIs answer 200. Expected: the result is `HealthStatus.Healthy`, and each URI was requested once.
- **AC-3**: Three URIs in parallel. The third (index 2) answers 500 first, and later the first (index 0) answers 503 and the second answers 200. Expected: the description is the one for the first URI, `Discover endpoint #0 is not responding with code in 200...299 range, the current status is ServiceUnavailable.`
- **AC-4**: A URI fails while URIs after it are in progress. Expected: the requests of the URIs after it are cancelled, no new request starts for a URI after it, and the check does not wait for the answers of the URIs after it.
- **AC-5**: A URI fails while a URI before it is in progress. Expected: the request of the URI before it is not cancelled, and the check waits for it. When it answers 200, the result is the failure of the later URI.
- **AC-6**: A URI does not answer within its own timeout (`UseTimeout`), and a URI before it is in progress. Expected: the timeout counts as the failure of that URI only. The request of the URI before it is not cancelled. When all the URIs before it answer 200, `result.Exception` is an `OperationCanceledException` or a subclass of it.
- **AC-7**: The token of `CheckHealthAsync` is cancelled while requests are in progress. Expected: those requests are cancelled, no new request starts, the check completes in less than 5 seconds, and `result.Status` is the failure status of the registration.
- **AC-8**: `CheckHealthAsync` has completed, in each of the cases above. Expected: no request that it started is still in progress.
- **AC-9**: `UseParallelChecks` is not called. Expected: at most 1 request is in progress at any time, and no URI after a failed one is requested.
- **AC-10**: `UseParallelChecks` is called with 0 or a negative number. Expected: it throws `ArgumentOutOfRangeException`.

## Constraints
- The only change of the public API is the new method.
- The behavior is the same in the builds for `net8.0` and `netstandard2.0`. Keep both target frameworks.
- Add no package reference.
- Tests use no network: they give the check an `HttpClient` with a test handler. Each test finishes in less than 10 seconds.
- The build has no warnings, and the change adds no suppressions.

## Related work
- None

## Open questions
- None
