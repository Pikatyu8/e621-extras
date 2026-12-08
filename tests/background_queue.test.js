const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function createChromeMock(initialLocal = {}, initialSession = {}) {
  const local = { ...initialLocal };
  const session = { ...initialSession };
  const alarms = new Map();
  const sentTabMessages = [];

  globalThis.chrome = {
    runtime: { id: 'test-ext-id' },
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of keys) {
            if (k in local) out[k] = local[k];
          }
          return out;
        },
        async set(patch) {
          Object.assign(local, patch);
        }
      },
      session: {
        async get(key) {
          return key in session ? { [key]: session[key] } : {};
        },
        async set(patch) {
          Object.assign(session, patch);
        }
      }
    },
    alarms: {
      create(name, info) {
        alarms.set(name, info);
      },
      get(name, cb) {
        cb(alarms.get(name));
      },
      async clear(name) {
        alarms.delete(name);
      }
    },
    tabs: {
      async query() {
        return [{ id: 1 }];
      },
      async sendMessage(tabId, message) {
        sentTabMessages.push({ tabId, message });
      }
    }
  };

  return { local, session, alarms, sentTabMessages };
}

function loadBackground() {
  const fullPath = path.resolve(__dirname, '../background.js');
  delete require.cache[fullPath];
  return require(fullPath);
}

test('background mergeDiffs overrides single-value metatags and keeps multi-value ones', () => {
  createChromeMock();
  const bg = loadBackground();

  assert.equal(bg.mergeDiffs('rating:q cat', 'rating:s -cat'), 'rating:s -cat');
  assert.equal(bg.mergeDiffs('parent:100', 'parent:200'), 'parent:200');
  assert.equal(bg.mergeDiffs('pool:10', 'pool:20'), 'pool:10 pool:20');
  assert.equal(bg.mergeDiffs('pool:10', '-pool:10'), '-pool:10');
  assert.equal(bg.mergeDiffs('source:https://a.com/One', 'source:https://b.com/Two'), 'source:https://a.com/One source:https://b.com/Two');
  assert.equal(bg.mergeDiffs('source:https://a.com/One', '-source:https://a.com/One'), '-source:https://a.com/One');
});

