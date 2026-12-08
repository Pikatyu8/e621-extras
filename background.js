/* Service worker: manages tag script queue, IndexedDB image storage,
 * and background tag script execution without requiring open tabs. */
if (typeof importScripts === 'function') {
  importScripts('scripts/constants.js');
} else if (typeof require === 'function') {
  require('./scripts/constants.js');
}

const {
  ACTIONS,
  STORAGE_KEYS: KEYS,
  MIN_API_INTERVAL_MS,
  HOURLY_EDIT_LIMIT,
  RATE_LIMIT
} = E621_CONSTANTS;

const ALLOWED_HOST = /^(?:[a-z0-9-]+\.)*e(?:621|926)\.net$/i;
const DEFAULT_ORIGIN = 'https://e621.net';
const BASE64_CHUNK = 0x8000;
const TRANSIENT_RETRY_MS = 30000;

const ALARM_PERIODIC = 'tagQueueCheck';
const ALARM_RESUME = 'tagQueueResume';

function resolveOrigin(rawHost) {
  if (!rawHost) return DEFAULT_ORIGIN;
  try {
    const url = new URL(rawHost.startsWith('http') ? rawHost : `https://${rawHost}`);
    if (url.protocol === 'https:' && ALLOWED_HOST.test(url.hostname)) {
      return url.origin;
    }
  } catch (_) {
    // Fallback to default origin
  }
  return DEFAULT_ORIGIN;
}

// ---------- API throttling ----------
let nextApiSlot = 0;

function waitForApiSlot() {
  const now = Date.now();
  const slot = Math.max(now, nextApiSlot);
  nextApiSlot = slot + MIN_API_INTERVAL_MS;
  const waitMs = slot - now;
  return waitMs > 0 ? new Promise(resolve => setTimeout(resolve, waitMs)) : Promise.resolve();
}

async function throttledFetch(url, init) {
  await waitForApiSlot();
  return fetch(url, init);
}

// ---------- IndexedDB image store ----------
const DB_NAME = 'e621_extras_db';
const DB_VERSION = 1;
const STORE_NAME = 'post_images';

let dbPromise = null;

function openDatabase() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'postId' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

