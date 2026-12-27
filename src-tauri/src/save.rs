//! Saving an exported file.
//!
//! The user chooses the place before the file is made. On Android there is nothing to choose: the
//! file goes to Downloads. Android's own Save screen covers the app, and tablets with little memory
//! close an app that is covered while it has a big PDF open.

use std::collections::HashMap;
use std::fs::File;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::{FsExt, OpenOptions};

use crate::store::Store;

enum Place {
    Path(FilePath),
    #[cfg(target_os = "android")]
    Downloads(String),
}

/// Places the user chose. The app's pages only ever get a number, never a path.
#[derive(Default)]
pub struct Chosen {
    places: Mutex<HashMap<u32, Place>>,
    next: AtomicU32,
}

/// Where a file ended up, when the user did not choose it.
#[derive(Serialize)]
pub struct Saved {
    name: String,
    folder: &'static str,
}

fn ask(app: &AppHandle, name: String) -> Option<Place> {
    #[cfg(target_os = "android")]
    if tauri::Manager::state::<crate::downloads::Downloads>(app).available() {
        return Some(Place::Downloads(name));
    }
    let dialog = app.dialog().file().add_filter("PDF", &["pdf"]).set_file_name(name);
    dialog.blocking_save_file().map(Place::Path)
}

#[tauri::command]
pub async fn choose_place(app: AppHandle, chosen: State<'_, Chosen>, name: String) -> Result<Option<u32>, String> {
    let Some(place) = ask(&app, name) else {
        return Ok(None);
    };
    let number = chosen.next.fetch_add(1, Ordering::Relaxed);
    chosen.places.lock().unwrap().insert(number, place);
    Ok(Some(number))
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
) -> Result<Option<Saved>, String> {
    let place = chosen.places.lock().unwrap().remove(&place).ok_or("Choose again where to save.")?;
    let write = |file: &mut File| {
        store.write_draft(original.as_deref(), &draft, file)?;
        file.sync_all().map_err(|e| e.to_string())
    };
    let saved = match place {
        Place::Path(path) => {
            let mut options = OpenOptions::new();
            options.write(true).create(true).truncate(true);
            let file = app.fs().open(path, options).map_err(|e| e.to_string());
            file.and_then(|mut file| write(&mut file)).map(|()| None)
        }
        #[cfg(target_os = "android")]
        Place::Downloads(name) => tauri::Manager::state::<crate::downloads::Downloads>(&app)
            .save(&name, write)
            .map(|name| Some(Saved { name, folder: "Downloads" })),
    };
    store.drop_draft(&draft)?;
    saved
}
