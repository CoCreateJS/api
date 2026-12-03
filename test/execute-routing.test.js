import test from 'node:test';
import assert from 'node:assert/strict';
import { init, send } from '../src/server.js';

test('API responses and errors enter server.send instead of raw socket delivery', async t => {
    const sent = [];
    await init({ organizationId: 'platform', db: { execute: async () => ({ object: [{ name: 'test', url: 'https://example.test' }] }) },
        send: data => { sent.push(data); return data; },
        socket: { send() { assert.fail('API must use server.send'); } } });
    t.mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
    const data = { execute: 'api.test', method: 'get', url: 'https://example.test', organizationId: 'tenant',
        socketId: 'trusted-socket', clientId: 'trusted-client', host: 'tenant.test',
        socket: { organizationId: 'forged-org', host: 'forged.test' } };
    assert.equal(await send(data), data);
    assert.deepEqual(data.data, { ok: true });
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
    await init({ organizationId: 'platform',
        db: { execute: async request => ({ object: request.array === 'apis'
            ? [{ uuid: 'provider', url: 'https://example.test' }]
            : [{ resolved: true, data: { '$socket.send': { execute: 'notification', organizationId: 'forged', host: 'forged' } } }] }) },
        send: data => { sent.push({ ...data }); return data; },
        socket: { send() { assert.fail('AST must use server.send'); } } });
    const data = { execute: 'api.provider', method: 'post', endpoint: 'notify', organizationId: 'tenant',
        socketId: 'trusted-socket', clientId: 'trusted-client', host: 'tenant.test',
        socket: { organizationId: 'forged-org', host: 'forged.test' } };
    await send(data);
    assert.equal(data.error, undefined);
    assert.equal(sent[0].method, 'notification');
    assert.equal(sent[0].organizationId, 'tenant');
    assert.equal(sent[0].host, 'tenant.test');
    assert.equal(sent[0].socket, undefined);
    assert.equal(sent[1].socket, data.socket);
    assert.equal(sent[1].socketId, 'trusted-socket');
    assert.equal(sent.length, 2);
});
