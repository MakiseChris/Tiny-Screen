'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createCanvas}=require('@napi-rs/canvas');
const {localData}=require('./local-display');
const {sequence}=require('./scene-test');

// The same firmware entrypoints as the native panel tests, compiled without
// hardware, files, network or WASI imports. One synchronous frame at a time.
let panel;
function loadPanel(){
  const mod=new WebAssembly.Module(fs.readFileSync(path.join(__dirname,'settings-preview.wasm')));
  const api=new WebAssembly.Instance(mod).exports;
  api._initialize();
  const font=fs.readFileSync(path.join(__dirname,'../firmware/src/atlas.bin'));
  const base=api.loadAtlas(font.length);
  if(!base)throw Error('Cannot allocate preview atlas');
  new Uint8Array(api.memory.buffer,base,font.length).set(font);
  const canvas=createCanvas(240,240),ctx=canvas.getContext('2d');
  return {api,canvas,ctx,image:ctx.createImageData(240,240)};
}
function settingsPreview(config,page,source,now=Date.now()){
  const date=new Date(now);
  const hero=Object.hasOwn(config.labels,page);
  const state=!hero?'idle':page==='working'||page==='stale'?'working':page==='error'?'error':'your_turn';
  const status={state,kind:page,agent:'codex',elapsed:83,headline:config.labels[page],
    reason:state==='your_turn'?(page==='done'?'done':'approval'):undefined,
    usage:{input:32500,cache:26000,output:1840}};
  if(!hero&&!source){
    source=sequence(now).find(s=>s.page.id===page).page.data;
    if(page==='weather')source={...source,city:config.city};
  }
  const data=localData({config},status,config.brightness,now,{id:page,data:source});
  const packet=Buffer.from(JSON.stringify({data,clock:date.toTimeString().slice(0,5),clockSecond:date.getSeconds()}));
  if(packet.length>8192)throw Error('Preview packet too large');
  const {api,canvas,ctx,image}=panel??=loadPanel();
  new Uint8Array(api.memory.buffer,api.input(),packet.length).set(packet);
  const ptr=api.snapshot(packet.length,1000+now%96000);
  if(!ptr)throw Error('Cannot render preview');
  const rgb=new Uint16Array(api.memory.buffer,ptr,240*240);
  for(let i=0,j=0;i<rgb.length;i++){
    const v=rgb[i];
    image.data[j++]=(v>>11)*255/31;
    image.data[j++]=((v>>5)&63)*255/63;
    image.data[j++]=(v&31)*255/31;
    image.data[j++]=255;
  }
  ctx.putImageData(image,0,0);
  return canvas.toBuffer('image/png');
}
module.exports={settingsPreview};
