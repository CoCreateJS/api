import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { init } from '../src/server.js';

test('webhook processing retains the original bytes for signature verification', async () => {
    const server = {
        db: {
            async getOrganization() { return { uuid: 'org-1' }; },
            async execute() { return { object: [] }; }
        }
    };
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
