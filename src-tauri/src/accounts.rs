use rusqlite::{params, Connection};
use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct Platform {
    pub id: &'static str,
    pub name: &'static str,
    pub supported: bool,
    pub source: &'static str,
    pub validation: &'static str,
}

pub fn platforms() -> Vec<Platform> {
    [
        ("xiaohongshu", "小红书", true), ("douyin", "抖音", true),
        ("bilibili", "B站", true), ("channels", "视频号", false),
        ("weibo", "微博", false), ("youtube", "YouTube", false),
        ("tiktok", "TikTok", false), ("instagram", "Instagram", false),
    ].into_iter().map(|(id,name,supported)| Platform {
        id,name,supported,source:if supported {"official_page_dom"} else {"unverified"},
        validation:if supported {"verified"} else {"not_implemented"},
    }).collect()
}

#[derive(Clone, Serialize)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub platform: String,
    #[serde(skip_serializing)]
    pub profile: String,
}

// The original installation used this browser profile. Preserve it during migration.
const LEGACY_PROFILE: &str = "43726561-746f-7244-6573-6b5848533031";

pub fn migrate(db: &mut Connection) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY,platform TEXT NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,name TEXT NOT NULL,platform TEXT NOT NULL,profile TEXT NOT NULL UNIQUE);")?;
    tx.execute("INSERT OR IGNORE INTO accounts VALUES ('xhs-default','小红书 · 原有账号','xiaohongshu',?1)", [LEGACY_PROFILE])?;
    let has_account = {
        let mut statement = tx.prepare("PRAGMA table_info(snapshots)")?;
        let columns = statement.query_map([], |row| row.get::<_,String>(1))?;
        columns.collect::<rusqlite::Result<Vec<_>>>()?.iter().any(|name| name == "account_id")
    };
    if !has_account {
        tx.execute_batch("ALTER TABLE snapshots ADD COLUMN account_id TEXT NOT NULL DEFAULT 'xhs-default';")?;
    }
    tx.execute_batch("CREATE INDEX IF NOT EXISTS snapshots_account ON snapshots(account_id,id); PRAGMA user_version=2;")?;
    tx.commit()
}

pub fn list(db: &Connection) -> Result<Vec<Account>, String> {
    let mut query = db.prepare("SELECT id,name,platform,profile FROM accounts ORDER BY rowid").map_err(|e|e.to_string())?;
    let rows = query.query_map([], |row| Ok(Account{id:row.get(0)?,name:row.get(1)?,platform:row.get(2)?,profile:row.get(3)?})).map_err(|e|e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())
}

pub fn find(db: &Connection, id: &str) -> Result<Account, String> {
    list(db)?.into_iter().find(|a|a.id==id).ok_or_else(||"账号不存在。".into())
}

pub fn add(db: &Connection, name: &str, platform: &str) -> Result<Account, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count()>40 { return Err("账号备注需为 1–40 个字符。".into()); }
    if !platforms().iter().any(|p|p.id==platform&&p.supported) { return Err("此平台的数据来源尚未核实，暂不能连接账号。".into()); }
    let profile = uuid::Uuid::new_v4();
    let account = Account{id:format!("{}-{}",platform,profile.simple()),name:name.into(),platform:platform.into(),profile:profile.to_string()};
    db.execute("INSERT INTO accounts VALUES (?1,?2,?3,?4)",params![account.id,account.name,account.platform,account.profile]).map_err(|e|e.to_string())?;
    Ok(account)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_preserves_original_snapshots_and_profile_and_is_repeatable() {
        let mut db=Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE snapshots(id INTEGER PRIMARY KEY,platform TEXT NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL); INSERT INTO snapshots VALUES(7,'xiaohongshu','time','{\"real\":true}');").unwrap();
        migrate(&mut db).unwrap();migrate(&mut db).unwrap();
        assert_eq!(list(&db).unwrap().len(),1);
        assert_eq!(find(&db,"xhs-default").unwrap().profile,LEGACY_PROFILE);
        let row:(i64,String,String)=db.query_row("SELECT id,payload,account_id FROM snapshots",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!(row,(7,"{\"real\":true}".into(),"xhs-default".into()));
    }
    #[test]
    fn accounts_have_distinct_profiles_even_with_same_local_name() {
        let mut db=Connection::open_in_memory().unwrap();migrate(&mut db).unwrap();
        let first=add(&db,"作品号","xiaohongshu").unwrap();let second=add(&db,"作品号","xiaohongshu").unwrap();
        assert_ne!(first.id,second.id);assert_ne!(first.profile,second.profile);
        let dy=add(&db,"作品号","douyin").unwrap();let bili=add(&db,"作品号","bilibili").unwrap();
        assert_eq!(dy.platform,"douyin");assert_eq!(bili.platform,"bilibili");assert_ne!(dy.profile,bili.profile);
        assert!(add(&db," ","xiaohongshu").is_err());assert!(add(&db,"视频号","channels").is_err());
    }
}
