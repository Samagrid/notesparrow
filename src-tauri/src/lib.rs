mod save;
mod store;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(save::Saving::default())
        .setup(|app| {
            app.manage(store::Store::new(app.path().app_data_dir()?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save::choose_save_file,
            save::write_save_file,
            save::close_save_file,
            store::load_doc,
            store::append_change,
            store::compact_doc,
            store::remove_docs,
            store::add_file_piece,
            store::finish_file,
            store::file_size,
            store::read_file,
            store::remove_file,
            store::set_text,
            store::get_text,
            store::search_text,
            store::remove_text
        ])
        .run(tauri::generate_context!())
        .expect("NoteSparrow could not start");
}
