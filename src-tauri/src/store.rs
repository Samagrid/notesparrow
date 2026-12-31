//! Notes on this device, in a SQLite database. Each document is a list of changes, kept in order.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;
use tauri::ipc::Response;

/// Errors are sentences, because the page shows them.
type Result<T> = std::result::Result<T, String>;

const SCHEMA_VERSION: i64 = 3;

pub struct Store {
    folder: PathBuf,
    /// Opened when first needed, and again after a failure, so that trying again can work.
    db: Mutex<Option<Connection>>,
}

impl Store {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            db: Mutex::new(None),
        }
    }

    fn with<T>(&self, work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Result<T> {
        // SQLite undoes unfinished work, so the database is still good after a panic.
        let mut db = self.db.lock().unwrap_or_else(|e| e.into_inner());
        let db = match &mut *db {
            Some(open) => open,
            closed => closed.insert(open(&self.folder)?),
        };
        work(db).map_err(|e| e.to_string())
    }

    /// The last change's number, then each change as its length and its bytes.
    fn load(&self, doc: &str) -> Result<Vec<u8>> {
        self.with(|db| {
            let mut query = db.prepare_cached(
                "SELECT number, change FROM changes WHERE doc = ? ORDER BY number",
            )?;
            let mut rows = query.query([doc])?;
            let mut out = vec![0; 8];
            while let Some(row) = rows.next()? {
                let number: i64 = row.get(0)?;
                let change = row.get_ref(1)?.as_blob()?;
                out[..8].copy_from_slice(&number.to_be_bytes());
                out.extend((change.len() as u32).to_be_bytes());
                out.extend(change);
            }
            Ok(out)
        })
    }

    fn append(&self, doc: &str, change: &[u8]) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            work.prepare_cached("INSERT INTO changes (doc, change) VALUES (?, ?)")?
                .execute(params![doc, change])?;
            work.prepare_cached(
                "INSERT INTO sending (doc, change) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM sync)",
            )?
            .execute(params![doc, change])?;
            work.commit()
        })
    }

    fn compact(&self, doc: &str, up_to: i64, change: &[u8]) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            work.execute(
                "DELETE FROM changes WHERE doc = ? AND number <= ?",
                params![doc, up_to],
            )?;
            work.execute(
                "INSERT INTO changes (doc, change) VALUES (?, ?)",
                params![doc, change],
            )?;
            work.commit()
        })
    }
}

/// Syncing. While it is on, the changes made here are also listed in `sending`.
impl Store {
    fn sync_state(&self) -> Result<Option<String>> {
        self.with(|db| {
            db.query_row("SELECT state FROM sync", [], |row| row.get(0))
                .optional()
        })
    }

    fn begin_sync(&self, state: &str) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            work.execute("DELETE FROM sending", [])?;
            work.execute(
                "INSERT INTO sending (doc, change) SELECT doc, change FROM changes ORDER BY number",
                [],
            )?;
            keep_state(&work, state)?;
            work.commit()
        })
    }

    fn save_sync(&self, state: &str, sent_up_to: i64) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            work.execute("DELETE FROM sending WHERE number <= ?", [sent_up_to])?;
            keep_state(&work, state)?;
            work.commit()
        })
    }

    fn end_sync(&self) -> Result<()> {
        self.with(|db| db.execute_batch("BEGIN; DELETE FROM sending; DELETE FROM sync; COMMIT;"))
    }

    /// Packed like `load`, with each document's name before its change.
    fn to_send(&self, limit: usize) -> Result<Vec<u8>> {
        self.with(|db| {
            let mut query =
                db.prepare_cached("SELECT number, doc, change FROM sending ORDER BY number")?;
            let mut rows = query.query([])?;
            let mut out = vec![0; 8];
            while out.len() < limit {
                let Some(row) = rows.next()? else { break };
                let number: i64 = row.get(0)?;
                out[..8].copy_from_slice(&number.to_be_bytes());
                for part in [row.get_ref(1)?.as_bytes()?, row.get_ref(2)?.as_blob()?] {
                    out.extend((part.len() as u32).to_be_bytes());
                    out.extend(part);
                }
            }
            Ok(out)
        })
    }

    fn docs_to_send(&self) -> Result<Vec<String>> {
        self.with(|db| {
            db.prepare_cached("SELECT DISTINCT doc FROM sending")?
                .query_map([], |row| row.get(0))?
                .collect()
        })
    }

    fn receive(&self, changes: &[(String, Vec<u8>)], state: &str) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            for (doc, change) in changes {
                work.prepare_cached("INSERT INTO changes (doc, change) VALUES (?, ?)")?
                    .execute(params![doc, change])?;
            }
            keep_state(&work, state)?;
            work.commit()
        })
    }
}

