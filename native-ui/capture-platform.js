(() => {
  'use strict';
  const platform='__CAPTURE_PLATFORM__',kind='__CAPTURE_KIND__';
  const host={douyin:'creator.douyin.com',bilibili:'member.bilibili.com'}[platform];
  if(!host||location.hostname!==host)return {status:'wrong_origin'};
  const outerText=document.body?.innerText||'';
  if(/访问过于频繁|请完成验证|滑动验证|安全验证|拖动滑块|验证后继续/.test(outerText))return {status:'verification_required'};
  if(/扫码登录|短信登录|密码登录|扫码登入|登录后即可|请先登录/.test(outerText)||document.querySelector('input[type="password"],input[type="tel"]'))return {status:'needs_login'};
  // Login recognition must not depend on whether an individual metric parsed.
  if(platform==='bilibili'&&kind==='auth'&&/内容管理|稿件管理/.test(outerText)&&/数据中心/.test(outerText)&&/成为UP主的第\s*\d+\s*天/.test(outerText))return {status:'authenticated',kind,url:location.origin+location.pathname};
  if(platform==='bilibili'&&kind==='content'){
    if(location.pathname!=='/platform/upload-manager/article')return {status:'loading',diagnostics:{reason:'wrong_content_route',kind}};
    const tokens=outerText.split(/\n+/).map(s=>s.trim()).filter(Boolean);
    if(!tokens.includes('视频管理')||!tokens.includes('图文管理')||!tokens.some(s=>/^全部稿件(?:\s|$)/.test(s))||!/成为UP主的第\s*\d+\s*天/.test(outerText))return {status:'loading',diagnostics:{reason:'content_not_initialized',kind}};
    const search=document.querySelector('input[placeholder="搜索稿件"]');
    if(search?.value?.trim())return {status:'loading',diagnostics:{reason:'content_search_active',kind}};
    const metrics={};
    for(const [key,label] of Object.entries({posts_total:'全部稿件',posts_published:'已发布',posts_pending:'进行中',posts_rejected:'未通过'})){
      const matches=[];
      for(let i=0;i<tokens.length;i++){
        const match=new RegExp('^'+label+'\\s+(\\d[\\d,]*)$').exec(tokens[i]);
        const raw=match?.[1]||(tokens[i]===label&&/^\d[\d,]*$/.test(tokens[i+1]||'')?tokens[i+1]:null);
        if(raw!==null)matches.push(raw);
      }
      if(matches.length!==1)return {status:'loading',diagnostics:{reason:'content_count_ambiguous',kind,label}};
      const value=Number(matches[0].replace(/,/g,''));
      if(!Number.isSafeInteger(value)||value<0)return {status:'loading',diagnostics:{reason:'content_count_invalid',kind}};
      metrics[key]={value,label,raw_display:matches[0],unit:'count',precision:'display_value',metric_window:'video_management_stock_v1',evidence:{label,value:matches[0],kind:'video_management_status_count'}};
    }
    const emptyText=tokens.includes('一个稿件都没有，请换个筛选条件');
    const allEmpty=Object.values(metrics).every(m=>m.value===0);
    // A zero tab count alone may be an initialization placeholder. An explicit
    // empty-state message and consistent counts must also be rendered.
    if(metrics.posts_total.value!==metrics.posts_published.value+metrics.posts_pending.value+metrics.posts_rejected.value||allEmpty&&!emptyText||!allEmpty&&emptyText)return {status:'loading',diagnostics:{reason:'content_count_not_settled',kind}};
    return {status:'ready',platform,kind,url:location.origin+location.pathname,title:document.title,metrics,notes:[],content_state:allEmpty?'confirmed_empty':'summary_only',period_raw:null,captured_at:new Date().toISOString(),source_kind:'official_page_dom',coverage:'video_management_status_counts',validation:'creator_content_counts_v1',warnings:allEmpty?[]:['已读取稿件数量；单条作品字段与分页尚未验证，未采集明细。']};
  }
  if(platform==='bilibili'&&kind!=='auth'&&typeof window!=='undefined'&&window.parent===window&&window.__creatorBiliBridge){const bridged=window.__creatorBiliBridge.read(kind);if(bridged)return bridged;}
  let source=document;
  if(platform==='bilibili'){
    for(const frame of document.querySelectorAll('iframe')){
      try{const url=new URL(frame.src,location.origin);if(url.hostname===host&&/^\/york\/data-center-web\/dataCenter\/(video|audience)$/.test(url.pathname)&&frame.contentDocument?.body){source=frame.contentDocument;break;}}catch(_){}
    }
  }
  const fullText=source.body?.innerText||'';
  if(/请完成验证|滑动验证|安全验证/.test(fullText))return {status:'verification_required'};
  const lines=fullText.split(/\n+/).map(t=>t.replace(/[\uE000-\uF8FF]/g,'').trim()).filter(Boolean);
  function section(start,end){const a=lines.indexOf(start);if(a<0)return null;const b=end?lines.indexOf(end,a+1):-1;return lines.slice(a,b<0?undefined:b);}
  let tokens,fields;
  const isAuth=kind==='auth';
  if(platform==='douyin'){
    if(isAuth){tokens=section('账号总览','互动管理')||section('作品数据','粉丝分析');fields={plays:['播放量','总播放量'],profile_visits:['主页访问量'],followers_net:['净增粉丝','粉丝净增']};}
    else if(kind==='account'){tokens=section('作品数据','粉丝分析');fields={plays:['总播放量'],likes:['总点赞量'],shares:['总分享量'],comments:['总评论量'],posts:['投稿量'],five_second_completion_rate:['5秒完播率'],two_second_bounce_rate:['2秒跳出率'],cover_ctr:['封面点击率'],avg_watch_seconds:['平均播放时长']};}
    else if(kind==='fans'){tokens=section('粉丝数据','粉丝画像');fields={followers:['总粉丝量'],followers_net:['粉丝净增'],followers_added:['吸粉量'],followers_lost:['脱粉量'],returning_followers:['回访粉丝量']};}
    else return {status:'unsupported_scope'};
  }else{
    if(isAuth){tokens=lines;fields={plays:['播放量'],followers:['粉丝总数']};}
    else if(kind==='account'){tokens=section('核心数据概览','收益数据');fields={plays:['播放量'],profile_visits:['空间访客'],followers_net:['净增粉丝'],likes:['点赞'],favorites:['收藏'],coins:['硬币'],comments:['评论'],danmaku:['弹幕'],shares:['分享']};}
    else if(kind==='fans'&&location.pathname==='/platform/home'){tokens=section('粉丝概览','今日粉丝数变化');fields={followers:['粉丝总数']};}
    else if(kind==='fans'){tokens=section('数据概览','粉丝粘性');fields={followers:['粉丝总数'],followers_added:['新增关注'],followers_net:['净增粉丝'],followers_lost:['取消关注'],medal_followers:['领取勋章粉丝数'],charging_followers:['充电粉丝数']};}
    else return {status:'unsupported_scope'};
  }
  if(platform==='bilibili'&&!isAuth&&location.pathname.startsWith('/york/')&&!(typeof window!=='undefined'&&window.parent!==window))return {status:'loading',diagnostics:{reason:'standalone_context_unverified',kind}};
  if(!tokens)return {status:'loading',diagnostics:{reason:'section_not_found',kind,source:source===document?'page':'embedded',bridge:typeof window!=='undefined'?window.__creatorBiliBridge?.diagnostics():null}};
  const text=tokens.join('\n'),allLabels=Object.values(fields).flat();
  function parse(raw,label){
    const match=/^([+-]?\d[\d,]*(?:\.\d+)?)\s*(万|亿)?\s*(%|秒|s)?$/i.exec(raw.trim());if(!match)return null;
    const unit=match[3]==='%'?'ratio':match[3]?'seconds':'count';
    let value=Number(match[1].replace(/,/g,''))*(match[2]==='万'?10000:match[2]==='亿'?100000000:1);if(unit==='ratio')value/=100;
    if(!Number.isFinite(value))return null;
    return {value,raw_display:raw.trim(),label,precision:match[2]?'rounded_display':'display_value',unit,metric_window:label==='总粉丝量'||label==='粉丝总数'?'stock_v2':'account_period_v2'};
  }
  function read(label){
    const results=[];
    for(let i=0;i<tokens.length;i++)if(tokens[i]===label){let raw=tokens[i+1]||'';if(/^(万|亿|%|秒|s)$/.test(tokens[i+2]||''))raw+=' '+tokens[i+2];const result=parse(raw,label);if(result)results.push(result);}
    // Duplicate labels are ambiguous even if only one neighbouring value parses.
    if(tokens.filter(t=>t===label).length===1&&results.length===1)return {...results[0],evidence:{label,value:results[0].raw_display,kind:'scoped_adjacent_label_value'}};
    // A DOM card may put its value before its label. Only accept a unique card
    // whose complete text occurs inside the selected account/fan section.
    const cards=[];
    for(const node of source.querySelectorAll('span,div,p,dt')){
      if(node.innerText?.trim()!==label)continue;
      let card=node.parentElement;
      for(let depth=0;card&&depth<2;depth++,card=card.parentElement){
        const parts=(card.innerText||'').split(/\n+/).map(s=>s.trim()).filter(Boolean);
        if(parts.length>8||!parts.length||!text.includes(parts.join('\n'))||allLabels.filter(l=>parts.includes(l)).length!==1)continue;
        const values=parts.map(v=>parse(v,label)).filter(Boolean);if(values.length===1){cards.push(values[0]);break;}
      }
    }
    if(cards.length===1)return {...cards[0],evidence:{label,value:cards[0].raw_display,kind:'scoped_single_metric_card'}};
    return null;
  }
  const metrics={};for(const [key,labels] of Object.entries(fields))for(const label of labels){const result=read(label);if(result){metrics[key]=result;break;}}
  const navigation=platform==='douyin'?/内容管理|作品管理/.test(outerText)&&/数据中心/.test(outerText):/内容管理|稿件管理/.test(outerText)&&/创作中心|数据中心/.test(outerText);
  if(isAuth)return {status:navigation&&Object.keys(metrics).length?'authenticated':'loading',kind,url:location.origin+location.pathname};
  if(!Object.keys(metrics).length)return {status:'loading',diagnostics:{reason:'fields_not_found',kind,source:source===document?'page':'embedded',recognized_labels:allLabels.filter(label=>tokens.includes(label))}};
  const dates=/(?:统计周期|数据时间|数据范围)\s*[:：]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*(?:至|~|～|—|-)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/.exec(text);
  const days=platform==='bilibili'?(text.match(/近\s*(?:7|30|90)\s*天|昨日/)||[])[0]?.replace(/\s/g,''):null;
  const updated=platform==='bilibili'?(text.match(/更新至\s*\d{1,2}月\d{1,2}日/)||[])[0]?.replace(/\s/g,''):null;
  const period=dates?dates[1]+' 至 '+dates[2]:days&&updated?days+' · '+updated:null;
  if(platform==='bilibili'&&kind==='account'&&!period)return {status:'loading',diagnostics:{reason:'data_not_initialized',kind}};
  return {status:'ready',kind,platform,url:location.origin+location.pathname+location.search,title:document.title,metrics,notes:[],period_raw:period,captured_at:new Date().toISOString(),source_kind:'official_page_dom',coverage:'current_visible_'+kind,validation:platform==='bilibili'?'creator_context_v3':'scoped_visible_fields_v2',warnings:['只读取已显示的账号数据区域，不含单条最新作品或收益。','未实现作品明细、粉丝画像或历史回补；跨平台保留原始口径。',...(period?[]:['页面未确认统计周期；仅保留快照。'])]};
})()
