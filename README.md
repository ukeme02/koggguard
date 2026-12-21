# koggguard

koggguard 0.6.0 is a desktop browser extension for lost drafts. Save and compare versions, insert a missing passage without replacing the current text, and keep a private collection of text clips and screenshots.

## Try the desktop beta

[Try the demo](https://ukeme02.github.io/koggguard/) · [Download the new-install ZIP](https://ukeme02.github.io/koggguard/koggguard-0.6.0.zip) · [Privacy](https://ukeme02.github.io/koggguard/privacy.html) · [Support](https://ukeme02.github.io/koggguard/support.html)

The demo simulates full-draft recovery in memory.

1. For a new installation, extract the ZIP to a permanent folder. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, then select the folder containing `manifest.json`.
2. If updating from an older unpacked installation, keep the same installation folder and choose the matching build. For the standard 0.4.x or 0.5.x ZIP, use the standard koggguard ZIP. For the 0.3.0 or an upgrade build, use the koggguard upgrade ZIP. Extract over the previous files and click **Reload** on the extension card. There is no need to uninstall. The extension ID, saved preferences and local history are preserved. When no previous preferences exist, Protection opens with saving paused. Verify Enable capture after the update. Backups saved as .typoguard still open. New backups use .koggguard.
3. For a fresh install, go to Library → Protection. Choose your sites, then select **Enable capture**. Pin koggguard in the toolbar. Reload open tabs. Try typing in a supported text area or editable region on an ordinary HTTP or HTTPS page.

## Appearance

Choose System, Glass or Solid in Library → Protection. The website’s layers button switches surfaces for a single visit. Windows follows system settings and has a session switch of its own. Reduced-motion preferences are respected. Some effects depend on hardware and OS support.

## Recover writing

- A badge by the focused field indicates readiness, saving, confirmed save time, exclusion, unsupported fields or an error. A snapshot normally follows one second of idle time, five seconds of continuous typing, or leaving the field. A sudden crash can lose recent edits.
- Reopen the same URL. Choose **Restore** or press **Alt + Shift + R** while the recovery banner is visible. If you have already started rewriting, place the cursor where you want the missing text and open **History → Compare**.
- Search by words and filter by site, date or pinned status. Select missing paragraphs, then copy them or use **Insert**. Selected text in the page stays intact. Use **Undo** within two minutes while the popup is open and the field is unchanged. Whole-field replacement is plain text and asks before overwriting existing writing.
- If an editor moved, cannot be identified, has an older unscoped ID or belongs to another page, use **Copy text**. Attachments, rich formatting, embedded frames and some custom editors are outside this beta.

## Library

Open **Open library** in the popup or the extension’s Options page.

| Area | Controls |
| --- | --- |
| Clipboard | Paste text or a screenshot, or choose a PNG, JPEG or WebP image. Preview and choose Save clip. Search, copy, download images or delete. No background clipboard monitor. Up to 100 clips totaling 1,800 KiB, including encoding. Large images may be resized or compressed. |
| Protection | Toggle saving and the status badge, pause for 15 minutes, allow only chosen sites, exclude domains and set age limits globally or by site. Protected and excluded domains override allow rules. The most specific expiry rule wins. |
| Vault & backups | Set a passphrase to encrypt existing and future drafts and clips. Lock manually or restart the browser. Locking pauses collection. Download an encrypted snapshot and use Read a backup to view it or copy individual items without overwriting current history. |
| Device sync | Share only pinned versions through browser sync. The sync passphrase is separate. The library shows each peer’s available pins for copying or saving as local clips. |

Expiry is off initially. Total history is limited to 100 versions per field, 500 fields and 5 MiB across all drafts, including pins. Pinned versions survive expiry and automatic trimming. If pins fill the budget, a new save can fail. Unpinning immediately re-applies expiry. Clear All Drafts removes pins and draft versions, leaving settings and clips in place. Clips have their own clear action.

### Privacy and sync limits

The local vault and sync are both optional. Without vault encryption drafts and clips remain readable in profile storage. Settings, the protected-sites list and site rules stay outside the vault. Newly saved page addresses omit query strings and fragments, with an exact address digest retained for matching. Older history may include the full URL. Protect plain JSON exports and keep passphrases safe. There is no passphrase recovery.

koggguard recognizes some sensitive field metadata, but ordinary fields may still contain private details. Exclude sensitive sites before typing. Locking the extension does not remove text already on web pages, the system clipboard or downloaded files.

Enable browser extension sync on both desktops under the same account. Confirm both extension IDs match in **Device sync**. Configure one device first and allow the browser to replicate its settings before joining the other. Use the same sync passphrase on each. Only the text, site name and timestamp of pinned versions are included in each encrypted snapshot. The budget is 22 KiB per device before encryption, subject to the browser’s overall quota. Reconnect after a vault lock or browser restart to push changes. A local save does not guarantee delivery to other devices. Disconnect removes this device’s shared snapshot when the browser accepts the request.

## Native developer previews

[Download Windows and Android](https://ukeme02.github.io/koggguard/#install) · [Published checksums](https://ukeme02.github.io/koggguard/SHA256SUMS.txt)

The Windows ZIP contains an unsigned portable application. The Android APK is signed with a development key. On one Android 16 phone, two sample drafts survived an in-place update from 0.2.0 to 0.2.1. See [test coverage](docs/COMPATIBILITY.md#native-apps) for the checks and remaining gaps. Keep your own copies of important writing.

- [Windows](native/windows/README.md) provides a desktop library, a shortcut picker, an editor and explicit clipboard previews.
- [Android](native/android/README.md) accepts shared text, works offline and lets you search saved drafts.
- For a manual transfer from Chrome, pin a version in History. In Vault & backups select **Transfer only pinned text** and download the encrypted file. Open it with a companion. Return selected text with the app’s export and **Read a backup** in Chrome. Keep your originals until you verify the copy. The companions can merge distinct text versions through a file. Browser account sync is a separate feature.

## Development

Use Node.js 22 or later.

```sh
npm ci
npx playwright install chromium
npm run check
npm test
npm run build
```

- `dist/desktop` and `dist/koggguard-0.6.0.zip` use the same development ID on fresh installs. The public development key is used for identity only. A future store listing needs its assigned identity.
- `dist/extension` and `dist/koggguard-0.6.0-upgrade.zip` keep the prior path-based development identity. IDs can differ across computers with this variant.
- `landing/` is a complete static site. The build refreshes the extension ZIPs, checksums and `dist/koggguard-site.zip`. Use `node scripts/build.cjs --native` to include new companion binaries only after rebuilding and verifying both native apps. Preserve the APK signing identity for updates.

Run `node scripts/brand.cjs --screens` after the complete test suite to refresh the branded listing graphics in `dist/store`. Run `npm run build` again and `node scripts/release-check.cjs` to verify the archives and assemble the submission kit. The [store copy and reviewer guide](docs/STORE-LISTING.md) accompany the separate store upload without the development key.

Tests use synthetic fixtures, isolated Chromium profiles and a simulated browser sync transport. Signed-in, multi-device replication and broad live-editor compatibility have not been verified. Firefox and mobile manifests are development variants only. See [architecture](docs/ARCHITECTURE.md) and the [release roadmap](docs/NEXT-STEPS.md).
