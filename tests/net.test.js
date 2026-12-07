const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helpers/load_module.js');

function makeMockUtils() {
  return {
    sleep: async () => {},
    getCsrfToken: () => 'csrf-test-token'
  };
}

test('net.request retries on 503 and returns subsequent 200', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls < 3) {
      return { ok: false, status: 503, headers: new Headers() };
    }
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ ok: true }) };
  };

  const Net = loadModule('scripts/net.js', { utils: makeMockUtils() });
  const data = await Net.fetchJson('/posts/1.json');
  assert.equal(calls, 3);
  assert.deepEqual(data, { ok: true });
});

test('net.request does not retry on 404 and fetchJson throws HttpError', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: false, status: 404, headers: new Headers() };
  };

  const Net = loadModule('scripts/net.js', { utils: makeMockUtils() });
  await assert.rejects(() => Net.fetchJson('/posts/999.json'), (err) => {
    assert.equal(err.name, 'HttpError');
    assert.equal(err.status, 404);
    return true;
  });
  assert.equal(calls, 1);
});

test('net.sendForm attaches CSRF token and form-urlencoded body', async () => {
  let capturedInit = null;
  globalThis.fetch = async (_url, init) => {
    capturedInit = init;
    return { ok: true, status: 200, headers: new Headers() };
  };

  const Net = loadModule('scripts/net.js', { utils: makeMockUtils() });
  await Net.sendForm('/posts/1.json', 'PATCH', { 'post[tag_string_diff]': 'cat' });

  assert.equal(capturedInit.method, 'PATCH');
  assert.equal(capturedInit.headers['X-CSRF-Token'], 'csrf-test-token');
  assert.equal(capturedInit.headers['Content-Type'], 'application/x-www-form-urlencoded; charset=UTF-8');
  assert.equal(capturedInit.body, 'post%5Btag_string_diff%5D=cat');
});