test('background processQueueInBackground throttles requests and separates alarms', async () => {
  const { STORAGE_KEYS: KEYS, MIN_API_INTERVAL_MS } = require('../scripts/constants.js');
  const mock = createChromeMock({
    [KEYS.QUEUE_TAG_SCRIPTS_ENABLED]: true,
    [KEYS.TAG_SCRIPT_QUEUE]: {}
  }, { csrfToken: 'tok-1' });
  const bg = loadBackground();
  bg.resetThrottleForTest();

  await bg.enqueuePost(101, { changes: 'cat', reason: 'r1' }, 'https://e621.net/posts');
  await bg.enqueuePost(102, { changes: 'dog', reason: 'r2' }, 'https://e621.net/posts');

  const fetchTimes = [];
  globalThis.fetch = async (url) => {
    fetchTimes.push({ url, time: Date.now() });
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const res = await bg.processQueueInBackground();
  assert.equal(res.updated, 2);
  assert.equal(res.errors, 0);
  assert.equal(Object.keys(mock.local[KEYS.TAG_SCRIPT_QUEUE]).length, 0);
  assert.equal(mock.sentTabMessages.filter(m => m.message.status === 'updated').length, 2);
  assert.ok(fetchTimes[1].time - fetchTimes[0].time >= MIN_API_INTERVAL_MS - 30);
});

test('background processQueueInBackground keeps item queued on 503 and uses ALARM_RESUME', async () => {
  const { STORAGE_KEYS: KEYS } = require('../scripts/constants.js');
  const mock = createChromeMock({
    [KEYS.QUEUE_TAG_SCRIPTS_ENABLED]: true,
    [KEYS.TAG_SCRIPT_QUEUE]: {
      201: { id: 201, host: 'https://e621.net', changes: 'cat', reason: '', queuedAt: 1 }
    }
  }, { csrfToken: 'tok-1' });
  const bg = loadBackground();
  bg.resetThrottleForTest();

  globalThis.fetch = async () => ({
    ok: false,
    status: 503,
    json: async () => ({ reason: 'Service unavailable' })
  });

  const res = await bg.processQueueInBackground();
  assert.equal(res.errors, 1);
  assert.ok(mock.local[KEYS.TAG_SCRIPT_QUEUE][201], '503 error must not dequeue item');
  assert.ok(mock.alarms.has(bg.ALARM_RESUME), 'Should schedule separate resume alarm');
  assert.equal(mock.sentTabMessages.length, 0);
});

test('background processQueueInBackground refreshes CSRF only on non-limit 403 and dequeues 422', async () => {
  const { STORAGE_KEYS: KEYS } = require('../scripts/constants.js');
  const mock = createChromeMock({
    [KEYS.QUEUE_TAG_SCRIPTS_ENABLED]: true,
    [KEYS.TAG_SCRIPT_QUEUE]: {
      301: { id: 301, host: 'https://e621.net', changes: 'cat', reason: '', queuedAt: 1 },
      302: { id: 302, host: 'https://e621.net', changes: 'bad_tag', reason: '', queuedAt: 2 }
    }
  }, { csrfToken: 'old-tok' });
  const bg = loadBackground();
  bg.resetThrottleForTest();

  let csrfHits = 0;
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/')) {
      csrfHits++;
      return { ok: true, status: 200, text: async () => '<meta name="csrf-token" content="new-tok">' };
    }
    if (url.includes('/posts/301.json')) {
      if (init.headers['X-CSRF-Token'] === 'old-tok') {
        return { ok: false, status: 403, json: async () => ({ reason: 'Invalid authenticity token' }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (url.includes('/posts/302.json')) {
      return { ok: false, status: 422, json: async () => ({ reason: 'Tag is locked' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await bg.processQueueInBackground();
  assert.equal(csrfHits, 1);
  assert.equal(res.updated, 1);
  assert.equal(res.errors, 1);
  assert.equal(Object.keys(mock.local[KEYS.TAG_SCRIPT_QUEUE]).length, 0);
  assert.equal(mock.sentTabMessages.find(m => m.message.postId === 301)?.message.status, 'updated');
  assert.equal(mock.sentTabMessages.find(m => m.message.postId === 302)?.message.status, 'locked');
});

test('background processQueueInBackground treats 403 hourly limit without refreshing CSRF', async () => {
  const { STORAGE_KEYS: KEYS } = require('../scripts/constants.js');
  const mock = createChromeMock({
    [KEYS.QUEUE_TAG_SCRIPTS_ENABLED]: true,
    [KEYS.TAG_SCRIPT_QUEUE]: {
      401: { id: 401, host: 'https://e621.net', changes: 'cat', reason: '', queuedAt: 1 }
    }
  }, { csrfToken: 'tok' });
  const bg = loadBackground();
  bg.resetThrottleForTest();

  let rootHits = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/')) {
      rootHits++;
      return { ok: true, status: 200, text: async () => '' };
    }
    if (url.includes('/posts/401.json')) {
      return { ok: false, status: 403, json: async () => ({ reason: 'Hourly limit exceeded' }) };
    }
    if (url.includes('/users/me.json')) {
      return { ok: true, status: 200, json: async () => ({ id: 1 }) };
    }
    if (url.includes('/post_versions.json')) {
      return { ok: true, status: 200, json: async () => [] };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await bg.processQueueInBackground();
  assert.equal(rootHits, 0);
  assert.equal(res.hitLimit, true);
  assert.ok(mock.local[KEYS.TAG_SCRIPT_QUEUE][401]);
  assert.ok(mock.alarms.has(bg.ALARM_RESUME));
});