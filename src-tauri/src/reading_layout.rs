//! The hand-arranged order of the Currently reading page, and the folders
//! books are grouped into there. These folders exist only in Codex's own
//! database — they have nothing to do with the scanned folders on disk.
//!
//! Every in-progress document has exactly one row in `reading_placements`.
//! Top-level books and folders share a single position sequence; books inside
//! a folder have their own. Positions only matter relative to each other.

use crate::model::{ReadingEntry, ReadingItem};
use rusqlite::{params, Connection, OptionalExtension};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS reading_folders (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            name      TEXT NOT NULL,
            collapsed INTEGER NOT NULL DEFAULT 0,
            position  INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reading_placements (
            doc_id    TEXT PRIMARY KEY,
            folder_id INTEGER,
            position  INTEGER NOT NULL,
            FOREIGN KEY (doc_id) REFERENCES documents(id) ON DELETE CASCADE,
            FOREIGN KEY (folder_id) REFERENCES reading_folders(id) ON DELETE SET NULL
        );
        "#,
    )
}

/// Brings placements in line with document statuses when the database opens:
/// seeds them on the first launch with this feature (most recently read
/// first, the page's original order), and repairs them if an older version of
/// Codex changed statuses in between.
pub fn sync(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM reading_placements WHERE doc_id NOT IN
            (SELECT id FROM documents WHERE status = 'in_progress')",
        [],
    )?;
    // Oldest first: each one goes on top of the last.
    let missing: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT id FROM documents
             WHERE status = 'in_progress' AND id NOT IN (SELECT doc_id FROM reading_placements)
             ORDER BY COALESCE(last_read_at, started_at, added_at)",
        )?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for id in missing {
        place_on_top(conn, &id)?;
    }
    Ok(())
}

/// Keeps a document's placement in step with its new status. A document that
/// was already being read stays exactly where it is.
pub fn status_changed(conn: &Connection, doc_id: &str, status: &str) -> rusqlite::Result<()> {
    if status == "in_progress" {
        place_on_top(conn, doc_id)
    } else {
        conn.execute("DELETE FROM reading_placements WHERE doc_id = ?1", params![doc_id])?;
        Ok(())
    }
}

/// Hands a document's place to a new id (a rename changes the path-derived id).
pub fn repoint(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE reading_placements SET doc_id = ?2 WHERE doc_id = ?1",
        params![from, to],
    )?;
    Ok(())
}

