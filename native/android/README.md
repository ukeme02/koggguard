# koggguard for Android

Version 0.2.0 is a native Android 8.0+ beta. This build uses the same app ID, signing identity and storage format as the local 0.1.0 beta. Install the update over that build to retain the library. Export important drafts first.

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

The build uses aapt2, javac, D8, zipalign and apksigner. It verifies the APK before placing it at `dist/native/koggguard-android-0.2.0.apk`. Keep the development signing key and password in `dist/android-build` private and securely backed up. Never publish that directory. If the 0.1.0 APK is present, the build verifies that its signing certificate matches the new package before replacing the output. A fresh checkout without the original signing material generates a different identity. Plan a protected release-signing setup before distributing production updates.

The JVM test script downloads a checksum-pinned JSON library for desktop tests only. It produces an encrypted, synthetic `dist/native/android-test.koggguard` fixture. Use `-Fixture` with another synthetic file encrypted with `sample-interop-2026` to test import. Never use the test passphrase for real drafts.

## Verification scope

The local build passed APK v2 and v3 signature checks, zip alignment and packaged manifest inspection. The original 0.1.0 certificate and new certificate matched. JVM tests covered 320 viewport and font-scale policy combinations, Unicode search previews, text search, Unicode and whitespace preservation, passphrase failure, altered data rejection, duplicate handling, skipped-item counts, size limits and import of synthetic browser and Windows exports.

**Device verification remains open.** Before a production release, run the following checks with synthetic text on physical devices or emulators.

- Test a fresh install and an in-place update. Share, discard, save, search, copy, edit, rotate and relaunch on Android 8 and Android 15 or newer.
- Verify the Android Keystore-backed database survives app restarts, device locking and a signed update. Confirm deletion removes the selected draft.
- Review tablet, landscape and split-screen layouts. Check the soft keyboard, gesture navigation, TalkBack, large type, disabled animation scales and blur fallback. Test long multilingual drafts, interrupted saves and storage-full errors.
- Open an encrypted backup in the document picker, verify the preview and cancel it. Repeat with an incorrect passphrase, a duplicate and an image clip. Merge and export, then open the result on a second device.
