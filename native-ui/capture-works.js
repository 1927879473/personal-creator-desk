// Called only after the platform collector has validated the management page.
(result => {
  if(result.status!=='ready'||result.kind!=='content'||result.content_state!=='summary_only')return result;
  const dy=result.platform==='douyin';
  if(!dy&&result.platform!=='bilibili')return result;
  const date=/^(?:发布于\s*)?\d{4}(?:年\d{1,2}月\d{1,2}日|-\d{1,2}-\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?$/;
  const keys={播放:'views',点赞:'likes',评论:'comments',收藏:'favorites',分享:'shares',转发:'shares',弹幕:'danmaku',投币:'coins'};
  const lines=node=>(node.innerText||'').split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const works=[];
  const seen=new Set();
  for(const node of document.querySelectorAll('time,span,div,p')){
    if(node.childElementCount>2||!date.test(node.textContent.trim())||!node.getClientRects().length)continue;
    for(let card=node.parentElement;card&&card!==document.body;card=card.parentElement){
      if(seen.has(card))break;
      const parts=lines(card),dates=parts.filter(s=>date.test(s));
      if(dates.length>1||parts.length>90)break;
      if(dates.length!==1)continue;
      const fields={},ambiguous=new Set();
      for(let i=0;i<parts.length;i++){
        const match=/^(播放|点赞|评论|收藏|分享|转发|弹幕|投币)(?:量|数)?[：:]?\s*(.*)$/.exec(parts[i]);
        if(!match)continue;
        const raw=match[2]||parts[i+1]||'';
        if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?[万亿]?$/.test(raw))continue;
        const key=keys[match[1]],scale=raw.endsWith('万')?1e4:raw.endsWith('亿')?1e8:1;
        const value=Number(raw.replace(/[,万亿]/g,''))*scale;
        if(!Number.isSafeInteger(value))continue;
        if(fields[key])ambiguous.add(key);
        fields[key]={value,unit:'count',raw_display:raw,precision:scale===1?'display_value':'rounded_display'};
      }
      for(const key of ambiguous)delete fields[key];
      if(!fields.views||Object.keys(fields).length<2)continue;
      const links=Array.from(card.querySelectorAll('a[href]')).filter(a=>a.getClientRects().length);
      const ids=new Set();
      let linkedTitle='';
      for(const a of links){
        const match=(dy?/^https:\/\/(?:www\.)?douyin\.com\/(?:video|note)\/(\d{10,24})(?:[/?#]|$)/:/^https:\/\/www\.bilibili\.com\/video\/(BV\w{10})(?:[/?#]|$)/).exec(a.href);
        if(match){ids.add(match[1]);linkedTitle=linkedTitle||a.innerText.trim();}
      }
      if(ids.size>1)break;
      const prefix=parts.slice(0,parts.indexOf(dates[0]));
      const ignored=/^(预览作品|编辑作品|删除作品|编辑|删除|已发布|公开|仅自己可见|播放|点赞|评论|分享|置顶|审核中|最新发布|权限设置|设置权限|数据分析|作品分析|置顶作品|取消置顶|查看数据|更多|视频|图文|设为私密|公开可见|拍同款[｜|].*|\d+:\d+)$/;
      const names=Array.from(card.querySelectorAll('[class*="title" i],[class*="desc" i],[class*="caption" i],h3,h4'))
        .filter(el=>el.getClientRects().length).map(el=>el.innerText?.trim()).filter(t=>t&&prefix.includes(t)&&!ignored.test(t));
      const title=[linkedTitle,...names,...prefix].find(t=>t&&!ignored.test(t)&&t.length<=500);
      if(!title)continue;
      seen.add(card);
      works.push({title,published_at_raw:dates[0],platform_note_id:[...ids][0]||null,...fields});
      break;
    }
  }
  if(!works.length||works.length>result.metrics.posts_total.value)return result;
  return {...result,notes:works,works_version:2,content_state:'counts_and_page',warnings:['仅当前页可识别作品，管理页总数单独读取。']};
})
