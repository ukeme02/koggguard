# koggguard for Android

Version 0.2.1 is a native Android 8.0+ beta. This patch keeps the 0.2.0 app ID and storage format. Install the signed update over that build to retain the library. Export important drafts first.

## Draft recovery in 0.2.1

When you leave the app during an autosave, newer edits queue behind the write already underway. The app reuses the first saved draft ID, including when you undo an edit before the original write finishes. A replacement activity waits for queued writes before reloading the library.

During a configuration change, the app keeps the open editor and selection in memory. Incoming shared text still requires an explicit Save. A second share cannot replace a draft under review. Finish the current draft and share the second text again. The app keeps draft bodies out of Android’s saved-state bundle. If the system terminates the process, unconfirmed edits and unsaved shared text may be lost.

## Design and accessibility

The library, writing surface and transfer controls use translucent native shapes with cached gradient fills and reflective edges. The app draws its own backdrop and original vector illustrations. The editor uses a denser surface for legibility. Transfer dialogs request [native window blur](https://developer.android.com/reference/android/view/Window#setBackgroundBlurRadius(int)) on Android 12+ where enabled, with a more opaque background on older devices or when unavailable.

The app checks [Android animator settings](https://developer.android.com/reference/android/animation/ValueAnimator#areAnimatorsEnabled()) and touch exploration before animating screen entrances and button presses. Compact layouts collapse decoration first, with icon labels for assistive tools and a scrolling transfer panel. The keyboard can be dismissed to restore the full controls. There are no third-party runtime dependencies.

## Use the app

1. Tap **New draft**. The editor saves after 750 ms of inactivity. Wait for **Saved on device** or tap **Save** before leaving. Abrupt termination can lose pending edits. An empty edit leaves the last saved version intact.
2. In another app, select plain text, choose **Share**, then **koggguard**. Review and edit the text before tapping **Save**. Returning to the library without saving asks for confirmation.
3. Search the library by a word or phrase. Tap a card to edit, copy to the system clipboard or delete the local draft.

### Move drafts between devices

- **Transfer → Export selected drafts** lets you select individual drafts or all search results. Confirm the selection count, choose a passphrase of at least 12 characters and use the document picker to save the encrypted `.koggguard` file. Keep the passphrase safely. There is no recovery service.
- **Transfer → Import a backup** opens a file from a location you choose. Enter its passphrase, review the item counts and confirm. Text clips and captured draft versions are added locally. Exact text duplicates are skipped. Changed text becomes a separate entry. Skipped images, invalid entries and over-limit items are counted in the preview.
- **Transfer → Merge and export** adds missing text to the phone, then prompts for a new export of the combined library. Save a new file and import it on the second device. Canceling the export leaves the imported drafts on the phone. Deletions stay local.
- The browser extension can open these files through **Library → Vault & backups → Read a backup**. Android exports appear as text clips. The extension's browser-based pinned sync is independent of these manual transfers.

Supported files are at most 12 MiB. Each Android draft is limited to 131,072 UTF-16 code units. The local library supports 2,000 drafts and 3,145,728 UTF-16 code units total. If exporting an unusually large library fails, export smaller selections.

## Data and privacy

The app requests no Android permissions. It receives [explicitly shared text](https://developer.android.com/training/sharing/receive) and saves local drafts. No network access, analytics, system-wide typing capture, accessibility service or background clipboard reader is included. The document picker can use a remote storage provider if you choose one. Copying text places it outside the app.

Draft bodies are encrypted individually with AES-GCM under an [Android Keystore](https://developer.android.com/privacy-and-security/keystore) key. The private SQLite database retains unencrypted random row IDs and update times. Android backup and device-transfer rules exclude app data. App windows request screenshot protection. Anyone able to open the app on an unlocked device can read the drafts. Export before uninstalling, resetting a device or clearing app storage. Losing the local key makes the local data unreadable.

Transfers use the existing browser backup envelope, including its historical format names. A fresh salt and IV are generated for each export. The passphrase derives an AES-256-GCM key using [PBKDF2-HMAC-SHA256](https://developer.android.com/reference/javax/crypto/SecretKeyFactory) with 600,000 iterations.

## Build and test on Windows

Use PowerShell with JDK 17, Android platform 35 and Android build tools 35.0.1. Run from the repository root with `JAVA_HOME` and `ANDROID_HOME` set, or supply `-Jdk`, `-Tools` and `-Platform` explicitly. The platform argument points to `android.jar`.

```powershell
.\native\android\build.ps1
.\native\android\test.ps1
```

The build uses aapt2, javac, D8, zipalign and apksigner. It verifies the APK before placing it at `dist/native/koggguard-android-0.2.1.apk`. Keep the development signing key and password in `dist/android-build` private and securely backed up. Never publish that directory. If the 0.2.0 APK is present, the build verifies that its signing certificate matches the new package before replacing the output. A fresh checkout without the original signing material generates a different identity. Plan a protected release-signing setup before distributing production updates.

The JVM test script downloads a checksum-pinned JSON library for desktop tests only. It produces an encrypted, synthetic `dist/native/android-test.koggguard` fixture. Pass `-FixtureOutput` to choose another path. Use `-Fixture` with another synthetic file encrypted with `sample-interop-2026` to test import. Never use the test passphrase for real drafts.

## Verification scope

The 0.2.1 JVM regression tests hold the first insert open while a second edit is queued, then simulate an activity reload before either UI callback. They also cover undo during a write, Save during autosave, retry after failure, caret selection and the review of incoming text. The host suite also covers 320 viewport and font-scale policy combinations, Unicode search previews, text search, Unicode and whitespace preservation, passphrase failure, altered data rejection, duplicate handling, skipped-item counts, size limits and import of synthetic browser and Windows exports.

**Tested on one Android 16 phone.** The published 0.2.0 APK installed into an empty library. An autosaved draft and an accepted share both survived an app restart and an in-place update to the 0.2.1 APK. Both APKs passed signature checks and used the same certificate. We also verified that canceling export left both drafts in place and that deletion persisted after restarting.

To repeat the single-version test, use PowerShell 7 and one dedicated, authorized USB test device. Start with the empty library open, in portrait mode, with the phone unlocked. From the repository root, run `./test/android-device.ps1` with `adb.exe` on your PATH, or provide its location with `-Adb`. Keep the phone idle until it finishes. The script uses UI Automator, enters synthetic text and restarts the app. It checks each generated draft before deleting it. It stops if the initial library is populated or if the expected screen is unavailable. An interruption can leave sample drafts beginning with `KGTest`.

**Remaining device checks**

- Repeat installation, updating and editing on Android 8 and other supported versions. Check rotation and clipboard behavior on a dedicated test device.
- Check the Android Keystore-backed database after locking and unlocking the device.
- Review tablet, landscape and split-screen layouts. Check the soft keyboard, gesture navigation, TalkBack, large type, disabled animation scales and blur fallback. Test long multilingual drafts, interrupted saves and storage-full errors.
- Open an encrypted backup in the document picker, verify the preview and cancel it. Repeat with an incorrect passphrase, a duplicate and an image clip. Merge and export, then open the result on a second device.
