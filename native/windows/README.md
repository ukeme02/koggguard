# koggguard for Windows · 0.2.1 beta

Keep drafts, clipboard text and screenshots in one local library. This is a portable, unsigned x64 Windows app for PCs with .NET Framework 4.8 or newer. The browser extension is separate.

## Updating from 0.2.0

Save your work and close koggguard before opening the new executable. Under the same Windows account, the app opens your existing local library.

This patch keeps your current text selection and search in place when you save. Cancelling a draft switch clears the rejected selection even when a search hides the draft you’re editing. Pressing Enter on an empty draft leaves the clipboard unchanged.

## Get started

1. Extract the Windows ZIP to a folder you trust. Open **koggguard.exe**. There is no installer or automatic startup. Check the release source before opening an unsigned build. Leave Windows security controls enabled.
2. Start typing, give your draft an optional title and choose **Save draft**. Only saved items persist after a crash or power loss.
3. To bring in text from another app, select it and copy it there first. You can also take a screenshot with **Windows + Shift + S**. Choose **Preview clipboard** in koggguard, check the content and choose **Save draft** or **Save image**. Choosing **Discard** leaves it out of your library.
4. Use **Copy text** or **Copy image** and paste the result into the destination app. Copying an image leaves its optional note in the library.
5. **Delete** asks for confirmation. There is no undo after removal. Editing a saved item replaces its local version.

| Keyboard shortcut | Action |
| --- | --- |
| Ctrl + Alt + K | Bring up the picker while koggguard is running, including when minimized. If another app owns that shortcut, use Ctrl + F inside koggguard. |
| Ctrl + F | Focus search. Type part of the title, draft or screenshot note. |
| Up or Down in search | Choose an item from the results. |
| Enter in search | Copy the selected match or the first match if none is selected. |
| Ctrl + N | Make a new draft. |
| Ctrl + S | Save your current changes. |

## Appearance and accessibility

Choose **Use glass** or **Use solid** next to the koggguard name to change how the panels look for this session. The app follows Windows transparency preferences when it opens. If desktop transparency is disabled, **Use glass** shows layered panels over the app’s own background. Windows settings stay unchanged.

On supported Windows 11 PCs the editor requests the system Mica backdrop and the file dialog requests Acrylic. An opaque gradient works on earlier systems. Windows contrast themes take precedence over the appearance switch. Disabling Windows animation effects also suppresses the app’s motion. You can navigate by Tab and activate controls with the keyboard.

## Share text through an encrypted file

**Sync files** works offline. You move the file yourself, such as with a USB drive. This is separate from browser account sync.

- **Export** lets you select saved drafts. Enter and confirm a passphrase of at least 12 characters, then choose a new filename ending in `.koggguard`. Keep the passphrase separately. There is no passphrase recovery.
- **Import** reads an encrypted `.koggguard` or legacy `.typoguard` file. Enter its passphrase, choose the file and check the counts before confirming. It adds text from draft versions and text clips. Identical text is skipped, including equivalent Windows and Unix line endings. Different edits are kept as separate drafts. Deletions never transfer.
- **Sync text** combines incoming text with **all** your saved text drafts and writes a new file under the same passphrase. The original file stays intact. The incoming text is added to this PC. Open the merged file on the other device to complete the exchange. If you need to select only certain drafts, use **Export**.
- In the browser extension, use **Library → Vault & backups** to create a file or read one and copy out the text. Files created here store drafts as text clips.

Windows exports contain text and timestamps. Titles, images and notes attached to images stay local. File size is limited to 12 MiB. Text files use the extension's encrypted backup format with AES-256-GCM and PBKDF2-HMAC-SHA256, 600,000 iterations. Sending a file and its passphrase together can expose your text.

## Your data

The app has no account, network service, clipboard monitor or keyboard recorder. It registers one shortcut while open. It reads the clipboard only on your request. Copied items may remain in Windows clipboard history, clipboard sync or other apps. Files you place in a cloud folder can be transferred by that service.

Saved content is stored in `%LOCALAPPDATA%\koggguard\library.dat` using Windows Data Protection for the current user account. Other software running as that user may access your information. The library travels separately from the app. Removing the executable leaves the library intact. To erase local app data, first save anything you need, close the app and remove only that app's local data folder. Exported files and clipboard items are separate. Transferring text with **Export** before switching PCs avoids relying on the local profile file. Keep originals of any screenshots separately.

The library holds up to 1,000 items or 32 MiB before encryption. Each draft or note can contain up to one million UTF-16 code units. Screenshots are limited to 24 megapixels and 6 MiB as PNG. Full libraries refuse additional items. Delete unwanted items to make room.

## Build and verify from the source repository

Run these commands in PowerShell from the repository root on 64-bit Windows with .NET Framework 4.8. The PowerShell script uses the Windows C# compiler and existing project icons. It downloads no dependencies.

```powershell
.\native\windows\build.ps1 -Test
.\native\windows\build.ps1 -Package
```

The executable is under `dist\native\windows-build\koggguard`. The package step also runs the tests and creates `dist\native\koggguard-windows-0.2.1.zip`. The test executable and synthetic transfer files stay outside the ZIP. Tests use a disposable local library, a synthetic PNG, simulated clipboard and dialog responses, and offscreen WPF views. The browser and Android fixture checks run when the corresponding synthetic files are present in `dist\native`. Preview screenshots in that folder are generated from the same views, including glass, solid and high contrast layouts. A hidden native handle tests system backdrop setup or fallback. Physical keyboard shortcuts and live clipboard interaction need a separate desktop check.
