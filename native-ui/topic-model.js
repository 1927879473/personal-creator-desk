(function(root){
  'use strict';
  function items(boards,{source='all',kind='all',query=''}={}){
    const term=query.trim().toLocaleLowerCase();
    return (boards||[]).filter(b=>b.source.enabled&&(source==='all'||b.source.id===source)&&(kind==='all'||b.source.kind===kind)).flatMap(board=>(board.data?.rows||[]).filter(row=>!term||row.title.toLocaleLowerCase().includes(term)).map(row=>({...row,source:board.source,captured_at:board.data.captured_at,stale:board.last_attempt?.status==='error'})));
  }
  function heat(row){
    if(row.heat_display!==null&&row.heat_display!==undefined)return row.heat_display+(row.source?.id==='baidu'?' 热搜指数':' 热度');
    if(row.metrics_raw?.length)return row.metrics_raw.join(' / ')+' · 原页指标';
    return '未提供热度';
  }
  function rank(row){return row.pinned?'置顶':row.rank===null||row.rank===undefined?'—':String(row.rank);}
  root.CreatorTopicModel={items,heat,rank};
})(typeof window!=='undefined'?window:globalThis);
