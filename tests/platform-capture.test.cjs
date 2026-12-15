const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const capture=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/capture-platform.js'),'utf8');
function read(platform,text,{kind='account',hostname=platform==='douyin'?'creator.douyin.com':'member.bilibili.com',frame=null,pathname='/data'}={}){
  const document={title:'官方创作者后台',body:{innerText:text},querySelector:()=>null,querySelectorAll:selector=>selector==='iframe'&&frame?[frame]:[]};
  return JSON.parse(JSON.stringify(vm.runInNewContext(capture.replace('__CAPTURE_PLATFORM__',platform).replace('__CAPTURE_KIND__',kind),{document,location:{hostname,origin:'https://'+hostname,pathname,search:''},Date,URL})));
}
const dy='内容管理\n数据中心\n最新作品\n播放量\n0\n点赞量\n0\n评论量\n1\n作品数据\n统计周期：2026-11-29 至 2026-12-05\n总播放量\n27\n总点赞量\n0\n总评论量\n-1\n总分享量\n0\n5秒完播率\n24.39%\n2秒跳出率\n56.1%\n封面点击率\n52.94%\n平均播放时长\n4.56s\n粉丝分析\n粉丝数据\n统计周期：2026-11-29 至 2026-12-05\n总粉丝量\n57\n粉丝净增\n0\n吸粉量\n2\n脱粉量\n2\n回访粉丝量\n3\n粉丝画像\n粉丝数达到300可查看粉丝画像';
const bili='核心数据概览\n更新至12月5日\n时间选择\n近7天\n播放量\n0\n空间访客\n0\n净增粉丝\n0\n点赞\n0\n收藏\n0\n硬币\n0\n评论\n0\n弹幕\n0\n分享\n0\n收益数据\n总收益（元）\n999';
test('Douyin account section excludes latest-work numbers and preserves negative raw counts',()=>{
 const r=read('douyin',dy);assert.equal(r.status,'ready');assert.equal(r.kind,'account');assert.equal(r.metrics.plays.value,27);assert.equal(r.metrics.comments.value,-1);assert.equal(r.metrics.followers,undefined);assert.equal(r.period_raw,'2026-11-29 至 2026-12-05');assert.equal(r.validation,'scoped_visible_fields_v2');assert.equal(r.metrics.plays.evidence.kind,'scoped_adjacent_label_value');
});
test('rates and seconds have explicit units and correct numeric scale',()=>{const r=read('douyin',dy);assert.equal(r.metrics.cover_ctr.value,.5294);assert.equal(r.metrics.cover_ctr.unit,'ratio');assert.equal(r.metrics.avg_watch_seconds.value,4.56);assert.equal(r.metrics.avg_watch_seconds.unit,'seconds');assert.equal(r.metrics.five_second_completion_rate.raw_display,'24.39%');});
test('fan counts remain separate from net changes and unavailable portraits',()=>{const r=read('douyin',dy,{kind:'fans'});assert.equal(r.metrics.followers.value,57);assert.equal(r.metrics.followers_net.value,0);assert.equal(r.metrics.followers_added.value,2);assert.equal(r.metrics.followers_lost.value,2);assert.equal(r.metrics.returning_followers.value,3);assert.equal(r.metrics.plays,undefined);});
test('same-origin Bilibili embedded data can be read without mixing revenue',()=>{
 const frame={src:'https://member.bilibili.com/york/data-center-web/dataCenter/video?tmid=&bvid=',contentDocument:{body:{innerText:bili},querySelectorAll:()=>[]}};
 const r=read('bilibili','创作中心\n内容管理\n数据中心',{frame});assert.equal(r.status,'ready');assert.equal(r.metrics.plays.value,0);assert.equal(r.metrics.coins.label,'硬币');assert.equal(r.period_raw,'近7天 · 更新至12月5日');assert.equal(r.metrics.revenue,undefined);
 assert.equal(read('bilibili','创作中心\n内容管理',{frame:{...frame,src:'https://evil.test/york/data-center-web/dataCenter/video'}}).status,'loading');
});
test('Bilibili fan section and rounded values retain source scope',()=>{const r=read('bilibili','数据概览\n粉丝分析\n数据概览\n更新至12月5日\n近30天\n粉丝总数\n1.2万\n新增关注\n3\n取消关注\n2\n净增粉丝\n1\n粉丝粘性\n粉丝总数\n999',{kind:'fans'});assert.equal(r.metrics.followers.value,12000);assert.equal(r.metrics.followers.precision,'rounded_display');assert.equal(r.metrics.followers_lost.value,2);});
test('missing sections and repeated labels fail closed rather than borrowing latest work',()=>{
 assert.equal(read('douyin','内容管理\n数据中心\n最新作品\n播放量\n100').status,'loading');
 const r=read('douyin',dy.replace('总播放量\n27','总播放量\n27\n总播放量\n100'));assert.equal(r.metrics.plays,undefined);
 assert.equal(read('douyin',dy,{kind:'overview'}).status,'unsupported_scope');
});
test('auth still works on home, while verification and login take priority',()=>{
 assert.equal(read('douyin','内容管理\n数据中心\n账号总览\n播放量\n27\n主页访问量\n31\n互动管理',{kind:'auth'}).status,'authenticated');
 assert.equal(read('bilibili','创作中心\n内容管理\n播放量\n3886\n粉丝总数\n20',{kind:'auth'}).status,'authenticated');
 assert.equal(read('douyin',dy+'\n扫码登录',{kind:'auth'}).status,'needs_login');assert.equal(read('douyin',dy+'\n请完成验证').status,'verification_required');
});
test('host confusion and credential or network access are rejected',()=>{
 assert.equal(read('douyin',dy,{hostname:'member.bilibili.com'}).status,'wrong_origin');for(const forbidden of ['document.cookie','localStorage','sessionStorage','fetch(','XMLHttpRequest','__TAURI'])assert.ok(!capture.includes(forbidden));
});

