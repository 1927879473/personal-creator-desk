const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const script=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/capture-content.js'),'utf8');
const sources={xiaohongshu:{host:'creator.xiaohongshu.com',path:'/new/note-manager',text:'笔记管理\n数据看板\n全部 3\n已发布\n审核中\n未通过\n笔记标题\n2026-11-25 01:00\n540'},douyin:{host:'creator.douyin.com',path:'/creator-micro/content/manage',text:'内容管理\n数据中心\n作品 (53)\n作品合集\n审核状态\n体裁\n发布日期\n最新发布\n预览作品\n作品标题\n2025年11月03日 00:02\n播放\n1435\n点赞\n27'}};
function capture(platform,options={}){const config=sources[platform],document={title:'官方管理页',body:{innerText:options.text??config.text},querySelector:()=>options.loginInput?{}:null,querySelectorAll:selector=>selector==='input'?options.inputs||[]:[]};const host=options.host||config.host;return JSON.parse(JSON.stringify(vm.runInNewContext(script.replace('__CAPTURE_PLATFORM__',platform),{document,location:{hostname:host,origin:'https://'+host,pathname:options.path||config.path},Date})));}
test('official management header counts are read without deriving published status or counting rendered rows',()=>{
 for(const [platform,total] of [['xiaohongshu',3],['douyin',53]]){const result=capture(platform);assert.equal(result.status,'ready');assert.equal(result.metrics.posts_total.value,total);assert.equal(Object.keys(result.metrics).length,1);assert.equal(result.metrics.posts_published,undefined);assert.equal(result.content_state,'summary_only');assert.equal(result.period_raw,null);assert.deepEqual(result.notes,[]);assert.equal(result.validation,'creator_content_counts_v2');assert.match(result.warnings.join(' '),/不按当前页条数/);}
 assert.equal(capture('xiaohongshu').metrics.posts_total.label,'全部');assert.equal(capture('douyin').metrics.posts_total.label,'作品');assert.notEqual(capture('xiaohongshu').metrics.posts_total.metric_window,capture('douyin').metrics.posts_total.metric_window);
});
test('split counters, commas, and Chinese parentheses retain raw count precision',()=>{
 assert.equal(capture('xiaohongshu',{text:sources.xiaohongshu.text.replace('全部 3','全部\n3')}).metrics.posts_total.value,3);
 const r=capture('douyin',{text:sources.douyin.text.replace('(53)','（1,053）')});assert.equal(r.metrics.posts_total.value,1053);assert.equal(r.metrics.posts_total.raw_display,'1,053');
});
test('wrong route, origin, navigation, active search and ambiguous counters fail closed',()=>{
 for(const platform of Object.keys(sources)){const config=sources[platform];assert.equal(capture(platform,{path:'/home'}).status,'loading');assert.equal(capture(platform,{host:config.host+'.evil.test'}).status,'wrong_origin');assert.equal(capture(platform,{text:config.text.replace(platform==='douyin'?'数据中心':'数据看板','')}).status,'loading');assert.equal(capture(platform,{inputs:[{placeholder:'搜索作品',value:'title'}]}).diagnostics.reason,'content_search_active');assert.equal(capture(platform,{text:config.text+'\n'+config.text}).status,'loading');}
});
test('initialization zeros and unsettled positive counts are never saved as empty content',()=>{
 const x=sources.xiaohongshu.text;assert.equal(capture('xiaohongshu',{text:x.replace('全部 3','全部 0')}).status,'loading');
 const empty=capture('xiaohongshu',{text:'笔记管理\n数据看板\n全部 0\n已发布\n审核中\n未通过\n暂无笔记'});assert.equal(empty.status,'ready');assert.equal(empty.content_state,'confirmed_empty');
 assert.equal(capture('douyin',{text:sources.douyin.text.replace('2025年11月03日 00:02','加载中')}).status,'loading');
 assert.equal(capture('douyin',{text:sources.douyin.text+'\n暂无作品'}).status,'loading');
});
test('authentication and verification take priority, and collection never reads credentials or issues requests',()=>{
 for(const platform of Object.keys(sources)){assert.equal(capture(platform,{text:sources[platform].text+'\n请先登录'}).status,'needs_login');assert.equal(capture(platform,{loginInput:true}).status,'needs_login');assert.equal(capture(platform,{text:sources[platform].text+'\n请完成验证'}).status,'verification_required');}
 for(const forbidden of ['document.cookie','localStorage','sessionStorage','fetch(','XMLHttpRequest','__TAURI','.click('])assert.ok(!script.includes(forbidden));
});

test("Douyin preview accessible names are not required in visible body text",()=>{const r=capture("douyin",{text:sources.douyin.text.replace("预览作品\n","")});assert.equal(r.status,"ready");assert.equal(r.metrics.posts_total.value,53);});
