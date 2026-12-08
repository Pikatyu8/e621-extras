document.addEventListener('DOMContentLoaded', async () => {
  const { STORAGE_KEYS: KEYS, VERSION } = E621_CONSTANTS;

  const flagsVersion = document.getElementById('flagsVersion');
  const btnLegacy = document.getElementById('btnLegacyBlacklist');
  const badgeLegacy = document.getElementById('legacyBlacklistBadge');

  const version = chrome.runtime?.getManifest?.()?.version || VERSION || '1.6.0';
  if (flagsVersion) flagsVersion.textContent = `v${version}`;

  async function render() {
    const data = await chrome.storage.local.get([KEYS.LEGACY_BLACKLIST_MODE]);
    const enabled = Boolean(data[KEYS.LEGACY_BLACKLIST_MODE]);
    badgeLegacy.textContent = enabled ? 'ON' : 'OFF';
    badgeLegacy.classList.toggle('on', enabled);
  }

  btnLegacy.addEventListener('click', async () => {
    const data = await chrome.storage.local.get([KEYS.LEGACY_BLACKLIST_MODE]);
    const next = !Boolean(data[KEYS.LEGACY_BLACKLIST_MODE]);
    const patch = { [KEYS.LEGACY_BLACKLIST_MODE]: next };
    if (next) {
      patch[KEYS.AUTO_UPDATE] = false;
    }
    await chrome.storage.local.set(patch);
    await render();
  });

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[KEYS.LEGACY_BLACKLIST_MODE]) {
        render();
      }
    });
  }

  await render();
});