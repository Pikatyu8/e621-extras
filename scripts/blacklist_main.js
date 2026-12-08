/* Page-world (MAIN) handler for protected blacklist rules.
 * - Locks protected rules in their current state against left-click, hotkeys and Disable/Enable All Filters.
 * - Toggles rule protection on right-click in .blacklist-ui (.blacklist-filters li).
 * - Wraps contiguous protected rules in a single bordered container sized to actual rendered text bounds.
 * - Renders protected rules in an uneditable side panel next to #blacklist-edit and #user_blacklisted_tags,
 *   restoring them into the save payload without touching the native textarea UX.
 * - Replaces "blacklisted" overlay text with "protected\nblacklisted" on posts hidden by a protected rule. */
(function () {
  'use strict';

  const FLAG_KEY = '__e621xBlacklistMainInit';
  const pageWin = (typeof globalThis.unsafeWindow !== 'undefined' && globalThis.unsafeWindow) || window;
  if (pageWin[FLAG_KEY]) return;
  pageWin[FLAG_KEY] = true;

  const PROTECTION_CACHE_KEY = 'e621x_tag_protection';
  const LEGACY_CACHE_KEY = 'e621x_downvote_protection';
  const TOGGLE_ATTR = 'e621xToggleRule';

  const PROTECTED_LI_CLASS = 'e621x-blacklist-protected';
  const PROTECTED_POST_CLASS = 'e621x-protected-blacklisted';
  const TOGGLE_HIDDEN_CLASS = 'e621x-hidden';

  const state = {
    enabled: true,
    tags: new Set()
  };

  let isSyncing = false;
  let uiObserver = null;
  let filterResizeObserver = null;
  let dialogObserver = null;
  let suppressNextDialogObserver = false;
  let retryCount = 0;
  const textareaSnapshots = new WeakMap();
  const settingsPanelObservers = new WeakMap();

  function normalizeRule(rule) {
    const trimmed = String(rule || '').trim();
    if (!trimmed || trimmed.startsWith('#')) return '';
    return trimmed.toLowerCase().replace(/ #.*$/, '').trim();
  }

  function loadCachedProtection() {
    try {
      localStorage.removeItem(LEGACY_CACHE_KEY);
      const raw = localStorage.getItem(PROTECTION_CACHE_KEY);
      if (!raw) {
        state.enabled = true;
        state.tags = new Set();
        return;
      }
      const parsed = JSON.parse(raw);
      state.enabled = parsed?.enabled !== false;
      state.tags = new Set(
        Array.isArray(parsed?.tags)
          ? parsed.tags.map(normalizeRule).filter(Boolean)
          : []
      );
    } catch (_) {
      state.enabled = true;
      state.tags = new Set();
    }
  }

  function isProtectionActive() {
    return state.enabled && state.tags.size > 0;
  }

  function isProtectedRuleText(text) {
    if (!isProtectionActive()) return false;
    const norm = normalizeRule(text);
    return Boolean(norm && state.tags.has(norm));
  }

  function isProtectedEntry(entry) {
    return Boolean(entry && isProtectedRuleText(entry.text));
  }

  function getProtectionSignature() {
    return `${state.enabled}:${Array.from(state.tags).sort().join('\n')}`;
  }

  function getE621() {
    return pageWin.E621 || pageWin.Danbooru || null;
  }

  function getBlacklist() {
    return getE621()?.Blacklist || null;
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
        return desc.get.call(this);
      },
      set(val) {
        if (isProtectedEntry(this)) return;
        desc.set.call(this, val);
      }
    });
    entry.__e621xWrapped = true;
  }

  function wrapAllEntries(blk) {
    if (!blk?.filters) return;
    for (const entry of Object.values(blk.filters)) {
      wrapEntryEnabled(entry);
    }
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
          // Preserve current enabled/disabled state for protected rules
          if (!entry._enabled) disabledSet.add(entry.text);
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

    const origRegenerate = blk.regenerateFilters.bind(blk);
    blk.regenerateFilters = function () {
      origRegenerate();
      wrapAllEntries(this);
    };

    wrapAllEntries(blk);
    return blk;
  }

  function buildSnapshotFromLines(lines) {
    const snapshot = [];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (!isProtectedRuleText(raw)) continue;

      let anchorAfterNorm = '';
      for (let j = i - 1; j >= 0; j--) {
        const norm = normalizeRule(lines[j]);
        if (norm) {
          anchorAfterNorm = norm;
          break;
        }
      }

      let anchorBeforeNorm = '';
      for (let j = i + 1; j < lines.length; j++) {
        if (isProtectedRuleText(lines[j])) continue;
        const norm = normalizeRule(lines[j]);
        if (norm) {
          anchorBeforeNorm = norm;
          break;
        }
      }

      snapshot.push({
        raw,
        norm: normalizeRule(raw),
        anchorAfterNorm,
        anchorBeforeNorm,
        origIndex: i
      });
    }
    return snapshot;
  }

  function mergeProtectedLines(userLines, snapshot) {
    const baseLines = (userLines.length === 1 && userLines[0] === '') ? [] : userLines;
    if (!snapshot?.length) return baseLines;

    const protectedNorms = new Set(snapshot.map(s => s.norm));
    const result = baseLines.filter(line => !protectedNorms.has(normalizeRule(line)));

    for (const item of snapshot) {
      let insertAt = -1;

      if (item.anchorAfterNorm) {
        const afterIdx = result.findIndex(l => normalizeRule(l) === item.anchorAfterNorm);
        if (afterIdx !== -1) {
          insertAt = afterIdx + 1;
          while (insertAt < result.length && protectedNorms.has(normalizeRule(result[insertAt]))) {
            insertAt++;
          }
        }
      }

      if (insertAt === -1 && item.anchorBeforeNorm) {
        const beforeIdx = result.findIndex(l => normalizeRule(l) === item.anchorBeforeNorm);
        if (beforeIdx !== -1) {
          insertAt = beforeIdx;
        }
      }

      if (insertAt === -1) {
        insertAt = Math.min(item.origIndex, result.length);
        if (insertAt === result.length && result.length > 0 && result[result.length - 1] === '') {
          insertAt = result.length - 1;
        }
      }

      result.splice(insertAt, 0, item.raw);
    }

    return result;
  }

  function patchCurrentUser() {
    const user = getE621()?.CurrentUser;
    if (!user || user.__e621xPatched) return user;
    user.__e621xPatched = true;

    const proto = Object.getPrototypeOf(user);
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'blacklist') : null;
    if (!desc?.get || !desc?.set) return user;

    Object.defineProperty(user, 'blacklist', {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        return desc.get.call(this);
      },
      set(newList) {
        if (!isProtectionActive()) {
          return desc.set.call(this, newList);
        }
        const ta = document.getElementById('blacklist-edit');
        const snapshot = (ta && textareaSnapshots.get(ta)) || buildSnapshotFromLines(desc.get.call(this) || []);
        const merged = mergeProtectedLines(Array.isArray(newList) ? newList : [], snapshot);
        return desc.set.call(this, merged);
      }
    });

    return user;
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

  // Measures the rightmost rendered glyph edge across all wrapped text lines inside a root element
  function measureMaxTextRight(root, minRight) {
    let maxRight = minRight;
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const raw = node.textContent || '';
      const trimmedStart = raw.length - raw.trimStart().length;
      const trimmedEnd = raw.trimEnd().length;
      if (trimmedEnd <= trimmedStart) continue;
      range.setStart(node, trimmedStart);
      range.setEnd(node, trimmedEnd);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) {
          maxRight = Math.max(maxRight, rect.right);
        }
      }
    }
    return maxRight;
  }

  function shrinkProtectedGroupWidths() {
    document.querySelectorAll('.blacklist-ui:not(.blacklist-inline) .blacklist-filters li.e621x-blacklist-protected-group').forEach(group => {
      const innerList = group.querySelector(':scope > ul.e621x-blacklist-protected-list');
      if (!innerList) return;

      group.style.width = '';
      const listRect = innerList.getBoundingClientRect();
      if (listRect.width <= 0 || listRect.height <= 0) return;

      const prevHeight = listRect.height;
      let maxRight = listRect.left;

      for (const li of innerList.querySelectorAll(':scope > li')) {
        const textRoot = li.querySelector('a') || li;
        maxRight = measureMaxTextRight(textRoot, maxRight);
      }

      if (maxRight > listRect.left) {
        // 3px left pad + 3px right pad + 1px left border + 1px right border = 8px
        const targetWidth = Math.ceil(maxRight - listRect.left + 0.5) + 8;
        group.style.width = `${targetWidth}px`;
        if (innerList.getBoundingClientRect().height > prevHeight + 0.5) {
          group.style.width = `${targetWidth + 2}px`;
        }
      }
    });
  }

  function shrinkProtectedPanelLines(listEl) {
    if (!listEl) return;
    listEl.querySelectorAll(':scope > .e621x-blk-protected-line').forEach(line => {
      line.style.width = '';
      const boxRect = line.getBoundingClientRect();
      if (boxRect.width <= 0 || boxRect.height <= 0) return;

      const prevHeight = boxRect.height;
      const maxRight = measureMaxTextRight(line, boxRect.left);
      if (maxRight > boxRect.left) {
        // boxRect.left includes 1px left border + 3px left pad; add 3px right pad + 1px right border = 4px
        const targetWidth = Math.ceil(maxRight - boxRect.left + 0.5) + 4;
        line.style.width = `${targetWidth}px`;
        if (line.getBoundingClientRect().height > prevHeight + 0.5) {
          line.style.width = `${targetWidth + 2}px`;
        }
      }
    });
  }

  function observeFilterLists() {
    if (!uiObserver && typeof MutationObserver !== 'undefined') {
      uiObserver = new MutationObserver(() => {
        if (!isSyncing) {
          queueMicrotask(syncUiOnly);
        }
      });
    }
    if (!filterResizeObserver && typeof ResizeObserver !== 'undefined') {
      filterResizeObserver = new ResizeObserver(() => {
        if (!isSyncing) shrinkProtectedGroupWidths();
      });
    }
    document.querySelectorAll('section.blacklist-ui .blacklist-filters').forEach(list => {
      uiObserver?.observe(list, { childList: true });
      filterResizeObserver?.observe(list);
    });
  }

  function observeQuickEditDialog() {
    const ta = document.getElementById('blacklist-edit');
    const dialog = ta?.closest('.dialog');
    if (!dialog || dialog.__e621xDialogObserved || typeof MutationObserver === 'undefined') return;
    dialog.__e621xDialogObserved = true;

    if (!dialogObserver) {
      dialogObserver = new MutationObserver((mutations) => {
        const editTa = document.getElementById('blacklist-edit');
        const dlg = editTa?.closest('.dialog');
        if (!editTa || !dlg || dlg.classList.contains('hidden')) return;

        const justOpened = mutations.some(m => {
          const hadHidden = typeof m.oldValue === 'string' && m.oldValue.split(/\s+/).includes('hidden');
          return hadHidden && !dlg.classList.contains('hidden');
        });
        if (!justOpened) return;

        if (suppressNextDialogObserver) {
          suppressNextDialogObserver = false;
          return;
        }

        const lines = editTa.value.split(/\r?\n/);
        if (lines.some(isProtectedRuleText) || editTa.dataset.e621xInitialized !== 'true') {
          prepareTextareaFromFullValue(editTa);
        } else if ((getE621()?.CurrentUser?.blacklist || []).some(isProtectedRuleText)) {
          refreshTextareaProtection(editTa);
        } else {
          prepareTextareaFromFullValue(editTa);
        }
      });
    }
    dialogObserver.observe(dialog, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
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

    shrinkProtectedGroupWidths();
  }

  function isPostHiddenByProtectedRule(blk, postId) {
    if (!blk?.filters || !isProtectionActive() || !postId) return false;
    for (const entry of Object.values(blk.filters)) {
      if (entry.enabled && isProtectedEntry(entry) && entry.matchIDs?.has(postId)) {
        return true;
      }
    }
    return false;
  }

  function syncHiddenPostOverlays() {
    const blk = getBlacklist();
    const active = isProtectionActive();

    const imageContainer = document.getElementById('image-container');
    if (imageContainer) {
      const id = Number(imageContainer.dataset?.id || 0);
      const isProtectedHidden = active &&
        imageContainer.classList.contains('blacklisted') &&
        isPostHiddenByProtectedRule(blk, id);
      imageContainer.classList.toggle(PROTECTED_POST_CLASS, isProtectedHidden);
    }

    document.querySelectorAll('article.thumbnail[data-id]').forEach(thumb => {
      const id = Number(thumb.dataset.id || 0);
      const isProtectedHidden = active &&
        thumb.classList.contains('blacklisted') &&
        isPostHiddenByProtectedRule(blk, id);
      thumb.classList.toggle(PROTECTED_POST_CLASS, isProtectedHidden);
    });
  }

  // ---------- Side panel for #blacklist-edit and #user_blacklisted_tags ----------
  function clampDialogToViewport(dialog) {
    if (!dialog || dialog.classList.contains('hidden')) return;
    const rect = dialog.getBoundingClientRect();
    if (rect.right > window.innerWidth - 16) {
      const nextLeft = Math.max(16, window.innerWidth - rect.width - 16);
      dialog.style.left = `${Math.round(nextLeft)}px`;
    }
  }

  function unwrapSidePanel(textarea) {
    textareaSnapshots.delete(textarea);
    settingsPanelObservers.get(textarea)?.disconnect();
    settingsPanelObservers.delete(textarea);
    const layout = textarea.parentElement;
    if (layout && layout.classList.contains('e621x-blk-side-layout')) {
      const parent = layout.parentElement;
      if (parent) {
        parent.insertBefore(textarea, layout);
      }
      layout.remove();
    }
    if (textarea.id === 'blacklist-edit') {
      textarea.closest('.dialog')?.classList.remove('e621x-dialog-with-protected');
    }
  }

  function applyProtectionToLines(textarea, fullLines) {
    const snapshot = isProtectionActive() ? buildSnapshotFromLines(fullLines) : [];
    textarea.dataset.e621xProtectionSig = getProtectionSignature();

    if (!snapshot.length) {
      const hadSnapshot = textareaSnapshots.has(textarea);
      if (hadSnapshot || textarea.parentElement?.classList.contains('e621x-blk-side-layout')) {
        textarea.value = fullLines.join('\n');
        unwrapSidePanel(textarea);
      }
      return;
    }

    const unprotectedLines = fullLines.filter(line => !isProtectedRuleText(line));
    textareaSnapshots.set(textarea, snapshot);
    textarea.value = unprotectedLines.join('\n');

    let layout = textarea.parentElement;
    if (!layout || !layout.classList.contains('e621x-blk-side-layout')) {
      layout = document.createElement('div');
      const modifier = textarea.id === 'blacklist-edit' ? 'e621x-blk-side-layout--dialog' : 'e621x-blk-side-layout--settings';
      layout.className = `e621x-blk-side-layout ${modifier}`;
      textarea.parentElement?.insertBefore(layout, textarea);
      layout.appendChild(textarea);

      const panel = document.createElement('div');
      panel.className = 'e621x-blk-protected-panel';
      const title = document.createElement('div');
      title.className = 'e621x-blk-protected-panel-title';
      const list = document.createElement('div');
      list.className = 'e621x-blk-protected-panel-list';
      panel.append(title, list);
      layout.appendChild(panel);

      if (textarea.id === 'user_blacklisted_tags' && typeof ResizeObserver !== 'undefined') {
        const syncHeight = () => {
          if (textarea.offsetHeight > 0) {
            panel.style.height = `${textarea.offsetHeight}px`;
            shrinkProtectedPanelLines(list);
          }
        };
        const ro = new ResizeObserver(syncHeight);
        ro.observe(textarea);
        settingsPanelObservers.set(textarea, ro);
      }
    }

    const panel = layout.querySelector(':scope > .e621x-blk-protected-panel');
    const titleEl = panel.querySelector(':scope > .e621x-blk-protected-panel-title');
    const listEl = panel.querySelector(':scope > .e621x-blk-protected-panel-list');

    titleEl.textContent = `Protected (${snapshot.length})`;
    listEl.replaceChildren();
    for (const item of snapshot) {
      const row = document.createElement('div');
      row.className = 'e621x-blk-protected-line';
      row.textContent = item.raw;
      listEl.appendChild(row);
    }

    if (textarea.id === 'user_blacklisted_tags' && textarea.offsetHeight > 0) {
      panel.style.height = `${textarea.offsetHeight}px`;
    }

    if (textarea.id === 'blacklist-edit') {
      const dialog = textarea.closest('.dialog');
      if (dialog) {
        dialog.classList.add('e621x-dialog-with-protected');
        requestAnimationFrame(() => {
          clampDialogToViewport(dialog);
          shrinkProtectedPanelLines(listEl);
        });
      }
    } else {
      requestAnimationFrame(() => shrinkProtectedPanelLines(listEl));
    }
  }

  function prepareTextareaFromFullValue(textarea) {
    if (!textarea) return;
    const fullLines = textarea.value.split(/\r?\n/);
    const prevSnapshot = textareaSnapshots.get(textarea);
    if (
      prevSnapshot?.length &&
      isProtectionActive() &&
      !fullLines.some(isProtectedRuleText) &&
      textarea.id === 'blacklist-edit' &&
      (getE621()?.CurrentUser?.blacklist || []).some(isProtectedRuleText)
    ) {
      refreshTextareaProtection(textarea);
      return;
    }
    textarea.dataset.e621xInitialized = 'true';
    applyProtectionToLines(textarea, fullLines);
  }

  function refreshTextareaProtection(textarea) {
    if (!textarea) return;
    if (textarea.dataset.e621xInitialized !== 'true') {
      prepareTextareaFromFullValue(textarea);
      return;
    }
    const existingSnapshot = textareaSnapshots.get(textarea) || [];
    const currentUserLines = textarea.value.split(/\r?\n/);
    const fullLines = mergeProtectedLines(currentUserLines, existingSnapshot);
    applyProtectionToLines(textarea, fullLines);
  }

  function syncSettingsTextarea(forceRefresh = false) {
    const settingsTa = document.getElementById('user_blacklisted_tags');
    if (!settingsTa) return;
    if (settingsTa.dataset.e621xInitialized !== 'true') {
      prepareTextareaFromFullValue(settingsTa);
    } else if (forceRefresh || settingsTa.dataset.e621xProtectionSig !== getProtectionSignature()) {
      refreshTextareaProtection(settingsTa);
    }
  }

  function syncQuickEditTextarea(forceRefresh = false) {
    const dialogTa = document.getElementById('blacklist-edit');
    if (!dialogTa) return;
    const dialog = dialogTa.closest('.dialog');
    if (!dialog || dialog.classList.contains('hidden')) return;

    if (dialogTa.dataset.e621xInitialized !== 'true') {
      prepareTextareaFromFullValue(dialogTa);
    } else if (forceRefresh || dialogTa.dataset.e621xProtectionSig !== getProtectionSignature()) {
      refreshTextareaProtection(dialogTa);
    }
  }

  function syncUiOnly(forceTextareaRefresh = false) {
    if (isSyncing) return;
    isSyncing = true;
    try {
      uiObserver?.disconnect();
      syncBlacklistUi();
      syncHiddenPostOverlays();
      syncSettingsTextarea(forceTextareaRefresh);
      syncQuickEditTextarea(forceTextareaRefresh);
      observeQuickEditDialog();
    } finally {
      uiObserver?.takeRecords();
      observeFilterLists();
      isSyncing = false;
    }
  }

  function syncAll(forceInvalidate = false, forceTextareaRefresh = false) {
    const blk = patchBlacklistInstance();
    patchCurrentUser();

    if (blk) {
      wrapAllEntries(blk);
      if (forceInvalidate) {
        blk.invalidate();
        blk.flush();
      }
    } else if (document.readyState !== 'loading' && retryCount < 20) {
      retryCount++;
      setTimeout(() => syncAll(forceInvalidate, forceTextareaRefresh), 50);
    }

    syncUiOnly(forceTextareaRefresh);
  }

  // ---------- Event wiring ----------
  loadCachedProtection();

  document.addEventListener('contextmenu', (e) => {
    if (!state.enabled) return;
    const li = e.target?.closest?.('section.blacklist-ui .blacklist-filters li');
    if (!li || li.classList.contains('e621x-blacklist-protected-group')) return;

    const norm = normalizeRule(extractRuleFromItem(li));
    if (!norm) return;

    e.preventDefault();
    e.stopPropagation();
    document.documentElement.dataset[TOGGLE_ATTR] = norm;
    document.dispatchEvent(new CustomEvent('e621x:protection:toggle', { detail: norm }));
  }, true);

  // Capture phase: block left-clicks on protected sidebar items
  document.addEventListener('click', (e) => {
    if (!isProtectionActive()) return;
    const protectedItem = e.target?.closest?.(`li.${PROTECTED_LI_CLASS}`);
    if (protectedItem) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  }, true);

  // Bubble phase: runs strictly AFTER BlacklistQuickEdit's target listener populates #blacklist-edit
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target) return;

    if (target.closest?.('#blacklist-edit-link')) {
      patchCurrentUser();
      observeQuickEditDialog();
      const ta = document.getElementById('blacklist-edit');
      if (ta) {
        suppressNextDialogObserver = true;
        prepareTextareaFromFullValue(ta);
        setTimeout(() => { suppressNextDialogObserver = false; }, 0);
      }
    }

    if (target.closest?.('.blacklist-header')) {
      setTimeout(shrinkProtectedGroupWidths, 120);
    }
  }, false);

  // Substitute outgoing form payload on /users/settings without polluting visible textarea
  document.addEventListener('formdata', (e) => {
    if (!isProtectionActive()) return;
    const settingsTa = e.target?.querySelector?.('#user_blacklisted_tags');
    if (!settingsTa) return;
    const snapshot = textareaSnapshots.get(settingsTa);
    if (!snapshot?.length) return;
    const merged = mergeProtectedLines(settingsTa.value.split(/\r?\n/), snapshot);
    e.formData.set('user[blacklisted_tags]', merged.join('\n'));
  }, true);

  document.addEventListener('e621:blacklistUpdated', () => {
    queueMicrotask(() => {
      const ta = document.getElementById('blacklist-edit');
      if (ta) prepareTextareaFromFullValue(ta);
    });
  });

  document.addEventListener('e621:blacklist:changed', () => {
    queueMicrotask(() => {
      patchBlacklistInstance();
      patchCurrentUser();
      syncUiOnly(false);
    });
  });

  document.addEventListener('e621x:protection:sync', (e) => {
    const prevActive = isProtectionActive();
    if (e.detail && typeof e.detail === 'object' && 'enabled' in e.detail) {
      state.enabled = e.detail.enabled !== false;
      state.tags = new Set(
        Array.isArray(e.detail.tags)
          ? e.detail.tags.map(normalizeRule).filter(Boolean)
          : []
      );
    } else {
      loadCachedProtection();
    }
    const nextActive = isProtectionActive();
    syncAll(prevActive && !nextActive, true);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      queueMicrotask(() => syncAll(false, false));
    });
  } else {
    queueMicrotask(() => syncAll(false, false));
  }

  pageWin.addEventListener('load', () => syncAll(false, false));
})();