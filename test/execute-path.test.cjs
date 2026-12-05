const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../src/client.js'), 'utf8');
const start = source.indexOf('function getExecutePath(');
const end = source.indexOf('\nconst CoCreateApi', start);
const getExecutePath = vm.runInNewContext(`(() => { ${source.slice(start, end)}; return getExecutePath; })()`);

test('client encodes configured endpoint names in execute without an endpoint envelope field', () => {
    assert.equal(getExecutePath('stripe', 'customers.create.v2'), 'api.stripe.customers.create.v2');
});

test('client encodes direct path segments and escapes literal dots and dynamic characters', () => {
    assert.equal(getExecutePath('stripe', '/files/report.json', 'get'), 'api.stripe.files.report%2Ejson');
    assert.equal(getExecutePath('stripe', '/users/:user.id', 'get'), 'api.stripe.users.%3Auser%2Eid');
});
