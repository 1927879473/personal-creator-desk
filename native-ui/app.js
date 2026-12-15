'use strict';
const $=id=>document.getElementById(id);
const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
const NS='http://www.w3.org/2000/svg';
const svg=(tag,attrs={},text)=>{const n=document.createElementNS(NS,tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,String(v)));if(text!==undefined)n.textContent=text;return n;};
let state={accounts:[],platforms:[],snapshots:[],topics:{boards:[],job:{status:'idle',message:'点击刷新话题开始。',total:0,progress:0},running:false},job:{status:'idle',message:'点击刷新开始，需要登录时会自动打开官方窗口。',step:0,total:3,progress:0},running:false,authenticated:false},polling=false,trendMetric='views',renderedData=null,requestPending=false;
const invoke=async(name,args)=>{if(!window.__TAURI__?.core?.invoke)throw new Error('请通过个人创作台应用打开。');return window.__TAURI__.core.invoke(name,args);};
const format=v=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(v);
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
const latest=()=>[...selectedSnapshots()].sort((a,b)=>b.id-a.id)[0]?.payload;
const accountPage=(id,kind)=>CreatorCharts.latestByAccount(state.snapshots,[id])[0]?.payload?.pages?.find(p=>p.kind===kind)||CreatorCharts.latestByAccount(state.snapshots,[id])[0]?.payload?.pages?.find(p=>p.kind==='overview');
const selectedNotes=()=>selectedList().flatMap(a=>(accountPage(a.id,'notes')?.notes||[]).map(n=>({...n,title:selectedList().length>1?accountLabel(a)+' · '+n.title:n.title})));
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
function renderAccounts(){
  const chosen=selectedList(),platformCount=new Set(chosen.map(a=>a.platform)).size;
  $('selection-mode').textContent=chosen.length>1?'账号对比':'账号概况';
  $('selection-count').textContent=platformCount+' 个平台 / '+chosen.length+' 个账号';
  $('account-options').replaceChildren(...state.platforms.filter(p=>p.supported||state.accounts.some(a=>a.platform===p.id)).map(platform=>{
    const group=make('section','platform-account-group'),header=make('div','platform-group-heading');
    const title=make('strong','platform-name');title.append(platformMark(platform.id),make('span','',platform.name));header.append(title,make('small','',platform.validation==='verified'?'已验证':'待实测'));
    const add=make('button','quiet-button','＋');add.setAttribute('aria-label','添加'+platform.name+'账号');add.title='添加'+platform.name+'账号';add.dataset.platformAdd=platform.id;add.addEventListener('click',()=>openAccountDialog(platform.id));header.append(add);group.append(header);
    const options=make('div','platform-account-options'),accounts=state.accounts.filter(a=>a.platform===platform.id);
    if(!accounts.length)options.append(make('span','platform-empty','点击 ＋ 添加'));
    accounts.forEach(account=>{
      const label=make('label','account-choice'),input=make('input');input.type='checkbox';input.checked=selectedAccounts?.has(account.id)||false;input.dataset.compareAccount=account.id;input.setAttribute('aria-label','对比 '+accountLabel(account));
      input.addEventListener('change',()=>{if(input.checked)selectedAccounts.add(account.id);else selectedAccounts.delete(account.id);renderData();renderJob();document.querySelector('[data-compare-account="'+account.id+'"]')?.focus();});
      label.append(input,make('span','',account.name),make('small','',state.snapshots.some(s=>s.account_id===account.id)?'已同步':'未同步'));options.append(label);
    });group.append(options);return group;
  }));
  $('source-accounts').replaceChildren(...state.accounts.map(account=>{
    const row=make('div','settings-row'),label=make('div','settings-label'),button=make('button','secondary-button','管理登录');
    label.append(make('strong','',accountLabel(account)),sessionStatus('account:'+account.id));
    button.dataset.accountLogin=account.id;button.addEventListener('click',()=>connect(account.id));row.append(platformMark(account.platform,'account-symbol platform-mark'),label,rememberControl('account:'+account.id),button);return row;
  }));
  $('platform-adapters').replaceChildren(...state.platforms.map(p=>{const row=make('div','adapter-row');row.append(make('span','',p.name),make('small','',p.validation==='verified'?'可用':p.supported?'待验证':'未接入'));return row;}));
  $('comparison-table').replaceChildren(chosen.length?table(['平台 / 账号','原始观看或播放指标','原始粉丝指标','统计周期 / 范围','最近采集'],chosen.map(a=>{
    const snapshot=CreatorCharts.latestByAccount(state.snapshots,[a.id])[0],reach=accountObservation(a.id,'views'),fans=accountObservation(a.id,'followers');
    return [accountLabel(a),reach.metric?(reach.metric.label||reach.field)+' '+numeric(reach.metric):'未获取',fans.metric?(fans.metric.label||'粉丝数')+' '+numeric(fans.metric):'未获取',reach.period||'未提供明确统计周期',snapshot?displayTime(snapshot.created_at):'待登录采集'];
  }),99):empty('请选择账号'));
}

