use super::*;
use std::hash::{DefaultHasher,Hash,Hasher};
use rusqlite::OpenFlags;

fn valid_name(name:&str)->bool{
    name.strip_prefix("创作台账号备份-").and_then(|s|s.strip_suffix(".sqlite3"))
        .is_some_and(|s|s.len()==19 && s.bytes().enumerate().all(|(i,b)|
            if i==8||i==15 {b==b'-'} else {b.is_ascii_digit()}))
}

#[tauri::command]
pub fn list_backups(app:AppHandle,window:WebviewWindow)->Result<Vec<String>,String>{
    local(&window)?;
    let dir=app.path().download_dir().map_err(|e|e.to_string())?;
    let mut names:Vec<_>=std::fs::read_dir(dir).map_err(|e|e.to_string())?
        .flatten().filter(|e|e.file_type().is_ok_and(|t|t.is_file()))
        .filter_map(|e|e.file_name().into_string().ok()).filter(|n|valid_name(n)).collect();
    names.sort_unstable_by(|a,b|b.cmp(a));
    Ok(names)
}

fn merge(db:&mut Connection,src:&Connection,expected:Option<String>)->Result<Value,String>{
    let err=|e:rusqlite::Error|format!("备份读取失败：{e}");
    src.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;").map_err(err)?;
    let source=src.unchecked_transaction().map_err(err)?;
    let check:String=source.query_row("PRAGMA integrity_check",[],|r|r.get(0)).map_err(err)?;
    let version:i64=source.query_row("PRAGMA user_version",[],|r|r.get(0)).map_err(err)?;
    if check!="ok"||version!=2{return Err("备份损坏或版本不兼容".into());}
    let tx=db.transaction().map_err(err)?;
    let mut hash=DefaultHasher::new();
    let mut added=0;
    let mut records=0;
    let mut skipped=0;
    let incoming=accounts::list(&source)?;
    if incoming.is_empty(){return Err("备份没有账号".into());}
    for a in &incoming{
        let uuid=uuid::Uuid::parse_str(&a.profile).map_err(|_|"账号标识无效")?;
        let legacy=a.id=="xhs-default"&&a.platform=="xiaohongshu"&&a.profile=="43726561-746f-7244-6573-6b5848533031";
        if !(legacy||a.id==format!("{}-{}",a.platform,uuid.simple()))||
            !accounts::platforms().iter().any(|p|p.supported&&p.id==a.platform)||
            a.name.trim().is_empty()||a.name.chars().count()>40{return Err("备份账号信息异常".into());}
        (&a.id,&a.platform,&a.name,&a.profile).hash(&mut hash);
        let existing:Option<String>=tx.query_row("SELECT platform FROM accounts WHERE id=?1",[&a.id],|r|r.get(0)).optional().map_err(err)?;
        if let Some(platform)=existing{
            if platform!=a.platform{return Err("本机账号平台冲突".into());}
        }else{
            // A restored account gets a separate local browser profile.
            tx.execute("INSERT INTO accounts(id,name,platform,profile) VALUES(?1,?2,?3,?4)",
                params![a.id,a.name,a.platform,a.profile]).map_err(err)?;
            added+=1;
        }
    }
    let mut query=source.prepare("SELECT account_id,platform,created_at,payload FROM snapshots ORDER BY id").map_err(err)?;
    let mut rows=query.query([]).map_err(err)?;
    while let Some(row)=rows.next().map_err(err)?{
        let id:String=row.get(0).map_err(err)?;
        let platform:String=row.get(1).map_err(err)?;
        let time:String=row.get(2).map_err(err)?;
        let raw:String=row.get(3).map_err(err)?;
        let v:Value=serde_json::from_str(&raw).map_err(|_|"备份记录无法解析")?;
        if !incoming.iter().any(|a|a.id==id&&a.platform==platform)
            ||chrono::DateTime::parse_from_rfc3339(&time).is_err()
            ||v["account_id"].as_str().is_some_and(|k|k!=id)
            ||v["platform"].as_str().is_some_and(|p|p!=platform)
            ||!v["pages"].as_array().is_some_and(|pages|!pages.is_empty()&&pages.iter().all(|p|
                p["kind"].is_string()&&(p["metrics"].is_null()||p["metrics"].is_object())&&
                (p["notes"].is_null()||p["notes"].as_array().is_some_and(|ns|ns.iter().all(|n|n["title"].is_string())))))
            ||!(v["errors"].is_null()||v["errors"].is_array()){
            return Err("备份记录格式异常，已取消合并".into());
        }
        (&id,&time,&raw).hash(&mut hash);
        let n=tx.execute("INSERT INTO snapshots(account_id,platform,created_at,payload)
            SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM snapshots WHERE account_id=?1 AND created_at=?3)",
            params![id,platform,time,raw]).map_err(err)?;
        records+=n;
        skipped+=1-n;
    }
    (added,records,skipped).hash(&mut hash);
    let token=hash.finish().to_string();
    if let Some(expected)=expected{
        if token!=expected{return Err("记录已变化，请重新预览".into());}
        tx.commit().map_err(err)?;
    }else{tx.rollback().map_err(err)?;}
    Ok(json!({"added":added,"records":records,"skipped":skipped,"token":token}))
}

