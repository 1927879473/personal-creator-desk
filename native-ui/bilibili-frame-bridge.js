(() => {
  'use strict';
  const origin='https://member.bilibili.com';
  if(location.origin!==origin)return;
  const pathPattern=/^\/york\/data-center-web\/dataCenter\/(video|audience)$/;
  const containerPattern=/^\/york\/data-center-web(?:\/|$)/;
  const requestType='creator-desk:bili-read:v1',replyType='creator-desk:bili-result:v1';
  const capture=(kind)=>{
    /*__BILIBILI_CAPTURE__*/
  };
  if(window.parent!==window){
    if(!containerPattern.test(location.pathname))return;
    window.addEventListener('message',event=>{
      const data=event.data;
      if(event.source!==window.parent||event.origin!==origin||data?.type!==requestType||typeof data.nonce!=='string'||!['account','fans'].includes(data.kind))return;
      if(!pathPattern.test(location.pathname))return;
      const expected=location.pathname.endsWith('/audience')?'fans':'account';
      if(data.kind!==expected)return;
      // Only normalized, scoped metric results return to the official parent.
      window.parent.postMessage({type:replyType,nonce:data.nonce,kind:data.kind,result:capture(data.kind)},origin);
    });
    return;
  }
  if(window.__creatorBiliBridge)return;
  const pending=new Map(),cache=new Map();let serial=0;
  function candidates(){
    return [...document.querySelectorAll('iframe')].flatMap(frame=>{
      try{const url=new URL(frame.src,origin);return url.origin===origin&&containerPattern.test(url.pathname)?[{frame,path:url.pathname}]:[];}catch(_){return [];}
    });
  }
  window.addEventListener('message',event=>{
    const data=event.data;
    if(![origin,'null'].includes(event.origin)||data?.type!==replyType||typeof data.nonce!=='string')return;
    const entry=pending.get(data.nonce);if(!entry||entry.kind!==data.kind||entry.source!==event.source)return;
    if(!candidates().some(c=>c.frame.contentWindow===event.source&&c.path===entry.path))return;
    const result=data.result;
    if(!result||result.platform!=='bilibili'||result.kind!==entry.kind||result.status!=='ready'||result.source_kind!=='official_page_dom'||result.validation!=='creator_context_v3')return;
    let url;try{url=new URL(result.url);}catch(_){return;}
    if(url.origin!==origin||!pathPattern.test(url.pathname)||(url.pathname.endsWith('/audience')?'fans':'account')!==entry.kind||!result.period_raw||JSON.stringify(result).length>100000)return;
    cache.set(entry.kind,{result,source:event.source,path:entry.path,at:Date.now()});pending.delete(data.nonce);
  });
  Object.defineProperty(window,'__creatorBiliBridge',{value:Object.freeze({
    read(kind){
      const now=Date.now(),frames=candidates();
      for(const [nonce,entry] of pending)if(now-entry.at>2500)pending.delete(nonce);
      for(const item of frames){
        if(item.path.endsWith('/audience')&&kind!=='fans')continue;
        if(item.path.endsWith('/video')&&kind!=='account')continue;
        const source=item.frame.contentWindow;if(!source)continue;
        if(![...pending.values()].some(p=>p.source===source&&p.kind===kind)){
          const nonce=String(now)+':'+String(++serial);pending.set(nonce,{source,kind,path:item.path,at:now});
          source.postMessage({type:requestType,nonce,kind},'*');
        }
      }
      const item=cache.get(kind);
      return item&&now-item.at<2500&&frames.some(f=>f.frame.contentWindow===item.source&&f.path===item.path)?item.result:null;
    },
    diagnostics(){return {frames:candidates().map(c=>c.path),all_frames:[...document.querySelectorAll('iframe')].map(f=>{try{const u=new URL(f.src,origin);return {host:u.hostname,path:u.pathname};}catch(_){return {invalid:true};}}),pending:pending.size};}
  }),configurable:false,writable:false});
})();