const page=kind=>latest()?.pages?.find(p=>p.kind===kind);
const pageTitles={overview:'数据概览',topics:'热点话题',notes:'内容表现',sources:'账号与来源',history:'同步记录',settings:'设置'};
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
  $('refresh').hidden=currentView==='settings';$('toolbar-freshness').hidden=currentView==='settings';
  $('refresh').textContent=topicMode?'↻ 刷新话题':'↻ 刷新账号数据';
  $('refresh').disabled=topicMode?working||!topicSelected.size:accountWorking||accountWaiting||!selectedList().length;
  $('check-login').hidden=topicMode||!accountWaiting;
  $('cancel').hidden=!(working||waiting);$('add-account').disabled=accountWorking||accountWaiting;
  document.querySelectorAll('[data-account-login],[data-platform-add],.account-choice input').forEach(n=>n.disabled=accountWorking||accountWaiting);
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
    $('page-subtitle').textContent=snapshot?'更新于 '+displayTime(snapshot.captured_at):'';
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
    const title=make('strong','platform-name');title.append(platformMark(board.source.id),make('span','',board.source.name));label.append(input,title,make('span','',board.source.board));
    const open=make('button','quiet-button','打开来源');open.dataset.topicOpenSource=board.source.id;open.addEventListener('click',()=>invoke('open_topic_source',{sourceId:board.source.id}).catch(reportError));top.append(label,open);
    const saved=board.data,failed=board.last_attempt?.status==='error';
    box.append(top,make('p',failed?'topic-source-error':'',failed?board.last_attempt.message:saved?'已保存 '+saved.rows.length+' 条 · '+displayTime(saved.captured_at):'尚未采集 · 点击刷新话题'));
    if(failed&&saved)box.append(make('small','','保留上次结果：'+displayTime(saved.captured_at)));const session=make('div','session-line');session.append(rememberControl('topic:'+board.source.id),sessionStatus('topic:'+board.source.id));box.append(session);box.title=board.source.note;return box;
  }));
  const rows=CreatorTopicModel.items(boards,{source:$('topic-filter').value,kind:$('topic-kind').value,query:$('topic-query').value});
  $('topic-summary').textContent=rows.length?'共 '+rows.length+' 条':'暂无结果';
  if(!rows.length){$('topic-list').replaceChildren(empty('暂无话题'));return;}
  const t=table(['平台 / 榜单','原排名','话题 / 热门内容','热度 / 原页指标','采集时间'],rows.map(row=>{
    const title=make('button','topic-title',row.title+' ↗');title.title='在默认浏览器打开：'+row.title;title.addEventListener('click',()=>invoke('open_topic',{sourceId:row.source.id,url:row.url}).catch(reportError));
    const platform=make('div','topic-platform',row.source.name);platform.append(make('small','',row.source.kind==='topic'?'话题 · '+row.source.board:'热门内容 · '+row.source.board));
    const timestamp=make('span',row.stale?'topic-stale':'',displayTime(row.captured_at));if(row.stale)timestamp.append(make('small','','本次失败，显示旧数据'));
    return [platform,CreatorTopicModel.rank(row),title,CreatorTopicModel.heat(row),timestamp];
  }),99);t.className='topics-table';$('topic-list').replaceChildren(t);
}
async function refreshTopics(){
  if(topicsPending||state.topics?.running||!topicSelected.size)return;topicsPending=true;startDock();$('app-error').hidden=true;
  state.topics.job={status:'running',message:'话题 · 正在后台打开所选官方榜单…',step:0,total:topicSelected.size,progress:3,updated_at:new Date().toISOString()};renderJob();
  try{await invoke('refresh_topics',{sourceIds:[...topicSelected]});}catch(error){reportError(error);}finally{topicsPending=false;await load().catch(reportError);}
}
function renderTrend(){
  const item=dashboardMetrics.find(m=>m.id===trendMetric)||dashboardMetrics.find(m=>m.key===trendMetric)||dashboardMetrics.find(m=>m.key==='views')||dashboardMetrics.find(m=>m.key==='followers')||dashboardMetrics[0],container=$('trend-chart'),select=$('trend-metric');
  const signature=JSON.stringify(dashboardMetrics.map(m=>[m.id,m.label]));
  if(select.dataset.options!==signature){select.dataset.options=signature;select.replaceChildren(...dashboardMetrics.map(m=>{const option=make('option','',m.label);option.value=m.id;return option;}));}
  select.disabled=!item;
  if(!item){$('trend-caption').textContent='暂无可展示指标';$('trend-legend').replaceChildren();$('trend-comparability').textContent='';chartEmpty(container,'暂无可对比指标');return;}
  trendMetric=item.id;select.value=item.id;
  const series=item.entries.map(entry=>{
    let points=CreatorCharts.trend(state.snapshots.filter(s=>s.account_id===entry.account.id),entry.id);
    if(item.multiple&&!item.stock)points=points.map(p=>p.period===entry.page.period_raw&&p.label===entry.metric.label&&p.scope===(entry.metric.metric_window||'unknown')?p:{...p,value:null});
    return {account:entry.account,points};
  }),all=series.flatMap(s=>s.points),valid=all.filter(p=>p.value!==null),metricLabel=item.label;
  $('trend-comparability').textContent=item.multiple?(item.stock?'各账号最近一次记录':'同平台、同指标、同周期'):'';
  $('trend-comparability').hidden=!item.multiple;$('trend-comparability').removeAttribute('title');
  $('trend-caption').textContent=item.multiple?series.length+' 个账号':accountLabel(item.entries[0].account);
  $('trend-legend').replaceChildren(...series.map(({account,points})=>{
    const item=make('span','series-key');item.title=accountLabel(account);item.style.setProperty('--series-color',accountColor(account.id));
    const last=[...points].reverse().find(p=>p.value!==null);item.title+=' · '+(last?(last.label+' · '+(last.period||'周期未知')):'暂无数据');item.append(make('i'),make('span','',accountLabel(account)));return item;
  }));
  if(!valid.length){chartEmpty(container,series.length?'等待同步':'请选择账号');return;}
  const width=Math.max(300,container.clientWidth-24),height=container.clientHeight||190,left=54,right=width-12,top=12,bottom=height-30;
  const chart=svg('svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':metricLabel+'多账号快照对比'});
  chart.append(svg('title',{},metricLabel+' · 多账号对比'),svg('desc',{},preferences.trendType==='bar'?'按采集时间顺序等距排列，各列时间间隔不等。缺失值留空，不同统计周期的总量不可直接比较。':'按真实刷新时间对齐。缺失值留空，统计周期变化时断开曲线。不同统计周期的总量不可直接比较。'));
  const maximum=Math.max(0,...valid.map(p=>p.value)),minimum=Math.min(0,...valid.map(p=>p.value)),rawStep=(maximum-minimum||1)/3,power=Math.pow(10,Math.floor(Math.log10(rawStep))),step=([1,2,5,10].find(n=>n*power>=rawStep)||10)*power,floor=Math.floor(minimum/step)*step,ceiling=Math.ceil(maximum/step)*step||step;
  const zeroY=bottom-(0-floor)/(ceiling-floor)*(bottom-top);
  for(let i=0;i<4;i++){const y=top+i*(bottom-top)/3,label=ceiling-i*(ceiling-floor)/3;chart.append(svg('line',{x1:left,x2:right,y1:y,y2:y,stroke:'rgba(255,255,255,.08)','stroke-width':1}),svg('text',{x:left-9,y:y+4,fill:'rgba(255,255,255,.32)','font-size':10,'text-anchor':'end'},item.entries[0].metric.unit==='ratio'?Number((label*100).toFixed(1))+'%':Math.abs(label)>=10000?Number((label/10000).toFixed(1))+'万':Number(label.toPrecision(3))));}
  const times=all.map(p=>Date.parse(p.time)).filter(Number.isFinite),uniqueTimes=[...new Set(times)].sort((a,b)=>a-b),min=Math.min(...times),max=Math.max(...times),columnWidth=(right-left)/uniqueTimes.length,x=time=>preferences.trendType==='bar'?left+(uniqueTimes.indexOf(Date.parse(time))+.5)*columnWidth:max===min?(left+right)/2:left+(Date.parse(time)-min)/(max-min)*(right-left);
  series.forEach(({account,points})=>{
    const color=accountColor(account.id);let segment=[],previousPeriod=undefined;
    const flush=()=>{
      if(segment.length>1&&['line','area'].includes(preferences.trendType)){
        if(preferences.trendType==='area')chart.append(svg('polygon',{points:segment[0].split(',')[0]+','+zeroY+' '+segment.join(' ')+' '+segment.at(-1).split(',')[0]+','+zeroY,fill:color,'fill-opacity':.14}));
        chart.append(svg('polyline',{points:segment.join(' '),fill:'none',stroke:color,'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round'}));
      }segment=[];
    };
    points.forEach(p=>{
      if(p.value===null){flush();return;}
      const signature=JSON.stringify([p.period,p.label,p.scope]);if(previousPeriod!==undefined&&signature!==previousPeriod)flush();previousPeriod=signature;
      const px=x(p.time),py=bottom-(p.value-floor)/(ceiling-floor)*(bottom-top);segment.push(px+','+py);
      const index=series.findIndex(s=>s.account.id===account.id),barWidth=Math.max(.5,Math.min(22,columnWidth*.7/series.length));
      const circle=preferences.trendType==='bar'?svg('rect',{x:px+(index-(series.length-1)/2)*barWidth-barWidth/2,y:Math.min(py,zeroY),width:barWidth,height:Math.max(p.value===0?1:0,Math.abs(zeroY-py)),rx:1,fill:color,tabindex:0}):svg('circle',{cx:px,cy:py,r:preferences.trendType==='scatter'?4.5:3.5,fill:color,stroke:'#2c2c2e','stroke-width':1,tabindex:0});
      const description=accountLabel(account)+'，'+displayTime(p.time)+'，'+metricLabel+' '+(p.raw||format(p.value))+'，原指标 '+p.label+'，统计周期 '+(p.period||'未知');circle.setAttribute('aria-label',description);circle.append(svg('title',{},description));chart.append(circle);if(preferences.labels)chart.append(svg('text',{x:px,y:Math.max(10,py-8),fill:color,'font-size':10,'text-anchor':'middle'},(p.precision==='rounded_display'?'≈':'')+(p.raw||format(p.value))));
    });flush();
  });
  const ticks=preferences.trendType==='bar'?[...new Set([uniqueTimes[0],uniqueTimes[Math.floor((uniqueTimes.length-1)/2)],uniqueTimes.at(-1)])]:max===min?[min]:[min,min+(max-min)/2,max];
  ticks.forEach(time=>{const date=new Date(time),label=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});const text=svg('text',{x:x(date.toISOString()),y:height-8,fill:'rgba(255,255,255,.32)','font-size':10,'text-anchor':'middle'},label);text.append(svg('title',{},displayTime(time)));chart.append(text);});
  container.replaceChildren(chart);
}
function renderComposition(){
  const notes=selectedNotes(),parts=CreatorCharts.composition(notes),known=parts.filter(p=>p.value!==null),total=known.reduce((s,p)=>s+p.value,0),container=$('composition-chart');
  if(!known.length){chartEmpty(container,'暂无互动数据');return;}
  if(total===0){chartEmpty(container,'暂无互动');return;}
  const colors=preferences.interactionColors;
  if(preferences.compositionType==='bar'){
    const list=make('div','interaction-bars');parts.forEach((p,i)=>{const row=make('div','interaction-bar'),label=make('span','',p.label),track=make('div','interaction-track'),fill=make('i');fill.style.width=((p.value||0)/total*100)+'%';fill.style.background=colors[i];track.append(fill);const value=p.value===null?'—':format(p.value)+(p.partial?'*':'');row.append(label,track,make('strong','',value));row.title=p.value===null?'未读取':p.label+' '+value+'，占已读取互动 '+Number((p.value/total*100).toFixed(1))+'%';list.append(row);});container.replaceChildren(list);container.title='当前页已读取互动；缺失项保留为空。';return;
  }
  const wrap=make('div','donut-container'),chart=svg('svg',{viewBox:'0 0 160 160',role:'img','aria-label':'当前页已读取笔记互动构成'});chart.append(svg('title',{},'当前页笔记的点赞、评论、收藏和分享合计'));
  const circumference=2*Math.PI*57;let offset=0;
  parts.forEach((p,i)=>{if(p.value===null||p.value===0)return;const length=p.value/total*circumference,circle=svg('circle',{cx:80,cy:80,r:57,fill:'none',stroke:colors[i],'stroke-width':13,'stroke-dasharray':`${length} ${circumference-length}`,'stroke-dashoffset':-offset,transform:'rotate(-90 80 80)'});circle.append(svg('title',{},`${p.label} ${format(p.value)}，占已读取互动 ${Number((p.value/total*100).toFixed(1))}%`));chart.append(circle);offset+=length;});
  const center=make('div','donut-center');center.append(make('strong','',format(total)),make('span','','互动次数'));wrap.append(chart,center);
  const legend=make('div','composition-legend');parts.forEach((p,i)=>{const row=make('div','legend-row'),swatch=make('i','legend-swatch');swatch.style.background=colors[i];row.append(swatch,make('span','',p.label),make('strong','',p.value===null?'—':format(p.value)+(p.partial?'*':'')));legend.append(row);});container.replaceChildren(wrap,legend);
  if(parts.some(p=>p.partial||p.value===null))container.title='含缺失指标；只汇总已读取值，未将缺失项补零。';else container.removeAttribute('title');
}
function renderRanking(){
  const notes={notes:selectedNotes()},ranked=CreatorCharts.ranking(notes.notes,preferences.rankingLimit),container=$('note-chart');
  $('note-chart-caption').textContent=notes?`当前页 · 前 ${ranked.length} 条`:'当前筛选、当前页';
  if(!ranked.length){chartEmpty(container,'暂无笔记数据');return;}
  const max=Math.max(1,...ranked.map(n=>n.value));container.replaceChildren(...ranked.map(n=>{const row=make('div','note-bar-row'),title=make('span','note-bar-title',n.title);title.title=n.title;const bar=svg('svg',{viewBox:'0 0 100 5',preserveAspectRatio:'none',role:'img','aria-label':n.title+'，观看 '+(n.raw||n.value)});bar.append(svg('rect',{x:0,y:0,width:100,height:5,rx:2,fill:'rgba(255,255,255,.04)'}),svg('rect',{x:0,y:0,width:n.value/max*100,height:5,rx:2,fill:preferences.rankingColor}));row.append(title,bar,make('span','note-bar-value',(n.precision==='rounded_display'?'≈ ':'')+format(n.value)));return row;}));
}

