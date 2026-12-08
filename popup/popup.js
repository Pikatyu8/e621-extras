document.addEventListener('DOMContentLoaded', async () => {
  const { STORAGE_KEYS: KEYS, ACTIONS, VERSION } = E621_CONSTANTS;
  const $ = (id) => document.getElementById(id);

  const mainView = $('mainView');
  const offlineView = $('offlineView');
  const flagsView = $('flagsView');
  const statusMsg = $('statusMessage');
  const btnVersion = $('btnVersion');
  const btnFlagsBack = $('btnFlagsBack');
  const btnLegacyModeInline = $('btnLegacyModeInline');
  const legacyModeInlineBadge = $('legacyModeInlineBadge');

  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabs = {
    main: $('tab-main'),
    blck: $('tab-blck'),
    tagscr: $('tab-tagscr'),
    hz: $('tab-hz')
  };

  const autoUpdateSection = $('autoUpdateSection');
  const autoUpdateState = $('autoUpdateState');
  const btnSyncApi = $('btnSyncApi');
  const manualActions = $('manualActions');
  const btnBackup = $('btnBackup');
  const showUploaderBadge = $('showUploaderBadge');
  const inputTreePostId = $('inputTreePostId');

  const manifestVersion = chrome.runtime?.getManifest?.()?.version || VERSION || '1.6.0';
  if (btnVersion) {
    btnVersion.textContent = `v${manifestVersion}`;
  }

  const setStatus = (text) => { statusMsg.textContent = text; };
  const setButtonsDisabled = (disabled) =>
    document.querySelectorAll('.btn').forEach(b => { b.disabled = disabled; });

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
      mainView.classList.add('hidden');
      flagsView.classList.remove('hidden');
    }
  });

  btnFlagsBack?.addEventListener('click', () => {
    flagsView?.classList.add('hidden');
    mainView.classList.remove('hidden');
  });

  btnLegacyModeInline?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.LEGACY_BLACKLIST_MODE]);
    const next = !Boolean(data[KEYS.LEGACY_BLACKLIST_MODE]);
    const patch = { [KEYS.LEGACY_BLACKLIST_MODE]: next };
    if (next) patch[KEYS.AUTO_UPDATE] = false;
    await chrome.storage.local.set(patch);
    await refreshUI();
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isE621 = tab?.url && /^https:\/\/(e621|e926)\.net\//.test(tab.url);

  if (!isE621) {
    mainView.classList.add('hidden');
    offlineView.classList.remove('hidden');
    return;
  }

  function showTab(name) {
    tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    Object.entries(tabs).forEach(([key, node]) => node.classList.toggle('hidden', key !== name));
  }

  tabBtns.forEach(btn => btn.addEventListener('click', () => {
    showTab(btn.dataset.tab);
    chrome.storage.local.set({ [KEYS.ACTIVE_POPUP_TAB]: btn.dataset.tab });
  }));

  const postMatch = tab.url.match(/\/posts\/(\d+)/);
  if (postMatch) inputTreePostId.value = postMatch[1];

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
      KEYS.AUTO_UPDATE,
      KEYS.LEGACY_BLACKLIST_MODE,
      KEYS.BLACKLIST_LOCKED,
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

    const verbose = Boolean(data[KEYS.VERBOSE_TOASTS]);
    if (verboseToastsBadge) {
      verboseToastsBadge.textContent = verbose ? 'ON' : 'OFF';
      verboseToastsBadge.classList.toggle('on', verbose);
    }

    const legacyMode = Boolean(data[KEYS.LEGACY_BLACKLIST_MODE]);
    if (legacyModeInlineBadge) {
      legacyModeInlineBadge.textContent = legacyMode ? 'ON' : 'OFF';
      legacyModeInlineBadge.classList.toggle('on', legacyMode);
    }

    const isAuto = !legacyMode && Boolean(data[KEYS.AUTO_UPDATE]);
    const isLocked = Boolean(data[KEYS.BLACKLIST_LOCKED]);

    const hzEnabled = data[KEYS.HZ_ENABLED] !== false;
    hzBadge.textContent = hzEnabled ? 'ON' : 'OFF';
    hzBadge.classList.toggle('on', hzEnabled);

    const hzSample = data[KEYS.HZ_LOAD_SAMPLE] !== false;
    hzSampleBadge.textContent = hzSample ? 'ON' : 'OFF';
    hzSampleBadge.classList.toggle('on', hzSample);

    const ctrlPreview = data[KEYS.CTRL_PREVIEW_ENABLED] !== false;
    ctrlPreviewBadge.textContent = ctrlPreview ? 'ON' : 'OFF';
    ctrlPreviewBadge.classList.toggle('on', ctrlPreview);

    const ctrlSticky = Boolean(data[KEYS.CTRL_PREVIEW_STICKY]);
    ctrlStickyBadge.textContent = ctrlSticky ? 'ON' : 'OFF';
    ctrlStickyBadge.classList.toggle('on', ctrlSticky);

    if (inputTrackingFps && document.activeElement !== inputTrackingFps) {
      inputTrackingFps.value = Number(data[KEYS.TRACKING_FPS]) || 0;
    }

    const hideTooltips = Boolean(data[KEYS.HIDE_THUMB_TOOLTIPS]);
    hideTooltipsBadge.textContent = hideTooltips ? 'ON' : 'OFF';
    hideTooltipsBadge.classList.toggle('on', hideTooltips);

    const queueEnabled = Boolean(data[KEYS.QUEUE_TAG_SCRIPTS_ENABLED]);
    queueBadge.textContent = queueEnabled ? 'ON' : 'OFF';
    queueBadge.classList.toggle('on', queueEnabled);
    queueBlock.classList.toggle('hidden', !queueEnabled);

    const queue = data[KEYS.TAG_SCRIPT_QUEUE] || {};
    const count = Object.keys(queue).length;
    const slots = data[KEYS.QUEUE_SLOT_TIMESTAMPS] || [];
    const timeoutUntil = Number(data[KEYS.QUEUE_TIMEOUT_UNTIL]) || 0;
    const now = Date.now();

    const nextSlot = slots[0] || timeoutUntil;
    const isTimeout = nextSlot > now;

    if (isTimeout && count > 0) {
      const nextMs = Math.max(0, nextSlot - now);
      const allSlotIdx = Math.min(count - 1, slots.length - 1);
      const allSlot = slots[allSlotIdx] || nextSlot;
      const allMs = Math.max(0, allSlot - now);

      if (count > 1) {
        queueStatusText.textContent = `${count} queued (next: ${formatTime(nextMs)}, all: ${formatTime(allMs)})`;
      } else {
        queueStatusText.textContent = `1 queued (ready in ${formatTime(nextMs)})`;
      }
    } else {
      queueStatusText.textContent = `${count} posts queued (ready)`;
    }

    setButtonsDisabled(false);

    if (legacyMode) {
      autoUpdateSection?.classList.add('hidden');
      manualActions.classList.remove('hidden');
      btnBackup.disabled = isLocked;
    } else {
      autoUpdateSection?.classList.remove('hidden');
      manualActions.classList.add('hidden');
      autoUpdateState.textContent = isAuto ? 'ON' : 'OFF';
      autoUpdateState.classList.toggle('on', isAuto);
      btnSyncApi.classList.toggle('hidden', !isAuto);
    }

    const showUploader = data[KEYS.SHOW_UPLOADER] !== false;
    showUploaderBadge.textContent = showUploader ? 'ON' : 'OFF';
    showUploaderBadge.classList.toggle('on', showUploader);

    const aiEnabled = data[KEYS.AI_HEURISTICS_ENABLED] !== false;
    if (aiHeuristicsBadge) {
      aiHeuristicsBadge.textContent = aiEnabled ? 'ON' : 'OFF';
      aiHeuristicsBadge.classList.toggle('on', aiEnabled);
    }
  }

  btnVerboseToastsToggle?.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.VERBOSE_TOASTS]);
    const current = Boolean(data[KEYS.VERBOSE_TOASTS]);
    await chrome.storage.local.set({ [KEYS.VERBOSE_TOASTS]: !current });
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
    const current = Boolean(data[KEYS.HIDE_THUMB_TOOLTIPS]);
    await chrome.storage.local.set({ [KEYS.HIDE_THUMB_TOOLTIPS]: !current });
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

  async function sendAction(action) {
    const enabling = action === ACTIONS.TOGGLE_AUTO_UPDATE && autoUpdateState.textContent === 'OFF';
    setStatus(enabling ? 'Syncing API & enabling...' : 'Processing...');
    setButtonsDisabled(true);

    try {
      let response = null;

      try {
        response = await chrome.tabs.sendMessage(tab.id, { action });
      } catch (err) {
        console.debug('[popup] tabs.sendMessage fallback:', err?.message);
      }

      if (!response && window.parent && window.parent !== window) {
        response = await new Promise((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = (e) => resolve(e.data);
          window.parent.postMessage({ fromE621Popup: true, action }, '*', [channel.port2]);
          setTimeout(() => resolve(null), 5000);
        });
      }

      setStatus(response?.status || (response?.ok === false ? 'Failed' : 'Done'));
    } catch (err) {
      const noReceiver = /Receiving end does not exist|message (channel|port) closed/i.test(err.message);
      setStatus(noReceiver ? 'Error: Refresh the page' : `Error: ${err.message}`);
    } finally {
      await refreshUI();
    }
  }

  $('btnAutoUpdate').addEventListener('click', () => sendAction(ACTIONS.TOGGLE_AUTO_UPDATE));
  btnSyncApi.addEventListener('click', () => sendAction(ACTIONS.SYNC_API));
  btnBackup.addEventListener('click', () => sendAction(ACTIONS.BACKUP_BLACKLIST));
  $('btnLoadDownvotes').addEventListener('click', () => sendAction(ACTIONS.LOAD_DOWNVOTES));
  $('btnUpload').addEventListener('click', () => sendAction(ACTIONS.UPLOAD_DOWNVOTES));
  $('btnUnload').addEventListener('click', () => sendAction(ACTIONS.UNLOAD_DOWNVOTES));
  btnProcessQueue?.addEventListener('click', () => sendAction(ACTIONS.PROCESS_TAG_QUEUE));

  $('btnShowUploader').addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.SHOW_UPLOADER]);
    await chrome.storage.local.set({ [KEYS.SHOW_UPLOADER]: data[KEYS.SHOW_UPLOADER] === false });
    await refreshUI();
  });

  $('btnShowTreePopup').addEventListener('click', async () => {
    const id = Number(inputTreePostId.value.trim());
    if (!Number.isInteger(id) || id <= 0) return setStatus('Enter a valid post ID');
    try {
      await chrome.tabs.sendMessage(tab.id, { action: ACTIONS.SHOW_POST_TREE, postId: id });
      window.close();
    } catch (_) {
      setStatus('Error: Refresh the page');
    }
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