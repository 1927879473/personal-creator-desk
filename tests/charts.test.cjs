const test=require('node:test');
const assert=require('node:assert/strict');
require('../native-ui/charts.js');
const charts=globalThis.CreatorCharts;
const snapshot=(id,metric,kind='account',key='views')=>({id,created_at:`2026-12-06T01:${String(id).padStart(2,'0')}:00Z`,payload:{pages:[{kind,metrics:metric===null?{}:{[key]:{value:metric,raw_display:String(metric),precision:'display_value'}},period_raw:'11-26 至 12-02'}]}});
test('empty history never fabricates a chart series',()=>assert.deepEqual(charts.trend([],'views'),[]));
test('one snapshot remains one real point',()=>{const values=charts.trend([snapshot(1,12)],'views');assert.equal(values.length,1);assert.equal(values[0].value,12);});
test('missing snapshot metrics remain gaps, zero remains zero',()=>{const points=charts.trend([snapshot(3,0),snapshot(2,null),snapshot(1,12)],'views');assert.deepEqual(points.map(p=>p.value),[12,null,0]);});
test('followers use fan observations rather than note or account data',()=>{assert.equal(charts.trend([snapshot(1,300,'fans','followers')],'followers')[0].value,300);assert.equal(charts.trend([snapshot(1,300)],'followers')[0].value,null);});
test('composition sums current-page known values without filling missing fields',()=>{const parts=charts.composition([{likes:{value:8},comments:{value:0}},{likes:{value:2}}]);assert.equal(parts[0].value,10);assert.equal(parts[1].value,0);assert.equal(parts[1].partial,true);assert.equal(parts[2].value,null);});
test('ranking keeps zero views and excludes missing rows',()=>{const rows=charts.ranking([{title:'missing'},{title:'zero',views:{value:0}},{title:'top',views:{value:20}}]);assert.deepEqual(rows.map(p=>[p.title,p.value]),[['top',20],['zero',0]]);});
test('selected accounts retain separate series, missing accounts never gain fabricated points',()=>{
  const accounts=[{id:'a'},{id:'b'},{id:'c'}],snapshots=[{...snapshot(1,10),account_id:'a'},{...snapshot(2,20),account_id:'b'},{...snapshot(3,null),account_id:'a'}];
  const series=charts.comparison(snapshots,accounts,['a','b','c'],'views');
  assert.deepEqual(series.map(s=>s.points.map(p=>p.value)),[[10,null],[20],[]]);
  assert.deepEqual(charts.comparison(snapshots,accounts,['b'],'views').map(s=>s.account.id),['b']);
  assert.deepEqual(charts.comparison(snapshots,accounts,[],'views'),[]);
});
test('latest snapshots are chosen within each account without merging histories',()=>{
  const snapshots=[{...snapshot(1,10),account_id:'a'},{...snapshot(2,20),account_id:'b'},{...snapshot(3,30),account_id:'a'}];
  assert.deepEqual(charts.latestByAccount(snapshots,['a','b','c']).map(s=>s.id),[3,2]);
  assert.deepEqual(charts.latestByAccount(snapshots,['b']).map(s=>s.id),[2]);
});
test('cross-platform comparison keeps identical local names separate and uses native field labels',()=>{
  const accounts=[{id:'xhs-a',platform:'xiaohongshu',name:'主账号'},{id:'dy-a',platform:'douyin',name:'主账号'},{id:'bili-a',platform:'bilibili',name:'主账号'}];
  const snapshots=[{...snapshot(1,10),account_id:'xhs-a'}, {id:2,account_id:'dy-a',created_at:'2026-12-06T01:02:00Z',payload:{platform:'douyin',pages:[{kind:'overview',metrics:{plays:{value:20,label:'作品播放量',metric_window:'page_default_unknown'}}}]}}];
  const series=charts.comparison(snapshots,accounts,['xhs-a','dy-a','bili-a'],'views');
  assert.deepEqual(series.map(s=>s.points.map(p=>p.value)),[[10],[20],[]]);assert.equal(series[1].points[0].label,'作品播放量');assert.equal(series[1].points[0].scope,'page_default_unknown');
  assert.equal(charts.observation(snapshots[1],'impressions').metric,undefined);
});

