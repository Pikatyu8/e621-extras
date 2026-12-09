document.addEventListener('DOMContentLoaded', async () => {
  const { STORAGE_KEYS: KEYS, ACTIONS, VERSION } = E621_CONSTANTS;
  const $ = (id) => document.getElementById(id);

  const mainView = $('mainView');
  const offlineView = $('offlineView');
  const flagsView = $('flagsView');
  const statusMsg = $('statusMessage');
  const btnVersion = $('btnVersion');
  const btnFlagsBack = $('btnFlagsBack');
  const flagsInlineVersion = $('flagsInlineVersion');

  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabs = {
    main: $('tab-main'),
    blck: $('tab-blck'),
    tagscr: $('tab-tagscr'),
    hz: $('tab-hz')
  };

  const showUploaderBadge = $('showUploaderBadge');
  const inputTreePostId = $('inputTreePostId');
  const btnShowTreePopup = $('btnShowTreePopup');
  const btnTagProtectionToggle = $('btnTagProtectionToggle');
  const tagProtectionBadge = $('tagProtectionBadge');
  const tagProtectionDesc = $('tagProtectionDesc');

  const btnHzToggle = $('btnHzToggle');
  const hzBadge = $('hzBadge');
  const btnHzSampleToggle = $('btnHzSampleToggle');
  const hzSampleBadge = $('hzSampleBadge');

  const btnVerboseToastsToggle = $('btnVerboseToastsToggle');
  const verboseToastsBadge = $('verboseToastsBadge');
  const btnCtrlPreviewToggle = $('btnCtrlPreviewToggle');
  const ctrlPreviewBadge = $('ctrlPreviewBadge');
  const btnCtrlStickyToggle = $('btnCtrlStickyToggle');
  const ctrlStickyBadge = $('ctrlStickyBadge');
  const inputTrackingFps = $('inputTrackingFps');
  const btnHideTooltipsToggle = $('btnHideTooltipsToggle');
  const hideTooltipsBadge = $('hideTooltipsBadge');
  const btnAiHeuristicsToggle = $('btnAiHeuristicsToggle');
  const aiHeuristicsBadge = $('aiHeuristicsBadge');

  const btnQueueToggle = $('btnQueueToggle');
  const queueBadge = $('queueBadge');
  const queueBlock = $('queueBlock');
  const queueStatusText = $('queueStatusText');
  const btnProcessQueue = $('btnProcessQueue');
  const btnOpenTimeouted = $('btnOpenTimeouted');

  const manifestVersion = chrome.runtime?.getManifest?.()?.version || VERSION || '1.6.0';
  if (btnVersion) btnVersion.textContent = `v${manifestVersion}`;
  if (flagsInlineVersion) flagsInlineVersion.textContent = `v${manifestVersion}`;

  const setStatus = (text) => {
    if (statusMsg) statusMsg.textContent = text;
  };
  const setButtonsDisabled = (disabled) =>
    document.querySelectorAll('.btn').forEach(b => { b.disabled = disabled; });
  const setBadge = (el, on) => {
    if (!el) return;
    el.textContent = on ? 'ON' : 'OFF';
    el.classList.toggle('on', Boolean(on));
  };

  const isUserscriptIframe = Boolean(window.parent && window.parent !== window);

  btnVersion?.addEventListener('click', () => {
    if (!isUserscriptIframe && typeof chrome?.tabs?.create === 'function' && typeof chrome?.runtime?.getURL === 'function') {
      const url = chrome.runtime.getURL('flags.html');
      if (url && !url.startsWith('http')) {
        chrome.tabs.create({ url });
        return;
      }
    }
    if (flagsView) {
      mainView?.classList.add('hidden');
      flagsView.classList.remove('hidden');
    }
  });

  btnFlagsBack?.addEventListener('click', () => {
    flagsView?.classList.add('hidden');
    mainView?.classList.remove('hidden');
  });

  const tabIdParam = Number(new URLSearchParams(window.location?.search || '').get('tab'));
  let tab = null;
  if (Number.isInteger(tabIdParam) && tabIdParam > 0 && typeof chrome?.tabs?.get === 'function') {
    tab = await chrome.tabs.get(tabIdParam).catch(() => null);
  }
  if (!tab) {
    const queriedTabs = await chrome.tabs?.query?.({ active: true, currentWindow: true }).catch(() => []);
    tab = queriedTabs?.[0] || null;
  }
  const isE621 = Boolean(tab?.url && /^https:\/\/(e621|e926)\.net\//.test(tab.url));

  if (!isE621) {
    mainView?.classList.add('hidden');
    offlineView?.classList.remove('hidden');
    return;
  }

  function showTab(name) {
    tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    Object.entries(tabs).forEach(([key, node]) => node?.classList.toggle('hidden', key !== name));
  }

  tabBtns.forEach(btn => btn.addEventListener('click', () => {
    showTab(btn.dataset.tab);
    chrome.storage.local.set({ [KEYS.ACTIVE_POPUP_TAB]: btn.dataset.tab });
  }));

  const postMatch = tab.url.match(/\/posts\/(\d+)/);
  if (postMatch && inputTreePostId) inputTreePostId.value = postMatch[1];

  if (btnOpenTimeouted && tab.url) {
    const isE926 = /^https:\/\/e926\.net/i.test(tab.url);
    btnOpenTimeouted.href = isE926 ? 'https://e926.net/posts/timeouted' : 'https://e621.net/posts/timeouted';
  }

  function formatTime(ms) {
    const totalSec = Math.ceil(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  }

  async function refreshUI() {
    const data = await chrome.storage.local.get([
      KEYS.TAG_PROTECTION_ENABLED,
      KEYS.PROTECTED_TAGS,
      KEYS.SHOW_UPLOADER,
      KEYS.AI_HEURISTICS_ENABLED,
      KEYS.HZ_ENABLED,
      KEYS.HZ_LOAD_SAMPLE,
      KEYS.CTRL_PREVIEW_ENABLED,
      KEYS.CTRL_PREVIEW_STICKY,
      KEYS.TRACKING_FPS,
      KEYS.HIDE_THUMB_TOOLTIPS,
      KEYS.QUEUE_TAG_SCRIPTS_ENABLED,
      KEYS.TAG_SCRIPT_QUEUE,
      KEYS.QUEUE_TIMEOUT_UNTIL,
      KEYS.QUEUE_SLOT_TIMESTAMPS,
      KEYS.VERBOSE_TOASTS
    ]);

    const tagProtectionEnabled = data[KEYS.TAG_PROTECTION_ENABLED] !== false;
    setBadge(tagProtectionBadge, tagProtectionEnabled);
    if (tagProtectionDesc) {
      const protectedCount = Array.isArray(data[KEYS.PROTECTED_TAGS]) ? data[KEYS.PROTECTED_TAGS].length : 0;
      tagProtectionDesc.textContent = protectedCount > 0
        ? `Right-click rules in Blacklist (${protectedCount} protected)`
        : 'Right-click rules in Blacklist to lock';
    }

    setBadge(verboseToastsBadge, Boolean(data[KEYS.VERBOSE_TOASTS]));
    setBadge(hzBadge, data[KEYS.HZ_ENABLED] !== false);
    setBadge(hzSampleBadge, data[KEYS.HZ_LOAD_SAMPLE] !== false);
    setBadge(ctrlPreviewBadge, data[KEYS.CTRL_PREVIEW_ENABLED] !== false);
    setBadge(ctrlStickyBadge, Boolean(data[KEYS.CTRL_PREVIEW_STICKY]));
    setBadge(hideTooltipsBadge, Boolean(data[KEYS.HIDE_THUMB_TOOLTIPS]));
    setBadge(showUploaderBadge, data[KEYS.SHOW_UPLOADER] !== false);
    setBadge(aiHeuristicsBadge, data[KEYS.AI_HEURISTICS_ENABLED] !== false);

    if (inputTrackingFps && document.activeElement !== inputTrackingFps) {
      inputTrackingFps.value = Number(data[KEYS.TRACKING_FPS]) || 0;
    }

    const queueEnabled = Boolean(data[KEYS.QUEUE_TAG_SCRIPTS_ENABLED]);
    setBadge(queueBadge, queueEnabled);
    queueBlock?.classList.toggle('hidden', !queueEnabled);

    const queue = data[KEYS.TAG_SCRIPT_QUEUE] || {};
    const count = Object.keys(queue).length;
    const slots = data[KEYS.QUEUE_SLOT_TIMESTAMPS] || [];
    const timeoutUntil = Number(data[KEYS.QUEUE_TIMEOUT_UNTIL]) || 0;
    const now = Date.now();

    const nextSlot = slots[0] || timeoutUntil;
    const isTimeout = nextSlot > now;

    if (queueStatusText) {
      if (isTimeout && count > 0) {
        const nextMs = Math.max(0, nextSlot - now);
        const allSlotIdx = Math.min(count - 1, slots.length - 1);
        const allSlot = slots[allSlotIdx] || nextSlot;
        const allMs = Math.max(0, allSlot - now);

        queueStatusText.textContent = count > 1
          ? `${count} queued (next: ${formatTime(nextMs)}, all: ${formatTime(allMs)})`
          : `1 queued (ready in ${formatTime(nextMs)})`;
      } else {
        queueStatusText.textContent = `${count} posts queued (ready)`;
      }
    }

    setButtonsDisabled(false);
  }

  async function sendTabMessage(payload) {
    let response = null;
    try {
      response = await chrome.tabs.sendMessage(tab.id, payload);
    } catch (err) {
      console.debug('[popup] tabs.sendMessage fallback:', err?.message);
    }

    if (!response && isUserscriptIframe) {
      response = await new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (e) => resolve(e.data);
        window.parent.postMessage({ fromE621Popup: true, ...payload }, '*', [channel.port2]);
        setTimeout(() => resolve(null), 5000);
      });
    }
    return response;
  }

  async function sendAction(action) {
    setStatus('Processing...');
    setButtonsDisabled(true);

    try {
      const response = await sendTabMessage({ action });
      if (!response) {
        setStatus('Error: Refresh the page');
      } else {
        setStatus(response.status || (response.ok === false ? 'Failed' : 'Done'));
      }
    } catch (err) {
      const noReceiver = /Receiving end does not exist|message (channel|port) closed/i.test(err.message);
      setStatus(noReceiver ? 'Error: Refresh the page' : `Error: ${err.message}`);
    } finally {
      await refreshUI();
    }
  }

  btnTagProtectionToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.TAG_PROTECTION_ENABLED]);
    const current = data[KEYS.TAG_PROTECTION_ENABLED] !== false;
    await chrome.storage.local.set({ [KEYS.TAG_PROTECTION_ENABLED]: !current });
    await refreshUI();
  });

  btnVerboseToastsToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.VERBOSE_TOASTS]);
    await chrome.storage.local.set({ [KEYS.VERBOSE_TOASTS]: !data[KEYS.VERBOSE_TOASTS] });
    await refreshUI();
  });

  btnHzToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.HZ_ENABLED]);
    await chrome.storage.local.set({ [KEYS.HZ_ENABLED]: data[KEYS.HZ_ENABLED] === false });
    await refreshUI();
  });

  btnHzSampleToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.HZ_LOAD_SAMPLE]);
    const current = data[KEYS.HZ_LOAD_SAMPLE] !== false;
    await chrome.storage.local.set({ [KEYS.HZ_LOAD_SAMPLE]: !current });
    await refreshUI();
  });

  btnCtrlPreviewToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.CTRL_PREVIEW_ENABLED]);
    const current = data[KEYS.CTRL_PREVIEW_ENABLED] !== false;
    await chrome.storage.local.set({ [KEYS.CTRL_PREVIEW_ENABLED]: !current });
    if (current) {
      await chrome.storage.local.set({ [KEYS.CTRL_STICKY_ACTIVE]: false });
    }
    await refreshUI();
  });

  btnCtrlStickyToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.CTRL_PREVIEW_STICKY]);
    const current = Boolean(data[KEYS.CTRL_PREVIEW_STICKY]);
    await chrome.storage.local.set({ [KEYS.CTRL_PREVIEW_STICKY]: !current });
    if (current) {
      await chrome.storage.local.set({ [KEYS.CTRL_STICKY_ACTIVE]: false });
    }
    await refreshUI();
  });

  inputTrackingFps?.addEventListener('change', async () => {
    let val = parseInt(inputTrackingFps.value, 10);
    if (isNaN(val) || val < 0) val = 0;
    if (val > 360) val = 360;
    inputTrackingFps.value = val;
    await chrome.storage.local.set({ [KEYS.TRACKING_FPS]: val });
  });

  inputTrackingFps?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') inputTrackingFps.blur();
  });

  btnHideTooltipsToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.HIDE_THUMB_TOOLTIPS]);
    await chrome.storage.local.set({ [KEYS.HIDE_THUMB_TOOLTIPS]: !data[KEYS.HIDE_THUMB_TOOLTIPS] });
    await refreshUI();
  });

  btnAiHeuristicsToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.AI_HEURISTICS_ENABLED]);
    await chrome.storage.local.set({ [KEYS.AI_HEURISTICS_ENABLED]: data[KEYS.AI_HEURISTICS_ENABLED] === false });
    await refreshUI();
  });

  btnQueueToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.QUEUE_TAG_SCRIPTS_ENABLED]);
    await chrome.storage.local.set({ [KEYS.QUEUE_TAG_SCRIPTS_ENABLED]: !data[KEYS.QUEUE_TAG_SCRIPTS_ENABLED] });
    await refreshUI();
  });

  btnProcessQueue?.addEventListener('click', () => sendAction(ACTIONS.PROCESS_TAG_QUEUE));

  $('btnShowUploader')?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.SHOW_UPLOADER]);
    await chrome.storage.local.set({ [KEYS.SHOW_UPLOADER]: data[KEYS.SHOW_UPLOADER] === false });
    await refreshUI();
  });

  btnShowTreePopup?.addEventListener('click', async () => {
    const id = Number(inputTreePostId?.value.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setStatus('Enter a valid post ID');
      return;
    }
    const response = await sendTabMessage({ action: ACTIONS.SHOW_POST_TREE, postId: id });
    if (!response || response.ok === false) {
      setStatus('Error: Refresh the page');
      return;
    }
    if (!isUserscriptIframe) window.close();
  });

  const stored = await chrome.storage.local.get([KEYS.ACTIVE_POPUP_TAB]);
  const validTabs = ['main', 'blck', 'tagscr', 'hz'];
  let initialTab = 'main';
  if (stored[KEYS.ACTIVE_POPUP_TAB] === 'extra') {
    initialTab = 'tagscr';
  } else if (validTabs.includes(stored[KEYS.ACTIVE_POPUP_TAB])) {
    initialTab = stored[KEYS.ACTIVE_POPUP_TAB];
  }
  showTab(initialTab);

  await refreshUI();

  let refreshInFlight = false;
  const liveTimer = setInterval(async () => {
    if (refreshInFlight) return;
    refreshInFlight = true;
    try {
      await refreshUI();
    } finally {
      refreshInFlight = false;
    }
  }, 1000);
  const stopTimer = () => clearInterval(liveTimer);
  window.addEventListener('pagehide', stopTimer);
  window.addEventListener('unload', stopTimer);
});