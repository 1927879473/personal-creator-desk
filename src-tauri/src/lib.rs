mod restore;
mod export;
mod accounts;
mod adapters;
mod topics;
mod sessions;
use accounts::Account;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::{atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering}, Arc, Mutex}, time::Duration};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[cfg(test)]
const CREATOR: &str = "https://creator.xiaohongshu.com/new/home";
const CAPTURE: &str = include_str!("../../native-ui/capture.js");
const BILIBILI_FRAME_BRIDGE: &str = include_str!("../../native-ui/bilibili-frame-bridge.js");
const PLATFORM_CAPTURE: &str = include_str!("../../native-ui/capture-platform.js");
const CONTENT_CAPTURE: &str = include_str!("../../native-ui/capture-content.js");

#[derive(Clone, Serialize, Default)]
struct Job {
    status: String,
    message: String,
    step: usize,
    total: usize,
    progress: u8,
    updated_at: String,
}

struct AppState {
    path: PathBuf,
    running: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
    job: Mutex<Job>,
    authenticated: AtomicBool,
    login_generation: AtomicU64,
    active_account: Mutex<String>,
    retry_id: AtomicU64, revision: AtomicU64,
    pending_accounts: Mutex<Vec<String>>,
    batch_total: AtomicUsize,
    batch_completed: AtomicUsize,
}

impl AppState {
    fn db(&self) -> Result<Connection, String> {
        Connection::open(&self.path).map_err(|e| format!("本地数据库无法打开：{e}"))
    }
    fn set_job(&self, status: &str, message: &str, step: usize) {
        self.set_job_phase(status,message,step,None);
    }
    fn set_job_phase(&self,status:&str,message:&str,step:usize,override_phase:Option<u8>){
        if let Ok(mut job) = self.job.lock() {
            let count = self.batch_total.load(Ordering::SeqCst).max(1);
            let completed = self.batch_completed.load(Ordering::SeqCst);
            let phase = override_phase.unwrap_or_else(||phase_progress(status, step, job.progress));
            let progress = if matches!(status,"success"|"partial") {100} else if matches!(status,"error"|"cancelled") {job.progress} else {((completed*100+phase as usize)/count).min(99) as u8};
            *job = Job { status: status.into(), message: message.into(), step: completed*3+step.min(3), total: count*3, progress, updated_at: Utc::now().to_rfc3339() };
        }
    }
}

fn phase_progress(status: &str, step: usize, previous: u8) -> u8 {
    match status {
        "success" | "partial" => 100,
        "waiting_login" | "idle" => 0,
        "cancelled" | "error" => previous,
        _ => match step { 0 => 3, 1 => 10, 2 => 38, 3 => 67, _ => 96 },
    }
}

fn local(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("官方网站窗口不能调用本地管理接口。".into()); }
    Ok(())
}

#[cfg(test)]
fn official(url: &tauri::Url) -> bool {
    adapters::allowed("xiaohongshu",url)
}

fn browser(app: &AppHandle) -> Result<WebviewWindow, String> {
    let state=app.state::<AppState>();
    let id=state.active_account.lock().map_err(|_|"账号状态不可用")?.clone();
    let account=accounts::find(&state.db()?,&id)?;
    browser_for(app,&account)
}
fn browser_for(app:&AppHandle,account:&Account)->Result<WebviewWindow,String>{
    let preference=sessions::preference(app,&format!("account:{}",account.id))?;
    let home=adapters::home(&account.platform).ok_or("此平台尚未实现采集适配器。")?;
    let platform=account.platform.clone();
    let platform_name=accounts::platforms().into_iter().find(|p|p.id==account.platform).map(|p|p.name).unwrap_or("官方后台");
    let label=format!("browser-{}",account.id);
    if let Some(view) = app.get_webview_window(&label) { return Ok(view); }
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(home.parse().unwrap()))
        .title(format!("{} · {}官方登录",account.name,platform_name))
        .inner_size(1120.0, 780.0)
        .min_inner_size(850.0, 620.0)
        .visible(false)
        .focused(false)
        .incognito(!preference.remember)
        .on_navigation(move |url|{
            let allowed=adapters::allowed(&platform,url);
            if !allowed {eprintln!("official navigation blocked: platform={} host={}",platform,url.host_str().unwrap_or("unknown"));}
            allowed
        });
    let builder = if account.platform=="bilibili" {
        let capture=PLATFORM_CAPTURE.replace("__CAPTURE_PLATFORM__","bilibili").replace("const platform='bilibili',kind='__CAPTURE_KIND__';","const platform='bilibili';");
        builder.initialization_script_for_all_frames(BILIBILI_FRAME_BRIDGE.replace("/*__BILIBILI_CAPTURE__*/",&format!("return {};",capture)))
    } else {builder};
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder.profile_identifier(*uuid::Uuid::parse_str(&preference.profile).map_err(|_|"浏览器档案损坏")?.as_bytes());
    #[cfg(target_os="linux")]
    let builder = builder.data_directory(app.path().app_data_dir().map_err(|e|e.to_string())?.join("profiles").join(&preference.profile));
    let view = builder.build().map_err(|e| format!("无法创建登录浏览器：{e}"))?;
    let hidden_view = view.clone();
    let handle = app.clone();
    let is_bilibili=account.platform=="bilibili";
    view.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = hidden_view.hide();
            let state = handle.state::<AppState>();
            if state.job.lock().is_ok_and(|j|continue_login_on_close(is_bilibili,&j.status)) {
                state.set_job("waiting_login","登录窗口已收起，仍在后台检查 B站登录；可点击取消停止。",0);
                return;
            }
            state.login_generation.fetch_add(1, Ordering::SeqCst);
            if !state.running.load(Ordering::SeqCst) {
                state.set_job("idle", "登录窗口已收起。需要时可再次连接。", 0);
            }
        }
    });
    Ok(view)
}

fn continue_login_on_close(is_bilibili:bool,status:&str)->bool {
    is_bilibili && status=="waiting_login"
}

