(() => {
  'use strict';
  const source='__TOPIC_SOURCE__';
  if(source==='weibo'&&['passport.weibo.com','login.sina.com.cn'].includes(location.hostname)){
    const loginText=document.body?.innerText||'';
    return {status:/扫码登录|短信登录|密码登录|验证码登录|请先登录/.test(loginText)?'needs_login':'loading'};
  }
  const validPage=source==='douyin'?location.hostname==='www.douyin.com'&&/^\/hot\/?$/.test(location.pathname):source==='bilibili'?location.hostname==='www.bilibili.com'&&/^\/v\/popular\/rank\/all\/?$/.test(location.pathname):source==='weibo'?location.hostname==='s.weibo.com'&&location.pathname==='/top/summary':source==='baidu'?location.hostname==='top.baidu.com'&&location.pathname==='/board'&&new URLSearchParams(location.search).get('tab')==='realtime':source==='kuaishou'?location.hostname==='www.kuaishou.com'&&location.pathname==='/brilliant':false;
  if(!validPage)return {status:'wrong_origin'};
  const text=document.body?.innerText||'';
  // Detect challenge instructions as standalone UI text, not phrases inside
  // news descriptions (e.g. a story mentioning stronger safety verification).
  if(/(?:^|\n)\s*(?:百度安全验证|请完成验证(?:后继续)?|访问过于频繁|安全验证|滑动验证|拖动滑块)(?:[，。！!：:]|\s|$)/.test(text))return {status:'verification_required'};
  const rows=[],seen=new Set();
  function add(row){if(!row.title||row.title.length>300||!row.url||seen.has(row.url))return;seen.add(row.url);rows.push({...row,display_order:rows.length});}
  function heat(raw){const m=/^([\d,]+(?:\.\d+)?)\s*(万|亿)?$/.exec(raw||'');return m?{heat_display:raw.trim(),heat_value:Number(m[1].replace(/,/g,''))*(m[2]==='亿'?100000000:m[2]==='万'?10000:1),heat_precision:m[2]?'rounded_display':'display_value'}:{heat_display:null,heat_value:null,heat_precision:null};}
  if(source==='bilibili'){
    for(const row of document.querySelectorAll('li.rank-item')){
      const link=row.querySelector('.info > a.title'),title=link?.innerText?.trim(),url=link?.href;
      if(!title||!url)continue;
      const rankRaw=row.getAttribute('data-rank')||row.querySelector('.num')?.innerText?.trim()||'';
      const rank=/^\d+$/.test(rankRaw)?Number(rankRaw):null;
      add({title,url,rank,pinned:false,heat_display:null,heat_value:null,heat_precision:null,
        metrics_raw:Array.from(row.querySelectorAll('.detail-state .data-box')).map(n=>n.innerText.trim()).filter(Boolean).slice(0,3)});
    }
  }else if(source==='weibo'){
    if(!/微博热搜/.test(text))return {status:/登录|注册/.test(text)?'needs_login':'loading'};
    for(const row of document.querySelectorAll('table tr')){
      const link=row.querySelector('.td-02 > a'),rankRaw=row.querySelector('.td-01')?.innerText?.trim()||'';
      if(!link||!/^https:\/\/s\.weibo\.com\/weibo\?/.test(link.href))continue;
      const raw=row.querySelector('.td-02 > span')?.innerText?.trim()||'',number=(/([\d,]+(?:\.\d+)?\s*(?:万|亿)?)$/.exec(raw)||[])[1]||null;
      const pinned=!!row.querySelector('.icon-top'),rank=/^\d+$/.test(rankRaw)?Number(rankRaw):null;
      if(!pinned&&rank===null)continue;
      add({title:link.innerText.trim(),url:link.href,rank,pinned,...heat(number),metrics_raw:[]});
    }
  }else if(source==='baidu'){
    if(!/热搜榜/.test(text))return {status:'loading'};
    for(const row of document.querySelectorAll('a[data-rank-body]')){
      const title=row.querySelector('[data-rank-title-text]')?.innerText?.trim(),badge=row.querySelector('[data-rank-badge]');
      const rankRaw=badge?.getAttribute('data-rank')||badge?.innerText?.trim()||'',rank=/^\d+$/.test(rankRaw)?Number(rankRaw):null;
      const pinned=!!row.querySelector('[aria-label="置顶"]'),raw=row.querySelector('[data-rank-count]')?.firstElementChild?.innerText?.trim()||null;
      if(!pinned&&rank===null)continue;
      add({title,url:row.href,rank,pinned,...heat(raw),metrics_raw:[]});
    }
  }else if(source==='kuaishou'){
    if(!/短视频热榜/.test(text))return {status:/扫码登录|验证码登录/.test(text)?'needs_login':'loading'};
    for(const row of document.querySelectorAll('.video-card.video-item')){
      const link=row.querySelector('a.video-card-main'),title=row.querySelector('.video-info-title')?.innerText?.trim();
      const pinned=!!row.querySelector('.rank-icon--top'),rankRaw=row.querySelector('.rank-info')?.innerText?.trim()||'',rank=/^\d+$/.test(rankRaw)?Number(rankRaw):null;
      if(!link||!pinned&&rank===null)continue;
      const raw=(/([\d,.]+\s*(?:万|亿)?)\s*热度/.exec(row.querySelector('.info-text')?.innerText||'')||[])[1]||null;
      add({title,url:link.href,rank,pinned,...heat(raw),metrics_raw:[]});
    }
  }else{
    for(const link of document.querySelectorAll('a[href*="/hot/"]')){
      const row=link.closest('li');if(!row||!link.querySelector('h3'))continue;
      const title=link.innerText.trim(),url=link.href,badge=row.firstElementChild,badgeText=badge?.innerText?.trim()||'';
      const images=Array.from(badge?.querySelectorAll('img')||[]).map(i=>i.getAttribute('src')||'');
      const iconRank=images.map(src=>/\/hot_top(\d+)\.svg(?:\?|$)/.exec(src)).find(Boolean);
      const rank=/^\d+$/.test(badgeText)?Number(badgeText):iconRank?Number(iconRank[1]):null;
      const pinned=images.some(src=>/\/up\.svg(?:\?|$)/.test(src));
      const heat=/([\d,.]+\s*(?:万|亿)?)\s*热度/.exec(row.innerText||'');let heat_value=null;
      if(heat){const raw=heat[1].replace(/[,\s]/g,'');heat_value=Number(raw.replace(/[万亿]$/,''))*(raw.endsWith('亿')?100000000:raw.endsWith('万')?10000:1);}
      add({title,url,rank,pinned,heat_display:heat?heat[1].trim():null,heat_value,heat_precision:heat?(/[万亿]/.test(heat[1])?'rounded_display':'display_value'):null,metrics_raw:[]});
    }
  }
  if(!rows.length){
    if(/扫码登录|短信登录|密码登录|请先登录/.test(text))return {status:'needs_login'};
    return {status:'loading'};
  }
  return {status:'ready',source_id:source,source_kind:'official_page_dom',board_url:location.origin+location.pathname,
    captured_at:new Date().toISOString(),coverage:'current_rendered_board',rows:rows.slice(0,100)};
})()
