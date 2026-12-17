'use strict';
if(/^Win/.test(navigator.platform))document.documentElement.classList.add('windows');
const $=id=>document.getElementById(id);
const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
const NS='http://www.w3.org/2000/svg';
const svg=(tag,attrs={},text)=>{const n=document.createElementNS(NS,tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,String(v)));if(text!==undefined)n.textContent=text;return n;};
let state={accounts:[],platforms:[],snapshots:[],topics:{boards:[],job:{status:'idle',message:'点击刷新话题开始。',total:0,progress:0},running:false},job:{status:'idle',message:'点击刷新开始，需要登录时会自动打开官方窗口。',step:0,total:3,progress:0},running:false,authenticated:false},polling=false,trendMetric='views',renderedData=null,requestPending=false;
const invoke=async(name,args)=>{if(!window.__TAURI__?.core?.invoke)throw new Error('请通过个人创作台应用打开。');return window.__TAURI__.core.invoke(name,args);};
const format=v=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(v);
const shortTime=v=>new Date(v).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const displayTime=v=>new Date(v).toLocaleString('zh-CN',{hour12:false});
let selectedAccounts=null,dockVisible=false,currentView='overview',topicsPending=false,renderedTopics=null;
const topicSelected=new Set(['douyin','bilibili','weibo','baidu','kuaishou']);
const dock=CreatorProgress.create(showDock);
let toastId=null;
const pendingPreferences=new Set();
const loginPrompt=CreatorLoginPrompt.create({
  onChange:entry=>{
    const toast=$('login-toast');toast.classList.toggle('visible',!!entry);toast.inert=!entry;toast.setAttribute('aria-hidden',String(!entry));
    if(!entry){toastId=null;return;}
    if(toastId!==entry.notice.id){
      toastId=entry.notice.id;const verify=entry.notice.kind==='verification';
      $('login-toast-title').textContent=entry.notice.platform+(verify?'需完成验证才能收集':'需登录才能收集');
      $('login-toast-message').textContent=entry.notice.message||'不影响其他平台采集，稍后仍可在来源中处理。';
      $('login-toast-remember').checked=CreatorSessions.entry(state,CreatorSessions.noticeKey(entry.notice))?.preference.remember||false;
      $('login-toast-action').textContent=verify?'去验证':'登录';
    }
    $('login-toast-seconds').textContent=entry.seconds+' 秒后收起';$('login-toast-progress').value=entry.fraction;
  },
  onDismiss:(notice,reason)=>{if(reason!=='login')invoke(CreatorSessions.noticeCommand(notice,'dismiss'),{noticeId:notice.id}).catch(()=>{});},
});
$('login-toast-action').addEventListener('click',async()=>{
  const remember=$('login-toast-remember').checked,notice=loginPrompt.take();if(!notice)return;
  try{const key=CreatorSessions.noticeKey(notice),saved=CreatorSessions.entry(state,key)?.preference.remember||false;
    if(saved!==remember)await invoke('set_session_remember',{targetKey:key,remember});
    await invoke(CreatorSessions.noticeCommand(notice,'login'),{noticeId:notice.id});await load();
  }catch(error){reportError(error);}
});
$('login-toast-close').addEventListener('click',()=>loginPrompt.dismiss());
setInterval(()=>loginPrompt.tick(),100);

let dashboardMetrics=[];
let preferences=CreatorPreferences.read(window.localStorage);
const fluidNav=CreatorFluidNav.create(document.querySelector('.sidebar'),{reducedMotion:preferences.reduceMotion?true:undefined});
window.addEventListener('pagehide',()=>fluidNav.destroy(),{once:true});
const taskDot=CreatorDotStatus.createDotStatus($('dot-status-host'),{height:52,compact:true,integrated:true,paused:true,reducedMotion:preferences.reduceMotion?true:undefined});
let dotJobSignature='';
function updateTaskDot(status,working){
  const signature=[currentView,status,working,dockVisible,preferences.reduceMotion].join(':');if(signature===dotJobSignature)return;dotJobSignature=signature;
  taskDot.setOptions({reducedMotion:preferences.reduceMotion?true:undefined});
  if(!dockVisible){taskDot.setPaused(true);return;}
  if(working){taskDot.setPaused(false);return;}
  const time={success:13,error:11.8,partial:8,cancelled:14.4,waiting_login:1.3}[status];
  if(time!==undefined){taskDot.update(time);taskDot.setPaused(true);}else taskDot.setPaused(true);
}
window.addEventListener('pagehide',()=>taskDot.destroy(),{once:true});
const palette=CreatorPreferences.colors;
const selectedIds=()=>[...(selectedAccounts||[])];
const selectedList=()=>state.accounts.filter(a=>selectedAccounts?.has(a.id));
const platformName=id=>state.platforms.find(p=>p.id===id)?.name||state.topics?.boards?.find(b=>b.source.id===id)?.source.name||id;
const platformMarks={xiaohongshu:'assets/platforms/xiaohongshu.png',douyin:'assets/platforms/douyin.ico',bilibili:'assets/platforms/bilibili.ico',weibo:'assets/platforms/weibo.ico',baidu:'assets/platforms/baidu.ico',kuaishou:'assets/platforms/kuaishou.ico'};
function platformMark(id,cls='platform-mark'){
  const mark=make('span',cls);mark.setAttribute('aria-hidden','true');const src=platformMarks[id];
  if(src){const img=make('img');img.src=src;img.alt='';img.width=22;img.height=22;img.addEventListener('error',()=>mark.replaceChildren(make('span','',platformName(id).slice(0,1))),{once:true});mark.append(img);}else mark.textContent=platformName(id).slice(0,1);return mark;
}
const accountLabel=a=>a.name.startsWith(platformName(a.platform)+' · ')?a.name:platformName(a.platform)+' · '+a.name;
const accountObservation=(id,key)=>CreatorCharts.observation(CreatorCharts.latestByAccount(state.snapshots,[id])[0],key);
const accountColor=id=>preferences.accountColors[id]||palette[Math.max(0,state.accounts.findIndex(a=>a.id===id))%palette.length];
const selectedSnapshots=()=>CreatorCharts.latestByAccount(state.snapshots,selectedIds());
const latest=()=>[...selectedSnapshots()].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[0]?.payload;
const accountPage=(id,kind)=>CreatorCharts.latestByAccount(state.snapshots,[id])[0]?.payload?.pages?.find(p=>p.kind===kind)||CreatorCharts.latestByAccount(state.snapshots,[id])[0]?.payload?.pages?.find(p=>p.kind==='overview');
const selectedNotes=()=>CreatorCharts.contentSummary(selectedList(),state.snapshots).flatMap(c=>c.notes);
function showDock(show){dockVisible=show;$('job').classList.toggle('visible',show);$('job').setAttribute('aria-hidden',String(!show));$('job').inert=!show;document.body.classList.toggle('has-progress',show);if(!show)taskDot.setPaused(true);}
function startDock(){dock.start();}
function rememberControl(key){
  const label=make('label','remember-choice'),input=make('input');input.type='checkbox';input.dataset.sessionRemember=key;
  const item=CreatorSessions.entry(state,key);input.checked=item?.preference.remember||false;input.setAttribute('aria-label','记住登录状态 · '+(item?.target.label||key));
  input.addEventListener('change',async()=>{const wanted=input.checked;pendingPreferences.add(key);input.disabled=true;
    try{await invoke('set_session_remember',{targetKey:key,remember:wanted});await load();}catch(error){input.checked=!wanted;reportError(error);}finally{pendingPreferences.delete(key);renderJob();}
  });label.append(input,make('span','','记住登录状态'));return label;
}
function sessionStatus(key){const p=CreatorSessions.entry(state,key)?.preference;const label=make('span','session-status '+(p?.status||''),CreatorSessions.status(p));label.title=(p?.message||'尚未检查')+(p?.checked_at?' · '+displayTime(p.checked_at):'');return label;}
function restoreOverview(){
  const saved=CreatorPreferences.readOverview(window.localStorage,state.accounts);
  selectedAccounts=new Set(saved.ids);
  trendMetric=saved.metric;
  $('trend-range').value=saved.range;
  if(saved.start){$('trend-from').value=saved.start;$('trend-to').value=saved.end;}
}
function saveOverview(){
  if(!selectedAccounts)return;
  try{
    CreatorPreferences.writeOverview(window.localStorage,{
      ids:selectedIds(),metric:trendMetric,range:$('trend-range').value,
      start:$('trend-from').value,end:$('trend-to').value
    });
  }catch(_){reportError('无法保存当前视图');}
}
function refreshButton(account,compact=false){
  const button=make('button',compact?'refresh-one':'secondary-button',compact?'↻':'刷新');
  button.type='button';
  button.dataset.refreshOne=account.id;
  button.title='只刷新 '+accountLabel(account);
  button.setAttribute('aria-label',button.title);
  button.addEventListener('click',()=>refresh([account.id]));
  return button;
}
function renderAccounts(){
  $('account-options').replaceChildren(...state.platforms.filter(p=>p.supported||state.accounts.some(a=>a.platform===p.id)).map(platform=>{
    const group=make('section','platform-account-group'),header=make('div','platform-group-heading');
    const title=make('strong','platform-name');title.append(platformMark(platform.id),make('span','',platform.name));header.append(title,make('small','',platform.validation==='verified'?'已验证':'待实测'));
    const add=make('button','quiet-button','＋');add.setAttribute('aria-label','添加'+platform.name+'账号');add.title='添加'+platform.name+'账号';add.dataset.platformAdd=platform.id;add.addEventListener('click',()=>openAccountDialog(platform.id));header.append(add);group.append(header);
    const options=make('div','platform-account-options'),accounts=state.accounts.filter(a=>a.platform===platform.id);
    if(!accounts.length)options.append(make('span','platform-empty','点击 ＋ 添加'));
    accounts.forEach(account=>{
      const label=make('label','account-choice'),input=make('input');input.type='checkbox';input.checked=selectedAccounts?.has(account.id)||false;input.dataset.compareAccount=account.id;input.setAttribute('aria-label','对比 '+accountLabel(account));
      input.addEventListener('change',()=>{
        if(input.checked)selectedAccounts.add(account.id);
        else selectedAccounts.delete(account.id);
        saveOverview();renderData();renderJob();
        document.querySelector('[data-compare-account="'+account.id+'"]')?.focus();
      });
      label.append(input,make('span','',accountLabel(account).slice(platform.name.length+3)||account.name));const chip=make('div','account-chip');
      chip.append(label,refreshButton(account,true));options.append(chip);
    });group.append(options);return group;
  }));
  $('source-accounts').replaceChildren(...state.accounts.map(account=>{
    const row=make('div','settings-row'),label=make('div','settings-label'),button=make('button','secondary-button','管理登录');
    label.append(make('strong','',accountLabel(account)),sessionStatus('account:'+account.id));
    button.dataset.accountLogin=account.id;button.addEventListener('click',()=>connect(account.id));row.append(platformMark(account.platform,'account-symbol platform-mark'),label,rememberControl('account:'+account.id),refreshButton(account),button);return row;
  }));
  $('topic-sessions').replaceChildren(...(state.topics?.boards||[]).filter(b=>b.source.enabled).map(board=>{
    const key='topic:'+board.source.id,row=make('div','settings-row'),label=make('div','settings-label'),button=make('button','secondary-button','管理登录');
    label.append(make('strong','',board.source.name),sessionStatus(key));button.addEventListener('click',()=>invoke('open_topic_source',{sourceId:board.source.id}).catch(reportError));
    row.append(platformMark(board.source.id),label,rememberControl(key),button);return row;
  }));
}

