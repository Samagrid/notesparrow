//! Opening websites and email addresses outside the app. On Android, LinksPlugin.kt does it.

#[cfg(target_os = "android")]
use tauri::{
    Manager, State, Wry,
    plugin::{Builder, PluginHandle, TauriPlugin},
};

/// Notes can come from other people, so only plain web and email addresses are passed on.
fn check(address: &str) -> Result<(), String> {
    let known = ["https://", "http://", "mailto:"].iter().any(|s| address.starts_with(s));
    let odd = address.chars().any(|c| c.is_whitespace() || c.is_control() || "\"<>^`|\\".contains(c));
    if known && !odd { Ok(()) } else { Err("This link cannot be opened.".into()) }
}

#[cfg(desktop)]
#[tauri::command(async)]
pub fn open_link(address: &str) -> Result<(), String> {
    check(address)?;
    open::that_detached(address).map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
pub struct Links(PluginHandle<Wry>);

#[cfg(target_os = "android")]
pub fn init() -> TauriPlugin<Wry> {
    Builder::new("links")
        .setup(|app, api| {
            app.manage(Links(api.register_android_plugin("com.samagrid.notesparrow", "LinksPlugin")?));
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
#[tauri::command(async)]
pub fn open_link(links: State<Links>, address: &str) -> Result<(), String> {
    check(address)?;
    let open = serde_json::json!({ "address": address });
    links.0.run_mobile_plugin::<serde_json::Value>("open", open).map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::check;

    #[test]
    fn only_web_and_email_addresses_are_opened() {
        for fine in ["https://example.com/a?b=1&c=2#d", "http://example.com", "mailto:a@example.com"] {
            assert!(check(fine).is_ok(), "{fine}");
        }
        for bad in ["file:///C:/Windows/System32/calc.exe", "calc.exe", "javascript:alert(1)", "https://a.com/\" & calc", "https://a.com\n"] {
            assert!(check(bad).is_err(), "{bad}");
        }
    }
}
