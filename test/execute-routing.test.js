import test from 'node:test';
import assert from 'node:assert/strict';
import { init, send } from '../src/server.js';
import { init as initEvaluate } from '../../evaluate/src/server.js';

async function fixture({ endpoint = null, provider = {
    uuid: 'provider',
    value: '$payload.data'
} } = {}) {
    const reads = [];
    const evaluations = [];
    const sent = [];
    const server = {
        db: {
            async execute(request) {
                reads.push(request);
                return { object: request.array === 'apis' ? (provider ? [provider] : []) : (endpoint ? [endpoint] : []) };
            }
        },
        send(data) { sent.push(data); return data; },
        fetch() { assert.fail('API must not dispatch HTTP automatically'); }
    };
    const evaluate = initEvaluate(server);
    server.evaluate = async options => {
        evaluations.push(options);
        return evaluate(options);
    };
    const api = await init(server);
    server.api = api;
    return { reads, evaluations, sent, server, evaluate };
}

test('api.stripe evaluates only the API definition and leaves direct fields to its AST', async () => {
    const { reads, evaluations, sent } = await fixture({ provider: {
        uuid: 'stripe-config',
        secretKey: 'private-test-key',
        '$payload.apiEvaluated': true,
        '$payload.methodSeen': '$method',
        '$payload.endpointSeen': '$endpoint'
    } });
    const data = {
        execute: 'api.stripe',
        method: 'PATCH',
        endpoint: '/v1/customers',
        organizationId: 'tenant',
        host: 'tenant.test'
    };

    assert.equal(await send(data), data);
    assert.deepEqual(reads.map(query => query.array), ['apis']);
    assert.equal(evaluations.length, 1);
    assert.equal(evaluations[0].payload, data);
    assert.equal(evaluations[0].scope.apiConfig.secretKey, 'private-test-key');
    assert.equal(data.apiEvaluated, true);
    assert.equal(data.methodSeen, 'PATCH');
    assert.equal(data.endpointSeen, '/v1/customers');
    assert.equal(data.secretKey, undefined);
    assert.equal(data.apiConfig, undefined);
    assert.equal(sent.length, 1);
    assert.equal(sent[0], data);
});

test('configured endpoint is the only evaluated document and receives raw API config in scope', async () => {
    const { reads, evaluations, sent } = await fixture({
        provider: {
            uuid: 'stripe-config',
            value: 'raw-api-config',
            secretKey: 'private-test-key',
            '$payload.apiConfigWasEvaluated': true
        },
        endpoint: {
            '$payload.stripe.customers.created': {
                id: 'cus_test',
                input: '$apiConfig.value'
            }
        }
    });
    const data = {
        execute: 'api.stripe.customers.create',
        data: { email: 'person@example.test' },
        organizationId: 'tenant',
        host: 'tenant.test'
    };

    assert.equal(await send(data), data);
    assert.deepEqual(reads.map(query => query.array), ['apis', 'endpoints']);
    assert.deepEqual(reads[1].filter.query, {
        apiId: 'stripe-config', name: 'customers.create', enabled: true
    });
    assert.equal(evaluations.length, 1);
    assert.equal(evaluations[0].payload, data);
    assert.equal(evaluations[0].scope.apiConfig.value, 'raw-api-config');
    assert.equal(data.apiConfigWasEvaluated, undefined);
    assert.deepEqual(data.stripe.customers.created, {
        id: 'cus_test', input: 'raw-api-config'
    });
    assert.equal(data.secretKey, undefined);
    assert.equal(data.apiConfig, undefined);
    assert.equal(sent.length, 1);
    assert.equal(sent[0], data);
});

test('AST explicitly fetches, consumes, parses XML and mutates the payload', async t => {
    const { server } = await fixture({
        provider: {
            uuid: 'provider', url: 'https://example.test',
            headers: { Authorization: 'Bearer evaluated' }
        },
        endpoint: {
            upstream: { '$server.fetch': ['$apiConfig.url', { headers: '$apiConfig.headers' }] },
            text: { '$upstream.text': [] },
            '$payload.stripe.xml': { '$xmlToObject': ['$text'] }
        }
    });
    t.mock.method(server, 'fetch', async (url, options) => {
        assert.equal(url, 'https://example.test');
        assert.deepEqual(options.headers, { Authorization: 'Bearer evaluated' });
        return new Response('<root><value>hello</value></root>');
    });
    const data = { execute: 'api.stripe.xml', organizationId: 'tenant' };

    await send(data);
    assert.equal(data.stripe.xml.root.value, 'hello');
});

