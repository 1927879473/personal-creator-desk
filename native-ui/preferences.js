(function(root){
  'use strict';
  const colors=['#0a84ff','#64d2ff','#bf5af2','#ff9f0a','#30d158','#ff6482'];
  const displayOptions={...Object.fromEntries(Object.entries(root.CreatorMetrics?.definitions||{}).filter(([key])=>key!=='plays').map(([key,definition])=>[key,definition[0]])),impressions:'曝光数',views:'观看 / 播放',cover_ctr:'封面点击率',avg_watch_seconds:'平均观看时长',followers:'粉丝数',followers_added:'新增粉丝数',trend:'跨平台账号对比图',composition:'互动构成图',refreshComparison:'本次与上次刷新',platformComparison:'平台与账号对照',dictionary:'指标口径',ranking:'笔记表现'};
  const defaults=()=>({trendType:'line',compositionType:'donut',accountColors:{},interactionColors:['#0a84ff','#64d2ff','#bf5af2','#ff9f0a'],labels:false,rankingLimit:5,rankingColor:'#0a84ff',startView:'overview',reduceMotion:false,autoHideProgress:true,customDisplay:false,displayItems:Object.fromEntries(Object.keys(displayOptions).map(key=>[key,true]))});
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
  function read(storage){try{return normalize(JSON.parse(storage.getItem('creator-desk.preferences.v1')));}catch(_){return defaults();}}
  function write(storage,value){const normalized=normalize(value);storage.setItem('creator-desk.preferences.v1',JSON.stringify(normalized));return normalized;}
  root.CreatorPreferences={defaults,normalize,read,write,colors,displayOptions,isVisible:(preferences,key)=>!preferences.customDisplay||preferences.displayItems[key]!==false};
})(typeof window!=='undefined'?window:globalThis);
