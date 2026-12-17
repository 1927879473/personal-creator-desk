// A separate invocation advances only a recognized, visible pager on a management route.
((result,advance) => {
  const routes={
    'creator.xiaohongshu.com':'/statistics/data-analysis',
    'creator.douyin.com':'/creator-micro/content/manage',
    'member.bilibili.com':'/platform/upload-manager/article'
  };
  if(location.protocol!=='https:'||routes[location.hostname]!==location.pathname)return result;
  if(result.status!=='ready'||!result.notes?.length)return result;
  const visible=n=>n.getClientRects().length>0;
  const pagers=Array.from(document.querySelectorAll('[class*="pagination" i],[class~="pager"],nav[aria-label="分页"]')).filter(visible);
  const controls=new Map();
  for(const root of pagers){
    const active=Array.from(root.querySelectorAll('[aria-current="page"],.active,.is-active,[class*="item-active"],[class*="itemActive"]')).filter(n=>visible(n)&&/^\d+$/.test(n.innerText.trim()));
    if(active.length!==1)continue;
    for(const el of root.querySelectorAll('button,[role="button"],li')){
      if(!visible(el)||el.closest('form,a,[contenteditable="true"]')||el.querySelector('a[href]'))continue;
      const label=(el.getAttribute('aria-label')||el.title||el.innerText||'').trim();
      if(!/^(下一页|Next(?: page)?)$/i.test(label))continue;
      if(el.matches('li')&&el.querySelector('button,[role="button"]'))continue;
      controls.set(el,Number(active[0].innerText.trim()));
    }
  }
  // Douyin may append cards below the fold without rendering a numbered pager.
  if(!controls.size&&result.platform==='douyin'&&result.kind==='content'&&
      location.hostname==='creator.douyin.com'&&(result.notes.length<result.metrics?.posts_total?.value||result.work_scan?.metadataOnly>0)){
    const dates=new Set(result.notes.map(n=>n.published_at_raw).filter(Boolean));
    const anchors=Array.from(document.querySelectorAll('time,span,div,p')).filter(n=>
      n.textContent.length<=70&&[...dates].some(d=>n.textContent.trim().replace(/日\s*/,'日 ').includes(d))&&visible(n));
    const last=anchors.at(-1);
    if(!last)return result;
    let box=last.parentElement;
    while(box&&box!==document.body){
      if(box.clientHeight>100&&box.scrollHeight>box.clientHeight+2&&
        /^(auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY)&&
        anchors.every(n=>box.contains(n)))break;
      box=box.parentElement;
    }
    if(!box||box===document.body)box=document.scrollingElement;
    if(!box)return result;
    const limit=Math.max(0,box.scrollHeight-box.clientHeight);
    const top=Math.max(0,Math.round(box.scrollTop));
    result.pager={mode:'scroll',page:1,enabled:true,top,limit,
      dateCount:result.work_scan?.dates??dates.size};
    if(advance===-1){
      // Retain part of the old viewport for lists that recycle DOM nodes.
      const target=Math.min(limit,top+Math.max(1,Math.floor(box.clientHeight*.72)));
      if(target>top)box.scrollTop=target;
      result.advanced=true;
    }
    return result;
  }
  if(controls.size!==1)return result;
  const [[button,page]]=controls;
  const enabled=!button.closest(':disabled,[aria-disabled="true"],[class*="disabled" i]');
  result.pager={page,enabled};
  if(advance&&advance===page&&enabled){
    button.click();
    result.advanced=true;
  }
  return result;
})