fn keep_state(db: &Connection, state: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO sync (one, state) VALUES (1, ?) ON CONFLICT (one) DO UPDATE SET state = excluded.state",
        [state],
    )?;
    Ok(())
}

/// Text that search can find on a page.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct TextRow {
    item: String,
    page: String,
    source: String,
    text: String,
    /// The text in the form used for matching.
    #[serde(default, skip_serializing)]
    folded: String,
}

impl TextRow {
    fn read(row: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Self {
            item: row.get(0)?,
            page: row.get(1)?,
            source: row.get(2)?,
            text: row.get(3)?,
            folded: String::new(),
        })
    }
}

/// Files such as PDFs, kept once each under the hash of their contents, and the text search.
impl Store {
    fn remove(&self, docs: &[String]) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            for doc in docs {
                work.execute("DELETE FROM changes WHERE doc = ?", [doc])?;
            }
            work.commit()
        })
    }

    /// File ids are hashes, so anything else could only be an attempt to leave the folder.
    fn file(&self, id: &str) -> Result<PathBuf> {
        if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("This is not a file id.".into());
        }
        Ok(self.folder.join("files").join(id))
    }

    fn upload(&self, upload: &str) -> Result<PathBuf> {
        if upload.is_empty() || !upload.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return Err("This is not an upload id.".into());
        }
        let folder = self.folder.join("uploads");
        fs::create_dir_all(&folder).map_err(text)?;
        Ok(folder.join(upload))
    }

    fn add_piece(&self, upload: &str, piece: &[u8]) -> Result<()> {
        let mut file = File::options()
            .create(true)
            .append(true)
            .open(self.upload(upload)?)
            .map_err(text)?;
        file.write_all(piece).map_err(text)
    }

    /// Give a finished upload its lasting name.
    fn finish(&self, upload: &str) -> Result<String> {
        let from = self.upload(upload)?;
        let hash = || -> std::io::Result<String> {
            let mut file = File::options().read(true).write(true).open(&from)?;
            let mut hash = Sha256::new();
            std::io::copy(&mut file, &mut hash)?;
            file.sync_all()?;
            Ok(format!("{:x}", hash.finalize()))
        };
        let id = hash().map_err(text)?;
        let to = self.file(&id)?;
        fs::create_dir_all(to.parent().unwrap()).map_err(text)?;
        fs::rename(&from, &to).map_err(text)?;
        Ok(id)
    }

    /// A draft is an upload that is written out for the user instead of being kept.
    pub fn write_draft(&self, original: Option<&str>, draft: &str, out: &mut impl Write) -> Result<()> {
        // Both are opened first, so a missing one is noticed before anything is written.
        let mut parts = vec![];
        if let Some(id) = original {
            parts.push(File::open(self.file(id)?).map_err(|_| "This file is missing from this device.")?);
        }
        parts.push(File::open(self.upload(draft)?).map_err(text)?);
        for mut part in parts {
            std::io::copy(&mut part, out).map_err(text)?;
        }
        Ok(())
    }

    pub fn drop_draft(&self, draft: &str) -> Result<()> {
        let path = self.upload(draft)?;
        if path.exists() {
            fs::remove_file(path).map_err(text)?;
        }
        Ok(())
    }

    fn read(&self, id: &str, start: u64, end: u64) -> Result<Vec<u8>> {
        let mut file = File::open(self.file(id)?)
            .map_err(|_| "This file is missing from this device.".to_string())?;
        let mut out = vec![];
        file.seek(SeekFrom::Start(start)).map_err(text)?;
        file.take(end.saturating_sub(start))
            .read_to_end(&mut out)
            .map_err(text)?;
        Ok(out)
    }

    fn set_text(&self, rows: &[TextRow]) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            for row in rows {
                work.prepare_cached(
                    "DELETE FROM text WHERE rowid IN
                     (SELECT number FROM text_rows WHERE item = ? AND page = ? AND source = ?)",
                )?
                .execute(params![row.item, row.page, row.source])?;
                if row.text.is_empty() {
                    work.prepare_cached(
                        "DELETE FROM text_rows WHERE item = ? AND page = ? AND source = ?",
                    )?
                    .execute(params![row.item, row.page, row.source])?;
                    continue;
                }
                work.prepare_cached(
                    "INSERT INTO text_rows (item, page, source, text) VALUES (?, ?, ?, ?)
                     ON CONFLICT (item, page, source) DO UPDATE SET text = excluded.text",
                )?
                .execute(params![row.item, row.page, row.source, row.text])?;
                work.prepare_cached(
                    "INSERT INTO text (rowid, folded)
                     SELECT number, ?4 FROM text_rows WHERE item = ?1 AND page = ?2 AND source = ?3",
                )?
                .execute(params![row.item, row.page, row.source, row.folded])?;
            }
            work.commit()
        })
    }

    fn get_text(&self, item: &str) -> Result<Vec<TextRow>> {
        self.with(|db| {
            db.prepare_cached("SELECT item, page, source, text FROM text_rows WHERE item = ?")?
                .query_map([item], TextRow::read)?
                .collect()
        })
    }

    fn search(&self, words: &[String], limit: i64) -> Result<Vec<TextRow>> {
        // The trigram index makes LIKE fast, and unlike MATCH it also finds one or two letters.
        let tests = vec!["folded LIKE ? ESCAPE '\\'"; words.len()].join(" AND ");
        let mut values: Vec<rusqlite::types::Value> = words
            .iter()
            .map(|word| {
                let plain = word
                    .replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_");
                format!("%{plain}%").into()
            })
            .collect();
        values.push(limit.into());
        if words.is_empty() {
            return Ok(vec![]);
        }
        self.with(|db| {
            db.prepare(&format!(
                "SELECT item, page, source, text_rows.text FROM text
                 JOIN text_rows ON text_rows.number = text.rowid WHERE {tests} LIMIT ?"
            ))?
            .query_map(rusqlite::params_from_iter(values), TextRow::read)?
            .collect()
        })
    }

    fn remove_text(&self, item: &str) -> Result<()> {
        self.with(|db| {
            let work = db.transaction()?;
            work.execute(
                "DELETE FROM text WHERE rowid IN (SELECT number FROM text_rows WHERE item = ?)",
                [item],
            )?;
            work.execute("DELETE FROM text_rows WHERE item = ?", [item])?;
            work.commit()
        })
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn open(folder: &Path) -> Result<Connection> {
    fs::create_dir_all(folder).map_err(text)?;
    // Left behind by imports that were cut short.
    let _ = fs::remove_dir_all(folder.join("uploads"));
    let connect = || -> rusqlite::Result<(Connection, i64)> {
        let db = Connection::open(folder.join("notes.db"))?;
        let version = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        Ok((db, version))
    };
    let (db, version) = connect().map_err(|e| e.to_string())?;
    if version > SCHEMA_VERSION {
        return Err("These notes were saved by a newer version of NoteSparrow.".into());
    }
    let prepare = || -> rusqlite::Result<()> {
        db.pragma_update(None, "journal_mode", "WAL")?;
        // Wait for the disk on every save, so that even a power cut loses nothing.
        db.pragma_update(None, "synchronous", "FULL")?;
        db.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS changes (
                 number INTEGER PRIMARY KEY AUTOINCREMENT,
                 doc TEXT NOT NULL,
                 change BLOB NOT NULL
             );
             CREATE INDEX IF NOT EXISTS changes_by_doc ON changes (doc);
             CREATE TABLE IF NOT EXISTS text_rows (
                 number INTEGER PRIMARY KEY,
                 item TEXT NOT NULL,
                 page TEXT NOT NULL,
                 source TEXT NOT NULL,
                 text TEXT NOT NULL,
                 UNIQUE (item, page, source)
             );
             CREATE VIRTUAL TABLE IF NOT EXISTS text USING fts5 (folded, tokenize = 'trigram');
             CREATE TABLE IF NOT EXISTS sending (
                 number INTEGER PRIMARY KEY AUTOINCREMENT,
                 doc TEXT NOT NULL,
                 change BLOB NOT NULL
             );
             CREATE TABLE IF NOT EXISTS sync (one INTEGER PRIMARY KEY, state TEXT NOT NULL);
             PRAGMA user_version = 3;
             COMMIT;",
        )
    };
    prepare().map_err(|e| e.to_string())?;
    Ok(db)
}