const page=kind=>latest()?.pages?.find(p=>p.kind===kind);
const pageTitles={overview:'数据概览',topics:'热点话题',notes:'内容表现',sources:'账号管理',history:'刷新记录',settings:'设置'};
function reportError(message){$('app-error').textContent=String(message);$('app-error').hidden=false;}
function route(){const hash=location.hash.slice(1).split('/')[0],selected=Object.prototype.hasOwnProperty.call(pageTitles,hash)?hash:'overview';currentView=selected;dock.dismiss();$('app-error').hidden=true;document.querySelectorAll('.view').forEach(n=>n.hidden=n.id!=='view-'+selected);document.querySelectorAll('[data-view]').forEach(n=>{const active=n.dataset.view===selected;n.classList.toggle('active',active);if(active)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});$('page-title').textContent=selected==='overview'?(selectedList().length>1?'账号对比':selectedList().length?platformName(selectedList()[0].platform)+'概况':'数据概览'):pageTitles[selected];$('toolbar-title').textContent=selected==='overview'?'概览':pageTitles[selected];document.querySelector('.account-picker').hidden=['sources','history','topics','settings'].includes(selected);$('main').scrollTop=0;if(selected==='overview')requestAnimationFrame(renderTrend);if(selected==='settings')renderSettings();renderJob();}
function numeric(metric){if(!metric||!Number.isFinite(metric.value))return '—';const text=metric.unit==='ratio'?Number((metric.value*100).toFixed(2))+'%':format(metric.value);return (metric.precision==='rounded_display'?'≈ ':'')+text;}
function empty(title,body){const box=make('div','empty');box.append(make('h3','',title));if(body)box.append(make('p','',body));return box;}
function chartEmpty(container,title,body){const box=make('div','chart-empty');box.append(make('i','chart-empty-icon'),make('strong','',title));if(body)box.append(make('span','',body));container.replaceChildren(box);}
function table(headers,rows,numericFrom=1){const t=make('table'),head=make('thead'),hrow=make('tr'),body=make('tbody');headers.forEach((s,i)=>{const c=make('th',i>=numericFrom?'number':'',s);c.scope='col';hrow.append(c);});head.append(hrow);rows.forEach(cells=>{const row=make('tr');cells.forEach((v,i)=>{const c=make('td',i>=numericFrom?'number':'');if(v instanceof Node)c.append(v);else {c.textContent=v;c.title=String(v);}row.append(c);});body.append(row);});t.append(head,body);return t;}
function renderJob(){
  const topicMode=currentView==='topics',accountWorking=state.running||requestPending,accountWaiting=state.job.status==='waiting_login';
  const topicState=state.topics||{job:{status:'idle',message:'点击刷新话题开始。'},running:false,boards:[]};
  const job=topicMode?topicState.job:state.job,status=job.status||'idle',working=topicMode?(topicState.running||topicsPending):accountWorking,waiting=status==='waiting_login';
  $('job').className='progress-dock '+status+(dockVisible?' visible':'');dock.observe(status,working);updateTaskDot(status,working);
  $('dismiss-job').hidden=working||waiting;if($('copy-job').dataset.job!==job.updated_at){$('copy-job').dataset.job=job.updated_at||'';$('copy-job').textContent='复制';$('copy-job').setAttribute('aria-label','复制当前操作日志');}$('job-message').textContent=job.message;$('job-message').title=job.message;
  $('job-time').textContent=job.updated_at?new Date(job.updated_at).toLocaleTimeString('zh-CN',{hour12:false}):'—';
  $('sync-progress').value=job.progress||0;$('sync-progress').setAttribute('aria-valuetext',(job.progress||0)+'%，'+job.message);
  $('job-counter').textContent=waiting?'等待登录':working?Math.min(job.step||0,job.total||1)+'/'+(job.total||1)+' · '+(job.progress||0)+'%':['success','partial'].includes(status)?'100%':status==='error'?'未完成':status==='cancelled'?'已取消':'待开始';
  $('job-dot').className='state-dot '+(waiting||['error','partial'].includes(status)?'orange':status==='success'?'green':working?'':'muted');
  $('refresh').hidden=currentView==='settings';$('toolbar-freshness').hidden=['settings','overview'].includes(currentView);
  $('refresh').textContent=topicMode?'↻ 刷新话题':'↻ 刷新账号数据';
  $('refresh').disabled=topicMode?working||!topicSelected.size:accountWorking||accountWaiting||!selectedList().length;
  $('check-login').hidden=topicMode||!accountWaiting;
  $('cancel').hidden=!(working||waiting);$('add-account').disabled=accountWorking||accountWaiting;
  document.querySelectorAll('[data-refresh-one],[data-account-login],[data-platform-add],.account-choice input').forEach(n=>n.disabled=accountWorking||accountWaiting);
  document.querySelectorAll('[data-topic-source]').forEach(n=>n.disabled=topicState.running||topicsPending);
  document.querySelectorAll('[data-session-remember]').forEach(n=>{const key=n.dataset.sessionRemember;n.disabled=pendingPreferences.has(key)||(key.startsWith('account:')?(accountWorking||accountWaiting):(topicState.running||topicsPending));});
  const connected=state.authenticated||state.sessions?.entries?.some(e=>e.target.kind==='account'&&e.preference.remember&&e.preference.status==='valid');$('account-status').hidden=topicMode||currentView==='settings';
  $('account-status').textContent=state.sessions?.checking&&!accountWorking&&!accountWaiting?'检查登录中':accountWaiting?'等待登录':accountWorking?'后台同步中':connected?'最近连接正常':state.snapshots.length?'已保存快照':'等待连接';
  $('account-status').className='status-pill '+(connected&&!accountWorking?'connected':accountWaiting?'waiting':'');
  $('account-dot').className='state-dot '+(state.snapshots.some(s=>s.payload.platform==='xiaohongshu')?'green':'muted');
  $('source-status').textContent=state.sessions?.checking?'检查登录中':accountWaiting?'请完成登录':connected?'已连接':state.snapshots.length?'数据已保存':'尚未连接';
  if(topicMode){
    const times=topicState.boards.map(b=>b.data?.captured_at).filter(Boolean).sort();
    $('toolbar-freshness').textContent=times.length?'话题采集 '+new Date(times.at(-1)).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'尚未采集话题';
    $('page-subtitle').textContent='';
  }else if(currentView==='settings'){
    $('page-subtitle').textContent='';
  }else{
    const snapshot=latest();$('toolbar-freshness').textContent=snapshot?'账号同步 '+new Date(snapshot.captured_at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'账号尚未同步';
    $('page-subtitle').textContent=currentView==='overview'&&snapshot&&selectedAccounts?.size===1?'更新于 '+shortTime(snapshot.captured_at):'';
  }
}
function renderTopics(){
  const boards=state.topics?.boards||[];
  const filter=$('topic-filter'),filterValue=filter.value,enabled=boards.filter(b=>b.source.enabled);
  filter.replaceChildren(...[['all','全部平台'],...enabled.map(b=>[b.source.id,b.source.name])].map(([value,label])=>{const option=make('option','',label);option.value=value;return option;}));
  filter.value=filterValue==='all'||enabled.some(b=>b.source.id===filterValue)?filterValue:'all';
  $('topic-sources').replaceChildren(...boards.filter(b=>b.source.enabled).map(board=>{
    const box=make('div','topic-source-card'),top=make('div','topic-source-heading'),label=make('label'),input=make('input');input.type='checkbox';input.checked=topicSelected.has(board.source.id);input.dataset.topicSource=board.source.id;
    input.addEventListener('change',()=>{if(input.checked)topicSelected.add(board.source.id);else topicSelected.delete(board.source.id);renderJob();});
    const title=make('strong','platform-name');title.append(platformMark(board.source.id),make('span','',board.source.name));label.append(input,title);
    const open=make('button','quiet-button','↗');open.setAttribute('aria-label','打开'+board.source.name);open.title='打开'+board.source.name;open.dataset.topicOpenSource=board.source.id;open.addEventListener('click',()=>invoke('open_topic_source',{sourceId:board.source.id}).catch(reportError));top.append(label,open);
    const saved=board.data,failed=board.last_attempt?.status==='error';
    const status=make('small',failed?'topic-source-error':'',failed?(saved?'更新失败 · 保留上次内容':'更新失败'):saved?saved.rows.length+' 条':'待刷新');status.title=failed?board.last_attempt.message:saved?'更新于 '+displayTime(saved.captured_at):'';box.append(top,status);return box;
  }));
  const rows=CreatorTopicModel.items(boards,{source:$('topic-filter').value,kind:$('topic-kind').value,query:$('topic-query').value});
  $('topic-summary').textContent=rows.length?'共 '+rows.length+' 条':'暂无结果';
  if(!rows.length){$('topic-list').replaceChildren(empty('暂无话题'));return;}
  const t=table(['平台','排名','标题','热度'],rows.map(row=>{
    const title=make('button','topic-title',row.title+' ↗');title.title='在默认浏览器打开：'+row.title;title.addEventListener('click',()=>invoke('open_topic',{sourceId:row.source.id,url:row.url}).catch(reportError));
    const platform=make('div','topic-platform',row.source.name);platform.title=row.source.board+' · '+displayTime(row.captured_at);if(row.stale)platform.append(make('small','topic-stale','上次内容'));
    return [platform,CreatorTopicModel.rank(row),title,CreatorTopicModel.heat(row)];
  }),99);t.className='topics-table';$('topic-list').replaceChildren(t);
}
async function refreshTopics(){
  if(topicsPending||state.topics?.running||!topicSelected.size)return;topicsPending=true;startDock();$('app-error').hidden=true;
  state.topics.job={status:'running',message:'话题 · 正在后台打开所选官方榜单…',step:0,total:topicSelected.size,progress:3,updated_at:new Date().toISOString()};renderJob();
  try{await invoke('refresh_topics',{sourceIds:[...topicSelected]});}catch(error){reportError(error);}finally{topicsPending=false;await load().catch(reportError);}
}
const mutedSeries=new Set();
const today=new Date(),monthStart=new Date(today);
monthStart.setDate(today.getDate()-29);
$('trend-from').value=CreatorCharts.localDay(monthStart);
$('trend-to').value=CreatorCharts.localDay(today);
for(const id of ['trend-range','trend-from','trend-to'])$(id).addEventListener('change',()=>{saveOverview();renderTrend();});
function changeText(change,unit){
  const {delta,approximate}=change,ratio=unit==='ratio',amount=Math.abs(ratio?delta*100:delta);
  const text=(delta>0?'↑ ':'↓ ')+(approximate?'≈':'')+(amount<.01?'<0.01':format(amount))+(ratio?' 个百分点':unit==='seconds'?' 秒':'');
  return text;
}
function changeCaption(change,unit){
  return make('small',change.delta>0?'gain':'loss',changeText(change,unit));
}
function renderTrend(){
  const item=dashboardMetrics.find(m=>m.id===trendMetric)||dashboardMetrics.find(m=>m.key===trendMetric)||dashboardMetrics.find(m=>m.key==='views')||dashboardMetrics.find(m=>m.key==='followers')||dashboardMetrics[0],container=$('trend-chart'),select=$('trend-metric');
  const signature=JSON.stringify(dashboardMetrics.map(m=>[m.id,m.label]));
  if(select.dataset.options!==signature){select.dataset.options=signature;select.replaceChildren(...dashboardMetrics.map(m=>{const option=make('option','',m.label);option.value=m.id;return option;}));}
  select.disabled=!item;
  if(!item){$('trend-legend').replaceChildren();chartEmpty(container,'暂无可对比指标');return;}
  select.value=item.id;
  const range=$('trend-range').value,start=$('trend-from').value,end=$('trend-to').value;
  $('trend-dates').hidden=range!=='custom';
  for(const card of $('metrics').querySelectorAll('button')){
    card.setAttribute('aria-pressed',String(card.dataset.metric===item.key));
  }
  const available=item.entries.map(entry=>{
    let points=CreatorCharts.trend(state.snapshots.filter(s=>s.account_id===entry.account.id),entry.id);
    points=CreatorCharts.inRange(points,range,start,end);
    const change=item.multiple?CreatorCharts.rangeChange(points):null;
    if(item.multiple&&!item.stock)points=points.map(p=>p.period===entry.page.period_raw&&p.label===entry.metric.label&&p.scope===(entry.metric.metric_window||'unknown')?p:{...p,value:null});
    return {account:entry.account,points,change:points[0]?.value!=null&&points[points.length-1]?.value!=null?change:null};
  });
  if(!item.multiple||available.every(s=>mutedSeries.has(s.account.id)))mutedSeries.clear();
  const series=available.filter(s=>!mutedSeries.has(s.account.id)),all=series.flatMap(s=>s.points),valid=all.filter(p=>p.value!==null),metricLabel=item.label;
  $('trend-legend').hidden=!item.multiple;
  select.hidden=dashboardMetrics.length===1;
  document.querySelector('.trend-panel h2').textContent=select.hidden?metricLabel+'趋势':'数据趋势';
  $('trend-legend').replaceChildren(...available.map(({account,points,change})=>{
    const item=make('button','series-key');
    item.setAttribute('aria-pressed',String(!mutedSeries.has(account.id)));
    item.addEventListener('click',()=>{
      if(mutedSeries.has(account.id))mutedSeries.delete(account.id);
      else if(series.length>1)mutedSeries.add(account.id);
      else mutedSeries.clear();
      renderTrend();
    });item.title=accountLabel(account);item.style.setProperty('--series-color',accountColor(account.id));
    const last=[...points].reverse().find(p=>p.value!==null);
    item.title+=' · '+(last?(last.label+' · '+(last.period||'周期未知')+' · '+displayTime(last.time)):'暂无数据');
    item.append(make('i'),make('span','',accountLabel(account)));
    if(change&&change.delta!==0){
      const caption=changeCaption(change,change.unit);
      caption.prepend('区间 ');
      item.title+=' · '+displayTime(change.from)+' 至 '+displayTime(change.to)+' '+caption.textContent;
      item.append(caption);
    }
    return item;
  }));
  if(range==='custom'&&(!start||!end||start>end)){chartEmpty(container,!start||!end?'请选择起止日期':'结束日期不能早于开始日期');return;}
  if(!valid.length){chartEmpty(container,range==='all'?'等待同步':'这段时间没有记录');return;}
  const width=Math.max(300,container.clientWidth-24),height=container.clientHeight||190,left=54,right=width-12,top=12,bottom=height-30;
  const chart=svg('svg',{viewBox:'0 0 '+width+' '+height,role:'group','aria-label':metricLabel+'趋势，左右键切换记录，上下键切换账号，回车固定提示'});
  chart.append(svg('title',{},metricLabel+' · 多账号对比'),svg('desc',{},preferences.trendType==='bar'?'按采集时间顺序等距排列，各列时间间隔不等。缺失值留空，不同统计周期的总量不可直接比较。':'按真实刷新时间对齐。缺失值留空，统计周期变化时断开曲线。不同统计周期的总量不可直接比较。'));
  const maximum=Math.max(0,...valid.map(p=>p.value)),minimum=Math.min(0,...valid.map(p=>p.value)),rawStep=(maximum-minimum||1)/3,power=Math.pow(10,Math.floor(Math.log10(rawStep))),step=([1,2,5,10].find(n=>n*power>=rawStep)||10)*power,floor=Math.floor(minimum/step)*step,ceiling=Math.ceil(maximum/step)*step||step;
  const zeroY=bottom-(0-floor)/(ceiling-floor)*(bottom-top);
  for(let i=0;i<4;i++){const y=top+i*(bottom-top)/3,label=ceiling-i*(ceiling-floor)/3;chart.append(svg('line',{x1:left,x2:right,y1:y,y2:y,stroke:'rgba(255,255,255,.08)','stroke-width':1}),svg('text',{x:left-9,y:y+4,fill:'rgba(255,255,255,.32)','font-size':10,'text-anchor':'end'},item.entries[0].metric.unit==='ratio'?Number((label*100).toFixed(1))+'%':Math.abs(label)>=10000?Number((label/10000).toFixed(1))+'万':Number(label.toPrecision(3))));}
  const times=all.map(p=>Date.parse(p.time)).filter(Number.isFinite),uniqueTimes=[...new Set(times)].sort((a,b)=>a-b),min=Math.min(...times),max=Math.max(...times),columnWidth=(right-left)/uniqueTimes.length,x=time=>preferences.trendType==='bar'?left+(uniqueTimes.indexOf(Date.parse(time))+.5)*columnWidth:max===min?(left+right)/2:left+(Date.parse(time)-min)/(max-min)*(right-left);
  const markers=svg('g',{'class':'trend-markers'}),tooltip=make('div','chart-tooltip');tooltip.hidden=true;tooltip.setAttribute('role','tooltip');
  const guide=svg('line',{class:'trend-guide',y1:top,y2:bottom,stroke:'rgba(255,255,255,.36)','stroke-dasharray':'3 4','pointer-events':'none',visibility:'hidden'});
  const targets=[];
  let active=null,anchor=null;
  const hideTooltip=()=>{active=null;anchor=null;tooltip.hidden=true;guide.setAttribute('visibility','hidden');};
  const showTooltip=(target,account,p,origin=p)=>{
    if(active===p&&anchor===origin)return;
    active=p;
    anchor=origin;
    const px=x(origin.time);
    guide.setAttribute('x1',px);guide.setAttribute('x2',px);guide.setAttribute('visibility','visible');
    tooltip.replaceChildren(make('strong','',metricLabel+' · '+displayTime(origin.time)));
    for(const s of series){
      const match=s.account.id===account.id?p:s.points.includes(origin)?origin:CreatorCharts.nearestOnDay(s.points,origin.time);
      const row=make('div','trend-tip-row'),name=make('span','chart-tooltip-account',accountLabel(s.account));
      row.classList.toggle('inspected',s.account.id===account.id);
      name.style.setProperty('--series-color',accountColor(s.account.id));
      const value=match?.value==null?'—':(match.precision==='rounded_display'?'≈':'')+(match.raw||numeric({value:match.value,unit:item.entries[0].metric.unit}));
      row.append(name,make('time','',match?new Date(match.time).toLocaleTimeString('zh-CN',{hour12:false}):''),make('b','',value));
      if(match?.value!=null&&match.change?.delta){
        const diff=changeCaption(match.change,match.unit);
        diff.prepend('较上次 ');
        row.append(diff);
      }
      tooltip.append(row);
    }
    if(!item.stock&&p.period)tooltip.append(make('small','',p.period));
    tooltip.hidden=false;
    const bounds=container.getBoundingClientRect(),point=target.getBoundingClientRect();
    const center=point.left-bounds.left+point.width/2;
    const offset=center+16+tooltip.offsetWidth<bounds.width?center+16:center-16-tooltip.offsetWidth;
    tooltip.style.left=Math.max(4,offset)+'px';
    tooltip.style.top=Math.max(4,Math.min(point.top-bounds.top+point.height/2-tooltip.offsetHeight/2,bounds.height-tooltip.offsetHeight-4))+'px';
  };
  let pinned=null;
  function release(){
    pinned?.marker.setAttribute('aria-pressed','false');
    pinned=null;
    tooltip.classList.remove('pinned');
    hideTooltip();
  }
  function pin(target,origin=target?.p){
    const same=pinned===target;
    release();
    if(same||!target)return;
    target.marker.focus({preventScroll:true});
    pinned=target;
    target.marker.setAttribute('aria-pressed','true');
    tooltip.classList.add('pinned');
    showTooltip(target.marker,target.account,target.p,origin);
  }
  function inspect(event){
    const click=event.type==='click';
    if(pinned&&!click)return;
    const matrix=chart.getScreenCTM();
    if(!matrix)return;
    const cursor=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    if(cursor.x<left-10||cursor.x>right+10||cursor.y<top-10||cursor.y>bottom+10)return release();
    let best,score=Infinity;
    for(const t of targets){
      const dx=Math.abs(cursor.x-t.px),dy=Math.abs(cursor.y-t.py);
      const d=dx+Math.min(10,dy*.25);
      if(d<score){score=d;best=t;}
    }
    if(click)pin(best);
    else if(best)showTooltip(best.marker,best.account,best.p);
  }
  chart.addEventListener('pointermove',inspect);
  chart.addEventListener('click',inspect);
  chart.addEventListener('pointerdown',event=>{
    if(event.button===0&&event.pointerType==='mouse')event.preventDefault();
  });
  const leave=()=>{if(!pinned)hideTooltip();};
  chart.addEventListener('pointerleave',leave);
  chart.addEventListener('pointercancel',leave);
  series.forEach(({account,points},seriesIndex)=>{
    const group=[];
    const color=accountColor(account.id);let segment=[],previousPeriod=undefined;
    const flush=()=>{
      if(segment.length>1&&['line','area'].includes(preferences.trendType)){
        if(preferences.trendType==='area')chart.append(svg('polygon',{points:segment[0].split(',')[0]+','+zeroY+' '+segment.join(' ')+' '+segment.at(-1).split(',')[0]+','+zeroY,fill:color,'fill-opacity':.14}));
        chart.append(svg('polyline',{points:segment.join(' '),fill:'none',stroke:color,'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round'}));
      }segment=[];
    };
    points.forEach(p=>{
      if(p.value===null){flush();return;}
      const signature=JSON.stringify([p.period,p.label,p.scope,p.unit,p.platform]);if(previousPeriod!==undefined&&signature!==previousPeriod)flush();previousPeriod=signature;
      const px=x(p.time),py=bottom-(p.value-floor)/(ceiling-floor)*(bottom-top);segment.push(px+','+py);
      const index=series.findIndex(s=>s.account.id===account.id),barWidth=Math.max(.5,Math.min(22,columnWidth*.7/series.length));
      const circle=preferences.trendType==='bar'?svg('rect',{x:px+(index-(series.length-1)/2)*barWidth-barWidth/2,y:Math.min(py,zeroY),width:barWidth,height:Math.max(p.value===0?1:0,Math.abs(zeroY-py)),rx:1,fill:color,tabindex:0}):svg('circle',{cx:px,cy:py,r:preferences.trendType==='scatter'?4.5:3.5,fill:color,stroke:'#2c2c2e','stroke-width':1,tabindex:0});
      const description=accountLabel(account)+'，'+displayTime(p.time)+'，'+metricLabel+' '+(p.raw||format(p.value))+'，原指标 '+p.label+'，统计周期 '+(p.period||'未知')+(p.change?.delta?'，较上次刷新 '+changeText(p.change,p.unit):'');
      circle.removeAttribute('tabindex');
      const marker=svg('g',{'class':'trend-marker',role:'button','aria-pressed':'false',tabindex:0,'aria-label':description});
      if(preferences.trendType!=='bar')marker.append(svg('circle',{cx:px,cy:py,r:12,fill:'transparent','class':'trend-hit-area'}));
      marker.append(circle);
      targets.push({marker,account,p,px:preferences.trendType==='bar'?px+(index-(series.length-1)/2)*barWidth:px,py});
      marker.addEventListener('focus',()=>{if(marker.matches(':focus-visible'))showTooltip(marker,account,p);});
      const target=targets[targets.length-1],position=group.length;
      group.push(target);
      marker.addEventListener('blur',release);
      marker.addEventListener('click',event=>{
        if(event.detail===0){event.stopPropagation();pin(target);}
      });
      marker.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.stopPropagation();release();return;}
        if(event.key==='Enter'||event.key===' '){
          event.preventDefault();
          if(!event.repeat)pin(target,active===p&&anchor?anchor:p);
          return;
        }
        if(event.altKey||event.metaKey||event.ctrlKey)return;
        if(series.length>1&&(event.key==='ArrowUp'||event.key==='ArrowDown')){
          event.preventDefault();
          const origin=active===p&&anchor?anchor:p;
          const point=CreatorCharts.adjacentObservation(series,seriesIndex,event.key,origin);
          if(!point)return;
          const next=targets.find(t=>t.p===point);
          if(!next)return;
          if(pinned)pin(next,origin);
          else{
            next.marker.focus({preventScroll:true});
            showTooltip(next.marker,next.account,next.p,origin);
          }
          return;
        }
        const index=CreatorCharts.markerDestination(position,group.length,event.key);
        if(index===null)return;
        event.preventDefault();
        const next=group[index];
        if(pinned&&next!==pinned)pin(next);
        else{
          next.marker.focus({preventScroll:true});
          showTooltip(next.marker,account,next.p);
        }
      });
      markers.append(marker);if(preferences.labels)chart.append(svg('text',{class:'point-label',x:px,y:Math.max(10,py-8),fill:color,'font-size':10,'text-anchor':'middle','pointer-events':'none'},(p.precision==='rounded_display'?'≈':'')+(p.raw||format(p.value))));
    });flush();
  });
  const ticks=preferences.trendType==='bar'?[...new Set([uniqueTimes[0],uniqueTimes[Math.floor((uniqueTimes.length-1)/2)],uniqueTimes.at(-1)])]:max===min?[min]:[min,min+(max-min)/2,max];
  ticks.forEach(time=>{const date=new Date(time),label=new Date(min).toDateString()!==new Date(max).toDateString()?date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}):date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});const text=svg('text',{x:x(date.toISOString()),y:height-8,fill:'rgba(255,255,255,.32)','font-size':10,'text-anchor':'middle'},label);text.append(svg('title',{},displayTime(time)));chart.append(text);});
  chart.append(guide,markers);container.replaceChildren(chart,tooltip);
  if(preferences.labels&&container.clientWidth){
    const occupied=[];
    const labels=[...chart.querySelectorAll('.point-label')].map(node=>({node,b:node.getBBox()}));
    for(const {node,b} of labels.reverse()){
      const x=Math.max(left,Math.min(width-b.width,b.x));
      const y=b.y;
      if(occupied.some(r=>x<r.right+5&&x+b.width>r.x-5&&y<r.bottom+3&&y+b.height>r.y-3)){
        node.remove();
        continue;
      }
      node.setAttribute('x',x+b.width/2);
      occupied.push({x,y,right:x+b.width,bottom:y+b.height});
    }
  }
}
function renderComposition(){
  const notes=selectedNotes(),parts=CreatorCharts.composition(notes),known=parts.filter(p=>p.value!==null),total=known.reduce((s,p)=>s+p.value,0),container=$('composition-chart');
  if(!known.length){chartEmpty(container,'暂无互动数据');return;}
  if(total===0){chartEmpty(container,'暂无互动');return;}
  const colors=preferences.interactionColors;
  if(preferences.compositionType==='bar'){
    const list=make('div','interaction-bars');parts.forEach((p,i)=>{const row=make('div','interaction-bar'),label=make('span','',p.label),track=make('div','interaction-track'),fill=make('i');fill.style.width=((p.value||0)/total*100)+'%';fill.style.background=colors[i];track.append(fill);const value=p.value===null?'—':format(p.value)+(p.partial?'*':'');row.append(label,track,make('strong','',value));row.title=p.value===null?'未读取':p.label+' '+value+'，占已读取互动 '+Number((p.value/total*100).toFixed(1))+'%';list.append(row);});container.replaceChildren(list);container.title='已读取作品互动；缺失项保留为空。';return;
  }
  const wrap=make('div','donut-container'),chart=svg('svg',{viewBox:'0 0 160 160',role:'img','aria-label':'已读取作品互动构成'});chart.append(svg('title',{},'已读取作品的点赞、评论、收藏和分享合计'));
  const circumference=2*Math.PI*57;let offset=0;
  parts.forEach((p,i)=>{if(p.value===null||p.value===0)return;const length=p.value/total*circumference,circle=svg('circle',{cx:80,cy:80,r:57,fill:'none',stroke:colors[i],'stroke-width':13,'stroke-dasharray':`${length} ${circumference-length}`,'stroke-dashoffset':-offset,transform:'rotate(-90 80 80)'});circle.append(svg('title',{},`${p.label} ${format(p.value)}，占已读取互动 ${Number((p.value/total*100).toFixed(1))}%`));chart.append(circle);offset+=length;});
  const center=make('div','donut-center');center.append(make('strong','',format(total)),make('span','','互动次数'));wrap.append(chart,center);
  const legend=make('div','composition-legend');parts.forEach((p,i)=>{const row=make('div','legend-row'),swatch=make('i','legend-swatch');swatch.style.background=colors[i];row.append(swatch,make('span','',p.label),make('strong','',p.value===null?'—':format(p.value)+(p.partial?'*':'')));legend.append(row);});container.replaceChildren(wrap,legend);
  if(parts.some(p=>p.partial||p.value===null))container.title='含缺失指标；只汇总已读取值，未将缺失项补零。';else container.removeAttribute('title');
}
const workFields=[['views','观看 / 播放'],['likes','点赞'],['comments','评论'],['favorites','收藏'],['shares','分享'],['coins','投币'],['danmaku','弹幕']];
let workRows=[],workColumns=[],workSelection='';
function openWorkHistory(account,note){
  const points=CreatorCharts.workHistory(account,note,state.snapshots);
  const dialog=make('dialog','work-history'),head=make('div','panel-heading');
  const close=make('button','quiet-button','关闭'),select=make('select','preference-select');
  dialog.setAttribute('aria-label','作品趋势');
  select.setAttribute('aria-label','作品指标');
  for(const [key,label] of workFields){
    if(!points.some(p=>Number.isFinite(p.note?.[key]?.value)))continue;
    const option=make('option','',label);option.value=key;select.append(option);
  }
  head.append(make('h2','','作品趋势'),select,close);
  const plot=make('div','work-plot'),records=make('div','table-wrap');
  dialog.append(head,make('strong','',note.title||'未读到标题'),make('p','',accountLabel(account)),plot,records);
  function draw(){
    const key=select.value;
    const rows=points.map(p=>({...p,metric:p.note?.[key]}));
    const valid=rows.filter(r=>Number.isFinite(r.metric?.value));
    plot.replaceChildren();records.replaceChildren();
    if(!valid.length){select.hidden=true;plot.append(empty(note.placeholder_fields?.length?'官方页面暂未显示数值':'无可匹配的历史记录'));return;}
    const readout=make('p',''),show=r=>{readout.textContent=[displayTime(r.time),numeric(r.metric),r.period].filter(Boolean).join(' · ');};
    show(valid.at(-1));
    const chart=svg('svg',{viewBox:'0 0 480 118',role:'group','aria-label':select.selectedOptions[0].textContent+'趋势'});
    const first=Date.parse(rows[0].time),span=Date.parse(rows.at(-1).time)-first;
    const values=valid.map(r=>r.metric.value),lo=Math.min(...values),hi=Math.max(...values);
    let previous=null;
    for(const r of rows){
      if(!Number.isFinite(r.metric?.value)){previous=null;continue;}
      const x=span?10+460*(Date.parse(r.time)-first)/span:240;
      const y=hi===lo?59:108-98*(r.metric.value-lo)/(hi-lo);
      if(previous&&previous.period===r.period&&previous.unit===r.metric.unit){
        chart.append(svg('line',{x1:previous.x,x2:x,y1:previous.y,y2:y,stroke:'var(--blue)','stroke-width':2,'pointer-events':'none'}));
      }
      const dot=svg('circle',{cx:x,cy:y,r:4,fill:'var(--blue)',tabindex:0,'aria-label':displayTime(r.time)+' '+numeric(r.metric)});
      for(const type of ['pointerenter','pointerdown','focus'])dot.addEventListener(type,()=>show(r));
      chart.append(dot);previous={x,y,period:r.period,unit:r.metric.unit};
    }
    plot.append(readout,chart);
    records.append(table(['采集时间',select.selectedOptions[0].textContent],rows.reverse().map(r=>[displayTime(r.time),numeric(r.metric)])));
  }
  select.addEventListener('change',draw);
  close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);draw();dialog.showModal();
}
function workCoverage(content){
  const page=content.workPage,total=content.metrics.posts_total?.value;
  if(content.account.platform==='douyin'&&Number.isFinite(total)){
    const measured=content.notes.filter(CreatorCharts.hasWorkMetrics).length;
    const label=make('span','', '已读 '+content.notes.length+' / '+total+(measured<content.notes.length?' · 有数据 '+measured:''));
    label.title=page?.scroll_batches?'滚动读取 '+page.scroll_batches+' 批':page?.pages_read?'读取 '+page.pages_read+' 页':'仅当前可识别作品';
    const reasons={bottom:'列表到底后未加载更多',stationary:'列表未移动',gap:'相邻作品无法连续匹配',limit:'已达本次读取上限',verification:'需要登录或验证',timeout:'等待作品加载超时',missing:'未识别滚动区域'};
    if(reasons[page?.scroll_stop])label.title+=' · '+reasons[page.scroll_stop];
    return label;
  }
  return content.notes.length+' 条明细'+(page?.pages_read>1?' · '+page.pages_read+' 页':' · 当前页');
}
function renderWorks(){
  const coverage=$('work-coverage');
  const measured=workRows.filter(r=>CreatorCharts.hasWorkMetrics(r.note)).length;
  coverage.hidden=!measured||measured===workRows.length;
  if(coverage.hidden)coverage.value='all';
  coverage.options[1].textContent='有数据 '+measured;
  coverage.options[2].textContent='仅作品信息 '+(workRows.length-measured);
  const output=$('notes-table'),rows=CreatorCharts.filterWorks(workRows,$('work-query').value,$('work-sort').value,coverage.value);
  $('work-tools').hidden=!workRows.length;
  $('notes-source').textContent=workRows.length?rows.length===workRows.length?'已读取 '+rows.length+' 条':'匹配 '+rows.length+' / '+workRows.length+' 条':'';
  if(!workRows.length){output.replaceChildren();return;}
  if(!rows.length){output.replaceChildren(empty('没有匹配的作品'));return;}
  const multiple=selectedList().length>1;
  output.replaceChildren(table(['作品',...workColumns.map(c=>c[1])],rows.map(({note,account,before})=>{
    const title=make('button','note-title',note.title||'未读到标题');
    title.disabled=!note.title&&!note.platform_note_id;
    title.title=title.disabled?'缺少作品标识，无法匹配历史':'查看作品趋势';
    if(note.analysis_entry)title.title+=' · 官方管理页显示「'+note.analysis_entry+'」';
    title.addEventListener('click',()=>openWorkHistory(account,note));
    title.append(make('small','',[multiple?accountLabel(account):'',note.published_at_raw].filter(Boolean).join(' · ')));
    const cells=workColumns.map(([key])=>{
      const metric=note[key],old=before?.[key],cell=make('span','work-value',numeric(metric));
      if(!Number.isFinite(metric?.value)){
        cell.title=note.placeholder_fields?.includes(key)?'官方页面显示占位符':'本次未读取到该指标';
        return cell;
      }
      if(!Number.isFinite(old?.value)||old.unit!==metric.unit||old.precision==='rounded_display'||metric.precision==='rounded_display')return cell;
      const diff=metric.value-old.value;
      if(diff){
        const change=make('small',diff>0?'gain':'loss',(diff>0?'↑ ':'↓ ')+format(Math.abs(diff)));
        change.title='上次刷新 '+numeric(old);cell.append(change);
      }
      return cell;
    });
    return [title,...cells];
  })));
}
$('work-coverage').addEventListener('change',renderWorks);
$('work-query').addEventListener('input',renderWorks);
$('work-sort').addEventListener('change',renderWorks);
function renderInsights(account,comparison){
  const bar=$('overview-insights');
  bar.replaceChildren();
  bar.hidden=true;
  if(!account||!CreatorPreferences.isVisible(preferences,'insights'))return;
  const notes=CreatorPreferences.isVisible(preferences,'views')?selectedNotes():[];
  const {up,down,top,ties}=CreatorCharts.overviewInsights(dashboardMetrics,comparison,notes);
  if((up.length||down.length)&&comparison.previous){
    const changes=make('div','refresh-changes');
    const stamp=make('span','','较 '+shortTime(comparison.previous.created_at));
    stamp.title='上次刷新 '+displayTime(comparison.previous.created_at);
    changes.append(stamp);
    for(const [labels,arrow,style] of [[up,'↑','gain'],[down,'↓','loss']]){
      if(!labels.length)continue;
      const text=labels.length>2?labels[0]+'等 '+labels.length+' 项':labels.join('、');
      const part=make('span',style,arrow+' '+text);
      part.title=labels.join('、');
      changes.append(part);
    }
    bar.append(changes);
  }
  if(top){
    const link=make('button','top-work');
    link.type='button';
    link.title=top.title;
    const label=account.platform==='xiaohongshu'?'观看':'播放';
    link.append(make('span','','已读作品中'+label+(ties>1?'并列最高':'最高')),make('strong','',top.title),make('span','',numeric(top.views)+' ›'));
    link.addEventListener('click',()=>{
      $('work-query').value='';
      $('work-coverage').value='all';
      $('work-sort').value='views';
      renderWorks();
      location.hash='notes';
    });
    bar.append(link);
  }
  bar.hidden=!bar.childElementCount;
}
function renderData(){
  renderAccounts();
  const chosen=selectedList(),snapshots=CreatorCharts.dashboardSnapshots(state.snapshots,selectedIds());
  const comparisons=new Map(chosen.map(a=>[a.id,CreatorCharts.refreshComparison(state.snapshots,a.id)]));
  dashboardMetrics=CreatorMetrics.dashboard(chosen,snapshots).filter(item=>CreatorPreferences.isVisible(preferences,item.key)).map(item=>({...item,label:item.stock?'粉丝':CreatorMetrics.definitions[item.entries[0].field]?.[0]||item.label}));
  if(currentView==='overview')$('page-title').textContent=selectedList().length>1?'账号对比':selectedList().length?platformName(selectedList()[0].platform)+'概况':'数据概览';
  renderInsights(chosen.length===1?chosen[0]:null,comparisons.get(chosen[0]?.id));
  const periods=new Set(dashboardMetrics.filter(m=>!m.stock).flatMap(m=>m.entries.map(e=>e.page.period_raw)));
  const sharedPeriod=periods.size===1?[...periods][0]:null;
  const cards=dashboardMetrics.flatMap(item=>item.entries.map(entry=>{
    const {metric,page,account,snapshot}=entry;
    const interactive=CreatorPreferences.isVisible(preferences,'trend')&&dashboardMetrics.length>1;
    const box=make(interactive?'button':'div','metric'),label=make('div','metric-label',item.label);
    box.dataset.metric=item.key;
    if(interactive){
      box.setAttribute('aria-controls','trend-chart');
      box.addEventListener('click',()=>{trendMetric=item.key;saveOverview();renderTrend();});
    }
    if(item.multiple){
      label.prepend(make('i'),make('span','',accountLabel(account)));
      label.style.setProperty('--series-color',accountColor(account.id));
    }
    const number=make('div','metric-value',numeric(metric));
    if(metric.unit==='seconds')number.append(make('small','','秒'));
    box.title=[accountLabel(account),metric.label,page.period_raw,displayTime(page.previousCapture||page.retried_at||snapshot.created_at)].filter(Boolean).join(' · ');
    box.append(label,number);
    const result=comparisons.get(account.id),change=result.rows.find(row=>row.key===entry.id);
    if(Number.isFinite(change?.delta)&&change.delta!==0){
      const caption=changeCaption(change,metric.unit);
      caption.title='较上次刷新 '+displayTime(result.previous.created_at);
      number.append(caption);
    }
    if(page.previousCapture)box.append(make('time','metric-caption stale-reading','上次有效 '+shortTime(page.previousCapture)));
    if(page.retried_at&&!page.previousCapture)box.append(make('time','metric-caption','补采于 '+shortTime(page.retried_at)));
    else if(item.multiple)box.append(make('time','metric-caption','更新于 '+shortTime(snapshot.created_at)));
    if(!item.stock&&page.period_raw&&!sharedPeriod)box.append(make('div','metric-caption',page.period_raw));
    return box;
  }));
  $('metrics').replaceChildren(...cards);
  $('metric-period').textContent=sharedPeriod||'';
  $('metric-period').hidden=!sharedPeriod;
  renderDisplayVisibility();
  const contents=CreatorCharts.contentSummary(chosen,state.snapshots);
  const statusText={confirmed_empty:'暂无作品',counts_and_page:'已更新',summary_only:'仅数量',current_page:'当前页',unavailable:'未获取'};

  const selection=JSON.stringify(chosen.map(a=>a.id).sort());
  if(selection!==workSelection){
    $('work-query').value='';
    $('work-coverage').value='all';
    workSelection=selection;
  }
  const allEmpty=CreatorCharts.allWorksEmpty(contents);
  const contentColumns=allEmpty?[['posts_total','作品数']]:[['posts_total','作品数'],['posts_published','已发布'],['posts_pending','审核中 / 进行中'],['posts_rejected','未通过']].filter(([key])=>contents.some(c=>Number.isFinite(c.metrics[key]?.value)));
  $('content-summary').replaceChildren(allEmpty&&contents.length===1?empty('暂无作品'):contents.length?table(['账号',...contentColumns.map(c=>c[1]),'状态'],contents.map(c=>[accountLabel(c.account),...contentColumns.map(([key])=>{const metric=c.metrics[key],cell=make('span','',numeric(metric));cell.title=metric?metric.label+' · '+(c.page?.url||'')+' · '+displayTime(c.page.captured_at):'官方未提供或本次未读取，未补零';return cell;}),c.notes.length?workCoverage(c):statusText[c.status]])):empty('请选择账号'));
  workRows=CreatorCharts.workRows(chosen,state.snapshots);
  const sort=$('work-sort'),prior=sort.value;
  workColumns=workFields.filter(([key])=>workRows.some(({note})=>Number.isFinite(note[key]?.value)));
  sort.replaceChildren(...[['default','默认顺序'],...workColumns].map(([key,name])=>{
    const option=make('option','',key==='default'?name:name+'从高到低');option.value=key;return option;
  }));
  if(workColumns.some(([key])=>key===prior))sort.value=prior;
  renderWorks();
  const seen=new Set();
  if(state.snapshots.length)$('history-table').replaceChildren(table(['账号','刷新时间','结果'],[...state.snapshots].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id).map(s=>{
    const account=state.accounts.find(a=>a.id===s.account_id),latest=!seen.has(s.account_id);
    seen.add(s.account_id);
    const failures=s.payload.errors||[],partial=s.payload.status==='partial';
    const result=make('span','',partial?'未更新 '+failures.map(e=>e.label||({fans:'粉丝',account:'账号',content:'作品',notes:'作品明细'})[e.kind]||'页面').join('、'):'已更新');
    const times=(s.payload.pages||[]).filter(p=>p.retried_at).map(p=>p.retried_at).sort();
    if(times.length)result.append(make('small','metric-caption',' 补采于 '+shortTime(times.at(-1))));
    if(partial&&latest&&account&&failures.length){
      const button=make('button','quiet-button','重试失败项');
      button.dataset.refreshOne=account.id;
      button.title=failures.map(e=>e.message).join(' ');
      button.addEventListener('click',()=>refresh([account.id],s.id));
      result.append(button);
    }
    return [account?accountLabel(account):s.account_id,displayTime(s.created_at),result];
  }),99));
  else $('history-table').replaceChildren(empty('暂无同步记录'));
  $('storage-path').textContent=state.data_path||'等待应用初始化';renderTrend();renderComposition();
}
let loadSequence=0,appliedSequence=0;
async function load(){
  const sequence=++loadSequence,afterId=state.snapshots[0]?.id||0;
  const next=await invoke('get_state',{afterId,knownRevision:state.revision??0});
  if(sequence<appliedSequence)return;
  appliedSequence=sequence;
  const newest=state.snapshots[0]?.id||0;
  const added=next.snapshots.filter(s=>s.id>newest);
  if(next.revision===(state.revision??0))next.snapshots=added.length?added.concat(state.snapshots):state.snapshots;
  state=next;
  loginPrompt.sync([...(state.topics?.login_notices||[]),...(state.sessions?.login_notices||[])]);if(currentView!=='topics'&&state.job.status==='partial'&&$('app-error').dataset.job!==state.job.updated_at){
    reportError(state.job.message);
    $('app-error').dataset.job=state.job.updated_at;
    const link=make('a','text-link',' 查看同步记录 ›');
    link.href='#history';
    $('app-error').append(link);
  }if(selectedAccounts===null)restoreOverview();
  const key=JSON.stringify([state.revision,state.snapshots[0]?.id,state.accounts,state.platforms,state.sessions]);if(key!==renderedData){renderedData=key;renderData();}const topicKey=JSON.stringify([state.topics,state.sessions]);if(topicKey!==renderedTopics){renderedTopics=topicKey;renderTopics();}renderJob();
}
async function connect(accountId){if(state.running||requestPending||state.job.status==='waiting_login')return;startDock();try{$('app-error').hidden=true;await invoke('connect_platform',{accountId});await load();}catch(error){reportError(error);dock.dismiss();}}
async function refresh(accountIds=selectedIds(),retryId=null){
  if(state.running||requestPending||state.job.status==='waiting_login'||!accountIds.length)return;
  requestPending=true;startDock();$('app-error').hidden=true;state.job={status:'running',message:accountIds.length===1?'正在刷新 '+accountLabel(state.accounts.find(a=>a.id===accountIds[0])):'正在后台连接所选账号…',step:0,total:accountIds.length*3,progress:3,updated_at:new Date().toISOString()};renderJob();
  try{await invoke('refresh_data',{accountIds,retryId});}catch(error){await load().catch(()=>{});if(state.job.status!=='waiting_login')reportError(error);}finally{requestPending=false;await load().catch(reportError);}
}
$('refresh').addEventListener('click',()=>currentView==='topics'?refreshTopics():refresh());
$('check-login').addEventListener('click',async()=>{const button=$('check-login');button.disabled=true;try{await invoke('check_platform_login');await load();}catch(error){reportError(error);}finally{button.disabled=false;}});
$('cancel').addEventListener('click',()=>invoke(currentView==='topics'?'cancel_topics':'cancel_refresh').catch(reportError));
$('dismiss-job').addEventListener('click',()=>dock.dismiss());
$('copy-job').addEventListener('click',async()=>{const button=$('copy-job');try{await navigator.clipboard.writeText($('job-time').textContent+' '+$('job-message').textContent);button.textContent='已复制';button.setAttribute('aria-label','操作日志已复制');}catch(_){button.textContent='复制失败';button.setAttribute('aria-label','复制失败，请手动选择操作日志');}});
function openAccountDialog(platform='xiaohongshu'){
  $('account-form').reset();$('account-form-error').hidden=true;
  $('account-platform').replaceChildren(...state.platforms.map(p=>{const o=make('option','',p.name+(p.validation==='verified'?'':p.supported?' · 待账号实测':' · 未实现'));o.value=p.id;o.disabled=!p.supported;return o;}));
  $('account-platform').value=platform;$('account-dialog').showModal();$('account-name').focus();
}
$('add-account').addEventListener('click',()=>openAccountDialog());
$('close-account-dialog').addEventListener('click',()=>$('account-dialog').close());
$('account-form').addEventListener('submit',async event=>{
  event.preventDefault();if($('save-account').disabled)return;$('save-account').disabled=true;
  try{
    const account=await invoke('add_account',{name:$('account-name').value,platform:$('account-platform').value,rememberLogin:$('account-remember').checked});
    selectedAccounts.add(account.id);saveOverview();$('account-dialog').close();await load();await connect(account.id);
  }catch(error){$('account-form-error').textContent=String(error);$('account-form-error').hidden=false;}finally{$('save-account').disabled=false;}
});
$('trend-metric').addEventListener('change',event=>{trendMetric=dashboardMetrics.find(m=>m.id===event.target.value)?.key||'views';saveOverview();renderTrend();});window.addEventListener('hashchange',route);
let resizeFrame=0,lastPlotWidth=0;
new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width===lastPlotWidth)return;lastPlotWidth=width;if(width===0)return;cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(renderTrend);}).observe($('trend-chart'));
setInterval(async()=>{if(polling||!window.__TAURI__)return;polling=true;try{await load();}catch(_){}finally{polling=false;}},800);
['topic-filter','topic-kind'].forEach(id=>$(id).addEventListener('change',renderTopics));$('topic-query').addEventListener('input',renderTopics);

