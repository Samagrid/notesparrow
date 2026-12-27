# NoteSparrow

An open-source notes app for handwriting and PDFs, on Windows, Android and the web. Made by Samagrid.

> **Status: early development.** There is nothing to download yet. On Windows, Android and in a browser you can keep notebooks and folders, write and type on pages, and add PDFs to write on, search, link to and save again as PDF. Everything is saved on the device first, and can be kept the same on several devices through your own Google Drive. Sync is new and has only had a first run between one Windows PC and one tablet with the real Google Drive, so keep a copy of notes that matter.

## What it will do

- **Handwriting:** pressure-sensitive pens, highlighter, eraser, lasso, shapes and paper styles.
- **PDFs:** import, write on, search and organize them, and link notes to exact pages.
- **Organization:** nested notebooks, tags, links between notes, and one search for everything.
- **Sync:** through your own Google Drive or OneDrive. Notes are saved on your device first, so the app works offline.
- **Customization:** themes, a movable toolbar, saved pens and your own paper.

Your notes stay on your devices and in your own cloud storage. No NoteSparrow server holds them.

## Building it

You need Node 24, Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). Android also needs the Android SDK and NDK, Java 17 or later, and `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` set.

| Command | What it does |
|---|---|
| `npm install` | Fetches the libraries. Run this first. |
| `npm run dev` | Opens the app's page at `http://127.0.0.1:1420`, for work in a browser |
| `npm run tauri dev` | Runs the Windows app |
| `npm run tauri android build -- --debug --apk --target aarch64` | Builds an Android test app |
| `npm test` | Runs the page and sync tests |
| `npm run fake-drive` | Runs a stand-in for Google Drive, to try sync without a Google account |
| `cargo test --lib`, in `src-tauri` | Runs the database tests |

The page editor is in `src/ink`, PDFs in `src/pdf`, the notebook list in `src/library`, the screens in `src/ui`, sync in `src/sync`, saving in `src/pages`, `src/storage` and `src-tauri/src/store.rs`, the desktop and Android app in `src-tauri`, and the experiments behind them in `prototypes`. The Android pen handling is in `src-tauri/gen/android/app/src/main/java/com/samagrid/notesparrow/PenInput.kt`.

### Google sign-in

A build can only sign in to Google after you register it. In the [Google Cloud console](https://console.cloud.google.com/), make a project, turn on the Google Drive API, and set up the consent screen with the scope `https://www.googleapis.com/auth/drive.file`. Set its status to "In production", because Google ends sign-ins after seven days while it is in testing. Then create these clients, all in the same project so that every device sees the same files:

| Client type | What to enter | Where it goes |
|---|---|---|
| Desktop app | A name | `VITE_GOOGLE_DESKTOP_ID` and `VITE_GOOGLE_DESKTOP_SECRET` |
| Web application | The address of the page as an authorized JavaScript origin, for example `http://127.0.0.1:1420` | `VITE_GOOGLE_WEB_ID` |
| Android | The package name, `com.samagrid.notesparrow.debug` for a test build, and the SHA-1 of your signing key | Nowhere. Google recognizes the app itself. |

Put the values in a file called `.env.local`, which Git ignores, and build again:

```
VITE_GOOGLE_DESKTOP_ID=...
VITE_GOOGLE_DESKTOP_SECRET=...
VITE_GOOGLE_WEB_ID=...
```

To try sync without Google, run `npm run fake-drive`, and start the app with `VITE_FAKE_DRIVE=http://127.0.0.1:8787`. Release builds ignore that setting.

## How sync works

Everything is in one folder called "NoteSparrow" in the user's Google Drive. Each device adds files with its own changes (`notes-….nsync`) and never touches another device's. Every device reads all of them and merges them with [Yjs](https://github.com/yjs/yjs), which gives the same result in any order. A device joins its own files now and then to keep the folder small. PDFs are stored once each, named after their contents. The PDF of a note in the trash is not sent or fetched until the note is put back.

- Ink, text, names and folders changed on two devices at once are all kept. If both rename the same note, one of the names wins.
- A page that is deleted on one device while another writes on it stays.
- Notes left without a folder, because it was deleted elsewhere, go to "Recovered notes".
- A note that is deleted for good is gone everywhere, even if another device changed it in the meantime.
- In a browser, Google gives access for one hour at a time, so the web app asks to sign in again. Windows and Android stay signed in.

On Android, signing in uses Google's Play services library, which has Google's own licence.

## Contributing

Ideas and feedback are welcome in the issues. Code contributions are not open yet; [CONTRIBUTING.md](CONTRIBUTING.md) explains why.

## Licence

[GNU Affero General Public License v3.0](LICENSE). The licence covers the code. It does not give permission to use the NoteSparrow or Samagrid names or logos for another product.
