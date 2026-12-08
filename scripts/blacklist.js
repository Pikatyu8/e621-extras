/* Protected blacklist tags manager (ISOLATED <-> MAIN world bridge).
 * Stores protected rules and toggle state in chrome.storage.local,
 * mirrors them to localStorage for synchronous document_start application,
 * and handles right-click toggle events coming from the page. */
E621X.define('blacklist', ['utils'], (U) => {
  'use strict';
  const { STORAGE_KEYS: KEYS } = E621_CONSTANTS;

  const PROTECTION_CACHE_KEY = 'e621x_tag_protection';
  const LEGACY_CACHE_KEY = 'e621x_downvote_protection';
  const TOGGLE_ATTR = 'e621xToggleRule';

  const queue = U.createQueue();

  function normalizeRule(rule) {
    const trimmed = String(rule || '').trim();
    if (!trimmed || trimmed.startsWith('#')) return '';
    return trimmed.toLowerCase().replace(/ #.*$/, '').trim();
  }

  function writeProtectionState(enabled, tags) {
    const cleanTags = Array.from(new Set(
      (Array.isArray(tags) ? tags : []).map(normalizeRule).filter(Boolean)
    ));
    try {
      localStorage.removeItem(LEGACY_CACHE_KEY);
      localStorage.setItem(PROTECTION_CACHE_KEY, JSON.stringify({
        enabled: Boolean(enabled),
        tags: cleanTags
      }));
    } catch (_) {
      // Ignore storage write errors
    }
    document.dispatchEvent(new CustomEvent('e621x:protection:sync', {
      detail: { enabled: Boolean(enabled), tags: cleanTags }
    }));
  }

  async function syncProtection() {
    const [enabledVal, rawTags] = await Promise.all([
      U.storageGet(KEYS.TAG_PROTECTION_ENABLED, true),
      U.storageGet(KEYS.PROTECTED_TAGS, [])
    ]);
    const enabled = enabledVal !== false;
    const tags = Array.isArray(rawTags) ? rawTags : [];
    writeProtectionState(enabled, tags);
  }

  async function toggleRule(ruleText) {
    const norm = normalizeRule(ruleText);
    if (!norm) return;

    await queue.run(async () => {
      const enabledVal = await U.storageGet(KEYS.TAG_PROTECTION_ENABLED, true);
      if (enabledVal === false) return;

      const current = await U.storageGet(KEYS.PROTECTED_TAGS, []);
      const list = Array.isArray(current) ? current.map(normalizeRule).filter(Boolean) : [];
      const set = new Set(list);

      if (set.has(norm)) {
        set.delete(norm);
        U.showToast(`Protection removed: ${norm}`);
      } else {
        set.add(norm);
        U.showToast(`Protected: ${norm}`);
      }

      const next = Array.from(set);
      await U.storageSet(KEYS.PROTECTED_TAGS, next);
      writeProtectionState(true, next);
    });
  }

  function init() {
    document.addEventListener('e621x:protection:toggle', (e) => {
      const rawRule = (typeof e.detail === 'string' && e.detail)
        ? e.detail
        : document.documentElement.dataset[TOGGLE_ATTR];
      delete document.documentElement.dataset[TOGGLE_ATTR];
      if (rawRule) toggleRule(rawRule);
    });

    if (chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes[KEYS.TAG_PROTECTION_ENABLED] || changes[KEYS.PROTECTED_TAGS]) {
          syncProtection();
        }
      });
    }

    syncProtection();
  }

  return { init };
});