let refreshComparisonAccount=null;
function renderRefreshComparison(){
  const accounts=selectedList(),select=$('refresh-comparison-account');
  if(!accounts.some(a=>a.id===refreshComparisonAccount))refreshComparisonAccount=accounts.find(a=>a.platform==='douyin')?.id||accounts[0]?.id||null;
  select.replaceChildren(...accounts.map(a=>{const option=make('option','',accountLabel(a));option.value=a.id;return option;}));select.value=refreshComparisonAccount||'';select.disabled=!accounts.length;
  const result=CreatorCharts.refreshComparison(state.snapshots,refreshComparisonAccount),container=$('refresh-comparison-table');
  $('refresh-comparison-times').textContent=result.current?'本次 '+displayTime(result.current.created_at)+(result.previous?' · 上次 '+displayTime(result.previous.created_at):' · 首次快照，等待下次刷新'):'每个账号独立比较最近两次已保存快照。';
  if(!result.rows.length){container.replaceChildren(empty(accounts.length?'暂无可对比指标':'请选择账号'));return;}
  container.replaceChildren(table(['指标','本次','上次','差值'],result.rows.map(row=>{
    const name=make('div','refresh-metric-name',row.label);name.title=({account:'账号概览',fans:'粉丝概览',overview:'首页概览',content:'稿件数量'}[row.kind]||row.kind);
    let delta='—';if(row.delta!==null){const ratio=row.current.unit==='ratio',change=ratio?row.delta*100:row.delta;delta=(row.approximate?'≈ ':'')+(change>0?'+':'')+format(Number(change.toFixed(6)))+(ratio?' 个百分点':row.current.unit==='seconds'?' 秒':'');if(row.percent!==null)delta+='（'+(row.percent>0?'+':'')+format(row.percent)+'%）';}
    const difference=make('span','refresh-delta '+(row.delta>0?'positive':row.delta<0?'negative':'neutral'),delta);difference.title=row.reason;
    return [name,numeric(row.current)+(row.current?.unit==='seconds'?' 秒':''),numeric(row.previous)+(row.previous?.unit==='seconds'?' 秒':''),difference];
  }),99));
}
$('refresh-comparison-account').addEventListener('change',event=>{refreshComparisonAccount=event.target.value;renderRefreshComparison();});

