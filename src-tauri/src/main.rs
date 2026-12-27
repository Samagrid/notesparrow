// Without this, Windows opens a console window beside the released app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    notesparrow_lib::run();
}