test('API preserves native Response and streaming results assigned by endpoint ASTs', async t => {
    const buffered = await fixture({
        provider: { uuid: 'provider', url: 'https://example.test' },
        endpoint: { '$payload.stripe.response': { '$server.fetch': ['$apiConfig.url'] } }
    });
    t.mock.method(buffered.server, 'fetch', async () => new Response('{"ok":true}', {
        headers: { 'Content-Type': 'application/json' }
    }));
    const jsonPayload = { execute: 'api.stripe.json', organizationId: 'tenant' };
    await send(jsonPayload);
    assert.ok(jsonPayload.stripe.response instanceof Response);
    assert.deepEqual(await jsonPayload.stripe.response.json(), { ok: true });

    const streaming = await fixture({
        provider: { uuid: 'provider', url: 'https://example.test' },
        endpoint: {
            upstream: { '$server.fetch': ['$apiConfig.url'] },
            '$payload.stripe.body': '$upstream.body'
        }
    });
    t.mock.method(streaming.server, 'fetch', async () => new Response('streamed'));
    const streamPayload = { execute: 'api.stripe.stream', organizationId: 'tenant' };
    await send(streamPayload);
    assert.ok(streamPayload.stripe.body instanceof ReadableStream);
    assert.equal(await new Response(streamPayload.stripe.body).text(), 'streamed');
});

test('existing payload errors are preserved and server.send runs once on evaluation failure', async () => {
    const { sent } = await fixture({
        endpoint: { '$throw': 'endpoint failed' }
    });
    const data = {
        execute: 'api.stripe.customers.create',
        organizationId: 'tenant',
        error: ['earlier failure']
    };

    await send(data);
    assert.deepEqual(data.error, ['earlier failure', 'endpoint failed']);
    assert.equal(sent.length, 1);
    assert.equal(sent[0], data);
});

test('trusted tenant context overrides caller scope for both evaluations', async () => {
    const { reads, evaluations, sent } = await fixture({
        endpoint: { '$payload.tenantCheck': '$organizationId' }
    });
    const data = {
        execute: 'api.stripe.health',
        organizationId: 'forged', host: 'forged.test'
    };

    await send(data, { organizationId: 'trusted', host: 'tenant.test' });
    assert.equal(data.organizationId, 'trusted');
    assert.equal(data.host, 'tenant.test');
    assert.equal(data.tenantCheck, 'trusted');
    assert.ok(reads.every(query => query.organizationId === 'trusted'));
    assert.ok(evaluations.every(evaluation => evaluation.payload === data));
    assert.equal(sent.length, 1);
});

test('nested API execution inherits tenant scope but not other parent evaluation fields', async () => {
    const { server, evaluations, sent } = await fixture({
        provider: { uuid: 'provider', '$payload.parentEvent': '$event.id' }
    });
    const nestedPayload = {
        execute: 'api.stripe', organizationId: 'forged', host: 'forged.test'
    };
    const parentPayload = {
        execute: 'workflow.parent', organizationId: 'trusted', host: 'tenant.test',
        event: { id: 'outer-event' }, request: { marker: 'outer-request' }
    };

    await server.evaluate({
        executeAST: { '$api.execute': [nestedPayload] },
        payload: parentPayload
    });
    const apiEvaluation = evaluations.find(options => options.payload?.execute === 'api.stripe');
    assert.ok(apiEvaluation);
    assert.equal(apiEvaluation.payload.organizationId, 'trusted');
    assert.equal(apiEvaluation.payload.host, 'tenant.test');
    assert.equal(Object.hasOwn(apiEvaluation.payload, 'event'), false);
    assert.equal(Object.hasOwn(apiEvaluation.payload, 'request'), false);
    assert.equal(apiEvaluation.payload.parentEvent, '$event.id');
    assert.equal(sent.length, 1);
    assert.equal(sent[0], apiEvaluation.payload);
});

test('missing API and endpoint definitions and malformed paths are reported once', async () => {
    const missingApi = await fixture({ provider: null });
    const noApi = { execute: 'api.stripe', organizationId: 'tenant' };
    await send(noApi);
    assert.match(noApi.error[0], /Integration settings are missing/);
    assert.equal(missingApi.sent.length, 1);

    const missingEndpoint = await fixture({ endpoint: null });
    const noEndpoint = { execute: 'api.stripe.customers.create', organizationId: 'tenant' };
    await send(noEndpoint);
    assert.match(noEndpoint.error[0], /Configured endpoint 'customers.create' was not found/);
    assert.deepEqual(missingEndpoint.reads.map(query => query.array), ['apis', 'endpoints']);
    assert.equal(missingEndpoint.sent.length, 1);

    for (const execute of ['api', 'api.stripe.', 'api.stripe..customers', 'workflow.stripe']) {
        const malformed = await fixture();
        const payload = { execute, organizationId: 'tenant' };
        await send(payload);
        assert.ok(payload.error?.length, execute);
        assert.equal(malformed.reads.length, 0, execute);
        assert.equal(malformed.sent.length, 1, execute);
    }
});
