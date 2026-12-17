// Read-only smoke test of the same dashboard and work matching used in the app.
// No titles, account names, URLs or session data are printed.
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path');
const os=require('node:os');
require('../native-ui/charts.js');
require('../native-ui/metric-model.js');
const file=process.argv[2]||path.join(os.homedir(),'Library/Application Support/com.creatordesk.personal/creator-native.sqlite3');
const db=new DatabaseSync(file,{readOnly:true});
try{
  db.exec('BEGIN');
  const accounts=db.prepare('SELECT id,platform FROM accounts ORDER BY rowid').all();
  const history=db.prepare('SELECT id,account_id,created_at,payload FROM snapshots ORDER BY id DESC').all()
    .map(s=>({...s,payload:JSON.parse(s.payload)}));
  const results=accounts.map((account,i)=>{
    const [latest]=CreatorCharts.latestByAccount(history,[account.id]);
    const info={account:i+1,platform:account.platform};
    if(!latest)return {...info,status:'missing'};
    const [content]=CreatorCharts.contentSummary([account],history);
    const works=CreatorCharts.workRows([account],history);
    const followers=CreatorMetrics.dashboard([account],[latest]).find(m=>m.key==='followers');
    const page=content.workPage;
    return {...info,snapshot:latest.id,time:latest.created_at,status:latest.payload.status,
      followers:followers?.entries[0].metric.value??null,total:content.metrics.posts_total?.value??null,
      content:content.status,rows:works.length,withMetrics:works.filter(({note})=>['views','likes','comments','favorites','shares','coins','danmaku'].some(k=>Number.isFinite(note[k]?.value))).length,pagesRead:page?.pages_read??null,
      scan:page?.work_scan??null,batches:page?.scroll_batches??null,steps:page?.scroll_steps??null,stop:page?.scroll_stop??null,
      collection:page?.collection??null,renderedDates:page?.scroll_end?.dateCount??null,
      matchedPrevious:works.filter(w=>w.before).length,
      failedPages:(latest.payload.errors||[]).map(e=>e.kind)};
  });
  const latest=CreatorCharts.latestByAccount(history,accounts.map(a=>a.id));
  const common=CreatorMetrics.dashboard(accounts,latest).map(m=>m.key);
  console.log(JSON.stringify({snapshots:history.length,results,common},null,2));
}finally{db.close();}
