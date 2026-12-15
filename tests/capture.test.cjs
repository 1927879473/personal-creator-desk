const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const capture=fs.readFileSync(require('node:path').join(__dirname,'../native-ui/capture.js'),'utf8');
function read(kind,text,{hostname='creator.xiaohongshu.com',rows=[],inputs=[],tel=false}={}){
  const document={title:'小红书创作服务平台',body:{innerText:text},querySelector:()=>tel?{}:null,querySelectorAll:selector=>selector==='table tr'?rows.map(cells=>({querySelectorAll:()=>cells.map(innerText=>({innerText}))})):selector==='input'?inputs.map(value=>({value})):[]};
  return JSON.parse(JSON.stringify(vm.runInNewContext(capture.replace('__CAPTURE_KIND__',kind),{document,location:{hostname,origin:'https://'+hostname,pathname:'/statistics/'+kind,href:'https://'+hostname+'/statistics/'+kind},Date})));
}
test('rounded account displays preserve precision and source',()=>{const result=read('account','统计周期 11-26 至 12-02\n曝光数\n18.2 万\n环比+70%\n观看数\n1.9 万\n封面点击率\n10.9\n%\n平均观看时长\n10 秒');assert.equal(result.status,'ready');assert.equal(result.metrics.impressions.value,182000);assert.equal(result.metrics.impressions.precision,'rounded_display');assert.equal(result.metrics.cover_ctr.value,.109);assert.equal(result.period_raw,'11-26 至 12-02');assert.equal(result.source_kind,'official_page_dom');});
test('split unit tokens are captured correctly',()=>{const r=read('account','曝光数\n18.2\n万\n观看数\n18725');assert.equal(r.metrics.impressions.value,182000);assert.equal(r.metrics.views.value,18725);});
test('official login triggers a human action state',()=>{assert.equal(read('account','短信登录\n验证码\n登录即同意').status,'needs_login');});
test('verification is never bypassed',()=>{assert.equal(read('notes','请完成验证\n拖动滑块').status,'verification_required');});
test('other sites are not scraped',()=>{assert.equal(read('fans','总粉丝数\n352\n新增粉丝数\n258',{hostname:'example.com'}).status,'wrong_origin');});
test('missing fields stay missing',()=>{const r=read('fans','总粉丝数\n352\n新增粉丝数\n258');assert.equal(r.status,'ready');assert.equal(r.metrics.followers.value,352);assert.equal(r.metrics.followers_lost,undefined);});
test('note values and unknown coverage are explicit',()=>{const row=['求求你们的快捷键大全呀\n发布于2026-11-25 01:00','3341','521','15.80%','8','20','6','0','0','15s','0','分析详情'];const r=read('notes','笔记基础信息\n共 3 条',{rows:[row,row],inputs:['2026-11-04','2026-12-04']});assert.equal(r.status,'ready');assert.equal(r.notes.length,1);assert.equal(r.notes[0].cover_ctr.value,.158);assert.equal(r.notes[0].avg_watch_seconds.value,15);assert.equal(r.notes[0].platform_note_id,null);assert.equal(r.coverage,'current_visible_page');assert.equal(r.publication_filter_start,'2026-11-04');});
test('an explicit empty result differs from loading',()=>{assert.equal(read('notes','暂无笔记\n共 0 条').status,'ready');assert.equal(read('notes','数据加载中…').status,'loading');});
test('collector has no credential extraction or request primitives',()=>{for(const forbidden of ['document.cookie','localStorage','sessionStorage','fetch(','XMLHttpRequest','__TAURI'])assert.ok(!capture.includes(forbidden),forbidden);});
test('login completion requires visible authenticated backend signals',()=>{assert.equal(read('auth','数据看板\n笔记管理\n笔记数据总览\n账号状态正常').status,'authenticated');assert.equal(read('auth','数据看板\n页面正在加载').status,'loading');assert.equal(read('auth','短信登录\n验证码\n登录即同意').status,'needs_login');});
test('verification prevents auto-closing even with account navigation present',()=>{assert.equal(read('auth','数据看板\n笔记管理\n账号状态正常\n请完成验证').status,'verification_required');});