#[tauri::command]
async fn connect_platform(app: AppHandle, window: WebviewWindow, account_id: String) -> Result<(), String> {
    local(&window)?;
    if app.state::<AppState>().running.load(Ordering::SeqCst) { return Err("正在后台刷新。".into()); }
    let state=app.state::<AppState>();
    if state.job.lock().map_err(|_|"任务状态不可用")?.status=="waiting_login" { return Err("请先完成或取消当前登录。".into()); }
    accounts::find(&state.db()?,&account_id)?;
    *state.active_account.lock().map_err(|_|"账号状态不可用")?=account_id.clone();
    state.retry_id.store(0,Ordering::SeqCst);
    *state.pending_accounts.lock().map_err(|_|"任务状态不可用")?=vec![account_id];
    state.batch_total.store(1,Ordering::SeqCst);state.batch_completed.store(0,Ordering::SeqCst);
    let view = browser(&app)?;
    if accounts::find(&state.db()?,&state.active_account.lock().map_err(|_|"账号状态不可用")?.clone())?.platform=="bilibili" {
        view.navigate(adapters::home("bilibili").unwrap().parse().unwrap()).map_err(|e|e.to_string())?;
    }
    view.show().map_err(|e| e.to_string())?;
    view.set_focus().map_err(|e| e.to_string())?;
    app.state::<AppState>().set_job("waiting_login", "请在官方窗口登录，成功后将自动收起并在后台同步。", 0);
    watch_login(app.clone());
    Ok(())
}

fn watch_login(app: AppHandle) {
    let generation = app.state::<AppState>().login_generation.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        let mut stable = 0;
        let mut returned=false;
        let mut last_diagnostic=String::new();
        for attempt in 0..900 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            let state = app.state::<AppState>();
            if state.login_generation.load(Ordering::SeqCst) != generation { return; }
            if state.running.load(Ordering::SeqCst) { continue; }
            let Ok(view) = browser(&app) else { return; };
            let id=state.active_account.lock().map(|id|id.clone()).unwrap_or_default();
            let Ok(account)=state.db().and_then(|db|accounts::find(&db,&id)) else {return;};
            if !view.is_visible().unwrap_or(false) && account.platform!="bilibili" {return;}
            // Check login in the same browser profile without navigating away from the QR page.
            // This leaves the QR page intact and never reads session material.
            #[cfg(any(target_os="macos",target_os="windows"))]
            if account.platform=="bilibili" && attempt%10==0 && view.url().is_ok_and(|u|u.host_str()==Some("passport.bilibili.com")) {
                if bili_login_probe(&app,&view,generation).await {
                    if state.login_generation.load(Ordering::SeqCst)!=generation{return;}
                    state.set_job("waiting_login","B站登录已生效，正在返回创作中心…",0);
                    let _=view.navigate(adapters::home("bilibili").unwrap().parse().unwrap());
                    continue;
                }
            }
            if !returned {
                if let Ok(current)=view.url() {
                    if let Some(url)=adapters::login_return(&account.platform,&current) {
                        returned=true;stable=0;
                        state.set_job("waiting_login","正在返回 B站创作中心确认登录…",0);
                        let _=view.navigate(url.parse().unwrap());continue;
                    }
                }
            }
            let result = evaluate(&view, "auth", &account.platform).await;
            if state.login_generation.load(Ordering::SeqCst) != generation { return; }
            let status=result.as_ref().ok().and_then(|v|v["status"].as_str()).unwrap_or("unavailable");
            let host=view.url().ok().and_then(|u|u.host_str().map(str::to_owned)).unwrap_or_default();
            let diagnostic=format!("{} {} {}",account.platform,host,status);
            if diagnostic!=last_diagnostic {eprintln!("official login state: {}",diagnostic);last_diagnostic=diagnostic;}
            if account.platform=="bilibili" && attempt==24 {
                state.set_job("waiting_login","扫码后请在手机确认；已确认仍未跳转，可返回应用点击“检查登录”。",0);
            }
            if result.as_ref().ok().and_then(|v| v["status"].as_str()) == Some("authenticated") { stable += 1; }
            else { stable = 0; }
            if stable >= 2 {
                state.authenticated.store(true, Ordering::SeqCst);
                sessions::mark(&app,&format!("account:{}",account.id),"valid","官方后台已确认登录有效");
                state.login_generation.fetch_add(1, Ordering::SeqCst);
                let _ = view.hide();
                if let Some(main) = app.get_webview_window("main") { let _ = main.show(); let _ = main.set_focus(); }
                state.set_job("running", "登录成功，官方窗口已收起，开始后台同步…", 0);
                let pending=state.pending_accounts.lock().map(|v|v.clone()).unwrap_or_default();
                let _ = run_refresh(app.clone(),pending,state.retry_id.load(Ordering::SeqCst)).await;
                return;
            }
        }
        app.state::<AppState>().set_job("idle", "登录等待已结束。可再次点击连接。", 0);
    });
}

#[cfg(target_os="windows")]
async fn bili_login_probe(app:&AppHandle,view:&WebviewWindow,generation:u64)->bool {
    let Some(id)=view.label().strip_prefix("browser-") else{return false};
    let Ok(pref)=sessions::preference(app,&format!("account:{id}")) else{return false};
    let Ok(profile)=uuid::Uuid::parse_str(&pref.profile) else{return false};
    let url=adapters::home("bilibili").unwrap().parse().unwrap();
    let Ok(probe)=WebviewWindowBuilder::new(app,format!("login-probe-{generation}"),WebviewUrl::External(url))
        .visible(false).focused(false).incognito(!pref.remember)
        .profile_identifier(*profile.as_bytes())
        .on_navigation(|url|adapters::allowed("bilibili",url)).build() else{return false};
    confirm_bili_probe(app,probe,generation).await
}

#[cfg(target_os="macos")]
async fn bili_login_probe(app:&AppHandle,view:&WebviewWindow,generation:u64)->bool {
    let (tx,rx)=tokio::sync::oneshot::channel();let handle=app.clone();
    if view.with_webview(move |native|{
        // with_webview runs on the UI thread. The handle is borrowed only for
        // this call; configuration() retains a configuration sharing its store.
        let webview=unsafe{&*(native.inner() as *const objc2_web_kit::WKWebView)};
        let config=unsafe{webview.configuration()};
        let result=WebviewWindowBuilder::new(&handle,format!("login-probe-{generation}"),WebviewUrl::External(adapters::home("bilibili").unwrap().parse().unwrap()))
            .with_webview_configuration(config).visible(false).focused(false)
            .on_navigation(|url|adapters::allowed("bilibili",url)).build();
        if let Err(Ok(orphan))=tx.send(result){let _=orphan.destroy();}
    }).is_err(){return false;}
    let Ok(Ok(Ok(probe)))=tokio::time::timeout(Duration::from_secs(3),rx).await else{return false;};
    confirm_bili_probe(app,probe,generation).await
}

