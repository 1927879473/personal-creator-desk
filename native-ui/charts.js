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
    return {metric:page?.metrics?.[field],period:page?.period_raw||null,field};
  }
  function trend(snapshots,key){
    return [...snapshots].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||a.id-b.id).map(s=>{
      const {metric,period,field}=observation(s,key);
      return {time:s.created_at,value:value(metric),raw:metric?.raw_display||null,precision:metric?.precision||null,period,label:metric?.label||field,scope:metric?.metric_window||'unknown'};
    });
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
      const rows=notes?.notes||(content?.works_version===2?content.notes:[])||[];
      return {account,page:content||notes||null,metrics,notes:rows,status:confirmed?'confirmed_empty':content&&rows.length?'counts_and_page':content?'summary_only':notes?'current_page':'unavailable'};
    });
  }
  function workRows(accounts,snapshots){
    return contentSummary(accounts,snapshots).flatMap(({account,notes})=>{
      const earlier=snapshots.filter(s=>s.account_id===account.id).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[1];
      const previous=earlier?contentSummary([account],[earlier])[0].notes:[];
      const identity=n=>n.platform_note_id?'id:'+n.platform_note_id:n.title&&n.published_at_raw?JSON.stringify([n.title,n.published_at_raw]):null;
      return notes.map(note=>{
        const key=identity(note),matches=previous.filter(n=>identity(n)===key);
        const before=key&&matches.length===1&&notes.filter(n=>identity(n)===key).length===1?matches[0]:null;
        return {account,note,before};
      });
    });
  }
  function filterWorks(rows,query,sort){
    const term=query.trim().toLowerCase();
    const result=rows.filter(({note})=>note.title.toLowerCase().includes(term));
    if(sort==='default')return result;
    return result.sort((a,b)=>(value(b.note[sort])??-Infinity)-(value(a.note[sort])??-Infinity));
  }
  function ranking(notes,limit=5){return notes.map(n=>({title:n.title,value:value(n.views),raw:n.views?.raw_display||null,precision:n.views?.precision})).filter(n=>n.value!==null).sort((a,b)=>b.value-a.value).slice(0,[5,10,20].includes(limit)?limit:5);}
  function comparison(snapshots,accounts,selected,key){
    return accounts.filter(a=>selected.includes(a.id)).map(account=>({account,points:trend(snapshots.filter(s=>s.account_id===account.id),key)}));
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
  root.CreatorCharts={workRows,filterWorks,localDay,inRange,nearestOnDay,contentSummary,refreshComparison,trend,comparison,latestByAccount,observation,composition,ranking,value};
})(typeof window!=='undefined'?window:globalThis);
