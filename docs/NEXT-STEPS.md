# Where koggguard could win

**Implementation update** · December 2026

Desktop beta 0.6.0 now includes the extension items below, plus deliberate text and screenshot clips and encrypted pin sync. The targets below remain product evaluation goals. Timing with real writers, independent privacy review and a live two-device test are still outstanding.

A writer loses the middle of a long answer, starts again and then finds the older draft. The goal is to bring back just the missing paragraph without sacrificing the newer work. A second goal is to let the writer see exactly when a field is protected.

## Category baseline

[Never Lose Text](https://chromewebstore.google.com/detail/never-lose-text/mhpbnibkhgappafknkgakenemlaapknc) advertises draft search, favorites, retention choices and a field-level recovery hint. [Typed & Kept](https://chromewebstore.google.com/detail/typed-kept/enjagphffakmfjojhicggegghdpeffhh) advertises side-by-side version comparison. [Lazarus](https://addons.mozilla.org/en-US/firefox/addon/lazarus-form-recovery/) lists a PIN lock and pinned entries. These are developer descriptions. I did not independently test these products.

## Implemented capabilities and evaluation targets

| Priority | What the writer gets | How to judge it |
| --- | --- | --- |
| 1. Recover a missing passage | Show the current text beside an older version. Highlight lost paragraphs and let the writer insert one at the cursor, copy it or restore the whole version. Offer Undo. | In a timed test a writer recovers one paragraph in under ten seconds while keeping every newer edit. |
| 2. Make protection visible | Offer a quiet per-field status for saved, pending, excluded, unsupported or failed. Show the last successful save time. | Never show Saved until storage confirms it. Test with a failed write, an excluded site and a page that resets its editor. |
| 3. Find the right draft | Search locally by words, site and date. Group typing bursts into readable sessions. Add pinned drafts and configurable expiry. | Find a draft in a 500-field history from a remembered phrase. Explain exactly what an expiry rule will remove. |
| 4. Give people privacy choices | Add an allowed-sites-only mode, a temporary pause, per-site retention, a local vault lock and optional encrypted exports. Minimize stored URL details while keeping reliable page matching. | Verify exclusions, clearing and expiry on synthetic sensitive forms, including late-changing labels. Review the design before promising protection on shared devices. |

Before a store launch, test Gmail-style composers, rich text editors, forum replies, applications and chat prompts on a documented browser matrix. Check forced tab closure, sign-in expiry, multi-step navigation, network failure, multiple drafts on one page, duplicate fields and long multilingual text. Record exact outcomes and any lost characters with synthetic content.

## Release and validation

See the [compatibility matrix](COMPATIBILITY.md) and [Chrome Web Store draft](STORE-LISTING.md). Repeat the editor workflows signed in, using test accounts and fictional data. Verify delivery through Chrome on two physical computers, including disconnect and recovery after a network interruption.

The [Windows](../native/windows) and [Android](../native/android) developer previews support manual encrypted file exchange. The first downloadable developer builds are on the site. Validate them on target hardware before promoting them to stable releases. Check the Android share sheet, rotation, process restarts and file picker. Check the Windows shortcut on different keyboard layouts and high-DPI displays. Keep Android signing material private and plan production signing for both apps.

Keep the beta free while evaluating the [Pro plan](PRO-PLAN.md).