test('legacy ambiguous Douyin home snapshots stay archived but are excluded from analytics',()=>{
 const old={id:1,account_id:'dy',created_at:'2026-12-06T12:00:00Z',payload:{platform:'douyin',pages:[{kind:'overview',validation:'visible_label_value_only',metrics:{plays:{value:0,label:'播放量',unit:'count'}},warnings:[]}]}};
 const current={id:2,account_id:'dy',created_at:'2026-12-06T13:00:00Z',payload:{platform:'douyin',pages:[{kind:'account',validation:'scoped_visible_fields_v2',period_raw:'11-29 至 12-05',metrics:{plays:{value:27,label:'总播放量',unit:'count',metric_window:'account_period_v2'}}}]}};
 assert.equal(CreatorCharts.trend([old,current],'views')[0].value,null);
 assert.equal(CreatorCharts.latestByAccount([old],['dy'])[0].payload.pages[0].metrics.plays,undefined);
 assert.equal(CreatorCharts.refreshComparison([old,current],'dy').rows[0].delta,null);
 assert.equal(old.payload.pages[0].metrics.plays.value,0);
 assert.equal(CreatorCharts.trend([old,current],'views')[1].value,27);
});

test('Bilibili standalone initialization snapshots stay archived but cannot show false zero followers',()=>{
 const old={id:1,account_id:'b',created_at:'2026-12-06T12:00:00Z',payload:{platform:'bilibili',pages:[{kind:'fans',validation:'scoped_visible_fields_v2',url:'https://member.bilibili.com/york/data-center-web/dataCenter/audience?tmid=&bvid=',metrics:{followers:{value:0}}}]}};
 const corrected={id:2,account_id:'b',created_at:'2026-12-07T12:00:00Z',payload:{platform:'bilibili',pages:[{kind:'fans',validation:'creator_context_v3',url:'https://member.bilibili.com/platform/home',metrics:{followers:{value:20}}}]}};
 assert.equal(CreatorCharts.observation(old,'followers').metric,undefined);assert.equal(CreatorCharts.observation(corrected,'followers').metric.value,20);assert.equal(CreatorCharts.refreshComparison([old,corrected],'b').rows[0].delta,null);assert.equal(old.payload.pages[0].metrics.followers.value,0);
});

test('content source states distinguish verified empty, summary only, current page and unavailable per account',()=>{
 const accounts=['empty','summary','notes','unknown'].map(id=>({id,platform:'bilibili'}));
 const metrics=Object.fromEntries(['posts_total','posts_published','posts_pending','posts_rejected'].map(k=>[k,{value:0}]));
 const snapshots=accounts.slice(0,3).map((a,i)=>({id:i,account_id:a.id,created_at:'2026-12-07T05:00:00Z',payload:{platform:a.platform,pages:[i===2?{kind:'notes',notes:[]}:{kind:'content',validation:'creator_content_counts_v1',content_state:i===0?'confirmed_empty':'summary_only',metrics}]}}));
 assert.deepEqual(CreatorCharts.contentSummary(accounts,snapshots).map(c=>c.status),['confirmed_empty','summary_only','current_page','unavailable']);
 delete metrics.posts_rejected;assert.equal(CreatorCharts.contentSummary(accounts,snapshots)[0].status,'summary_only');
});

test('Xiaohongshu and Douyin counts keep unknown state counts missing and retain existing note pages',()=>{
 const accounts=[{id:'x',platform:'xiaohongshu'},{id:'d',platform:'douyin'}];
 const snapshots=accounts.map((a,i)=>({id:i,account_id:a.id,created_at:'2026-12-07T04:00:00Z',payload:{platform:a.platform,pages:[{kind:'content',validation:'creator_content_counts_v2',content_state:'summary_only',metrics:{posts_total:{value:i===0?3:53}}},...(i===0?[{kind:'notes',notes:[{title:'笔记'}]}]:[])]}}));
 const rows=CreatorCharts.contentSummary(accounts,snapshots);assert.equal(rows[0].status,'counts_and_page');assert.equal(rows[0].notes.length,1);assert.equal(rows[1].status,'summary_only');assert.equal(rows[1].metrics.posts_total.value,53);assert.equal(rows[1].metrics.posts_published,undefined);
});
test('Douyin negative comment totals leave a gap without changing raw data or signed growth',()=>{
  const records=[0,-1,3].map((value,i)=>({id:i,account_id:'a',created_at:new Date(i*1000).toISOString(),payload:{platform:'douyin',pages:[{kind:'account',metrics:{comments:{value},followers_net:{value:-2}}}]}}));
  assert.deepEqual(charts.trend(records,'account:comments').map(p=>p.value),[0,null,3]);
  assert.equal(charts.latestByAccount(records.slice(0,2),['a'])[0].payload.pages[0].metrics.comments,undefined);
  assert.equal(charts.refreshComparison(records,'a').rows.find(r=>r.key==='account:comments').delta,null);
  assert.equal(charts.trend(records,'account:followers_net')[1].value,-2);
  assert.equal(records[1].payload.pages[0].metrics.comments.value,-1);
});

