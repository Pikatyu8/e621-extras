const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function extractHtmlIds(html) {
  return new Set(Array.from(html.matchAll(/\bid=["']([^"']+)["']/g), m => m[1]));
}

function extractReferencedIds(js) {
  return new Set([
    ...Array.from(js.matchAll(/\$\(\s*['"]([^'"]+)['"]\s*\)/g), m => m[1]),
    ...Array.from(js.matchAll(/document\.getElementById\(\s*['"]([^'"]+)['"]\s*\)/g), m => m[1])
  ]);
}

test('popup.js and flags.js only reference existing element IDs in HTML', () => {
  const popupHtml = fs.readFileSync(path.resolve(__dirname, '../popup/popup.html'), 'utf8');
  const popupJs = fs.readFileSync(path.resolve(__dirname, '../popup/popup.js'), 'utf8');
  const popupHtmlIds = extractHtmlIds(popupHtml);

  for (const id of extractReferencedIds(popupJs)) {
    assert.ok(popupHtmlIds.has(id), `popup/popup.js references missing HTML id="${id}"`);
  }

  const flagsHtml = fs.readFileSync(path.resolve(__dirname, '../flags.html'), 'utf8');
  const flagsJs = fs.readFileSync(path.resolve(__dirname, '../popup/flags.js'), 'utf8');
  const flagsHtmlIds = extractHtmlIds(flagsHtml);

  for (const id of extractReferencedIds(flagsJs)) {
    assert.ok(flagsHtmlIds.has(id), `popup/flags.js references missing HTML id="${id}"`);
  }
});

test('popup.js initializes on e621 tab without errors and wires tag protection toggle', async () => {
  const popupHtml = fs.readFileSync(path.resolve(__dirname, '../popup/popup.html'), 'utf8');
  const constantsJs = fs.readFileSync(path.resolve(__dirname, '../scripts/constants.js'), 'utf8');
  const popupJs = fs.readFileSync(path.resolve(__dirname, '../popup/popup.js'), 'utf8');

  const elements = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const storage = {
    e621_tag_protection_enabled: true,
    e621_protected_blacklist_tags: ['foo', 'bar'],
    e621_extra_show_uploader: true
  };

  function makeElement(id = '', extra = {}) {
    const classes = new Set();
    const elListeners = new Map();
    return {
      id,
      value: '',
      href: '',
      disabled: false,
      textContent: '',
      dataset: { ...extra },
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        toggle: (c, force) => {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c); else classes.delete(c);
          return next;
        },
        contains: (c) => classes.has(c)
      },
      addEventListener(type, fn) {
        if (!elListeners.has(type)) elListeners.set(type, []);
        elListeners.get(type).push(fn);
      },
      async trigger(type, evt = {}) {
        for (const fn of elListeners.get(type) || []) {
          await fn({ target: this, preventDefault() {}, ...evt });
        }
      },
      blur() {}
    };
  }

  for (const id of extractHtmlIds(popupHtml)) {
    elements.set(id, makeElement(id));
  }
  const tabBtns = ['main', 'blck', 'tagscr', 'hz'].map(t => makeElement('', { tab: t }));
  const btns = [elements.get('btnProcessQueue'), elements.get('btnShowTreePopup')];

  const documentObj = {
    activeElement: null,
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll(sel) {
      if (sel === '.tab-btn') return tabBtns;
      if (sel === '.btn') return btns;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    }
  };

  const windowObj = {
    location: { search: '' },
    close() {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    }
  };
  windowObj.parent = windowObj;

  const sandbox = {
    window: windowObj,
    document: documentObj,
    URLSearchParams,
    chrome: {
      runtime: {
        getManifest: () => ({ version: '1.6.0' }),
        getURL: (p) => `chrome-extension://test/${p}`
      },
      tabs: {
        async query() { return [{ id: 1, url: 'https://e621.net/posts/3744825' }]; },
        async sendMessage() { return { ok: true, status: 'Done' }; },
        create() {}
      },
      storage: {
        local: {
          async get(keys) {
            const out = {};
            for (const k of keys) if (k in storage) out[k] = storage[k];
            return out;
          },
          async set(patch) { Object.assign(storage, patch); }
        }
      }
    },
    MessageChannel: class { constructor() { this.port1 = {}; this.port2 = {}; } },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(constantsJs, sandbox);
  vm.runInNewContext(popupJs, sandbox);

  try {
    for (const fn of docListeners.get('DOMContentLoaded') || []) {
      await fn();
    }

    assert.equal(elements.get('inputTreePostId').value, '3744825');
    assert.equal(elements.get('btnVersion').textContent, 'v1.6.0');
    assert.equal(elements.get('tagProtectionBadge').textContent, 'ON');
    assert.equal(elements.get('tagProtectionDesc').textContent, 'Right-click rules in Blacklist (2 protected)');

    await elements.get('btnTagProtectionToggle').trigger('click');
    assert.equal(storage.e621_tag_protection_enabled, false);
    assert.equal(elements.get('tagProtectionBadge').textContent, 'OFF');

    await elements.get('btnShowUploader').trigger('click');
    assert.equal(storage.e621_extra_show_uploader, false);
  } finally {
    for (const fn of winListeners.get('unload') || []) {
      fn();
    }
  }
});