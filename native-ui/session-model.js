(function(root){
  'use strict';
  function entry(state,key){return state?.sessions?.entries?.find(e=>e.target.key===key);}
  function status(preference){
    const p=preference||{};
    if(!p.remember)return p.status==='valid'?'本次已登录 · 不记住':p.status==='available'?'本次可访问 · 不记住':'临时会话 · 不记住';
    return {valid:'登录有效',available:'公开页可访问',checking:'检查登录中',needs_login:'需要重新登录',verification_required:'需要验证',unknown:'暂未确认',not_checked:'尚未检查'}[p.status]||'尚未检查';
  }
  function noticeKey(notice){return notice.target_key||'topic:'+notice.source_id;}
  function noticeCommand(notice,action){return notice.purpose==='session'?(action==='login'?'login_session_source':'dismiss_session_login'):(action==='login'?'login_topic_source':'dismiss_topic_login');}
  root.CreatorSessions={entry,status,noticeKey,noticeCommand};
})(typeof window!=='undefined'?window:globalThis);
