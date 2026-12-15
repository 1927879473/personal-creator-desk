const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const script=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/capture-topics.js'),'utf8');
require('../native-ui/topic-model.js');const model=globalThis.CreatorTopicModel;
function node(text='',extra={}){return {innerText:text,querySelector:()=>null,querySelectorAll:()=>[],...extra};}
function read(source,{text='',rows=[],anchors=[],hostname=source==='douyin'?'www.douyin.com':'www.bilibili.com',pathname=source==='douyin'?'/hot':'/v/popular/rank/all',search=''}={}){
  return JSON.parse(JSON.stringify(vm.runInNewContext(script.replace('__TOPIC_SOURCE__',source),{document:{body:{innerText:text},querySelectorAll:s=>s==='li.rank-item'||s==='table tr'||s==='.video-card.video-item'?rows:anchors},location:{hostname,pathname,search,origin:'https://'+hostname},Date,URLSearchParams})));
}
function bili(title,rank,url='https://www.bilibili.com/video/BVabc123'){
  return node('',{getAttribute:()=>String(rank),querySelector:s=>s==='.info > a.title'?node(title,{href:url}):null,querySelectorAll:()=>[node('123.4万'),node('1000')]});
}
function dy(title,rank,heat,pinned=false){
  const images=(rank&&rank<=3||pinned)?[{getAttribute:()=>pinned?'https://cdn.test/hot/up.svg':'https://cdn.test/hot/hot_top'+rank+'.svg'}]:[];
  const row=node(title+'\n'+(heat?heat+'热度':''),{firstElementChild:node(rank>3?String(rank):'',{querySelectorAll:()=>images})});
  return node(title,{href:'https://www.douyin.com/hot/'+(rank||999)+'/topic',closest:()=>row,querySelector:()=>node(title)});
}
test('Bilibili preserves explicit rank and raw statistics without inventing a heat score',()=>{const r=read('bilibili',{rows:[bili('榜单标题',1)]});assert.equal(r.status,'ready');assert.equal(r.rows[0].rank,1);assert.equal(r.rows[0].heat_value,null);assert.deepEqual(r.rows[0].metrics_raw,['123.4万','1000']);assert.equal(r.coverage,'current_rendered_board');});
test('Douyin distinguishes pinned item, icon ranks, text ranks and rounded heat',()=>{
  const r=read('douyin',{anchors:[dy('置顶',null,null,true),dy('第一',1,'1234.5万'),dy('第四',4,'123456')]});
  assert.deepEqual(r.rows.map(x=>x.rank),[null,1,4]);assert.equal(r.rows[0].pinned,true);assert.equal(r.rows[0].heat_value,null);assert.equal(r.rows[1].heat_value,12345000);assert.equal(r.rows[1].heat_precision,'rounded_display');assert.equal(r.rows[2].heat_precision,'display_value');
});
test('empty and blocked boards never become fabricated results; other hosts are ignored',()=>{
  assert.equal(read('douyin').status,'loading');assert.equal(read('douyin',{text:'请完成验证'}).status,'verification_required');assert.equal(read('bilibili',{text:'请先登录'}).status,'needs_login');assert.equal(read('bilibili',{hostname:'evil.test',rows:[bili('标题',1)]}).status,'wrong_origin');
});
test('duplicate board links are saved only once',()=>assert.equal(read('bilibili',{rows:[bili('标题',1),bili('标题',1)]}).rows.length,1));
test('topic browser capture never accesses credentials, storage, or network primitives',()=>{for(const key of ['document.cookie','localStorage','sessionStorage','fetch(','XMLHttpRequest','__TAURI'])assert.ok(!script.includes(key));});
const boards=[{source:{id:'douyin',kind:'topic',enabled:true},last_attempt:{status:'error'},data:{captured_at:'old',rows:[{title:'话题A',rank:2,pinned:false,heat_display:'100万',heat_value:1000000}]}},{source:{id:'bilibili',kind:'video',enabled:true},last_attempt:{status:'success'},data:{captured_at:'new',rows:[{title:'视频B',rank:1,pinned:false,heat_display:null,metrics_raw:['10万','200']}]}}];
test('browse filters preserve platform order and stale timestamps rather than ranking mixed heat values',()=>{const all=model.items(boards);assert.equal(all[0].title,'话题A');assert.equal(all[0].stale,true);assert.equal(all[0].captured_at,'old');assert.deepEqual(model.items(boards,{kind:'video'}).map(x=>x.title),['视频B']);assert.equal(model.items(boards,{source:'douyin',query:'不存在'}).length,0);assert.equal(model.heat(all[1]),'10万 / 200 · 原页指标');assert.equal(model.rank({rank:null,pinned:true}),'置顶');assert.equal(model.heat({heat_display:null,metrics_raw:[]}),'未提供热度');});

