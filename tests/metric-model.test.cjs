const test=require('node:test');const assert=require('node:assert/strict');require('../native-ui/metric-model.js');require('../native-ui/charts.js');
const model=CreatorMetrics;
const metric=(platform='douyin',key='plays',period=null,value=10)=>model.describe(platform,{period_raw:period,coverage:'current_visible_overview',url:'https://creator.douyin.com/creator-micro/home',source_kind:'official_page_dom'},key,{value,label:key==='plays'?'播放量':key,unit:'count',precision:'rounded_display'},'2026-12-06T09:35:17Z');
test('native observations preserve raw source, precision, scope and missing values',()=>{const d=metric();assert.equal(d.value,10);assert.equal(d.precision,'rounded_display');assert.equal(d.period,null);assert.equal(d.coverage,'current_visible_overview');assert.equal(d.sourceKind,'official_page_dom');assert.equal(metric('douyin','plays',null,NaN).value,null);assert.equal(metric('douyin','plays',null,0).value,0);});
test('matching labels and periods across different platforms do not establish equivalence',()=>{const a=metric('douyin','plays','12-01 至 12-05'),b=metric('bilibili','plays','12-01 至 12-05');assert.equal(model.assess([a,b]).status,'parallel');assert.equal(model.assess([metric('douyin','followers'),metric('bilibili','followers')]).status,'parallel');});
test('same-platform metrics require matching labels, units and explicit periods',()=>{const a=metric('douyin','plays','12-01 至 12-05');assert.equal(model.assess([a,{...a}]).status,'conditional');assert.equal(model.assess([a,{...a,period:null}]).status,'pending');assert.equal(model.assess([a,{...a,label:'总播放量'}]).status,'parallel');assert.equal(model.assess([a,{...a,unit:'seconds'}]).status,'parallel');});
test('missing accounts stay excluded; zero observations are included',()=>{assert.equal(model.assess([metric('douyin','plays',null,null)]).status,'missing');const result=model.assess([metric('douyin','plays',null,0),metric('bilibili','plays',null,null)]);assert.equal(result.status,'single');assert.equal(result.missing,1);});
test('follower stock, net additions and new follows retain distinct meanings',()=>{assert.equal(metric('douyin','followers').kind,'时点存量');assert.equal(metric('douyin','followers_net').kind,'区间净变化');assert.equal(metric('douyin','followers_added').kind,'区间新增');assert.match(metric('douyin','followers_net').note,/不等同新增/);});
test('old inferred lifetime labels and new unverified totals never gain verified growth rates',()=>{const snapshot=(id,scope,value)=>({id,account_id:'a',created_at:`2026-12-06T09:00:0${id}Z`,payload:{platform:'bilibili',pages:[{kind:'overview',metrics:{plays:{value,label:'总播放量',unit:'count',metric_window:scope}}}]}});const r=CreatorCharts.refreshComparison([snapshot(1,'lifetime',10),snapshot(2,'label_total_unverified',20)],'a').rows[0];assert.equal(r.delta,10);assert.equal(r.percent,null);assert.equal(r.status,'observation');assert.match(r.reason,/待确认/);});