#[cfg(any(target_os="macos",target_os="windows"))]
async fn confirm_bili_probe(app:&AppHandle,probe:WebviewWindow,generation:u64)->bool{
    let mut confirmed=false;
    for _ in 0..5 {
        tokio::time::sleep(Duration::from_millis(600)).await;
        if app.state::<AppState>().login_generation.load(Ordering::SeqCst)!=generation {break;}
        if let Ok(payload)=evaluate(&probe,"auth","bilibili").await {
            if payload["status"]=="authenticated" {confirmed=true;break;}
            if payload["status"]=="needs_login" {break;}
        }
    }
    let _=probe.destroy();confirmed
}

#[tauri::command]
async fn check_platform_login(app:AppHandle,window:WebviewWindow)->Result<(),String>{
    local(&window)?;
    let state=app.state::<AppState>();
    if state.running.load(Ordering::SeqCst)||state.job.lock().map_err(|_|"任务状态不可用")?.status!="waiting_login" {return Err("当前没有等待中的账号登录。".into());}
    let id=state.active_account.lock().map_err(|_|"账号状态不可用")?.clone();
    let account=accounts::find(&state.db()?,&id)?;
    let view=browser(&app)?;
    state.login_generation.fetch_add(1,Ordering::SeqCst);
    view.navigate(adapters::home(&account.platform).ok_or("平台尚未实现")?.parse().unwrap()).map_err(|e|e.to_string())?;
    let _=view.show();let _=view.set_focus();
    state.set_job("waiting_login","正在检查官方后台；若未登录，请完成新二维码登录并在手机确认。",0);
    watch_login(app);Ok(())
}

async fn evaluate(view: &WebviewWindow, kind: &str, platform: &str) -> Result<Value, String> {
    evaluate_page(view,kind,platform,0).await
}

async fn evaluate_page(view:&WebviewWindow,kind:&str,platform:&str,advance:i64)->Result<Value,String>{
    let (sender, receiver) = tokio::sync::oneshot::channel::<String>();
    let sender = Arc::new(Mutex::new(Some(sender)));
    let script=if kind=="content"&&matches!(platform,"xiaohongshu"|"douyin") {CONTENT_CAPTURE} else if platform=="xiaohongshu" {CAPTURE} else {PLATFORM_CAPTURE};
    let mut source=script.replace("__CAPTURE_KIND__", kind).replace("__CAPTURE_PLATFORM__", platform);
    if kind=="content" && matches!(platform,"douyin"|"bilibili") {
        let works=include_str!("../../native-ui/capture-works.js");
        source=format!("(result=>{{try{{return ({works})(result)}}catch{{return result}}}})({source})");
    }
    if kind=="notes" || (kind=="content" && platform!="xiaohongshu"){
        let pager=include_str!("../../native-ui/work-pager.js");
        source=format!("(r=>{{try{{return ({pager})(r,{advance})}}catch{{return r}}}})({source})");
    }
    view.eval_with_callback(source, move |result| {
        if let Ok(mut slot) = sender.lock() { if let Some(tx) = slot.take() { let _ = tx.send(result); } }
    }).map_err(|e| e.to_string())?;
    let raw = tokio::time::timeout(Duration::from_secs(6), receiver).await
        .map_err(|_| "后台页面读取超时。".to_string())?.map_err(|_| "后台页面尚未返回读取结果。".to_string())?;
    if raw.len() > 2_000_000 { return Err("页面返回数据超过限制。".into()); }
    serde_json::from_str(&raw).map_err(|_| "页面返回格式无法识别。".into())
}

fn work_key(note:&Value)->Option<String>{
    if let Some(id)=note["platform_note_id"].as_str().filter(|s|!s.is_empty()){return Some(format!("id:{id}"));}
    let title=note["title"].as_str()?;
    let date=note["published_at_raw"].as_str()?;
    if date.is_empty(){return None;}
    // Within one scroll only. Never use these counters for cross-snapshot matching.
    if title.is_empty(){
        let counters:Option<Vec<u64>>=["views","likes","comments","favorites","shares"].iter().map(|k|note[*k]["value"].as_u64()).collect();
        return Some(json!([date,counters?]).to_string());
    }
    Some(json!([title,date]).to_string())
}

fn append_works(first:&mut Value,next:&Value)->bool{
    for key in ["period_raw","publication_filter_start","publication_filter_end","metrics","kind","validation"]{
        if first[key]!=next[key]{return false;}
    }
    let Some(rows)=next["notes"].as_array() else{return false};
    let Some(saved)=first["notes"].as_array() else{return false};
    if rows.is_empty()||first["metrics"]["posts_total"]["value"].as_u64().is_some_and(|n|saved.len()+rows.len()>n as usize){return false;}
    let mut seen=std::collections::HashSet::new();
    for note in saved.iter().chain(rows){
        let Some(key)=work_key(note) else{return false};
        if !seen.insert(key){return false;}
    }
    first["notes"].as_array_mut().unwrap().extend(rows.iter().cloned());
    true
}

// Scrolling lists can retain earlier cards or recycle them. Only merge a
// suffix/prefix overlap; never guess across unrelated lists or duplicate keys.
fn append_scrolled(first:&mut Value,next:&Value)->bool{
    let Some(saved)=first["notes"].as_array() else{return false};
    let Some(rows)=next["notes"].as_array() else{return false};
    let Some(old)=saved.iter().map(work_key).collect::<Option<Vec<_>>>() else{return false};
    let Some(new)=rows.iter().map(work_key).collect::<Option<Vec<_>>>() else{return false};
    let Some(start)=old.iter().position(|id|Some(id)==new.first()) else{return false};
    let overlap=&old[start..];
    if new.len()<=overlap.len()||!new.starts_with(overlap){return false;}
    let mut delta=next.clone();
    delta["notes"]=Value::Array(rows[overlap.len()..].to_vec());
    append_works(first,&delta)
}

fn same_window(saved:&Value,next:&Value)->bool{
    let Some(rows)=next["notes"].as_array() else{return false};
    let Some(existing)=saved["notes"].as_array() else{return false};
    let Some(keys)=rows.iter().map(work_key).collect::<Option<Vec<_>>>() else{return false};
    let Some(old)=existing.iter().map(work_key).collect::<Option<Vec<_>>>() else{return false};
    !keys.is_empty() && old.windows(keys.len()).any(|part|part==keys)
        && saved["metrics"]==next["metrics"] && saved["period_raw"]==next["period_raw"]
}

