(function(root){
  'use strict';
  const value=m=>m&&Number.isFinite(m.value)?m.value:null;
  function safeSnapshot(snapshot){
    const platform=snapshot?.payload?.platform,pages=snapshot?.payload?.pages||[];
    const invalid=p=>platform==='douyin'?p.kind==='overview'&&p.validation==='visible_label_value_only':platform==='bilibili'&&p.validation==='scoped_visible_fields_v2'&&/^https:\/\/member\.bilibili\.com\/york\//.test(p.url||'');
    const unreliable=p=>platform==='douyin'&&p.kind==='account'&&p.metrics?.comments?.value<0;
    if(!pages.some(p=>invalid(p)||unreliable(p)))return snapshot;
    const clean=p=>{
      if(!unreliable(p))return p;
      const metrics={...p.metrics};
      delete metrics.comments;
      return {...p,metrics};
    };
    return {...snapshot,payload:{...snapshot.payload,pages:pages.map(p=>invalid(p)?{...p,metrics:{},warnings:[...(p.warnings||[]),'旧版采集区域或账号上下文未核实，请重新刷新；旧记录不参与分析。']}:clean(p))}};
  }
  const findPage=(snapshot,kind)=>snapshot?.payload?.pages?.find(p=>p.kind===kind);
  function observation(snapshot,key){
    snapshot=safeSnapshot(snapshot);
    const qualified=key.includes(':'),[requestedKind,requestedField]=qualified?key.split(':'):[];
    const page=qualified?findPage(snapshot,requestedKind):findPage(snapshot,key==='followers'?'fans':'account')||findPage(snapshot,'overview');
    const platform=snapshot?.payload?.platform;
    const field=qualified?requestedField:key==='views'&&platform&&platform!=='xiaohongshu'?'plays':key;
    return {metric:page?.metrics?.[field],period:page?.period_raw||null,field,retriedAt:page?.retried_at};
  }
  function trend(snapshots,key){
    const points=[...snapshots].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||a.id-b.id).map(s=>{
      const {metric,period,field,retriedAt}=observation(s,key);
      return {time:retriedAt||s.created_at,unit:metric?.unit,platform:s.payload?.platform,value:value(metric),raw:metric?.raw_display||null,precision:metric?.precision||null,period,label:metric?.label||field,scope:metric?.metric_window||'unknown'};
    });
    // Attach the previous refresh before filtering by date. Never skip a missing reading.
    return points.map((point,i)=>({...point,change:i?rangeChange([points[i-1],point]):null}));
  }
  function rangeChange(points){
    if(points.length<2)return null;
    const first=points[0],last=points[points.length-1];
    if(!(Date.parse(last.time)>Date.parse(first.time))||!Number.isFinite(first.value)||!Number.isFinite(last.value))return null;
    const fields=['platform','unit','scope','period','label'];
    if(points.some(p=>Number.isFinite(p.value)&&fields.some(field=>p[field]!==first[field])))return null;
    return {from:first.time,to:last.time,delta:last.value-first.value,unit:last.unit,
      approximate:[first,last].some(p=>p.precision==='rounded_display')};
  }
  function composition(notes){
    return [['likes','点赞'],['comments','评论'],['favorites','收藏'],['shares','分享']].map(([key,label])=>{
      const values=notes.map(n=>value(n[key])),read=values.filter(v=>v!==null);
      return {key,label,value:read.length?read.reduce((a,b)=>a+b,0):null,partial:read.length>0&&read.length<notes.length};
    });
  }
  function contentSummary(accounts,snapshots){
    return accounts.map(account=>{
      const snapshot=latestByAccount(snapshots,[account.id])[0],pages=snapshot?.payload?.pages||[];
      const content=pages.find(p=>p.kind==='content'&&['creator_content_counts_v1','creator_content_counts_v2'].includes(p.validation)),notes=pages.find(p=>p.kind==='notes');
      const metrics=content?.metrics||{},keys=['posts_total','posts_published','posts_pending','posts_rejected'];
      const confirmed=content?.content_state==='confirmed_empty'&&(content.validation==='creator_content_counts_v2'?metrics.posts_total?.value===0:keys.every(k=>metrics[k]?.value===0));
      const rows=notes?.notes?.length?notes.notes:(content?.works_version===2?content.notes:[])||[];
      return {account,workPage:notes?.notes?.length?notes:content,page:content||notes||null,metrics,notes:rows,status:confirmed&&!rows.length?'confirmed_empty':content&&rows.length?'counts_and_page':content?'summary_only':notes?'current_page':'unavailable'};
    });
  }
  function allWorksEmpty(contents){
    return contents.length>0&&contents.every(c=>c.status==='confirmed_empty');
  }
  const workIdentity=n=>n.platform_note_id?'id:'+n.platform_note_id:n.title&&n.published_at_raw?JSON.stringify([n.title,n.published_at_raw]):null;
  function workHistory(account,note,snapshots){
    const key=workIdentity(note);
    if(!key)return [];
    const history=snapshots.filter(s=>s.account_id===account.id&&(!s.payload.platform||s.payload.platform===account.platform))
      .sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||a.id-b.id);
    const points=history.map(s=>{
      const summary=contentSummary([account],[s])[0];
      const matches=summary.notes.filter(n=>workIdentity(n)===key);
      const source=s.payload.pages.find(p=>p.notes===summary.notes);
      return {time:source?.retried_at||source?.captured_at||s.created_at,period:source?.period_raw||null,note:matches.length===1?matches[0]:null};
    });
    if(!points.at(-1)?.note)return [];
    return points.slice(points.findIndex(p=>p.note));
  }
  function workRows(accounts,snapshots){
    return contentSummary(accounts,snapshots).flatMap(({account,notes})=>{
      const earlier=snapshots.filter(s=>s.account_id===account.id).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[1];
      const previous=earlier?contentSummary([account],[earlier])[0].notes:[];
      const identity=workIdentity;
      return notes.map(note=>{
        const key=identity(note),matches=previous.filter(n=>identity(n)===key);
        const before=key&&matches.length===1&&notes.filter(n=>identity(n)===key).length===1?matches[0]:null;
        return {account,note,before};
      });
    });
  }
  function hasWorkMetrics(note){
    return ['views','likes','comments','favorites','shares','coins','danmaku'].some(key=>value(note[key])!==null);
  }
  function filterWorks(rows,query,sort,coverage='all'){
    const term=query.trim().toLowerCase();
    const result=rows.filter(({note})=>note.title.toLowerCase().includes(term)&&
      (coverage==='all'||(coverage==='measured')===hasWorkMetrics(note)));
    if(sort==='default')return result;
    return result.sort((a,b)=>(value(b.note[sort])??-Infinity)-(value(a.note[sort])??-Infinity));
  }
  function overviewInsights(items,comparison,notes){
    const visible=new Map(items.flatMap(item=>item.entries.map(entry=>[entry.id,item.label])));
    const up=[],down=[];
    for(const row of comparison.rows){
      if(!visible.has(row.key)||!Number.isFinite(row.delta)||row.delta===0)continue;
      (row.delta>0?up:down).push(visible.get(row.key));
    }
    let top=null,ties=0;
    for(const note of notes){
      const views=value(note.views);
      if(!note.title?.trim()||views===null||views<=0)continue;
      if(!top||views>top.views.value){top=note;ties=1;}
      else if(views===top.views.value)ties++;
    }
    return {up,down,top,ties};
  }
  function ranking(notes,limit=5){return notes.map(n=>({title:n.title,value:value(n.views),raw:n.views?.raw_display||null,precision:n.views?.precision})).filter(n=>n.value!==null).sort((a,b)=>b.value-a.value).slice(0,[5,10,20].includes(limit)?limit:5);}
  function comparison(snapshots,accounts,selected,key){
    return accounts.filter(a=>selected.includes(a.id)).map(account=>({account,points:trend(snapshots.filter(s=>s.account_id===account.id),key)}));
  }
  // Only the single-account dashboard can display a previous page. Keep raw snapshots intact.
  function dashboardSnapshots(history,ids){
    const current=latestByAccount(history,ids);
    const latest=current[0];
    if(ids.length!==1||latest?.payload?.status!=='partial')return current;
    const pages=[...latest.payload.pages];
    const failed=new Set((latest.payload.errors||[]).map(e=>e.kind));
    const prior=history.filter(s=>s.account_id===ids[0]&&(Date.parse(s.created_at)<Date.parse(latest.created_at)||(s.created_at===latest.created_at&&s.id<latest.id))&&s.payload.platform===latest.payload.platform)
      .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id);
    for(const kind of ['account','overview','fans']){
      if(!failed.has(kind)||pages.some(p=>p.kind===kind))continue;
      for(const s of prior){
        const page=findPage(safeSnapshot(s),kind);
        if(!Object.values(page?.metrics||{}).some(m=>value(m)!==null))continue;
        pages.push({...page,previousCapture:page.retried_at||s.created_at});
        break;
      }
    }
    return [{...latest,payload:{...latest.payload,pages}}];
  }
  function latestByAccount(snapshots,selected){
    return selected.flatMap(id=>{
      const latest=[...snapshots].filter(s=>s.account_id===id).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[0];
      return latest?[safeSnapshot(latest)]:[];
    });
  }

  function refreshComparison(snapshots,accountId){
    const ordered=snapshots.filter(s=>s.account_id===accountId).map(safeSnapshot).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id),current=ordered[0],previous=ordered[1];
    const flatten=snapshot=>new Map((snapshot?.payload?.pages||[]).flatMap(page=>Object.entries(page.metrics||{}).map(([key,metric])=>[page.kind+':'+key,{key,kind:page.kind,metric,period:page.period_raw||null}])));
    const now=flatten(current),before=flatten(previous),keys=[...new Set([...now.keys(),...before.keys()])];
    const rows=keys.map(key=>{
      const a=now.get(key),b=before.get(key),m=a?.metric,n=b?.metric;
      const row={key,label:m?.label||n?.label||a?.key||b?.key,kind:a?.kind||b?.kind,current:m||null,previous:n||null,period:a?.period||null,previousPeriod:b?.period||null,delta:null,percent:null,approximate:m?.precision==='rounded_display'||n?.precision==='rounded_display',status:'missing',reason:'本次或上次未读取此字段'};
      if(!previous){row.status='first';row.reason='首次采集，等待下次刷新';return row;}
      if(value(m)===null||value(n)===null)return row;
      const scope=metric=>['lifetime','label_total_unverified'].includes(metric.metric_window)&&metric.window_verified!==true?'label_total_unverified':metric.metric_window||'unknown';
      if(current.payload.platform!==previous.payload.platform||(m.unit||'')!==(n.unit||'')||(m.label||'')!==(n.label||'')||scope(m)!==scope(n)){row.status='changed';row.reason='指标名称、单位或统计口径变化，不计算差值';return row;}
      if(a.period!==b.period){row.status='changed';row.reason='统计周期变化，不计算差值';return row;}
      row.delta=m.value-n.value;
      const lifetime=m.metric_window==='lifetime'&&m.window_verified===true&&n.window_verified===true;row.status=a.period||lifetime?'comparable':'observation';
      row.reason=a.period?'相同统计周期：'+a.period:lifetime?'已核实的累计指标':scope(m)==='label_total_unverified'?'名称含累计含义，统计范围待确认，仅快照之差':'统计周期未知，仅表示两次快照之差';
      if(row.status==='comparable'&&n.value>0&&m.value>=0&&m.unit!=='ratio')row.percent=row.delta/n.value*100;
      return row;
    });
    return {current:current||null,previous:previous||null,rows};
  }
  function localDay(time){
    const date=new Date(time);
    if(!Number.isFinite(date.getTime()))return '';
    return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  }
  function inRange(points,range,start,end,now=new Date()){
    if(range==='all')return points;
    if(range!=='custom'){
      const first=new Date(now);
      first.setDate(first.getDate()-Number(range)+1);
      start=localDay(first);
      end=localDay(now);
    }
    return points.filter(p=>{
      const day=localDay(p.time);
      return day&&day>=start&&day<=end;
    });
  }
  // Match real observations on the same local day, including missing values.
  function nearestOnDay(points,time){
    const target=Date.parse(time),day=localDay(time);
    let best=null,distance=Infinity;
    for(const p of points){
      const gap=Math.abs(Date.parse(p.time)-target);
      if(gap<distance&&localDay(p.time)===day){best=p;distance=gap;}
    }
    return best;
  }
  function markerDestination(index,count,key){
    if(!count||index<0||index>=count)return null;
    switch(key){
      case 'ArrowLeft':return Math.max(0,index-1);
      case 'ArrowRight':return Math.min(count-1,index+1);
      case 'Home':return 0;
      case 'End':return count-1;
      default:return null;
    }
  }
  function adjacentObservation(series,index,key,anchor){
    const step=key==='ArrowUp'?-1:key==='ArrowDown'?1:0;
    if(!step||index<0||index>=series.length)return null;
    for(let i=index+step;i>=0&&i<series.length;i+=step){
      const points=series[i].points;
      const point=points.includes(anchor)?anchor:nearestOnDay(points,anchor.time);
      if(Number.isFinite(point?.value))return point;
    }
    return null;
  }
  root.CreatorCharts={hasWorkMetrics,workHistory,dashboardSnapshots,adjacentObservation,markerDestination,rangeChange,overviewInsights,allWorksEmpty,workRows,filterWorks,localDay,inRange,nearestOnDay,contentSummary,refreshComparison,trend,comparison,latestByAccount,observation,composition,ranking,value};
})(typeof window!=='undefined'?window:globalThis);
