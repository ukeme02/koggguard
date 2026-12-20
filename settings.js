// Shared site policy. The worker checks fresh settings for each write rather
// than trusting a tab that may not have received a settings change yet.
const TG_SETTINGS_KEY = 'tg_settings';
const TG_PROTECTED_SITES = [
  'chase.com', 'bankofamerica.com', 'wellsfargo.com', 'citibank.com',
  'capitalone.com', 'hsbc.com', 'barclays.co.uk', 'paypal.com', 'fidelity.com',
  'schwab.com', 'vanguard.com', 'coinbase.com', 'healthportal.gov', 'mychart.com',
];

function tgNormalizeHost(host) {
  return String(host || '').trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

function tgDomainMatches(host, site) {
  const domain = tgNormalizeHost(site);
  return !!domain && (host === domain || host.endsWith('.' + domain));
}

function tgSiteStatus(settings, hostname) {
  if (settings?.captureEnabled === false || settings?.pauseUntil > Date.now()) return 'paused';
  const host = tgNormalizeHost(hostname);
  const matches = (sites) => Array.isArray(sites) && sites.some((site) => tgDomainMatches(host, site));
  if (matches(TG_PROTECTED_SITES) || matches(settings?.excludedSites)) return 'excluded';
  if (settings?.allowedOnly && !matches(settings.allowedSites)) return 'excluded';
  return 'ready';
}

function tgSiteAllowed(settings, hostname) {
  return tgSiteStatus(settings, hostname) === 'ready';
}

// More specific domains override their parent, including an explicit "never".
function tgExpiryDays(settings, hostname) {
  const host = tgNormalizeHost(hostname);
  let days = settings?.expiryDays;
  let length = 0;
  for (const [site, value] of Object.entries(settings?.siteExpiry || {})) {
    const domain = tgNormalizeHost(site);
    if (domain.length > length && tgDomainMatches(host, domain)) {
      days = value;
      length = domain.length;
    }
  }
  return Number.isInteger(days) && days > 0 ? days : 0;
}

globalThis.tgSiteAllowed = tgSiteAllowed;
globalThis.tgExpiryDays = tgExpiryDays;

if (typeof window !== 'undefined') {
  function normalize(stored) {
    return {
      // A new installation may receive a content script before onInstalled
      // initializes storage. Treat missing preferences as off in the extension.
      captureEnabled: stored == null && chrome.runtime?.getURL ? false : stored?.captureEnabled !== false,
      excludedSites: Array.isArray(stored?.excludedSites) ? [...stored.excludedSites] : [],
      allowedOnly: stored?.allowedOnly === true,
      allowedSites: Array.isArray(stored?.allowedSites) ? [...stored.allowedSites] : [],
      pauseUntil: Number.isFinite(stored?.pauseUntil) && stored.pauseUntil > Date.now() ? stored.pauseUntil : 0,
      showStatus: stored?.showStatus !== false,
      expiryDays: Number.isInteger(stored?.expiryDays) && stored.expiryDays > 0 ? stored.expiryDays : 0,
      siteExpiry: { ...stored?.siteExpiry },
    };
  }

  // A failed read must never enable collection before exclusions are known.
  let cached = normalize({ captureEnabled: false });
  let locked = false;
  let checkingVault = false;
  let timer;
  const listeners = new Set();
  function snapshot() {
    return { ...cached, excludedSites: [...cached.excludedSites], allowedSites: [...cached.allowedSites],
      siteExpiry: { ...cached.siteExpiry }, protectedSites: [...TG_PROTECTED_SITES] };
  }

  function notifySettings() {
    for (const listener of listeners) listener(snapshot());
  }

  function scheduleResume() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!cached.pauseUntil) return;
    const delay = cached.pauseUntil - Date.now();
    if (delay <= 0) {
      cached.pauseUntil = 0;
      notifySettings();
      return;
    }
    // Do not write from a timer. Another window may already have extended
    // the pause, and the old deadline naturally becomes inactive everywhere.
    timer = setTimeout(scheduleResume, Math.min(delay, 2147483647));
  }

  function apply(stored, isLocked = locked) {
    const next = normalize(stored);
    if (JSON.stringify(next) !== JSON.stringify(cached) || isLocked !== locked) {
      cached = next;
      locked = isLocked;
      scheduleResume();
      notifySettings();
    }
    return snapshot();
  }

  async function loadSettings() {
    const result = await chrome.storage.local.get([TG_SETTINGS_KEY, 'tg_locked']);
    return apply(result[TG_SETTINGS_KEY], result.tg_locked === true);
  }

  const ready = loadSettings().catch(() => {
    console.warn('koggguard could not load settings. Saving is paused.');
    return snapshot();
  });

  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    const prefs = changes[TG_SETTINGS_KEY];
    const vaultRemoved = changes.tg_vault && !changes.tg_vault.newValue;
    if (prefs || changes.tg_locked || vaultRemoved) {
      const isLocked = changes.tg_locked ? changes.tg_locked.newValue === true : vaultRemoved ? false : locked;
      apply(prefs ? prefs.newValue : cached, isLocked);
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && cached.pauseUntil) scheduleResume();
    });
  }

  async function updateSettings(patch) {
    await ready;
    const stored = await chrome.storage.local.get(TG_SETTINGS_KEY);
    const merged = { ...stored[TG_SETTINGS_KEY], ...normalize({ ...cached, ...stored[TG_SETTINGS_KEY], ...patch }) };
    await chrome.storage.local.set({ [TG_SETTINGS_KEY]: merged });
    return apply(merged);
  }

  async function changeSite(key, site, add) {
    await ready;
    const host = tgNormalizeHost(site);
    if (!host || /[\s/?#@]/.test(host)) return snapshot();
    const existing = cached[key].filter((s) => tgNormalizeHost(s) !== host);
    if (add) existing.push(host);
    return updateSettings({ [key]: existing });
  }

  const statusForSite = (host = location.hostname) =>
    checkingVault || locked ? 'locked' : tgSiteStatus(cached, host);
  window.typoGuardSettings = {
    ready: () => ready,
    getSettings: snapshot,
    statusForSite,
    isEnabledForSite: (host) => statusForSite(host) === 'ready',
    isVaultLocked: () => checkingVault || locked,
    beginVaultCheck() { checkingVault = true; },
    setVaultStatus(status) {
      checkingVault = false;
      return apply(cached, status.locked === true);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    loadSettings, updateSettings,
    addExcludedSite: (site) => changeSite('excludedSites', site, true),
    removeExcludedSite: (site) => changeSite('excludedSites', site, false),
    addAllowedSite: (site) => changeSite('allowedSites', site, true),
    removeAllowedSite: (site) => changeSite('allowedSites', site, false),
  };
}
