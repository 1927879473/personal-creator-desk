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
