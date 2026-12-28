# Add the HealthChecks.Publisher.OpenTelemetry package that publishes health check results on a System.Diagnostics.Metrics Meter

## Problem
The repository cannot export health check results as OpenTelemetry metrics. It has five push publisher packages: `HealthChecks.Publisher.ApplicationInsights`, `.CloudWatch`, `.Datadog`, `.Prometheus` and `.Seq`. None of them emits `System.Diagnostics.Metrics` instruments. So an application that collects metrics with OpenTelemetry cannot see the status or the duration of its health checks. Users must write their own `IHealthCheckPublisher`. ADR 0001 decides the fix: a new package, `HealthChecks.Publisher.OpenTelemetry`. Its internal publisher records each `HealthReportEntry` on a `Meter` named `HealthChecks.Publisher.OpenTelemetry`. The package does not reference the OpenTelemetry SDK.

## Scope
- Add the project `src/HealthChecks.Publisher.OpenTelemetry` with `TargetFrameworks` `$(DefaultLibraryTargetFrameworks)` (`net8.0;netstandard2.0`).
- Add an internal publisher class. It implements `IHealthCheckPublisher` and records the results on a `System.Diagnostics.Metrics.Meter` named `HealthChecks.Publisher.OpenTelemetry`.
- Add the public static class `OpenTelemetryHealthCheckBuilderExtensions` in the namespace `Microsoft.Extensions.DependencyInjection`. It has these members:
  - the extension method `public static IHealthChecksBuilder AddOpenTelemetryPublisher(this IHealthChecksBuilder builder)`. It registers the publisher as a singleton `IHealthCheckPublisher` and returns `builder`.
  - the constant `public const string METER_NAME = "HealthChecks.Publisher.OpenTelemetry"`.
- Add the instrument `healthcheck.status`: an `ObservableGauge<int>` with no unit. Its value is `(int)HealthStatus` of the last published entry (0 = Unhealthy, 1 = Degraded, 2 = Healthy).
- Add the instrument `healthcheck.duration`: an `ObservableGauge<double>` with unit `s`. Its value is `HealthReportEntry.Duration.TotalSeconds` of the last published entry.
- Give each measurement exactly one tag, `healthcheck.name`. Its value is the key of the entry in `HealthReport.Entries`.
- Keep the last value for each check name across calls to `PublishAsync`. A check name that is missing from a later report keeps its last value.
- Dispose the `Meter` when the publisher is disposed. The publisher is disposed when the service provider that created it is disposed.
- Add a `PackageVersion` for `System.Diagnostics.DiagnosticSource` 8.0.x to `Directory.Packages.props`. Reference it from the new project only for `netstandard2.0`.
- Add the version property `HealthCheckPublisherOpenTelemetry` to `build/versions.props`.
- Add the new project and the new test project to `AspNetCore.Diagnostics.HealthChecks.sln`.
- Add the CI and CD workflows `.github/workflows/healthchecks_publisher_opentelemetry_ci.yml` and `healthchecks_publisher_opentelemetry_cd.yml`. Also add a preview workflow if Datadog has one. Copy them from the `healthchecks_publisher_datadog_*` workflows.
- Add the test project `test/HealthChecks.Publisher.OpenTelemetry.Tests`. It has the approved public API file `HealthChecks.Publisher.OpenTelemetry.approved.txt`, registration tests and metric tests. The tests read the metrics with `System.Diagnostics.Metrics.MeterListener`.
- Add `test/HealthChecks.Publisher.OpenTelemetry.Tests/xunit.runner.json` with `"parallelizeAssembly": false` and `"parallelizeTestCollections": false`. Include it in the test project as `Content` with `CopyToOutputDirectory` `Always`, as `test/HealthChecks.UI.Tests/HealthChecks.UI.Tests.csproj` does.
- Add a `README.md` for the package. It shows the registration and the `AddMeter(OpenTelemetryHealthCheckBuilderExtensions.METER_NAME)` call. A `CodeFromReadmeCompiles` test covers the code in it, like `datadog_publisher_registration_should.CodeFromReadmeCompiles`.

## Out of scope
- A reference to the `OpenTelemetry` package or to any `OpenTelemetry.*` package, in the library or in its tests.
- A `MeterProviderBuilder` extension such as `AddHealthChecksInstrumentation()`.
- Any instrument, tag or unit other than those in Scope. This includes a tag for `HealthReport.Status`, for the description, or for the exception.
- Options on `AddOpenTelemetryPublisher`, such as a custom meter name, extra tags or a filter.
- Removal of a check name's values when the check is missing from a later report.
- Use of `IMeterFactory`.
- A separate public class for the meter name constant.
- Changes to the other publisher packages or to `HealthChecks.Prometheus.Metrics`.

