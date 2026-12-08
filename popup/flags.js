document.addEventListener('DOMContentLoaded', () => {
  const { VERSION } = E621_CONSTANTS;
  const version = chrome.runtime?.getManifest?.()?.version || VERSION || '1.6.0';
  const label = `v${version}`;

  const flagsVersion = document.getElementById('flagsVersion');
  const flagsVersionText = document.getElementById('flagsVersionText');

  if (flagsVersion) flagsVersion.textContent = label;
  if (flagsVersionText) flagsVersionText.textContent = `e621 extras ${label}`;
});