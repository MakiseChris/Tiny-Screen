'use strict';
// Exercise the firmware's C++ decoder with frames rendered by the Node service.
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const {Dashboard,defaults}=require('../lib/dashboard');
const {sequence}=require('../lib/scene-test');
const {regionFrame,rgb565}=require('../lib/screen');
const {renderTheme}=require('../lib/themes');
const root=path.join(__dirname,'../firmware');
const out=path.join(root,'.pio','host-tests');
fs.mkdirSync(out,{recursive:true});
const now=Date.now(),d=new Dashboard(),chunks=[],ws={send:msg=>chunks.push(msg)};
d.config={...defaults,clockStyle:'dots'};
d.hello(ws,{regions:1,pulse:1,scenes:1,slideCache:1,stage:1,themes:1,themeFade:1,dotMove:2});
const dots=[],theme=path.join(out,'terminal.bin');
for(const [i,{page,status}] of sequence(now).entries()){
  const at=now+i*2000,s=d.status(status);
  chunks.length=0;
  d.pushPulse(ws,s,80,true,at,page);
  chunks.pop();
  if(i) {
    const file=path.join(out,'dots-'+i+'.bin');
    dots.push(file);
    fs.writeFileSync(file,Buffer.concat(chunks.map(chunk=>chunk.subarray(7))));
  } else fs.writeFileSync(theme,regionFrame(rgb565(renderTheme('terminal',page,s,at)),null));
}
const suites={test_fade:[],test_offline_clock:[],test_theme_fade:[theme],test_dot_motion:dots,test_link_recovery:[]};
const include=path.join(root,'.pio','libdeps','mg01','ArduinoJson','src');
if (process.argv.includes('--panel') || fs.existsSync(path.join(include,'ArduinoJson.h'))) {
  suites.test_retro=[];
  suites.test_pulse_large=[];
}
for (const [name,args] of Object.entries(suites)) {
  const bin=path.join(out,name+(process.platform==='win32'?'.exe':''));
  const opts={cwd:root,stdio:'inherit',windowsHide:true};
  const cxx=process.env.CXX||'clang++';
  const flags=path.basename(cxx).match(/^zig(\.exe)?$/i)?['c++']:[];
  if (name==='test_retro'||name==='test_pulse_large')flags.push('-I',include,'src/display.cpp');
  execFileSync(cxx,[...flags,'-std=c++17','-O2','-UNDEBUG','tools/'+name+'.cpp','-o',bin],opts);
  execFileSync(bin,args,opts);
  console.log(name+' passed');
}
