use crate::{local, Job};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use std::{path::PathBuf,sync::{atomic::{AtomicBool,Ordering},Arc,Mutex},time::Duration};
use tauri::{AppHandle,Manager,WebviewUrl,WebviewWindow,WebviewWindowBuilder};

const CAPTURE:&str=include_str!("../../native-ui/capture-topics.js");
#[derive(Clone,Serialize)]
pub struct Source {pub id:&'static str,pub name:&'static str,pub board:&'static str,pub kind:&'static str,pub url:&'static str,pub enabled:bool,pub note:&'static str}
pub fn sources()->Vec<Source>{vec![
    Source{id:"douyin",name:"抖音",board:"抖音热榜",kind:"topic",url:"https://www.douyin.com/hot",enabled:true,note:"官方公开榜单；已完成本机原生应用采集验证"},
    Source{id:"bilibili",name:"B站",board:"全站排行榜",kind:"video",url:"https://www.bilibili.com/v/popular/rank/all",enabled:true,note:"热门视频榜，不等同于话题热搜；原页数值不冒充热度"},
    Source{id:"xiaohongshu",name:"小红书",board:"话题榜",kind:"topic",url:"",enabled:false,note:"尚未验证稳定的官方网页榜单来源"},
    Source{id:"weibo",name:"微博",board:"热搜榜",kind:"topic",url:"https://s.weibo.com/top/summary",enabled:true,note:"官方热搜榜"},
    Source{id:"baidu",name:"百度",board:"热搜榜",kind:"topic",url:"https://top.baidu.com/board?tab=realtime",enabled:true,note:"官方实时热搜榜，保留热搜指数"},
    Source{id:"kuaishou",name:"快手",board:"短视频热榜 · 当前页",kind:"topic",url:"https://www.kuaishou.com/brilliant",enabled:true,note:"官方短视频热榜当前展示页，保留原排名；未采集轮播全量"},
    Source{id:"zhihu",name:"知乎",board:"热榜",kind:"topic",url:"",enabled:false,note:"需登录；榜单字段待验证"},
]}
fn source(id:&str)->Result<Source,String>{sources().into_iter().find(|s|s.id==id&&s.enabled).ok_or_else(||"该平台的话题来源尚未接入。".into())}
pub(crate) fn allowed_navigation(id:&str,url:&tauri::Url)->bool{
    if url.scheme()!="https"||!url.username().is_empty()||url.password().is_some()||url.port().is_some(){return false;}
    match id{
        "douyin"=>url.host_str()==Some("www.douyin.com"),
        "bilibili"=>url.host_str()==Some("www.bilibili.com"),
        "baidu"=>url.host_str()==Some("top.baidu.com"),
        "kuaishou"=>url.host_str()==Some("www.kuaishou.com"),
        "weibo"=>matches!(url.host_str(),Some("s.weibo.com"|"passport.weibo.com"|"login.sina.com.cn"|"weibo.com"|"www.weibo.com")),
        _=>false,
    }
}

#[derive(Clone,Serialize)]
struct LoginNotice{id:String,source_id:String,platform:String,kind:String,expires_at_ms:i64}

pub struct TopicsState{path:PathBuf,running:Arc<AtomicBool>,cancel:AtomicBool,job:Mutex<Job>,login_notices:Mutex<Vec<LoginNotice>>,active_source:Mutex<Option<String>>}
impl TopicsState{
    pub fn new(path:PathBuf)->Result<Self,rusqlite::Error>{
        init_db(&Connection::open(&path)?)?;
        Ok(Self{path,running:Arc::new(AtomicBool::new(false)),cancel:AtomicBool::new(false),login_notices:Mutex::new(Vec::new()),active_source:Mutex::new(None),job:Mutex::new(Job{status:"idle".into(),message:"点击刷新话题，后台读取所选官方榜单。".into(),..Job::default()})})
    }
    fn db(&self)->Result<Connection,String>{Connection::open(&self.path).map_err(|e|e.to_string())}
    fn job(&self,status:&str,message:&str,step:usize,total:usize,progress:u8){if let Ok(mut job)=self.job.lock(){*job=Job{status:status.into(),message:message.into(),step,total,progress,updated_at:Utc::now().to_rfc3339()};}}
}