function wb(title,rank,raw,{pinned=false,url='https://s.weibo.com/weibo?q=%23test%23&t=31&band_rank='+rank}={}){
 return node('',{querySelector:s=>s==='.td-02 > a'?node(title,{href:url}):s==='.td-01'?node(rank===null?'':String(rank)):s==='.td-02 > span'?node(raw||''):s==='.icon-top'&&pinned?node():null});
}
function bd(title,rank,raw,{pinned=false,url='https://www.baidu.com/s?wd='+encodeURIComponent(title)+'&sa=fyb_news&rsv_dl=fyb_news'}={}){
 return node('',{href:url,querySelector:s=>s==='[data-rank-title-text]'?node(title):s==='[data-rank-badge]'&&rank!==null?node(String(rank),{getAttribute:()=>String(rank)}):s==='[aria-label="置顶"]'&&pinned?node():s==='[data-rank-count]'?node('',{firstElementChild:node(raw)}):null});
}
test('Weibo official rows keep pinned entries, strip numeric category prefixes, and exclude advertisements',()=>{
 const r=read('weibo',{hostname:'s.weibo.com',pathname:'/top/summary',text:'微博热搜\n登录/注册',rows:[wb('置顶话题',null,'',{pinned:true}),wb('话题一',1,'综艺 1397774'),wb('广告',null,'',{url:'javascript:void(0)'})]});
 assert.equal(r.status,'ready');assert.equal(r.rows.length,2);assert.equal(r.rows[0].pinned,true);assert.equal(r.rows[0].heat_value,null);assert.equal(r.rows[1].rank,1);assert.equal(r.rows[1].heat_display,'1397774');assert.equal(r.rows[1].heat_value,1397774);
});
test('Baidu explicit badges and rounded search index preserve original rank and metric name',()=>{
 const options={hostname:'top.baidu.com',pathname:'/board',search:'?tab=realtime',text:'热搜榜',anchors:[bd('置顶话题',null,'790.40万',{pinned:true}),bd('标题一',1,'780.88万')]};
 const r=read('baidu',options);assert.equal(r.status,'ready');assert.equal(r.rows.length,2);assert.equal(r.rows[0].rank,null);assert.equal(r.rows[0].pinned,true);assert.equal(r.rows[1].title,'标题一');assert.equal(r.rows[1].heat_value,7808800);assert.equal(r.rows[1].heat_precision,'rounded_display');assert.equal(model.heat({...r.rows[1],source:{id:'baidu'}}),'780.88万 热搜指数');assert.equal(read('baidu',{...options,search:'?tab=movie'}).status,'wrong_origin');
});
test('new sources reject unrelated pages, gated login pages and verification without fabricated results',()=>{
 assert.equal(read('weibo',{hostname:'passport.weibo.com',pathname:'/login',text:'密码登录'}).status,'needs_login');
 assert.equal(read('weibo',{hostname:'s.weibo.com',pathname:'/top/summary',text:'请先登录'}).status,'needs_login');
 assert.equal(read('baidu',{hostname:'top.baidu.com',pathname:'/board',search:'?tab=realtime',text:'热搜榜\n安全验证'}).status,'verification_required');
 assert.equal(read('baidu',{hostname:'top.baidu.com.evil.test',pathname:'/board',search:'?tab=realtime'}).status,'wrong_origin');
 assert.equal(read('weibo',{hostname:'s.weibo.com',pathname:'/top/summary',text:'微博热搜',rows:[]}).status,'loading');
});

test('visitor initialization and verification words inside news descriptions never become false login or CAPTCHA prompts',()=>{
 assert.equal(read('weibo',{hostname:'passport.weibo.com',pathname:'/visitor',text:'微博访客系统'}).status,'loading');
 const r=read('baidu',{hostname:'top.baidu.com',pathname:'/board',search:'?tab=realtime',text:'热搜榜\n明年汽车新国标\n监管前移至研发环节，强化安全验证，长期推动品质。',anchors:[bd('明年汽车新国标',1,'352.74万')]});assert.equal(r.status,'ready');assert.equal(r.rows.length,1);
 assert.equal(read('baidu',{hostname:'top.baidu.com',pathname:'/board',search:'?tab=realtime',text:'百度安全验证\n请完成验证后继续'}).status,'verification_required');
});

test('Kuaishou captures only rendered ranked cards and never turns feed positions into rank',()=>{
 const card=(title,rank,pinned=false)=>node('',{querySelector:s=>s==='a.video-card-main'?node('',{href:'https://www.kuaishou.com/short-video/'+encodeURIComponent(title)}):s==='.video-info-title'?node(title):s==='.rank-info'&&rank!==null?node(String(rank)):s==='.rank-icon--top'&&pinned?node():s==='.info-text'?node(pinned?'':'1156.1万热度'):null});
 const r=read('kuaishou',{hostname:'www.kuaishou.com',pathname:'/brilliant',text:'短视频热榜\n1 / 8\n精彩短视频',rows:[card('置顶',null,true),card('当前页第七名',7),card('普通推荐',null)]});assert.equal(r.status,'ready');assert.equal(r.rows.length,2);assert.equal(r.rows[0].pinned,true);assert.equal(r.rows[0].heat_value,null);assert.equal(r.rows[1].rank,7);assert.equal(r.rows[1].heat_value,11561000);assert.equal(r.coverage,'current_rendered_board');
 assert.equal(read('kuaishou',{hostname:'www.kuaishou.com',pathname:'/new-reco',text:'短视频热榜'}).status,'wrong_origin');
});