// `async` keeps the disk work off the thread that draws the window.

#[tauri::command(async)]
pub fn load_doc(store: State<Store>, doc: &str) -> Result<Response> {
    store.load(doc).map(Response::new)
}

#[tauri::command(async)]
pub fn append_change(store: State<Store>, doc: &str, change: &str) -> Result<()> {
    store.append(doc, &bytes(change)?)
}

#[tauri::command(async)]
pub fn compact_doc(store: State<Store>, doc: &str, up_to: i64, change: &str) -> Result<()> {
    store.compact(doc, up_to, &bytes(change)?)
}

#[tauri::command(async)]
pub fn remove_docs(store: State<Store>, docs: Vec<String>) -> Result<()> {
    store.remove(&docs)
}

#[tauri::command(async)]
pub fn add_file_piece(store: State<Store>, upload: &str, piece: &str) -> Result<()> {
    store.add_piece(upload, &bytes(piece)?)
}

#[tauri::command(async)]
pub fn finish_file(store: State<Store>, upload: &str) -> Result<String> {
    store.finish(upload)
}

#[tauri::command(async)]
pub fn file_size(store: State<Store>, id: &str) -> Result<u64> {
    let file = fs::metadata(store.file(id)?);
    file.map(|f| f.len())
        .map_err(|_| "This file is missing from this device.".into())
}

