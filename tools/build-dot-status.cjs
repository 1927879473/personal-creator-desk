const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),source=path.join(root,'components/dot-status'),atlas=fs.readFileSync(path.join(source,'assets/atlas.png')).toString('base64');
let engine=fs.readFileSync(path.join(source,'DotStatusEngine.js'),'utf8');
const embedded=engine.replace(/^const ATLAS = '[^']*';/m,()=>"const ATLAS = 'data:image/png;base64,"+atlas+"';");if(embedded!==engine){engine=embedded;fs.writeFileSync(path.join(source,'DotStatusEngine.js'),engine);}
const bundled=engine.replace(/^export /gm,'')+'\nwindow.CreatorDotStatus={createDotStatus};\n';
fs.writeFileSync(path.join(root,'native-ui/dot-status.js'),'(function(){\n'+bundled+'\n})();\n');
fs.copyFileSync(path.join(source,'assets/LICENSE-Microsoft.txt'),path.join(root,'native-ui/LICENSE-Microsoft-Emoji.txt'));
console.log('Built offline DotStatus core and native bundle');
