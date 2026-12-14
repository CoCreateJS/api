import test from 'node:test';
import assert from 'node:assert/strict';
import { init, send } from '../src/server.js';
import { init as initEvaluate } from '../../evaluate/src/server.js';
import Fetch from '../../fetch/src/server.js';

async function initializeApi(server) {
    server.kms ??= {};
    server.evaluate = initEvaluate(server);
    server.fetch = Fetch;
    return init(server);
}

test('API responses and errors enter server.send instead of raw socket delivery', async t => {
    const sent = [];
    await initializeApi({ organizationId: 'platform', db: { execute: async () => ({ object: [{ name: 'test', url: 'https://example.test' }] }) },
        send: data => { sent.push(data); return data; },
        socket: { send() { assert.fail('API must use server.send'); } } });
    t.mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
    const data = { execute: 'api.test.health', method: 'get', organizationId: 'tenant',
        socketId: 'trusted-socket', clientId: 'trusted-client', host: 'tenant.test',
        socket: { organizationId: 'forged-org', host: 'forged.test' } };
    assert.equal(await send(data), data);
    assert.deepEqual(data.test, { ok: true });
    assert.notEqual(sent[0], data);
    assert.equal(sent[0].socket, data.socket);
    assert.equal(sent[0].socketId, 'trusted-socket');
    assert.equal(sent[0].clientId, 'trusted-client');
    const missing = { organizationId: 'tenant', host: 'tenant.test' };
    assert.equal(await send(missing), missing);
    assert.match(missing.error[0], /execute operation.*api\.<provider>/);
    assert.equal(sent[1].socket, undefined);
    assert.equal(sent[1].organizationId, 'tenant');
});

test('API AST socket operators retain tenant scope while entering server.send', async () => {
    const sent = [];
    await initializeApi({ organizationId: 'platform',
        db: { execute: async request => ({ object: request.array === 'apis'
            ? [{ uuid: 'provider', url: 'https://example.test' }]
            : [{ name: 'notify', enabled: true, resolved: true, data: { '$socket.send': { execute: 'notification', organizationId: 'forged', host: 'forged' } } }] }) },
        send: data => { sent.push({ ...data }); return data; },
        socket: { send() { assert.fail('AST must use server.send'); } } });
    const data = { execute: 'api.provider.notify', organizationId: 'tenant',
        socketId: 'trusted-socket', clientId: 'trusted-client', host: 'tenant.test',
        socket: { organizationId: 'forged-org', host: 'forged.test' } };
    await send(data);
    assert.equal(data.error, undefined);
    assert.equal(sent[0].execute, 'notification');
    assert.equal(sent[0].organizationId, 'tenant');
    assert.equal(sent[0].host, 'tenant.test');
    assert.equal(sent[0].socket, undefined);
    assert.equal(sent[1].socket, data.socket);
    assert.equal(sent[1].socketId, 'trusted-socket');
    assert.equal(sent.length, 2);
});

test('API provider names cannot replace reserved envelope properties', async () => {
    const sent = [];
    await initializeApi({ db: { execute: async () => assert.fail('Reserved names must be rejected before config lookup') },
        send: data => { sent.push(data); return data; } });
    const result = await send({ execute: 'api.success', success: false });
    assert.match(result.error[0], /reserved by the response envelope/);
    assert.equal(result.success, false);
    assert.equal(sent.length, 1);
});

test('configured API endpoints join all remaining execute segments as the exact endpoint name', async t => {
    const lookups = [];
    await initializeApi({ organizationId: 'platform', db: { execute: async request => {
        lookups.push(request);
        if (request.array === 'apis') return { object: [{ uuid: 'stripe-id', url: 'https://api.example.test' }] };
        return { object: [{ name: 'customers.create.v2', enabled: true, method: 'post', endpoint: '/v1/customers' }] };
    } }, send: payload => payload });
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://api.example.test/v1/customers');
        assert.equal(options.method, 'POST');
        assert.deepEqual(JSON.parse(options.body), { email: 'a@example.com' });
        return Response.json({ id: 'cus_123' });
    });
    const result = await send({ execute: 'api.stripe.customers.create.v2', organizationId: 'tenant', host: 'tenant.test', stripe: { email: 'a@example.com' } });
    assert.deepEqual(lookups.map(request => request.array), ['apis', 'endpoints']);
    assert.deepEqual(lookups[1].filter.query.name, 'customers.create.v2');
    assert.deepEqual(result.stripe, { id: 'cus_123' });
    assert.equal(result.status, 200);
});

test('direct API calls use execute path segments and bypass endpoint lookup', async t => {
    const lookups = [];
    await initializeApi({ organizationId: 'platform', db: { execute: async request => {
        lookups.push(request.array);
        return { object: [{ name: 'stripe', url: 'https://api.example.test', headers: { Authorization: 'Bearer provider-key' } }] };
    } }, send: payload => payload });
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://api.example.test/customers');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.Authorization, 'Bearer provider-key');
        assert.deepEqual(JSON.parse(options.body), { email: 'a@example.com' });
        return Response.json({ id: 'cus_456' });
    });
    const result = await send({ execute: 'api.stripe.customers', method: 'post', organizationId: 'tenant', host: 'tenant.test', stripe: { email: 'a@example.com' } });
    assert.deepEqual(lookups, ['apis']);
    assert.deepEqual(result.stripe, { id: 'cus_456' });
});

test('direct paths preserve literal dots and escaped dynamic characters', async t => {
    await initializeApi({ organizationId: 'platform', db: { execute: async () => ({ object: [{ name: 'stripe', url: 'https://api.example.test' }] }) }, send: payload => payload });
    t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url, 'https://api.example.test/files/report%2Ejson');
        return Response.json({ ok: true });
    });
    const result = await send({ execute: 'api.stripe.files.report%2Ejson', method: 'get', organizationId: 'tenant', host: 'tenant.test', stripe: {} });
    assert.deepEqual(result.stripe, { ok: true });
});

test('configured calls reject missing endpoints and direct calls reject invalid methods', async () => {
    const lookups = [];
    await initializeApi({ organizationId: 'platform', db: { execute: async request => {
        lookups.push(request.array);
        return { object: request.array === 'apis' ? [{ uuid: 'stripe-id', url: 'https://api.example.test' }] : [] };
    } }, send: payload => payload });
    const missing = await send({ execute: 'api.stripe.customers.create', organizationId: 'tenant', host: 'tenant.test' });
    assert.match(missing.error[0], /Configured endpoint 'customers\.create' was not found/);
    const invalidMethod = await send({ execute: 'api.stripe.customers', method: 'BREW', organizationId: 'tenant', host: 'tenant.test' });
    assert.match(invalidMethod.error[0], /Unsupported HTTP method/);
    assert.deepEqual(lookups, ['apis', 'endpoints']);
});