#[tauri::command(async)]
pub fn read_file(store: State<Store>, id: &str, start: u64, end: u64) -> Result<Response> {
    store.read(id, start, end).map(Response::new)
}

#[tauri::command(async)]
pub fn remove_file(store: State<Store>, id: &str) -> Result<()> {
    let path = store.file(id)?;
    if path.exists() {
        fs::remove_file(path).map_err(text)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn set_text(store: State<Store>, rows: Vec<TextRow>) -> Result<()> {
    store.set_text(&rows)
}

#[tauri::command(async)]
pub fn get_text(store: State<Store>, item: &str) -> Result<Vec<TextRow>> {
    store.get_text(item)
}

#[tauri::command(async)]
pub fn search_text(store: State<Store>, words: Vec<String>, limit: i64) -> Result<Vec<TextRow>> {
    store.search(&words, limit)
}

#[tauri::command(async)]
pub fn remove_text(store: State<Store>, item: &str) -> Result<()> {
    store.remove_text(item)
}

#[tauri::command(async)]
pub fn has_file(store: State<Store>, id: &str) -> Result<bool> {
    Ok(store.file(id)?.exists())
}

#[tauri::command(async)]
pub fn sync_state(store: State<Store>) -> Result<Option<String>> {
    store.sync_state()
}

#[tauri::command(async)]
pub fn begin_sync(store: State<Store>, state: &str) -> Result<()> {
    store.begin_sync(state)
}

#[tauri::command(async)]
pub fn save_sync(store: State<Store>, state: &str, sent_up_to: i64) -> Result<()> {
    store.save_sync(state, sent_up_to)
}

#[tauri::command(async)]
pub fn end_sync(store: State<Store>) -> Result<()> {
    store.end_sync()
}

#[tauri::command(async)]
pub fn to_send(store: State<Store>, limit: usize) -> Result<Response> {
    store.to_send(limit).map(Response::new)
}

#[tauri::command(async)]
pub fn docs_to_send(store: State<Store>) -> Result<Vec<String>> {
    store.docs_to_send()
}

#[tauri::command(async)]
pub fn receive(store: State<Store>, changes: Vec<(String, String)>, state: &str) -> Result<()> {
    let changes = changes
        .into_iter()
        .map(|(doc, change)| Ok((doc, bytes(&change)?)))
        .collect::<Result<Vec<_>>>()?;
    store.receive(&changes, state)
}

fn bytes(base64: &str) -> Result<Vec<u8>> {
    BASE64_STANDARD.decode(base64).map_err(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let folder =
            std::env::temp_dir().join(format!("notesparrow-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        folder
    }

    fn unpack(bytes: &[u8]) -> (i64, Vec<Vec<u8>>) {
        let number = i64::from_be_bytes(bytes[..8].try_into().unwrap());
        let (mut at, mut changes) = (8, vec![]);
        while at < bytes.len() {
            let length = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
            changes.push(bytes[at + 4..at + 4 + length].to_vec());
            at += 4 + length;
        }
        (number, changes)
    }

    #[test]
    fn changes_survive_reopening_and_stay_in_order() {
        let folder = temp("reopen");
        let store = Store::new(folder.clone());
        assert_eq!(unpack(&store.load("a").unwrap()), (0, vec![]));
        store.append("a", &[1, 2]).unwrap();
        store.append("b", &[9]).unwrap();
        store.append("a", &[]).unwrap();
        drop(store);
        let store = Store::new(folder.clone());
        assert_eq!(
            unpack(&store.load("a").unwrap()),
            (3, vec![vec![1, 2], vec![]])
        );
        assert_eq!(unpack(&store.load("b").unwrap()), (2, vec![vec![9]]));
        drop(store);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn changes_are_listed_for_sending_only_while_syncing() {
        let folder = temp("sync");
        let store = Store::new(folder.clone());
        let list = |limit: usize| {
            let (up_to, parts) = unpack(&store.to_send(limit).unwrap());
            let rows: Vec<(String, Vec<u8>)> = parts
                .chunks(2)
                .map(|p| (String::from_utf8(p[0].clone()).unwrap(), p[1].clone()))
                .collect();
            (up_to, rows)
        };
        let row = |doc: &str, change: u8| (doc.to_string(), vec![change]);
        store.append("a", &[1]).unwrap();
        assert_eq!(store.sync_state().unwrap(), None);
        assert_eq!(list(99), (0, vec![]));
        store.begin_sync("one").unwrap();
        store.append("b", &[2]).unwrap();
        store.receive(&[row("a", 3)], "two").unwrap();
        store.compact("a", 9, &[4]).unwrap();
        assert_eq!(store.sync_state().unwrap().unwrap(), "two");
        assert_eq!(list(99), (2, vec![row("a", 1), row("b", 2)]));
        assert_eq!(list(9), (1, vec![row("a", 1)]));
        assert_eq!(store.docs_to_send().unwrap().len(), 2);
        store.save_sync("three", 1).unwrap();
        assert_eq!(list(99), (2, vec![row("b", 2)]));
        store.save_sync("four", 0).unwrap();
        assert_eq!(list(99).1.len(), 1);
        assert_eq!(unpack(&store.load("a").unwrap()).1, [vec![4]]);
        // Starting again lists everything there is.
        store.begin_sync("five").unwrap();
        assert_eq!(list(99).1, [row("b", 2), row("a", 4)]);
        store.end_sync().unwrap();
        store.append("a", &[5]).unwrap();
        assert_eq!((store.sync_state().unwrap(), list(99).1), (None, vec![]));
        drop(store);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn compacting_keeps_newer_changes_and_other_docs() {
        let folder = temp("compact");
        let store = Store::new(folder.clone());
        for (doc, change) in [("a", 1), ("b", 2), ("a", 3), ("a", 4)] {
            store.append(doc, &[change]).unwrap();
        }
        store.compact("a", 3, &[13]).unwrap();
        assert_eq!(
            unpack(&store.load("a").unwrap()),
            (5, vec![vec![4], vec![13]])
        );
        assert_eq!(unpack(&store.load("b").unwrap()), (2, vec![vec![2]]));
        drop(store);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_newer_database_is_left_alone_until_it_can_be_read() {
        let folder = temp("newer");
        Store::new(folder.clone()).append("a", &[1]).unwrap();
        let set_version = |version: i64| {
            let db = Connection::open(folder.join("notes.db")).unwrap();
            db.pragma_update(None, "user_version", version).unwrap();
        };
        set_version(99);
        let store = Store::new(folder.clone());
        assert!(store.load("a").unwrap_err().contains("newer version"));
        assert!(store.append("a", &[2]).is_err());
        set_version(1);
        assert_eq!(unpack(&store.load("a").unwrap()), (1, vec![vec![1]]));
        drop(store);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_draft_is_written_after_its_original() {
        let folder = temp("drafts");
        let store = Store::new(folder.clone());
        store.add_piece("aa", b"original ").unwrap();
        let id = store.finish("aa").unwrap();
        store.add_piece("bb", b"and ").unwrap();
        store.add_piece("bb", b"ink").unwrap();
        let written = |original: Option<&str>| {
            let mut out = vec![];
            store.write_draft(original, "bb", &mut out).map(|()| out)
        };
        assert_eq!(written(Some(&id)).unwrap(), b"original and ink");
        assert_eq!(written(None).unwrap(), b"and ink");
        assert!(written(Some(&"0".repeat(64))).is_err());
        store.drop_draft("bb").unwrap();
        store.drop_draft("bb").unwrap();
        assert!(written(Some(&id)).is_err());
        assert_eq!(store.read(&id, 0, 99).unwrap(), b"original ");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn files_are_kept_once_and_read_in_parts() {
        let folder = temp("files");
        let store = Store::new(folder.clone());
        let add = |upload: &str| {
            store.add_piece(upload, b"hello ").unwrap();
            store.add_piece(upload, b"world").unwrap();
            store.finish(upload).unwrap()
        };
        let id = add("a-1");
        assert_eq!(id, add("b-2"));
        assert!(id.starts_with("b94d27b9934d3e08"));
        assert_eq!(store.read(&id, 6, 11).unwrap(), b"world");
        assert_eq!(store.read(&id, 6, 99).unwrap(), b"world");
        assert_eq!(fs::read_dir(folder.join("files")).unwrap().count(), 1);
        assert!(store.read("../notes.db", 0, 9).is_err());
        assert!(store.add_piece("../x", b"").is_err());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn text_is_found_by_any_part_of_a_word() {
        let folder = temp("text");
        let store = Store::new(folder.clone());
        let row = |item: &str, page: &str, text: &str| TextRow {
            item: item.into(),
            page: page.into(),
            source: "pdf".into(),
            text: text.into(),
            folded: text.to_lowercase(),
        };
        let find = |words: &[&str]| -> Vec<String> {
            let words: Vec<String> = words.iter().map(|w| w.to_string()).collect();
            let mut pages: Vec<String> = store
                .search(&words, 50)
                .unwrap()
                .into_iter()
                .map(|r| r.page)
                .collect();
            pages.sort();
            pages
        };
        store
            .set_text(&[
                row("a", "1", "Photosynthesis in Plants"),
                row("a", "2", "100% of_plants \u{0928}\u{094b}\u{091f}"),
                row("b", "3", "Animals"),
            ])
            .unwrap();
        assert_eq!(find(&["synth"]), ["1"]);
        assert_eq!(find(&["plants", "photo"]), ["1"]);
        assert_eq!(find(&["an"]), ["1", "2", "3"]);
        assert_eq!(find(&["0%"]), ["2"]);
        assert_eq!(find(&["f_p"]), ["2"]);
        assert_eq!(find(&["\u{0928}\u{094b}"]), ["2"]);
        assert!(find(&[]).is_empty());
        store
            .set_text(&[row("a", "1", "Rocks"), row("a", "2", "")])
            .unwrap();
        assert!(find(&["plants"]).is_empty());
        assert_eq!(find(&["rock"]), ["1"]);
        assert_eq!(store.get_text("a").unwrap()[0].text, "Rocks");
        store.remove_text("a").unwrap();
        assert!(find(&["rock"]).is_empty());
        assert_eq!(find(&["animals"]), ["3"]);
        drop(store);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn notes_from_the_first_version_are_kept() {
        let folder = temp("upgrade");
        fs::create_dir_all(&folder).unwrap();
        let old = Connection::open(folder.join("notes.db")).unwrap();
        old.execute_batch(
            "CREATE TABLE changes (number INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL,
                 change BLOB NOT NULL);
             CREATE INDEX changes_by_doc ON changes (doc);
             INSERT INTO changes (doc, change) VALUES ('first-page', x'0102');
             PRAGMA user_version = 1;",
        )
        .unwrap();
        drop(old);
        let store = Store::new(folder.clone());
        assert_eq!(
            unpack(&store.load("first-page").unwrap()),
            (1, vec![vec![1, 2]])
        );
        store.remove(&["first-page".into()]).unwrap();
        assert_eq!(unpack(&store.load("first-page").unwrap()), (0, vec![]));
        drop(store);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_damaged_file_is_reported_and_not_replaced() {
        let folder = temp("damaged");
        std::fs::create_dir_all(&folder).unwrap();
        let junk = vec![7; 5000];
        std::fs::write(folder.join("notes.db"), &junk).unwrap();
        assert!(Store::new(folder.clone()).load("a").is_err());
        assert_eq!(std::fs::read(folder.join("notes.db")).unwrap(), junk);
        std::fs::remove_dir_all(folder).unwrap();
    }
}
