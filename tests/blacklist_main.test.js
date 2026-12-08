const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createDomSandbox() {
  const listeners = new Map();
  const winListeners = new Map();
  const storageMap = new Map();
  const observerInstances = [];
  const postEvents = new Map();

  class FakeClassList {
    constructor(el) { this.el = el; }
    _arr() { return (this.el._className || '').trim().split(/\s+/).filter(Boolean); }
    _write(arr) {
      const prev = this.el._className || '';
      const next = Array.from(new Set(arr)).join(' ');
      this.el._className = next;
      if (prev !== next) notifyObservers(this.el, 'class', prev);
    }
    contains(c) { return this._arr().includes(c); }
    add(...cls) { this._write([...this._arr(), ...cls]); }
    remove(...cls) { this._write(this._arr().filter(c => !cls.includes(c))); }
    toggle(c, force) {
      const has = this.contains(c);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.add(c); else this.remove(c);
      return next;
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.id = '';
      this._className = '';
      this.classList = new FakeClassList(this);
      this.dataset = {};
      this.attributes = new Map();
      this.style = {};
      this.children = [];
      this.parentElement = null;
      this._value = '';
      this._textContent = '';
    }
    get className() { return this._className; }
    set className(v) {
      const prev = this._className || '';
      this._className = String(v || '');
      if (prev !== this._className) notifyObservers(this, 'class', prev);
    }
    get value() { return this._value; }
    set value(v) { this._value = String(v ?? ''); }
    get textContent() {
      return this.children.length ? this.children.map(c => c.textContent).join('') : this._textContent;
    }
    set textContent(v) { this._textContent = String(v ?? ''); }
    get firstElementChild() { return this.children[0] || null; }
    get offsetHeight() { return 200; }
    setAttribute(k, v) {
      if (k === 'id') this.id = String(v);
      else if (k === 'class') this.className = String(v);
      else this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      if (k === 'class') return this._className || null;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(child) {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    insertBefore(newNode, refNode) {
      if (newNode.parentElement) newNode.parentElement.removeChild(newNode);
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      newNode.parentElement = this;
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
      return newNode;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentElement = null;
    }
    remove() { this.parentElement?.removeChild(this); }
    replaceChildren(...nodes) {
      for (const c of [...this.children]) this.removeChild(c);
      this.append(...nodes);
    }
    getBoundingClientRect() { return { width: 0, height: 0, left: 0, right: 0, top: 0, bottom: 0 }; }
    matches(sel) {
      return sel.split(',').some(part => {
        part = part.trim();
        if (part === '.dialog') return this.classList.contains('dialog');
        if (part === '#blacklist-edit-link') return this.id === 'blacklist-edit-link';
        if (part === '.blacklist-header') return this.classList.contains('blacklist-header');
        if (part === 'section.blacklist-ui .blacklist-filters li') {
          return this.tagName === 'LI' && Boolean(this.closest('.blacklist-filters'));
        }
        if (part.startsWith('li.')) return this.tagName === 'LI' && this.classList.contains(part.slice(3));
        return false;
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const scopeOnly = sel.startsWith(':scope > ');
      const cleanSel = scopeOnly ? sel.slice(':scope > '.length).trim() : sel.trim();
      const results = [];
      const matchEl = (el) => {
        if (cleanSel === 'section.blacklist-ui') return el.tagName === 'SECTION' && el.classList.contains('blacklist-ui');
        if (cleanSel === '.blacklist-filters') return el.classList.contains('blacklist-filters');
        if (cleanSel === 'li.e621x-blacklist-protected-group') return el.tagName === 'LI' && el.classList.contains('e621x-blacklist-protected-group');
        if (cleanSel === 'li') return el.tagName === 'LI';
        if (cleanSel === 'a[href]') return el.tagName === 'A' && el.attributes.has('href');
        if (cleanSel === '.blacklist-footer button.blacklist-toggle-all') return el.tagName === 'BUTTON' && el.classList.contains('blacklist-toggle-all');
        if (cleanSel === 'article.thumbnail[data-id]') return el.tagName === 'ARTICLE' && el.classList.contains('thumbnail') && el.dataset.id !== undefined;
        if (cleanSel === '.e621x-blk-protected-panel') return el.classList.contains('e621x-blk-protected-panel');
        if (cleanSel === '.e621x-blk-protected-panel-title') return el.classList.contains('e621x-blk-protected-panel-title');
        if (cleanSel === '.e621x-blk-protected-panel-list') return el.classList.contains('e621x-blk-protected-panel-list');
        if (cleanSel === '.e621x-blk-protected-line') return el.classList.contains('e621x-blk-protected-line');
        if (cleanSel === 'ul.e621x-blacklist-protected-list') return el.tagName === 'UL' && el.classList.contains('e621x-blacklist-protected-list');
        return false;
      };
      if (scopeOnly) {
        for (const c of this.children) if (matchEl(c)) results.push(c);
        return results;
      }
      const walk = (node) => {
        for (const c of node.children) {
          if (matchEl(c)) results.push(c);
          walk(c);
        }
      };
      walk(this);
      return results;
    }
    querySelector(sel) {
      if (sel === '#user_blacklisted_tags') return findById(this, 'user_blacklisted_tags');
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  function findById(root, id) {
    for (const c of root.children) {
      if (c.id === id) return c;
      const found = findById(c, id);
      if (found) return found;
    }
    return null;
  }

  function notifyObservers(target, attrName, oldValue) {
    for (const obs of observerInstances) {
      for (const entry of obs.targets) {
        if (entry.target === target && (!entry.opts.attributeFilter || entry.opts.attributeFilter.includes(attrName))) {
          obs.pending.push({ type: 'attributes', target, attributeName: attrName, oldValue });
        }
      }
    }
  }

  function flushObservers() {
    for (const obs of observerInstances) {
      if (obs.pending.length) {
        const batch = obs.pending.splice(0);
        obs.cb(batch);
      }
    }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.pending = [];
      observerInstances.push(this);
    }
    observe(target, opts = {}) { this.targets.push({ target, opts }); }
    disconnect() { this.targets = []; this.pending = []; }
    takeRecords() { return this.pending.splice(0); }
  }

  const root = new FakeElement('html');
  const body = new FakeElement('body');
  root.appendChild(body);

  const document = {
    documentElement: root,
    body,
    readyState: 'complete',
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => findById(root, id),
    querySelectorAll: (sel) => root.querySelectorAll(sel),
    querySelector: (sel) => root.querySelector(sel),
    addEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, capture: cap });
    },
    dispatchEvent(evt) {
      const list = listeners.get(evt.type) || [];
      for (const h of list.filter(x => x.capture)) h.fn(evt);
      for (const h of list.filter(x => !x.capture)) h.fn(evt);
      return !evt.defaultPrevented;
    }
  };

  class FilterEntry {
    constructor(text, enabled = true, matchIDs = []) {
      this.text = text;
      this._enabled = enabled;
      this.matchIDs = new Set(matchIDs);
    }
    get enabled() { return this._enabled; }
    set enabled(v) { this._enabled = Boolean(v); }
    setEnabledWithoutSaving(v) { this._enabled = Boolean(v); }
  }

  let serverBlacklist = ['safe_tag', 'prot_on', 'mid_tag', 'prot_off', 'tail_tag'];
  const blk = {
    filters: {
      safe_tag: new FilterEntry('safe_tag', true, [1]),
      prot_on: new FilterEntry('prot_on', true, [2]),
      mid_tag: new FilterEntry('mid_tag', true, []),
      prot_off: new FilterEntry('prot_off', false, [3]),
      tail_tag: new FilterEntry('tail_tag', true, [])
    },
    revealed: new Set(),
    setAllEnabled(en) {
      for (const e of Object.values(this.filters)) e.enabled = en;
    },
    regenerateFilters() {},
    invalidate() {},
    flush() {},
    reveal(id) { this.revealed.add(id); }
  };

  class CurrentUserProto {
    get blacklist() { return serverBlacklist; }
    set blacklist(list) { serverBlacklist = list; }
  }
  const currentUser = new CurrentUserProto();

  const windowObj = {
    location: { origin: 'https://e621.net' },
    innerWidth: 1280,
    innerHeight: 800,
    E621: {
      Blacklist: blk,
      CurrentUser: currentUser,
      Storage: { Local: { Blacklist: { FilterState: new Set() } } }
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    }
  };

  const sandbox = {
    window: windowObj,
    document,
    MutationObserver: FakeMutationObserver,
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    URL,
    NodeFilter: { SHOW_TEXT: 4 },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k)
    },
    location: windowObj.location,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    requestAnimationFrame: (fn) => setTimeout(fn, 0)
  };
  sandbox.globalThis = sandbox;

  const code = fs.readFileSync(path.resolve(__dirname, '../scripts/blacklist_main.js'), 'utf8');
  vm.runInNewContext(code, sandbox);

  return { sandbox, document, body, blk, currentUser, storageMap, flushObservers, FakeElement, postEvents };
}

