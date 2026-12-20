// Register before checking for recoverable text. Batch editors discovered in
// the same DOM update into one read, including dynamically mounted forms.
(async () => {
  const settings = window.typoGuardSettings;
  const discovery = window.typoGuardDiscovery;
  const capture = window.typoGuardCaptureEngine;
  const banner = window.typoGuardRecoveryBanner;
  const status = window.typoGuardStatus;
  const storage = window.typoGuardStorage;
  const pending = new Set();
  let generation = 0;

  // A persisted "unlocked" flag can outlive the browser session's key.
  // Guard a popup-triggered refresh too, before the discovery hooks exist.
  settings.beginVaultCheck();
  await settings.ready();
  try {
    settings.setVaultStatus(await storage.vaultStatus());
  } catch {
    settings.setVaultStatus({ locked: true });
    console.warn('koggguard could not check the vault. Saving is paused.');
  }

  async function checkNewEditors() {
    const records = [...pending];
    pending.clear();
    const current = generation;
    if (!records.length || !settings.isEnabledForSite()) return;
    try {
      // A framework can replace a field in the same turn as the last edit.
      await Promise.all(records.map(({ id }) => capture.whenSaved(id)));
      if (current !== generation || !settings.isEnabledForSite()) return;
      const captures = await storage.getRecoveryCandidates(records.map(({ id }) => id));
      if (current === generation && settings.isEnabledForSite()) {
        banner.checkTextLoss(records, captures);
      }
    } catch {
      console.warn('koggguard could not read saved drafts.');
    }
  }

  window.typoGuardEditorEvents.onEditorsChanged('registered', (record) => {
    capture.initEditorCapture(record);
    if (record.element === document.activeElement) status?.refresh();
    if (!pending.size) queueMicrotask(checkNewEditors);
    pending.add(record);
  });

  window.typoGuardEditorEvents.onEditorsChanged('deregistered', (record) => {
    pending.delete(record);
    banner.dismiss(record.id);
    capture.destroyEditorCapture(record);
    status?.refresh();
  });

  function forget(id) {
    generation++;
    capture.forgetDraft(id);
    banner.dismiss(id);
  }

  settings.onChange(() => {
    if (!settings.isEnabledForSite()) forget(null);
    discovery.refreshEditors();
    status?.refresh();
  });

  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.tg_cleared) {
      forget(changes.tg_cleared.newValue?.editorId ?? null);
    }
  });

  discovery.refreshEditors();
  discovery.startEditorObserver();
  status?.start();
})();