## Acceptance criteria
- **AC-1**: A `ServiceCollection` calls `AddHealthChecks().AddOpenTelemetryPublisher()`, and the test builds the service provider. Expected: `GetService<IHealthCheckPublisher>()` returns a non-null instance, and `AddOpenTelemetryPublisher` returns the same `IHealthChecksBuilder` instance that it was called on.
- **AC-2**: The test reads `OpenTelemetryHealthCheckBuilderExtensions.METER_NAME`. Expected: the value is `"HealthChecks.Publisher.OpenTelemetry"`.
- **AC-3**: A `MeterListener` enables the instruments of the meter named `HealthChecks.Publisher.OpenTelemetry`. The test resolves the publisher as in AC-1. Then it publishes a `HealthReport` with one entry `"db"` whose status is Healthy, Degraded or Unhealthy, and it calls `MeterListener.RecordObservableInstruments()`. Expected: the instrument `healthcheck.status` reports exactly one `int` measurement with the tag `healthcheck.name` = `"db"`. Its value is 2 for Healthy, 1 for Degraded and 0 for Unhealthy.
- **AC-4**: The setup is the same as in AC-3. The entry `"db"` has `Duration` = `TimeSpan.FromMilliseconds(250)`. Expected: the instrument `healthcheck.duration` reports exactly one `double` measurement with the value `0.25` and the tag `healthcheck.name` = `"db"`. The test compares the value with a tolerance of 1e-9.
- **AC-5**: A `MeterListener.InstrumentPublished` callback captures the instruments of the meter named `HealthChecks.Publisher.OpenTelemetry`. Expected: the `healthcheck.status` instrument has `Unit` null, and the `healthcheck.duration` instrument has `Unit` `"s"`.
- **AC-6**: The setup is the same as in AC-3. The report has two entries, `"a"` (Healthy) and `"b"` (Unhealthy). Expected: `healthcheck.status` reports exactly two measurements: value 2 with `healthcheck.name` = `"a"`, and value 0 with `healthcheck.name` = `"b"`. Each measurement has exactly one tag.
- **AC-7**: The setup is the same as in AC-3. The test publishes one report with `"db"` Healthy, then a second report with `"db"` Unhealthy. Then it calls `RecordObservableInstruments()`. Expected: `healthcheck.status` reports exactly one measurement for `"db"`, with the value 0.
- **AC-8**: The setup is the same as in AC-3. The test publishes one report with `"a"` Healthy and `"b"` Degraded, then a second report with only `"a"` Unhealthy. Then it calls `RecordObservableInstruments()`. Expected: `healthcheck.status` reports 0 for `"a"` and 1 for `"b"`.
- **AC-9**: The setup is the same as in AC-3. No report has been published yet. The test calls `RecordObservableInstruments()`. Expected: neither `healthcheck.status` nor `healthcheck.duration` reports a measurement.
- **AC-10**: The setup is the same as in AC-3. The test publishes a report with `"db"` Healthy, disposes the service provider, and then calls `RecordObservableInstruments()`. Expected: the `MeterListener.MeasurementsCompleted` callback is called for both instruments, and no measurement is reported after the dispose.
- **AC-11**: The test calls `PublishAsync(null!, CancellationToken.None)` on the publisher. Expected: it throws `ArgumentNullException`.
- **AC-12**: The test runs `ApiApprovalTests` in `test/HealthChecks.Publisher.OpenTelemetry.Tests`. Expected: it passes. The approved file holds only the class `OpenTelemetryHealthCheckBuilderExtensions`, with the constant `METER_NAME` and the method `AddOpenTelemetryPublisher(this IHealthChecksBuilder builder)`.

## Constraints
- The constant is ALL_UPPER (`METER_NAME`), because the naming rule for constants in the repository's `.editorconfig` requires it.
- Follow ADR 0001 exactly. The meter name, the instrument names, the units, the value mapping and the tag name are a public format. Do not change them.
- The library targets `$(DefaultLibraryTargetFrameworks)` (`net8.0;netstandard2.0`). The tests target `net8.0;net9.0` from `test/Directory.Build.props`.
- The library must not reference `OpenTelemetry` or any `OpenTelemetry.*` package. It references `System.Diagnostics.DiagnosticSource` 8.0.x only for `netstandard2.0`.
- The publisher class is `internal`. The only public type is `OpenTelemetryHealthCheckBuilderExtensions`.
- The public constant `METER_NAME` is on `OpenTelemetryHealthCheckBuilderExtensions`, because ADR 0001 allows only that one public type.
- A check name that is missing from a later report keeps its last values. The reason: the .NET 8 `HealthCheckPublisherHostedService` can publish partial reports when registrations have different `Period` values.
- Each publisher instance creates its own `Meter`. Separate service providers do not share state.
- `test/HealthChecks.Publisher.OpenTelemetry.Tests` turns off parallel test runs with its `xunit.runner.json` (`parallelizeAssembly` false, `parallelizeTestCollections` false). The file is included as `Content` with `CopyToOutputDirectory`, as in `test/HealthChecks.UI.Tests`.
- Every test disposes its `MeterListener` and its service provider before it ends.
- A test's `MeterListener` enables only the instruments whose `Meter.Name` is `HealthChecks.Publisher.OpenTelemetry`.
- `PublishAsync` returns a completed `Task` and does no I/O. Concurrent calls to `PublishAsync` and to the observable callbacks must not throw.
- Tests use no network. Tests do not use `HealthCheckPublisherHostedService` timing. They call `PublishAsync` directly.
- The build has no warnings, the code follows the repository's format rules, and the work adds no suppressions and no vulnerable packages.
- The new project follows the layout of `src/HealthChecks.Publisher.Datadog`: the publisher at the project root, and the extensions in `DependencyInjection/`.

## Related work
- `doc/adr/0001-publish-health-check-results-as-opentelemetry-metrics.md` (Accepted): it decides the package, the dependency, the metric format and the public API that this spec implements.
- `src/HealthChecks.Prometheus.Metrics` (`LivenessPrometheusMetrics`): the status value mapping (0/1/2) and the duration in seconds follow it.
- `src/HealthChecks.Publisher.Datadog` and `test/HealthChecks.Publisher.Datadog.Tests`: the template for the project layout, the registration tests, the approved API file and the workflows.
- `test/HealthChecks.UI.Tests/xunit.runner.json` and `test/HealthChecks.UI.Tests/HealthChecks.UI.Tests.csproj`: the template for the setting that turns off parallel test runs.

## Open questions
- None
