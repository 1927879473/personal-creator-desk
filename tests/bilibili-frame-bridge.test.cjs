const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const bridge=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/bilibili-frame-bridge.js'),'utf8');
const origin='https://member.bilibili.com',path='/york/data-center-web/dataCenter/video';
function setup(){let now=1000;const sent=[],listeners={};const child={postMessage:(data,target)=>sent.push({data,target})};const frame={src:origin+path+'?tmid=&bvid=',contentWindow:child};const window={addEventListener:(name,handler)=>listeners[name]=handler};window.parent=window;
 vm.runInNewContext(bridge,{window,location:{origin,pathname:'/platform/data-up/video'},document:{querySelectorAll:()=>[frame]},URL,Date:{now:()=>now},Map,Object,JSON});
 return {api:window.__creatorBiliBridge,sent,child,frame,emit:event=>listeners.message(event),advance:n=>now+=n};}
const result={status:'ready',platform:'bilibili',kind:'account',url:origin+path+'?tmid=&bvid=',source_kind:'official_page_dom',validation:'creator_context_v3',period_raw:'近7天 · 更新至12月6日',metrics:{plays:{value:0,label:'播放量'}}};
test('frame reads preserve parent context and accept only a matching official frame response',()=>{
 const f=setup();assert.equal(f.api.read('account'),null);assert.equal(f.sent.length,1);const nonce=f.sent[0].data.nonce;
 f.emit({origin,source:{},data:{type:'creator-desk:bili-result:v1',nonce,kind:'account',result}});assert.equal(f.api.read('account'),null);
 f.emit({origin:'https://evil.test',source:f.child,data:{type:'creator-desk:bili-result:v1',nonce,kind:'account',result}});assert.equal(f.api.read('account'),null);
 f.emit({origin,source:f.child,data:{type:'creator-desk:bili-result:v1',nonce,kind:'account',result}});assert.equal(f.api.read('account').metrics.plays.value,0);
 f.advance(3000);assert.equal(f.api.read('account'),null);
});
test('wrong metric scopes, absent periods and detached frames cannot reuse cached account data',()=>{
 const f=setup();f.api.read('account');const nonce=f.sent[0].data.nonce,send=r=>f.emit({origin,source:f.child,data:{type:'creator-desk:bili-result:v1',nonce,kind:'account',result:r}});
 send({...result,kind:'fans'});assert.equal(f.api.read('account'),null);send({...result,period_raw:null});assert.equal(f.api.read('account'),null);send({...result,url:'https://evil.test'+path});assert.equal(f.api.read('account'),null);
 send(result);assert.ok(f.api.read('account'));f.frame.src='https://evil.test'+path;assert.equal(f.api.read('account'),null);
});
test('a data iframe replies only to its own official parent with the requested matching scope',()=>{
 const listeners={},sent=[],parent={postMessage:(data,target)=>sent.push({data,target})},window={parent,addEventListener:(name,handler)=>listeners[name]=handler};
 vm.runInNewContext(bridge.replace('/*__BILIBILI_CAPTURE__*/','return '+JSON.stringify(result)+';'),{window,location:{origin,pathname:path}});
 const data={type:'creator-desk:bili-read:v1',nonce:'a',kind:'account'};
 listeners.message({origin,source:{},data});listeners.message({origin:'https://evil.test',source:parent,data});listeners.message({origin,source:parent,data:{...data,kind:'fans'}});assert.equal(sent.length,0);
 listeners.message({origin,source:parent,data});assert.equal(sent.length,1);assert.equal(sent[0].target,origin);assert.equal(sent[0].data.result.metrics.plays.value,0);
});
test('frame integration never reads login material or adds network requests',()=>{for(const text of ['document.cookie','localStorage','sessionStorage','fetch(','XMLHttpRequest'])assert.ok(!bridge.includes(text));});

test('an official container URL may route to its data page without changing iframe src',()=>{
 const f=setup();f.frame.src=origin+'/york/data-center-web/';f.api.read('account');const nonce=f.sent[0].data.nonce;
 f.emit({origin,source:f.child,data:{type:'creator-desk:bili-result:v1',nonce,kind:'account',result}});
 assert.equal(f.api.read('account').metrics.plays.value,0);
});
