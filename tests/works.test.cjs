const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
require('../native-ui/charts.js');
const script=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/capture-works.js'),'utf8');
const capture=(platform,lines,link)=>{
  const card={innerText:lines.join('\n'),querySelectorAll:()=>link?[{href:link,innerText:'样例标题',getClientRects:()=>[1]}]:[]};
  const node={textContent:lines.find(t=>/^2026/.test(t)),getClientRects:()=>[1],parentElement:card};
  const read=vm.runInNewContext('(result=>{try{return ('+script+')(result)}catch{return result}})',{document:{querySelectorAll:()=>[node,node]}});
  return read({platform,status:'ready',kind:'content',metrics:{posts_total:{value:53}},notes:[],content_state:'summary_only'});
};
test('visible works use scoped counts, never management totals or numbers from sibling cards',()=>{
  const lines=['测试标题','2026年12月16日 10:32','播放','1,234','点赞 0'];
  const page=capture('douyin',lines);
  assert.equal(capture('douyin',['编辑作品','删除作品',...lines.slice(1)]).notes.length,0);
  assert.equal(capture('douyin',[lines[0],'编辑作品','删除作品',...lines.slice(1)]).notes[0].title,lines[0]);
  assert.equal(page.notes.length,1);assert.equal(page.notes[0].views.value,1234);
  assert.equal(page.notes[0].likes.value,0);assert.equal(page.metrics.posts_total.value,53);
  assert.equal(capture('douyin',[...lines,'第二篇',lines[1]]).notes.length,0);
  assert.equal(capture('douyin',[...lines,'播放 3']).notes.length,0);
  const bili=capture('bilibili',['投稿','2026-12-16 10:32','播放 1.2万','弹幕 23'],'https://www.bilibili.com/video/BV1234567890');
  assert.equal(bili.notes[0].platform_note_id,'BV1234567890');
  assert.equal(bili.notes[0].views.precision,'rounded_display');
  assert.equal(bili.notes[0].danmaku.value,23);
});
test('works compare within one account only, exclude ambiguous duplicates and retain missing values',()=>{
  const note=value=>({title:'Demo',published_at_raw:'2026-12-01',views:{value}});
  const snap=(id,account_id,notes)=>({id,account_id,created_at:new Date(id).toISOString(),payload:{pages:[{kind:'content',validation:'creator_content_counts_v2',works_version:2,notes}]}});
  const rows=CreatorCharts.workRows([{id:'a'},{id:'b'}],[snap(1,'a',[note(2)]),snap(2,'b',[note(3),note(4)]),snap(3,'b',[note(8)]),snap(4,'a',[note(0),{title:'Other'}])]);
  assert.equal(rows[0].before.views.value,2);assert.equal(rows[2].before,null);
  assert.deepEqual(CreatorCharts.filterWorks(rows,'DE','views').map(r=>r.note.views.value),[8,0]);
  assert.equal(CreatorCharts.filterWorks(rows,'','views').at(-1).note.title,'Other');
});
test('compact empty state requires confirmed counts for every selected account',()=>{
  const metrics=Object.fromEntries(['posts_total','posts_published','posts_pending','posts_rejected'].map(key=>[key,{value:0}]));
  const page={kind:'content',validation:'creator_content_counts_v1',content_state:'confirmed_empty',metrics};
  const accounts=[{id:'a'},{id:'b'}];
  const snapshots=accounts.map(a=>({account_id:a.id,created_at:'2026-12-16',payload:{pages:[{...page}]}}));
  const check=()=>CreatorCharts.allWorksEmpty(CreatorCharts.contentSummary(accounts,snapshots));
  assert.equal(CreatorCharts.allWorksEmpty([]),false);
  assert.equal(check(),true);
  snapshots[1].payload.pages.push({kind:'notes',notes:[{title:'作品'}]});
  assert.equal(check(),false);
  snapshots[1].payload.pages=[];
  assert.equal(check(),false);
});
test('empty notes page does not mask verified current-page works',()=>{
  const pages=[{kind:'notes',notes:[]},{kind:'content',validation:'creator_content_counts_v2',works_version:2,notes:[{title:'作品'}]}];
  const rows=CreatorCharts.workRows([{id:'a'}],[{account_id:'a',created_at:'2026-12-16',payload:{pages}}]);
  assert.equal(rows[0].note.title,'作品');
});
test('work history isolates accounts, retains missing readings and follows stable ids through renames',()=>{
  const note={title:'New',platform_note_id:'42',views:{value:0}};
  const snap=(id,notes,account_id='a')=>({id,account_id,created_at:new Date(id*1000).toISOString(),payload:{pages:[{kind:'notes',notes}]}});
  const history=[snap(5,[note]),snap(4,[note,note]),snap(3,[]),snap(2,[note],'b'),snap(1,[{...note,title:'Old'}])];
  assert.deepEqual(CreatorCharts.workHistory({id:'a'},note,history).map(p=>p.note?.title),['Old',undefined,undefined,'New']);
  const noId={title:'same',published_at_raw:'today'};
  assert.deepEqual(CreatorCharts.workHistory({id:'a'},noId,[snap(1,[noId,noId])]),[]);
  assert.equal(CreatorCharts.workHistory({id:'a'},noId,[snap(1,[noId]),snap(2,[noId])]).length,2);
});
test('work pager only advances a single enabled next button on a matching official page',()=>{
  const pager=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/work-pager.js'),'utf8');
  let clicks=0,disabled=false,ambiguous=false;
  const button={getClientRects:()=>[1],getAttribute:()=> '下一页',matches:()=>false,closest:s=>disabled&&s.includes('disabled'),querySelector:()=>null,click:()=>clicks++};
  const active={getClientRects:()=>[1],innerText:'1'};
  const root={getClientRects:()=>[1],querySelectorAll:s=>s.includes('aria-current')?[active]:ambiguous?[button,{...button}]:[button]};
  const location={protocol:'https:',hostname:'creator.douyin.com',pathname:'/creator-micro/content/manage'};
  const run=vm.runInNewContext(pager,{document:{querySelectorAll:()=>[root]},location});
  const read=n=>run({status:'ready',notes:[{}]},n);
  read(0);read(2);disabled=true;read(1);disabled=false;ambiguous=true;read(1);ambiguous=false;
  assert.equal(clicks,0);
  assert.equal(read(1).advanced,true);
  location.pathname='/other';read(1);
  assert.equal(clicks,1);
});