function renderMetricDictionary(){
  const rows=selectedList().flatMap(account=>{const snapshot=CreatorCharts.latestByAccount(state.snapshots,[account.id])[0];return (snapshot?.payload?.pages||[]).flatMap(page=>Object.entries(page.metrics||{}).map(([key,metric])=>{
    const item=CreatorMetrics.describe(account.platform,page,key,metric,snapshot.created_at),name=make('div','metric-definition-name',item.label);name.append(make('small','',item.kind));
    const period=make('div','metric-definition-period',item.periodLabel);period.append(make('small','',({current_visible_overview:'当前可见首页概览',current_page:'当前页',current_visible_page:'当前可见内容页',current_default_period:'后台当前默认范围'}[item.coverage]||'范围待确认')));
    const evidence=make('div','metric-definition-evidence',metric.precision==='rounded_display'?'近似显示值':metric.precision==='display_value'?'按页面显示读取':'精度待确认');evidence.append(make('small','',item.capturedAt?displayTime(item.capturedAt):'采集时间待确认'));
    const note=make('div','metric-definition-note',item.note);if(item.source){const source=make('small','',item.source);source.title=item.source;note.append(source);}
    return [accountLabel(account),name,numeric(metric)+(metric.unit==='seconds'?' 秒':''),period,evidence,note];
  }));});
  $('metric-dictionary-summary').textContent='指标说明';$('metric-dictionary-table').replaceChildren(rows.length?table(['平台 / 账号','原始指标 / 分类','当前值','统计周期 / 范围','精度 / 采集时间','含义与来源'],rows,99):empty('尚无指标口径','采集到真实数据后，展示原始名称、来源、范围和精度。'));
}
function renderData(){
  renderAccounts();
  const snapshot=latest(),account=page('account'),fans=page('fans'),notes=selectedSnapshots().some(s=>s.payload.pages.some(p=>p.kind==='notes'))?{notes:selectedNotes()}:null,m=account?.metrics||{},f=fans?.metrics||{};
  $('toolbar-freshness').textContent=snapshot?'上次同步 '+new Date(snapshot.captured_at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'尚未同步';
  $('page-subtitle').textContent=snapshot?'更新于 '+displayTime(snapshot.captured_at):'';
  dashboardMetrics=CreatorMetrics.dashboard(selectedList(),selectedSnapshots()).filter(item=>CreatorPreferences.isVisible(preferences,item.key));
  if(currentView==='overview')$('page-title').textContent=selectedList().length>1?'账号对比':selectedList().length?platformName(selectedList()[0].platform)+'概况':'数据概览';
  document.querySelector('.trend-panel h2').textContent=selectedList().length>1?'指标对比':'数据趋势';
  $('metrics').replaceChildren(...dashboardMetrics.map(item=>{
    const box=make('div','metric');box.dataset.metric=item.key;box.append(make('div','metric-label',item.label));
    if(item.multiple){item.entries.forEach(({account,metric,page,snapshot})=>{
      const row=make('div','metric-account');row.style.setProperty('--series-color',accountColor(account.id));row.title=accountLabel(account)+' · '+(page.period_raw||'总数 / 周期待确认')+' · '+displayTime(snapshot.created_at);
      row.append(make('i'),make('span','',accountLabel(account)),make('strong','',numeric(metric)+(metric.unit==='seconds'?' 秒':'')));box.append(row);
    });}else{
      const {metric,page}=item.entries[0],number=make('div','metric-value',numeric(metric));if(metric.unit==='seconds')number.append(make('small','','秒'));
      box.append(number,make('div','metric-caption',item.stock?'当前总数':page.period_raw||'周期待确认'));
    }
    return box;
  }));
  renderDisplayVisibility();
  $('period').textContent=selectedList().length>1?'各账号统计周期见图例；周期不同请勿直接比较':account?.period_raw?'账号统计周期：'+account.period_raw:'统计周期：等待首次读取';$('coverage').textContent=selectedList().length>1?selectedSnapshots().length+'/'+selectedList().length+' 个账号有真实数据':snapshot?'最近读取 '+snapshot.pages.length+'/'+(snapshot.expected_pages||3)+' 个页面':'尚无真实快照';
  const warnings=[...(snapshot?.errors||[]).map(e=>e.message),...(account?.warnings||[]),...selectedSnapshots().flatMap(s=>s.payload.pages.flatMap(p=>p.warnings||[]))];$('capture-warnings').hidden=!warnings.length;
  const warningList=make('ul');warnings.forEach(w=>warningList.append(make('li','',w)));$('warning-content').replaceChildren(warningList);
  const contents=CreatorCharts.contentSummary(selectedList(),state.snapshots),verifiedEmpty=contents.length>0&&contents.every(c=>c.status==='confirmed_empty');
  const statusText={confirmed_empty:'暂无作品',counts_and_page:'已更新',summary_only:'仅数量',current_page:'当前页',unavailable:'未获取'};
  $('notes-source').textContent=contents.length===1?accountLabel(contents[0].account):contents.length?contents.length+' 个账号':'';
  const contentColumns=[['posts_total','作品数'],['posts_published','已发布'],['posts_pending','审核中 / 进行中'],['posts_rejected','未通过']].filter(([key])=>key==='posts_total'||contents.some(c=>Number.isFinite(c.metrics[key]?.value)));
  $('content-summary').replaceChildren(contents.length?table(['账号',...contentColumns.map(c=>c[1]),'状态'],contents.map(c=>[accountLabel(c.account),...contentColumns.map(([key])=>{const metric=c.metrics[key],cell=make('span','',numeric(metric));cell.title=metric?metric.label+' · '+(c.page?.url||'')+' · '+displayTime(c.page.captured_at):'官方未提供或本次未读取，未补零';return cell;}),statusText[c.status]])):empty('请选择账号'));
  if(notes?.notes?.length)$('notes-table').replaceChildren(table(['笔记','曝光','观看','点击率','点赞','评论','收藏','涨粉'],notes.notes.map(n=>{const title=make('div','note-title',n.title);title.append(make('small','',n.published_at_raw));return [title,...['impressions','views','cover_ctr','likes','comments','favorites','followers_gained'].map(k=>numeric(n[k]))];})));
  else $('notes-table').replaceChildren(empty(verifiedEmpty?'暂无作品':notes?'当前筛选无内容':'暂无作品明细'));
  if(state.snapshots.length)$('history-table').replaceChildren(table(['账号','同步时间','状态','成功页面','详情'],state.snapshots.map(s=>{const details=make('details');details.append(make('summary','','查看来源'),make('pre','',JSON.stringify(s.payload,null,2)));return [state.accounts.find(a=>a.id===s.account_id)?accountLabel(state.accounts.find(a=>a.id===s.account_id)):s.account_id,displayTime(s.created_at),s.payload.status==='partial'?'部分成功':'同步完成',s.payload.pages.map(p=>({account:'账号',notes:'内容',content:'稿件数量',fans:'粉丝',overview:'首页概览'}[p.kind])).join(' / '),details];}),99));
  else $('history-table').replaceChildren(empty('暂无同步记录'));
  $('storage-path').textContent=state.data_path||'等待应用初始化';renderTrend();renderComposition();renderRanking();renderRefreshComparison();renderMetricDictionary();
}
async function load(){
  state=await invoke('get_state');loginPrompt.sync([...(state.topics?.login_notices||[]),...(state.sessions?.login_notices||[])]);if(currentView!=='topics'&&state.job.status==='partial')reportError(state.job.message);if(selectedAccounts===null)selectedAccounts=new Set(state.accounts.map(a=>a.id));
  const key=JSON.stringify([state.snapshots.map(s=>s.id),state.accounts,state.platforms,state.sessions]);if(key!==renderedData){renderedData=key;renderData();}const topicKey=JSON.stringify([state.topics,state.sessions]);if(topicKey!==renderedTopics){renderedTopics=topicKey;renderTopics();}renderJob();
}
async function connect(accountId){if(state.running||requestPending||state.job.status==='waiting_login')return;startDock();try{$('app-error').hidden=true;await invoke('connect_platform',{accountId});await load();}catch(error){reportError(error);dock.dismiss();}}
async function refresh(){
  if(state.running||requestPending||state.job.status==='waiting_login'||!selectedList().length)return;
  requestPending=true;startDock();$('app-error').hidden=true;state.job={status:'running',message:'正在后台连接所选账号…',step:0,total:selectedList().length*3,progress:3,updated_at:new Date().toISOString()};renderJob();
  try{await invoke('refresh_data',{accountIds:selectedIds()});}catch(error){await load().catch(()=>{});if(state.job.status!=='waiting_login')reportError(error);}finally{requestPending=false;await load().catch(reportError);}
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
    selectedAccounts.add(account.id);$('account-dialog').close();await load();await connect(account.id);
  }catch(error){$('account-form-error').textContent=String(error);$('account-form-error').hidden=false;}finally{$('save-account').disabled=false;}
});
$('trend-metric').addEventListener('change',event=>{trendMetric=event.target.value;renderTrend();});window.addEventListener('hashchange',route);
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
  const panels={trend:['.trend-panel',dashboardMetrics.length>0],composition:['.composition-panel',hasNotes],refreshComparison:['.refresh-comparison-panel',single&&dashboardMetrics.length>0],platformComparison:['.comparison-panel',single&&dashboardMetrics.length>0],dictionary:['.metric-dictionary',single&&dashboardMetrics.length>0],ranking:['.notes-panel',hasNotes]};
  for(const [key,[selector,available]] of Object.entries(panels))root.querySelector(selector).hidden=!available||!visible(key);
  const trendShown=!root.querySelector('.trend-panel').hidden,compositionShown=!root.querySelector('.composition-panel').hidden;
  root.querySelector('.chart-grid').hidden=!trendShown&&!compositionShown;
  root.querySelector('.chart-grid').classList.toggle('single-chart',trendShown!==compositionShown);
  root.querySelector('.chart-customize-line').hidden=!trendShown&&!compositionShown&&!hasNotes;
  $('metrics').hidden=!dashboardMetrics.length;
  $('display-empty').hidden=dashboardMetrics.length>0;
  $('display-empty').textContent=!selectedList().length?'请选择账号':single?'暂无数据':'暂无可对比指标';
}
function renderDisplaySettings(){
  const group=$('display-options');group.hidden=!preferences.customDisplay;
  group.replaceChildren(make('legend','','概览展示内容'),...Object.entries(CreatorPreferences.displayOptions).map(([key,title])=>{
    const label=make('label','display-option'),input=make('input','preference-toggle');input.type='checkbox';input.checked=preferences.displayItems[key];input.setAttribute('aria-label','展示'+title);
    input.addEventListener('change',()=>preferenceChanged({displayItems:{...preferences.displayItems,[key]:input.checked}}));label.append(make('span','',title),input);return label;
  }));
}
function renderSettings(){
  const privacy=location.hash==='#settings/privacy';$('settings-general').hidden=privacy;$('settings-privacy').hidden=!privacy;
  document.querySelectorAll('[data-settings-tab]').forEach(n=>{const active=(n.dataset.settingsTab==='privacy')===privacy;n.classList.toggle('active',active);if(active)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
  $('feature-settings').replaceChildren(
    settingRow('自定义数据展示','开启后选择概览中显示的指标与图表；关闭则展示全部，保留你的选择。',toggleControl('customDisplay','自定义数据展示')),
    settingRow('默认启动页面','下次打开应用时进入所选页面。',selectControl('默认启动页面',Object.entries(pageTitles).map(([id,name])=>[id,name]),preferences.startView,v=>preferenceChanged({startView:v}))),
    settingRow('图表数值标签','在账号对比图中直接显示已读取数值。',toggleControl('labels','显示图表数值标签')),
    settingRow('内容排行条数','仅限所选账号已采集的当前页，不会增加采集范围。',selectControl('内容排行条数',[5,10,20].map(n=>[n,'前 '+n+' 条']),preferences.rankingLimit,v=>preferenceChanged({rankingLimit:Number(v)}))),
    settingRow('减少动画','减少界面过渡；系统的减少动态效果设置仍然优先。',toggleControl('reduceMotion','减少动画')),
    settingRow('完成后自动收起进度','关闭后保留完成结果，可点击“收起”隐藏；错误提示始终保留。',toggleControl('autoHideProgress','完成后自动收起进度'))
  );
  renderDisplaySettings();
}
function renderChartPreview(){const box=$('chart-preview');if(!box)return;box.replaceChildren();for(const id of ['trend-chart','composition-chart']){const item=make('div','preview-plot');item.append(make('span','',id==='trend-chart'?'账号对比预览':'互动构成预览'));const clone=$(id).cloneNode(true);clone.removeAttribute('id');clone.querySelectorAll('[tabindex]').forEach(n=>n.removeAttribute('tabindex'));item.append(clone);box.append(item);}}
function openChartSettings(){
  const controls=$('chart-controls');controls.replaceChildren(
    settingRow('账号对比图','各账号保留原始统计周期；切换类型不改变数据。',selectControl('账号对比图类型',[['line','折线图'],['area','面积图'],['bar','柱状图'],['scatter','散点图']],preferences.trendType,v=>preferenceChanged({trendType:v}))),
    settingRow('互动构成图','仅汇总已读取的当前页指标。',selectControl('互动构成图类型',[['donut','圆环图'],['bar','条形图']],preferences.compositionType,v=>preferenceChanged({compositionType:v})))
  );
  const accountHeading=make('h3','','账号配色'),accountColors=make('div','color-options');
  state.accounts.forEach(a=>{const row=make('label','color-option');row.append(colorControl(accountLabel(a)+'配色',accountColor(a.id),c=>preferenceChanged({accountColors:{...preferences.accountColors,[a.id]:c}})),make('span','',accountLabel(a)));accountColors.append(row);});
  if(!state.accounts.length)accountColors.append(make('p','settings-intro','添加账号后可设置各账号颜色。'));
  const interactionHeading=make('h3','','互动指标配色'),interactionColors=make('div','color-options');
  ['点赞','评论','收藏','分享'].forEach((name,i)=>{const row=make('label','color-option');row.append(colorControl(name+'配色',preferences.interactionColors[i],c=>{const colors=[...preferences.interactionColors];colors[i]=c;preferenceChanged({interactionColors:colors});}),make('span','',name));interactionColors.append(row);});
  controls.append(accountHeading,accountColors,interactionHeading,interactionColors,settingRow('内容排行配色','应用于首页笔记表现图。',colorControl('内容排行配色',preferences.rankingColor,c=>preferenceChanged({rankingColor:c}))));
  renderChartPreview();$('chart-save-status').textContent='';if(!$('chart-dialog').open)$('chart-dialog').showModal();
}
['customize-charts','settings-customize'].forEach(id=>$(id).addEventListener('click',openChartSettings));
['close-chart-dialog','done-charts'].forEach(id=>$(id).addEventListener('click',()=>$('chart-dialog').close()));
$('reset-charts').addEventListener('click',()=>{const d=CreatorPreferences.defaults();preferenceChanged({trendType:d.trendType,compositionType:d.compositionType,accountColors:{},interactionColors:d.interactionColors,rankingColor:d.rankingColor});openChartSettings();});
document.body.classList.toggle('reduce-motion',preferences.reduceMotion);dock.setAutoHide(preferences.autoHideProgress);
if(!location.hash)location.hash=preferences.startView;

route();renderJob();renderData();renderTopics();load().catch(reportError);
