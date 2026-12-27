//! Saving an exported file where the user chooses.
//!
//! The place is chosen before the file is made. While the user is choosing, the app is behind
//! another screen, and Android closes it if it holds a big PDF in memory at that moment.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::{FsExt, OpenOptions};

use crate::store::Store;

/// Places the user chose. The app's pages only ever get a number, never a path.
#[derive(Default)]
pub struct Chosen {
    places: Mutex<HashMap<u32, FilePath>>,
    next: AtomicU32,
}

#[tauri::command]
pub async fn choose_place(app: AppHandle, chosen: State<'_, Chosen>, name: String) -> Result<Option<u32>, String> {
    let dialog = app.dialog().file().add_filter("PDF", &["pdf"]).set_file_name(name);
    let Some(path) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let place = chosen.next.fetch_add(1, Ordering::Relaxed);
    chosen.places.lock().unwrap().insert(place, path);
    Ok(Some(place))
}

/// Write the stored original, if there is one, and then the draft, which is not needed after that.
#[tauri::command]
pub async fn save_draft(
    app: AppHandle,
    store: State<'_, Store>,
    chosen: State<'_, Chosen>,
    place: u32,
    original: Option<String>,
    draft: String,
) -> Result<(), String> {
    let path = chosen.places.lock().unwrap().remove(&place).ok_or("Choose again where to save.")?;
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let write = || {
        let mut file = app.fs().open(path, options).map_err(|e| e.to_string())?;
        store.write_draft(original.as_deref(), &draft, &mut file)?;
        file.sync_all().map_err(|e| e.to_string())
    };
    let written = write();
    store.drop_draft(&draft)?;
    written
}
