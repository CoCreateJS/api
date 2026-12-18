# @cocreate/api

Server-side, multi-tenant API execution gateway for configured third-party integrations, endpoints and webhooks. API resolves stored configuration records and delegates execution to the shared CoCreate Evaluate runtime.

## Installation

```bash
npm install @cocreate/api
```

## Initialization

```javascript
import api from "@cocreate/api";

const gateway = await api.init(server);
```

The module receives its database, evaluation and response delivery services from the initialized server. It has no direct runtime dependencies or browser bundle.

## Execute an API

```javascript
const result = await gateway.send({
    execute: "api.stripe.customers.create",
    organizationId,
    host,
    data: {
        email: "developer@example.com"
    }
});
```

The execution operation is `api.<provider>[.<endpoint>]`. The provider name identifies an enabled record in the `apis` array. When an endpoint is specified, the remaining dot-separated segments identify its exact configured name in the `endpoints` array, scoped by the provider's `uuid` through `apiId`.

Without an endpoint name, the API definition itself is evaluated. With an endpoint name, the endpoint definition is evaluated with `apiConfig` in scope. Request construction, authentication, fetching and response transformations are defined by the evaluated configuration and shared server services.

The execution payload is returned and delivered through `server.send`. Execution errors are appended to the payload's `error` array and set `success` to false.

## Client integration

Client applications use the generic CoCreate Elements `data-prefix` and Send mechanisms to assemble and dispatch API execution payloads. This package no longer registers browser actions, provider-specific attributes or a client-side API interface.

## Webhooks

The server exposes `gateway.webhook(request, response, requestUrl)` for inbound HTTP webhooks. It resolves the organization from the hostname, looks up an enabled webhook by path, optionally resolves its associated API configuration by `apiId`, and evaluates the webhook definition with the original request, response and URL in scope.

Webhook authentication and signature verification belong to the configured execution logic. Missing organizations or configurations return HTTP 404; unhandled execution errors return HTTP 500 when headers have not been sent.

## Server interface

| Function | Purpose |
| --- | --- |
| `init(server)` | Bind server services and return the API interface. |
| `send(data, parentContext)` | Resolve and evaluate API or endpoint configuration. |
| `getApiConfig(data, name)` | Retrieve an enabled API configuration within the organization. |
| `webhook(request, response, requestUrl)` | Resolve and execute an inbound webhook. |

The package default export contains `init`. All four functions are also named exports.

## Tenant context

When supplied, parent execution context takes precedence for non-null organization and host values. Database lookups are scoped to the resolved organization. Authentication and authorization must be enforced by the surrounding server execution boundary and applicable configuration.

## Tests

```bash
npm test
```

The server regression tests use the neighboring CoCreate Evaluate workspace checkout.

## Documentation

[CoCreate API documentation](https://cocreatejs.com/docs/api)

## How to Contribute

We encourage contributions to all CoCreate libraries. Please see our **[CONTRIBUTING.md](https://github.com/CoCreateJS/api/blob/master/CONTRIBUTING.md)** guide for development workflows and contribution guidelines.

If you discover a bug or would like to request a feature, please open an issue on our **[GitHub Issues](https://github.com/CoCreateJS/api/issues)** tracker.

For complete API documentation, integration examples, and webhook guides, visit:

https://cocreatejs.com/docs/api

---

## License

This software is dual-licensed under the GNU Affero General Public License version 3 (AGPLv3) and a commercial license.

- **Open Source Use:** For open-source projects and non-commercial use, this software is available under the AGPLv3. For the full license text, see the LICENSE file.
- **Commercial Use:** Commercial users must obtain a commercial license. Commercial licenses are available when signing up for an API key through the CoCreate platform.