test('trend ranges use inclusive local calendar days and exclude future dates',()=>{
  const points=['2026-12-09T23:59','2026-12-10T00:00','2026-12-16T23:59','2026-12-17T00:00'].map(time=>({time:new Date(time).toISOString()}));
  assert.deepEqual(charts.inRange(points,'7',null,null,new Date('2026-12-16T12:00')),points.slice(1,3));
  assert.deepEqual(charts.inRange(points,'custom','2026-12-16','2026-12-16'),[points[2]]);
  assert.deepEqual(charts.inRange(points,'all'),points);
});
test('hover matches the nearest record only on the same local day, preserving gaps and zero',()=>{
  const points=[{time:'2026-12-09T23:59',value:9},{time:'2026-12-10T01:00',value:0},{time:'2026-12-10T01:05',value:null}];
  assert.equal(charts.nearestOnDay(points,'2026-12-10T00:00').value,0);
  assert.equal(charts.nearestOnDay(points,'2026-12-10T01:04').value,null);
  assert.equal(charts.nearestOnDay(points,'2026-12-11T00:00'),null);
});

test('overview groups visible changes only, skipping missing, unchanged and incompatible fields',()=>{
  const items=['粉丝','点赞','评论','收藏','分享'].map((label,i)=>({label,entries:[{id:'account:'+i}]}));
  const rows=[2,-1,0,null,undefined,50].map((delta,i)=>({key:'account:'+i,delta}));
  assert.deepEqual(CreatorCharts.overviewInsights(items,{rows},[]),{up:['粉丝'],down:['点赞'],top:null,ties:0});
  assert.deepEqual(CreatorCharts.overviewInsights(items,{rows:[]},[{title:'无数据'},{title:'零',views:{value:0}}]),{up:[],down:[],top:null,ties:0});
});
test('overview selects the first tied leader without changing page order',()=>{
  const notes=[1,7,7,null].map((value,i)=>({title:String(i),views:{value}}));
  const result=CreatorCharts.overviewInsights([],{rows:[]},notes);
  assert.equal(result.top.title,'1');
  assert.equal(result.ties,2);
  assert.equal(notes[0].title,'0');
});

test('range change uses filtered endpoints and preserves rounded precision and zero',()=>{
  const points=[25,12,0].map((value,i)=>({time:'2026-12-'+(10+i)+'T12:00:00',value,unit:'count',precision:i===1?'rounded_display':null}));
  const selected=charts.inRange(points,'custom','2026-12-11','2026-12-12');
  assert.deepEqual(charts.rangeChange(selected),{from:points[1].time,to:points[2].time,delta:-12,unit:'count',approximate:true});
  assert.equal(charts.rangeChange(points).delta,-25);
});
test('range change never substitutes missing endpoints or mixes definitions',()=>{
  const [a,b,c]=[1,2,3].map(value=>({value,time:'2026-12-0'+value+'T10:00:00',label:'粉丝',unit:'count'}));
  for(const list of [[],[a],[a,a],[{...a,value:null},b,c],[a,b,{...c,value:null}]])assert.equal(charts.rangeChange(list),null);
  for(const field of ['label','scope','platform','period','unit'])assert.equal(charts.rangeChange([a,{...b,[field]:'changed'},c]),null);
  assert.equal(charts.rangeChange([a,{...b,value:null},c]).delta,2);
});

