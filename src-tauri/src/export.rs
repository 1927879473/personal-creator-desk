use super::*;
use std::io::{Write,BufWriter};
use std::fs::{File,OpenOptions};

pub(crate) fn workbook(out:File,sheets:Vec<Vec<Vec<Value>>>)->Result<(),String>{
    if sheets.len()!=3{return Err("报表结构错误".into());}
    let mut zip=Archive::new(out);
    let ns="http://schemas.openxmlformats.org";
    let rel=format!("{ns}/officeDocument/2006/relationships");
    let pkg=format!("{ns}/package/2006/relationships");
    let book=format!("{ns}/spreadsheetml/2006/main");
    let mime="application/vnd.openxmlformats-officedocument.spreadsheetml";
    let mut types=format!(r#"<Types xmlns="{ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{mime}.sheet.main+xml"/>"#);
    zip.add("_rels/.rels",format!(r#"<Relationships xmlns="{pkg}"><Relationship Id="r1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#))?;
    let mut wb=format!(r#"<workbook xmlns="{book}" xmlns:r="{rel}"><sheets>"#);
    let mut links=format!(r#"<Relationships xmlns="{pkg}">"#);
    for (idx,rows) in sheets.into_iter().enumerate(){
        let id=idx+1;
        let name=["区间对比","账号明细","作品明细"][idx];
        let path=format!("worksheets/sheet{id}.xml");
        types+=&format!(r#"<Override PartName="/xl/{path}" ContentType="{mime}.worksheet+xml"/>"#);
        wb+=&format!(r#"<sheet name="{name}" sheetId="{id}" r:id="r{id}"/>"#);
        links+=&format!(r#"<Relationship Id="r{id}" Type="{rel}/worksheet" Target="{path}"/>"#);
        let width=rows.first().map_or(0,Vec::len);
        if !(1..=26).contains(&width)||rows.len()>1048576{return Err("报表超出工作表范围".into());}
        let mut xml=format!(r#"<worksheet xmlns="{book}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>"#);
        for i in 1..=width{
            let w=if idx==2&&i==4{48}else if i<=4{24}else{18};
            xml+=&format!(r#"<col min="{i}" max="{i}" width="{w}" customWidth="1"/>"#);
        }
        xml+="</cols><sheetData>";
        let len=rows.len();
        for (r,row) in rows.into_iter().enumerate(){
            if row.len()!=width{return Err("列数不匹配".into());}
            xml+=&format!("<row r=\"{}\">",r+1);
            for (i,v) in row.iter().enumerate(){
                let pos=format!("{}{}",(65+i as u8) as char,r+1);
                match v{
                    Value::Null=>(),
                    Value::Number(n)=>xml+=&format!(r#"<c r="{pos}"><v>{n}</v></c>"#),
                    Value::String(s)=>{
                        let text=s.chars().filter(|&c|c>=' '||matches!(c,'\t'|'\n'|'\r')).filter(|&c|!matches!(c,'\u{fffe}'|'\u{ffff}')).collect::<String>().replace('&',"&amp;").replace('<',"&lt;").replace('>',"&gt;");
                        xml+=&format!(r#"<c r="{pos}" t="inlineStr"><is><t xml:space="preserve">{text}</t></is></c>"#);
                    }
                    _=>return Err("无效单元格".into())
                }
            }
            xml+="</row>";
        }
        xml+=&format!(r#"</sheetData><autoFilter ref="A1:{}{len}"/></worksheet>"#,(64+width as u8) as char);
        zip.add(&format!("xl/{path}"),xml)?;
    }
    zip.add("xl/workbook.xml",wb+"</sheets></workbook>")?;
    zip.add("xl/_rels/workbook.xml.rels",links+"</Relationships>")?;
    zip.add("[Content_Types].xml",types+"</Types>")?;
    zip.finish()
}

// Small ZIP32 writer for the fixed ASCII part names of an uncompressed workbook.
struct Archive{out:BufWriter<File>,directory:Vec<u8>,offset:u32,count:u16}
impl Archive{
    fn new(f:File)->Self{Self{out:BufWriter::new(f),directory:vec![],offset:0,count:0}}
    fn add(&mut self,name:&str,xml:String)->Result<(),String>{
        let size=u32::try_from(xml.len()).map_err(|_|"文件过大")?;
        let mut h=Vec::new();
        for v in [20u16,0,0,0,33]{h.extend(v.to_le_bytes());}
        for v in [crc32fast::hash(xml.as_bytes()),size,size,name.len() as u32]{h.extend(v.to_le_bytes());}
        self.directory.extend([80,75,1,2,20,0]);
        self.directory.extend(&h);
        self.directory.extend([0;10]);
        self.directory.extend(self.offset.to_le_bytes());
        self.directory.extend(name.as_bytes());
        self.offset=self.offset.checked_add(30+name.len() as u32).and_then(|n|n.checked_add(size)).ok_or("文件过大")?;
        for bytes in [&[80,75,3,4][..],&h,name.as_bytes(),xml.as_bytes()]{self.out.write_all(bytes).map_err(|e|e.to_string())?;}
        self.count+=1;
        Ok(())
    }
    fn finish(mut self)->Result<(),String>{
        let mut end=vec![80,75,5,6,0,0,0,0];
        end.extend(self.count.to_le_bytes().repeat(2));
        end.extend((self.directory.len() as u32).to_le_bytes());
        end.extend(self.offset.to_le_bytes());
        end.extend([0;2]);
        self.out.write_all(&self.directory).and_then(|_|self.out.write_all(&end)).and_then(|_|self.out.flush()).map_err(|e|e.to_string())
    }
}

pub(crate) fn backup(db:&Connection,path:&str)->Result<(),String>{
    db.execute("VACUUM INTO ?1",[path]).map_err(|e|e.to_string())?;
    let copy=Connection::open_with_flags(path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e|e.to_string())?;
    let check:String=copy.query_row("PRAGMA integrity_check",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    if check!="ok"{return Err("备份校验失败".into());}
    Ok(())
}

#[tauri::command]
pub async fn export_creator(app:AppHandle,window:WebviewWindow,kind:String,sheets:Option<Vec<Vec<Vec<Value>>>>)->Result<String,String>{
    local(&window)?;
    let folder=app.path().download_dir().map_err(|e|e.to_string())?;
    let (prefix,ext)=match kind.as_str(){"backup"=>("创作台账号备份","sqlite3"),"week"=>("创作周报","xlsx"),"month"=>("创作月报","xlsx"),"all"=>("创作数据","xlsx"),_=>return Err("未知导出类型".into())};
    let path=folder.join(format!("{}-{}.{}",prefix,chrono::Local::now().format("%Y%m%d-%H%M%S-%3f"),ext));
    let name=path.to_str().ok_or("下载目录不可用")?.to_owned();
    let mut options=OpenOptions::new();
    #[cfg(unix)]
    {use std::os::unix::fs::OpenOptionsExt;options.mode(0o600);}
    let file=options.create_new(true).write(true).open(&path).map_err(|e|e.to_string())?;
    let result=if kind=="backup"{
        drop(file);
        app.state::<AppState>().db().and_then(|db|backup(&db,&name))
    }else{workbook(file,sheets.unwrap_or_default())};
    if let Err(e)=result{let _=std::fs::remove_file(path);return Err(e);}
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sqlite_backup_is_independent(){
        let db=Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE snapshots(id INTEGER);INSERT INTO snapshots VALUES(1)").unwrap();
        let path=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        File::create(&path).unwrap();
        backup(&db,path.to_str().unwrap()).unwrap();
        db.execute("DELETE FROM snapshots",[]).unwrap();
        let copy=Connection::open(&path).unwrap();
        assert_eq!(copy.query_row("SELECT count(*) FROM snapshots",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        drop(copy);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn workbook_preserves_numbers_and_literal_titles(){
        let path=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let rows=vec![vec![json!("作品"),json!("查看")],vec![json!("=1+2<&"),json!(0)]];
        workbook(File::create(&path).unwrap(),vec![rows;3]).unwrap();
        let bytes=std::fs::read(&path).unwrap();
        let text=String::from_utf8_lossy(&bytes);
        assert!(text.contains("=1+2&lt;&amp;")&&text.contains("<v>0</v>")&&!text.contains("<f>"));
        #[cfg(target_os="macos")]
        assert!(std::process::Command::new("/usr/bin/unzip").arg("-tqq").arg(&path).status().unwrap().success());
        std::fs::remove_file(path).unwrap();
    }
}
