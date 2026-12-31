//! Signing in with Google on Android. The other half is GooglePlugin.kt.

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, State, Wry};

pub struct Google(PluginHandle<Wry>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Ask<'a> {
    ask: bool,
    choose: bool,
    address: Option<&'a str>,
    spoilt: Option<&'a str>,
}

/// No token means that the user has to sign in, or decided not to.
#[derive(Deserialize, Serialize)]
pub struct Answer {
    token: Option<String>,
    #[serde(default)]
    offline: bool,
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("google")
        .setup(|app, api| {
            app.manage(Google(api.register_android_plugin("com.samagrid.notesparrow", "GooglePlugin")?));
            Ok(())
        })
        .build()
}

#[tauri::command(async)]
pub fn google_token(
    google: State<Google>,
    ask: bool,
    choose: bool,
    address: Option<&str>,
    spoilt: Option<&str>,
) -> Result<Answer, String> {
    google
        .0
        .run_mobile_plugin("token", Ask { ask, choose, address, spoilt })
        .map_err(|e| e.to_string())
}
