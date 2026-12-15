const fs = require('node:fs');
const path = require('node:path');
const sharp = require(process.argv[2] || 'sharp');
let strokes='';
for(let y=40;y<=216;y+=8)for(let x=40;x<=216;x+=8){
  const r=Math.hypot(x-128,y-128),inside=r<82&&r>43&&!(x>145&&Math.abs(y-128)<34);
  const w=inside?(r>73?3:4):1;
  strokes+=`<path d="M${x} ${y}v5" stroke="${inside?'#fafaf8':'#595b55'}" stroke-width="${w}"/>`;
}
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" rx="48" fill="#202220"/>${strokes}</svg>`;
const target=path.join(__dirname,'../src-tauri/icons');fs.mkdirSync(target,{recursive:true});fs.writeFileSync(path.join(target,'icon.svg'),svg);
sharp(Buffer.from(svg)).ensureAlpha().png().toFile(path.join(target,'icon.png')).then(()=>process.stdout.write('Generated native app icon\n'));
