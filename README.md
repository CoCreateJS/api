# @cocreate/api

A dynamic, multi-tenant API execution gateway, proxy engine, and webhook orchestration routing layer. It securely manages distributed integration architectures, allowing applications to configure, evaluate, and execute complex third-party API configurations and multi-step macro workflows on the fly. By coupling an Abstract Syntax Tree (AST) evaluation sandbox (`NativeSandbox`) with strict tenant environmental isolation, it transforms declarative configurations into low-latency outbound integrations and secure inbound webhooks without introducing cross-tenant data leaks.

The package ships both halves of the integration. On the client, third-party APIs are consumed declaratively through HTML5 attributes or through an equivalent JavaScript API. On the server, the gateway resolves credentials, evaluates configurations, and executes the outbound request, so API keys never reach the browser.

---

## Documentation

For complete API references, integration guides, webhook configuration, and usage examples, visit the **[CoCreate API Documentation](https://cocreatejs.com/docs/api)**.

## Table of Contents

- [Documentation](#documentation)
- [Features](#features)
- [Dynamic Operations Sandbox](#dynamic-operations-sandbox)
- [Installation](#installation)
- [Client Usage: HTML5 Attributes](#client-usage-html5-attributes)
- [Client Usage: JavaScript API](#client-usage-javascript-api)
- [Attribute Reference](#attribute-reference)
- [Server Usage](#usage)
- [How it Works](#how-it-works)
- [Architecture and Payload Specs](#architecture-and-payload-specs)
- [Security Implementations](#security-implementations)
- [How to Contribute](#how-to-contribute)
- [License](#license)

---

## Features

* **Abstract Syntax Tree (AST) Micro-Operators:** Evaluates functional configuration contexts inline, supporting expressive syntax tags (like `$data`, `$event`, `$actions`, and `$request`) along with custom business logic operators.
* **Declarative Client Interface:** Configures complete request and response cycles using HTML5 attributes, assembling payloads from form fields and mapping results back into the document without provider-specific code.
* **Tenant Environmental Isolation Firewall:** Guarantees cryptographic data partitioning by intercepting execution matrices and forcefully injecting bound `organizationId` and verified `host` values into core operations.
* **Real-Time WebSocket Integration Matrix:** Seamlessly hooks into live server networks (`socket`), listening for incoming `api` and `endpoint` actions and streaming real-time operational state payloads directly back to the client.
* **Dual Outbound Execution Vectors:** Wire-speeds native, pre-constructed HTTP payloads instantly, or dynamically builds custom multi-step outbound integrations by resolving runtime metadata against persistence layers.
* **Cryptographic Signatures & JWT Orchestration:** Features native, low-latency hooks to generate JSON Web Tokens (`$jwt`) using HMAC-SHA256, alongside timing-attack-safe webhook signature verification (`verifySignature`).
* **Sealed AST Runtime Sandbox:** Features a hardened utility matrix containing sandboxed global objects (`JSON`, `Array`, `Math`) and helper methods (like Base64 encoding/decoding and URL encoders), safely wrapping calculations outside the global scope.
* **Native Edge Stream Inspection:** Inspects active server response buffers automatically, failing back to a clean 200 OK only if macro pipelines didn't forcefully complete or close the stream.

---

## Dynamic Operations Sandbox

The engine evaluates standard properties and custom functional variables using a predefined sandbox layer. This allows configuration profiles to extract fields safely on the fly.

| Core Operator Scope | Extracted Source Value |
| --- | --- |
| **`$data`** | Extracts standard key parameters from the active input execution payload (`data`). |
| **`$event`** | Parses raw incoming JSON parameters transmitted via active webhook streams. |
| **`$actions`** | Exposes an array of historical execution artifacts from previous macro pipeline links. |
| **`$request` / `$header`** | Exposes underlying HTTP request properties, methods, and incoming network parameters. |
| **`$jwt`** | Triggers an active cryptographic signing loop, building a secure JWT token from properties. |

---

## Installation

```bash
npm install @cocreate/api
```

---

## Usage

The API engine is consumed two ways. On the client, integrations are declared entirely with HTML5 attributes or driven through the JavaScript API. On the server, the gateway resolves credentials, evaluates configurations, and performs the outbound request.

---

## Client Usage: HTML5 Attributes

The client requires no provider-specific code. Declaring a provider on a container registers it, and every element carrying that provider's attributes contributes a field to the outbound payload or receives a field from the response.

### Declare the Provider

```html
<form api="stripe"></form>
```

The value of `api` is the provider name. It becomes the attribute prefix used by every field, the action name used to trigger the request, and the payload key sent over the socket. `module` is accepted as an alias.

### Build a Request

Each participating element declares the method it belongs to and the path it populates.

```html
<form api="stripe">
	<input stripe="customers.create" stripe-key="email" />
	<input stripe="customers.create" stripe-key="metadata.workspace" value="production" hidden />

	<button actions="stripe.customers.create">Create customer</button>
</form>
```

Clicking the button collects every `[stripe="customers.create"]` element in the form, reads each value, and assembles the payload from the `stripe-key` paths:

```json
{
	"method": "stripe.customers.create",
	"stripe": {
		"email": "developer@CoCreateJS.com",
		"metadata": { "workspace": "production" }
	},
	"status": "await"
}
```

Keys use dot notation for nesting and bracket notation for indexes, so `messages[0].content` and `metadata.workspace` both resolve to nested objects. A key ending in `[]` appends to an array, allowing several elements to contribute entries to the same collection.

### Receive a Response

An element marked `-request="false"` is excluded from the outbound payload and used only to receive a value from the response.

```html
<input
	stripe="customers.create"
	stripe-key="id"
	stripe-request="false"
	hidden />
```

When the response arrives, the value at that path is written into the element. Use `-response="false"` for the inverse: a field that is sent but never overwritten. A key of `{}` maps the entire provider payload rather than a single path.

### Chain the Result

Because the response is written with the standard value pipeline, any binding module can react to it.

```html
<input
	stripe="customers.create"
	stripe-key="id"
	stripe-request="false"
	input-query="$document #customer-id"
	input.value="$value"
	hidden />
```

### Choose the Trigger

By default a request runs only when the action fires. `-event` opts the element into additional triggers.

```html
<input
	currency="rates.read"
	currency-key="base"
	currency-event="input, onload" />
```

Available trigger types are `action`, `input`, `onload`, `nodeObserver`, and `attributeObserver`.

### Scope and Endpoints

Fields are collected from the nearest ancestor `form`, or from the document when the element is not inside one, so several independent integrations can coexist on one page. Elements inside a `[template]` are skipped, keeping templates out of live payloads.

The provider action names a configured endpoint. Supplying the provider's `-method` attribute selects direct execution; the action then names the path.

```html
<input stripe="customers.create" hidden />
<input stripe="customers" stripe-method="post" hidden />
```

These produce `api.stripe.customers.create` (configured endpoint) and
`api.stripe.customers` with `method: "post"` (direct `POST /customers`).

### Render Errors

When the gateway returns an error, the client renders it into any template matching the provider name, receiving `type`, `method`, `status`, and `message`.

```html
<div template="stripe-error">{{message}}</div>
```

---

## Client Usage: JavaScript API

The same pipeline is available programmatically for providers that need registration options, custom handlers, or imperative execution.

### Register a Provider

```javascript
import api from "@cocreate/api";

api.init({
	name: "stripe",
	endPoints: {},
	options: { socket: true }
});
```

Calling `init()` without arguments scans the document for `[api]` and `[module]` elements and registers each provider it finds. Registration also creates the socket connection unless `options.socket` is `false`.

### Execute a Request

```javascript
api.request({
	name: "stripe",
	endpoint: "customers.create",
	form: document.querySelector("#billing"),
	type: "action"
});
```

### Work With the Payload Directly

```javascript
const data = await api.getData({
	name: "stripe",
	endpoint: "customers.create",
	form: document.querySelector("#billing")
});

await api.send({ name: "stripe", endpoint: "customers.create", data });
```

`send()` puts the provider in the second execute segment and the endpoint in the remaining segments. Without `method`, those segments name the configured endpoint. With `method`, they encode a direct HTTP path. The correlated response remains under the provider property (`stripe`).

For direct API calls, provide an HTTP method and path through the client endpoint option, for example `api.send({ name: "stripe", endpoint: "/customers", method: "post", data })`. The client serializes the path into `execute` and does not send a separate `endpoint` envelope field.

### Custom Handlers

If a registered module defines a handler for a method, its `request` and `response` functions take precedence over the default collection and mapping behavior. This is the extension point for providers needing bespoke serialization, such as third-party SDK elements.

---

## Server Usage

### Module Initialization

Bind the API framework directly during the bootstrapping phase of your core `CoCreateServer` application matrix.

```javascript
import apiGateway from '@cocreate/api';
import { CoCreateServer } from '@cocreate/cluster';

// Boot the primary application server instance
const serverContext = await CoCreateServer.start();

// Initialize the API engine and register WebSocket listeners
await apiGateway.init(serverContext);
```

### Direct Programmatic API Execution

Execute complex third-party outbound macro operations using unified integration objects.

```javascript
import apiGateway from '@cocreate/api';

const payload = {
  execute: "api.stripe.v1.customers",
  organizationId: "64b9a32e18f21bc56789abcd",
  method: "post",
  stripe: {
    email: "$data.userEmail",
    metadata: {
      workspace: "production"
    }
  },
  userEmail: "developer@CoCreateJS.com"
};

const result = await apiGateway.send(payload);
```

For a configured endpoint, omit `method` and use its exact name in `execute`,
for example `api.stripe.customers.create`. Endpoint names with multiple dot
segments are joined exactly. Direct path segments are separated by dots in
`execute`; percent-encode literal dots as `%2E` and other special characters
within a path segment. For example, `/files/report.json` is
`api.stripe.files.report%2Ejson` with `method: "get"`.

---

## Attribute Reference

`name` refers to the provider declared by the `api` attribute, for example `stripe` or `openai`.

| Attribute | Role |
| --- | --- |
| `api="name"` | Declares and registers the provider. `module` is an accepted alias. |
| `name="method"` | Marks the element as a participant in that method's request and response. |
| `name-key="path"` | Path the element populates or receives. Supports dot and bracket notation, `[]` to append to an array, and `{}` for the entire payload. |
| `name-event="types"` | Trigger types that perform a request: `action`, `input`, `onload`, `nodeObserver`, `attributeObserver`. Defaults to `action`. |
| `name-request="false"` | Excludes the element from the outbound payload, making it response-only. |
| `name-response="false"` | Excludes the element from response mapping, making it request-only. |
| `name-endpoint="endpoint.name"` | Selects a configured endpoint name on the client; it is serialized into `execute`, not sent as an envelope field. |
| `name-method="post"` | Selects direct execution and supplies the HTTP method; path segments come from the provider action. |
| `query` | Flags the request as a query. |
| `template_id="id"` | Renders the response through the matching template instead of setting a value. |
| `actions="name.method"` | Triggers the request, and participates in action chains. |

### Notes

* Fields are gathered from the nearest ancestor `form`, falling back to the document.
* Elements inside a `[template]` are excluded from payload collection.
* Elements carrying an `actions` attribute are skipped during response mapping so that chained behavior is not overwritten.
* Requests are sent with broadcasting disabled, so a payload is never echoed to other clients.

---

## How it Works

1. **Bootstrap & Event Binding:** During `init()`, the module hooks directly into the server's WebSocket framework (`socket`), capturing incoming `api` and `endpoint` event signals to route them to the execution handler.
2. **Context and Firewall Initialization:** For every outbound execution, the engine evaluates the parameters against a parent context firewall. Security profiles match inbound connections against verified socket bounds, locking `organizationId` and `host` configurations.
3. **Macro Configuration Resolving:** The engine sends queries through the CRUD synchronization layer to match configuration files against stored endpoints or active integration details inside the database collection.
4. **AST Matrix Processing:** The router recursively scans headers, parameters, and bodies via `processOperators()`. Found strings matching active variables (such as `$` prefixes) are securely compiled in the isolated `NativeSandbox` environment.
5. **Outbound Network Fetching:** The system builds the request profile, forcefully sets content headers, maps an `AbortController` timeout circuit breaker (15-second cutoff), and executes the request using the runtime's native `fetch` implementation.
6. **Payload Delivery & Webhook Dispatching:** Webhook targets matching inbound edge rules validate security values, execute configured workflows sequentially, and return structured responses.

---

## Architecture and Payload Specs

### Unified Payload Object Schema

The API engine relies on flat, declarative payload objects passed through the execution pipeline.

| Field Element | Type | Role |
| --- | --- | --- |
| `organizationId` | `String` | **Required.** Targets the tenant profile used to resolve integrations and credentials. |
| `execute` | `String` | **Required.** `api.<provider>.<endpoint>`; with `method`, remaining segments encode a direct path. |
| `method` | `String` | Required for direct execution; validated as a supported HTTP method. Omit it for configured endpoint lookup. |
| `[providerName]` | `Object` | Provider-specific input object (for example `stripe`) that is processed through the AST engine. |

### Context Engine Parameter Schema

The API engine creates an execution context for every request.

| Field Element | Type | Role |
| --- | --- | --- |
| `data` | `Object` | Input payload supplied to the execution pipeline. |
| `event` | `Object` | Parsed webhook request body. |
| `actions` | `Array` | Results accumulated from previous workflow steps. |
| `organizationId` | `String` | Tenant identifier. |
| `host` | `String` | Verified tenant host used for isolation. |
| `crud` / `socket` | `Object` | References to the CRUD layer and WebSocket manager. |

---

## Security Implementations

> [!WARNING]
> Parent execution context always overrides incoming payload values to prevent cross-tenant access or privilege escalation.

### Context Sandboxing

Internal services such as `crud` and `socket` intercept execution arguments and automatically enforce the authenticated tenant context. Even if a malicious configuration attempts to override tenant information, the runtime replaces it with the verified execution context.

### Timing-Safe Signature Verification

Inbound webhooks configured with authentication rules are validated using `crypto.timingSafeEqual`, preventing timing attacks during signature verification.

---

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
## HTTP entrance

Inbound API payloads use the central Cluster HTTP transport, which resolves organization scope and authorizes before calling `server.api.send`. API request envelopes use `execute: "api.<provider>.<endpoint>"`, put provider input and result under `<provider>`, and use `method` only for direct paths. Configured endpoints are authorized by their endpoint name; direct requests require an explicit `$direct` authorization branch because they bypass endpoint records. Responses set `success` and preserve request correlation and envelope metadata. Provider names that collide with reserved envelope properties are rejected. The API service retains `webhook(req, res)` for its dedicated inbound webhook contract.

The client `send()` method is the CoCreate Socket transport entry. The server `execute()` method resolves and executes the configured provider request. The existing webhook AST owns provider signature verification.
