#[cfg(target_os = "android")]
mod downloads;
#[cfg(target_os = "android")]
mod google_android;
#[cfg(desktop)]
mod google_desktop;
mod links;
mod save;
mod store;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(downloads::init()).plugin(google_android::init()).plugin(links::init());
    #[cfg(desktop)]
    let builder = builder.manage(google_desktop::Listening::default());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(save::Chosen::default())
        .setup(|app| {
            app.manage(store::Store::new(app.path().app_data_dir()?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "android")]
            google_android::google_token,
            #[cfg(desktop)]
            google_desktop::start_sign_in,
            #[cfg(desktop)]
            google_desktop::finish_sign_in,
            #[cfg(desktop)]
            google_desktop::keep_secret,
            #[cfg(desktop)]
            google_desktop::read_secret,
            links::open_link,
            save::choose_place,
            save::save_draft,
            store::load_doc,
            store::append_change,
            store::compact_doc,
            store::remove_docs,
            store::add_file_piece,
            store::finish_file,
            store::has_file,
            store::file_size,
            store::read_file,
            store::remove_file,
            store::set_text,
            store::get_text,
            store::search_text,
            store::remove_text,
            store::sync_state,
            store::begin_sync,
            store::save_sync,
            store::end_sync,
            store::to_send,
            store::docs_to_send,
            store::receive
        ])
        .run(tauri::generate_context!())
        .expect("NoteSparrow could not start");
}
