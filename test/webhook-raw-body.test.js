import assert from 'node:assert/strict';
import test from 'node:test';
import { init } from '../src/server.js';
import { init as initEvaluate } from '../../evaluate/src/server.js';

test('webhook scope exposes the original request, response, and URL through Evaluate', async () => {
    const reads = [];
    const webhookConfig = {
        uuid: 'webhook-uuid',
        apiId: 'api-uuid',
        path: 'provider',
        enabled: true,
        '$payload.execution': {
            request: '$request',
            response: '$response',
            requestUrl: '$requestUrl',
            pathname: '$requestUrl.pathname',
            event: { '$requestUrl.searchParams.get': ['event'] },
            rawBody: '$request.rawBody'
        }
    };
    const apiConfig = { uuid: 'api-uuid', key: 'trusted-key' };
    const server = {
        db: {
            async getOrganizationId({ host }) {
                assert.equal(host, 'tenant.example');
                return 'tenant-uuid';
            },
            async execute(query) {
                reads.push(query);
                if (query.array === 'webhooks') return { object: [webhookConfig] };
                if (query.array === 'apis') return { object: [apiConfig] };
                return { object: [] };
            }
        }
    };
    const evaluate = initEvaluate(server);
    let evaluationResult;
    let evaluationOptions;
    let initialPayload;
    server.evaluate = async options => {
        evaluationOptions = options;
        initialPayload = { ...options.payload };
        evaluationResult = await evaluate(options);
        return evaluationResult;
    };
    const api = await init(server);
    const request = {
        rawBody: Buffer.from('{ "value" : 7 }'),
        headers: { host: 'tenant.example', 'content-type': 'application/json' }
    };
    const response = {
        writableEnded: false,
        end() { this.writableEnded = true; }
    };
    const requestUrl = new URL('https://tenant.example/webhooks/provider?event=1');

    await api.webhook(request, response, requestUrl);

    assert.deepEqual(reads.map(query => query.array), ['webhooks', 'apis']);
    assert.equal(reads[0].organizationId, 'tenant-uuid');
    assert.equal(reads[1].organizationId, 'tenant-uuid');
    assert.equal(evaluationOptions.executeAST, webhookConfig);
    assert.deepEqual(initialPayload, { organizationId: 'tenant-uuid', host: 'tenant.example' });
    assert.equal(evaluationOptions.scope.apiConfig, apiConfig);
    assert.equal(evaluationOptions.scope.request, request);
    assert.equal(evaluationOptions.scope.response, response);
    assert.equal(evaluationOptions.scope.requestUrl, requestUrl);
    assert.equal(response.writableEnded, true);
    assert.equal(evaluationOptions.payload.execution.request, request);
    assert.equal(evaluationOptions.payload.execution.response, response);
    assert.equal(evaluationOptions.payload.execution.requestUrl, requestUrl);
    assert.equal(evaluationOptions.payload.execution.pathname, requestUrl.pathname);
    assert.equal(evaluationOptions.payload.execution.event, '1');
    assert.equal(evaluationOptions.payload.execution.rawBody, request.rawBody);
});
