import test from 'node:test';
import assert from 'node:assert/strict';
import { init, send } from '../src/server.js';
import { init as initEvaluate } from '../../evaluate/src/server.js';

async function fixture(endpoint, provider = { uuid: 'provider', value: '$payload.data' }) {
    const calls = [];
    const sent = [];
    const server = {
        db: {
            async execute(request) {
                calls.push(request);
                return { object: request.array === 'apis' ? [provider] : endpoint ? [endpoint] : [] };
            }
        },
        send(data) { sent.push(data); return data; },
        fetch() { assert.fail('API must not dispatch HTTP automatically'); }
    };
    const evaluate = initEvaluate(server);
    server.evaluate = async options => {
        calls.push(options);
        return evaluate(options);
    };
    await init(server);
    return { calls, sent, server };
}

test('API retrieves and evaluates definitions sequentially and preserves the result', async () => {
    const { calls, sent } = await fixture({ $return: '$config.value' });
    const data = { execute: 'api.test.health.v2', data: { ok: true }, organizationId: 'tenant', host: 'tenant.test', socketId: 'trusted' };
    assert.equal(await send(data), data);
    assert.deepEqual(data.test, { ok: true });
    assert.deepEqual(calls.map(call => call.array ?? 'evaluate'), ['apis', 'evaluate', 'endpoints', 'evaluate']);
    assert.deepEqual(calls[2].filter.query, { api_id: 'provider', name: 'health.v2', enabled: true });
    assert.equal(calls[3].payload.organizationId, 'tenant');
    assert.equal(calls[3].payload.host, 'tenant.test');
    assert.notEqual(sent[0], data);
    assert.equal(sent[0].socketId, 'trusted');
});

test('AST controls Fetch and XML parsing explicitly', async t => {
    const { server } = await fixture({
        response: { '$server.fetch': ['$config.url'] },
        text: { '$response.text': [] },
        $return: { '$xmlToObject': ['$text'] }
    }, { uuid: 'provider', url: 'https://example.test' });
    t.mock.method(server, 'fetch', async url => {
        assert.equal(url, 'https://example.test');
        return new Response('<root><value>hello</value></root>');
    });
    const result = await send({ execute: 'api.test.xml', organizationId: 'tenant' });
    assert.equal(result.error, undefined);
    assert.equal(result.test.root.value, 'hello');
});

test('AST may return a native stream without API consuming it', async t => {
    const { server } = await fixture({
        upstream: { '$server.fetch': ['$config.url'] },
        $return: '$upstream.body'
    }, { uuid: 'provider', url: 'https://example.test' });
    t.mock.method(server, 'fetch', async () => new Response('streamed'));
    const result = await send({ execute: 'api.test.stream', organizationId: 'tenant' });
    assert.equal(result.error, undefined);
    assert.ok(result.test instanceof ReadableStream);
    assert.equal(await new Response(result.test).text(), 'streamed');
});

test('AST socket operators retain trusted tenant scope', async () => {
    const { sent, calls } = await fixture({
        $return: { '$socket.send': { execute: 'notification', organizationId: 'forged', host: 'forged' } }
    });
    const result = await send({ execute: 'api.test.notify', organizationId: 'forged', host: 'forged' },
        { organizationId: 'tenant', host: 'tenant.test' });
    assert.equal(result.error, undefined);
    assert.equal(calls[0].organizationId, 'tenant');
    assert.equal(calls[2].organizationId, 'tenant');
    assert.equal(sent[0].organizationId, 'tenant');
    assert.equal(sent[0].host, 'tenant.test');
    assert.equal(sent[0].execute, 'notification');
});

test('reserved provider names are rejected before lookup', async () => {
    const { calls, sent } = await fixture({});
    const result = await send({ execute: 'api.success.health' });
    assert.match(result.error[0], /reserved by the response envelope/);
    assert.equal(calls.length, 0);
    assert.equal(sent.length, 1);
});

test('missing endpoints fail even when a method is supplied', async () => {
    const { calls } = await fixture(null);
    const result = await send({ execute: 'api.test.missing', method: 'GET', organizationId: 'tenant' });
    assert.match(result.error[0], /Configured endpoint 'missing' was not found/);
    assert.deepEqual(calls.map(call => call.array ?? 'evaluate'), ['apis', 'evaluate', 'endpoints']);
});
