mod network;
use rusqlite::{params, Connection, Transaction};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::Path,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State};
type Db = Mutex<Connection>;
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
const MEMORY: &[&str] = &[
    "memory_documents",
    "memory_atoms",
    "memory_sources",
    "memory_vectors",
    "memory_terms",
    "memory_entities",
    "memory_edges",
    "memory_profiles",
    "memory_profile_history",
    "memory_summaries",
    "memory_cursors",
    "memory_jobs",
    "memory_settings",
    "memory_tombstones",
];
fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.busy_timeout(Duration::from_secs(5))?;
    db.execute_batch("PRAGMA journal_mode=WAL;
PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,room TEXT,stamp INTEGER,data TEXT NOT NULL, PRIMARY KEY(kind,id));
CREATE INDEX IF NOT EXISTS history ON records(kind,room,stamp);
")?;
    for table in MEMORY {
        db.execute_batch(&format!("CREATE TABLE IF NOT EXISTS {table}(id TEXT PRIMARY KEY,room TEXT NOT NULL,stamp INTEGER,data TEXT NOT NULL,vector BLOB);
        CREATE INDEX IF NOT EXISTS {table}_history ON {table}(room, stamp);"))?;
    }
    db.execute_batch("PRAGMA user_version=2;")
}
#[tauri::command]
fn commit(db: State<Db>, changes: Vec<Value>) -> Result<(), String> {
    let mut conn = db.lock().map_err(error)?;
    apply_changes(&mut conn, changes)
}
fn apply_changes(conn: &mut Connection, changes: Vec<Value>) -> Result<(), String> {
    let txn = conn.transaction().map_err(error)?;
    apply_rows(&txn, changes, false)?;
    txn.commit().map_err(error)
}
fn apply_rows(txn: &Transaction<'_>, changes: Vec<Value>, insert_only: bool) -> Result<(), String> {
    let insert = if insert_only {
        "INSERT"
    } else {
        "INSERT OR REPLACE"
    };
    for c in changes {
        let kind = c["kind"].as_str().ok_or("kind")?;
        let id = c["id"].as_str().ok_or("id")?;
        if c["clearRoom"] == true {
            for table in MEMORY {
                txn.execute(&format!("DELETE FROM {table} WHERE room=?"), [id])
                    .map_err(error)?;
            }
            continue;
        }
        if MEMORY.contains(&kind) {
            if let Some(expected) = c["expected"].as_str() {
                let ok: bool = txn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM records WHERE kind='rooms' AND id=?1)
                     AND COALESCE((SELECT json_extract(data,'$.version')
                                   FROM memory_cursors WHERE id=?1),'')=?2",
                        params![id, expected],
                        |r| r.get(0),
                    )
                    .map_err(error)?;
                if !ok {
                    return Err("会话已变更，请重试".into());
                }
            }
            let mut v = c["value"].clone();
            if v.is_null() {
                txn.execute(&format!("DELETE FROM {kind} WHERE id=?"), [id])
                    .map_err(error)?;
            } else {
                let bytes: Option<Vec<u8>> = if kind == "memory_vectors" {
                    Some(serde_json::from_value(v["vector"].take()).map_err(error)?)
                } else {
                    None
                };
                txn.execute(
                    &format!("{insert} INTO {kind} VALUES (?,?,?,?,?)"),
                    params![
                        id,
                        v["room"].as_str(),
                        v["stamp"].as_i64(),
                        v.to_string(),
                        bytes
                    ],
                )
                .map_err(error)?;
            }
            continue;
        }
        let v = &c["value"];
        if v.is_null() {
            txn.execute(
                "DELETE FROM records WHERE kind=? AND id=?",
                params![kind, id],
            )
            .map_err(error)?;
        } else {
            txn.execute(
                &format!("{insert} INTO records VALUES (?,?,?,?,?)"),
                params![
                    kind,
                    id,
                    v["room"].as_str(),
                    v["stamp"].as_i64().unwrap_or(0),
                    v.to_string()
                ],
            )
            .map_err(error)?;
        }
    }
    Ok(())
}
#[tauri::command]
fn write_archive(
    db: State<Db>,
    changes: Vec<Value>,
    replace: Vec<String>,
    config: Option<Value>,
) -> Result<(), String> {
    let mut conn = db.lock().map_err(error)?;
    apply_archive(&mut conn, changes, replace, config)
}
fn apply_archive(
    conn: &mut Connection,
    changes: Vec<Value>,
    replace: Vec<String>,
    config: Option<Value>,
) -> Result<(), String> {
    let rooms: HashSet<&str> = changes
        .iter()
        .filter(|change| change["kind"] == "rooms")
        .filter_map(|change| change["id"].as_str())
        .collect();
    for change in &changes {
        let kind = change["kind"].as_str().ok_or("kind")?;
        let id = change["id"].as_str().ok_or("id")?;
        let value = &change["value"];
        if value["id"].as_str() != Some(id)
            || change["clearRoom"] == true
            || (kind != "rooms"
                && (!(matches!(kind, "messages" | "context") || MEMORY.contains(&kind))
                    || !value["room"]
                        .as_str()
                        .is_some_and(|room| rooms.contains(room))))
            || (!change["expected"].is_null()
                && !(kind == "memory_cursors" && change["expected"] == "" && rooms.contains(id)))
        {
            return Err("存档包含无效的写入或会话归属".into());
        }
    }
    let txn = conn.transaction().map_err(error)?;
    for id in replace {
        for table in MEMORY {
            txn.execute(&format!("DELETE FROM {table} WHERE room=?"), [&id])
                .map_err(error)?;
        }
        txn.execute(
            "DELETE FROM records WHERE kind IN ('messages','context') AND room=?",
            [&id],
        )
        .map_err(error)?;
        txn.execute("DELETE FROM records WHERE kind='rooms' AND id=?", [&id])
            .map_err(error)?;
    }
    // A duplicate id must roll back the whole import, including replaced rooms.
    apply_rows(&txn, changes, true)?;
    if let Some(config) = config {
        if config["id"] != "config" {
            return Err("存档设置无效".into());
        }
        apply_rows(
            &txn,
            vec![serde_json::json!({"kind":"settings","id":"config","value":config})],
            false,
        )?;
    }
    txn.commit().map_err(error)
}
fn backup_database(conn: &Connection, dir: &Path) -> Result<(), String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(error)?
        .as_nanos();
    let staging = dir.join(format!("backup-next-{}-{stamp}.sqlite", std::process::id()));
    let result = (|| {
        conn.backup("main", &staging, None).map_err(error)?;
        {
            let copy = Connection::open(&staging).map_err(error)?;
            let check: String = copy
                .query_row("PRAGMA quick_check", [], |row| row.get(0))
                .map_err(error)?;
            if check != "ok" {
                return Err("数据库备份校验失败".into());
            }
        }
        fs::OpenOptions::new()
            .write(true)
            .open(&staging)
            .and_then(|file| file.sync_all())
            .map_err(error)?;
        fs::rename(&staging, dir.join("backup.sqlite")).map_err(error)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&staging);
    }
    result
}
#[tauri::command]
fn records(
    db: State<Db>,
    kind: String,
    room: Option<String>,
    limit: i64,
    offset: i64,
) -> Result<Vec<Value>, String> {
    let conn = db.lock().map_err(error)?;
    if MEMORY.contains(&kind.as_str()) {
        let filter = if room.is_some() {
            "room=?1"
        } else {
            "?1 IS NULL"
        };
        let mut stmt=conn.prepare(&format!("SELECT data,vector FROM {kind} WHERE {filter} ORDER BY stamp DESC,id DESC LIMIT ?2 OFFSET ?3")).map_err(error)?;
        let rows = stmt
            .query_map(params![room, limit, offset], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<Vec<u8>>>(1)?))
            })
            .map_err(error)?;
        return rows
            .map(|row| {
                let (data, vector) = row.map_err(error)?;
                let mut v: Value = serde_json::from_str(&data).map_err(error)?;
                if let Some(bytes) = vector {
                    v["vector"] = Value::from(bytes);
                }
                Ok(v)
            })
            .collect();
    }
    let filter = if room.is_some() {
        "room=?2"
    } else {
        "?2 IS NULL"
    };
    let mut query=conn.prepare(&format!("SELECT data FROM records WHERE kind=?1 AND {filter} ORDER BY stamp DESC,id DESC LIMIT ?3 OFFSET ?4")).map_err(error)?;
    let rows = query
        .query_map(params![kind, room, limit, offset], |row| {
            row.get::<_, String>(0)
        })
        .map_err(error)?;
    rows.map(|r| serde_json::from_str(&r.map_err(error)?).map_err(error))
        .collect()
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = Connection::open(dir.join("baker.sqlite"))?;
            setup(&conn)?;
            if conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? != "ok" {
                return Err("数据库校验失败".into());
            }
            // Preserve the previous complete backup if staging fails. Low disk
            // space must not prevent the user from opening/exporting their data.
            if let Err(reason) = backup_database(&conn, &dir) {
                eprintln!("数据库备份失败：{reason}");
            }
            app.manage(Mutex::new(conn));
            Ok(())
        })
        .manage(network::Requests::default())
        .invoke_handler(tauri::generate_handler![
            commit,
            write_archive,
            records,
            network::http,
            network::cancel
        ])
        .run(tauri::generate_context!())
        .expect("启动失败");
}
#[test]
fn memory_revision_and_blob() {
    use serde_json::json;
    let mut db = Connection::open_in_memory().unwrap();
    setup(&db).unwrap();
    let revision =
        json!({"kind":"memory_cursors","id":"a","expected":"","value":{"room":"a","version":"v1"}});
    apply_changes(
        &mut db,
        vec![
            json!({"kind":"rooms","id":"a","value":{"id":"a"}}),
            revision.clone(),
            json!({"kind":"memory_vectors","id":"v","value":{"room":"a","vector":[0,0,128,63]}}),
        ],
    )
    .unwrap();
    assert!(apply_changes(
        &mut db,
        vec![json!({"kind":"memory_vectors","id":"v"}), revision]
    )
    .is_err());
    let bytes: Vec<u8> = db
        .query_row("SELECT vector FROM memory_vectors WHERE id='v'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(bytes, 1f32.to_le_bytes());
    apply_changes(
        &mut db,
        vec![json!({"kind":"memory_cursors","id":"a","clearRoom":true})],
    )
    .unwrap();
    let count: i64 = db
        .query_row("SELECT count(*) FROM memory_vectors", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0);
}
#[test]
fn schema() {
    let db = Connection::open_in_memory().unwrap();
    setup(&db).unwrap();
    setup(&db).unwrap();
}
#[test]
fn archive_restore_atomic() {
    use serde_json::json;
    let mut db = Connection::open_in_memory().unwrap();
    setup(&db).unwrap();
    apply_changes(
        &mut db,
        vec![
            json!({"kind":"rooms","id":"a","value":{"id":"a"}}),
            json!({"kind":"rooms","id":"b","value":{"id":"b"}}),
            json!({"kind":"messages","id":"old","value":{"id":"old","room":"a","stamp":1}}),
            json!({"kind":"messages","id":"existing","value":{"id":"existing","room":"b","stamp":1}}),
            json!({"kind":"memory_atoms","id":"fact","value":{"id":"fact","room":"a","stamp":1}}),
        ],
    ).unwrap();
    let new_room = json!({"kind":"rooms","id":"c","value":{"id":"c"}});
    let collision =
        json!({"kind":"messages","id":"existing","value":{"id":"existing","room":"c","stamp":2}});
    assert!(apply_archive(
        &mut db,
        vec![new_room.clone(), collision],
        vec!["a".into()],
        None
    )
    .is_err());
    let count = |sql: &str| db.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
    assert_eq!(
        count("SELECT count(*) FROM records WHERE id IN ('a','old','existing')"),
        3
    );
    assert_eq!(count("SELECT count(*) FROM memory_atoms WHERE room='a'"), 1);
    let message = json!({"kind":"messages","id":"new","value":{"id":"new","room":"c","stamp":2}});
    apply_archive(
        &mut db,
        vec![new_room, message],
        vec!["a".into()],
        Some(json!({"id":"config"})),
    )
    .unwrap();
    let count = |sql: &str| db.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
    assert_eq!(
        count("SELECT count(*) FROM records WHERE id IN ('a','old')"),
        0
    );
    assert_eq!(
        count("SELECT count(*) FROM records WHERE id IN ('b','existing','c','new','config')"),
        5
    );
    assert_eq!(count("SELECT count(*) FROM memory_atoms WHERE room='a'"), 0);
}
