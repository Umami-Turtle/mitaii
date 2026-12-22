//! The files and the users, in SQLite.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub enum Error {
    Db(rusqlite::Error),
    Io(std::io::Error),
    /// Something the person at the command line can put right.
    Said(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Db(e) => write!(f, "the database: {e}"),
            Error::Io(e) => write!(f, "{e}"),
            Error::Said(s) => write!(f, "{s}"),
        }
    }
}
impl std::error::Error for Error {}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Db(e)
    }
}
impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e)
    }
}

/// What came of a write.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Put {
    Written,
    /// It was only to be written when there was none, and there is one.
    Exists,
    /// The user's space is used up.
    Full,
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct FileInfo {
    pub name: String,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub files: u64,
    pub bytes: u64,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  token BLOB NOT NULL UNIQUE,
  created INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS files (
  user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  body BLOB NOT NULL,
  PRIMARY KEY (user, name)
) STRICT;
";
const VERSION: i64 = 1;

pub struct Store {
    db: Connection,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

fn token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

fn new_token() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| Error::Said(format!("no random numbers from the system: {e}")))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Where the database is in a folder.
pub fn db_path(dir: &Path) -> PathBuf {
    dir.join("mitaii-sync.sqlite")
}

impl Store {
    /// Opens (or makes) the database in a folder. Only the person running the server may read the folder.
    pub fn open(dir: &Path) -> Result<Store> {
        std::fs::create_dir_all(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        }
        let db = Connection::open(db_path(dir))?;
        db.busy_timeout(Duration::from_secs(20))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        // A file the browser was told is kept is on the disk, also when the power goes.
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "foreign_keys", true)?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > VERSION {
            return Err(Error::Said("this folder was written by a newer mitaii-sync".into()));
        }
        if version < VERSION {
            db.execute_batch(SCHEMA)?;
            db.pragma_update(None, "user_version", VERSION)?;
        }
        Ok(Store { db })
    }

    /// Adds a user and returns their token. It is shown once: only its hash is kept.
    pub fn add_user(&self, name: &str) -> Result<String> {
        if name.is_empty() || name.len() > 100 || name.chars().any(char::is_control) {
            return Err(Error::Said("a user needs a name of at most 100 characters".into()));
        }
        let token = new_token()?;
        let added = self.db.execute("INSERT OR IGNORE INTO users (name, token, created) VALUES (?1, ?2, ?3)", params![name, token_hash(&token), now()])?;
        if added == 0 {
            return Err(Error::Said(format!("there is a user {name} already (a new token: mitaii-sync user token {name})")));
        }
        Ok(token)
    }

    /// A new token for a user; the one before stops working.
    pub fn renew_token(&self, name: &str) -> Result<String> {
        let token = new_token()?;
        match self.db.execute("UPDATE users SET token = ?2 WHERE name = ?1", params![name, token_hash(&token)])? {
            0 => Err(Error::Said(format!("there is no user {name}"))),
            _ => Ok(token),
        }
    }

    /// Removes a user and everything kept for them.
    pub fn remove_user(&self, name: &str) -> Result<()> {
        match self.db.execute("DELETE FROM users WHERE name = ?1", [name])? {
            0 => Err(Error::Said(format!("there is no user {name}"))),
            _ => Ok(()),
        }
    }

    pub fn users(&self) -> Result<Vec<User>> {
        let mut query = self.db.prepare("SELECT u.id, u.name, count(f.name), coalesce(sum(f.size), 0) FROM users u LEFT JOIN files f ON f.user = u.id GROUP BY u.id ORDER BY u.name")?;
        let rows = query.query_map([], |r| Ok(User { id: r.get(0)?, name: r.get(1)?, files: r.get(2)?, bytes: r.get(3)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Whose token it is. Looked up by its hash, so how long it takes says nothing about the token.
    pub fn user_of(&self, token: &str) -> Result<Option<i64>> {
        Ok(self.db.prepare_cached("SELECT id FROM users WHERE token = ?1")?.query_row([token_hash(token)], |r| r.get(0)).optional()?)
    }

    /// The files directly in a folder, by name.
    pub fn list(&self, user: i64, dir: &str) -> Result<Vec<FileInfo>> {
        let from = format!("{dir}/");
        // '0' is the character after '/': the end of everything that starts with "dir/".
        let to = format!("{dir}0");
        let mut query = self.db.prepare_cached("SELECT name, size FROM files WHERE user = ?1 AND name >= ?2 AND name < ?3 ORDER BY name")?;
        let rows = query.query_map(params![user, from, to], |r| Ok(FileInfo { name: r.get(0)?, size: r.get(1)? }))?;
        let mut out = Vec::new();
        for row in rows {
            let row = row?;
            if !row.name[from.len()..].contains('/') {
                out.push(row);
            }
        }
        Ok(out)
    }

    pub fn get(&self, user: i64, name: &str) -> Result<Option<Vec<u8>>> {
        Ok(self.db.prepare_cached("SELECT body FROM files WHERE user = ?1 AND name = ?2")?.query_row(params![user, name], |r| r.get(0)).optional()?)
    }

    /// Writes a whole file in one step. `create`: only when there is none. `quota`: the bytes a user may keep.
    pub fn put(&mut self, user: i64, name: &str, body: &[u8], create: bool, quota: Option<u64>) -> Result<Put> {
        // Takes the write lock first, so two that arrive together cannot both find the name free.
        let tx = self.db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let there: Option<u64> = tx.query_row("SELECT size FROM files WHERE user = ?1 AND name = ?2", params![user, name], |r| r.get(0)).optional()?;
        if create && there.is_some() {
            return Ok(Put::Exists);
        }
        if let Some(quota) = quota {
            let used: u64 = tx.query_row("SELECT coalesce(sum(size), 0) FROM files WHERE user = ?1", [user], |r| r.get(0))?;
            if used - there.unwrap_or(0) + body.len() as u64 > quota {
                return Ok(Put::Full);
            }
        }
        tx.execute("INSERT OR REPLACE INTO files (user, name, size, changed, body) VALUES (?1, ?2, ?3, ?4, ?5)", params![user, name, body.len() as u64, now(), body])?;
        tx.commit()?;
        Ok(Put::Written)
    }

    /// Whether there was such a file.
    pub fn remove(&self, user: i64, name: &str) -> Result<bool> {
        Ok(self.db.execute("DELETE FROM files WHERE user = ?1 AND name = ?2", params![user, name])? > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(name: &str) -> (Store, PathBuf) {
        let dir = std::env::temp_dir().join(format!("mitaii-sync-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        (Store::open(&dir).unwrap(), dir)
    }

    #[test]
    fn users_do_not_see_each_other() {
        let (mut s, dir) = store("users");
        let (a, b) = (s.add_user("ada").unwrap(), s.add_user("bob").unwrap());
        let (a, b) = (s.user_of(&a).unwrap().unwrap(), s.user_of(&b).unwrap().unwrap());
        assert_eq!(s.put(a, "ops/x.mts", b"1", false, None).unwrap(), Put::Written);
        assert_eq!(s.get(b, "ops/x.mts").unwrap(), None);
        assert!(s.list(b, "ops").unwrap().is_empty());
        assert!(!s.remove(b, "ops/x.mts").unwrap());
        assert_eq!(s.get(a, "ops/x.mts").unwrap().unwrap(), b"1");
        assert!(s.add_user("ada").is_err());
        assert_eq!(s.user_of("").unwrap(), None);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_new_token_replaces_the_old_one_and_no_token_is_stored() {
        let (s, dir) = store("token");
        let old = s.add_user("ada").unwrap();
        let new = s.renew_token("ada").unwrap();
        assert_eq!(s.user_of(&old).unwrap(), None);
        assert!(s.user_of(&new).unwrap().is_some());
        drop(s);
        for entry in std::fs::read_dir(&dir).unwrap() {
            let bytes = std::fs::read(entry.unwrap().path()).unwrap();
            assert!(!bytes.windows(new.len()).any(|w| w == new.as_bytes()));
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn lists_only_the_folder_itself() {
        let (mut s, dir) = store("list");
        let t = s.add_user("ada").unwrap();
        let u = s.user_of(&t).unwrap().unwrap();
        for name in ["ops/b.mts", "ops/a.mts", "ops2/c.mts", "media/ab/abcd", "mitaii-sync.json"] {
            s.put(u, name, b"xy", false, None).unwrap();
        }
        assert_eq!(s.list(u, "ops").unwrap(), [FileInfo { name: "ops/a.mts".into(), size: 2 }, FileInfo { name: "ops/b.mts".into(), size: 2 }]);
        assert!(s.list(u, "media").unwrap().is_empty());
        assert_eq!(s.list(u, "media/ab").unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_quota_counts_what_is_replaced_once() {
        let (mut s, dir) = store("quota");
        let t = s.add_user("ada").unwrap();
        let u = s.user_of(&t).unwrap().unwrap();
        assert_eq!(s.put(u, "a", &[0; 6], false, Some(10)).unwrap(), Put::Written);
        assert_eq!(s.put(u, "b", &[0; 5], false, Some(10)).unwrap(), Put::Full);
        assert_eq!(s.put(u, "a", &[0; 10], false, Some(10)).unwrap(), Put::Written);
        assert_eq!(s.put(u, "a", &[0; 1], true, Some(10)).unwrap(), Put::Exists);
        s.remove_user("ada").unwrap();
        assert!(s.users().unwrap().is_empty());
        assert_eq!(s.get(u, "a").unwrap(), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}