pub fn list(conn: &Connection) -> rusqlite::Result<Vec<ReadingEntry>> {
    let mut entries = Vec::new();
    for item in items_in(conn, None)? {
        entries.push(match item {
            ReadingItem::Doc { id } => ReadingEntry::Doc { id },
            ReadingItem::Folder { id } => {
                let (name, collapsed) = conn.query_row(
                    "SELECT name, collapsed FROM reading_folders WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                let doc_ids = items_in(conn, Some(id))?
                    .into_iter()
                    .filter_map(|i| match i {
                        ReadingItem::Doc { id } => Some(id),
                        ReadingItem::Folder { .. } => None,
                    })
                    .collect();
                ReadingEntry::Folder { id, name, collapsed, doc_ids }
            }
        });
    }
    Ok(entries)
}

/// Adds an empty folder at the top of the list.
pub fn create_folder(conn: &Connection, name: &str) -> Result<(), String> {
    let name = clean_name(name)?;
    let position = top_position(conn).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO reading_folders (name, position) VALUES (?1, ?2)",
        params![name, position],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn rename_folder(conn: &Connection, id: i64, name: &str) -> Result<(), String> {
    let name = clean_name(name)?;
    conn.execute("UPDATE reading_folders SET name = ?2 WHERE id = ?1", params![id, name])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn set_collapsed(conn: &Connection, id: i64, collapsed: bool) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE reading_folders SET collapsed = ?2 WHERE id = ?1",
        params![id, collapsed],
    )?;
    Ok(())
}

/// Deletes a folder, leaving its books in the main list where it stood.
pub fn delete_folder(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    let folder = ReadingItem::Folder { id };
    let mut top = Vec::new();
    for item in items_in(&tx, None)? {
        if item == folder {
            top.extend(items_in(&tx, Some(id))?);
        } else {
            top.push(item);
        }
    }
    write_order(&tx, None, &top)?;
    tx.execute("DELETE FROM reading_folders WHERE id = ?1", params![id])?;
    tx.commit()
}

/// Moves a book or folder to just before `before` in the main list (`folder`
/// = None) or in a folder. With no `before`, or one that has since left that
/// list, it goes to the end.
pub fn move_item(
    conn: &Connection,
    item: &ReadingItem,
    folder: Option<i64>,
    before: Option<&ReadingItem>,
) -> Result<(), String> {
    if folder.is_some() && matches!(item, ReadingItem::Folder { .. }) {
        return Err("Folders can't go inside other folders".to_string());
    }
    if before == Some(item) {
        return Ok(());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let folder_item = folder.map(|id| ReadingItem::Folder { id });
    for needed in std::iter::once(item).chain(folder_item.as_ref()) {
        if !exists(&tx, needed).map_err(|e| e.to_string())? {
            return Err("It's no longer in this list".to_string());
        }
    }
    let mut items = items_in(&tx, folder).map_err(|e| e.to_string())?;
    items.retain(|i| i != item);
    let at = before
        .and_then(|b| items.iter().position(|i| i == b))
        .unwrap_or(items.len());
    items.insert(at, item.clone());
    write_order(&tx, folder, &items).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

fn clean_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("A folder needs a name".to_string());
    }
    Ok(name)
}

fn exists(conn: &Connection, item: &ReadingItem) -> rusqlite::Result<bool> {
    let found: Option<i64> = match item {
        ReadingItem::Doc { id } => conn
            .query_row("SELECT 1 FROM reading_placements WHERE doc_id = ?1", params![id], |r| r.get(0))
            .optional()?,
        ReadingItem::Folder { id } => conn
            .query_row("SELECT 1 FROM reading_folders WHERE id = ?1", params![id], |r| r.get(0))
            .optional()?,
    };
    Ok(found.is_some())
}

/// A position above everything currently in the main list.
fn top_position(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MIN(position), 0) - 1 FROM (
            SELECT position FROM reading_placements WHERE folder_id IS NULL
            UNION ALL SELECT position FROM reading_folders)",
        [],
        |r| r.get(0),
    )
}

/// Places a document at the top of the main list, unless it already has a place.
fn place_on_top(conn: &Connection, doc_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO reading_placements (doc_id, folder_id, position) VALUES (?1, NULL, ?2)",
        params![doc_id, top_position(conn)?],
    )?;
    Ok(())
}

/// The contents of a folder, or of the main list (`None`), in order.
fn items_in(conn: &Connection, folder: Option<i64>) -> rusqlite::Result<Vec<ReadingItem>> {
    // `IS` rather than `=` so that None matches NULL.
    let mut stmt = conn.prepare(
        "SELECT doc_id, NULL, position FROM reading_placements WHERE folder_id IS ?1
         UNION ALL
         SELECT NULL, id, position FROM reading_folders WHERE ?1 IS NULL
         ORDER BY 3",
    )?;
    let rows = stmt.query_map(params![folder], |r| {
        Ok(match r.get::<_, Option<String>>(0)? {
            Some(id) => ReadingItem::Doc { id },
            None => ReadingItem::Folder { id: r.get(1)? },
        })
    })?;
    rows.collect()
}