test('blacklist_main locks protected rules against toggle and setAllEnabled while keeping reveal working', async () => {
  const env = createDomSandbox();
  env.storageMap.set('e621x_tag_protection', JSON.stringify({
    enabled: true,
    tags: ['prot_on', 'prot_off']
  }));
  env.document.dispatchEvent(new env.sandbox.CustomEvent('e621x:protection:sync', {
    detail: { enabled: true, tags: ['prot_on', 'prot_off'] }
  }));

  // Protected entry enabled setter must ignore mutation
  env.blk.filters.prot_on.enabled = false;
  assert.equal(env.blk.filters.prot_on.enabled, true);

  // setAllEnabled(false) disables unprotected rules, preserves prot_on (true) and prot_off (false)
  env.blk.setAllEnabled(false);
  assert.equal(env.blk.filters.safe_tag.enabled, false);
  assert.equal(env.blk.filters.prot_on.enabled, true);
  assert.equal(env.blk.filters.prot_off.enabled, false);

  // setAllEnabled(true) enables unprotected rules, preserves prot_off (false)
  env.blk.setAllEnabled(true);
  assert.equal(env.blk.filters.safe_tag.enabled, true);
  assert.equal(env.blk.filters.prot_off.enabled, false);

  // Blacklist.reveal remains unblocked
  env.blk.reveal(2);
  assert.equal(env.blk.revealed.has(2), true);
});