// Cards can receive counters lazily. Fill gaps only for one-to-one identities
// within the same scroll session, never from an earlier refresh.
fn enrich_work_metrics(page:&mut Value,next:&Value){
    if page["metrics"]!=next["metrics"]||page["period_raw"]!=next["period_raw"]||page["validation"]!=next["validation"]{return;}
    let Some(rows)=next["notes"].as_array() else{return};
    let Some(saved)=page["notes"].as_array_mut() else{return};
    let mut unique=std::collections::HashMap::new();
    for row in rows{
        if let Some(key)=work_key(row){unique.entry(key).and_modify(|v|*v=None).or_insert(Some(row));}
    }
    let mut counts=std::collections::HashMap::new();
    for key in saved.iter().filter_map(work_key){*counts.entry(key).or_insert(0)+=1;}
    for row in saved{
        let Some(key)=work_key(row) else{continue};
        if counts.get(&key)!=Some(&1){continue;}
        let Some(Some(source))=unique.get(&key) else{continue};
        for field in ["views","likes","comments","favorites","shares"]{
            if row[field].is_null()&&source[field]["value"].is_u64(){
                row[field]=source[field].clone();
                if let Some(keys)=row.get_mut("placeholder_fields").and_then(Value::as_array_mut){
                    keys.retain(|k|k!=field);
                }
            }
        }
    }
}

fn scroll_progress(before:&Value,after:&Value)->bool{
    ["top","limit"].iter().any(|&key|after[key].as_u64().unwrap_or(0)>before[key].as_u64().unwrap_or(0))
}

fn work_progress(read:usize,total:u64)->u8{
    if total==0{return 67;}
    67+((read as u128*28/total as u128).min(28) as u8)
}

