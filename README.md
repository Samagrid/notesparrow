# NoteSparrow

An open-source notes app for handwriting and PDFs, on Windows, Android and the web. Made by Samagrid.

> **Status: early development.** There is nothing to download yet. On Windows, Android and in a browser you can keep notebooks and folders, write and type on pages, and add PDFs to write on, search, link to and save again as PDF. Everything is saved on the device only. There is no sync or backup yet, so do not rely on it for real notes.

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
| `npm test` | Runs the page tests |
| `cargo test --lib`, in `src-tauri` | Runs the database tests |

The page editor is in `src/ink`, PDFs in `src/pdf`, the notebook list in `src/library`, the screens in `src/ui`, saving in `src/pages`, `src/storage` and `src-tauri/src/store.rs`, the desktop and Android app in `src-tauri`, and the experiments behind them in `prototypes`. The Android pen handling is in `src-tauri/gen/android/app/src/main/java/com/samagrid/notesparrow/PenInput.kt`.

## Contributing

Ideas and feedback are welcome in the issues. Code contributions are not open yet; [CONTRIBUTING.md](CONTRIBUTING.md) explains why.

## Licence

[GNU Affero General Public License v3.0](LICENSE). The licence covers the code. It does not give permission to use the NoteSparrow or Samagrid names or logos for another product.
