/********************************************************************************
 * Copyright (C) 2023-2026 CoCreate and Contributors.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 ********************************************************************************/

/**
 * @file Core API Handler module for dynamic multi-tenant integrations, webhook routing, and AST macro pipeline execution.
 * @module @cocreate/api-handler
 */

import { URL } from 'node:url';
import { evaluateAsync } from '@cocreate/evaluate';
import { kms } from '@cocreate/kms/server';
import {
    documentSelector,
    objectToSearchParams,
    searchParamsToObject
} from '@cocreate/utils';

let server = null;
let db = null;

function sendToServer(data) {
    const envelope = { ...data };
    return server.send(envelope);
}

const API = {
    send,
    webhook,
    getApiConfig
};

/**
 * Binds server core services. Socket access is resolved when a request runs.
 *
 * @async
 * @param {Object} Server - Core server instance containing CRUD and, later, a socket manager on workers.
 * @param {Object} Server.db - Database CRUD service operator.
 * @returns {Promise<Object>} Exported API interface.
 * @public
 * @environment server
 */
export async function init(Server) {
    server = Server;
    db = server.db;

    return API;
}

function createEvaluationPayload(context) {
    const payload = {
        ...(context.payload && typeof context.payload === "object" ? context.payload : {})
    };
    const runtimeValues = {
        event: context.event,
        request: context.request,
        response: context.response,
        header: context.request?.headers || context.header || {},
        searchParams: context.searchParams,
        organization: context.organization,
        organizationId: context.organizationId,
        host: context.host,
        key: context.key,
        config: context.config
    };
    for (const [key, value] of Object.entries(runtimeValues)) {
        if (value !== undefined) payload[key] = value;
    }
    return payload;
}

function createAdditionalBindings(config) {
    return {
        ...(config || {}),
        documentSelector,
        objectToSearchParams,
        searchParamsToObject,
        Buffer,
        kms
    };
}

/**
 * Resolves endpoint definitions, executes AST macros, and sends provider HTTP requests.
 *
 * @async
 * @param {Object} data - API execution envelope.
 * @param {string} data.execute - Provider operation, such as `api.stripe`.
 * @param {string} [data.url] - Optional pre-formatted target HTTP endpoint URL (Direct Execution Path).
 * @param {string} [data.method] - HTTP method (e.g., 'post'). A matched endpoint configuration may override it.
 * @param {string} [data.endpoint] - Stored endpoint name (e.g., 'create-customer') or direct API path (e.g., '/v1/customers').
 * @param {*} [data.data] - Request content passed to the external API.
 * @param {Object} [data.searchParams] - Query parameters appended to the request URL.
 * @param {Object} [data.headers] - Custom HTTP header directives.
 * @param {number} [data.timeout=15000] - Request timeout in milliseconds.
 * @param {string} [data.organizationId] - Multi-tenant organization identifier.
 * @param {string} [data.host] - Target host domain.
 * @param {Object|null} [parentContext=null] - Parent evaluation payload context when nested.
 * @returns {Promise<Object>} The mutated execution envelope, with response content assigned to `data.data`.
 * @throws {Error} If required directives are missing, provider configuration is invalid, or HTTP dispatch fails.
 * @public
 * @environment server
 */
