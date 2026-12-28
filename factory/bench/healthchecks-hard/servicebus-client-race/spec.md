# Create each Service Bus client once when health checks run at the same time

## Problem
The health checks in `src/HealthChecks.AzureServiceBus` share their clients through `ClientCache`. ASP.NET Core runs health checks at the same time. When several checks for one namespace start and the cache is empty, each of them creates a client, and all but one are thrown away. A management client that is thrown away is not disposed, and each extra `ServiceBusClient` can open its own connection.

## Scope
- For one cache key and client type, checks that run at the same time create one client and share it.
- This applies to the `ServiceBusClient`, the `ServiceBusAdministrationClient` and the `ServiceBusReceiver`, in all the health checks of the package.
- A creation that fails is not remembered.
- Add tests in `test/HealthChecks.AzureServiceBus.Tests`.

## Out of scope
- Clients are still kept for the life of the process. No expiry.
- The keys of the cache.
- The other packages of the repository.

## Acceptance criteria
- **AC-1**: 20 queue checks with peek mode, for the same new connection string and queue, start at the same time, and `ServiceBusClientProvider.CreateClient` takes 200 milliseconds. Expected: `CreateClient` is called once, `CreateReceiver` is called once, and all 20 results are `HealthStatus.Healthy`.
- **AC-2**: 20 queue checks without peek mode, for the same new connection string, start at the same time, and `CreateManagementClient` takes 200 milliseconds. Expected: `CreateManagementClient` is called once, and all 20 results are `HealthStatus.Healthy`.
- **AC-3**: `CreateClient` or `CreateManagementClient` throws. Expected: the result has the failure status of the registration, and `result.Exception` is the exception that the provider threw.
- **AC-4**: After the failure in AC-3, a new check with the same connection string runs, and the provider now returns a client. Expected: the provider is called again, and the result is `HealthStatus.Healthy`.
- **AC-5**: `CreateClient` for one connection string does not return for a long time. Expected: a check for another connection string completes in less than 5 seconds.
- **AC-6**: After a check created a client, another check with the same connection string and another queue runs. Expected: no new client is created.

## Constraints
- Do not change the public API of the package. `HealthChecks.AzureServiceBus.approved.txt` does not change.
- The behavior is the same in the builds for `net8.0` and `netstandard2.0`. Keep both target frameworks.
- Add no package reference to the library.
- Tests use no network: they use a test `ServiceBusClientProvider`. Each test finishes in less than 10 seconds.
- The build has no warnings, and the change adds no suppressions.

## Related work
- None

## Open questions
- None