#[tauri::command]
pub async fn restore_backup(app:AppHandle,window:WebviewWindow,name:String,token:Option<String>)->Result<Value,String>{
    local(&window)?;
    if !valid_name(&name){return Err("请选择下载目录中的创作台备份".into());}
    let path=app.path().download_dir().map_err(|e|e.to_string())?.join(name);
    if !path.symlink_metadata().is_ok_and(|m|m.is_file()){return Err("找不到备份文件".into());}
    let state=app.state::<AppState>();
    if state.running.swap(true,Ordering::SeqCst){return Err("请等待账号刷新结束".into());}
    let _guard=RunningGuard(state.running.clone());
    if state.job.lock().map_err(|_|"任务状态不可用")?.status=="waiting_login"{return Err("请先完成登录".into());}
    let src=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e|e.to_string())?;
    let commit=token.is_some();
    let result=merge(&mut state.db()?,&src,token)?;
    if commit{
        state.revision.fetch_add(1,Ordering::SeqCst);
        sessions::register(&app).map_err(|_|"记录已合并，请重启应用初始化账号")?;
    }
    Ok(result)
}

#[cfg(test)]
mod tests{
    use super::*;
    fn database()->Connection{
        let mut db=Connection::open_in_memory().unwrap();
        accounts::migrate(&mut db).unwrap();
        db
    }
    fn count(db:&Connection)->i64{db.query_row("SELECT count(*) FROM snapshots",[],|r|r.get(0)).unwrap()}
    #[test]
    fn preview_is_reversible_and_merge_is_idempotent(){
        let mut db=database();
        let src=database();
        accounts::add(&src,"另一个账号","douyin").unwrap();
        src.execute_batch(r#"INSERT INTO snapshots(platform,created_at,payload) VALUES('xiaohongshu','2026-12-17T01:00:00Z','{"pages":[{"kind":"fans"}]}')"#).unwrap();
        let plan=merge(&mut db,&src,None).unwrap();
        assert_eq!(plan["added"],1);
        assert_eq!(count(&db),0);
        assert_eq!(accounts::list(&db).unwrap().len(),1);
        assert!(merge(&mut db,&src,Some("wrong".into())).is_err());
        assert_eq!(count(&db),0);
        merge(&mut db,&src,Some(plan["token"].as_str().unwrap().into())).unwrap();
        assert_eq!(count(&db),1);
        let again=merge(&mut db,&src,None).unwrap();
        assert_eq!(again["records"],0);
        assert_eq!(again["skipped"],1);
        assert_eq!(again["added"],0);
    }
    #[test]
    fn invalid_snapshots_and_traversal_are_rejected(){
        assert!(valid_name("创作台账号备份-20261218-000000-123.sqlite3"));
        assert!(!valid_name("../创作台账号备份-20261218-000000-123.sqlite3"));
        let mut db=database();
        let src=database();
        accounts::add(&src,"新账号","douyin").unwrap();
        src.execute_batch("INSERT INTO snapshots(platform,created_at,payload) VALUES('xiaohongshu','bad','{}')").unwrap();
        assert!(merge(&mut db,&src,None).is_err());
        assert_eq!(accounts::list(&db).unwrap().len(),1);
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires an explicit read-only source database and temporary output directory"]
fn local_roundtrip(){
    let dir=PathBuf::from(std::env::var_os("CREATOR_CHECK_DIR").unwrap());
    let db=Connection::open_with_flags(std::env::var_os("CREATOR_SOURCE").unwrap(),OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let file=dir.join("backup.sqlite3");
    super::export::backup(&db,file.to_str().unwrap()).unwrap();
    let src=Connection::open_with_flags(file,OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let mut isolated=Connection::open_in_memory().unwrap();
    accounts::migrate(&mut isolated).unwrap();
    let plan=merge(&mut isolated,&src,None).unwrap();
    let token=plan["token"].as_str().unwrap().to_string();
    merge(&mut isolated,&src,Some(token)).unwrap();
    let again=merge(&mut isolated,&src,None).unwrap();
    assert_eq!(again["records"],0);
    assert_eq!(again["skipped"],plan["records"]);
    assert_eq!(accounts::list(&isolated).unwrap().len(),accounts::list(&src).unwrap().len());
    let read=|c:&Connection|c.prepare("SELECT account_id,created_at,payload FROM snapshots ORDER BY account_id,created_at").unwrap()
        .query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).unwrap().collect::<Result<Vec<_>,_>>().unwrap();
    assert!(read(&isolated)==read(&src));
    for kind in ["week","month","all"]{
        let sheets=serde_json::from_slice(&std::fs::read(dir.join(format!("{kind}.json"))).unwrap()).unwrap();
        let out=std::fs::File::create_new(dir.join(format!("{kind}.xlsx"))).unwrap();
        super::export::workbook(out,sheets).unwrap();
    }
    println!("Verified {} records",plan["records"]);
}
