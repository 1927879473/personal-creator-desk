#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export CREATOR_SOURCE="${1:?Pass a creator SQLite backup path}"
CREATOR_CHECK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/creator-check.XXXXXXXX")"
export CREATOR_CHECK_DIR
trap 'node -e "require(\"fs\").rmSync(process.env.CREATOR_CHECK_DIR,{recursive:true,force:true})"' EXIT
node --no-warnings <<'NODE'
require('./native-ui/charts.js');require('./native-ui/reports.js');
const db=new(require('node:sqlite').DatabaseSync)(process.env.CREATOR_SOURCE,{readOnly:true});
const a=db.prepare('select id,name,platform from accounts').all(),h=db.prepare('select id,account_id,created_at,payload from snapshots order by id desc').all().map(x=>({...x,payload:JSON.parse(x.payload)}));
if(!h.length)throw Error('No records to verify');
for(const kind of ['week','month','all']){
const sheets=CreatorReports.sheets(a,h,kind,CreatorCharts.localDay(h[0].created_at));console.log(kind,sheets.map(r=>r.length-1));require('fs').writeFileSync(process.env.CREATOR_CHECK_DIR+'/'+kind+'.json',JSON.stringify(sheets));}
NODE
cargo test --release --locked --offline --manifest-path src-tauri/Cargo.toml local_roundtrip -- --ignored --nocapture
for f in "$CREATOR_CHECK_DIR"/*.xlsx;do
unzip -tqq "$f"
for part in xl/workbook.xml xl/worksheets/sheet{1,2,3}.xml xl/_rels/workbook.xml.rels _rels/.rels; do unzip -p "$f" "$part"|xmllint --noout -;done
done