export async function send(data, parentContext = null) {
    try {
        const orgId = parentContext?.organizationId || data.organizationId;
        const host = parentContext?.host || data.host;

        const operation = typeof data.execute === "string" ? data.execute.trim() : "";
        const apiName = operation.startsWith("api.") ? operation.slice(4).trim() : "";
        if (!apiName) {
            throw new Error("API execution requires an execute operation in the form 'api.<provider>'.");
        }
        const endpoint = data.endpoint?.trim() || "";
        const payloadUrl = typeof data.url === "string"
            ? data.url.trim()
            : data.url || "";
        const apiConfig = apiName
            ? await getApiConfig({ organizationId: orgId, host }, apiName)
            : {};

        if (!endpoint && !payloadUrl && !apiConfig.endpoint && !apiConfig.url) {
            throw new Error("API execution request requires either 'endpoint' or 'url'.");
        }

        let endpointConfig = {};

        // Every endpoint value can identify a reusable endpoint configuration.
        // When no matching name exists, the value itself becomes the API path.
        if (endpoint && apiConfig.uuid) {
            const endpointFilter = {
                api_id: { $in: [apiConfig.uuid, apiConfig._id].filter(Boolean) },
                name: endpoint,
                enabled: true
            };
            if (data.method?.trim()) {
                endpointFilter.method = data.method.trim().toLowerCase();
            }

            const endpointQuery = {
                execute: 'db.object.read',
                array: 'endpoints',
                organizationId: orgId,
                host,
                filter: {
                    query: endpointFilter,
                    limit: 1
                }
            };

            const endpointResponse = await db.execute(endpointQuery);
            endpointConfig = endpointResponse?.object?.[0] || {};
        }

        const apiContext = {
            ...(parentContext || {}),
            payload: data,
            event: parentContext?.event || {},
            organizationId: orgId,
            host,
            key: apiConfig.key,
            config: apiConfig
        };

        // Requests layer from general to specific: payload, API configuration,
        // then the matched endpoint as the authoritative macro override.
        const requestData = endpointConfig.data ?? apiConfig.data ?? data.data;
        const {
            headers: providerHeaders,
            data: providerData,
            endpoint: providerEndpoint,
            url: providerUrl,
            method: providerMethod,
            ...providerVariables
        } = apiConfig;
        let request = {
            // Provider-native variables must exist in the execution envelope
            // before endpoint and header AST expressions are evaluated.
            ...providerVariables,
            ...data,
            ...endpointConfig,
            method: endpointConfig.method?.trim() || apiConfig.method?.trim() || data.method?.trim(),
            endpoint: endpointConfig.endpoint || apiConfig.endpoint || endpoint,
            // URL configurations may be AST objects. Preserve them until the
            // request is evaluated, then normalize the resolved string below.
            url: endpointConfig.url || apiConfig.url || payloadUrl,
            headers: {
                ...(data.headers || {}),
                ...(providerHeaders || {}),
                ...(endpointConfig.headers || {})
            },
            timeout: endpointConfig.timeout ?? apiConfig.timeout ?? data.timeout ?? 15000,
            searchParams: endpointConfig.searchParams ?? apiConfig.searchParams ?? data.searchParams
        };

        // Request data may depend on named actions, so append it after the
        // endpoint definition to preserve sequential AST evaluation.
        delete request.data;
        request.data = requestData;

        request = await evaluateAsync({
            executeAST: request,
            payload: createEvaluationPayload(apiContext),
            sandbox: createAdditionalBindings(apiContext.config)
        });

        if (request.resolved) {
            data.data = request.data
            sendToServer(data);
            return data;
        }

        let url = request.url?.trim();
        if (!url) {
            throw new Error(`Configuration missing 'url' for API '${apiName || "direct"}'.`);
        }

        if (request.endpoint) {
            url = url.endsWith("/") ? url.slice(0, -1) : url;
            url += request.endpoint.startsWith("/") ? request.endpoint : `/${request.endpoint}`;
        }

        const searchParams = objectToSearchParams(request.searchParams);
        url += searchParams && url.includes("?") ? `&${searchParams.slice(1)}` : searchParams;

        const resolvedHttpMethod = request.method?.trim().toUpperCase();
        if (!resolvedHttpMethod) {
            throw new Error(`Configuration missing 'method' for API '${apiName || "direct"}'.`);
        }
        const options = {
            method: resolvedHttpMethod,
            headers: request.headers,
            timeout: request.timeout
        };

        if (!["GET", "HEAD"].includes(resolvedHttpMethod) && request.data !== undefined) {
            if (typeof request.data === 'object' && request.data !== null) {
                options.body = request.encoding === "form"
                    ? objectToSearchParams(request.data, false)
                    : JSON.stringify(request.data);
                if (!options.headers["Content-Type"] && !options.headers["content-type"]) {
                    options.headers["Content-Type"] = "application/json; charset=utf-8";
                }
            } else {
                options.body = String(request.data);
            }
        }

        const response = await makeHttpRequest(url, options);
        data.data = await parseResponseData(response);

        sendToServer(data);
        return data;
    } catch (error) {
        if (!Array.isArray(data.error)) {
            data.error = data.error ? [data.error] : [];
        }
        data.error.push(error.message);

        if (error.response) {
            data.status = error.response.status;
            data.statusText = error.response.statusText;
            data.responseData = error.response.data;
        }
        sendToServer(data);
        return data;
    }
}

/**
 * Processes incoming HTTP webhook requests, verifies HMAC/JWT security signatures, and executes pipelines.
 *
 * @async
 * @param {Object} req - Native Node.js HTTP incoming request stream.
 * @param {Object} res - Native Node.js HTTP server response stream.
 * @returns {Promise<void>}
 * @public
 * @environment server
 */