async function idbSaveImage(postId, dataUrl) {
  if (!dataUrl) return;
  const db = await openDatabase();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({ postId: Number(postId), dataUrl, savedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetImage(postId) {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(Number(postId));
    req.onsuccess = () => resolve(req.result?.dataUrl || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDeleteImage(postId) {
  const db = await openDatabase();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(Number(postId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbClearImages() {
  const db = await openDatabase();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------- Image fetch helpers ----------
function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
}

async function fetchImageAsDataUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) {
    throw new Error('Host not allowed');
  }
  const res = await fetch(url.href);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  if (!type.startsWith('image/')) throw new Error('Not an image');
  const bytes = new Uint8Array(await res.arrayBuffer());
  return `data:${type};base64,${toBase64(bytes)}`;
}

async function readUpToBytes(res, maxBytes) {
  if (!res.body?.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.length > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.length;
    }
  } finally {
    reader.releaseLock?.();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function fetchHeaderBytes(rawUrl, maxBytes = 524288) {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) {
    throw new Error('Host not allowed');
  }
  // Request only the first 512KB since metadata chunks are located before IDAT / SOS
  let res = await fetch(url.href, {
    headers: { 'Range': `bytes=0-${maxBytes - 1}` }
  });
  if (!res.ok && res.status !== 206) {
    res = await fetch(url.href);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = await readUpToBytes(res, maxBytes);
  return toBase64(bytes);
}

// ---------- Queue synchronization mutex & cancellation ----------
let queueTail = Promise.resolve();
let queueCancelToken = 0;

function runQueueOp(task) {
  const next = queueTail.then(task);
  queueTail = next.catch(err => console.warn('[background] queueOp error:', err));
  return next;
}

function scheduleResumeAlarm(whenMs) {
  if (typeof chrome !== 'undefined' && chrome.alarms?.create) {
    chrome.alarms.create(ALARM_RESUME, { when: whenMs });
  }
}

function clearResumeAlarm() {
  if (typeof chrome !== 'undefined' && chrome.alarms?.clear) {
    Promise.resolve(chrome.alarms.clear(ALARM_RESUME)).catch(() => {});
  }
}

// ---------- CSRF token management ----------
async function getCsrfToken(forceFresh = false, origin = DEFAULT_ORIGIN) {
  if (!forceFresh && chrome.storage?.session) {
    try {
      const data = await chrome.storage.session.get('csrfToken');
      if (data?.csrfToken) return data.csrfToken;
    } catch (err) {
      console.warn('[background] Failed to read csrfToken from storage.session:', err);
    }
  }

  try {
    // Lightweight fallback: root page HTML is significantly smaller than /posts
    const res = await throttledFetch(`${origin}/`, { credentials: 'include' });
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i)
      || html.match(/<meta\s+content=["']([^"']+)["']\s+name=["']csrf-token["']/i);
    if (match?.[1]) {
      const token = match[1];
      if (chrome.storage?.session) {
        await chrome.storage.session.set({ csrfToken: token }).catch(() => {});
      }
      return token;
    }
  } catch (err) {
    console.warn('[background] Failed to fetch CSRF token:', err);
  }
  return null;
}

// ---------- Broadcast post status to tabs ----------
async function broadcastPostStatus(postId, status, error = '') {
  if (!chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({ url: ['https://e621.net/*', 'https://e926.net/*'] });
    for (const tab of tabs) {
      Promise.resolve(chrome.tabs.sendMessage(tab.id, {
        action: ACTIONS.TAG_SCRIPT_POST_STATUS,
        postId: Number(postId),
        status,
        error
      })).catch(() => {});
    }
  } catch (err) {
    console.warn('[background] broadcastPostStatus error:', err);
  }
}

// ---------- Queue state operations ----------
function getDiffKey(token) {
  const raw = String(token || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  const body = lower.startsWith('-') ? lower.slice(1) : lower;
  const colonIdx = body.indexOf(':');
  if (colonIdx !== -1) {
    const prefix = body.slice(0, colonIdx);
    // Single-value metatags overwrite any previous value with the same prefix
    if (prefix === 'rating' || prefix === 'parent') {
      return `meta:${prefix}`;
    }
    // Preserve URL case for source: while allowing source:url and -source:url to supersede each other
    if (prefix === 'source') {
      return raw.startsWith('-') ? raw.slice(1) : raw;
    }
  }
  return body;
}

function mergeDiffs(oldDiff = '', newDiff = '') {
  const tokenMap = new Map();
  const parse = (str) => String(str || '').split(/\s+/).filter(Boolean);

  for (const token of [...parse(oldDiff), ...parse(newDiff)]) {
    const key = getDiffKey(token);
    if (key) tokenMap.set(key, token);
  }

  return Array.from(tokenMap.values()).join(' ');
}

async function enqueuePost(postId, editData = {}, senderOrigin = null) {
  const id = Number(postId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid post ID');
  }
  const data = await chrome.storage.local.get([KEYS.TAG_SCRIPT_QUEUE]);
  const queue = data[KEYS.TAG_SCRIPT_QUEUE] || {};
  const existing = queue[id];

  queue[id] = {
    id,
    host: resolveOrigin(editData.host || senderOrigin || existing?.host),
    changes: existing ? mergeDiffs(existing.changes, editData.changes) : editData.changes,
    reason: editData.reason || existing?.reason || '',
    queuedAt: existing?.queuedAt || Date.now(),
    previewUrl: editData.previewUrl || existing?.previewUrl || '',
    score: editData.score !== undefined ? editData.score : (existing?.score ?? 0),
    favCount: editData.favCount !== undefined ? editData.favCount : (existing?.favCount ?? 0),
    commentCount: editData.commentCount !== undefined ? editData.commentCount : (existing?.commentCount ?? 0),
    rating: editData.rating || existing?.rating || 's',
    fileExt: editData.fileExt || existing?.fileExt || 'jpg',
    tags: editData.tags !== undefined ? editData.tags : (existing?.tags || ''),
    flags: editData.flags !== undefined ? editData.flags : (existing?.flags || ''),
    hasParent: editData.hasParent !== undefined ? editData.hasParent : (existing?.hasParent ?? false),
    hasChildren: editData.hasChildren !== undefined ? editData.hasChildren : (existing?.hasChildren ?? false)
  };

  await chrome.storage.local.set({ [KEYS.TAG_SCRIPT_QUEUE]: queue });
  return queue;
}

async function dequeuePost(postId) {
  const id = Number(postId);
  const data = await chrome.storage.local.get([KEYS.TAG_SCRIPT_QUEUE]);
  const queue = data[KEYS.TAG_SCRIPT_QUEUE] || {};
  if (queue[id]) {
    delete queue[id];
    await chrome.storage.local.set({ [KEYS.TAG_SCRIPT_QUEUE]: queue });
    await idbDeleteImage(id);
    if (Object.keys(queue).length === 0) {
      await chrome.storage.local.set({
        [KEYS.QUEUE_SLOT_TIMESTAMPS]: [],
        [KEYS.QUEUE_TIMEOUT_UNTIL]: 0
      });
      clearResumeAlarm();
    }
  }
  return queue;
}

async function clearTagQueue() {
  queueCancelToken++;
  clearResumeAlarm();
  await chrome.storage.local.set({
    [KEYS.TAG_SCRIPT_QUEUE]: {},
    [KEYS.QUEUE_SLOT_TIMESTAMPS]: [],
    [KEYS.QUEUE_TIMEOUT_UNTIL]: 0
  });
  await idbClearImages();
}

// ---------- Background Queue Processor ----------
async function parseErrorResponse(res) {
  try {
    const jsonErr = await res.json();
    return jsonErr?.reason || jsonErr?.message || JSON.stringify(jsonErr);
  } catch (_) {
    return await res.text().catch(() => '');
  }
}

async function verifyHourlyLimitExceeded(origin = DEFAULT_ORIGIN) {
  try {
    const meRes = await throttledFetch(`${origin}/users/me.json`, { credentials: 'include' });
    if (!meRes.ok) return { isLimit: false, nextAvailableMs: 0, slots: [] };
    const me = await meRes.json();
    if (!me?.id) return { isLimit: false, nextAvailableMs: 0, slots: [] };

    const url = `${origin}/post_versions.json?search[updater_id]=${me.id}&limit=${HOURLY_EDIT_LIMIT}`;
    const vRes = await throttledFetch(url, { credentials: 'include' });
    if (!vRes.ok) return { isLimit: false, nextAvailableMs: 0, slots: [] };
    const list = await vRes.json();
    const versions = Array.isArray(list) ? list : (list?.post_versions || []);
    const now = Date.now();

    const recentTimestamps = RATE_LIMIT.collectRecentEditTimestamps(versions, now);
    if (recentTimestamps.length < HOURLY_EDIT_LIMIT) {
      return { isLimit: false, nextAvailableMs: 0, slots: [] };
    }

    const data = await chrome.storage.local.get([KEYS.TAG_SCRIPT_QUEUE]);
    const queue = data[KEYS.TAG_SCRIPT_QUEUE] || {};
    const slots = RATE_LIMIT.buildSlotSchedule(recentTimestamps, Object.keys(queue).length, now, false);
    const nextAvailableMs = Math.max(1000, slots[0] - now);
    await chrome.storage.local.set({ [KEYS.QUEUE_SLOT_TIMESTAMPS]: slots });
    return { isLimit: true, nextAvailableMs, slots };
  } catch (err) {
    console.warn('[background] verifyHourlyLimitExceeded error:', err);
    return { isLimit: false, nextAvailableMs: 0, slots: [] };
  }
}

async function patchPostTags(origin, item, csrf) {
  return throttledFetch(`${origin}/posts/${item.id}.json`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-CSRF-Token': csrf || ''
    },
    body: new URLSearchParams({
      'post[tag_string_diff]': item.changes,
      'post[edit_reason]': item.reason || ''
    }).toString(),
    credentials: 'include'
  });
}

async function processQueueInBackground() {
  const runToken = queueCancelToken;
  const data = await chrome.storage.local.get([
    KEYS.QUEUE_TAG_SCRIPTS_ENABLED,
    KEYS.TAG_SCRIPT_QUEUE,
    KEYS.QUEUE_TIMEOUT_UNTIL,
    KEYS.QUEUE_SLOT_TIMESTAMPS
  ]);

  if (!data[KEYS.QUEUE_TAG_SCRIPTS_ENABLED]) {
    return { total: 0, updated: 0, errors: 0, disabled: true };
  }

  const queue = data[KEYS.TAG_SCRIPT_QUEUE] || {};
  const items = Object.values(queue).sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0));
  if (!items.length) {
    clearResumeAlarm();
    await chrome.storage.local.set({
      [KEYS.QUEUE_SLOT_TIMESTAMPS]: [],
      [KEYS.QUEUE_TIMEOUT_UNTIL]: 0
    });
    return { total: 0, updated: 0, errors: 0 };
  }

  const now = Date.now();
  const slots = data[KEYS.QUEUE_SLOT_TIMESTAMPS] || [];
  const scheduledTime = slots[0] || Number(data[KEYS.QUEUE_TIMEOUT_UNTIL]) || 0;

  if (scheduledTime > now) {
    scheduleResumeAlarm(scheduledTime + 500);
    return { total: items.length, updated: 0, errors: 0, hitLimit: true };
  }

  let csrf = await getCsrfToken(false, resolveOrigin(items[0]?.host));
  let updated = 0;
  let errors = 0;
  let hitLimit = false;

  for (let i = 0; i < items.length; i++) {
    if (runToken !== queueCancelToken) break;

    const item = items[i];
    const origin = resolveOrigin(item.host);
    const latest = await chrome.storage.local.get([
      KEYS.QUEUE_TAG_SCRIPTS_ENABLED,
      KEYS.TAG_SCRIPT_QUEUE,
      KEYS.QUEUE_SLOT_TIMESTAMPS
    ]);

    if (!latest[KEYS.QUEUE_TAG_SCRIPTS_ENABLED]) break;
    if (!(latest[KEYS.TAG_SCRIPT_QUEUE] || {})[item.id]) continue;

    const currentSlots = latest[KEYS.QUEUE_SLOT_TIMESTAMPS] || [];
    const nextSlot = currentSlots[0] || 0;

    if (nextSlot > Date.now()) {
      hitLimit = true;
      await chrome.storage.local.set({ [KEYS.QUEUE_TIMEOUT_UNTIL]: nextSlot });
      scheduleResumeAlarm(nextSlot + 500);
      break;
    }

    try {
      let res = await patchPostTags(origin, item, csrf);
      let errorText = '';

      if (!res.ok) {
        errorText = await parseErrorResponse(res);
        if (res.status === 403 && !RATE_LIMIT.isHourlyLimitResponse(403, errorText)) {
          csrf = await getCsrfToken(true, origin);
          res = await patchPostTags(origin, item, csrf);
          if (!res.ok) {
            errorText = await parseErrorResponse(res);
          }
        }
      }

      if (!res.ok) {
        if (RATE_LIMIT.isHourlyLimitResponse(res.status, errorText)) {
          const check = await verifyHourlyLimitExceeded(origin);
          const delay = check.isLimit ? check.nextAvailableMs : (res.status === 429 ? 60000 : 30000);
          const resumeAt = Date.now() + delay;
          await chrome.storage.local.set({ [KEYS.QUEUE_TIMEOUT_UNTIL]: resumeAt });
          scheduleResumeAlarm(resumeAt + 500);
          hitLimit = true;
          break;
        }

        // Keep item queued on transient server/timeout errors so it can retry later
        if (res.status >= 500 || res.status === 408) {
          const resumeAt = Date.now() + TRANSIENT_RETRY_MS;
          await chrome.storage.local.set({ [KEYS.QUEUE_TIMEOUT_UNTIL]: resumeAt });
          scheduleResumeAlarm(resumeAt);
          errors++;
          hitLimit = true;
          break;
        }

        // Permanent 4xx failure (locked, deleted, invalid tag diff): dequeue to avoid blocking the queue
        await dequeuePost(item.id);
        await broadcastPostStatus(item.id, 'locked', errorText);
        errors++;
        continue;
      }

      // Success: dequeue and notify tabs to turn yellow outline into green
      await dequeuePost(item.id);
      await broadcastPostStatus(item.id, 'updated');
      const remainingSlots = (await chrome.storage.local.get([KEYS.QUEUE_SLOT_TIMESTAMPS]))[KEYS.QUEUE_SLOT_TIMESTAMPS] || [];
      if (remainingSlots.length > 0) {
        remainingSlots.shift();
        await chrome.storage.local.set({ [KEYS.QUEUE_SLOT_TIMESTAMPS]: remainingSlots });
      }
      updated++;
    } catch (err) {
      console.warn(`[background] Error processing queued post #${item.id}:`, err);
      errors++;
    }
  }

  if (!hitLimit && runToken === queueCancelToken) {
    const rem = (await chrome.storage.local.get([KEYS.TAG_SCRIPT_QUEUE]))[KEYS.TAG_SCRIPT_QUEUE] || {};
    if (Object.keys(rem).length === 0) {
      clearResumeAlarm();
      await chrome.storage.local.set({
        [KEYS.QUEUE_SLOT_TIMESTAMPS]: [],
        [KEYS.QUEUE_TIMEOUT_UNTIL]: 0
      });
    }
  }

  return { total: items.length, updated, errors, hitLimit };
}

// ---------- Message Router & Alarms ----------
function ensureAlarm() {
  if (typeof chrome === 'undefined' || !chrome.alarms?.get) return;
  chrome.alarms.get(ALARM_PERIODIC, (alarm) => {
    if (!alarm) {
      chrome.alarms.create(ALARM_PERIODIC, { periodInMinutes: 1 });
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;

    switch (msg?.action) {
      case ACTIONS.FETCH_IMAGE:
        fetchImageAsDataUrl(msg.url)
          .then(dataUrl => sendResponse({ ok: true, dataUrl }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.CHECK_AI_HEURISTICS:
        fetchHeaderBytes(msg.url)
          .then(base64Data => sendResponse({ ok: true, base64Data }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.SAVE_IMAGE:
        idbSaveImage(msg.postId, msg.dataUrl)
          .then(() => sendResponse({ ok: true }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.GET_IMAGE:
        idbGetImage(msg.postId)
          .then(dataUrl => sendResponse({ ok: true, dataUrl }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.DELETE_IMAGE:
        idbDeleteImage(msg.postId)
          .then(() => sendResponse({ ok: true }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.CLEAR_IMAGES:
        idbClearImages()
          .then(() => sendResponse({ ok: true }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.ENQUEUE_TAG_SCRIPT:
        runQueueOp(() => enqueuePost(msg.postId, msg.editData, sender?.tab?.url))
          .then(queue => sendResponse({ ok: true, queue }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.DEQUEUE_TAG_SCRIPT:
        runQueueOp(() => dequeuePost(msg.postId))
          .then(queue => sendResponse({ ok: true, queue }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.CLEAR_TAG_QUEUE:
        runQueueOp(() => clearTagQueue())
          .then(() => sendResponse({ ok: true }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.PROCESS_TAG_QUEUE:
        runQueueOp(() => processQueueInBackground())
          .then(res => sendResponse({ ok: true, ...res }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;

      case ACTIONS.SET_CSRF_TOKEN:
        if (msg.csrfToken && chrome.storage?.session) {
          chrome.storage.session.set({ csrfToken: msg.csrfToken })
            .then(() => sendResponse({ ok: true }))
            .catch((err) => {
              console.warn('[background] Failed to save csrfToken to storage.session:', err);
              sendResponse({ ok: false, error: err.message });
            });
          return true;
        }
        sendResponse({ ok: true });
        return false;

      default:
        return false;
    }
  });

  if (chrome.alarms?.onAlarm) {
    chrome.alarms.onAlarm.addListener(async (alarm) => {
      if (alarm.name === ALARM_PERIODIC || alarm.name === ALARM_RESUME) {
        await runQueueOp(() => processQueueInBackground());
      }
    });
  }

  chrome.runtime.onInstalled?.addListener(ensureAlarm);
  chrome.runtime.onStartup?.addListener(ensureAlarm);
  ensureAlarm();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ALARM_PERIODIC,
    ALARM_RESUME,
    mergeDiffs,
    getDiffKey,
    enqueuePost,
    dequeuePost,
    clearTagQueue,
    verifyHourlyLimitExceeded,
    processQueueInBackground,
    resetThrottleForTest: () => { nextApiSlot = 0; }
  };
}