async fn scroll_douyin(view:&WebviewWindow,state:&AppState,page:&mut Value,step:usize)->Result<(),String>{
    let mut batches=1;
    let mut reason="limit";
    let mut steps=0;
    let mut last_pager=page["pager"].clone();
    'advance: for i in 1..=80{
        if state.cancel.load(Ordering::SeqCst){return Err("已取消刷新。".into());}
        let read=page["notes"].as_array().map_or(0,Vec::len);
        let total=page["metrics"]["posts_total"]["value"].as_u64().unwrap_or(0);
        if read as u64==total&&page["work_scan"]["metadataOnly"].as_u64().unwrap_or(0)==0{reason="count_matched";break;}
        if batches>=50{break;}
        let Ok(clicked)=evaluate_page(view,"content","douyin",-1).await else{reason="timeout";break};
        if matches!(clicked["status"].as_str(),Some("needs_login"|"verification_required")){reason="verification";break;}
        if clicked["advanced"]!=true{reason="missing";break;}
        steps=i;
        state.set_job_phase("running",&format!("抖音 · 已读 {read} / {total} 条作品"),step,Some(work_progress(read,total)));
        let mut last=Value::Null;
        let mut stalled="timeout";
        for _ in 0..12{
            tokio::time::sleep(Duration::from_millis(480)).await;
            if state.cancel.load(Ordering::SeqCst){return Err("已取消刷新。".into());}
            let Ok(next)=evaluate(view,"content","douyin").await else{last=Value::Null;continue};
            if matches!(next["status"].as_str(),Some("needs_login"|"verification_required")){reason="verification";break 'advance;}
            if next["status"]!="ready"||next["notes"].as_array().is_none_or(Vec::is_empty){last=Value::Null;continue;}
            if last!=next["notes"]{last=next["notes"].clone();continue;}
            last_pager=next["pager"].clone();
            if next["work_scan"].is_object(){page["work_scan"]=next["work_scan"].clone();}
            enrich_work_metrics(page,&next);
            if append_scrolled(page,&next){
                batches+=1;
                if page["notes"].as_array().map_or(0,Vec::len) as u64==total&&page["work_scan"]["metadataOnly"].as_u64().unwrap_or(0)==0{reason="count_matched";break 'advance;}
                continue 'advance;
            }
            if !same_window(page,&next){stalled="gap";continue;}
            // The viewport can move several times before more cards are mounted.
            if scroll_progress(&clicked["pager"],&last_pager){continue 'advance;}
            stalled=if last_pager["top"].is_number()&&last_pager["top"]==last_pager["limit"]{"bottom"}else{"stationary"};
        }
        reason=stalled;
        break;
    }
    page["scroll_batches"]=json!(batches);
    page["scroll_steps"]=json!(steps);
    page["scroll_stop"]=json!(reason);
    page["scroll_end"]=last_pager;
    let count_matched=page["notes"].as_array().map(|rows|rows.len() as u64)==page["metrics"]["posts_total"]["value"].as_u64();
    page["collection"]=json!(if count_matched{"count_matched"}else{"partial"});
    page["warnings"]=json!(["仅统计管理页已读取作品。"]);
    Ok(())
}

async fn more_works(view:&WebviewWindow,state:&AppState,platform:&str,kind:&str,page:&mut Value,step:usize)->Result<(),String>{
    if page["pager"]["page"]!=1{return Ok(());}
    if platform=="douyin"&&page["pager"]["mode"]=="scroll"{return scroll_douyin(view,state,page,step).await;}
    let mut count=1u64;
    let mut enabled=page["pager"]["enabled"]==true;
    while enabled && count<50 {
        if state.cancel.load(Ordering::SeqCst){return Err("已取消刷新。".into());}
        if page["metrics"]["posts_total"]["value"].as_u64()==page["notes"].as_array().map(|n|n.len() as u64){break;}
        let Ok(clicked)=evaluate_page(view,kind,platform,count as i64).await else{break};
        if clicked["advanced"]!=true{break;}
        let message=format!("正在读取作品第 {} 页",count+1);
        state.set_job("running",&message,step);
        let mut last=Value::Null;
        let mut advanced=false;
        for _ in 0..10{
            tokio::time::sleep(Duration::from_millis(650)).await;
            if state.cancel.load(Ordering::SeqCst){return Err("已取消刷新。".into());}
            let Ok(next)=evaluate(view,kind,platform).await else{break};
            if matches!(next["status"].as_str(),Some("needs_login"|"verification_required")){break;}
            if next["pager"]["page"]!=count+1||next["status"]!="ready"{last=Value::Null;continue;}
            if last.is_null()||last!=next["notes"]{last=next["notes"].clone();continue;}
            let merged=append_works(page,&next);
            if !merged{continue;}
            enabled=next["pager"]["enabled"]==true;
            count+=1;
            advanced=true;
            break;
        }
        if !advanced{break;}
    }
    page["pages_read"]=json!(count);
    if count>1{
        page["warnings"]=json!(["仅统计当前筛选下已读取的作品，不代表全部历史作品。"]);
    }
    Ok(())
}

struct RunningGuard(Arc<AtomicBool>);
impl Drop for RunningGuard { fn drop(&mut self) { self.0.store(false, Ordering::SeqCst); } }

#[tauri::command]
async fn refresh_data(app: AppHandle, window: WebviewWindow, account_ids: Vec<String>, retry_id:Option<u64>) -> Result<Value, String> {
    local(&window)?;
    let state=app.state::<AppState>();
    if state.job.lock().map_err(|_|"任务状态不可用")?.status=="waiting_login" {return Err("请先完成或取消当前登录。".into());}
    run_refresh(app,account_ids,retry_id.unwrap_or(0)).await
}

#[tauri::command]
fn add_account(app: AppHandle, window: WebviewWindow, name: String, platform: String, remember_login: Option<bool>) -> Result<Account,String> {
    local(&window)?;
    let state=app.state::<AppState>();
    if state.running.load(Ordering::SeqCst)||state.job.lock().map_err(|_|"任务状态不可用")?.status=="waiting_login" {return Err("请等待当前同步或登录完成。".into());}
    let account=accounts::add(&state.db()?,&name,&platform)?;
    sessions::register_new_account(&app,&account,remember_login.unwrap_or(false))?;
    Ok(account)
}

async fn run_refresh(app: AppHandle, account_ids: Vec<String>,retry_id:u64) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let mut selected=Vec::new();
    for id in account_ids {if !selected.contains(&id) {accounts::find(&state.db()?,&id)?; selected.push(id);}}
    if selected.is_empty() {return Err("请至少选择一个已支持的账号。".into());}
    if state.running.swap(true, Ordering::SeqCst) { return Err("正在刷新，请等待或取消当前任务。".into()); }
    let _guard = RunningGuard(state.running.clone());
    if retry_id!=0 && selected.len()!=1{return Err("请单独重试一个账号。".into());}
    state.retry_id.store(retry_id,Ordering::SeqCst);
    state.cancel.store(false, Ordering::SeqCst);
    state.login_generation.fetch_add(1, Ordering::SeqCst);
    state.batch_total.store(selected.len(),Ordering::SeqCst);
    state.batch_completed.store(0,Ordering::SeqCst);
    state.set_job("running", "正在后台连接官方数据源…", 0);
    let result = collect_selected(&app,selected).await;
    if let Err(message) = &result {
        let waiting = state.job.lock().map(|j|j.status=="waiting_login").unwrap_or(false);
        if !waiting {
            let status = if state.cancel.load(Ordering::SeqCst) { "cancelled" } else { "error" };
            state.set_job(status, message, 0);
        }
    }
    result
}

async fn collect_selected(app: &AppHandle, selected: Vec<String>) -> Result<Value,String> {
    let state=app.state::<AppState>();let mut results=Vec::new();let mut failures=Vec::new();
    for (index,id) in selected.iter().enumerate() {
        if state.cancel.load(Ordering::SeqCst) {return Err("已取消刷新，已保存的账号快照保留。".into());}
        *state.active_account.lock().map_err(|_|"账号状态不可用")?=id.clone();
        *state.pending_accounts.lock().map_err(|_|"任务状态不可用")?=selected[index..].to_vec();
        state.batch_completed.store(index,Ordering::SeqCst);
        match collect(app).await {
            Ok(value)=>results.push(value),
            Err(error)=>{
                if state.cancel.load(Ordering::SeqCst)||state.job.lock().map_err(|_|"任务状态不可用")?.status=="waiting_login" {return Err(error);}
                failures.push(format!("{}：{}",accounts::find(&state.db()?,id)?.name,error));
            }
        }
    }
    state.pending_accounts.lock().map_err(|_|"任务状态不可用")?.clear();
    if results.is_empty() {return Err(failures.join("；"));}
    let partial=!failures.is_empty()||results.iter().any(|v|v["status"]=="partial");
    state.batch_completed.store(selected.len().saturating_sub(1),Ordering::SeqCst);
    let detail=if !failures.is_empty() {format!("；未完成：{}",failures.join("；"))} else if partial {format!("，未更新：{}",results.iter().flat_map(|v|v["errors"].as_array().into_iter().flatten()).filter_map(|e|e["label"].as_str()).collect::<Vec<_>>().join("、"))} else if results.iter().any(|v|v["duplicate"]==true) {"，相同数据未重复保存。".into()} else {"。".into()};
    state.set_job(if partial {"partial"} else {"success"},&format!("{} 个账号刷新完成{}",results.len(),detail),3);
    Ok(json!({"results":results,"errors":failures}))
}

fn retry_kinds(payload:&Value)->Vec<String>{
    if payload["status"]!="partial"{return vec![];}
    payload["errors"].as_array().into_iter().flatten().filter_map(|e|e["kind"].as_str())
        .filter(|kind|!payload["pages"].as_array().into_iter().flatten().any(|p|p["kind"]==*kind))
        .map(str::to_owned).collect()
}

fn recent_duplicate(old:&Value,new:&Value)->bool{
    if old["status"]!="success"||new["status"]!="success"||old["platform"]!=new["platform"]{return false;}
    let parse=|p:&Value|p["captured_at"].as_str().and_then(|s|chrono::DateTime::parse_from_rfc3339(s).ok());
    let (Some(a),Some(b))=(parse(old),parse(new)) else{return false};
    if !(0..60).contains(&(b-a).num_seconds()){return false;}
    let content=|p:&Value|{
        let mut pages=p["pages"].clone();
        for page in pages.as_array_mut().into_iter().flatten(){
            if let Some(obj)=page.as_object_mut(){obj.remove("captured_at");obj.remove("retried_at");obj.remove("work_scan");obj.remove("scroll_end");obj.remove("scroll_steps");obj.remove("pager");}
        }
        pages
    };
    content(old)==content(new)
}

async fn collect(app: &AppHandle) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let account_id=state.active_account.lock().map_err(|_|"账号状态不可用")?.clone();
    let account=accounts::find(&state.db()?,&account_id)?;
    let view = browser(app)?;
    let _ = view.hide();
    let retry=state.retry_id.load(Ordering::SeqCst);
    let latest=state.db()?.query_row("SELECT id,payload FROM snapshots WHERE account_id=?1 ORDER BY julianday(created_at) DESC,id DESC LIMIT 1",[&account_id],
        |row|Ok((row.get::<_,u64>(0)?,row.get::<_,String>(1)?))).optional().map_err(|e|e.to_string())?;
    let old=latest.as_ref().and_then(|(_,raw)|serde_json::from_str::<Value>(raw).ok()).unwrap_or_default();
    let mut stages=adapters::stages(&account.platform);
    if retry!=0{
        if latest.as_ref().map(|v|v.0)!=Some(retry)||old["platform"]!=account.platform{return Err("记录已更新，请重新选择。".into());}
        let failed=retry_kinds(&old);
        stages.retain(|(kind,_,_)|failed.iter().any(|v|v==kind));
        if stages.is_empty()||stages.len()!=failed.len(){return Err("失败页面已变化，请刷新账号。".into());}
    }
    if stages.is_empty(){return Err("此平台尚无采集适配器。".into());}
    let mut pages = Vec::new();
    let mut errors = Vec::new();
    for (index, (kind, label, url)) in stages.iter().enumerate() {
        if state.cancel.load(Ordering::SeqCst) { return Err("已取消刷新，已有快照保留。".into()); }
        state.set_job("running", &format!("{} · 正在后台读取{label}…",account.name), index + 1);
        if view.navigate(url.parse().unwrap()).is_err(){
            errors.push(json!({"kind":kind,"label":label,"message":format!("{label}无法打开，请检查网络。")}));
            continue;
        }
        let mut captured = None;
        let mut previous = String::new();
        let mut capture_diagnostic=Value::Null;
        for attempt in 0..35 {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            if state.cancel.load(Ordering::SeqCst) { return Err("已取消刷新，已有快照保留。".into()); }
            let current = view.url().map_err(|_| "登录浏览器已关闭，请重新连接。".to_string())?;
            if current.host_str() != adapters::data_host(&account.platform) {
                if account.platform!="xiaohongshu"&&adapters::allowed(&account.platform,&current) {
                    state.set_job("waiting_login","请在官方窗口完成登录，完成后自动继续。",0);
                    let _=view.show();let _=view.set_focus();watch_login(app.clone());
                    return Err("等待官方登录。".into());
                }
                continue;
            }
            let payload = match evaluate(&view, kind, &account.platform).await { Ok(v) => v, Err(_) => continue };
            if let Some(diagnostic)=payload.get("diagnostics"){capture_diagnostic=diagnostic.clone();}
            match payload["status"].as_str() {
                Some("needs_login") | Some("verification_required") => {
                    state.authenticated.store(false, Ordering::SeqCst);
                    sessions::mark(app,&format!("account:{}",account.id),"needs_login","官方后台要求登录或验证");
                    state.set_job("waiting_login", "需要在官方窗口完成登录或验证，完成后会自动继续。", 0);
                    let _ = view.show(); let _ = view.set_focus();
                    watch_login(app.clone());
                    return Err("等待登录或验证，完成后自动继续。".into());
                }
                Some("ready") if account.platform!="xiaohongshu" || current.path() == tauri::Url::parse(url).unwrap().path() => {
                    // Two matching samples prevent saving an intermediate render; timestamps are excluded.
                    let signature = json!([payload["metrics"],payload["notes"],payload["period_raw"],payload["content_state"],payload["coverage"]]).to_string();
                    if signature == previous { captured = Some(payload); break; }
                    previous = signature;
                }
                _ => { if attempt > 0 && attempt % 4 == 0 { state.set_job("running", &format!("{label}加载中，正在等待可识别数据（{}秒）…", attempt + 1), index + 1); } },
            }
        }
        if let Some(mut page) = captured {
            if page.get("pager").is_some(){more_works(&view,&state,&account.platform,kind,&mut page,index+1).await?;}
            state.authenticated.store(true, Ordering::SeqCst);
            if index+1<stages.len(){
                state.set_job("running", &format!("{} · {label}读取完成，正在继续下一项…",account.name), index + 1);
            }
            pages.push(page);
        } else {
            state.set_job("running", &format!("{label}未能读取，保留其他结果并继续…"), index + 1);
            errors.push(json!({"kind":kind,"label":label,"diagnostics":capture_diagnostic,"message":format!("{label}读取超时，未取得稳定数据。")}));
        }
    }
    if pages.is_empty() {return Err(errors.iter().filter_map(|e|e["message"].as_str()).collect::<Vec<_>>().join(" "));}
    if state.cancel.load(Ordering::SeqCst){return Err("已取消刷新。".into());}
    sessions::mark(app,&format!("account:{}",account.id),"valid","官方后台已确认登录有效");
    let timestamp = Utc::now().to_rfc3339();
    let status = if errors.is_empty() { "success" } else { "partial" };
    let mut payload = json!({"platform":account.platform,"expected_pages":stages.len(),"account_id":account.id,"account_name":account.name,"identity_kind":"local_browser_profile","captured_at":timestamp,"pages":pages,"errors":errors,"status":status});
    state.set_job("running", "页面读取结束，正在保存本地快照…", 4);
    let db = state.db()?;
    if retry!=0{
        let mut merged=old;
        for page in payload["pages"].as_array_mut().unwrap(){
            page["retried_at"]=json!(timestamp);
            merged["pages"].as_array_mut().ok_or("原始记录不完整")?.push(page.clone());
        }
        merged["errors"]=payload["errors"].clone();
        merged["status"]=json!(status);
        let changed=db.execute("UPDATE snapshots SET payload=?1 WHERE id=?2 AND account_id=?3 AND id=(SELECT id FROM snapshots WHERE account_id=?3 ORDER BY julianday(created_at) DESC,id DESC LIMIT 1)",
            params![merged.to_string(),retry,account.id]).map_err(|e|e.to_string())?;
        if changed!=1{return Err("记录已变化，请重新刷新。".into());}
        state.revision.fetch_add(1,Ordering::SeqCst);
        return Ok(merged);
    }
    if recent_duplicate(&old,&payload){payload["duplicate"]=json!(true);return Ok(payload);}
    db.execute("INSERT INTO snapshots (platform,created_at,payload,account_id) VALUES (?1,?2,?3,?4)", params![account.platform,timestamp,payload.to_string(),account.id])
        .map_err(|e| format!("快照保存失败：{e}"))?;
    let _ = view.hide();
    Ok(payload)
}

