# Accept PS256 in id_token_signing_alg_values_supported in the OpenID Connect server health check

## Problem
`OpenIdConnectServerHealthCheck` downloads the discovery document and calls `DiscoveryEndpointResponse.ValidateResponse`. That method calls `ValidateRequiredValues(SigningAlgorithmsSupported, OidcConstants.ALGORITHMS_SUPPORTED, OidcConstants.REQUIRED_ALGORITHMS)`. `OidcConstants.REQUIRED_ALGORITHMS` is `["RS256"]`, so `id_token_signing_alg_values_supported` must contain `RS256`. Some identity servers sign only with PS256. One example is Duende IdentityServer with `SecurityAlgorithms.RsaSsaPssSha256`. Their discovery document has `"id_token_signing_alg_values_supported": ["PS256"]`. For these servers the health check reports the failure status with the message `Invalid discovery response - 'id_token_signing_alg_values_supported' must contain the following values: RS256!`, even though the server is healthy.

## Scope
- In `src/HealthChecks.OpenIdConnectServer/DiscoveryEndpointResponse.cs`, change the validation of `SigningAlgorithmsSupported`. It passes when the array contains at least one of `RS256` and `PS256`.
- Change `OidcConstants.REQUIRED_ALGORITHMS` in `src/HealthChecks.OpenIdConnectServer/OidcConstants.cs` to hold `RS256` and `PS256`, in that order.
- On a validation failure, use the existing "one of" message format (`GetMissingRequiredValuesExceptionMessage`) for `id_token_signing_alg_values_supported`.
- Update the existing test `discovery_endpoint_response_should.be_invalid_when_required_id_token_signing_alg_values_supported_is_missing` in `test/HealthChecks.OpenIdConnectServer.Tests/Functional/DiscoveryEndpointResponseTests.cs` so that it expects the new message.
- In `src/HealthChecks.OpenIdConnectServer/README.md`, add one sentence that says the check accepts `RS256` or `PS256` in `id_token_signing_alg_values_supported`.

## Out of scope
- Other signing algorithms (for example ES256, RS384 or PS384).
- A public option that lets the caller set the accepted algorithms.
- Downloading or validating the JWKS document (`jwks_uri`).
- Changes to the validation of `issuer`, `authorization_endpoint`, `jwks_uri`, `response_types_supported` or `subject_types_supported`.
- Changes to the `AddOpenIdConnectServer` / `AddIdentityServer` registration methods.

## Acceptance criteria
- **AC-1**: `DiscoveryEndpointResponse.ValidateResponse()` is called on a response with a non-empty `Issuer`, `AuthorizationEndpoint` and `JwksUri`, `ResponseTypesSupported = ["code", "id_token", "id_token token"]`, `SubjectTypesSupported = ["public"]` and `SigningAlgorithmsSupported = ["PS256"]`. Expected: no exception is thrown.
- **AC-2**: `DiscoveryEndpointResponse.ValidateResponse()` is called on the same response as in AC-1, but with `SigningAlgorithmsSupported = ["RS256"]`. Expected: no exception is thrown.
- **AC-3**: `DiscoveryEndpointResponse.ValidateResponse()` is called on the same response as in AC-1, but with `SigningAlgorithmsSupported = ["RS256", "PS256"]`. Expected: no exception is thrown.
- **AC-4**: `DiscoveryEndpointResponse.ValidateResponse()` is called on the same response as in AC-1, but with `SigningAlgorithmsSupported = ["ES256"]`. Expected: an `ArgumentException` is thrown with the message `Invalid discovery response - 'id_token_signing_alg_values_supported' must be one of the following values: RS256,PS256!`.
- **AC-5**: `DiscoveryEndpointResponse.ValidateResponse()` is called on the same response as in AC-1, but with `SigningAlgorithmsSupported = [""]`. Expected: an `ArgumentException` is thrown with the message `Invalid discovery response - 'id_token_signing_alg_values_supported' must be one of the following values: RS256,PS256!`.
- **AC-6**: `DiscoveryEndpointResponse.ValidateResponse()` is called on the same response as in AC-1, but with `SigningAlgorithmsSupported` set to `null`. Expected: an `ArgumentException` is thrown with the message `Invalid discovery response - 'id_token_signing_alg_values_supported' must be one of the following values: RS256,PS256!`.
- **AC-7**: `OpenIdConnectServerHealthCheck.CheckHealthAsync` runs with an `HttpClient` whose handler is local (an in-process stub handler, or a server on `127.0.0.1`). The client returns `200 OK` with a JSON discovery document: `issuer`, `authorization_endpoint` and `jwks_uri` set, `"response_types_supported": ["code", "id_token", "id_token token"]`, `"subject_types_supported": ["public"]` and `"id_token_signing_alg_values_supported": ["PS256"]`. Expected: the result status is `HealthStatus.Healthy`.
- **AC-8**: The existing validation tests in `discovery_endpoint_response_should` still pass, apart from the updated message in `be_invalid_when_required_id_token_signing_alg_values_supported_is_missing`. These tests check the issuer, authorization endpoint, JWKS URI, response types and subject types, `be_valid_when_all_required_values_are_provided` and `be_valid_when_dynamic_openid_provider_check_is_disabled_and_required_response_types_supported_are_missing`. Expected: all pass, with their current expected messages.

## Constraints
- Do not change the public API. `DiscoveryEndpointResponse` and `OidcConstants` are `internal`. `HealthChecks.OpenIdConnectServer.approved.txt` (`ApiApprovalTests`) must not change.
- Keep the target frameworks `$(DefaultLibraryTargetFrameworks)`. Add no new package reference.
- Keep the existing naming in `OidcConstants`: members are ALL_UPPER (for example `REQUIRED_ALGORITHMS`).
- Tests must not use the network. Do not use `oidc_server_healthcheck_should.be_healthy_if_oidc_server_is_available` in a criterion, because it needs a real server on `localhost:8888`.
- The build has no warnings, the format check passes, and the change adds no suppressions.

## Related work
- None

## Open questions
- None
