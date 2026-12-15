(() => {
  'use strict';
  const platform='__CAPTURE_PLATFORM__',kind='content';
  const config={
    xiaohongshu:{host:'creator.xiaohongshu.com',path:'/new/note-manager',label:'全部',scope:'note_management_header_count',pattern:/(?:^|\n)全部\s*(\d[\d,]*)\s*\n已发布\s*\n审核中\s*\n未通过(?:\n|$)/g},
    douyin:{host:'creator.douyin.com',path:'/creator-micro/content/manage',label:'作品',scope:'content_management_header_count',pattern:/(?:^|\n)作品\s*[（(]\s*(\d[\d,]*)\s*[）)]\s*\n作品合集(?:\n|$)/g}
  }[platform];
  if(!config||location.hostname!==config.host)return {status:'wrong_origin'};
  const text=document.body?.innerText||'';
  if(/访问过于频繁|请完成验证|滑动验证|安全验证|拖动滑块|验证后继续/.test(text))return {status:'verification_required'};
  if(/扫码登录|短信登录|密码登录|登录即同意|请先登录|登录后即可/.test(text)||document.querySelector('input[type="password"],input[type="tel"]'))return {status:'needs_login'};
  if(location.pathname!==config.path)return {status:'loading',diagnostics:{reason:'wrong_content_route',kind}};
  const navigation=platform==='xiaohongshu'?/笔记管理/.test(text)&&/数据看板/.test(text):/内容管理/.test(text)&&/数据中心/.test(text);
  if(!navigation)return {status:'loading',diagnostics:{reason:'content_navigation_missing',kind}};
  if(Array.from(document.querySelectorAll('input')).some(input=>/搜索/.test(input.placeholder||'')&&input.value?.trim()))return {status:'loading',diagnostics:{reason:'content_search_active',kind}};
  const normalized=text.split(/\n+/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean).join('\n');
  const matches=Array.from(normalized.matchAll(config.pattern));
  if(matches.length!==1)return {status:'loading',diagnostics:{reason:'content_header_ambiguous',kind,count:matches.length}};
  const raw=matches[0][1],value=Number(raw.replace(/,/g,''));
  if(!Number.isSafeInteger(value)||value<0)return {status:'loading',diagnostics:{reason:'content_count_invalid',kind}};
  // The counter alone can be an initial zero. Require rendered content for a
  // positive count, or an explicit empty-state message for a zero count.
  // Preview controls use an accessibility label rather than visible text in
  // Douyin. Visible publication dates and metric labels confirm rendered cards.
  const rendered=platform==='xiaohongshu'?/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(normalized):/\d{4}年\d{1,2}月\d{1,2}日/.test(normalized)&&/播放/.test(normalized)&&/点赞/.test(normalized);
  const empty=/(?:^|\n)(?:暂无作品|暂无笔记|暂无内容|还没有发布作品|还没有发布笔记)(?:\n|$)/.test(normalized);
  if(value===0?!empty||rendered:!rendered||empty)return {status:'loading',diagnostics:{reason:'content_not_settled',kind}};
  const metrics={posts_total:{value,raw_display:raw,label:config.label,unit:'count',precision:'display_value',metric_window:config.scope+'_v1',evidence:{label:config.label,value:raw,kind:'management_header_count'}}};
  return {status:'ready',platform,kind,url:location.origin+location.pathname,title:document.title,metrics,notes:[],content_state:value===0?'confirmed_empty':'summary_only',period_raw:null,content_scope:config.scope,captured_at:new Date().toISOString(),source_kind:'official_page_dom',coverage:config.scope,validation:'creator_content_counts_v2',warnings:['仅记录管理页原始作品数量；不等同公开作品数量，各审核状态数量未提供。','不按当前页条数推算总量；未采集草稿或验证分页全量。']};
})()
