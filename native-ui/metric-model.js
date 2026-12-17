(function(root){
  'use strict';
  const definitions={
    impressions:['曝光','触达计数'],views:['观看','内容消费计数'],plays:['播放','内容消费计数'],
    followers:['总粉丝','时点存量'],followers_added:['新增粉丝','区间新增'],followers_net:['净增粉丝','区间净变化'],
    cover_ctr:['封面点击率','比率'],video_completion_rate:['视频完播率','比率'],avg_watch_seconds:['平均观看时长','时长'],total_watch_seconds:['观看总时长','时长'],followers_lost:['流失粉丝','区间流失'],
    posts:['投稿量','区间计数'],five_second_completion_rate:['5秒完播率','比率'],two_second_bounce_rate:['2秒跳出率','比率'],returning_followers:['回访粉丝','区间计数'],medal_followers:['领取勋章粉丝数','平台专属'],charging_followers:['充电粉丝数','平台专属'],
    posts_total:['管理页数量','管理页计数'],posts_published:['已发布','管理页计数'],posts_pending:['审核中 / 进行中','管理页计数'],posts_rejected:['未通过','管理页计数'],
    likes:['点赞','互动计数'],comments:['评论','互动计数'],favorites:['收藏','互动计数'],shares:['分享','互动计数'],
    profile_visits:['主页访问','访问计数'],coins:['投币','平台专属'],danmaku:['弹幕','平台专属']
  };
  function describe(platform,page,key,metric,capturedAt){
    const definition=definitions[key]||[key,'定义待确认'],present=Number.isFinite(metric?.value),period=page?.period_raw||null;
    const window=period?'explicit_period':key==='followers'?'stock':['lifetime','label_total_unverified'].includes(metric?.metric_window)?'cumulative_label':'unknown';
    return {platform,key,label:metric?.label||definition[0],family:definition[0],kind:definition[1],unit:metric?.unit||'unknown',
      value:present?metric.value:null,raw:metric?.raw_display||null,precision:metric?.precision||'unknown',
      period,window,periodLabel:period|| (window==='stock'?'时点存量 · 采集时点见时间':window==='cumulative_label'?'累计名称 · 统计范围待确认':'统计周期待确认'),
      coverage:page?.coverage||'范围待确认',source:page?.url||'',sourceKind:page?.source_kind||'unknown',capturedAt:page?.captured_at||capturedAt||null,
      note:definition[1]==='管理页计数'?'管理页原始计数，不等于公开作品数；不从当前页或其他状态推算':definition[1]==='平台专属'?'平台专属指标，保留原名':key==='followers_net'?'净增含流入与流出，不等同新增粉丝':key==='followers_added'?'新增粉丝不等同净增粉丝':key==='followers'?'账号粉丝存量；不是累计新增关注人数':key==='views'||key==='plays'?'观看与播放定义未核实一致，仅并列展示':'保留平台原始定义，不跨平台累加'};
  }
  function assess(items){
    const present=items.filter(m=>m.value!==null),missing=items.length-present.length;
    const result=(status,label,reason)=>({status,label,reason,present:present.length,missing});
    if(!present.length)return result('missing','暂无数据','未采集的指标保持为空，不补零。');
    if(present.length===1)return result('single','单账号观测','只有一个账号有此指标；其余账号未参与比较。');
    if(new Set(present.map(m=>m.platform)).size>1)return result('parallel','仅并列展示','平台原生指标定义尚未核实一致，不做同口径排名或合计。');
    if(new Set(present.map(m=>JSON.stringify([m.key,m.label,m.unit,m.kind]))).size>1)return result('parallel','口径不同','指标名称、单位或含义不同，仅保留原始值。');
    if(present.every(m=>m.period&&m.period===present[0].period))return result('conditional','同平台同周期','可并列比较当前可见范围；仍需核对账号筛选条件，不做跨平台合计。');
    return result('pending','周期待核对','统计周期未知、不一致，或采集时点不同，不做同口径排名。');
  }
  function dashboard(accounts,snapshots){
    const byAccount=accounts.map(account=>{
      const snapshot=snapshots.find(s=>s.account_id===account.id),items=new Map();
      for(const page of snapshot?.payload?.pages||[]){
        if(!['account','fans','overview'].includes(page.kind))continue;
        for(const [field,metric] of Object.entries(page.metrics||{})){
          if(!Number.isFinite(metric?.value))continue;
          const canonical=field==='plays'?'views':field;
          const entry={account,snapshot,page,field,metric,canonical,id:page.kind+':'+field};
          // Prefer the dedicated fan page over an overview occurrence.
          if(!items.has(canonical)||(page.kind==='fans'&&!page.previousCapture))items.set(canonical,entry);
        }
      }
      return items;
    });
    const priority=['views','impressions','followers','followers_added','followers_net','likes','comments','favorites','shares','coins','danmaku'],multiple=accounts.length>1,keys=[...new Set(byAccount.flatMap(m=>[...m.keys()]))].sort((a,b)=>(priority.includes(a)?priority.indexOf(a):99)-(priority.includes(b)?priority.indexOf(b):99));
    return keys.flatMap(key=>{
      const entries=byAccount.map(m=>m.get(key));
      if(multiple&&entries.some(e=>!e))return [];
      const known=entries.filter(Boolean);if(!known.length)return [];
      const first=known[0];
      if(multiple){
        const followerStock=key==='followers'&&known.every(e=>e.metric.unit==='count');
        const sameScope=known.every(e=>e.account.platform===first.account.platform&&e.field===first.field&&e.metric.label===first.metric.label&&e.metric.unit===first.metric.unit&&e.page.kind===first.page.kind&&e.metric.metric_window===first.metric.metric_window&&e.page.period_raw&&e.page.period_raw===first.page.period_raw);
        if(!followerStock&&!sameScope)return [];
      }
      return [{key,id:first.id,label:key==='followers'?'粉丝总数':first.metric.label||definitions[first.field]?.[0]||first.field,entries:known,multiple,stock:key==='followers'}];
    });
  }
  root.CreatorMetrics={describe,assess,definitions,dashboard};
})(typeof window!=='undefined'?window:globalThis);