#[tauri::command]
fn cancel_refresh(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    local(&window)?;
    let state=app.state::<AppState>();
    state.cancel.store(true, Ordering::SeqCst);
    state.login_generation.fetch_add(1, Ordering::SeqCst);
    for (label,view) in app.webview_windows() {if label.starts_with("browser-") {let _=view.hide();}}
    if !state.running.load(Ordering::SeqCst) { state.set_job("cancelled", "已取消，已有数据保留。", 0); }
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct Snapshot { id: i64, account_id: String, created_at: String, payload: Value }

fn snapshots_since(db:&Connection,after_id:i64)->Result<Vec<Snapshot>,String>{
    let mut query=db.prepare("SELECT id,created_at,payload,account_id FROM snapshots WHERE id > ?1 ORDER BY id DESC").map_err(|e|e.to_string())?;
    let rows=query.query_map([after_id],|row|Ok((row.get::<_,i64>(0)?,row.get::<_,String>(1)?,row.get::<_,String>(2)?,row.get::<_,String>(3)?))).map_err(|e|e.to_string())?;
    let mut snapshots=Vec::new();
    for row in rows { let (id,created_at,raw,account_id)=row.map_err(|e|e.to_string())?; snapshots.push(Snapshot{id,account_id,created_at,payload:serde_json::from_str(&raw).map_err(|e|e.to_string())?}); }
    Ok(snapshots)
}

#[test]
fn snapshots_include_older_history_and_only_new_rows_on_poll(){
    let db=Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE snapshots(id INTEGER PRIMARY KEY,created_at TEXT,payload TEXT,account_id TEXT);
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<95)
        INSERT INTO snapshots SELECT i,'time','{}','a' FROM n;
        INSERT INTO snapshots VALUES(96,'time','{}','b');").unwrap();
    let all=snapshots_since(&db,0).unwrap();
    assert_eq!(all.len(),96);
    assert_eq!(all.last().unwrap().id,1);
    let updates=snapshots_since(&db,94).unwrap();
    assert_eq!(updates.iter().map(|s|s.id).collect::<Vec<_>>(),vec![96,95]);
    assert!(snapshots_since(&db,96).unwrap().is_empty());
}

