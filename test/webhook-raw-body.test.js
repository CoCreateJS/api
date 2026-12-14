import assert from 'node:assert/strict';
import test from 'node:test';
import { init } from '../src/server.js';
import { init as initEvaluate } from '../../evaluate/src/server.js';

test('webhook evaluates once with raw API config scope and preserves original request bytes', async () => {
    const reads = [];
    const evaluations = [];
    const webhookConfig = {
        uuid: 'webhook-uuid',
        apiId: 'api-uuid',
        path: 'provider',
        enabled: true,
        '$payload.result': {
            webhookId: '$apiConfig.uuid',
            tenantId: '$organizationId',
            rawBody: '$payload.rawBody',
            parsedData: '$payload.data'
        }
    };
    const apiConfig = { uuid: 'api-uuid', key: 'trusted-key', '$payload.apiWasEvaluated': true };
    const server = {
        db: {
            async getOrganization({ host }) {
                assert.equal(host, 'tenant.example');
                return { uuid: 'tenant-uuid', name: 'Tenant' };
            },
            async execute(request) {
                reads.push(request);
                if (request.array === 'webhooks') return { object: [webhookConfig] };
                if (request.array === 'apis') return { object: [apiConfig] };
                return { object: [] };
            }
        }
    };
    const evaluate = initEvaluate(server);
    server.evaluate = async options => {
        evaluations.push(options);
        return evaluate(options);
    };
    const api = await init(server);
    const rawBody = Buffer.from('{ "value" : 7 }');
    const request = {
        url: '/webhooks/provider',
        headers: { host: 'tenant.example', 'content-type': 'application/json' }
    };
    const response = {
        writableEnded: false,
        end() { this.writableEnded = true; }
    };

    await api.webhook(request, response, {
        pathname: '/webhooks/provider',
        rawBody,
        payload: JSON.parse(rawBody.toString()),
        searchParams: new URLSearchParams()
    });

    assert.deepEqual(reads.map(read => read.array), ['webhooks', 'apis']);
    assert.deepEqual(reads[1].filter.query, { uuid: 'api-uuid', enabled: true });
    assert.equal(evaluations.length, 1);
    assert.equal(evaluations[0].executeAST, webhookConfig);
    assert.equal(evaluations[0].scope.apiConfig, apiConfig);
    assert.equal(evaluations[0].payload.rawBody, rawBody);
    assert.deepEqual(evaluations[0].payload.result, {
        webhookId: 'api-uuid',
        tenantId: 'tenant-uuid',
        rawBody,
        parsedData: { value: 7 }
    });
    assert.equal(evaluations[0].payload.apiWasEvaluated, undefined);
    assert.equal(evaluations[0].payload.organizationId, 'tenant-uuid');
    assert.equal(response.writableEnded, true);
});

test('webhook lookup and API configuration retrieval stay inside the tenant', async () => {
    const reads = [];
    const server = {
        db: {
            async getOrganization() { return { uuid: 'tenant-2' }; },
            async execute(request) {
                reads.push(request);
                return { object: request.array === 'webhooks'
                    ? [{ path: 'provider', enabled: true, apiId: 'api-2', '$payload.ok': true }]
                    : [{ uuid: 'api-2' }] };
            }
        },
        evaluate: async () => {}
    };
    const api = await init(server);
    const response = { writableEnded: false, end() { this.writableEnded = true; } };

    await api.webhook({ headers: { host: 'tenant.example' } }, response, {
        pathname: '/webhooks/provider', rawBody: Buffer.from('raw')
    });

    assert.ok(reads.every(read => read.organizationId === 'tenant-2'));
});
