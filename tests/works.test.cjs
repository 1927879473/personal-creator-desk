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
