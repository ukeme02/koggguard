# koggguard · Chrome Web Store submission draft

## Product

- **Name** — koggguard
- **Category** — Productivity
- **Language** — English
- **Price** — Free
- **Website** — https://ukeme02.github.io/koggguard/
- **Support** — https://ukeme02.github.io/koggguard/support.html
- **Privacy policy** — https://ukeme02.github.io/koggguard/privacy.html
- **Publisher contact** — Use the verified owner contact in the Developer Dashboard.

### Summary from the manifest

Save drafts locally as you type and recover lost text from supported web forms and editors.

### Description

Lost a paragraph after rewriting a reply? Find the earlier version, compare it with the current one and put the missing lines back at your cursor.

Choose which sites to include and turn on capture in Protection. koggguard saves text in supported editors while you write. Check the indicator for the last confirmed save. Reopen the same page to see an available recovery, or search History by phrase, site and date.

• Compare versions, insert selected paragraphs and undo an insertion while the popup remains open and the text is unchanged.
• Pin a version to keep it through automatic expiry. Set retention periods by site.
• Save reference text or screenshots deliberately in the Library. Clipboard monitoring is off at all times.
• Protect your local drafts and clips with a passphrase, download encrypted backups or opt into encrypted sync of pinned drafts through your browser.

Capture starts off for new installations. Once enabled, the extension needs access to supported web pages to recognize editable fields and offer recovery. Regular text can contain sensitive information. Exclude private sites or limit capture to sites you select. Local encryption is optional. Save your passphrases securely.

Recovery is for plain text. Attachments, rich formatting, embedded frames and some custom editors are unsupported. Recent edits may be lost before a confirmed save. A locked vault pauses capture. No koggguard account is needed.

## Reviewer instructions

1. Start in a new Chrome profile. Choose Protection → Enable capture. The initial screen is shown only on installation. It is also available through Open library.
2. Use a test HTTP or HTTPS page with a regular textarea and fictional text. The public demo on the product site opts out deliberately. Enter three paragraphs. Wait for a confirmed save, reload and choose Restore on the banner or open History and copy.
3. Edit a paragraph, open History and select an earlier version. Compare and insert the omitted text. Try Undo immediately.
4. Test a site exclusion and the pause control. Save a text clip through the Library. Optional vault encryption and encrypted backup files need only a test passphrase. Browser sync is optional and needs two profiles with a matching extension ID and account.
5. No developer login, subscription, payment or external API key is needed.

## Privacy tab working notes

**Single purpose** — Help the writer retain and recover work entered in web editors, including versions and reference material they deliberately keep with their drafts.

| Access | Why the extension uses it |
| --- | --- |
| storage | Local history, clips, preferences, vault state, session keys and opt-in encrypted pinned snapshots in browser sync |
| activeTab | Identify the current page when the toolbar is opened to compare text and restore to the matching editor |
| alarms | Check automatic expiration even while the popup is closed |
| HTTP and HTTPS content scripts | Locate eligible editors as pages change, observe edits on allowed sites, display save status and offer recovery. Excluded sites and sensitive fields are skipped. |
| Remote code | None. Scripts and assets are bundled. |

Review the live data-use fields before certifying them. The extension handles website content, edited text including possible personal communications, user activity in the form of edits, page addresses, timestamps and manually added clips. A writer can enter identifying, health or financial information into ordinary free text. It does not request contact details, credentials, payment data, GPS or a browsing-history feed. Content stays local except for user-initiated exports, copying and opt-in browser sync. The provider transports encrypted pinned text, hostnames and times, with opaque identifiers and framing. No ad targeting, sale or analytics collection. The backup and sync secrets are user-chosen locally processed passphrases. The publisher must confirm that disclosures match the final build and review the dashboard certifications.

## Assets and release checks

Use the inner **koggguard-0.5.0-store.zip** as the extension upload. Its manifest is at the root, with no development identity key. The larger submission kit is for the maintainer. It contains the upload, five screenshots, icon, small promotional tile and marquee. The unpacked desktop ZIP on the website uses a development key. Confirm the assigned store ID and test updates before directing existing users to a store installation. Create an encrypted backup before changing installation type.

Official references for the [listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), [images](https://developer.chrome.com/docs/webstore/images), [privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) and [user data](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
