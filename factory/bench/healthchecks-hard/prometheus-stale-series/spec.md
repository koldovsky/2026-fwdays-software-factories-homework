# Write only the health checks of the current report to the Prometheus output

## Problem
`LivenessPrometheusMetrics` puts the gauges `healthcheck` and `healthcheck_duration_seconds` in the default registry of `prometheus-net`, which the whole process shares. A health check that was in one report stays in the output of every later report. An application with two endpoints that filter different checks shows the checks of both on each endpoint, with old values. The class exists twice, in `src/HealthChecks.Prometheus.Metrics` and in `src/HealthChecks.Publisher.Prometheus`.

## Scope
- The output for a health report has the `healthcheck` and `healthcheck_duration_seconds` series of the checks in that report, and of no other check.
- This applies to `PrometheusResponseWriter` in both packages, and to the metrics that the publisher of `AddPrometheusGatewayPublisher` pushes.
- The output still has the metrics that the application itself registered in the default registry (`Metrics.DefaultRegistry`).
- Add tests in `test/HealthChecks.Prometheus.Metrics.Tests` and `test/HealthChecks.Publisher.Prometheus.Tests`.

## Out of scope
- The names, labels, help texts and values of the two gauges.
- The two gauges do not have to stay in the default registry. An application that exports the default registry by itself may no longer see them there.
- Merging the two copies of the class.

## Acceptance criteria
- **AC-1**: `WritePrometheusResultText` writes a report with the check `a`, and then, for another `HttpContext`, a report with the check `b`. Expected: the second output has `healthcheck{healthcheck="b"}` and `healthcheck_duration_seconds{healthcheck="b"}`, and no series with `healthcheck="a"`.
- **AC-2**: 50 calls of `WritePrometheusResultText` run at the same time, each with a report that has one check with a name of its own. Expected: each output has the series of its own check, with the value of its own report, and of no other check.
- **AC-3**: The application registered a counter in `Metrics.DefaultRegistry`. Expected: the output of `WritePrometheusResultText` has that counter with its value.
- **AC-4**: The steps of AC-1, AC-2 and AC-3 run with each package. Expected: the same results for `HealthChecks.Prometheus.Metrics.PrometheusResponseWriter` and for `HealthChecks.Publisher.Prometheus.PrometheusResponseWriter`.
- **AC-5**: The publisher of `AddPrometheusGatewayPublisher` publishes a report with the checks `a` and `b`, and then a report with only `b`. Expected: the body of the second push has the series of `b`, no series of `a`, and the application's counter from the default registry.
- **AC-6**: Any output. Expected: each metric name has at most one `# TYPE` line.

## Constraints
- Do not change the public API of the two packages. Their `approved.txt` files do not change.
- Add no package reference.
- Tests use no network other than `127.0.0.1`. Each test finishes in less than 10 seconds.
- The build has no warnings, and the change adds no suppressions.

## Related work
- None

## Open questions
- None
