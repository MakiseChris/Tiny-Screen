'use strict';
// Check tracked files (including accidentally staged secrets). In an unpacked
// source tree, inspect files without descending into local build/runtime folders.
const path=require('node:path');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..');
process.chdir(root);
const ignored=new Set(['.git','.pio','.venv','.platformio','node_modules','.runtime','__pycache__']);
function walk(dir='') {
  const entries=[];
  for(const ent of fs.readdirSync(dir||'.',{withFileTypes:true})){
    const name=dir ? dir+'/'+ent.name : ent.name;
    if(ent.isDirectory() && ignored.has(ent.name))continue;
    if(ent.isDirectory())entries.push(...walk(name));
    else entries.push(name);
  }
  return entries;
}
const names=fs.existsSync('.git') ?
  execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean) : walk();
let failed=false;
const sensitive=/(^|\/)(?:private|backups?|node_modules|\.runtime|\.platformio|\.pio|\.venv|\.env[^/]*|viewer\.json|sessions\.json|control\.h|network\.h)(\/|$)|\.(?:bin|key|hex|exe|pem|pfx|der|elf|map|zip|log|jsonl|p12)$/i;
const forbidden=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{24,}/, /[A-Z]:[\\/]+(?:Users|Project)[\\/]+[\w.-]+[\\/]/i];
for(const name of names) {
  if(name==='firmware/src/atlas.bin')continue;
  if(sensitive.test(name) || fs.lstatSync(name).isSymbolicLink() ||
      (!/\.(png|ico|gif)$/i.test(name) && forbidden.some(r=>r.test(fs.readFileSync(name,'utf8'))))){
    console.error('Review before sharing:',name);
    failed=true;
  }
}
for (const file of ['LICENSE','THIRD-PARTY-NOTICES.md','firmware/src/atlas.bin','firmware/licenses/WebSockets.txt','SECURITY.md']) {
  if (!names.includes(file)) throw Error('Missing '+file);
}
const sha=require('node:crypto').createHash('sha256').update(fs.readFileSync('firmware/src/atlas.bin')).digest('hex');
if (!fs.readFileSync('firmware/src/atlas.S','utf8').includes(sha))throw Error('Atlas hash mismatch');
require('./firmware').metadata();
const preview=new WebAssembly.Module(fs.readFileSync('lib/settings-preview.wasm'));
if(WebAssembly.Module.imports(preview).length)throw Error('Preview must be self-contained');
const exportsFound=WebAssembly.Module.exports(preview).map(e=>e.name);
for(const name of ['memory','_initialize','loadAtlas','input','snapshot']){
  if(!exportsFound.includes(name))throw Error('Missing preview export: '+name);
}
if(failed)process.exitCode=1;
else console.log(names.length+' source files checked. Review output and private data manually before publishing.');