fn init_db(db:&Connection)->rusqlite::Result<()>{db.execute_batch("CREATE TABLE IF NOT EXISTS topic_runs(id INTEGER PRIMARY KEY,source_id TEXT NOT NULL,captured_at TEXT NOT NULL,status TEXT NOT NULL,message TEXT NOT NULL,payload TEXT); CREATE INDEX IF NOT EXISTS topic_runs_source ON topic_runs(source_id,id);")}
fn record_run(db:&Connection,id:&str,status:&str,message:&str,payload:Option<&str>)->rusqlite::Result<usize>{db.execute("INSERT INTO topic_runs(source_id,captured_at,status,message,payload) VALUES(?1,?2,?3,?4,?5)",params![id,Utc::now().to_rfc3339(),status,message,payload])}
fn board_state(db:&Connection,source:Source)->Result<Value,String>{
    let latest:Option<(String,String,String)>=db.query_row("SELECT captured_at,status,message FROM topic_runs WHERE source_id=?1 ORDER BY id DESC LIMIT 1",[source.id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|e|e.to_string())?;
    let raw:Option<String>=db.query_row("SELECT payload FROM topic_runs WHERE source_id=?1 AND status='success' ORDER BY id DESC LIMIT 1",[source.id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let data=raw.map(|raw|serde_json::from_str::<Value>(&raw)).transpose().map_err(|e|e.to_string())?;
    Ok(json!({"source":source,"last_attempt":latest.map(|(time,status,message)|json!({"captured_at":time,"status":status,"message":message})),"data":data}))
}

#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Topic{title:String,url:String,rank:Option<u32>,pinned:bool,heat_display:Option<String>,heat_value:Option<f64>,heat_precision:Option<String>,metrics_raw:Vec<String>,display_order:usize}
fn valid_link(id:&str,raw:&str)->bool{
    let Ok(url)=tauri::Url::parse(raw) else{return false;};
    if raw.len()>2048||raw.chars().any(char::is_control)||url.scheme()!="https"||!url.username().is_empty()||url.password().is_some()||url.port().is_some(){return false;}
    let segments:Vec<_>=url.path().split('/').filter(|s|!s.is_empty()).collect();
    match id{
        "douyin"=>url.host_str()==Some("www.douyin.com")&&segments.len()>=2&&segments[0]=="hot"&&!segments[1].is_empty()&&segments[1].chars().all(|c|c.is_ascii_digit()),
        "bilibili"=>url.host_str()==Some("www.bilibili.com")&&segments.len()==2&&segments[0]=="video"&&segments[1].starts_with("BV")&&segments[1].len()>2&&segments[1].chars().all(|c|c.is_ascii_alphanumeric()),
        "weibo"=>url.host_str()==Some("s.weibo.com")&&url.path()=="/weibo"&&url.query_pairs().any(|(k,v)|k=="q"&&!v.trim().is_empty())&&url.query_pairs().all(|(k,_)|matches!(k.as_ref(),"q"|"t"|"band_rank"|"Refer")),
        "baidu"=>url.host_str()==Some("www.baidu.com")&&url.path()=="/s"&&url.query_pairs().any(|(k,v)|k=="wd"&&!v.trim().is_empty())&&url.query_pairs().all(|(k,_)|matches!(k.as_ref(),"wd"|"sa"|"rsv_dl")),
        "kuaishou"=>url.host_str()==Some("www.kuaishou.com")&&segments.len()==2&&segments[0]=="short-video"&&!segments[1].is_empty()&&url.query().is_none()&&url.fragment().is_none(),
        _=>false,
    }
}
fn validate(id:&str,payload:&Value)->Result<Vec<Topic>,String>{
    if payload["status"]!="ready"||payload["source_id"]!=id||payload["source_kind"]!="official_page_dom"{return Err("榜单来源格式无法确认。".into());}
    let rows:Vec<Topic>=serde_json::from_value(payload["rows"].clone()).map_err(|_|"榜单字段格式无法确认。")?;
    if rows.is_empty()||rows.len()>100{return Err("榜单未读取到可确认的条目。".into());}
    let mut seen=std::collections::HashSet::new();
    for row in &rows{
        if row.title.trim().is_empty()||row.title.chars().count()>300||!valid_link(id,&row.url)||!seen.insert(&row.url)||row.rank.is_some_and(|n|n==0||n>1000)||row.heat_value.is_some_and(|n|!n.is_finite()||n<0.0)||row.metrics_raw.len()>3||row.metrics_raw.iter().any(|s|s.len()>100){return Err("榜单包含无法确认的标题、链接或数值。".into());}
    }
    Ok(rows)
}
fn browser(app:&AppHandle,source:&Source)->Result<WebviewWindow,String>{
    let label=format!("topics-{}",source.id);
    if let Some(view)=app.get_webview_window(&label){return Ok(view);}
    let preference=crate::sessions::preference(app,&format!("topic:{}",source.id))?;
    let id=source.id;
    let builder=WebviewWindowBuilder::new(app,label,WebviewUrl::External(source.url.parse().unwrap()))
        .title(format!("{} · 公开榜单",source.name)).inner_size(1100.0,760.0).visible(false).focused(false).incognito(!preference.remember)
        .on_navigation(move|url|allowed_navigation(id,url));
    // Public topic collection never shares an account browser profile.
    #[cfg(any(target_os="macos",target_os="windows"))]
    let builder=builder.profile_identifier(*uuid::Uuid::parse_str(&preference.profile).map_err(|_|"浏览器档案损坏")?.as_bytes());
    #[cfg(target_os="linux")]
    let builder=builder.data_directory(app.path().app_data_dir().map_err(|e|e.to_string())?.join("topic-profiles").join(&preference.profile));
    let view=builder.build().map_err(|e|e.to_string())?;let hidden=view.clone();
    view.on_window_event(move|event|{if let tauri::WindowEvent::CloseRequested{api,..}=event{api.prevent_close();let _=hidden.hide();}});
    Ok(view)
}
pub(crate) async fn evaluate(view:&WebviewWindow,id:&str)->Result<Value,String>{
    let (tx,rx)=tokio::sync::oneshot::channel();let sender=Mutex::new(Some(tx));
    view.eval_with_callback(CAPTURE.replace("__TOPIC_SOURCE__",id),move|raw|{if let Ok(mut sender)=sender.lock(){if let Some(tx)=sender.take(){let _=tx.send(raw);}}}).map_err(|e|e.to_string())?;
    let raw=tokio::time::timeout(Duration::from_secs(4),rx).await.map_err(|_|"榜单读取超时")?.map_err(|_|"榜单窗口已关闭")?;
    if raw.len()>500_000{return Err("榜单页面返回内容过大。".into());}serde_json::from_str(&raw).map_err(|_|"榜单页面返回格式错误。".into())
}
#[derive(Debug)]
enum CollectError{Login,Verification,Other(String)}
impl From<String> for CollectError{fn from(message:String)->Self{Self::Other(message)}}
impl From<&str> for CollectError{fn from(message:&str)->Self{Self::Other(message.into())}}
impl CollectError{fn message(&self)->String{match self{Self::Login=>"此平台需登录才能收集；可点击底部提示登录，或稍后在来源中处理。".into(),Self::Verification=>"此平台需完成验证才能收集；可点击底部提示打开官方窗口。".into(),Self::Other(message)=>message.clone()}}}
fn push_login_notice(state:&TopicsState,source:&Source,kind:&str){
    if let Ok(mut notices)=state.login_notices.lock(){
        let now=Utc::now().timestamp_millis();notices.retain(|n|n.expires_at_ms>now&&n.source_id!=source.id);
        notices.push(LoginNotice{id:uuid::Uuid::new_v4().to_string(),source_id:source.id.into(),platform:source.name.into(),kind:kind.into(),expires_at_ms:now+60000});
    }
}
async fn collect(app:&AppHandle,source:&Source)->Result<Value,CollectError>{
    let state=app.state::<TopicsState>();let view=browser(app,source)?;let _=view.hide();
    view.navigate(source.url.parse().unwrap()).map_err(|e|e.to_string())?;
    let start=tokio::time::Instant::now();let mut previous=String::new();
    while start.elapsed()<Duration::from_secs(28){
        tokio::time::sleep(Duration::from_millis(800)).await;
        if state.cancel.load(Ordering::SeqCst){return Err("已取消话题刷新。".into());}
        let payload=match evaluate(&view,source.id).await{Ok(v)=>v,Err(_)=>continue};
        match payload["status"].as_str(){
            Some("needs_login")=>return Err(CollectError::Login),
            Some("verification_required")=>return Err(CollectError::Verification),
            Some("ready")=>{
                let rows=validate(source.id,&payload)?;
                let signature=serde_json::to_string(&rows.iter().map(|r|(&r.title,&r.url,r.rank)).collect::<Vec<_>>()).map_err(|e|e.to_string())?;
                if signature==previous{crate::sessions::mark(app,&format!("topic:{}",source.id),"available","公开榜单可访问；无法据此确认是否已登录");return Ok(json!({"source_id":source.id,"source_kind":"official_page_dom","board_url":source.url,"kind":source.kind,"captured_at":Utc::now().to_rfc3339(),"coverage":"current_rendered_board","rows":rows}));}
                previous=signature;
            },_=>{},
        }
    }
    Err("未读取到可确认的榜单；可能仍在加载、受到访问限制或页面结构已变化。已有结果保留。".into())
}
struct Guard(Arc<AtomicBool>);impl Drop for Guard{fn drop(&mut self){self.0.store(false,Ordering::SeqCst);}}
#[tauri::command]
pub async fn refresh_topics(app:AppHandle,window:WebviewWindow,source_ids:Vec<String>)->Result<Value,String>{
    local(&window)?;let mut selected=Vec::new();for id in source_ids{if !selected.iter().any(|s:&Source|s.id==id){selected.push(source(&id)?);}}
    if selected.is_empty(){return Err("请选择至少一个已接入的榜单。".into());}
    let state=app.state::<TopicsState>();if state.running.swap(true,Ordering::SeqCst){return Err("话题正在刷新。".into());}let _guard=Guard(state.running.clone());state.cancel.store(false,Ordering::SeqCst);
    let mut failed=Vec::new();let mut saved=0;let mut deferred=0;let total=selected.len();
    for (index,source) in selected.iter().enumerate(){
        if state.cancel.load(Ordering::SeqCst){state.job("cancelled","话题刷新已取消，已有结果保留。",index,total,(index*100/total) as u8);return Err("已取消话题刷新。".into());}
        state.job("running",&format!("话题 · 正在后台读取{}…",source.board),index,total,((index*90/total)+3) as u8);
        *state.active_source.lock().map_err(|_|"话题任务状态不可用")?=Some(source.id.into());
        let result=collect(&app,source).await;
        *state.active_source.lock().map_err(|_|"话题任务状态不可用")?=None;
        if state.cancel.load(Ordering::SeqCst){state.job("cancelled","话题刷新已取消，已有结果保留。",index,total,(index*100/total) as u8);return Err("已取消话题刷新。".into());}
        let (status,message,payload)=match result{Ok(v)=>{saved+=1;if let Ok(mut notices)=state.login_notices.lock(){notices.retain(|n|n.source_id!=source.id);}("success",format!("已读取 {} 条",v["rows"].as_array().map_or(0,|a|a.len())),Some(v.to_string()))},Err(error)=>{match &error{CollectError::Login=>{deferred+=1;push_login_notice(&state,source,"login");},CollectError::Verification=>{deferred+=1;push_login_notice(&state,source,"verification");},_=>{}}
            let message=error.message();failed.push(format!("{}：{}",source.name,message));("error",message,None)}};
        let db=match state.db(){Ok(db)=>db,Err(error)=>{state.job("error","话题数据库无法打开，已有结果保留。",index,total,(index*100/total) as u8);return Err(error);}};
        if let Err(error)=record_run(&db,source.id,status,&message,payload.as_deref()){state.job("error","话题结果无法保存，已有记录保留。",index,total,(index*100/total) as u8);return Err(error.to_string());}
    }
    let status=if saved==0&&deferred<total{"error"}else if failed.is_empty(){"success"}else{"partial"};
    let message=if failed.is_empty(){format!("话题刷新完成，已更新 {saved} 个官方榜单。")}else{format!("已更新 {saved} 个榜单；{}",failed.join("；"))};
    state.job(status,&message,total,total,if status!="error"{100}else{0});
    Ok(json!({"updated":saved,"errors":failed}))
}
#[tauri::command]
pub fn cancel_topics(app:AppHandle,window:WebviewWindow)->Result<(),String>{local(&window)?;app.state::<TopicsState>().cancel.store(true,Ordering::SeqCst);Ok(())}
#[tauri::command]
pub async fn open_topic_source(app:AppHandle,window:WebviewWindow,source_id:String)->Result<(),String>{
    local(&window)?;if app.state::<TopicsState>().active_source.lock().map_err(|_|"话题状态不可用")?.as_deref()==Some(source_id.as_str()){return Err("此平台正在读取，请稍后再打开登录窗口。".into());}
    let view=browser(&app,&source(&source_id)?)?;view.show().map_err(|e|e.to_string())?;view.set_focus().map_err(|e|e.to_string())
}
pub fn state(app:&AppHandle)->Result<Value,String>{
    let state=app.state::<TopicsState>();let db=state.db()?;let mut boards=Vec::new();
    for source in sources(){boards.push(board_state(&db,source)?);}
    let notices={let mut notices=state.login_notices.lock().map_err(|_|"登录提示不可用")?;notices.retain(|n|n.expires_at_ms>Utc::now().timestamp_millis());notices.clone()};
    Ok(json!({"boards":boards,"login_notices":notices,"job":state.job.lock().map_err(|_|"话题状态不可用")?.clone(),"running":state.running.load(Ordering::SeqCst)}))
}
#[tauri::command]
pub fn dismiss_topic_login(app:AppHandle,window:WebviewWindow,notice_id:String)->Result<(),String>{
    local(&window)?;app.state::<TopicsState>().login_notices.lock().map_err(|_|"登录提示不可用")?.retain(|n|n.id!=notice_id);Ok(())
}
#[tauri::command]
pub async fn login_topic_source(app:AppHandle,window:WebviewWindow,notice_id:String)->Result<(),String>{
    local(&window)?;
    let state=app.state::<TopicsState>();
    let notice=state.login_notices.lock().map_err(|_|"登录提示不可用")?.iter().find(|n|n.id==notice_id&&n.expires_at_ms>Utc::now().timestamp_millis()).cloned().ok_or("登录提示已过期，请在话题页点击打开来源。")?;
    if state.active_source.lock().map_err(|_|"话题状态不可用")?.as_deref()==Some(notice.source_id.as_str()){return Err("此平台正在读取，请稍后再打开来源。".into());}
    begin_login(app.clone(),notice.source_id)?;
    state.login_notices.lock().map_err(|_|"登录提示不可用")?.retain(|n|n.id!=notice_id);
    Ok(())
}
pub fn source_busy(app:&AppHandle,id:&str)->bool{app.state::<TopicsState>().active_source.lock().map(|s|s.as_deref()==Some(id)).unwrap_or(true)}
pub fn begin_login(app:AppHandle,source_id:String)->Result<(),String>{
    if source_busy(&app,&source_id){return Err("此平台正在读取，请稍后再打开登录。".into());}
    let selected=source(&source_id)?;let view=browser(&app,&selected)?;
    view.show().map_err(|e|e.to_string())?;view.set_focus().map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn(async move{
        let mut stable=0;
        let mut last_return=tokio::time::Instant::now()-Duration::from_secs(10);
        for _ in 0..750{
            tokio::time::sleep(Duration::from_millis(1200)).await;
            if !view.is_visible().unwrap_or(false){return;}
            if selected.id=="weibo"&&last_return.elapsed()>Duration::from_secs(5)&&view.url().ok().is_some_and(|u|allowed_navigation("weibo",&u)&&matches!(u.host_str(),Some("weibo.com"|"www.weibo.com"))&&(u.path()=="/"||u.path().starts_with("/u/"))){
                let _=view.navigate(selected.url.parse().unwrap());last_return=tokio::time::Instant::now();stable=0;continue;
            }
            let ready=evaluate(&view,selected.id).await.ok().is_some_and(|payload|validate(selected.id,&payload).is_ok());
            if ready{stable+=1;}else{stable=0;}
            if stable>=2{
                // Wait for an unrelated platform refresh to finish before saving this platform.
                if app.state::<TopicsState>().running.load(Ordering::SeqCst){continue;}
                if let Some(main)=app.get_webview_window("main"){
                    let result=refresh_topics(app.clone(),main,vec![selected.id.to_string()]).await;
                    if result.as_ref().err().is_some_and(|error|error=="话题正在刷新。"){continue;}
                }
                let _=view.hide();
                return;
            }
        }
    });
    Ok(())
}
#[tauri::command]
pub fn open_topic(app:AppHandle,window:WebviewWindow,source_id:String,url:String)->Result<(),String>{
    local(&window)?;source(&source_id)?;if !valid_link(&source_id,&url){return Err("只允许打开榜单提供的官方 HTTPS 话题或内容链接。".into());}
    let db=app.state::<TopicsState>().db()?;
    let raw:Option<String>=db.query_row("SELECT payload FROM topic_runs WHERE source_id=?1 AND status='success' ORDER BY id DESC LIMIT 1",[source_id],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let payload:Value=serde_json::from_str(&raw.ok_or("尚无可确认的榜单来源。")?).map_err(|e|e.to_string())?;
    if !payload["rows"].as_array().is_some_and(|rows|rows.iter().any(|r|r["url"].as_str()==Some(&url))){return Err("此链接不在当前已保存的真实榜单中，请刷新后重试。".into());}
    launch_url(&url)
}
fn launch_url(url:&str)->Result<(),String>{
    #[cfg(target_os="macos")]
    let result=std::process::Command::new("/usr/bin/open").arg("--").arg(url).spawn();
    #[cfg(target_os="windows")]
    let result=std::process::Command::new("rundll32.exe").arg("url.dll,FileProtocolHandler").arg(url).spawn();
    #[cfg(target_os="linux")]
    let result=std::process::Command::new("xdg-open").arg(url).spawn();
    result.map(|_|()).map_err(|e|format!("无法打开默认浏览器：{e}"))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn only_official_topic_links_are_openable(){
        assert!(valid_link("douyin","https://www.douyin.com/hot/123/%E8%AF%9D%E9%A2%98"));
        assert!(valid_link("bilibili","https://www.bilibili.com/video/BV1eTkxzQEo7"));
        for url in ["javascript:alert(1)","file:///tmp/private","http://www.douyin.com/hot/123","https://www.douyin.com.evil.test/hot/123","https://user:pass@www.douyin.com/hot/123","https://www.douyin.com/user/123","https://www.douyin.com:444/hot/123"]{assert!(!valid_link("douyin",url));}
        assert!(!valid_link("bilibili","https://www.douyin.com/hot/123"));
        assert!(valid_link("weibo","https://s.weibo.com/weibo?q=%23test%23&t=31&band_rank=1&Refer=top"));
        assert!(valid_link("baidu","https://www.baidu.com/s?wd=test&sa=fyb_news&rsv_dl=fyb_news"));
        assert!(valid_link("kuaishou","https://www.kuaishou.com/short-video/%E8%AF%9D%E9%A2%98"));
        for url in ["https://www.kuaishou.com/profile/123","https://www.kuaishou.com/short-video/test?url=https://evil.test","https://www.kuaishou.com.evil.test/short-video/test"]{assert!(!valid_link("kuaishou",url));}
        for url in ["https://s.weibo.com/weibo?q=", "https://s.weibo.com/weibo?q=test&url=https://evil.test", "https://s.weibo.com.evil.test/weibo?q=test", "https://s.weibo.com/other?q=test"]{assert!(!valid_link("weibo",url));}
        for url in ["https://www.baidu.com/s?wd=", "https://www.baidu.com/link?wd=test", "https://www.baidu.com/s?wd=test&url=https://evil.test", "https://www.baidu.com.evil.test/s?wd=test"]{assert!(!valid_link("baidu",url));}
    }
    #[test]fn topic_navigation_is_limited_to_source_and_official_login_hosts(){
        for id in ["douyin","bilibili","weibo","baidu","kuaishou"]{assert!(allowed_navigation(id,&source(id).unwrap().url.parse().unwrap()));}
        assert!(allowed_navigation("weibo",&"https://passport.weibo.com/login".parse().unwrap()));
        for url in ["https://passport.weibo.com.evil.test/login","http://s.weibo.com/top/summary","https://user@passport.weibo.com/login","https://s.weibo.com:444/top/summary"]{assert!(!allowed_navigation("weibo",&url.parse().unwrap()));}
        assert!(!allowed_navigation("baidu",&"https://www.baidu.com/".parse().unwrap()));
    }
    #[test]fn imported_topics_must_have_confirmed_source_and_safe_unique_links(){
        let row=json!({"title":"真实榜单字段测试","url":"https://www.douyin.com/hot/123/topic","rank":1,"pinned":false,"heat_display":"1万","heat_value":10000,"heat_precision":"rounded_display","metrics_raw":[],"display_order":0});
        let mut payload=json!({"status":"ready","source_id":"douyin","source_kind":"official_page_dom","rows":[row.clone()]});
        assert_eq!(validate("douyin",&payload).unwrap().len(),1);
        assert!(validate("bilibili",&payload).is_err());
        payload["rows"]=json!([row.clone(),row]);assert!(validate("douyin",&payload).is_err());
        payload["rows"]=json!([]);assert!(validate("douyin",&payload).is_err());
    }
    #[test]fn failed_refresh_preserves_the_last_success_and_keeps_sources_separate(){
        let db=Connection::open_in_memory().unwrap();init_db(&db).unwrap();
        let payload=json!({"rows":[{"title":"已有真实结果"}],"captured_at":"original-time"}).to_string();
        record_run(&db,"douyin","success","ok",Some(&payload)).unwrap();
        record_run(&db,"douyin","error","需要验证",None).unwrap();
        let board=board_state(&db,source("douyin").unwrap()).unwrap();
        assert_eq!(board["data"]["captured_at"],"original-time");assert_eq!(board["last_attempt"]["status"],"error");
        assert_eq!(board["last_attempt"]["message"],"需要验证");
        assert!(board_state(&db,source("bilibili").unwrap()).unwrap()["data"].is_null());
    }
    #[test]fn topic_capture_does_not_read_credentials_or_call_network(){for token in ["document.cookie","localStorage","sessionStorage","fetch(","XMLHttpRequest","__TAURI"]{assert!(!CAPTURE.contains(token));}}
}