test('Douyin scroll uses the list containing the captured dates only on explicit advance',()=>{
  const pager=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/work-pager.js'),'utf8');
  const box={clientHeight:400,scrollHeight:1200,scrollTop:0,contains:n=>n===date};
  let moves=0;
  const date={textContent:'2026年12月17日 08:00',childElementCount:0,parentElement:box,getClientRects:()=>[1],scrollIntoView(){moves++;}};
  const location={protocol:'https:',hostname:'creator.douyin.com',pathname:'/creator-micro/content/manage'};
  const run=vm.runInNewContext(pager,{document:{querySelectorAll:s=>s.startsWith('time,')?[date]:[]},location,getComputedStyle:()=>({overflowY:'auto'})});
  const result=()=>({platform:'douyin',kind:'content',status:'ready',notes:[{published_at_raw:date.textContent}],metrics:{posts_total:{value:53}}});
  assert.equal(run(result(),0).pager.mode,'scroll');
  run(result(),1);
  run({...result(),status:'verification_required'},-1);
  run({...result(),metrics:{posts_total:{value:1}}},-1);
  assert.equal(moves,0);
  assert.equal(run(result(),-1).advanced,true);
  assert.equal(moves,0);
  assert.equal(box.scrollTop,288);
  assert.equal(run(result(),0).pager.top,288);
  run(result(),-1);
  assert.equal(box.scrollTop,576);
  run(result(),-1);
  assert.equal(box.scrollTop,800);
  assert.equal(run(result(),-1).pager.limit,800);
  assert.equal(box.scrollTop,800);
});

test('Douyin preserves full counters without fabricating a title or history match',()=>{
  const page=capture('douyin',['编辑作品','2026年12月17日 08:15 已发布','播放 2.1 万 点赞 0 评论 2 收藏 3 分享 4']);
  assert.equal(page.notes.length,1);
  assert.equal(page.notes[0].views.value,21000);
  assert.equal(page.notes[0].title,'');
  assert.equal(page.work_scan.untitled,1);
  assert.equal(page.work_scan.dates,1);
  assert.deepEqual(CreatorCharts.workHistory({id:'a'},page.notes[0],[]),[]);
});
test('Douyin rejects incomplete uncaptioned cards and reports missing counters',()=>{
  const date='2026年12月17日 08:15';
  const bare=capture('douyin',[date,'播放 100','点赞 3']);
  assert.equal(bare.notes.length,0);
  assert.equal(bare.work_scan.noTitle,1);
  const mixed=capture('douyin',['测试',date,'播放 3 点赞 2 不相关文字']);
  assert.equal(mixed.notes.length,0);
  assert.equal(mixed.work_scan.noMetrics,1);
});

