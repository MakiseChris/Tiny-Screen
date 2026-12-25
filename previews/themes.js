'use strict';
// Fixed, fictional inputs. No connection to the running service or user data.
const fs=require('node:fs');
const path=require('node:path');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {defaults}=require('../lib/dashboard');
const {clockStyles}=require('../lib/clocks');
const {settingsPreview}=require('../lib/settings-preview');
const {sequence}=require('../lib/scene-test');

const date=new Date(2026,11,24,9,41,35).getTime();
const pages=['working','clock','codex','network','weather','agy','approval','done','error'];
const images=new Map(sequence(date).map(({page})=>[page.id,page.data]));
images.get('codex').windows[0].pct=100;
function frame(style,page){
  return settingsPreview({...defaults,clockStyle:style},page,images.get(page),date);
}
async function main(){
  const save=process.argv.includes('--readme');
  const folder=path.resolve(__dirname,'../docs/themes');
  if(save)fs.mkdirSync(folder,{recursive:true});
  const cards=[];
  for(const {id,name} of clockStyles){
    const grid=createCanvas(744,744),ctx=grid.getContext('2d');
    ctx.fillStyle='#202431';
    ctx.fillRect(0,0,744,744);
    for(const [i,page] of pages.entries()){
      const img=await loadImage(frame(id,page));
      ctx.drawImage(img,252*(i%3),252*Math.floor(i/3));
    }
    const png=grid.toBuffer('image/png');
    if(save)fs.writeFileSync(id==='pulse'?path.join(folder,'../../public/flash/preview.png'):path.join(folder,id+'.png'),png);
    cards.push('<section><h2>'+name+'</h2><img alt="'+name+'" src="data:image/png;base64,'+png.toString('base64')+'"></section>');
  }
  const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Tiny Screen</title>'+
    '<style>body{background:#141722;color:white;font:16px system-ui;margin:2vw}main{display:grid;gap:2vw;grid-template-columns:repeat(auto-fit,minmax(min(100%,600px),1fr))}img{width:100%;max-width:744px}</style>'+
    '<h1>Tiny Screen · MG01</h1><main>'+cards.join('')+'</main></html>';
  fs.writeFileSync(path.join(__dirname,'themes.html'),html);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
