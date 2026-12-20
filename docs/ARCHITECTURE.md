# koggguard architecture

## Current checkpoint · Desktop beta 0.5.0

koggguard is the new display name. The browser extension identity, local database keys, encrypted backup format, message protocol and sync namespaces remain unchanged from 0.4.0. Older technical notes refer to the previous name.

The chrome desktop build now includes all six extension features described in the December plan. The previous 0.3 and 0.2 checkpoints below are historical. Native previews are in `native/windows` and `native/android`. They exchange deliberately exported text via the existing encrypted file format. Fresh browser installations open Protection and start with capture off. The Chrome Web Store submission is prepared locally.

### Runtime and data

1. Settings and the worker's session-key check precede editor registration. A focused-field indicator in a closed shadow root reflects confirmed writes, pending edits and reasons for exclusion. Blur flushes input already observed while eligible. Disabling capture, temporarily pausing, locking or clearing stops delayed writes from restoring discarded material.
2. The worker serializes save, clear, pin, vault and expiry operations. New URLs drop query strings and fragments and use a SHA-256 digest of the complete URL to verify exact matches. The digest is an identifier with no secrecy guarantee. A matching digest alone never authorizes a restore. The live registry, original page and field eligibility must still agree.
3. The popup filters versions by phrase, site, local calendar date and pin state. It compares a saved version with the live field and can insert selected passages. An edit invalidates stale comparisons and Undo. Undo also expires after two minutes. Unidentified or ambiguous fields remain copy-only.
4. The Library accepts text and screenshot clips on demand. Idle collection of clipboard contents is absent. A global age rule applies to clips. The longest matching domain rule applies to draft versions. Pinned drafts survive automatic eviction. Alarms check hourly and ordinary reads and writes also check expiry. Locked data waits for unlock.
5. The optional vault replaces plaintext history, metadata and clips in one storage write. Web Crypto uses AES-256-GCM, fresh 96-bit IVs and PBKDF2-HMAC-SHA-256 with 600,000 iterations and a random 128-bit salt. Keys for the active browser session are held in extension session storage. Manual lock clears vault and sync session keys. Site policy stays readable. Backup files have an independent salt and passphrase and can be opened without replacing history.
6. Sync uses its own group salt and passphrase. It publishes encrypted per-device snapshots of pinned text, timestamps and hostnames only. The browser carries encrypted chunks and public framing. Library displays available peers. Relaying clipboard contents, background keyboard monitoring and account authentication are out of scope. See [Chrome storage limits](https://developer.chrome.com/docs/extensions/reference/api/storage), [consistent extension IDs](https://developer.chrome.com/docs/extensions/reference/manifest/key) and [Web Crypto AES-GCM parameters](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams).

### Verification

Use npm run check and npm test. The suites cover serialized persistence, encryption migration and lock, expiry, metadata minimization, a three-device simulation, focused status, fixture assertions, the landing page, packaged Chromium recovery and the Library. The recovery test uses a simulated toolbar bridge and clipboard. The package tests use clean profiles, synthetic pages and real extension storage. The suite cannot certify external editor compatibility, independent security review, actual Chrome account replication or native app support.

## Previous checkpoint · Desktop beta 0.3.0

**Status** Local test package. Phases 11 and 12 have partial coverage. No public release, store submission, device sync or native app is included.

### Runtime

1. The Chromium manifest loads `settings.js` first. Registration waits for the settings read. A failed read pauses collection. A storage change updates open tabs and removes listeners, pending edits and recovery offers on disabled or excluded sites.
2. `safety.js` checks field and form metadata. `discovery.js` tracks supported, visible editing hosts, DOM replacements and page navigation. Field IDs include the entire page URL. The live isolated registry is authoritative for restoration. Duplicate identities and legacy unscoped versions are copy-only.
3. `capture.js` snapshots edits while eligible. It skips initial text and empty versions. Pending edits flush on blur, page hide and deregistration, with a one-second idle timer and five-second maximum wait. There is no 10,000-character cut-off. Oversized or failed writes surface a warning.
4. `storage.js` queues changes through `background.js`, a Chromium MV3 service worker. Each write rechecks site policy and updates history and metadata together. History has a 5 MiB budget with caps of 100 versions per field and 500 fields. Deletes retain settings and notify open tabs to invalidate pending edits.
5. `content.js` batches new registrations and checks for a prior version after outstanding writes settle. The recovery prompt uses a closed shadow root and a trusted click or Alt + Shift + R while visible. `inject-restore.js` checks exact URL, live registered editor, type, current safety and overwrite confirmation.
6. `popup.js` supports individual versions, local copy, JSON export, deletion and live site controls. The packaged extension requests storage and activeTab permissions. Content scripts run in the top frame of ordinary HTTP and HTTPS pages. Drafts and full URLs remain readable within the browser profile and in exports. The experimental sync and importance scripts are excluded from this build.

### Verification and remaining work

Run `npm run check` and `npm test`. The test command builds the extension and exercises seven storage tests, 60 browser fixture assertions, the local landing page at three widths, and a packaged Chromium session with multiple tabs. The integration test uses the actual popup for settings and clearing. It drives the restore message via the worker and presses the banner shortcut in the page. It does not simulate a toolbar click. See `test/extension.cjs`.

Still needed before general release are representative live-site tests, review of URL and draft retention on shared devices, browser compatibility work, and store preparation. Heuristics can miss sensitive content. A browser process crash can lose edits after the last confirmed save. Site changes can prevent automatic matching. The copy path is retained for that case.

See [product proposals](NEXT-STEPS.md) for discussion. The previous checkpoint below is historical and describes v0.2.0 only.

---

# Historical checkpoint · October 2026

## 1. DEVELOPMENT ROADMAP

| Phase | Component | Status |
|-------|-----------|--------|
| 0 | Project setup & repository | ✅ COMPLETE |
| 1 | Manifest & extension skeleton | ✅ COMPLETE |
| 2 | Editor discovery | ✅ COMPLETE |
| 3 | Capture engine | ✅ COMPLETE |
| 4 | Safety / sensitive-field engine | ✅ COMPLETE |
| 5 | Storage layer | ✅ COMPLETE |
| 6 | End-to-end recovery | ✅ COMPLETE |
| 7 | Recovery banner / UI | ✅ COMPLETE |
| 8 | SPA & dynamic-page hardening | ✅ COMPLETE |
| 9 | Popup & history | ✅ COMPLETE |
| 10 | Site exclusion & settings | ✅ COMPLETE |
| 11 | Security & privacy audit | ⬜ NOT STARTED |
| 12 | Compatibility testing | ⬜ NOT STARTED |
| 13 | Documentation | ⬜ NOT STARTED |
| 14 | Chrome Web Store preparation | ⬜ NOT STARTED |
| 15 | Release candidate | ⬜ NOT STARTED |

Parallel workstream:

- Cloud sync (Phase 1 of sync workstream) — IN PROGRESS. `sync.js` provides
  opt-in passphrase-encrypted state (AES-GCM, PBKDF2 key derivation, salt
  reuse). No backend is wired yet. SECURITY TODO: `initializeSync()` must stop
  persisting the raw passphrase in chrome.storage.local before sync ships.

---

## 2. DEVELOPMENT CONTROL PROCESS

TypoGuard is developed using controlled checkpoints. For every phase:

Define → Implement → Test → Inspect → Commit → Push → Update tracker → Proceed.

---

## 3. ENGINEERING RULE

A phase is not complete because the code was written.

```
CODE + TEST + VERIFICATION + CLEAN REPOSITORY = COMPLETE
```

This rule governs the entire TypoGuard development process. (Lesson recorded
2026-10-31: the "Phase 4 Mobile" commit shipped without running
`scripts/check.sh` and left `capture.js` with a syntax error that disabled the
entire extension until the audit-fix commit `2882db7`.)

---

## 4. HANDOVER STATUS

### Completed
- Phase 0 — Project Setup & Repository
- Phase 1 — Manifest & Extension Skeleton
- Phase 2 — Editor Discovery (verified via manual verification + discovery-tests.html)
- Phase 3 — Capture Engine (verified via capture engine integration)
- Phase 4 — Safety / Sensitive-Field Engine (sensitive fields blocked from capture)
- Phase 5 — Storage Layer (captures persisted to chrome.storage.local)
- Phase 6 — End-to-end Recovery (popup UI + restore injection)
- Phase 7 — Recovery Banner / UI (banner + quick restore, Ctrl+Shift+R)
- Phase 8 — SPA & dynamic-page hardening (permanent editor IDs)
- Phase 9 — Popup & history (tabbed interface + history + export + keyboard shortcut)

### Audit fixes (2026-10-31, commit 2882db7)
Full audit repaired: capture.js syntax error (extension was dead on load),
popup.js rewrite, invalid `syncHTML` permission removed, manifest script order
fixed (recovery-banner.js before content.js), storage order fixed (last capture
= latest), permanent-ID collisions fixed, sync.js crypto bugs fixed. Verified
by `node --check` on all files, `scripts/check.sh`, and the automated
`test/e2e-tests.html` harness (24/24 assertions, run in-browser over localhost).

### Immediate next task
**Phase 11 — Security & privacy audit**:
- Review every module against the Core Principles (local-only, no network).
- Verify sensitive-field coverage (Phase 4 engine) against real-world forms.
- Confirm no text content is logged in production console output.

### Phase 10 — COMPLETE (2026-10-31)
- `settings.js`: capture toggle, user exclusion list, protected-site defaults
  (banking/health domains never captured, even pre-configuration). Cached for
  synchronous checks; `ready()` promise for content.js init ordering.
- `discovery.js` + `capture.js`: registration and capture gated on settings.
- `content.js`: async init — settings load before the first registration.
- Popup: Settings tab (capture toggle, exclusion add/remove, protected list).
- Verified: `test/e2e-tests.html` section 8 (T8.1–T8.8) — full suite 32/32 PASS.

### Deferred Items / Backlog
- Visibility edge-case filtering (revisit Phase 8)
- Mutation rescan performance (Phase 8)
- Stable editor IDs across DOM moves (Phase 3 — partially addressed; IDs are
  stable per fingerprint + collision counter, not across full DOM moves)

### Direction (product)
Secure clipboard vault expansion (text + screenshots) for Android and Windows;
E2EE local vault → sync backend (Prisma/Postgres metadata + object storage for
encrypted blobs) → optional Google Drive "bring your own vault" adapter. See
docs/PRODUCT-BACKLOG.md.

## Core Principles

- Local-only storage
- No network requests
- No global keyboard capture
- Capture only textarea and contenteditable editors
- Sensitive-field protection
- Explicit user-controlled restoration
- Open source

## Architecture

Manifest V3 + Vanilla JavaScript + chrome.storage.local