test('Douyin accepts confirmed cards with partial metrics and keeps missing values absent',()=>{
  const date='2026年12月17日 08:15';
  const partial=capture('douyin',['演示作品',date,'编辑作品','删除作品','0 点赞']);
  assert.equal(partial.notes.length,1);
  assert.equal(partial.notes[0].likes.value,0);
  assert.equal(partial.notes[0].views,undefined);
  assert.equal(partial.work_scan.partial,1);
  assert.equal(partial.work_scan.metadataOnly,0);
  const meta=capture('douyin',['演示作品',date,'编辑作品','删除作品']);
  assert.equal(meta.work_scan.metadataOnly,1);
  assert.equal(meta.notes[0].title,'演示作品');
  assert.equal(capture('douyin',['点击说明',date,'数字 30']).notes.length,0);
  assert.equal(capture('douyin',['编辑作品','删除作品',date]).notes.length,0);
  assert.equal(capture('bilibili',['演示作品',date,'编辑作品','删除作品']).notes.length,0);
});
test('Douyin reads exact reversed labels and ignores unrelated counters',()=>{
  const p=capture('douyin',['演示作品','2026年12月17日 08:15','2.5万播放','12点赞','其他 33 评论']);
  assert.equal(p.notes[0].views.value,25000);
  assert.equal(p.notes[0].likes.value,12);
  assert.equal(p.notes[0].comments,undefined);
});

test('distinct cards in the same minute survive while repeated anchors stay deduplicated',()=>{
  const textContent='2026年12月17日 08:15';
  const nodes=['甲','乙'].map(title=>({textContent,getClientRects:()=>[1],parentElement:{
    innerText:[title,textContent,'编辑作品','删除作品','播放','--','点赞','--'].join('\n'),querySelectorAll:()=>[]
  }}));
  const read=vm.runInNewContext(script,{document:{querySelectorAll:()=>[nodes[0],nodes[0],nodes[1]]}});
  const result=read({status:'ready',platform:'douyin',kind:'content',content_state:'summary_only',metrics:{posts_total:{value:2}}});
  assert.deepEqual(Array.from(result.notes,n=>n.title),['甲','乙']);
  assert.equal(result.work_scan.placeholder,2);
  assert.equal(result.work_scan.recognized,2);
  assert.equal(result.work_scan.dates,1);
  assert.equal(result.notes[0].views,undefined);
});
test('visible label and counter in one group can be read without taking numbers from unrelated elements',()=>{
  const textContent='2026年12月17日 08:15';
  const elements=['0','点赞'].map(innerText=>({innerText,getClientRects:()=>[1]}));
  const group={children:elements};
  elements.forEach(el=>el.parentElement=group);
  const card={innerText:['甲',textContent,'编辑作品','删除作品','0','点赞'].join('\n'),querySelectorAll:q=>q==='span,div,p,dt'?elements:[]};
  const read=vm.runInNewContext(script,{document:{querySelectorAll:()=>[{textContent,parentElement:card,getClientRects:()=>[1]}]}});
  const scan=()=>read({status:'ready',platform:'douyin',kind:'content',content_state:'summary_only',metrics:{posts_total:{value:1}}});
  assert.equal(scan().notes[0].likes.value,0);
  elements.push({innerText:'999',getClientRects:()=>[1]});
  assert.equal(scan().notes[0].likes,undefined);
});
test('coverage filter keeps actual zero counts, combines with search and excludes missing metrics',()=>{
  const rows=[{note:{title:'甲',likes:{value:0}}},{note:{title:'甲乙',views:{value:null}}},{note:{title:'乙',views:{value:3}}}];
  assert.deepEqual(CreatorCharts.filterWorks(rows,'甲','default','measured'),[rows[0]]);
  assert.deepEqual(CreatorCharts.filterWorks(rows,'','views','missing'),[rows[1]]);
  assert.equal(CreatorCharts.filterWorks(rows,'','default').length,3);
});

test('Douyin marks only explicit missing fields and counts visibility overlap separately',()=>{
  const date='2026年12月17日 08:15';
  const card=['演示',date,'编辑作品','删除作品','播放','--','点赞','0','评论','—'];
  const page=capture('douyin',card);
  assert.deepEqual([...page.notes[0].placeholder_fields],['views','comments']);
  assert.equal(page.notes[0].likes.value,0);
  assert.equal(page.work_scan.placeholderWithVisibility,0);
  const limited=capture('douyin',[...card,'仅自己可见']);
  assert.equal(limited.work_scan.placeholderWithVisibility,1);
  assert.equal(limited.notes[0].visibility_marker,true);
});
test('Douyin records visible analysis labels independently from missing numbers',()=>{
 const page=capture('douyin',['示例','2026年12月17日 08:15','编辑作品','删除作品','播放','--','点赞','--','数据分析']);
 assert.equal(page.work_scan.analysisWithPlaceholder,1);
 assert.equal(page.notes[0].analysis_entry,'数据分析');
 assert.equal(page.notes[0].views,undefined);
});
