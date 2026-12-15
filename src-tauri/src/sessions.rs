use crate::{accounts,adapters,local,topics,AppState};
use chrono::Utc;
use rusqlite::{params,Connection};
use serde::Serialize;
use serde_json::{json,Value};
use std::{path::PathBuf,sync::{atomic::{AtomicBool,Ordering},Mutex},time::Duration};
use tauri::{AppHandle,Manager,WebviewUrl,WebviewWindow,WebviewWindowBuilder};

pub struct SessionState{path:PathBuf,checking:AtomicBool,notices:Mutex<Vec<Notice>>}
#[derive(Clone,Serialize)]
pub struct Preference{pub target_key:String,pub remember:bool,#[serde(skip_serializing)]pub profile:String,pub status:String,pub checked_at:Option<String>,pub message:String}
#[derive(Clone,Serialize)]
struct Notice{id:String,target_key:String,source_id:String,platform:String,kind:String,purpose:&'static str,expires_at_ms:i64,message:String}
#[derive(Clone,Serialize)]
struct Target{key:String,id:String,platform:String,label:String,kind:&'static str,#[serde(skip_serializing)]base_profile:String}
impl SessionState{
    pub fn new(path:PathBuf)->rusqlite::Result<Self>{let db=Connection::open(&path)?;init_db(&db)?;Ok(Self{path,checking:AtomicBool::new(false),notices:Mutex::new(Vec::new())})}
    fn db(&self)->Result<Connection,String>{let db=Connection::open(&self.path).map_err(|e|e.to_string())?;db.busy_timeout(Duration::from_secs(2)).map_err(|e|e.to_string())?;Ok(db)}
}
fn init_db(db:&Connection)->rusqlite::Result<()>{db.execute_batch("CREATE TABLE IF NOT EXISTS session_preferences(target_key TEXT PRIMARY KEY,remember INTEGER NOT NULL,profile TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'not_checked',checked_at TEXT,message TEXT NOT NULL DEFAULT '尚未检查');")}
fn read(db:&Connection,key:&str)->Result<Preference,String>{db.query_row("SELECT target_key,remember,profile,status,checked_at,message FROM session_preferences WHERE target_key=?1",[key],|r|Ok(Preference{target_key:r.get(0)?,remember:r.get(1)?,profile:r.get(2)?,status:r.get(3)?,checked_at:r.get(4)?,message:r.get(5)?})).map_err(|e|e.to_string())}
fn ensure(db:&Connection,key:&str,profile:&str,remember:bool)->Result<(),String>{db.execute("INSERT OR IGNORE INTO session_preferences(target_key,remember,profile) VALUES(?1,?2,?3)",params![key,remember,profile]).map(|_|()).map_err(|e|e.to_string())}
fn update(db:&Connection,key:&str,remember:bool)->Result<Preference,String>{
    let old=read(db,key)?;if old.remember==remember{return Ok(old);}
    let profile=if remember{old.profile}else{uuid::Uuid::new_v4().to_string()};
    db.execute("UPDATE session_preferences SET remember=?2,profile=?3,status='not_checked',checked_at=NULL,message=?4 WHERE target_key=?1",params![key,remember,profile,if remember{"已开启记忆，下次登录后使用本机档案"}else{"仅临时会话，下次启动不复用旧登录"}]).map_err(|e|e.to_string())?;read(db,key)
}
fn topic_profile(id:&str)->Result<String,String>{
    let bytes=match id{"douyin"=>*b"CreatorTopicDY01","bilibili"=>*b"CreatorTopicBL01","weibo"=>*b"CreatorTopicWB01","baidu"=>*b"CreatorTopicBD01","kuaishou"=>*b"CreatorTopicKS01",_=>return Err("话题来源未配置独立登录档案。".into())};
    Ok(uuid::Uuid::from_bytes(bytes).to_string())
}
fn targets(app:&AppHandle)->Result<Vec<Target>,String>{
    let mut result=Vec::new();
    for account in accounts::list(&app.state::<AppState>().db()?)?{
        let name=accounts::platforms().into_iter().find(|p|p.id==account.platform).map_or("平台",|p|p.name);
        let label=if account.name.starts_with(&format!("{name} · ")){account.name.clone()}else{format!("{name} · {}",account.name)};
        result.push(Target{key:format!("account:{}",account.id),id:account.id,platform:account.platform,label,kind:"account",base_profile:account.profile});
    }
    for source in topics::sources().into_iter().filter(|s|s.enabled){
        result.push(Target{key:format!("topic:{}",source.id),id:source.id.into(),platform:source.id.into(),label:format!("{} · 话题来源",source.name),kind:"topic",base_profile:topic_profile(source.id)?});
    }
    Ok(result)
}
fn target(app:&AppHandle,key:&str)->Result<Target,String>{targets(app)?.into_iter().find(|t|t.key==key).ok_or_else(||"登录对象不存在。".into())}
pub fn register(app:&AppHandle)->Result<(),String>{let db=app.state::<SessionState>().db()?;for t in targets(app)?{ensure(&db,&t.key,&t.base_profile,t.kind=="account")?;}Ok(())}
pub fn register_new_account(app:&AppHandle,account:&accounts::Account,remember:bool)->Result<(),String>{ensure(&app.state::<SessionState>().db()?,&format!("account:{}",account.id),&account.profile,remember)}
pub fn preference(app:&AppHandle,key:&str)->Result<Preference,String>{read(&app.state::<SessionState>().db()?,key)}
pub fn mark(app:&AppHandle,key:&str,status:&str,message:&str){if matches!(status,"valid"|"available"){if let Ok(mut notices)=app.state::<SessionState>().notices.lock(){notices.retain(|n|n.target_key!=key);}}if let Ok(db)=app.state::<SessionState>().db(){let _=db.execute("UPDATE session_preferences SET status=?2,checked_at=?3,message=?4 WHERE target_key=?1",params![key,status,Utc::now().to_rfc3339(),message]);}}
#[tauri::command]
pub async fn set_session_remember(app:AppHandle,window:WebviewWindow,target_key:String,remember:bool)->Result<Preference,String>{
    local(&window)?;let t=target(&app,&target_key)?;
    if t.kind=="account"{
        let state=app.state::<AppState>();if state.running.load(Ordering::SeqCst)||state.job.lock().map_err(|_|"账号状态不可用")?.status=="waiting_login"{return Err("请先完成或取消账号同步和登录，再切换记忆设置。".into());}
    }else if topics::source_busy(&app,&t.id){return Err("此平台正在采集，请结束后再切换记忆设置。".into());}
    let label=if t.kind=="account"{format!("browser-{}",t.id)}else{format!("topics-{}",t.id)};
    if let Some(view)=app.get_webview_window(&label){if view.is_visible().unwrap_or(false){return Err("请先关闭官方登录窗口，再切换记忆设置。".into());}}
    let old=preference(&app,&target_key)?;let result=update(&app.state::<SessionState>().db()?,&target_key,remember)?;
    if old.remember!=remember{if t.kind=="account"{app.state::<AppState>().authenticated.store(false,Ordering::SeqCst);}if let Some(view)=app.get_webview_window(&label){view.destroy().map_err(|e|e.to_string())?;}}
    Ok(result)
}
#[derive(Clone,Copy,PartialEq,Debug)]
enum ResultKind{Valid,Available,Login,Verification,Unknown}
fn classify(payload:&Value,account:bool)->ResultKind{match payload["status"].as_str(){Some("authenticated") if account=>ResultKind::Valid,Some("ready") if !account=>ResultKind::Available,Some("needs_login")=>ResultKind::Login,Some("verification_required")=>ResultKind::Verification,_=>ResultKind::Unknown}}
async fn probe(app:&AppHandle,t:&Target,pref:&Preference)->ResultKind{
    let url=if t.kind=="account"{adapters::home(&t.platform)}else{topics::sources().into_iter().find(|s|s.id==t.id).map(|s|s.url)};
    let Some(url)=url else{return ResultKind::Unknown;};
    let platform=t.platform.clone();let topic=t.kind=="topic";
    let builder=WebviewWindowBuilder::new(app,format!("session-check-{}",t.key.replace(':',"-")),WebviewUrl::External(url.parse().unwrap()))
        .title("后台检查登录状态").visible(false).focused(false)
        .on_navigation(move|u|if topic{topics::allowed_navigation(&platform,u)}else{adapters::allowed(&platform,u)});
    #[cfg(any(target_os="macos",target_os="windows"))]
    let builder=builder.profile_identifier(match uuid::Uuid::parse_str(&pref.profile){Ok(v)=>*v.as_bytes(),Err(_)=>return ResultKind::Unknown});
    #[cfg(target_os="linux")]
    let builder=builder.data_directory(match app.path().app_data_dir(){Ok(p)=>p.join(if topic{"topic-profiles"}else{"profiles"}).join(&pref.profile),Err(_)=>return ResultKind::Unknown});
    let Ok(view)=builder.build() else{return ResultKind::Unknown;};
    let start=tokio::time::Instant::now();let mut previous=ResultKind::Unknown;let mut stable=0;let mut result=ResultKind::Unknown;
    while start.elapsed()<Duration::from_secs(14){
        tokio::time::sleep(Duration::from_millis(800)).await;
        if !preference(app,&t.key).is_ok_and(|p|p.remember&&p.profile==pref.profile){break;}
        // Use only visible page markers; timeouts or unfamiliar pages remain unknown.
        let reply=if topic{tokio::time::timeout(Duration::from_secs(3),topics::evaluate(&view,&t.id)).await}else{tokio::time::timeout(Duration::from_secs(3),crate::evaluate(&view,"auth",&t.platform)).await};
        let found=reply.ok().and_then(Result::ok).map_or(ResultKind::Unknown,|p|classify(&p,!topic));
        if found==previous{stable+=1;}else{stable=1;previous=found;}
        let safe_delay=!matches!(found,ResultKind::Login|ResultKind::Verification)||start.elapsed()>=Duration::from_secs(4);
        if found!=ResultKind::Unknown&&stable>=2&&safe_delay{result=found;break;}
    }
    let _=view.destroy();result
}
fn same_check(current:&Preference,original:&Preference)->bool{current.remember&&current.profile==original.profile&&current.status=="checking"&&current.checked_at==original.checked_at}
fn apply_check(app:&AppHandle,t:&Target,pref:&Preference,result:ResultKind){
    if !preference(app,&t.key).is_ok_and(|p|same_check(&p,pref)){return;}
    let (status,message)=match result{
        ResultKind::Valid=>("valid","官方后台已确认登录有效"),
        ResultKind::Available=>("available","公开榜单可访问；无法据此确认是否已登录"),
        ResultKind::Login=>("needs_login","平台要求重新登录；上次登录可能已失效"),
        ResultKind::Verification=>("verification_required","平台要求手动完成验证"),
        ResultKind::Unknown=>("unknown","暂时无法确认登录状态，可能是网络或页面变化；未判定为过期"),
    };
    mark(app,&t.key,status,message);
    if matches!(result,ResultKind::Login|ResultKind::Verification){if let Ok(mut notices)=app.state::<SessionState>().notices.lock(){notices.retain(|n|n.target_key!=t.key);notices.push(Notice{id:uuid::Uuid::new_v4().to_string(),target_key:t.key.clone(),source_id:t.id.clone(),platform:t.label.clone(),kind:if result==ResultKind::Login{"login"}else{"verification"}.into(),purpose:"session",expires_at_ms:Utc::now().timestamp_millis()+60000,message:message.into()});}}
}
pub fn startup(app:AppHandle){tauri::async_runtime::spawn(async move{
    app.state::<SessionState>().checking.store(true,Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(600)).await;
    if let Ok(targets)=targets(&app){for t in targets{
        let Ok(pref)=preference(&app,&t.key)else{continue;};if !pref.remember{continue;}
        mark(&app,&t.key,"checking","启动时正在后台检查登录状态");
        let Ok(check_pref)=preference(&app,&t.key)else{continue;};
        let result=probe(&app,&t,&check_pref).await;apply_check(&app,&t,&check_pref,result);
    }}
    app.state::<SessionState>().checking.store(false,Ordering::SeqCst);
});}
pub fn state(app:&AppHandle)->Result<Value,String>{
    let state=app.state::<SessionState>();let db=state.db()?;let mut entries=Vec::new();for t in targets(app)?{entries.push(json!({"target":t,"preference":read(&db,&t.key)?}));}
    let notices={let mut notices=state.notices.lock().map_err(|_|"登录提示不可用")?;notices.retain(|n|n.expires_at_ms>Utc::now().timestamp_millis());notices.clone()};
    Ok(json!({"checking":state.checking.load(Ordering::SeqCst),"entries":entries,"login_notices":notices}))
}
#[tauri::command]
pub fn dismiss_session_login(app:AppHandle,window:WebviewWindow,notice_id:String)->Result<(),String>{local(&window)?;app.state::<SessionState>().notices.lock().map_err(|_|"登录提示不可用")?.retain(|n|n.id!=notice_id);Ok(())}
#[tauri::command]
pub async fn login_session_source(app:AppHandle,window:WebviewWindow,notice_id:String)->Result<(),String>{
    local(&window)?;let notice=app.state::<SessionState>().notices.lock().map_err(|_|"登录提示不可用")?.iter().find(|n|n.id==notice_id&&n.expires_at_ms>Utc::now().timestamp_millis()).cloned().ok_or("登录提示已收起，请在账号或话题来源中管理登录。")?;
    let t=target(&app,&notice.target_key)?;
    if t.kind=="account"{crate::connect_platform(app.clone(),window,t.id).await?;}else{topics::begin_login(app.clone(),t.id)?;}
    app.state::<SessionState>().notices.lock().map_err(|_|"登录提示不可用")?.retain(|n|n.id!=notice_id);Ok(())
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn every_enabled_topic_source_has_a_distinct_stable_profile(){
        let profiles:Vec<_>=topics::sources().into_iter().filter(|s|s.enabled).map(|s|{let p=topic_profile(s.id).unwrap();assert_eq!(p,topic_profile(s.id).unwrap());p}).collect();
        assert_eq!(profiles.len(),profiles.iter().collect::<std::collections::HashSet<_>>().len());
        assert_eq!(topic_profile("bilibili").unwrap(),uuid::Uuid::from_bytes(*b"CreatorTopicBL01").to_string());
        assert!(topic_profile("unknown").is_err());
    }
    #[test]fn persistence_and_opt_out_do_not_revive_the_old_profile(){
        let path=std::env::temp_dir().join(format!("creator-session-test-{}.sqlite3",uuid::Uuid::new_v4()));
        {let db=Connection::open(&path).unwrap();init_db(&db).unwrap();ensure(&db,"account:a","43726561-746f-7244-6573-6b5848533031",false).unwrap();update(&db,"account:a",true).unwrap();}
        {let db=Connection::open(&path).unwrap();let saved=read(&db,"account:a").unwrap();assert!(saved.remember);let off=update(&db,"account:a",false).unwrap();assert!(!off.remember);assert_ne!(off.profile,saved.profile);let on=update(&db,"account:a",true).unwrap();assert_eq!(on.profile,off.profile);assert_ne!(on.profile,saved.profile);}
        std::fs::remove_file(path).unwrap();
    }
    #[test]fn defaults_do_not_overwrite_explicit_choices_and_profiles_stay_separate(){
        let db=Connection::open_in_memory().unwrap();init_db(&db).unwrap();ensure(&db,"account:a","a",true).unwrap();ensure(&db,"topic:douyin","b",false).unwrap();update(&db,"account:a",false).unwrap();ensure(&db,"account:a","a",true).unwrap();assert!(!read(&db,"account:a").unwrap().remember);assert_ne!(read(&db,"account:a").unwrap().profile,read(&db,"topic:douyin").unwrap().profile);assert!(update(&db,"missing",true).is_err());
    }
    #[test]fn an_old_startup_check_cannot_overwrite_a_new_manual_login(){
        let db=Connection::open_in_memory().unwrap();init_db(&db).unwrap();ensure(&db,"account:a","profile-a",true).unwrap();
        db.execute("UPDATE session_preferences SET status='checking',checked_at='check-start'",[]).unwrap();let check=read(&db,"account:a").unwrap();assert!(same_check(&check,&check));
        db.execute("UPDATE session_preferences SET status='valid',checked_at='manual-login-finished'",[]).unwrap();assert!(!same_check(&read(&db,"account:a").unwrap(),&check));
        assert!(!same_check(&update(&db,"account:a",false).unwrap(),&check));
    }
    #[test]fn public_access_and_network_failures_are_not_authenticated_or_expired(){
        assert_eq!(classify(&json!({"status":"ready"}),false),ResultKind::Available);
        for payload in [json!({"status":"loading"}),json!({"status":"wrong_origin"}),json!({})]{assert_eq!(classify(&payload,true),ResultKind::Unknown);}
        assert_eq!(classify(&json!({"status":"authenticated"}),true),ResultKind::Valid);assert_eq!(classify(&json!({"status":"needs_login"}),true),ResultKind::Login);
    }
}
