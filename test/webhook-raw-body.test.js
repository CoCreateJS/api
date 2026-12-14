import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { init } from '../src/server.js';
import { init as initEvaluate } from '../../evaluate/src/server.js';
import Fetch from '../../fetch/src/server.js';

test('webhook processing retains the original bytes for signature verification', async () => {
    const server = {
        db: {
            async getOrganization() { return { uuid: 'org-1' }; },
            async execute() { return { object: [] }; }
        }
    };
    server.evaluate = initEvaluate(server);
    server.fetch = Fetch;
    server.kms = {};
    const api = await init(server);
    const raw = Buffer.from('{ "value" : 1 }');
    const req = Object.assign(Readable.from([raw]), {
        url: '/webhooks/provider',
        headers: { host: 'tenant.example', 'content-type': 'application/json' }
    });
    let response;
    const res = {
        writableEnded: false,
        writeHead(status) { response = { status }; },
        end(body) { response.body = body; this.writableEnded = true; }
    };

    await api.webhook(req, res);

    assert.deepEqual(req.rawBody, raw);
    assert.equal(response.status, 404);
});

test('webhook evaluation receives trusted server context and default Evaluate bindings', async () => {
    const server = {
        db: {
            async getOrganization() { return { uuid: 'org-2', name: 'Tenant' }; },
            async execute(request) {
                if (request.array === 'webhooks') {
                    return { object: [{ path: 'provider', enabled: true, api_id: 'provider-id',
                        requestUrl: '$request.url', tenant: '$organizationId', providerId: '$config.uuid',
                        method: '$Response.name', payloadValue: '$data.value' }] };
                }
                return { object: [{ uuid: 'provider-id', key: 'trusted-key' }] };
            }
        },
        send: request => request
    };
    server.evaluate = initEvaluate(server);
    server.fetch = Fetch;
    server.kms = {};
    const api = await init(server);
    const raw = Buffer.from('{"value":7}');
    const req = Object.assign(Readable.from([raw]), {
        url: '/webhooks/provider',
        headers: { host: 'tenant.example', 'content-type': 'application/json' }
    });
    let response;
    const res = {
        writableEnded: false,
        writeHead(status) { response = { status }; },
        end(body) { response.body = body; this.writableEnded = true; }
    };

    await api.webhook(req, res);
    const envelope = JSON.parse(response.body);
    assert.equal(response.status, 200);
    assert.deepEqual(envelope.payload, {
        path: 'provider', enabled: true, api_id: 'provider-id',
        requestUrl: '/webhooks/provider', tenant: 'org-2', providerId: 'provider-id',
        method: 'Response', payloadValue: 7
    });
});
