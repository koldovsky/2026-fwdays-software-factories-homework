# Report the status code of a failed URI in the data of the result

## Problem
When a URI answers with an unexpected status code, `UriHealthCheck` puts the code only in the text of the description. A publisher or a dashboard must parse the text to get it.

## Scope
- Add the public constant `StatusCodeDataKey`, with the value `statusCode`, to `UriHealthCheck` in `src/HealthChecks.Uris/UriHealthCheck.cs`.
- The result for an unexpected status code has the code in `HealthCheckResult.Data` under that key.
- Add tests in `test/HealthChecks.Uris.Tests`, and update `HealthChecks.Uris.approved.txt` with the constant.

## Out of scope
- Data for the other results.
- The text of the descriptions.

## Acceptance criteria
- **AC-1**: A URI answers 503. Expected: `result.Data[UriHealthCheck.StatusCodeDataKey]` is the `int` 503, and the description is the same as before.
- **AC-2**: All URIs answer 200. Expected: `result.Data` is empty.
- **AC-3**: `UriHealthCheck.StatusCodeDataKey` is used where C# needs a constant, such as an attribute argument. Expected: it compiles, and its value is `statusCode`.

## Constraints
- The only change of the public API is `public const string StatusCodeDataKey`. Users of a preview already compile against this name, so it is fixed.
- Add no package reference.
- Tests use no network: they give the check an `HttpClient` with a test handler.
- The build has no warnings, and the change adds no suppressions and does not change `.editorconfig`.

## Related work
- None

## Open questions
- None
