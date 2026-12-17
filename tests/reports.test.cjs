const test=require('node:test'),assert=require('node:assert/strict');
require('../native-ui/charts.js');
require('../native-ui/reports.js');
const accounts=[{id:'a',platform:'douyin',name:'A'}];
const snap=(id,value,period='same')=>({id,account_id:'a',created_at:'2026-12-'+id+'T12:00:00',payload:{platform:'douyin',pages:[{kind:'account',period_raw:period,metrics:{plays:{value,unit:'count'}}}]}});
test('local reporting periods include month and year boundaries',()=>{
 assert.deepEqual(CreatorReports.range('week','2027-01-03'),['2026-12-28','2027-01-03']);
 assert.deepEqual(CreatorReports.range('month','2024-02-20'),['2024-02-01','2024-02-29']);
});
test('first and last readings, not totals, preserve zero and reject period changes',()=>{
 const report=list=>CreatorReports.sheets(accounts,list,'week','2026-12-17');
 const [summary,details]=report([snap(17,0),snap(10,200),snap(16,3),snap(15,12)]);
 assert.equal(details.length,4);assert.equal(summary[1][8],-12);
 assert.equal(report([snap(15,1),snap(16,2,'other'),snap(17,3)])[0][1][8],null);
 assert.equal(report([snap(17,0)])[0][1][8],null);
 assert.throws(()=>report([snap(10,12)]),/没有采集记录/);
});
