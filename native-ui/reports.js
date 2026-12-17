(function(root){
  'use strict';
  const day=CreatorCharts.localDay;
  function range(kind,date){
    if(kind==='all')return ['',''];
    const a=new Date(date+'T12:00:00');
    if(!date||day(a)!==date)throw Error('请选择有效日期');
    if(kind==='week')a.setDate(a.getDate()-(a.getDay()+6)%7);
    else a.setDate(1);
    const b=new Date(a);
    if(kind==='week')b.setDate(b.getDate()+6);
    else b.setMonth(b.getMonth()+1,0);
    return [day(a),day(b)];
  }
  const time=t=>day(t)+' '+new Date(t).toTimeString().slice(0,8);
  const num=m=>Number.isFinite(m?.value)?m.value:null;
  const status=s=>s.payload.status==='partial'?'部分更新':'已更新';
  function sheets(accounts,history,kind,date){
    const [start,end]=range(kind,date);
    const summary=[['平台','账号','所选区间','指标','首次采集','末次采集','首值','末值','变化','单位','说明']];
    const detail=[['平台','账号','采集时间','官方统计周期','指标','值','单位','原始显示','刷新状态','字段']];
    const works=[['平台','账号','采集时间','作品标题','发布时间','观看/播放','点赞','评论','收藏','分享','投币','弹幕','近似值字段','作品 ID']];
    const keys=['views','likes','comments','favorites','shares','coins','danmaku'];
    for(const a of accounts){
      const prefix=[({xiaohongshu:'小红书',douyin:'抖音',bilibili:'B站'})[a.platform]||a.platform,a.name];
      const records=history.filter(s=>s.account_id===a.id).map(s=>{
        const clean=CreatorCharts.latestByAccount([s],[a.id])[0];
        const pages=clean.payload.pages.filter(p=>{
          const d=day(p.retried_at||s.created_at);
          return d&&(!start||(d>=start&&d<=end));
        });
        return {...clean,payload:{...clean.payload,pages}};
      }).filter(s=>s.payload.pages.length).sort((x,y)=>Date.parse(x.created_at)-Date.parse(y.created_at)||x.id-y.id);
      if(!records.length)continue;
      const unit=m=>({count:'次/个',ratio:'比例（0–1）',seconds:'秒'})[m?.unit]||m?.unit||'';
      const groups=new Map();
      for(const s of records){
        for(const p of s.payload.pages){
          for(const [key,m] of Object.entries(p.metrics||{})){
            if(num(m)===null)continue;
            const field=p.kind+':'+key;
            detail.push([...prefix,time(p.retried_at||s.created_at),p.period_raw||'',m.label||key,m.value,unit(m),m.raw_display||'',status(s),field]);
            if(!groups.has(field))groups.set(field,[]);
            groups.get(field).push({s,p,m});
          }
        }
        const c=CreatorCharts.contentSummary([a],[s])[0];
        for(const n of c.notes){
          const approx=keys.flatMap((k,i)=>n[k]?.precision==='rounded_display'?[works[0][5+i]]:[]);
          works.push([...prefix,time(c.workPage?.retried_at||s.created_at),n.title||'',n.published_at_raw||'',...keys.map(k=>num(n[k])),approx.join('、'),n.platform_note_id||'']);
        }
      }
      for(const [key,items] of groups){
        const first=items[0],last=items.at(-1);
        const stamp=x=>x.p.retried_at||x.s.created_at;
        const same=items.every(({p,m})=>p.period_raw===first.p.period_raw&&m.unit===first.m.unit&&m.label===first.m.label&&m.metric_window===first.m.metric_window);
        const ok=items.length>1&&same&&Date.parse(stamp(last))>Date.parse(stamp(first));
        const approx=[first,last].some(x=>x.m.precision==='rounded_display');
        const reason=items.length===1?'仅一次有效记录':ok?'首末有效记录之差':'周期或口径变化，未比较';
        summary.push([...prefix,start?start+' 至 '+end:'全部时间',last.m.label||key,time(stamp(first)),time(stamp(last)),first.m.value,last.m.value,
          ok?Number((last.m.value-first.m.value).toPrecision(12)):null,unit(last.m),reason+(approx?'（含近似值）':'')]);
      }
    }
    if(detail.length===1&&works.length===1)throw Error('所选区间没有采集记录');
    return [summary,detail,works];
  }
  root.CreatorReports={range,sheets};
})(globalThis);
