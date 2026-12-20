// The same queue handles save, encryption, expiry, pinning and deletion.
if (typeof importScripts === 'function') {
  importScripts('settings.js', 'vault.js', 'sync.js', 'storage.js');
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action !== 'typoguard-storage' || sender.id !== chrome.runtime.id) return false;
  const privileged = !chrome.runtime.getURL || ['popup.html', 'library.html'].some(file =>
    sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL(file));
  if (!privileged && !['recover', 'save', 'vaultStatus'].includes(request.operation)) {
    sendResponse({ ok: false, error: 'Open the koggguard extension to do that.' });
    return false;
  }
  if (!privileged && request.operation === 'save') {
    // Content must never be able to publish arbitrary data to sync.
    request.metadata = {};
    request.entries = request.entries.map(({text,timestamp,sequence,pageUrl,editorType,copyOnly}) =>
      ({text,timestamp,sequence,pageUrl,editorType, ...(copyOnly ? {copyOnly:true} : {})}));
  }
  globalThis.typoGuardStorage.enqueueWrite(request, sender).then(
    (result) => sendResponse({ ok: true, result }),
    (error) => sendResponse({ ok: false, error: error.message })
  );
  return true;
});

if (chrome.alarms) {
  const expire = () => globalThis.typoGuardStorage.enqueueWrite({ operation: 'expire' })
    .catch(() => console.warn('koggguard could not check expiry.'));
  const initialize = async () => {
    if (!await chrome.alarms.get('tg_expire')) {
      await chrome.alarms.create('tg_expire', { periodInMinutes: 60 });
    }
    await globalThis.typoGuardStorage.enqueueWrite({ operation: 'vaultStatus' });
    await expire();
  };
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'tg_expire') expire(); });
  chrome.runtime.onInstalled.addListener(async details => {
    // Preserve preferences across updates. A new install starts paused until
    // the writer has decided which sites to include.
    if (details.reason === 'install' || details.reason === 'update') {
      const { tg_settings } = await chrome.storage.local.get('tg_settings');
      if (!tg_settings) {
        await chrome.storage.local.set({ tg_settings: { captureEnabled: false } });
        await chrome.tabs.create({ url: chrome.runtime.getURL('library.html#privacy') });
      }
    }
    await initialize();
  });
  chrome.runtime.onStartup.addListener(initialize);
}
