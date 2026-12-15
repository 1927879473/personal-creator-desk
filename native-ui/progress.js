(function(root){
  'use strict';
  function create(onVisibility,schedule=setTimeout,unschedule=clearTimeout){
    let visible=false,timer=null,autoHide=true;
    const show=value=>{visible=value;onVisibility(value);};
    const clear=()=>{if(timer!==null)unschedule(timer);timer=null;};
    return {
      setAutoHide(value){autoHide=value;if(!autoHide)clear();},
      start(){clear();show(true);},
      dismiss(){clear();show(false);},
      observe(status,active){
        if(active||status==='waiting_login'){clear();show(true);return;}
        if(autoHide&&visible&&timer===null&&['success','partial','cancelled','idle'].includes(status)){
          timer=schedule(()=>{timer=null;show(false);},status==='partial'?3500:1800);
        }
      },
    };
  }
  root.CreatorProgress={create};
})(typeof window!=='undefined'?window:globalThis);