export async function webhook(req, res) {
    try {
        const urlObject = new URL(`http://${req.headers.host}${req.url}`);
        const hostname = urlObject.hostname;

        let organization;
        try {
            organization = await server.db.getOrganization({ host: hostname });
        } catch {
            res.writeHead(404, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: "Organization mapping not found" }));
        }

        const webhookPath = urlObject.pathname.replace(/^\/webhooks\//, "");

        const webhookQuery = {
            execute: 'db.object.read',
            array: 'webhooks',
            organizationId: organization.uuid,
            host: hostname,
            filter: {
                query: { path: webhookPath, enabled: true },
                limit: 1
            }
        };

        const webhookResponse = await db.execute(webhookQuery);
        const webhookConfig = webhookResponse?.object?.[0];

        if (!webhookConfig) {
            res.writeHead(404, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: `Webhook configuration for path '${webhookPath}' not found.` }));
        }

        let apiConfig = {};
        if (webhookConfig.api_id) {
            const apiResponse = await db.execute({
                execute: 'db.object.read',
                array: 'apis',
                organizationId: organization.uuid,
                host: hostname,
                filter: {
                    query: { ...documentSelector(webhookConfig.api_id), enabled: true },
                    limit: 1
                }
            });
            apiConfig = apiResponse?.object?.[0] || {};
        }

        const context = {
            payload: { data: req.body },
            request: req,
            response: res,
            searchParams: searchParamsToObject(urlObject.searchParams),
            host: hostname,
            organization,
            organizationId: organization.uuid,
            key: apiConfig.key,
            config: apiConfig
        };

        const result = await evaluateAsync({
            executeAST: webhookConfig,
            payload: createEvaluationPayload(context),
            sandbox: createAdditionalBindings(context.config)
        });

        if (res && !res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
                message: "Webhook processed successfully",
                payload: result
            }));
        }
    } catch (error) {
        if (res && !res.writableEnded) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Invalid webhook request format", message: error.message }));
        }
    }
}

/**
 * Low-level HTTP dispatch utility wrapping native `fetch` with AbortController timeout handling.
 *
 * @async
 * @param {string} url - Absolute target URL endpoint.
 * @param {Object} [options={}] - Fetch request options (method, headers, body, signal).
 * @param {number} [options.timeout=15000] - Timeout threshold in milliseconds before aborting.
 * @returns {Promise<Response>} Native fetch Response instance.
 * @throws {Error} Throws HTTP error status or network timeout error.
 * @public
 * @environment server
 */
export async function makeHttpRequest(url, options) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeout || 15000);
    options.signal = controller.signal;

    try {
        const response = await fetch(url, options);
        clearTimeout(timeoutId);

        if (!response.ok) {
            const text = await response.text();
            const providerError = parseXmlError(text);
            const detail = providerError?.message;
            const code = providerError?.code;
            const error = new Error(
                detail
                    ? `${code ? `${code}: ` : ""}${detail}`
                    : `HTTP error! Status: ${response.status} ${response.statusText}`
            );
            error.response = {
                status: response.status,
                statusText: response.statusText,
                data: text,
                error: providerError
            };
            throw error;
        }
        return response;
    } catch (error) {
        clearTimeout(timeoutId);
        throw error;
    }
}

function decodeXmlText(value) {
    if (value === undefined) return undefined;
    return value
        .replace(/&#x([\da-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(parseInt(decimal, 10)))
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&");
}

function getXmlTagValue(xml, tagName) {
    if (!xml || typeof xml !== "string") return undefined;
    const match = xml.match(
        new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i")
    );
    return match ? decodeXmlText(match[1].trim()) : undefined;
}

function parseXmlError(text) {
    if (!text || typeof text !== "string" || !text.trimStart().startsWith("<")) {
        return undefined;
    }

    const code = getXmlTagValue(text, "Code");
    const message = getXmlTagValue(text, "Message");
    const requestId = getXmlTagValue(text, "RequestId") ||
        getXmlTagValue(text, "RequestID");

    if (!code && !message && !requestId) return undefined;
    return { code, message, requestId };
}

async function parseResponseData(response) {
    const text = await response.text();
    if (!text) return null;

    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

/**
 * Queries database storage for provider connection credentials and API configuration settings.
 *
 * @async
 * @param {Object} data - Context object containing search criteria.
 * @param {string} [data.organizationId] - Target organization ID (resolves via hostname if absent).
 * @param {string} [data.host] - Target host domain.
 * @param {string} name - API provider identifier (e.g., 'stripe', 'openai', 'twilio').
 * @returns {Promise<Object>} Standardized API configuration object containing key, url, and headers.
 * @throws {Error} If organization mapping fails or integration settings do not exist.
 * @public
 * @environment server
 */
export async function getApiConfig(data, name) {
    let { organizationId: orgId, host } = data || {};

    if (!orgId) {
        const organization = await server.db.getOrganization(data);
        if (organization?.error) throw new Error(organization.error);
        orgId = organization.uuid;
    }

    const query = {
        execute: 'db.object.read',
        array: 'apis',
        organizationId: orgId,
        host,
        filter: {
            query: { name, enabled: true },
            limit: 1
        }
    };

    const response = await db.execute(query);
    const apiConfig = response?.object?.[0];

    if (!apiConfig) {
        throw new Error(`Integration settings are missing for provider: '${name}'`);
    }

    return apiConfig;
}

export default {
    init
};

/**
 * Default export contract for this module.
 *
 * @name api-default-export
 * @kind member
 * @default-export
 * @environment server
 * @example
 * ```json
 * "{ init }"
 * ```
 */