#[tauri::command]
fn get_state(app: AppHandle, window: WebviewWindow, after_id:Option<i64>,known_revision:Option<u64>) -> Result<Value, String> {
    local(&window)?;
    let state=app.state::<AppState>(); let db=state.db()?;
    let revision=state.revision.load(Ordering::SeqCst);
    let snapshots=snapshots_since(&db,if known_revision==Some(revision){after_id.unwrap_or(0)}else{0})?;
    let job=state.job.lock().map_err(|_|"任务状态不可用")?.clone();
    Ok(json!({"sessions":sessions::state(&app)?,"topics":topics::state(&app)?,"accounts":accounts::list(&db)?,"platforms":accounts::platforms(),"active_account":state.active_account.lock().map_err(|_|"账号状态不可用")?.clone(),"snapshots":snapshots,"revision":revision,"job":job,"running":state.running.load(Ordering::SeqCst),"authenticated":state.authenticated.load(Ordering::SeqCst),"data_path":state.path,"browser_open":app.webview_windows().keys().any(|label|label.starts_with("browser-"))}))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let directory=app.path().app_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            let path=directory.join("creator-native.sqlite3");
            let mut db=Connection::open(&path)?;
            accounts::migrate(&mut db)?;
            app.manage(topics::TopicsState::new(directory.join("creator-topics.sqlite3"))?);
            app.manage(sessions::SessionState::new(directory.join("creator-sessions.sqlite3"))?);
            app.manage(AppState{path,running:Arc::new(AtomicBool::new(false)),cancel:Arc::new(AtomicBool::new(false)),authenticated:AtomicBool::new(false),login_generation:AtomicU64::new(0),active_account:Mutex::new("xhs-default".into()),retry_id:AtomicU64::new(0),revision:AtomicU64::new(0),pending_accounts:Mutex::new(Vec::new()),batch_total:AtomicUsize::new(1),batch_completed:AtomicUsize::new(0),job:Mutex::new(Job{status:"idle".into(),message:"点击刷新开始。需要登录时会自动打开官方窗口。".into(),step:0,total:3,progress:0,updated_at:Utc::now().to_rfc3339()})});
            sessions::register(app.handle()).map_err(std::io::Error::other)?;
            sessions::startup(app.handle().clone());
            #[cfg(target_os="macos")]
            if let Some(main)=app.get_webview_window("main") {
                let _=window_vibrancy::apply_vibrancy(&main,window_vibrancy::NSVisualEffectMaterial::UnderWindowBackground,None,None);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![restore::list_backups,restore::restore_backup,export::export_creator,connect_platform,check_platform_login,refresh_data,cancel_refresh,get_state,add_account,topics::refresh_topics,topics::cancel_topics,topics::open_topic,topics::open_topic_source,topics::dismiss_topic_login,topics::login_topic_source,sessions::set_session_remember,sessions::dismiss_session_login,sessions::login_session_source])
        .run(tauri::generate_context!())
        .expect("无法启动个人创作台");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hiding_bilibili_login_keeps_detection_but_cancel_or_other_platforms_do_not() {
        assert!(continue_login_on_close(true,"waiting_login"));
        for status in ["idle","cancelled","running","success","error"] {assert!(!continue_login_on_close(true,status));}
        assert!(!continue_login_on_close(false,"waiting_login"));
    }
    #[test]
    fn official_navigation_is_limited() {
        assert!(official(&CREATOR.parse().unwrap()));
        assert!(!official(&"https://creator.xiaohongshu.com.evil.test/".parse().unwrap()));
        assert!(!official(&"http://creator.xiaohongshu.com/".parse().unwrap()));
        assert!(!official(&"file:///tmp/secret".parse().unwrap()));
    }
    #[test]
    fn captures_do_not_read_credentials_or_issue_requests() {
        for forbidden in ["document.cookie", "localStorage", "sessionStorage", "fetch(", "XMLHttpRequest", "__TAURI"] { assert!(!CAPTURE.contains(forbidden)); assert!(!PLATFORM_CAPTURE.contains(forbidden)); assert!(!CONTENT_CAPTURE.contains(forbidden)); }
    }
    #[test]
    fn progress_tracks_completed_phases_and_preserves_failures() {
        assert_eq!(phase_progress("running",1,0),10);
        assert_eq!(phase_progress("running",2,10),38);
        assert_eq!(phase_progress("running",3,38),67);
        assert_eq!(phase_progress("running",4,67),96);
        assert_eq!(phase_progress("success",3,96),100);
        assert_eq!(phase_progress("error",0,38),38);
        assert_eq!(phase_progress("waiting_login",0,38),0);
    }
}

