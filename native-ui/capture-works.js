// Called only after the platform collector has validated the management page.
(result => {
  if(result.status!=='ready'||result.kind!=='content'||result.content_state!=='summary_only')return result;
  const dy=result.platform==='douyin';
  if(!dy&&result.platform!=='bilibili')return result;
  const date=/^(?:发布于\s*)?\d{4}(?:年\d{1,2}月\d{1,2}日|-\d{1,2}-\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?$/;
  const keys={播放:'views',点赞:'likes',评论:'comments',收藏:'favorites',分享:'shares',转发:'shares',弹幕:'danmaku',投币:'coins'};
  const lines=node=>(node.innerText||'').split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const works=[];
  const stats={dates:0,recognized:0,noCard:0,noMetrics:0,noTitle:0,ambiguous:0,untitled:0};
  const outcomes=new Map(),evidence=new Map();
  const countPattern=/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?[万亿]?$/;
  const labelPattern=/^(播放|点赞|评论|收藏|分享|转发|弹幕|投币)(?:量|数)?[：:]?$/;
  const actions=/^(编辑作品|删除作品|作品分析|权限设置|设置权限|数据分析|查看数据|置顶作品|取消置顶|作品管理|设为私密|仅自己可见)$/;
  const publicLabels=/^(公开|公开可见|已发布|仅自己可见|私密|朋友可见|审核中|未通过|置顶)$/;
  const normalize=text=>text.replace(/[\u200b-\u200d\ufeff]/g,'').replace(/\s+/g,' ').trim();
  const stamp=text=>{
    const line=normalize(text);
    if(date.test(line))return line;
    if(!dy)return null;
    const match=/^(?:发布于\s*)?(\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}(?::\d{2})?)(?:\s*(?:发布|发布于抖音|已发布|公开|仅自己可见))?$/.exec(line);
    return match?match[1].replace(/日\s*/,'日 '):null;
  };
  const seen=new Set(),placeholder=/^(?:[-—–－]{1,3}|暂无数据|暂不可见|暂无|未公开)$/;
  const diagnostics=new Map();
  const save=(card,note,probe)=>{
    seen.add(card);
    if(dy){
      const absent=[...probe.absent].filter(key=>!note[key]);
      if(absent.length)note.placeholder_fields=absent;
      if(probe.private)note.visibility_marker=true;
      if(probe.analysis)note.analysis_entry=probe.analysis;
    }
    works.push(note);
    diagnostics.set(card,probe);
  };
  for(const node of document.querySelectorAll('time,span,div,p')){
    if(node.textContent.length>70)continue;
    const published=stamp(node.textContent);
    if(!published||!node.getClientRects().length)continue;
    if(!outcomes.has(published))outcomes.set(published,'noCard');
    let fallback=null;
    for(let card=node.parentElement;card&&card!==document.body;card=card.parentElement){
      if(seen.has(card))break;
      const parts=lines(card),dates=parts.filter(s=>stamp(s));
      if(dy&&!dates.length&&parts.some(s=>normalize(s).includes(published))){
        const positions=parts.filter(s=>normalize(s).includes(published));
        if(positions.length===1)dates.push(positions[0]);
      }
      if(dates.length>1||parts.length>90)break;
      if(dates.length!==1)continue;
      if(dy&&(parts.join(' ').match(/\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}/g)||[]).length>1)break;
      if(outcomes.get(published)==='noCard')outcomes.set(published,'noMetrics');
      const fields={},ambiguous=new Set(),probe={placeholder:false,paired:false,private:false,absent:new Set()};
      const tail=parts.slice(parts.indexOf(dates[0])+1).map(normalize);
      if(dy){
        const entry=parts.find(t=>/^(作品分析|数据分析|查看数据|数据详情|作品数据|视频分析|查看分析)$/.test(t));
        if(entry)probe.analysis=entry;
      }
      const labels=new Set(tail.filter(t=>labelPattern.test(t)));
      tail.forEach((t,i)=>{
        const label=labelPattern.exec(t);
        if(label&&placeholder.test(tail[i+1]||''))probe.absent.add(keys[label[1]]);
      });
      probe.placeholder=probe.absent.size>0;
      probe.private=parts.some(t=>/^(仅自己可见|私密|朋友可见|仅好友可见)$/.test(t));
      const signs=evidence.get(published)||{labels:false,numbers:false,actions:false};
      signs.labels||=labels.size>=2;
      signs.numbers||=tail.some(t=>countPattern.test(t));
      signs.actions||=parts.some(t=>actions.test(t));
      evidence.set(published,signs);
      const metricLines=dy?parts.flatMap(line=>{
        const text=normalize(line);
        // Only split a row composed entirely of labeled counts.
        const pairs=text.match(/(?:播放|点赞|评论|收藏|分享|转发)(?:量|数)?[：:]?\s*[\d,]+(?:\.\d+)?\s*[万亿]?/g);
        return pairs?.length>1&&pairs.join('').replace(/\s/g,'')===text.replace(/\s/g,'')?pairs:[text];
      }):parts;
      for(let i=0;i<metricLines.length;i++){
        const match=/^(播放|点赞|评论|收藏|分享|转发|弹幕|投币)(?:量|数)?[：:]?\s*(.*)$/.exec(normalize(metricLines[i]));
        if(!match)continue;
        const raw=normalize(match[2]||metricLines[i+1]||'').replace(/\s+([万亿])$/,'$1');
        if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?[万亿]?$/.test(raw))continue;
        const key=keys[match[1]],scale=raw.endsWith('万')?1e4:raw.endsWith('亿')?1e8:1;
        const value=Number(raw.replace(/[,万亿]/g,''))*scale;
        if(!Number.isSafeInteger(value))continue;
        if(fields[key])ambiguous.add(key);
        fields[key]={value,unit:'count',raw_display:raw,precision:scale===1?'display_value':'rounded_display'};
      }
      if(dy){
        // A reversed label must be in the same visual line; never shift columns.
        const extra={};
        const add=(key,raw)=>{
          raw=raw.replace(/\s+([万亿])$/,'$1');
          if(!countPattern.test(raw))return;
          const scale=raw.endsWith('万')?1e4:raw.endsWith('亿')?1e8:1;
          const value=Number(raw.replace(/[,万亿]/g,''))*scale;
          if(!Number.isSafeInteger(value))return;
          if((fields[key]||extra[key])&&(fields[key]||extra[key]).value!==value)ambiguous.add(key);
          extra[key]={value,unit:'count',raw_display:raw,precision:scale===1?'display_value':'rounded_display'};
        };
        const readPair=text=>{
          const m=/^(播放|点赞|评论|收藏|分享|转发)(?:量|数)?[：:]?\s*([\d,.]+\s*[万亿]?)$/.exec(text);
          const rev=/^([\d,.]+\s*[万亿]?)\s*(播放|点赞|评论|收藏|分享|转发)(?:量|数)?$/.exec(text);
          if(m)add(keys[m[1]],m[2].trim());
          if(rev)add(keys[rev[2]],rev[1].trim());
        };
        for(const text of tail)readPair(text);
        if(!fields.views||Object.keys(fields).length<2){
          // A metric may be drawn as separate label/value elements in either order.
          // Use only an isolated two-child group, never neighboring work cards.
          for(const el of card.querySelectorAll('span,div,p,dt')){
            if(!el.getClientRects().length||!el.parentElement||el.parentElement===card)continue;
            const label=labelPattern.exec(normalize(el.innerText||''));
            if(!label)continue;
            const siblings=Array.from(el.parentElement.children||[]).filter(child=>child.getClientRects().length);
            if(siblings.length!==2||!siblings.includes(el))continue;
            const other=siblings.find(child=>child!==el);
            const raw=normalize(other.innerText||'').replace(/\s+([万亿])$/,'$1');
            if(placeholder.test(raw)){probe.placeholder=true;probe.absent.add(keys[label[1]]);}
            if(countPattern.test(raw)){
              probe.paired=true;
              add(keys[label[1]],raw);
            }
          }
          for(const el of card.querySelectorAll('[aria-label],[title]')){
            if(!el.getClientRects().length||!el.getAttribute)continue;
            for(const attr of ['aria-label','title']){
              const text=normalize(el.getAttribute(attr)||'');
              readPair(text);
              const label=labelPattern.exec(text);
              if(label)add(keys[label[1]],normalize(el.innerText||''));
            }
          }
        }
        Object.assign(fields,extra);
      }
      for(const key of ambiguous)delete fields[key];
      if(ambiguous.size)outcomes.set(published,'ambiguous');
      const complete=fields.views&&Object.keys(fields).length>=2;
      if(!complete&&!dy)continue;
      const links=Array.from(card.querySelectorAll('a[href]')).filter(a=>a.getClientRects().length);
      const ids=new Set();
      let linkedTitle='';
      for(const a of links){
        const match=(dy?/^https:\/\/(?:www\.)?douyin\.com\/(?:video|note)\/(\d{10,24})(?:[/?#]|$)/:/^https:\/\/www\.bilibili\.com\/video\/(BV\w{10})(?:[/?#]|$)/).exec(a.href);
        if(match){ids.add(match[1]);linkedTitle=linkedTitle||a.innerText.trim();}
      }
      if(ids.size>1){fallback=null;outcomes.set(published,'ambiguous');break;}
      const prefix=parts.slice(0,parts.indexOf(dates[0]));
      const ignored=/^(预览作品|编辑作品|删除作品|编辑|删除|已发布|公开|仅自己可见|播放|点赞|评论|分享|置顶|审核中|最新发布|权限设置|设置权限|数据分析|作品分析|置顶作品|取消置顶|查看数据|更多|视频|图文|设为私密|公开可见|拍同款[｜|].*|\d+:\d+)$/;
      const names=Array.from(card.querySelectorAll('[class*="title" i],[class*="desc" i],[class*="caption" i],h3,h4'))
        .filter(el=>el.getClientRects().length).map(el=>el.innerText?.trim()).filter(t=>t&&prefix.includes(t)&&!ignored.test(t));
      const title=[linkedTitle,...names,...prefix].find(t=>t&&!ignored.test(t)&&t.length<=500);
      if(!complete){
        if(seen.has(card))continue;
        const controlCount=new Set(parts.filter(t=>actions.test(t))).size;
        const supported=ids.size===1||controlCount>=2||
          (controlCount===1&&(names.length||labels.size>=2||parts.some(t=>publicLabels.test(t))))||
          (names.length&&(labels.size>=2||Object.keys(fields).length>=1));
        if(!ambiguous.size&&title&&supported&&!publicLabels.test(title)&&!actions.test(title)&&!countPattern.test(title)){
          const note={title,published_at_raw:published,platform_note_id:[...ids][0]||null,...fields};
          if(!fallback||Object.keys(fields).length>fallback.size)fallback={card,note,probe,size:Object.keys(fields).length};
        }
        continue;
      }
      // A complete set of labeled counters can identify a card even without a caption.
      const untitled=!title&&dy&&['views','likes','comments','favorites','shares'].every(k=>fields[k]);
      if(!title&&!untitled){outcomes.set(published,'noTitle');continue;}
      fallback=null;
      outcomes.set(published,'recognized');
      if(untitled)stats.untitled++;
      save(card,{title:title||'',published_at_raw:published,platform_note_id:[...ids][0]||null,...fields},probe);
      break;
    }
    if(fallback&&!seen.has(fallback.card)&&outcomes.get(published)!=='ambiguous'){
      save(fallback.card,fallback.note,fallback.probe);
      outcomes.set(published,'recognized');
    }
  }
  if(dy){
    stats.partial=works.filter(n=>!n.views||!['likes','comments','favorites','shares'].some(k=>n[k])).length;
    stats.metadataOnly=works.filter(n=>!Object.values(keys).some(k=>n[k])).length;
    for(const key of ['labels','numbers','actions'])stats[key]=[...evidence.values()].filter(v=>v[key]).length;
    for(const key of ['placeholder','paired','private'])stats[key]=[...diagnostics.values()].filter(v=>v[key]).length;
    stats.analysisEntries=works.filter(n=>n.analysis_entry).length;
    stats.analysisWithPlaceholder=works.filter(n=>n.analysis_entry&&n.placeholder_fields?.length).length;
    const bodyLines=lines(document.body||{});
    stats.editControls=bodyLines.filter(t=>t==='编辑作品').length;
    stats.deleteControls=bodyLines.filter(t=>t==='删除作品').length;
    stats.previewControls=Array.from(document.querySelectorAll('[aria-label="预览作品"]')).filter(n=>n.getAttribute?.('aria-label')==='预览作品'&&n.getClientRects().length).length;
    stats.dateOnly=bodyLines.filter(t=>/^\d{4}年\d{1,2}月\d{1,2}日$/.test(t)).length;
    stats.dates=outcomes.size;
    for(const outcome of outcomes.values())stats[outcome]++;
    stats.recognized=works.length;
    stats.placeholderWithVisibility=works.filter(n=>n.placeholder_fields?.length&&n.visibility_marker).length;
    result.work_scan=stats;
  }
  if(!works.length||works.length>result.metrics.posts_total.value)return result;
  return {...result,notes:works,works_version:2,content_state:'counts_and_page',warnings:['仅当前页可识别作品，管理页总数单独读取。']};
})
