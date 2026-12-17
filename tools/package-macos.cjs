const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const binary=path.join(root,'src-tauri/target/release/creator-desk');
if(!fs.existsSync(binary))throw new Error('请先编译 Rust release 可执行文件。');
const app=path.join(root,'release/个人创作台.app');
const contents=path.join(app,'Contents');
fs.mkdirSync(path.join(contents,'MacOS'),{recursive:true});fs.mkdirSync(path.join(contents,'Resources'),{recursive:true});
fs.copyFileSync(binary,path.join(contents,'MacOS/creator-desk'));fs.chmodSync(path.join(contents,'MacOS/creator-desk'),0o755);
const plist=`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.creatordesk.personal</string>
<key>CFBundleName</key><string>个人创作台</string>
<key>CFBundleDisplayName</key><string>个人创作台</string>
<key>CFBundleExecutable</key><string>creator-desk</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.8.0</string>
<key>CFBundleVersion</key><string>58</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSHumanReadableCopyright</key><string>Personal Creator Desk</string>
</dict></plist>`;
fs.writeFileSync(path.join(contents,'Info.plist'),plist);
fs.writeFileSync(path.join(contents,'PkgInfo'),'APPL????');
execFileSync('/usr/bin/codesign',['--force','--deep','--sign','-',app],{stdio:'inherit'});
process.stdout.write(app+'\n');
