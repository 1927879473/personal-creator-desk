(function(root){
  'use strict';
  function create({onChange,onDismiss=()=>{},now=Date.now,duration=10000}){
    const seen=new Set(),pending=[];let active=null,deadline=0;
    const eligible=n=>!n.expires_at_ms||n.expires_at_ms>now();
    function advance(){while(!active&&pending.length){const next=pending.shift();if(eligible(next)){active=next;deadline=Math.min(now()+duration,next.expires_at_ms||Infinity);}else onDismiss(next,'expired');}}
    function emit(){onChange(active?{notice:active,remainingMs:Math.max(0,deadline-now()),seconds:Math.ceil(Math.max(0,deadline-now())/1000),fraction:Math.max(0,(deadline-now())/duration)}:null);}
    function finish(reason){if(active){const old=active;active=null;onDismiss(old,reason);}advance();emit();}
    return {
      sync(notices){const ids=new Set((notices||[]).map(n=>n.id));for(let i=pending.length-1;i>=0;i--)if(!ids.has(pending[i].id))pending.splice(i,1);if(active&&!ids.has(active.id)){const old=active;active=null;onDismiss(old,'resolved');}for(const notice of notices||[]){if(!seen.has(notice.id)){seen.add(notice.id);if(eligible(notice))pending.push(notice);}}advance();emit();},
      tick(){if(!active)return;if(now()>=deadline)finish('expired');else emit();},
      dismiss(){finish('dismissed');},
      take(){if(active&&now()>=deadline){finish('expired');return null;}if(!active)return null;const selected=active;finish('login');return selected;},
    };
  }
  root.CreatorLoginPrompt={create};
})(typeof window!=='undefined'?window:globalThis);
