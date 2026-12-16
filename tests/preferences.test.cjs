const test=require('node:test');const assert=require('node:assert/strict');
require('../native-ui/preferences.js');require('../native-ui/charts.js');
const prefs=globalThis.CreatorPreferences;
test('corrupt or unavailable local preferences fall back to usable defaults',()=>{
  assert.deepEqual(prefs.read({getItem:()=>'{broken'}),prefs.defaults());
  assert.deepEqual(prefs.read({getItem:()=>{throw Error('unavailable');}}),prefs.defaults());
  const n=prefs.normalize({trendType:'pie',compositionType:'area',rankingLimit:-1,labels:'true',rankingColor:'url(script)',interactionColors:['red']});
  assert.equal(n.trendType,'line');assert.equal(n.compositionType,'donut');assert.equal(n.rankingLimit,5);assert.equal(n.labels,false);assert.equal(n.rankingColor,'#0a84ff');assert.equal(n.interactionColors[0],'#0a84ff');
});
test('custom display settings round trip independently of credentials and data',()=>{
  let saved;const storage={setItem:(k,v)=>saved=v,getItem:()=>saved};
  const value=prefs.write(storage,{...prefs.defaults(),trendType:'bar',compositionType:'bar',accountColors:{a:'#AABBCC',b:'invalid'},interactionColors:['#112233'],rankingLimit:20,startView:'topics',autoHideProgress:false,reduceMotion:true});
  assert.deepEqual(prefs.read(storage),value);assert.equal(value.accountColors.a,'#AABBCC');assert.equal(value.accountColors.b,undefined);assert.equal(value.interactionColors.length,4);assert.equal(value.autoHideProgress,false);assert.equal(value.startView,'topics');
  assert.throws(()=>prefs.write({setItem:()=>{throw Error('full');}},value),/full/);
});
test('ranking preference changes visible scope without adding or fabricating data',()=>{
  const notes=Array.from({length:12},(_,i)=>({title:String(i),views:{value:i}}));
  assert.equal(CreatorCharts.ranking(notes,10).length,10);assert.equal(CreatorCharts.ranking(notes,20).length,12);assert.equal(CreatorCharts.ranking(notes,999).length,5);assert.equal(CreatorCharts.ranking(notes,10)[0].value,11);
});
test('display choices survive restart and toggling customization without losing selections',()=>{
  let saved;const storage={setItem:(k,v)=>saved=v,getItem:()=>saved};
  const old=prefs.normalize({trendType:'bar'});assert.equal(prefs.isVisible(old,'views'),true);
  const selected=prefs.write(storage,{...old,customDisplay:true,displayItems:{...old.displayItems,views:false,composition:false}});
  assert.equal(prefs.isVisible(prefs.read(storage),'views'),false);assert.equal(prefs.isVisible(selected,'followers'),true);
  const all=prefs.write(storage,{...selected,customDisplay:false});assert.equal(prefs.isVisible(all,'views'),true);
  const restored=prefs.normalize({...prefs.read(storage),customDisplay:true});assert.equal(prefs.isVisible(restored,'views'),false);
  const invalid=prefs.normalize({customDisplay:true,displayItems:{views:'false',unknown:false}});assert.equal(invalid.displayItems.views,true);assert.equal(invalid.displayItems.unknown,undefined);
  const none=prefs.normalize({customDisplay:true,displayItems:Object.fromEntries(Object.keys(prefs.displayOptions).map(k=>[k,false]))});assert.equal(Object.keys(prefs.displayOptions).some(k=>prefs.isVisible(none,k)),false);
});

test('everyday view shows familiar metrics while detailed metrics remain opt-in',()=>{
  const simple=prefs.defaults();
  for(const key of ['views','followers','likes','comments','favorites','shares','coins','danmaku','trend','composition'])assert.equal(prefs.isVisible(simple,key),true,key);
  for(const key of ['cover_ctr','avg_watch_seconds','video_completion_rate','impressions'])assert.equal(prefs.isVisible(simple,key),false,key);
  assert.equal(prefs.isVisible(prefs.normalize({...simple,customDisplay:true}),'cover_ctr'),true);
  for(const key of ['dictionary','platformComparison','refreshComparison','ranking'])assert.equal(prefs.displayOptions[key],undefined);
});

test('existing all-on preferences move to the simple view and later choices survive restart',()=>{
  let saved=JSON.stringify({customDisplay:true,displayItems:{views:false,cover_ctr:true}});
  const storage={getItem:()=>saved,setItem:(_key,value)=>saved=value};
  const migrated=prefs.read(storage);assert.equal(prefs.isVisible(migrated,'views'),false);assert.equal(prefs.isVisible(migrated,'cover_ctr'),false);
  prefs.write(storage,{...migrated,displayItems:{...migrated.displayItems,cover_ctr:true}});
  assert.equal(prefs.isVisible(prefs.read(storage),'cover_ctr'),true);
});
test('overview restores the chosen accounts and dates without persisting account details',()=>{
  const accounts=[{id:'a'},{id:'b'}];
  let saved;
  const storage={getItem:()=>saved,setItem:(key,value)=>saved=value};
  const view={ids:['b','removed'],metric:'followers',range:'custom',start:'2026-12-01',end:'2026-12-16'};
  prefs.writeOverview(storage,{...view,accounts});
  assert.deepEqual(JSON.parse(saved),view);
  assert.deepEqual(prefs.readOverview(storage,accounts),{...view,ids:['b']});
  assert.deepEqual(prefs.readOverview(storage,[accounts[0]]).ids,['a']);
  prefs.writeOverview(storage,{...view,ids:[],start:'2026-02-31'});
  assert.deepEqual(prefs.readOverview(storage,accounts).ids,[]);
  assert.equal(prefs.readOverview(storage,accounts).range,'all');
  saved='{';
  assert.deepEqual(prefs.readOverview(storage,accounts).ids,['a','b']);
});
