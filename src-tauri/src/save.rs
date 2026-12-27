//! Saving an exported file where the user chooses.

use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use base64::{Engine, engine::general_purpose::STANDARD};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

/// Files being written. The app's pages only ever get a number, never a path.
#[derive(Default)]
pub struct Saving {
    files: Mutex<HashMap<u32, File>>,
    next: AtomicU32,
}

#[tauri::command]
pub async fn choose_save_file(app: AppHandle, saving: State<'_, Saving>, name: String) -> Result<Option<u32>, String> {
    let dialog = app.dialog().file().add_filter("PDF", &["pdf"]).set_file_name(name);
    let Some(path) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let file = app.fs().open(path, options).map_err(|e| e.to_string())?;
    let id = saving.next.fetch_add(1, Ordering::Relaxed);
    saving.files.lock().unwrap().insert(id, file);
    Ok(Some(id))
}

#[tauri::command]
pub async fn write_save_file(saving: State<'_, Saving>, id: u32, piece: String) -> Result<(), String> {
    let bytes = STANDARD.decode(piece).map_err(|e| e.to_string())?;
    let mut files = saving.files.lock().unwrap();
    let file = files.get_mut(&id).ok_or("This file is already closed")?;
    file.write_all(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn close_save_file(saving: State<'_, Saving>, id: u32) -> Result<(), String> {
    match saving.files.lock().unwrap().remove(&id) {
        Some(file) => file.sync_all().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}
