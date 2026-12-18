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

let server = null;
let db = null;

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

/**
 * Evaluates either an API definition or its configured endpoint against the execution payload.
 *
 * @async
 * @param {Object} data - API execution envelope.
 * @param {string} data.execute - API operation: `api.<provider>[.<endpoint>]`.
 * @param {*} [data.data] - Input to the evaluated definitions.
 * @param {string} [data.organizationId] - Multi-tenant organization identifier.
 * @param {string} [data.host] - Target host domain.
 * @param {Object|null} [parentContext=null] - Parent evaluation payload context when nested.
 * @returns {Promise<Object>} The execution envelope mutated by the selected AST.
 * @description Execution exceptions are appended to the payload error array.
 * @public
 * @environment server
 */
export async function send(data, parentContext = null) {
    try {
        const orgId = parentContext?.organizationId ?? data.organizationId;
        const host = parentContext?.host ?? data.host;
        data.organizationId = orgId;
        data.host = host;

        const operation = typeof data.execute === "string" ? data.execute.trim() : "";
        const [moduleName, apiName, ...segments] = operation.split(".");
        if (moduleName !== "api" || !apiName?.trim() || segments.some(segment => !segment.trim())) {
            throw new Error("API execution requires an execute operation in the form 'api.<provider>[.<endpoint>]'.");
        }
        const providerName = apiName.trim();
        const endpointName = segments.join(".");

        const organizationId = orgId ?? (host && typeof db.getOrganizationId === 'function' ? await db.getOrganizationId({ host }) : undefined);
        data.organizationId = organizationId;
        const apiConfig = await getApiConfig(data, providerName);

        let executeAST = apiConfig;

        if (endpointName) {
            if (!apiConfig.uuid) {
                throw new Error(`API provider '${providerName}' is missing its uuid.`);
            }

            const endpointResponse = await db.execute({
                execute: 'db.object.read',
                array: 'endpoints',
                organizationId,
                host,
                filter: {
                    query: { apiId: apiConfig.uuid, name: endpointName, enabled: true },
                    limit: 1
                }
            });
            const endpointConfig = endpointResponse?.object?.[0];
            if (!endpointConfig) {
                throw new Error(`Configured endpoint '${endpointName}' was not found for provider '${providerName}'.`);
            }

            executeAST = endpointConfig;
        }

        await server.evaluate({
            executeAST,
            payload: data,
            scope: { apiConfig }
        });
    } catch (error) {
        if (!Array.isArray(data.error)) {
            data.error = data.error ? [data.error] : [];
        }
        data.success = false;
        data.error.push(error.message);
    }

    server.send(data);
    return data;
}

/**
 * Retrieves and evaluates a webhook definition using the HTTP request context.
 * @param {import('node:http').IncomingMessage} request - Original inbound request with buffered rawBody.
 * @param {import('node:http').ServerResponse} response - Original outbound HTTP response.
 * @param {URL} requestUrl - Native URL instance parsed by the HTTP boundary.
 * @returns {Promise<void>}
 */
export async function webhook(request, response, requestUrl) {
    try {
        const host = requestUrl.hostname;
        const organizationId = await db.getOrganizationId({ host });
        if (!organizationId) {
            response.statusCode = 404;
            return response.end();
        }
        const path = requestUrl.pathname.slice('/webhooks/'.length);
        const webhookResponse = await db.execute({
            execute: 'db.object.read',
            array: 'webhooks',
            organizationId,
            host,
            filter: { query: { path, enabled: true }, limit: 1 }
        });
        const webhookConfig = webhookResponse?.object?.[0];
        if (!webhookConfig) {
            response.statusCode = 404;
            return response.end();
        }

        let apiConfig;
        if (webhookConfig.apiId) {
            const apiResponse = await db.execute({
                execute: 'db.object.read',
                array: 'apis',
                organizationId,
                host,
                filter: { query: { uuid: webhookConfig.apiId, enabled: true }, limit: 1 }
            });
            apiConfig = apiResponse?.object?.[0];
            if (!apiConfig) {
                response.statusCode = 404;
                return response.end();
            }
        }

        await server.evaluate({
            executeAST: webhookConfig,
            payload: { organizationId, host },
            scope: {
                apiConfig,
                request,
                response,
                requestUrl
            }
        });

        if (!response.writableEnded && !response.destroyed) response.end();
    } catch (error) {
        if (!response.writableEnded && !response.destroyed) {
            if (!response.headersSent) response.statusCode = 500;
            response.end();
        }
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
 * @returns {Promise<Object>} Stored API definition.
 * @throws {Error} If organization mapping fails or integration settings do not exist.
 * @public
 * @environment server
 */
export async function getApiConfig(data, name) {
    let { organizationId: orgId, host } = data || {};

    if (!orgId) {
        if (host && typeof server.db?.getOrganizationId === 'function') {
            orgId = await server.db.getOrganizationId({ host });
        }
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
