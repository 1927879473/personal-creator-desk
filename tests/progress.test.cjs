const test=require('node:test');
const assert=require('node:assert/strict');
require('../native-ui/progress.js');
function fixture(){
  const visible=[],timers=new Map();let id=0;
  const dock=globalThis.CreatorProgress.create(v=>visible.push(v),(fn,delay)=>{timers.set(++id,{fn,delay});return id;},id=>timers.delete(id));
  return {dock,visible,timers,finish(){const timer=[...timers.values()][0];timers.clear();timer.fn();}};
}
test('opening the app with an old success does not show the dock',()=>{const f=fixture();f.dock.observe('success',false);assert.deepEqual(f.visible,[]);assert.equal(f.timers.size,0);});
test('completion seen before command returns still hides once no longer active',()=>{const f=fixture();f.dock.start();f.dock.observe('running',true);f.dock.observe('success',true);assert.equal(f.timers.size,0);f.dock.observe('success',false);assert.equal(f.timers.size,1);f.dock.observe('success',false);assert.equal(f.timers.size,1);f.finish();assert.equal(f.visible.at(-1),false);});
test('a new refresh cancels the old dismissal timer',()=>{const f=fixture();f.dock.start();f.dock.observe('success',false);f.dock.start();assert.equal(f.timers.size,0);assert.equal(f.visible.at(-1),true);});
test('verification and failures remain available until acted on',()=>{const f=fixture();f.dock.observe('waiting_login',false);assert.equal(f.visible.at(-1),true);f.dock.observe('error',false);assert.equal(f.timers.size,0);f.dock.dismiss();assert.equal(f.visible.at(-1),false);});
test('disabling auto-hide cancels dismissal and retains completed progress until dismissed',()=>{const f=fixture();f.dock.start();f.dock.observe('success',false);assert.equal(f.timers.size,1);f.dock.setAutoHide(false);assert.equal(f.timers.size,0);f.dock.observe('success',false);assert.equal(f.visible.at(-1),true);assert.equal(f.timers.size,0);f.dock.dismiss();assert.equal(f.visible.at(-1),false);f.dock.setAutoHide(true);f.dock.start();f.dock.observe('success',false);assert.equal(f.timers.size,1);});