function preferenceChanged(patch){
  try{preferences=CreatorPreferences.write(window.localStorage,{...preferences,...patch});document.body.classList.toggle('reduce-motion',preferences.reduceMotion);fluidNav.setReducedMotion(preferences.reduceMotion?true:undefined);dock.setAutoHide(preferences.autoHideProgress);renderData();renderJob();renderChartPreview();$('preference-status').textContent='已保存';$('chart-save-status').textContent='已保存到本机';}
  catch(error){reportError('设置保存失败：'+String(error));$('chart-save-status').textContent='保存失败，请重试';}
}
function settingRow(title,description,control){const row=make('div','feature-setting-row'),copy=make('div');copy.append(make('strong','',title));if(description)copy.title=description;row.append(copy,control);return row;}
function selectControl(label,options,value,onChange){const select=make('select','preference-select');select.setAttribute('aria-label',label);options.forEach(([id,name])=>{const o=make('option','',name);o.value=id;select.append(o);});select.value=String(value);select.addEventListener('change',()=>onChange(select.value));return select;}
function toggleControl(key,label){const input=make('input','preference-toggle');input.type='checkbox';input.checked=preferences[key];input.setAttribute('aria-label',label);input.addEventListener('change',()=>{preferenceChanged({[key]:input.checked});if(key==='customDisplay')$('display-options').hidden=!preferences.customDisplay;});return input;}
function colorControl(label,value,onChange){
  const wrap=make('span','color-control'),input=make('input','color-input'),hex=make('input','color-hex');input.type='color';input.value=value;input.setAttribute('aria-label',label);input.title=label;hex.type='text';hex.value=value;hex.maxLength=7;hex.spellcheck=false;hex.setAttribute('aria-label',label+'十六进制');hex.setAttribute('placeholder','#0088ff');
  input.addEventListener('input',()=>{hex.value=input.value;hex.setAttribute('aria-invalid','false');onChange(input.value);});
  hex.addEventListener('change',()=>{const color=hex.value.trim();if(!/^#[0-9a-f]{6}$/i.test(color)){hex.setAttribute('aria-invalid','true');hex.title='请输入 # 加六位十六进制颜色';return;}hex.setAttribute('aria-invalid','false');input.value=color;onChange(color);});wrap.append(input,hex);return wrap;
}
function renderDisplayVisibility(){
  const visible=key=>CreatorPreferences.isVisible(preferences,key),root=$('view-overview'),single=selectedList().length===1,hasNotes=single&&selectedNotes().length>0;
  const panels={trend:['.trend-panel',dashboardMetrics.length>0],composition:['.composition-panel',hasNotes]};
  for(const [key,[selector,available]] of Object.entries(panels))root.querySelector(selector).hidden=!available||!visible(key);
  const trendShown=!root.querySelector('.trend-panel').hidden,compositionShown=!root.querySelector('.composition-panel').hidden;
  root.querySelector('.chart-grid').hidden=!trendShown&&!compositionShown;
  root.querySelector('.chart-grid').classList.toggle('single-chart',trendShown!==compositionShown);
  const heading=root.querySelector(trendShown?'.trend-panel .trend-tools':'.composition-panel .panel-heading');
  if($('customize-charts').parentElement!==heading)heading.append($('customize-charts'));
  $('metrics').hidden=!dashboardMetrics.length;
  $('display-empty').hidden=dashboardMetrics.length>0;
  $('display-empty').textContent=!selectedList().length?'请选择账号':single?'暂无数据':'暂无可对比指标';
}
function renderDisplaySettings(){
  const group=$('display-options');group.hidden=!preferences.customDisplay;
  const available=new Set(['trend','composition','insights',...state.accounts.flatMap(account=>CreatorMetrics.dashboard([account],CreatorCharts.dashboardSnapshots(state.snapshots,[account.id])).map(item=>item.key))]);
  group.replaceChildren(make('legend','','选择展示的数据'),...Object.entries(CreatorPreferences.displayOptions).filter(([key])=>available.has(key)).map(([key,title])=>{
    const label=make('label','display-option'),input=make('input','preference-toggle');input.type='checkbox';input.checked=preferences.displayItems[key];input.setAttribute('aria-label','展示'+title);
    input.addEventListener('change',()=>preferenceChanged({displayItems:{...preferences.displayItems,[key]:input.checked}}));label.append(make('span','',title),input);return label;
  }));
}
$('report-date').value=CreatorCharts.localDay(new Date());
function showReportPeriod(){
  const kind=$('report-kind').value;
  $('report-period').hidden=kind==='all';
  $('report-range').textContent=$('report-date').value?CreatorReports.range(kind,$('report-date').value).join(' 至 '):'请选择日期';
  $('export-result').textContent='';
}
for(const id of ['report-kind','report-date'])$(id).addEventListener('change',showReportPeriod);
showReportPeriod();
async function saveCreatorData(kind){
  const output=$('export-result'),controls=['report-save','backup-save','report-kind','report-date'].map($);
  controls.forEach(c=>c.disabled=true);
  output.textContent='正在保存…';
  try{
    const sheets=kind==='backup'?null:CreatorReports.sheets(state.accounts,state.snapshots,kind,$('report-date').value);
    const path=await invoke('export_creator',{kind,sheets});
    output.textContent='已保存到 '+path;
  }catch(e){output.textContent='保存失败 · '+(e.message||String(e));}
  finally{controls.forEach(c=>c.disabled=false);}
}
$('report-save').addEventListener('click',()=>saveCreatorData($('report-kind').value));
$('backup-save').addEventListener('click',()=>saveCreatorData('backup'));
let restoreToken=null;
function resetRestore(){
  restoreToken=null;
  $('restore-summary').textContent='';
  $('restore-apply').hidden=true;
}
$('restore-file').addEventListener('change',resetRestore);
async function restoreAction(action){
  const controls=['restore-open','restore-preview','restore-file','restore-apply','backup-save','report-save'].map($);
  controls.forEach(c=>c.disabled=true);
  const message=$('restore-summary'),files=$('restore-file');
  $('export-result').textContent='';
  $('restore-box').hidden=false;
  const token=action==='apply'?restoreToken:null;
  resetRestore();
  try{
    if(action==='open'){
      const names=await invoke('list_backups');
      files.replaceChildren(...names.map(name=>new Option(name,name)));
      files.hidden=$('restore-preview').hidden=!names.length;
      if(!names.length)message.textContent='下载目录中没有创作台备份';
      return;
    }
    if(!files.value||action==='apply'&&!token)return;
    message.textContent=token?'正在合并…':'正在校验备份…';
    const result=await invoke('restore_backup',{name:files.value,token});
    const counts=result.added+' 个账号、'+result.records+' 条记录，跳过 '+result.skipped+' 条已有记录';
    if(token){
      message.textContent='已合并 '+counts;
      await load();
    }else{
      message.textContent='将新增 '+counts;
      restoreToken=result.token;
      $('restore-apply').hidden=!(result.added||result.records);
    }
  }catch(e){message.textContent=String(e);}
  finally{controls.forEach(c=>c.disabled=false);}
}
for(const action of ['open','preview','apply'])$('restore-'+action).addEventListener('click',()=>restoreAction(action));
function renderSettings(){
  const tab=location.hash==='#settings/privacy'?'privacy':location.hash==='#settings/data'?'data':'general';
  for(const key of ['general','privacy','data'])$('settings-'+key).hidden=tab!==key;
  document.querySelectorAll('[data-settings-tab]').forEach(n=>{const active=n.dataset.settingsTab===tab;n.classList.toggle('active',active);if(active)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
  $('feature-settings').replaceChildren(
    settingRow('自定义数据展示','选择想看的数据；关闭后只显示常用数据。',toggleControl('customDisplay','自定义数据展示')),
    settingRow('默认启动页面','下次打开应用时进入所选页面。',selectControl('默认启动页面',Object.entries(pageTitles).map(([id,name])=>[id,name]),preferences.startView,v=>preferenceChanged({startView:v}))),
    settingRow('图表数值标签','在账号对比图中直接显示已读取数值。',toggleControl('labels','显示图表数值标签')),
    settingRow('减少动画','减少界面过渡；系统的减少动态效果设置仍然优先。',toggleControl('reduceMotion','减少动画')),
    settingRow('完成后自动收起进度','关闭后保留完成结果，可点击“收起”隐藏；错误提示始终保留。',toggleControl('autoHideProgress','完成后自动收起进度'))
  );
  renderDisplaySettings();
}
function renderChartPreview(){const box=$('chart-preview');if(!box)return;box.replaceChildren();for(const id of ['trend-chart','composition-chart']){const item=make('div','preview-plot');item.append(make('span','',id==='trend-chart'?'账号对比预览':'互动构成预览'));const clone=$(id).cloneNode(true);clone.removeAttribute('id');clone.querySelectorAll('[tabindex]').forEach(n=>n.removeAttribute('tabindex'));item.append(clone);box.append(item);}}
function openChartSettings(){
  const controls=$('chart-controls');controls.replaceChildren(
    settingRow('账号对比图','各账号保留原始统计周期；切换类型不改变数据。',selectControl('账号对比图类型',[['line','折线图'],['area','面积图'],['bar','柱状图'],['scatter','散点图']],preferences.trendType,v=>preferenceChanged({trendType:v}))),
    settingRow('互动构成图','仅汇总已读取的作品指标。',selectControl('互动构成图类型',[['donut','圆环图'],['bar','条形图']],preferences.compositionType,v=>preferenceChanged({compositionType:v})))
  );
  const accountHeading=make('h3','','账号配色'),accountColors=make('div','color-options');
  state.accounts.forEach(a=>{const row=make('label','color-option');row.append(colorControl(accountLabel(a)+'配色',accountColor(a.id),c=>preferenceChanged({accountColors:{...preferences.accountColors,[a.id]:c}})),make('span','',accountLabel(a)));accountColors.append(row);});
  if(!state.accounts.length)accountColors.append(make('p','settings-intro','添加账号后可设置各账号颜色。'));
  const interactionHeading=make('h3','','互动指标配色'),interactionColors=make('div','color-options');
  ['点赞','评论','收藏','分享'].forEach((name,i)=>{const row=make('label','color-option');row.append(colorControl(name+'配色',preferences.interactionColors[i],c=>{const colors=[...preferences.interactionColors];colors[i]=c;preferenceChanged({interactionColors:colors});}),make('span','',name));interactionColors.append(row);});
  controls.append(accountHeading,accountColors,interactionHeading,interactionColors);
  renderChartPreview();$('chart-save-status').textContent='';if(!$('chart-dialog').open)$('chart-dialog').showModal();
}
['customize-charts','settings-customize'].forEach(id=>$(id).addEventListener('click',openChartSettings));
['close-chart-dialog','done-charts'].forEach(id=>$(id).addEventListener('click',()=>$('chart-dialog').close()));
$('reset-charts').addEventListener('click',()=>{const d=CreatorPreferences.defaults();preferenceChanged({trendType:d.trendType,compositionType:d.compositionType,accountColors:{},interactionColors:d.interactionColors,rankingColor:d.rankingColor});openChartSettings();});
document.body.classList.toggle('reduce-motion',preferences.reduceMotion);dock.setAutoHide(preferences.autoHideProgress);
if(!location.hash)location.hash=preferences.startView;

route();renderJob();renderData();renderTopics();load().catch(reportError);
