(function(root){
  'use strict';
  const colors=['#0a84ff','#64d2ff','#bf5af2','#ff9f0a','#30d158','#ff6482'];
  const displayOptions={...Object.fromEntries(Object.entries(root.CreatorMetrics?.definitions||{}).filter(([key])=>key!=='plays').map(([key,definition])=>[key,definition[0]])),impressions:'曝光数',views:'观看 / 播放',cover_ctr:'封面点击率',avg_watch_seconds:'平均观看时长',followers:'粉丝数',followers_added:'新增粉丝数',insights:'刷新摘要',trend:'数据趋势',composition:'作品互动'};
  const commonItems=new Set(['views','followers','followers_added','followers_net','likes','comments','favorites','shares','coins','danmaku','insights','trend','composition']);
  const defaults=()=>({displayRevision:2,trendType:'line',compositionType:'donut',accountColors:{},interactionColors:['#0a84ff','#64d2ff','#bf5af2','#ff9f0a'],labels:false,rankingLimit:5,rankingColor:'#0a84ff',startView:'overview',reduceMotion:false,autoHideProgress:true,customDisplay:false,displayItems:Object.fromEntries(Object.keys(displayOptions).map(key=>[key,true]))});
  const color=(v,fallback)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:fallback;
  function normalize(value){
    const d=defaults(),v=value&&typeof value==='object'?value:{};
    for(const [key,allowed] of Object.entries({trendType:['line','area','bar','scatter'],compositionType:['donut','bar'],rankingLimit:[5,10,20],startView:['overview','topics','notes','sources','history','settings']}))if(allowed.includes(v[key]))d[key]=v[key];
    for(const key of ['labels','reduceMotion','autoHideProgress','customDisplay'])if(typeof v[key]==='boolean')d[key]=v[key];
    for(const key of Object.keys(displayOptions))if(typeof v.displayItems?.[key]==='boolean')d.displayItems[key]=v.displayItems[key];
    d.rankingColor=color(v.rankingColor,d.rankingColor);
    d.interactionColors=d.interactionColors.map((c,i)=>color(v.interactionColors?.[i],c));
    if(v.accountColors&&typeof v.accountColors==='object')for(const [id,c] of Object.entries(v.accountColors))if(id.length<=160&&/^#[0-9a-f]{6}$/i.test(c))Object.defineProperty(d.accountColors,id,{value:c,enumerable:true,writable:true,configurable:true});
    return d;
  }
  function read(storage){try{const saved=JSON.parse(storage.getItem('creator-desk.preferences.v1')),value=normalize(saved);if(saved&&saved.displayRevision!==2)for(const key of Object.keys(displayOptions))if(!commonItems.has(key))value.displayItems[key]=false;return value;}catch(_){return defaults();}}
  function write(storage,value){const normalized=normalize(value);storage.setItem('creator-desk.preferences.v1',JSON.stringify(normalized));return normalized;}
  const viewKey='creator-desk.overview.v1';
  function readOverview(storage,accounts){
    let saved;
    try{saved=JSON.parse(storage.getItem(viewKey));}catch(_){}
    const ids=accounts.map(a=>a.id);
    const wanted=Array.isArray(saved?.ids)?saved.ids:null;
    const selected=wanted?ids.filter(id=>wanted.includes(id)):ids;
    const range=['7','30','90','custom'].includes(saved?.range)?saved.range:'all';
    const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
    const dates=validDay(saved?.start)&&validDay(saved?.end)&&saved.start<=saved.end;
    return {
      ids:selected.length||wanted?.length===0?selected:ids,
      metric:typeof saved?.metric==='string'&&/^[a-z_]{1,80}$/.test(saved.metric)?saved.metric:'views',
      range:range==='custom'&&!dates?'all':range,
      start:dates?saved.start:null,end:dates?saved.end:null
    };
  }
  function writeOverview(storage,{ids,metric,range,start,end}){
    storage.setItem(viewKey,JSON.stringify({ids,metric,range,start,end}));
  }
  root.CreatorPreferences={readOverview,writeOverview,defaults,normalize,read,write,colors,displayOptions,isVisible:(preferences,key)=>preferences.customDisplay?preferences.displayItems[key]!==false:commonItems.has(key)};
})(typeof window!=='undefined'?window:globalThis);