/// Makes `items`, in order, the contents of a folder or of the main list.
fn write_order(conn: &Connection, folder: Option<i64>, items: &[ReadingItem]) -> rusqlite::Result<()> {
    for (position, item) in items.iter().enumerate() {
        let position = position as i64;
        match item {
            ReadingItem::Doc { id } => conn.execute(
                "UPDATE reading_placements SET folder_id = ?2, position = ?3 WHERE doc_id = ?1",
                params![id, folder, position],
            )?,
            ReadingItem::Folder { id } => conn.execute(
                "UPDATE reading_folders SET position = ?2 WHERE id = ?1",
                params![id, position],
            )?,
        };
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        db::migrate(&conn).unwrap();
        db::add_folder(&conn, "/lib", "lib", "2026-01-01T00:00:00Z").unwrap();
        conn
    }

    fn add_doc(conn: &Connection, id: &str) {
        conn.execute(
            "INSERT INTO documents (id, path, folder_path, file_name, title, added_at)
             VALUES (?1, ?1, '/lib', ?1, ?1, '2026-01-01T00:00:00Z')",
            params![id],
        )
        .unwrap();
    }

    fn set_status(conn: &Connection, id: &str, status: &str) {
        db::set_reading_state(conn, id, status, 1, None, None, None).unwrap();
    }

    /// Starts reading each id in turn, so the last ends up on top.
    fn start(conn: &Connection, ids: &[&str]) {
        for id in ids {
            add_doc(conn, id);
            set_status(conn, id, "in_progress");
        }
    }

    fn doc(id: &str) -> ReadingItem {
        ReadingItem::Doc { id: id.to_string() }
    }

    fn new_folder(conn: &Connection, name: &str) -> i64 {
        create_folder(conn, name).unwrap();
        conn.last_insert_rowid()
    }

    /// Compact picture of the layout: "a Thesis[b c] d".
    fn show(conn: &Connection) -> String {
        list(conn)
            .unwrap()
            .into_iter()
            .map(|e| match e {
                ReadingEntry::Doc { id } => id,
                ReadingEntry::Folder { name, doc_ids, .. } => format!("{name}[{}]", doc_ids.join(" ")),
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn newly_started_goes_on_top_and_reading_on_does_not_move_it() {
        let c = conn();
        start(&c, &["a", "b", "c"]);
        assert_eq!(show(&c), "c b a");
        set_status(&c, "a", "in_progress");
        assert_eq!(show(&c), "c b a");
        // On top of folders too.
        new_folder(&c, "F");
        start(&c, &["d"]);
        assert_eq!(show(&c), "d F[] c b a");
    }

    #[test]
    fn finishing_leaves_the_folder_and_restarting_comes_back_on_top() {
        let c = conn();
        start(&c, &["a", "b"]);
        let f = new_folder(&c, "F");
        move_item(&c, &doc("a"), Some(f), None).unwrap();
        assert_eq!(show(&c), "F[a] b");
        set_status(&c, "a", "completed");
        assert_eq!(show(&c), "F[] b");
        set_status(&c, "a", "in_progress");
        assert_eq!(show(&c), "a F[] b");
    }

    #[test]
    fn moves_within_into_between_and_out_of_folders() {
        let c = conn();
        start(&c, &["d", "c", "b", "a"]);
        let f = new_folder(&c, "F");
        let g = new_folder(&c, "G");
        assert_eq!(show(&c), "G[] F[] a b c d");

        move_item(&c, &doc("d"), None, Some(&doc("a"))).unwrap();
        assert_eq!(show(&c), "G[] F[] d a b c");
        move_item(&c, &doc("a"), Some(f), None).unwrap();
        move_item(&c, &doc("b"), Some(f), Some(&doc("a"))).unwrap();
        assert_eq!(show(&c), "G[] F[b a] d c");
        move_item(&c, &doc("a"), Some(f), Some(&doc("b"))).unwrap();
        assert_eq!(show(&c), "G[] F[a b] d c");
        move_item(&c, &doc("a"), Some(g), None).unwrap();
        assert_eq!(show(&c), "G[a] F[b] d c");
        move_item(&c, &doc("a"), None, Some(&ReadingItem::Folder { id: f })).unwrap();
        assert_eq!(show(&c), "G[] a F[b] d c");
        move_item(&c, &ReadingItem::Folder { id: f }, None, None).unwrap();
        assert_eq!(show(&c), "G[] a d c F[b]");
    }

    #[test]
    fn odd_moves_are_harmless() {
        let c = conn();
        start(&c, &["b", "a"]);
        let f = new_folder(&c, "F");
        let g = new_folder(&c, "G");
        // Onto itself.
        move_item(&c, &doc("a"), None, Some(&doc("a"))).unwrap();
        assert_eq!(show(&c), "G[] F[] a b");
        // Before something that has gone: to the end.
        move_item(&c, &doc("a"), None, Some(&doc("gone"))).unwrap();
        assert_eq!(show(&c), "G[] F[] b a");
        // Nested, into a missing folder, or not being read: refused.
        assert!(move_item(&c, &ReadingItem::Folder { id: f }, Some(g), None).is_err());
        assert!(move_item(&c, &doc("a"), Some(999), None).is_err());
        assert!(move_item(&c, &doc("gone"), None, None).is_err());
        assert_eq!(show(&c), "G[] F[] b a");
    }

    #[test]
    fn deleting_a_folder_leaves_its_books_in_its_place() {
        let c = conn();
        start(&c, &["d", "c", "b", "a"]);
        let f = new_folder(&c, "F");
        move_item(&c, &doc("b"), Some(f), None).unwrap();
        move_item(&c, &doc("c"), Some(f), None).unwrap();
        move_item(&c, &ReadingItem::Folder { id: f }, None, Some(&doc("d"))).unwrap();
        assert_eq!(show(&c), "a F[b c] d");
        delete_folder(&c, f).unwrap();
        assert_eq!(show(&c), "a b c d");
    }

    #[test]
    fn folder_names_and_collapsed_state() {
        let c = conn();
        let f = new_folder(&c, "  Thesis ");
        assert_eq!(show(&c), "Thesis[]");
        assert!(create_folder(&c, "   ").is_err());
        assert!(rename_folder(&c, f, "").is_err());
        rename_folder(&c, f, "Dissertation").unwrap();
        set_collapsed(&c, f, true).unwrap();
        assert!(matches!(
            &list(&c).unwrap()[0],
            ReadingEntry::Folder { name, collapsed: true, .. } if name == "Dissertation"
        ));
    }

    #[test]
    fn a_renamed_document_keeps_its_place_and_a_deleted_one_goes() {
        let c = conn();
        start(&c, &["b", "a"]);
        let f = new_folder(&c, "F");
        move_item(&c, &doc("a"), Some(f), None).unwrap();
        move_item(&c, &doc("b"), Some(f), None).unwrap();
        // As update_document does it: new row, repoint, drop the old row.
        add_doc(&c, "a2");
        repoint(&c, "a", "a2").unwrap();
        db::delete_document(&c, "a").unwrap();
        assert_eq!(show(&c), "F[a2 b]");
        db::delete_document(&c, "b").unwrap();
        assert_eq!(show(&c), "F[a2]");
    }

    #[test]
    fn sync_seeds_by_most_recently_read_and_keeps_existing_order() {
        let c = conn();
        for (id, status, read) in [
            ("old", "in_progress", Some("2026-02-01T00:00:00Z")),
            ("new", "in_progress", Some("2026-06-01T00:00:00Z")),
            ("never", "in_progress", None),
            ("done", "completed", Some("2026-07-01T00:00:00Z")),
        ] {
            add_doc(&c, id);
            c.execute(
                "UPDATE documents SET status = ?2, last_read_at = ?3 WHERE id = ?1",
                params![id, status, read],
            )
            .unwrap();
        }
        sync(&c).unwrap();
        assert_eq!(show(&c), "new old never");

        move_item(&c, &doc("never"), None, Some(&doc("new"))).unwrap();
        sync(&c).unwrap();
        assert_eq!(show(&c), "never new old");

        // An older version finished one behind our back.
        c.execute("UPDATE documents SET status = 'completed' WHERE id = 'new'", []).unwrap();
        sync(&c).unwrap();
        assert_eq!(show(&c), "never old");
    }

    #[test]
    fn wire_format_matches_the_frontend_types() {
        let json = serde_json::to_value(vec![
            ReadingEntry::Doc { id: "a".into() },
            ReadingEntry::Folder { id: 1, name: "F".into(), collapsed: false, doc_ids: vec!["b".into()] },
        ])
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!([
                { "kind": "doc", "id": "a" },
                { "kind": "folder", "id": 1, "name": "F", "collapsed": false, "docIds": ["b"] }
            ])
        );
        let item: ReadingItem = serde_json::from_str(r#"{"kind":"folder","id":3}"#).unwrap();
        assert_eq!(item, ReadingItem::Folder { id: 3 });
    }
}
