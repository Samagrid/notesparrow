//! Android's Downloads folder. The other half is DownloadsPlugin.kt.

use std::fs::File;
use std::os::fd::FromRawFd;

use serde::Deserialize;
use serde_json::json;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Wry};

pub struct Downloads(PluginHandle<Wry>);

#[derive(Deserialize)]
struct Available {
    available: bool,
}

#[derive(Deserialize)]
struct Started {
    uri: String,
    fd: i32,
}

#[derive(Deserialize)]
struct Finished {
    name: String,
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("downloads")
        .setup(|app, api| {
            app.manage(Downloads(api.register_android_plugin("com.samagrid.notesparrow", "DownloadsPlugin")?));
            Ok(())
        })
        .build()
}

impl Downloads {
    pub fn available(&self) -> bool {
        self.0.run_mobile_plugin::<Available>("available", ()).is_ok_and(|a| a.available)
    }

    /// Make a file there with `write`. If that fails, nothing is left behind. Gives the file's name.
    pub fn save(&self, name: &str, write: impl FnOnce(&mut File) -> Result<(), String>) -> Result<String, String> {
        let Started { uri, fd } = self.0.run_mobile_plugin("start", json!({ "name": name })).map_err(|e| e.to_string())?;
        // Kotlin handed this file over, so it is closed here, before it is finished.
        let mut file = unsafe { File::from_raw_fd(fd) };
        let written = write(&mut file);
        drop(file);
        let finished = self.0.run_mobile_plugin::<Finished>("finish", json!({ "uri": uri, "keep": written.is_ok() }));
        written?;
        Ok(finished.map_err(|e| e.to_string())?.name)
    }
}