test('historical point compares to the preceding refresh even outside the date filter',()=>{
  const old=snapshot(1,12),current=snapshot(2,0);
  old.created_at='2026-12-01T01:00:00';
  current.created_at='2026-12-06T01:00:00';
  old.payload.pages[0].metrics.views.precision='rounded_display';
  const points=charts.trend([current,old],'views');
  const [point]=charts.inRange(points,'custom','2026-12-06','2026-12-06');
  assert.equal(points[0].change,null);
  assert.equal(point.change.delta,-12);
  assert.equal(point.change.approximate,true);
  assert.equal(point.change.from,old.created_at);
});
test('historical point never bridges missing readings or changed periods',()=>{
  const changed=snapshot(4,17);
  changed.payload.pages[0].period_raw='12-01 至 12-07';
  const points=charts.trend([snapshot(1,5),snapshot(2,null),snapshot(3,9),changed],'views');
  assert.ok(points.every(point=>point.change===null));
});

test('keyboard inspection stays within the current series of rendered points',()=>{
  const move=charts.markerDestination;
  assert.equal(move(1,4,'ArrowRight'),2);
  assert.equal(move(1,4,'ArrowLeft'),0);
  assert.equal(move(0,4,'ArrowLeft'),0);
  assert.equal(move(3,4,'ArrowRight'),3);
  assert.equal(move(2,4,'Home'),0);
  assert.equal(move(1,4,'End'),3);
  assert.equal(move(0,1,'End'),0);
  assert.equal(move(0,0,'Home'),null);
  assert.equal(move(0,4,'Tab'),null);
});

test('vertical navigation keeps the original comparison time across accounts',()=>{
  const point=(minute,value=1)=>({time:new Date(2026,11,17,12,minute).toISOString(),value});
  const origin=point(0),near=point(1,0),far=point(10);
  const series=[{points:[origin,point(5)]},{points:[point(9)]},{points:[near,far]}];
  assert.equal(charts.adjacentObservation(series,0,'ArrowDown',origin),series[1].points[0]);
  assert.equal(charts.adjacentObservation(series,1,'ArrowDown',origin),near);
  assert.equal(charts.adjacentObservation(series,1,'ArrowUp',origin),origin);
  assert.equal(charts.adjacentObservation(series,0,'ArrowUp',origin),null);
  assert.equal(charts.adjacentObservation(series,2,'ArrowDown',origin),null);
});
test('account switching respects the nearest missing observation and local day',()=>{
  const origin={time:'2026-12-17T00:01:00',value:3};
  const series=[{points:[origin]},{points:[{time:'2026-12-16T23:59:00',value:5}]},
    {points:[{...origin,value:null},{time:'2026-12-17T00:02:00',value:7}]},{points:[]}];
  assert.equal(charts.adjacentObservation(series,0,'ArrowDown',origin),null);
  const last={...origin,value:0};
  series.push({points:[last]});
  assert.equal(charts.adjacentObservation(series,0,'ArrowDown',origin),last);
});

test('repairing the latest snapshot changes only the retried page time',()=>{
  const first=snapshot(1,12),second=snapshot(2,14);
  const retried='2026-12-06T02:00:00Z';
  second.payload.pages.push({kind:'fans',retried_at:retried,metrics:{followers:{value:20}}});
  const history=[second,first];
  const account=charts.trend(history,'account:views'),fans=charts.trend(history,'fans:followers');
  assert.equal(account[1].time,second.created_at);
  assert.equal(account[1].change.delta,2);
  assert.equal(fans.length,2);
  assert.equal(fans[1].time,retried);
  assert.equal(fans[1].change,null);
});
test('restored history with larger database ids stays behind newer observations',()=>{
  const old={id:99,account_id:'a',created_at:'2026-12-01T00:00:00Z',payload:{platform:'douyin',pages:[{kind:'fans',metrics:{followers:{value:11}}}]}};
  const latest={id:3,account_id:'a',created_at:'2026-12-12T00:00:00Z',payload:{platform:'douyin',status:'partial',errors:[{kind:'fans'}],pages:[]}};
  const [result]=CreatorCharts.dashboardSnapshots([old,latest],['a']);
  assert.equal(result.id,3);
  assert.equal(result.payload.pages[0].previousCapture,old.created_at);
});