test('blacklist_main quick edit side panel survives dialog open & double-pass and restores anchors on save', async () => {
  const env = createDomSandbox();
  const { FakeElement, body, document, currentUser } = env;

  const navLink = new FakeElement('a');
  navLink.id = 'blacklist-edit-link';
  body.appendChild(navLink);

  const dialog = new FakeElement('div');
  dialog.className = 'dialog hidden';
  const editDialog = new FakeElement('div');
  editDialog.id = 'blacklist-edit-dialog';
  const ta = new FakeElement('textarea');
  ta.id = 'blacklist-edit';
  editDialog.appendChild(ta);
  dialog.appendChild(editDialog);
  body.appendChild(dialog);

  document.dispatchEvent(new env.sandbox.CustomEvent('e621x:protection:sync', {
    detail: { enabled: true, tags: ['prot_on', 'prot_off'] }
  }));
  await new Promise(r => setTimeout(r, 10));

  // Simulate BlacklistQuickEdit opening dialog and populating full blacklist
  ta.value = currentUser.blacklist.join('\n');
  dialog.classList.remove('hidden');
  document.dispatchEvent({ type: 'click', target: navLink, preventDefault() {} });
  env.flushObservers();

  assert.equal(ta.value, 'safe_tag\nmid_tag\ntail_tag');
  assert.ok(ta.parentElement.classList.contains('e621x-blk-side-layout'));
  assert.ok(dialog.classList.contains('e621x-dialog-with-protected'));
  const lines = dialog.querySelectorAll('.e621x-blk-protected-line').map(el => el.textContent);
  assert.deepEqual(lines, ['prot_on', 'prot_off']);

  // Simulate saving edited unprotected lines
  ta.value = 'safe_tag\nnew_tag\ntail_tag';
  currentUser.blacklist = ta.value.split('\n');
  assert.deepEqual(currentUser.blacklist, ['safe_tag', 'prot_on', 'new_tag', 'prot_off', 'tail_tag']);
});

test('blacklist_main settings textarea restores protected rules into formdata', async () => {
  const env = createDomSandbox();
  const { FakeElement, body, document } = env;

  const form = new FakeElement('form');
  const ta = new FakeElement('textarea');
  ta.id = 'user_blacklisted_tags';
  ta.value = 'alpha\nprot_on\nbeta';
  form.appendChild(ta);
  body.appendChild(form);

  document.dispatchEvent(new env.sandbox.CustomEvent('e621x:protection:sync', {
    detail: { enabled: true, tags: ['prot_on'] }
  }));

  assert.equal(ta.value, 'alpha\nbeta');
  assert.ok(ta.parentElement.classList.contains('e621x-blk-side-layout'));

  ta.value = 'alpha\ngamma';
  const formMap = new Map();
  document.dispatchEvent({
    type: 'formdata',
    target: form,
    formData: { set: (k, v) => formMap.set(k, v) }
  });

  assert.equal(formMap.get('user[blacklisted_tags]'), 'alpha\nprot_on\ngamma');
});