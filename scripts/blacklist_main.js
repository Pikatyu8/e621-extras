/* Page-world (MAIN) helper for e621ng Blacklist protection.
 * Runs at document_start to clean protected downvoted id:N rules from localStorage
 * before site modules evaluate, and patches window.E621.Blacklist & Blacklist UI. */
(function () {
  'use strict';

  const FLAG_KEY = '__e621xBlacklistMainInit';
  const pageWin = (typeof globalThis.unsafeWindow !== 'undefined' && globalThis.unsafeWindow) || window;
  if (pageWin[FLAG_KEY]) return;
  pageWin[FLAG_KEY] = true;

  const PROTECTION_CACHE_KEY = 'e621x_downvote_protection';
  const FILTER_STATE_LS_KEY = 'e6.blk.filters';
  const PROTECTED_LI_CLASS = 'e621x-blacklist-protected';
  const DOWNVOTED_POST_CLASS = 'e621x-downvoted-blacklisted';
  const TOGGLE_HIDDEN_CLASS = 'e621x-hidden';

  const state = {
    active: false,
    ids: new Set()
  };

  let isSyncing = false;
  let uiObserver = null;
  let retryCount = 0;

  function idFromRule(rule) {
    const m = String(rule || '').trim().match(/^id:(\d+)$/i);
    return m ? Number(m[1]) : null;
  }

  function loadCachedProtection() {
    try {
      const raw = localStorage.getItem(PROTECTION_CACHE_KEY);
      if (!raw) {
        state.active = false;
        state.ids = new Set();
        return;
      }
      const parsed = JSON.parse(raw);
      state.active = Boolean(parsed?.active);
      state.ids = new Set(
        Array.isArray(parsed?.ids)
          ? parsed.ids.map(Number).filter(n => Number.isInteger(n) && n > 0)
          : []
      );
    } catch (_) {
      state.active = false;
      state.ids = new Set();
    }
  }

  function isProtectionActive() {
    return state.active && state.ids.size > 0;
  }

  function isProtectedRuleText(text) {
    if (!isProtectionActive()) return false;
    const id = idFromRule(text);
    return id !== null && state.ids.has(id);
  }

  function isProtectedEntry(entry) {
    return Boolean(entry && isProtectedRuleText(entry.text));
  }

  function cleanFilterStateFromLocalStorage() {
    if (!isProtectionActive()) return false;
    try {
      const raw = localStorage.getItem(FILTER_STATE_LS_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return false;
      const filtered = parsed.filter(rule => !isProtectedRuleText(rule));
      if (filtered.length === parsed.length) return false;
      if (filtered.length) localStorage.setItem(FILTER_STATE_LS_KEY, JSON.stringify(filtered));
      else localStorage.removeItem(FILTER_STATE_LS_KEY);
      return true;
    } catch (_) {
      return false;
    }
  }

  function getE621() {
    return pageWin.E621 || pageWin.Danbooru || null;
  }

  function getBlacklist() {
    return getE621()?.Blacklist || null;
  }

  function getLocalFilterState() {
    return getE621()?.Storage?.Local?.Blacklist?.FilterState || null;
  }

  function wrapEntryEnabled(entry) {
    if (!entry || entry.__e621xWrapped) return;
    const proto = Object.getPrototypeOf(entry);
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'enabled') : null;
    if (!desc?.get || !desc?.set) return;

    Object.defineProperty(entry, 'enabled', {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        if (isProtectedEntry(this)) return true;
        return desc.get.call(this);
      },
      set(val) {
        if (isProtectedEntry(this) && !val) return;
        desc.set.call(this, val);
      }
    });
    entry.__e621xWrapped = true;
  }

  function enforceProtection(blk) {
    if (!blk?.filters) return false;
    let changed = false;
    const filterState = getLocalFilterState();

    for (const entry of Object.values(blk.filters)) {
      wrapEntryEnabled(entry);
      if (isProtectedEntry(entry)) {
        if (filterState && filterState.has(entry.text)) {
          filterState.delete(entry.text);
          changed = true;
        }
        if (!entry._enabled) {
          entry.setEnabledWithoutSaving(true);
          changed = true;
        }
      }
    }

    if (filterState && isProtectionActive()) {
      for (const rule of Array.from(filterState)) {
        if (isProtectedRuleText(rule) && filterState.delete(rule)) {
          changed = true;
        }
      }
    }

    if (isProtectionActive() && blk.revealed?.size) {
      for (const id of state.ids) {
        if (blk.revealed.delete(id)) changed = true;
      }
    }

    return changed;
  }

  function patchBlacklistInstance() {
    const blk = getBlacklist();
    if (!blk) return null;
    if (blk.__e621xPatched) return blk;
    blk.__e621xPatched = true;

    const origSetAllEnabled = blk.setAllEnabled.bind(blk);
    blk.setAllEnabled = function (enabled) {
      if (!isProtectionActive()) {
        return origSetAllEnabled(enabled);
      }

      const disabledSet = new Set();
      for (const entry of Object.values(this.filters || {})) {
        wrapEntryEnabled(entry);
        if (isProtectedEntry(entry)) {
          entry.setEnabledWithoutSaving(true);
          continue;
        }
        entry.setEnabledWithoutSaving(enabled);
        if (!enabled) disabledSet.add(entry.text);
      }

      const localBlacklist = getE621()?.Storage?.Local?.Blacklist;
      if (localBlacklist) {
        localBlacklist.FilterState = disabledSet;
      }
      this.invalidate();
    };

    const origReveal = blk.reveal.bind(blk);
    blk.reveal = function (postId) {
      const id = Number(postId);
      if (isProtectionActive() && state.ids.has(id)) {
        return;
      }
      return origReveal(postId);
    };

    const origRegenerate = blk.regenerateFilters.bind(blk);
    blk.regenerateFilters = function () {
      origRegenerate();
      enforceProtection(this);
    };

    return blk;
  }

  function extractRuleFromItem(li) {
    const link = li.querySelector('a[href]');
    if (!link) return '';
    try {
      const url = new URL(link.getAttribute('href'), location.origin);
      return url.searchParams.get('tags') || '';
    } catch (_) {
      return '';
    }
  }

  function observeFilterLists() {
    if (!uiObserver && typeof MutationObserver !== 'undefined') {
      uiObserver = new MutationObserver(() => {
        if (!isSyncing) {
          queueMicrotask(syncUiOnly);
        }
      });
    }
    if (!uiObserver) return;
    document.querySelectorAll('section.blacklist-ui .blacklist-filters').forEach(list => {
      uiObserver.observe(list, { childList: true });
    });
  }

  function unwrapProtectedGroups(list) {
    list.querySelectorAll(':scope > li.e621x-blacklist-protected-group').forEach(group => {
      const innerList = group.querySelector(':scope > ul.e621x-blacklist-protected-list');
      if (innerList) {
        while (innerList.firstElementChild) {
          list.insertBefore(innerList.firstElementChild, group);
        }
      }
      group.remove();
    });
  }

  function wrapContiguousProtectedItems(list) {
    const children = Array.from(list.children);
    let currentGroup = null;
    let currentInnerList = null;

    for (const child of children) {
      if (child.tagName === 'LI' && child.classList.contains(PROTECTED_LI_CLASS)) {
        if (!currentGroup) {
          currentGroup = document.createElement('li');
          currentGroup.className = 'e621x-blacklist-protected-group';
          currentGroup.setAttribute('role', 'presentation');
          currentInnerList = document.createElement('ul');
          currentInnerList.className = 'e621x-blacklist-protected-list';
          currentGroup.appendChild(currentInnerList);
          list.insertBefore(currentGroup, child);
        }
        currentInnerList.appendChild(child);
      } else {
        currentGroup = null;
        currentInnerList = null;
      }
    }
  }

  function syncBlacklistUi() {
    const active = isProtectionActive();
    const widgets = document.querySelectorAll('section.blacklist-ui');

    for (const widget of widgets) {
      const list = widget.querySelector('.blacklist-filters');
      if (!list) continue;

      unwrapProtectedGroups(list);

      const items = list.querySelectorAll(':scope > li');
      const toggleBtn = widget.querySelector('.blacklist-footer button.blacklist-toggle-all');
      let totalCount = 0;
      let protectedCount = 0;
      let normalDisabledCount = 0;

      for (const li of items) {
        totalCount++;
        const link = li.querySelector('a[href]');
        const ruleText = extractRuleFromItem(li);
        const protectedRow = active && isProtectedRuleText(ruleText);

        if (protectedRow) {
          protectedCount++;
          li.setAttribute('enabled', 'true');
          li.classList.add(PROTECTED_LI_CLASS);
          li.setAttribute('aria-disabled', 'true');
          if (link) link.setAttribute('tabindex', '-1');
        } else {
          li.classList.remove(PROTECTED_LI_CLASS);
          li.removeAttribute('aria-disabled');
          if (link) link.removeAttribute('tabindex');
          if (li.getAttribute('enabled') === 'false') {
            normalDisabledCount++;
          }
        }
      }

      if (active && protectedCount > 0) {
        list.classList.add('e621x-has-protected');
        wrapContiguousProtectedItems(list);
      } else {
        list.classList.remove('e621x-has-protected');
      }

      if (toggleBtn) {
        if (active && totalCount > 0 && protectedCount === totalCount) {
          toggleBtn.classList.add(TOGGLE_HIDDEN_CLASS);
        } else {
          toggleBtn.classList.remove(TOGGLE_HIDDEN_CLASS);
          if (active) {
            const isEnabling = normalDisabledCount > 0;
            const label = isEnabling ? 'Enable All Filters' : 'Disable All Filters';
            toggleBtn.textContent = label;
            toggleBtn.setAttribute('is-enabling', String(isEnabling));
            toggleBtn.setAttribute('aria-label', label);
          }
        }
      }
    }
  }

  function syncHiddenPostOverlays() {
    const active = isProtectionActive();

    const imageContainer = document.getElementById('image-container');
    if (imageContainer) {
      const id = Number(imageContainer.dataset?.id || 0);
      const isDownvotedBlocked = active &&
        imageContainer.classList.contains('blacklisted') &&
        state.ids.has(id);
      imageContainer.classList.toggle(DOWNVOTED_POST_CLASS, isDownvotedBlocked);
    }

    document.querySelectorAll('article.thumbnail[data-id]').forEach(thumb => {
      const id = Number(thumb.dataset.id || 0);
      const isDownvotedBlocked = active &&
        thumb.classList.contains('blacklisted') &&
        state.ids.has(id);
      thumb.classList.toggle(DOWNVOTED_POST_CLASS, isDownvotedBlocked);
    });
  }

  function syncUiOnly() {
    if (isSyncing) return;
    isSyncing = true;
    try {
      uiObserver?.disconnect();
      syncBlacklistUi();
      syncHiddenPostOverlays();
    } finally {
      uiObserver?.takeRecords();
      observeFilterLists();
      isSyncing = false;
    }
  }

  function syncAll(invalidateIfClean = false) {
    cleanFilterStateFromLocalStorage();
    const blk = patchBlacklistInstance();

    if (blk) {
      const changed = enforceProtection(blk);
      if (changed || invalidateIfClean) {
        blk.invalidate();
        blk.flush();
      }
    } else if (document.readyState !== 'loading' && retryCount < 20) {
      retryCount++;
      setTimeout(() => syncAll(invalidateIfClean), 50);
    }

    syncUiOnly();
  }

  // Synchronously sanitize FilterState before site modules initialize
  loadCachedProtection();
  cleanFilterStateFromLocalStorage();

  document.addEventListener('click', (e) => {
    if (!isProtectionActive()) return;
    const protectedItem = e.target?.closest?.(`li.${PROTECTED_LI_CLASS}`);
    if (protectedItem) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  }, true);

  document.addEventListener('e621:blacklist:changed', () => {
    queueMicrotask(() => {
      patchBlacklistInstance();
      syncUiOnly();
    });
  });

  document.addEventListener('e621x:protection:sync', (e) => {
    const prevActive = isProtectionActive();
    // CustomEvent.detail is null across Chrome ISOLATED -> MAIN world boundaries; read shared localStorage
    if (e.detail && typeof e.detail === 'object' && 'active' in e.detail) {
      state.active = Boolean(e.detail.active);
      state.ids = new Set(
        Array.isArray(e.detail.ids)
          ? e.detail.ids.map(Number).filter(n => Number.isInteger(n) && n > 0)
          : []
      );
    } else {
      loadCachedProtection();
    }
    const nextActive = isProtectionActive();
    syncAll(prevActive && !nextActive);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      queueMicrotask(() => syncAll(false));
    });
  } else {
    queueMicrotask(() => syncAll(false));
  }

  pageWin.addEventListener('load', () => syncAll(false));
})();