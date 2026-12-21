# koggguard 0.6.0 desktop beta compatibility

Checked on Windows with Playwright Chromium 145.0.7632.6 and a fresh, isolated profile. The first run starts paused. Tests that save writing turn capture on through Library → Protection. All sample text was synthetic. No personal accounts, existing browser profiles or live messages were used.

## Packaged extension

The offline suite runs 14 scenarios on loopback pages. All 14 passed. It loads the extension and its actual service worker. The editor fixtures model common DOM structures. A passing fixture does not establish support for every version of the corresponding website.

| Scenario | Observed behavior |
| --- | --- |
| Gmail-style dialog | Multilingual text in a multiline editing host survived a reload and keyboard restore. |
| LinkedIn-style composer | A dynamically mounted editing host was discovered. Restored text matched the rendered text. |
| WhatsApp Web-style chat | The paragraph-based message editor retained the browser's rendered line breaks. |
| ChatGPT-style prompt | The visible editable host restored the sample alongside a hidden textarea. |
| Application form | A labeled textarea preserved two lines with Yoruba, Arabic, Japanese and emoji. |
| Network offline, abrupt close | A confirmed draft over 30,000 characters reopened intact, including its final emoji. |
| Renderer crash | After confirming storage, the test crashed just the isolated page renderer and recovered the exact draft on a new tab. |
| Single-page navigation | Two query values kept independent histories. A restore from the wrong route was refused. Stored display URLs omitted the query. |
| Sensitive fields | Nested opt-out markers, one-time-code hints, payment metadata, password-linked forms, masked fields and nested sensitive labels stayed out of history. |
| Changing labels | A late ARIA label change canceled the pending snapshot. A safe replacement label restored eligibility. |
| Simultaneous tabs | Editing the same field in two tabs retained the sequence A, B, A. The latest edit was available for recovery. |
| Expiry during a recovery offer | An expired version could no longer be inserted from the old banner. |
| Storage exhaustion | Lowering the test worker's storage budget rejected the new version and retained the old one. The same edit saved after the budget was restored. |
| Controlled editor | A page that discarded the replacement on its next microtask caused recovery to report failure. |

The restore comparison uses browser-rendered plain text. Chromium can expose two newlines between paragraph blocks. Attachments, rich formatting and editor-specific internal state are outside this check. A sudden shutdown before a write confirms can still lose recent typing. A website may also change the contents after the brief post-restore check.

## Public, signed-out checks on 0.5.0

A separate run visited six public pages with capture paused. No fields registered and no drafts were saved. After all other public pages were closed, the browser went offline and HTTP requests were blocked before capture was enabled and synthetic text was entered into the two demo forms. Neither form was submitted.

| Public surface | Result |
| --- | --- |
| Gmail | Redirected to Google Accounts. No composer available. |
| LinkedIn | Public entry page loaded. No post editor available. |
| WhatsApp Web | Entry page loaded. No chat editor available. |
| ChatGPT | The automated browser received HTTP 403. The prompt editor was unavailable. |
| [HTTPBin demo](https://httpbin.org/forms/post) | After offline opt-in the ordinary textarea saved the exact synthetic text. |
| [Selenium demo](https://www.selenium.dev/selenium/web/web-form.html) | The textarea sharing a form with a password field remained excluded after offline opt-in. |

These observations leave authenticated web-app editing, expired logins, actual cloud sync between signed-in devices, other browser engines and long-running sessions unverified. Use test accounts for future live checks, keep their data synthetic, and record the precise browser and editor versions when reporting issues.

## Privacy and recovery review

- The packaged capture path sends eligible edits to the extension worker. Tabs do not keep a second plaintext history buffer. A page's recovery banner retains version identifiers and rechecks the current record with the worker before insertion.
- Site authors can set `data-koggguard-ignore` on a field or container. The legacy `data-typoguard-ignore` marker is also recognized. A marker nested inside an editable host excludes the whole host from capture.
- Detection uses form metadata, labels and masking hints. Sensitive information typed into an ordinary field can still be captured. Choose allowed sites, exclude sensitive sites or pause capture before entering private information.
- Repeated clear operations preserve deletion barriers against delayed writes in the same live worker. Tests cover per-field and global clears. The worker also rechecks site policy, the vault lock and storage limits.
- This is a developer review and a set of regression checks. Independent privacy review and broader device testing remain open.

## Native apps

On one Android 16 phone, a fresh installation of the published 0.2.0 APK saved an autosaved draft and an explicitly accepted text share. Both opened after a process restart and the signed update to 0.2.1. On 0.2.1 the [device test](../test/android-device.ps1) verified repeated autosave, recovery after process restart, accepting and discarding shares, protecting an open editor from a new share, search, canceling export and deleting only the selected test draft. The app used its real Keystore-backed database. The installed APK matched the download by SHA-256. The test used Android text intents and synthetic drafts. No personal writing, clipboard data or document providers were involved.

The Windows 0.2.1 build passed 45 checks using a disposable library. They cover canceled switches while filtering, keeping the cursor and search in place when saving, and handling Enter on an empty draft. Clipboard and dialog responses were simulated. A real Windows global shortcut, live clipboard use, older Android versions and transfer through a phone’s document picker remain unverified.

## Companion file exchange

The packaged extension exported pinned text without site links or unrelated clips. In a separate fresh Chromium profile, its backup reader decrypted the synthetic Android and Windows exports, displayed both items in each and saved an item from each file without enabling page capture. Windows and Android test code also read a common browser-format fixture and each other’s encrypted exports. The Android file format checks ran on a desktop JVM. The phone test covered selecting drafts for export and canceling before choosing a file.

The two-profile Chrome test exchanged encrypted pins in both directions and rejected a wrong passphrase. It copies the browser sync area between two running profiles to model delivery. Neither profile signs into an account.

## Reproduce

Run `npm run build` followed by `node test/compatibility.cjs` for the isolated extension suite. Use `node --test test/storage.test.cjs test/vault.test.cjs test/status.cjs test/recovery.cjs` for related storage, vault, status and recovery tests. The main `npm test` command also exercises the extension, popup, library and other project checks.

Run `node test/native-reader.cjs` after generating both companion test files locally. Run `node test/public-surfaces.cjs` separately to make live public requests. This command uses a disposable profile, reports inaccessible sites, and skips the disconnected form check if either expected demo is unavailable. Review its diagnostics before claiming website coverage.