const account=(id,platform)=>({id,platform,name:id});
const snap=(account,pages)=>({account_id:account.id,created_at:'2026-12-07T01:00:00Z',payload:{platform:account.platform,pages}});
const page=(kind,metrics,period_raw=null)=>({kind,metrics,period_raw});
const count=(label,value,extra={})=>({label,value,unit:'count',metric_window:'account_period_v2',...extra});
test('single selection exposes only actually read platform fields, including zero and specific indicators',()=>{
 const a=account('a','douyin'),rows=model.dashboard([a],[snap(a,[page('account',{plays:count('总播放量',27),five_second_completion_rate:{value:.2439,unit:'ratio',label:'5秒完播率'},missing:{value:null}}),page('fans',{followers:count('总粉丝量',57),followers_net:count('粉丝净增',0)})])]);
 assert.equal(rows.length,4);assert.equal(rows[0].key,'views');assert.ok(rows.some(r=>r.key==='five_second_completion_rate'));assert.ok(rows.some(r=>r.key==='followers_net'&&r.entries[0].metric.value===0));assert.ok(!rows.some(r=>r.key==='impressions'));
});
test('Bilibili single account with only confirmed fans never receives empty playback cards',()=>{
 const a=account('b','bilibili'),rows=model.dashboard([a],[snap(a,[page('fans',{followers:count('粉丝总数',20)})])]);assert.deepEqual(rows.map(r=>r.key),['followers']);assert.equal(rows[0].entries[0].metric.value,20);
});
test('cross-platform comparison retains confirmed follower stocks but excludes native plays and incomplete metrics',()=>{
 const a=account('d','douyin'),b=account('b','bilibili'),snapshots=[snap(a,[page('account',{plays:count('播放量',27),likes:count('点赞',0)},'12-01 至 12-07'),page('fans',{followers:count('总粉丝量',57)})]),snap(b,[page('account',{plays:count('播放量',0)},'12-01 至 12-07'),page('fans',{followers:count('粉丝总数',20)})])];
 const rows=model.dashboard([a,b],snapshots);assert.deepEqual(rows.map(r=>r.key),['followers']);assert.equal(rows[0].entries.length,2);
});
test('same-platform comparisons require all accounts and matching fields, periods, units and scope',()=>{
 const a=account('a','douyin'),b=account('b','douyin'),make=(period='12-01 至 12-07',unit='count',scope='account_period_v2')=>[snap(a,[page('account',{plays:count('总播放量',27)},'12-01 至 12-07')]),snap(b,[page('account',{plays:count('总播放量',0,{unit,metric_window:scope})},period)])];
 assert.equal(model.dashboard([a,b],make()).length,1);assert.equal(model.dashboard([a,b],make(null)).length,0);assert.equal(model.dashboard([a,b],make('other')).length,0);assert.equal(model.dashboard([a,b],make('12-01 至 12-07','seconds')).length,0);assert.equal(model.dashboard([a,b],make('12-01 至 12-07','count','other')).length,0);assert.equal(model.dashboard([a,b],make().slice(0,1)).length,0);
});
test('qualified trend selection reads the correct page instead of borrowing account metrics',()=>{
 const a=account('d','douyin'),s=snap(a,[page('account',{followers_net:count('净增',99)}),page('fans',{followers_net:count('粉丝净增',-2)})]);assert.equal(CreatorCharts.observation(s,'fans:followers_net').metric.value,-2);assert.equal(CreatorCharts.observation(s,'account:plays').metric,undefined);
});

test('management counts describe their native scope without implying public or period publication totals',()=>{
 const d=model.describe('douyin',{kind:'content',coverage:'content_management_header_count'},'posts_total',{value:53,label:'作品',unit:'count',metric_window:'content_management_header_count_v1'});
 assert.equal(d.kind,'管理页计数');assert.match(d.note,/不等于公开作品数/);assert.equal(d.label,'作品');
});

test('only an explicitly failed dashboard page can show a dated reading from the same account',()=>{
  const account={id:'a',platform:'douyin'};
  const snap=(id,account_id,pages)=>({id,account_id,created_at:new Date(id*1000).toISOString(),payload:{platform:'douyin',pages}});
  const fans=value=>({kind:'fans',metrics:{followers:{value,unit:'count'}}});
  const old=snap(1,'a',[fans(20)]),other=snap(2,'b',[fans(100)]);
  const current=snap(3,'a',[{kind:'account',metrics:{plays:{value:0}}}]);
  Object.assign(current.payload,{status:'partial',errors:[{kind:'fans'}]});
  const history=[current,other,old];
  const dashboard=()=>model.dashboard([account],CreatorCharts.dashboardSnapshots(history,['a']));
  const follower=dashboard().find(m=>m.key==='followers').entries[0];
  assert.equal(follower.metric.value,20);
  assert.equal(follower.page.previousCapture,old.created_at);
  assert.equal(current.payload.pages.length,1);
  assert.equal(CreatorCharts.dashboardSnapshots(history,['a','b'])[0].payload.pages.length,1);
  assert.equal(CreatorCharts.trend([old,current],'fans:followers')[1].value,null);
  assert.equal(CreatorCharts.refreshComparison(history,'a').rows.find(r=>r.key==='fans:followers').delta,null);
  current.payload.pages[0].metrics.followers={value:0,unit:'count'};
  assert.equal(dashboard().find(m=>m.key==='followers').entries[0].metric.value,0);
  current.payload.errors=[{kind:'content'}];
  assert.equal(CreatorCharts.dashboardSnapshots(history,['a'])[0].payload.pages.length,1);
});
