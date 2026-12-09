const { test: base, chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const EXTENSION_PATH = path.resolve(__dirname, '../..');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildValidPng(textKey = '', textVal = '') {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const idatData = zlib.deflateSync(Buffer.from([0, 0, 0, 0, 0]));
  const chunks = [sig, pngChunk('IHDR', ihdrData)];
  if (textKey) {
    chunks.push(pngChunk('tEXt', Buffer.from(`${textKey}\0${textVal}`, 'latin1')));
  }
  chunks.push(pngChunk('IDAT', idatData), pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

const PLAIN_PNG = buildValidPng();
const AI_PNG = buildValidPng('Software', 'NovelAI\nNegative prompt: lowres\nSteps: 20');

function buildMockPageScript() {
  return `
    (function() {
      const initialBlacklist = ['bad_tag', 'prot_rule', 'off_rule'];
      let rawBlacklist = initialBlacklist.slice();
      const filterState = new Set(['off_rule']);
      const listeners = new Set();

      class MockEntry {
        constructor(text) {
          this.text = text;
          this._enabled = !filterState.has(text);
          this.matchIDs = new Set();
        }
        get enabled() { return this._enabled; }
        set enabled(val) {
          this._enabled = Boolean(val);
          if (this._enabled) filterState.delete(this.text);
          else filterState.add(this.text);
          window.E621.Blacklist.invalidate();
        }
        setEnabledWithoutSaving(val) {
          this._enabled = Boolean(val);
        }
      }

      const filters = {};
      for (const rule of rawBlacklist) {
        filters[rule] = new MockEntry(rule);
      }

      const blk = {
        filters,
        revealed: new Set(),
        setAllEnabled(en) {
          for (const e of Object.values(this.filters)) {
            e.setEnabledWithoutSaving(en);
            if (!en) filterState.add(e.text);
            else filterState.delete(e.text);
          }
          this.invalidate();
        },
        regenerateFilters() {
          for (const rule of rawBlacklist) {
            if (!this.filters[rule]) this.filters[rule] = new MockEntry(rule);
          }
        },
        invalidate() {
          const thumbs = document.querySelectorAll('article.thumbnail[data-id]');
          for (const entry of Object.values(this.filters)) {
            entry.matchIDs.clear();
            thumbs.forEach(t => {
              const id = Number(t.dataset.id);
              const tags = (t.dataset.tags || '').split(/\\s+/);
              if (tags.includes(entry.text)) entry.matchIDs.add(id);
            });
          }
          thumbs.forEach(t => {
            const id = Number(t.dataset.id);
            const isHidden = !this.revealed.has(id) && Object.values(this.filters).some(e => e.enabled && e.matchIDs.has(id));
            t.classList.toggle('blacklisted', isHidden);
          });
          const ul = document.querySelector('.blacklist-ui .blacklist-filters');
          if (ul) {
            ul.replaceChildren();
            let hiddenCount = 0;
            for (const [text, entry] of Object.entries(this.filters)) {
              if (!entry.matchIDs.size) continue;
              if (entry.enabled) hiddenCount += entry.matchIDs.size;
              const li = document.createElement('li');
              li.setAttribute('enabled', String(entry.enabled));
              li.addEventListener('click', () => { entry.enabled = !entry.enabled; });
              const a = document.createElement('a');
              a.href = '/posts?tags=' + encodeURIComponent(text);
              a.textContent = text;
              a.addEventListener('click', (e) => e.preventDefault());
              li.appendChild(a);
              ul.appendChild(li);
            }
            const cnt = document.querySelector('.blacklist-ui .blacklisted-count');
            if (cnt) cnt.textContent = '(' + hiddenCount + ')';
            const toggleBtn = document.querySelector('.blacklist-ui .blacklist-toggle-all');
            if (toggleBtn) {
              const anyDisabled = Object.values(this.filters).some(e => e.matchIDs.size && !e.enabled);
              toggleBtn.setAttribute('is-enabling', String(anyDisabled));
              toggleBtn.textContent = anyDisabled ? 'Enable All Filters' : 'Disable All Filters';
            }
          }
          document.dispatchEvent(new CustomEvent('e621:blacklist:changed', { detail: {} }));
        },
        flush() {},
        reveal(id) {
          this.revealed.add(Number(id));
          this.invalidate();
        }
      };

      class CurrentUserMock {
        get blacklist() { return rawBlacklist; }
        set blacklist(next) {
          rawBlacklist = Array.isArray(next) ? next.slice() : [];
          window.__e621SavedBlacklist = rawBlacklist.slice();
          blk.regenerateFilters();
          blk.invalidate();
          document.dispatchEvent(new CustomEvent('e621:blacklistUpdated', { detail: { blacklist: rawBlacklist } }));
        }
      }

      window.E621 = window.Danbooru = {
        Blacklist: blk,
        CurrentUser: new CurrentUserMock(),
        Storage: { Local: { Blacklist: { FilterState: filterState } } }
      };

      document.addEventListener('DOMContentLoaded', () => {
        blk.invalidate();
        document.querySelector('.blacklist-ui .blacklist-toggle-all')?.addEventListener('click', (e) => {
          blk.setAllEnabled(e.currentTarget.getAttribute('is-enabling') === 'true');
        });
        const link = document.getElementById('blacklist-edit-link');
        const dialog = document.querySelector('#dialog-container .dialog');
        const editTa = document.getElementById('blacklist-edit');
        const btnSave = document.getElementById('blacklist-save');
        const btnCancel = document.getElementById('blacklist-cancel');
        link?.addEventListener('click', (e) => {
          e.preventDefault();
          if (editTa) editTa.value = window.E621.CurrentUser.blacklist.join('\\n');
          dialog?.classList.remove('hidden');
        });
        btnSave?.addEventListener('click', () => {
          window.E621.CurrentUser.blacklist = (editTa?.value || '').split(/\\n\\r?/);
          dialog?.classList.add('hidden');
        });
        btnCancel?.addEventListener('click', () => {
          dialog?.classList.add('hidden');
        });
      });
    })();
  `;
}

function buildPostsPageHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Posts - e621</title>
  <meta name="csrf-token" content="test-csrf">
  <meta name="blacklisted-tags" content='["bad_tag","prot_rule","off_rule"]'>
  <script>${buildMockPageScript()}</script>
</head>
<body class="c-posts a-index" data-user-id="42" data-user-name="TestUser" data-st-contain="true" data-st-size="m">
  <nav class="navigation">
    <a href="#" id="blacklist-edit-link">Blacklist</a>
  </nav>
  <div id="page">
    <div class="sidebar">
      <section id="mode-box">
        <select id="mode-box-mode">
          <option value="view">View</option>
          <option value="edit">Edit</option>
        </select>
      </section>
      <section class="blacklist-ui" filters="3" collapsed="false">
        <div class="blacklist-header">Blacklisted <span class="blacklisted-count"></span></div>
        <ul class="blacklist-filters"></ul>
        <span class="blacklist-footer">
          <button type="button" class="blacklist-toggle-all">Disable All Filters</button>
        </span>
      </section>
    </div>
    <div class="content">
      <section class="posts-container">
        <article class="thumbnail rating-safe" data-id="1001" data-tags="fox solo prot_rule" data-rating="s" data-file-ext="png" data-score="10" data-fav-count="5" data-comment-count="1" data-preview-url="https://static1.e621.net/data/thumb.png" data-sample-url="https://static1.e621.net/data/thumb.png" data-file-url="https://static1.e621.net/data/thumb.png">
          <a class="thm-link" href="/posts/1001" title="Native title tooltip">
            <img src="https://static1.e621.net/data/thumb.png" alt="post #1001">
          </a>
        </article>
        <article class="thumbnail rating-safe" data-id="1002" data-tags="wolf solo dog" data-rating="s" data-file-ext="png" data-score="20" data-fav-count="8" data-comment-count="2" data-preview-url="https://static1.e621.net/data/thumb.png" data-sample-url="https://static1.e621.net/data/thumb.png" data-file-url="https://static1.e621.net/data/thumb.png">
          <a class="thm-link" href="/posts/1002" title="Native wolf tooltip">
            <img src="https://static1.e621.net/data/thumb.png" alt="post #1002">
          </a>
        </article>
        <article class="thumbnail rating-safe" data-id="1003" data-tags="fox bad_tag off_rule" data-rating="s" data-file-ext="png" data-score="5" data-fav-count="1" data-comment-count="0" data-preview-url="https://static1.e621.net/data/thumb.png" data-sample-url="https://static1.e621.net/data/thumb.png" data-file-url="https://static1.e621.net/data/thumb.png">
          <a class="thm-link" href="/posts/1003" title="Native fox tooltip">
            <img src="https://static1.e621.net/data/thumb.png" alt="post #1003">
          </a>
        </article>
      </section>
    </div>
  </div>
  <div id="dialog-container">
    <div class="dialog hidden" style="width: 400px; height: 400px;">
      <div class="dialog-header"><span>Blacklist</span></div>
      <div class="dialog-content">
        <div id="blacklist-edit-dialog">
          <textarea id="blacklist-edit" rows="8" cols="30"></textarea>
          <input type="button" value="Save" id="blacklist-save">
          <input type="button" value="Cancel" id="blacklist-cancel">
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function buildPostShowHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>#1001 - e621</title>
  <meta name="csrf-token" content="test-csrf">
  <meta name="post-id" content="1001">
</head>
<body class="c-posts a-show" data-user-id="42" data-user-name="TestUser" data-st-contain="true" data-st-size="m">
  <div id="page">
    <div class="sidebar">
      <section id="post-information">
        <h3>Information</h3>
        <ul class="post-sidebar-info">
          <li>Posted: 2026-01-01</li>
        </ul>
      </section>
    </div>
    <div class="content">
      <section id="image-container" data-id="1001" data-file-ext="png" data-file-url="https://static1.e621.net/data/ai.png" data-uploader="ArtistOne" data-uploader-id="42" data-tags="fox solo">
        <img id="image" src="https://static1.e621.net/data/thumb.png" alt="post">
      </section>
      <div class="bottom-notices">
        <div class="parent-children">
          <div class="notice notice-parent">Children: <a href="/posts?tags=parent%3A1001">1 child</a></div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function buildUserPageHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>User - ArtistOne - e621</title>
  <meta name="csrf-token" content="test-csrf">
</head>
<body class="c-users a-show" data-user-id="42" data-user-name="TestUser">
  <div id="page">
    <div class="user-card-name"><a href="/users/42">ArtistOne</a></div>
    <div class="profile-line">
      <span>Changes:</span>
      <a href="/post_versions?search[updater_id]=42"><h5>2</h5></a>
    </div>
  </div>
</body>
</html>`;
}

function buildUserSettingsHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Settings - e621</title>
  <meta name="csrf-token" content="test-csrf">
</head>
<body class="c-users a-edit" data-user-id="42" data-user-name="TestUser">
  <form id="settings-form" action="/users/42" method="post">
    <textarea id="user_blacklisted_tags" name="user[blacklisted_tags]">bad_tag
prot_rule
off_rule</textarea>
  </form>
</body>
</html>`;
}

function buildTimeoutedHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Timeouted - e621</title>
  <meta name="csrf-token" content="test-csrf">
</head>
<body class="c-posts" data-user-id="42" data-user-name="TestUser" data-st-contain="true" data-st-size="m">
  <div id="content"></div>
</body>
</html>`;
}

async function installMockRoutes(context, state = {}) {
  state.patchRequests = [];
  state.allRequests = [];
  state.patchReturn429 = Boolean(state.patchReturn429);

  await context.route('https://static1.e621.net/**', async (route) => {
    const url = route.request().url();
    const body = url.includes('ai.png') ? AI_PNG : PLAIN_PNG;
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body
    });
  });

  await context.route('https://e621.net/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    state.allRequests.push(`${req.method()} ${pathname}`);

    if (pathname === '/favicon.ico') {
      return route.fulfill({ status: 204, body: '' });
    }

    if (pathname === '/') {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><head><meta name="csrf-token" content="sw-csrf"></head><body></body></html>'
      });
    }

    if (pathname === '/posts' || pathname === '/posts/') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: buildPostsPageHtml() });
    }

    if (pathname === '/posts/timeouted') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: buildTimeoutedHtml() });
    }

    if (pathname === '/posts/1001') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: buildPostShowHtml() });
    }

    if (pathname === '/users/42') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: buildUserPageHtml() });
    }

    if (pathname === '/users/settings') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: buildUserSettingsHtml() });
    }

    if (pathname === '/users/42.json') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 42, name: 'ArtistOne', level_string: 'Member', is_banned: false })
      });
    }

    if (pathname === '/users/me.json') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 42, name: 'TestUser' })
      });
    }

    if (pathname === '/posts/1001.json') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 1001,
          rating: 's',
          files: {
            meta: { ext: 'png', size: 100, md5: 'aaa' },
            original: { width: 1, height: 1, url: 'https://static1.e621.net/data/ai.png' },
            preview: { width: 1, height: 1, jpg: 'https://static1.e621.net/data/thumb.png' }
          },
          stats: { score: { total: 10 }, fav_count: 5, comment_count: 1, vote: 0, is_favorited: false },
          flags: {},
          has: { parent: false, children: true },
          relationships: { parent_id: null, children: [1002] },
          tags: ['fox', 'solo']
        })
      });
    }

    if (pathname === '/posts/1002.json' && req.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 1002,
          rating: 's',
          flags: {},
          locked_tags: [],
          tags: ['wolf', 'solo', 'dog']
        })
      });
    }

    if (pathname === '/posts/1002.json' && req.method() === 'PATCH') {
      const postData = req.postData() || '';
      state.patchRequests.push(postData);
      if (state.patchReturn429) {
        return route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({ reason: 'Hourly limit exceeded' })
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 1002, rating: 's', tags: ['wolf', 'solo', 'cat'] })
      });
    }

    if (pathname === '/posts.json') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 1002,
            rating: 's',
            files: {
              meta: { ext: 'png', size: 100, md5: 'bbb' },
              original: { width: 1, height: 1, url: 'https://static1.e621.net/data/thumb.png' },
              preview: { width: 1, height: 1, jpg: 'https://static1.e621.net/data/thumb.png' }
            },
            stats: { score: { total: 20 }, fav_count: 8, comment_count: 2, vote: 0, is_favorited: false },
            flags: {},
            has: { parent: true, children: false },
            relationships: { parent_id: 1001, children: [] },
            tags: ['wolf', 'solo']
          }
        ])
      });
    }

    if (pathname === '/post_versions.json') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 501,
            post_id: 1001,
            version: 1,
            updated_at: '2026-01-01T12:00:00Z',
            added_tags: ['fox', 'solo'],
            removed_tags: [],
            tags: 'fox solo'
          },
          {
            id: 502,
            post_id: 1002,
            version: 2,
            updated_at: '2026-01-02T12:00:00Z',
            added_tags: ['cat'],
            removed_tags: ['dog'],
            tags: 'wolf solo cat'
          }
        ])
      });
    }

    if (pathname === '/tags.json') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { name: 'fox', category: 5 },
          { name: 'wolf', category: 5 },
          { name: 'cat', category: 5 },
          { name: 'solo', category: 0 },
          { name: 'dog', category: 5 }
        ])
      });
    }

    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
  });

  await context.route('https://rv.e621.net/**', route => route.abort());
}

const test = base.extend({
  context: async ({}, use) => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e621x-pw-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`
      ]
    });
    try {
      await use(context);
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  },
  serviceWorker: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(sw);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(serviceWorker.url().split('/')[2]);
  }
});

module.exports = { test, expect: base.expect, installMockRoutes };