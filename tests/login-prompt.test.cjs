const test=require('node:test'),assert=require('node:assert/strict');require('../native-ui/login-prompt.js');
function fixture(){let time=0,view=null;const dismissed=[];const prompt=globalThis.CreatorLoginPrompt.create({now:()=>time,onChange:value=>view=value,onDismiss:(n,reason)=>dismissed.push([n.id,reason])});return {prompt,dismissed,get view(){return view;},setTime(value){time=value;prompt.tick();}};}
const notice=(id,source='douyin')=>({id,source_id:source,platform:source==='douyin'?'抖音':'B站',kind:'login',expires_at_ms:60000});
test('polling never resets the ten-second countdown and expiry never selects login',()=>{
  const f=fixture(),n=notice('a');f.prompt.sync([n]);assert.equal(f.view.seconds,10);f.setTime(6000);f.prompt.sync([n]);assert.equal(f.view.seconds,4);assert.equal(f.view.fraction,.4);f.setTime(10000);assert.equal(f.view,null);assert.deepEqual(f.dismissed,[['a','expired']]);assert.equal(f.prompt.take(),null);f.prompt.sync([n]);assert.equal(f.view,null);
});
test('multiple platforms queue independently with a fresh ten seconds when displayed',()=>{
  const f=fixture();f.prompt.sync([notice('a'),notice('b','bilibili')]);f.setTime(10000);assert.equal(f.view.notice.id,'b');assert.equal(f.view.seconds,10);f.setTime(20000);assert.equal(f.view,null);assert.deepEqual(f.dismissed,[['a','expired'],['b','expired']]);
});
test('clicking login selects exactly the current platform and hides that prompt',()=>{
  const f=fixture();f.prompt.sync([notice('a')]);f.setTime(9000);assert.equal(f.prompt.take().source_id,'douyin');assert.equal(f.view,null);assert.deepEqual(f.dismissed,[['a','login']]);assert.equal(f.prompt.take(),null);
});
test('an expiry-boundary click never logs into the next queued platform by mistake',()=>{
  const f=fixture();let time=0;const p=globalThis.CreatorLoginPrompt.create({now:()=>time,onChange:()=>{}});p.sync([notice('a'),notice('b','bilibili')]);time=10000;assert.equal(p.take(),null);assert.equal(p.take().id,'b');
});
test('manual dismiss stays hidden across polling; a new attempt may prompt again',()=>{
  const f=fixture();f.prompt.sync([notice('a')]);f.prompt.dismiss();f.prompt.sync([notice('a')]);assert.equal(f.view,null);f.prompt.sync([notice('new')]);assert.equal(f.view.notice.id,'new');assert.deepEqual(f.dismissed,[['a','dismissed']]);
});
test('expired backend notices are ignored even after a delayed poll',()=>{const f=fixture();f.setTime(60001);f.prompt.sync([notice('a')]);assert.equal(f.view,null);});
test('a successful check can withdraw an expired-session notice before its countdown finishes',()=>{const f=fixture();f.prompt.sync([notice('a'),notice('b','bilibili')]);f.prompt.sync([notice('b','bilibili')]);assert.equal(f.view.notice.id,'b');assert.deepEqual(f.dismissed,[['a','resolved']]);});