test('Bilibili logged-in creator identity confirms auth before metric cards finish rendering',()=>{
 assert.equal(read('bilibili','内容管理\n数据中心\n成为UP主的第3430天\n数据正在加载',{kind:'auth'}).status,'authenticated');
 assert.equal(read('bilibili','内容管理\n数据中心\n数据正在加载',{kind:'auth'}).status,'loading');
 assert.equal(read('bilibili','内容管理\n数据中心\n成为UP主的第3430天\n请完成验证',{kind:'auth'}).status,'verification_required');
 assert.equal(read('bilibili','内容管理\n数据中心\n成为UP主的第3430天\n扫码登录',{kind:'auth'}).status,'needs_login');
});

test('Bilibili standalone data documents are never trusted as account data',()=>{
 const r=read('bilibili',bili,{pathname:'/york/data-center-web/dataCenter/video'});assert.equal(r.status,'loading');assert.equal(r.diagnostics.reason,'standalone_context_unverified');
 const missing=read('bilibili','创作中心\n加载中');assert.equal(missing.status,'loading');assert.equal(missing.diagnostics.reason,'section_not_found');assert.equal(missing.diagnostics.source,'page');
});

test('Bilibili total followers come from home fan overview, not today changes or initialization zero',()=>{
 const home='内容管理\n数据中心\n成为UP主的第3430天\n粉丝概览\n粉丝总数\n\n20\n今日粉丝数变化\n\n+0\n评论\n0';
 const r=read('bilibili',home,{kind:'fans',pathname:'/platform/home'});assert.equal(r.status,'ready');assert.equal(r.metrics.followers.value,20);assert.equal(r.metrics.followers_net,undefined);assert.equal(r.validation,'creator_context_v3');
 const loading=read('bilibili',bili.replace('更新至12月5日\n',''));assert.equal(loading.status,'loading');assert.equal(loading.diagnostics.reason,'data_not_initialized');
});

const emptyVideos='内容管理\n数据中心\n成为UP主的第3431天\n视频管理\n图文管理\n互动视频管理\n全部稿件 0\n草稿\n进行中 0\n已发布 0\n未通过 0\n投稿时间排序\n一个稿件都没有，请换个筛选条件';
const readContent=text=>read('bilibili',text,{kind:'content',pathname:'/platform/upload-manager/article'});
test('Bilibili video management confirms empty content only with explicit empty state and four counts',()=>{
 const r=readContent(emptyVideos);assert.equal(r.status,'ready');assert.equal(r.content_state,'confirmed_empty');assert.equal(r.validation,'creator_content_counts_v1');assert.equal(r.coverage,'video_management_status_counts');assert.equal(Object.keys(r.metrics).length,4);assert.equal(r.metrics.posts_published.value,0);assert.equal(r.metrics.posts_total.metric_window,'video_management_stock_v1');assert.deepEqual(r.notes,[]);assert.equal(r.period_raw,null);
 assert.equal(readContent(emptyVideos.replace('一个稿件都没有，请换个筛选条件','加载中')).status,'loading');
 assert.equal(readContent(emptyVideos.replace('未通过 0','未通过')).status,'loading');
 assert.equal(readContent(emptyVideos+'\n全部稿件 0').status,'loading');
 assert.equal(read('bilibili',emptyVideos,{kind:'content',pathname:'/platform/home'}).status,'loading');
 assert.equal(readContent(emptyVideos+'\n请先登录').status,'needs_login');
});
test('Bilibili nonempty counts never pretend that individual videos have been captured',()=>{
 const r=readContent(emptyVideos.replace('全部稿件 0','全部稿件 3').replace('已发布 0','已发布 3').replace('一个稿件都没有，请换个筛选条件',''));
 assert.equal(r.status,'ready');assert.equal(r.content_state,'summary_only');assert.deepEqual(r.notes,[]);assert.equal(r.metrics.posts_published.value,3);assert.match(r.warnings[0],/尚未验证/);
 assert.equal(readContent(emptyVideos.replace('已发布 0','已发布 1')).status,'loading');
 assert.equal(readContent(emptyVideos.replace('全部稿件 0','全部稿件 3').replace('已发布 0','已发布 3')).status,'loading');
 const split=emptyVideos.replaceAll(' 0','\n0');assert.equal(readContent(split).status,'ready');
});
