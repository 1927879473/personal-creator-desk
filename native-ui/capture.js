(() => {
  'use strict';
  const kind = '__CAPTURE_KIND__';
  if (location.hostname !== 'creator.xiaohongshu.com') return {status:'wrong_origin'};
  const text = document.body?.innerText || '';
  if (/访问过于频繁|请完成验证|滑动验证|安全验证|拖动滑块/.test(text)) return {status:'verification_required'};
  if ((/短信登录|扫码登录|登录即同意/.test(text) || document.querySelector('input[type="tel"]')) && !/数据总览|粉丝数据概览|笔记基础信息/.test(text)) return {status:'needs_login'};
  if (kind === 'auth') {
    const loggedIn = /数据看板/.test(text) && /笔记管理/.test(text) && /账号状态正常|账号诊断|粉丝数据概览|笔记数据总览|笔记基础信息|仅支持查看近半年/.test(text);
    return {status:loggedIn?'authenticated':'loading',kind,url:location.origin+location.pathname};
  }
  const tokens = text.split(/\n+/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const numeric = /^[+-]?[\d,]+(?:\.\d+)?\s*(?:万|亿)?\s*(?:%|秒|小时|s)?$/;
  function parse(raw) {
    const cleaned=raw.replace(/,/g,'').replace(/\s/g,'');
    const m=/^([+-]?\d+(?:\.\d+)?)(万|亿)?(%|秒|小时|s)?$/.exec(cleaned);
    if(!m) return null;
    let value=Number(m[1]);if(m[2]==='万')value*=10000;if(m[2]==='亿')value*=100000000;if(m[3]==='%')value/=100;if(m[3]==='小时')value*=3600;
    return {value,raw_display:raw,precision:m[2]?'rounded_display':'display_value',unit:m[3]==='%'?'ratio':m[3]?'seconds':'count'};
  }
  function metric(label) {
    const positions=tokens.map((t,i)=>t===label?i:-1).filter(i=>i>=0);
    for(const i of positions.reverse()) {
      for(let j=i+1;j<Math.min(tokens.length,i+4);j++) {
        if(/环比|数据|来源/.test(tokens[j]))break;
        if(numeric.test(tokens[j])) {
          let raw=tokens[j];if(/^(万|亿|%|秒|小时)$/.test(tokens[j+1]||''))raw+=' '+tokens[j+1];
          return parse(raw);
        }
      }
    }
    const escaped=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const m=new RegExp('(?:^|\\n)'+escaped+'[：:]?\\s*([\\d,.]+\\s*(?:万|亿)?\\s*(?:%|秒|小时)?)').exec(text);
    return m?parse(m[1].trim()):null;
  }
  const labels=kind==='fans'?{followers:'总粉丝数',followers_added:'新增粉丝数',followers_lost:'流失粉丝数'}:
    {impressions:'曝光数',views:'观看数',cover_ctr:'封面点击率',avg_watch_seconds:'平均观看时长',total_watch_seconds:'观看总时长',video_completion_rate:'视频完播率'};
  const metrics={};for(const [key,label] of Object.entries(labels)){const value=metric(label);if(value)metrics[key]={...value,label};}
  const notes=[];
  if(kind==='notes') {
    const seen=new Set();
    for(const tr of document.querySelectorAll('table tr')) {
      const cells=Array.from(tr.querySelectorAll('td')).map(td=>td.innerText.trim());
      if(cells.length<7||!cells[0].includes('发布于'))continue;
      const key=cells.slice(0,7).join('|');if(seen.has(key))continue;seen.add(key);
      const meta=cells[0].split(/发布于/),title=meta[0].trim(),published_at_raw=meta.slice(1).join('发布于').trim();
      const note={title,published_at_raw,platform_note_id:null,metric_window:'unknown',metric_cutoff_at:null,raw_cells:cells};
      const keys=['impressions','views','cover_ctr','likes','comments','favorites','followers_gained','shares','avg_watch_seconds','danmaku_count'];
      keys.forEach((key,i)=>{if(i+1<cells.length-1)note[key]=parse(cells[i+1]);});
      notes.push(note);
    }
  }
  const period=(/统计周期\s*([\d-]+\s*至\s*[\d-]+)/.exec(text)||[])[1]||null;
  const updated=(/数据(?:最后)?更新(?:时间|至)\s*[:：]?\s*([\d-]+\s+[\d:]+)/.exec(text)||[])[1]||null;
  const publication_filters=kind==='notes'?Array.from(document.querySelectorAll('input')).map(i=>i.value).filter(v=>/^\d{4}-\d{2}-\d{2}$/.test(v)):[];
  const emptyNotes=kind==='notes'&&/暂无(?:笔记|数据)|没有符合条件|共\s*0\s*条/.test(text);
  const ready=kind==='notes'?(notes.length>0||emptyNotes):Object.keys(metrics).length>=2;
  if(!ready)return {status:'loading',kind,url:location.href};
  return {status:'ready',kind,url:location.origin+location.pathname,title:document.title,metrics,notes,period_raw:period,data_updated_at_raw:updated,
    publication_filter_start:publication_filters[0]||null,publication_filter_end:publication_filters[1]||null,
    captured_at:new Date().toISOString(),source_kind:'official_page_dom',
    coverage:kind==='notes'?'current_visible_page':'current_default_period',
    warnings:kind==='notes'?['仅当前筛选的当前页，尚未验证分页全量；不代表全部历史笔记。','笔记 ID 缺失，按本次快照保存；指标统计窗口未知。']:['页面以万或亿显示的指标是近似值，保留原文。','使用后台当前默认统计周期，未重算平台比率。']};
})()