#[test]
fn retries_exclude_successful_pages_and_duplicates_require_identical_recent_success(){
    let mut a=json!({"platform":"douyin","status":"partial","errors":[{"kind":"fans"},{"kind":"account"}],"pages":[{"kind":"account","captured_at":"old","metrics":{"views":1}}],"captured_at":"2026-12-17T00:00:00Z"});
    assert_eq!(retry_kinds(&a),vec!["fans"]);
    assert!(!recent_duplicate(&a,&a));
    a["status"]=json!("success");
    let mut b=a.clone();
    b["captured_at"]=json!("2026-12-17T00:00:59Z");
    b["pages"][0]["captured_at"]=json!("new");
    assert!(recent_duplicate(&a,&b));
    b["pages"][0]["metrics"]["views"]=json!(0);
    assert!(!recent_duplicate(&a,&b));
    b=a.clone();b["captured_at"]=json!("2026-12-17T00:01:00Z");
    assert!(!recent_duplicate(&a,&b));
}

#[test]
fn pagination_keeps_only_distinct_works_with_matching_filters(){
    let mut page=json!({"notes":[{"platform_note_id":"a"}],"period_raw":"7d","metrics":{"posts_total":{"value":2}}});
    let mut next=page.clone();
    assert!(!append_works(&mut page,&next));
    next["notes"][0]=json!({"title":"new","published_at_raw":"today"});
    next["period_raw"]=json!("30d");
    assert!(!append_works(&mut page,&next));
    next["period_raw"]=json!("7d");
    assert!(append_works(&mut page,&next));
    next["notes"][0]=json!({"platform_note_id":"b"});
    assert!(!append_works(&mut page,&next));
    assert_eq!(page["notes"].as_array().unwrap().len(),2);
}

#[test]
fn scrolling_merges_growing_and_virtual_lists_without_inventing_rows(){
    let page=|ids:&[&str]|json!({"notes":ids.iter().map(|id|json!({"platform_note_id":id})).collect::<Vec<_>>(),"metrics":{"posts_total":{"value":5}}});
    let mut saved=page(&["a","b"]);
    assert!(!append_scrolled(&mut saved,&page(&["a","b"])));
    assert!(!append_scrolled(&mut saved,&page(&["a","c"])));
    assert!(!append_scrolled(&mut saved,&page(&["c","d"])));
    assert!(append_scrolled(&mut saved,&page(&["a","b","c"])));
    assert!(append_scrolled(&mut saved,&page(&["b","c","d"])));
    assert!(!append_scrolled(&mut saved,&page(&["d","a"])));
    assert!(!append_scrolled(&mut saved,&page(&["d","e","f"])));
    assert!(append_scrolled(&mut saved,&page(&["d","e"])));
    assert_eq!(saved,page(&["a","b","c","d","e"]));
}

#[test]
fn unchanged_cards_with_moving_viewport_are_not_the_end_of_the_list(){
    let before=json!({"top":0,"limit":800});
    assert!(scroll_progress(&before,&json!({"top":288,"limit":800})));
    assert!(scroll_progress(&before,&json!({"top":0,"limit":1200})));
    assert!(!scroll_progress(&before,&before));
    let page=|ids:&[&str]|json!({"notes":ids.iter().map(|id|json!({"platform_note_id":id})).collect::<Vec<_>>()});
    let saved=page(&["a","b","c"]);
    assert!(same_window(&saved,&page(&["b","c"])));
    assert!(!same_window(&saved,&page(&["a","c"])));
    assert!(!same_window(&saved,&page(&["c","d"])));
}

#[test]
fn lazy_work_counts_only_fill_unique_matches_in_this_list(){
    let mut page=json!({"notes":[{"title":"a","published_at_raw":"now","likes":{"value":0}},{"platform_note_id":"b"}]});
    let next=json!({"notes":[{"title":"a","published_at_raw":"now","likes":{"value":2},"views":{"value":30}},{"platform_note_id":"b","views":{"value":1}},{"platform_note_id":"b","views":{"value":2}}]});
    enrich_work_metrics(&mut page,&next);
    assert_eq!(page["notes"][0]["likes"]["value"],0);
    assert_eq!(page["notes"][0]["views"]["value"],30);
    assert!(page["notes"][1]["views"].is_null());
}

#[test]
fn work_progress_reserves_completion_for_saving(){
    assert_eq!(work_progress(0,0),67);
    assert_eq!(work_progress(12,53),73);
    assert_eq!(work_progress(52,53),94);
    assert_eq!(work_progress(53,53),95);
    assert_eq!(work_progress(55,53),95);
}

#[cfg(test)]
#[test]
fn windows_bundle_config_uses_native_chrome_and_an_ico(){
    let mut base:Value=serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let patch:Value=serde_json::from_str(include_str!("../tauri.windows.conf.json")).unwrap();
    base["app"]["windows"]=patch["app"]["windows"].clone();
    for (key,value) in patch["bundle"].as_object().unwrap(){
        base["bundle"][key]=value.clone();
    }
    let _:tauri::Config=serde_json::from_value(base.clone()).unwrap();
    assert_eq!(base["app"]["windows"][0]["label"],"main");
    assert_eq!(base["app"]["windows"][0]["transparent"],false);
    assert_eq!(base["bundle"]["targets"][0],"nsis");
    assert_eq!(base["bundle"]["icon"][0],"icons/icon.ico");
    let icon=include_bytes!("../icons/icon.ico");
    assert_eq!(&icon[..6],&[0,0,1,0,1,0]);
    assert_eq!(&icon[22..],include_bytes!("../icons/icon.png"));
}
