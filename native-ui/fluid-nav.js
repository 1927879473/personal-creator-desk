(function(root){
  'use strict';
  let serial=0;
  const clamp=v=>Math.max(0,Math.min(1,v));
  const expo=t=>t>=1?1:1-Math.pow(2,-10*clamp(t));
  const power=t=>1-Math.pow(1-clamp(t),2);
  function tween(from,to,elapsed,duration,ease){return from+(to-from)*ease(clamp(elapsed/duration));}
  function create(sidebar,{reducedMotion}={}){
    const document=sidebar.ownerDocument,view=document.defaultView,nav=sidebar.querySelector('nav'),links=[...nav.querySelectorAll('[data-view]')];
    const bubble=document.createElement('div'),track=document.createElement('div'),accessible=document.createElement('span'),id='fluid-nav-tooltip-'+(++serial);
    bubble.className='fluid-nav-tooltip';bubble.id=id;bubble.setAttribute('role','tooltip');bubble.setAttribute('aria-hidden','true');track.className='fluid-nav-label-track';track.setAttribute('aria-hidden','true');accessible.className='fluid-nav-sr';bubble.append(track,accessible);sidebar.append(bubble);
    const rows=links.map((link,index)=>{const row=document.createElement('div'),label=document.createElement('span'),key=document.createElement('span');row.className='fluid-nav-label';
      label.textContent=[...link.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()||link.getAttribute('aria-label')||link.textContent.trim();
      key.textContent=(/Mac|iPhone|iPad/.test(view.navigator.platform)?'⌘':'Ctrl+')+(index+1);key.className='fluid-nav-key';row.append(label,key);track.append(row);link.setAttribute('aria-keyshortcuts','Meta+'+(index+1)+' Control+'+(index+1));return row;
    });
    const state={y:0,width:0,opacity:0};let destroyed=false,raf=0,last=null,geometry=null,fade=null,hideTimer=null,hovered=-1,focused=-1,current=-1,suppressed=false,positions=[],widths=[];
    const media=view.matchMedia('(prefers-reduced-motion: reduce)'),reduced=()=>reducedMotion??media.matches;
    const listeners=[];
    function listen(target,type,fn){target.addEventListener(type,fn);listeners.push(()=>target.removeEventListener(type,fn));}
    function describe(index){links.forEach((link,i)=>{if(i===index)link.setAttribute('aria-describedby',id);else if(link.getAttribute('aria-describedby')===id)link.removeAttribute('aria-describedby');});}
    function render(){bubble.style.transform='translateY('+state.y+'px)';bubble.style.width=state.width+'px';bubble.style.opacity=state.opacity;track.style.transform='translateY('+(-state.y)+'px)';
      const hidden=state.opacity<=.001;bubble.setAttribute('aria-hidden',String(hidden));if(hidden)describe(-1);else if(current>=0)describe(current);
    }
    function stop(){if(raf)view.cancelAnimationFrame(raf);raf=0;last=null;}
    function frame(timestamp){raf=0;if(destroyed||document.hidden){last=null;return;}const delta=last===null?0:Math.max(0,(timestamp-last)/1000);last=timestamp;
      if(geometry){geometry.elapsed+=delta;state.y=tween(geometry.y,geometry.targetY,geometry.elapsed,.43,expo);state.width=tween(geometry.width,geometry.targetWidth,geometry.elapsed,.43,expo);if(geometry.elapsed>=.43)geometry=null;}
      if(fade){fade.elapsed+=delta;state.opacity=tween(fade.from,fade.to,fade.elapsed,.15,power);if(fade.elapsed>=.15){state.opacity=fade.to;fade=null;if(state.opacity===0)geometry=null;}}
      render();if(geometry||fade)raf=view.requestAnimationFrame(frame);else last=null;
    }
    function schedule(){if(!raf&&!destroyed&&!document.hidden&&(geometry||fade))raf=view.requestAnimationFrame(frame);}
    function clearHide(){if(hideTimer!==null)view.clearTimeout(hideTimer);hideTimer=null;}
    function show(index,retarget=false){if(destroyed||index<0||index>=links.length)return;clearHide();suppressed=false;
      if(!retarget&&current===index&&state.opacity===1&&!fade){describe(index);return;}
      current=index;accessible.textContent=rows[index].firstChild.textContent;describe(index);bubble.setAttribute('aria-hidden','false');
      if(reduced()||state.opacity<=.001){state.y=positions[index];state.width=widths[index];geometry=null;}
      else geometry={y:state.y,width:state.width,targetY:positions[index],targetWidth:widths[index],elapsed:0};
      if(reduced()){state.opacity=1;fade=null;}else fade={from:state.opacity,to:1,elapsed:0};render();schedule();
    }
    function hide(immediate=false){clearHide();if(immediate||reduced()){fade=null;geometry=null;state.opacity=0;render();stop();}else{fade={from:state.opacity,to:0,elapsed:0};schedule();}}
    function leave(){clearHide();hideTimer=view.setTimeout(()=>{hideTimer=null;if(hovered>=0)show(hovered);else if(focused>=0&&!suppressed)show(focused);else hide();},75);}
    function measure(){if(destroyed)return;const rect=sidebar.getBoundingClientRect();positions=links.map(link=>{const r=link.getBoundingClientRect();return r.top-rect.top+r.height/2-20;});
      rows.forEach((row,i)=>row.style.top=positions[i]+'px');widths=rows.map(row=>Math.ceil(row.getBoundingClientRect().width+32));
      if(current>=0&&state.opacity>0)show(current,true);
    }
    links.forEach((link,index)=>{
      listen(link,'pointerenter',event=>{if(event.pointerType==='touch')return;hovered=index;show(index);});
      listen(link,'pointerleave',()=>{hovered=-1;leave();});
      listen(link,'focus',()=>{focused=index;show(index);});
      listen(link,'blur',()=>{focused=-1;leave();});
      listen(link,'click',()=>{link.focus({preventScroll:true});focused=index;show(index);});
    });
    function key(event){const index=links.indexOf(document.activeElement);if(index<0)return;const name=event.key;
      if(name==='Escape'){event.preventDefault();suppressed=true;hovered=-1;hide(true);return;}
      let target=null;if(name==='ArrowDown'||name==='ArrowRight')target=(index+1)%links.length;else if(name==='ArrowUp'||name==='ArrowLeft')target=(index+links.length-1)%links.length;else if(name==='Home')target=0;else if(name==='End')target=links.length-1;
      if(target!==null){event.preventDefault();links[target].focus({preventScroll:true});return;}
      if((event.metaKey||event.ctrlKey)&&/^[1-6]$/.test(name)){const item=links[Number(name)-1];if(item){event.preventDefault();item.focus({preventScroll:true});item.click();}return;}
      if(name===' '){event.preventDefault();if(!event.repeat)links[index].click();}
    }
    listen(nav,'keydown',key);
    listen(document,'pointerdown',event=>{if(!links.some(link=>link===event.target||link.contains(event.target))){suppressed=true;hovered=-1;hide(true);}});
    listen(document,'visibilitychange',()=>{if(document.hidden)stop();else schedule();});
    function motion(){if(reduced()){if(geometry){state.y=geometry.targetY;state.width=geometry.targetWidth;}if(fade)state.opacity=fade.to;geometry=null;fade=null;stop();render();}}
    listen(media,'change',motion);
    const observer=new view.ResizeObserver(measure);observer.observe(sidebar);links.forEach(link=>observer.observe(link));
    measure();document.fonts?.ready.then(()=>{if(!destroyed)measure();});
    return {setReducedMotion(value){reducedMotion=value;motion();},getState:()=>({...state,index:current}),destroy(){if(destroyed)return;destroyed=true;clearHide();stop();observer.disconnect();listeners.forEach(remove=>remove());describe(-1);links.forEach(link=>link.removeAttribute('aria-keyshortcuts'));bubble.remove();}};
  }
  root.CreatorFluidNav={create,tween,expo,power};
})(typeof window!=='undefined'?window:globalThis);
