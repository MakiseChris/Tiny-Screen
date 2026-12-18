// Run from firmware/ after compiling tools/pulse_preview.cpp.
const {createCanvas}=require('@napi-rs/canvas');
const {template,instrument}=require('../../lib/pulse');
const {rgb565,regionFrame}=require('../../lib/screen');
const {defaults}=require('../../lib/dashboard');
const fs=require('node:fs');
const now=+new Date(2026,11,14,9,41,35);
const stills=[];
for(const [name,data] of [
  ['working'],['network',{down:35.4*1048576,up:2.4*1048576,trend:Array(42).fill(1)}],['clock',true],
  ['codex',{windows:[{label:'WEEK',pct:95,reset:+new Date(2026,11,19,15,5)}]}],
  ['agy',{windows:[{label:'5H',pct:64}],secondary:[{pct:78}],at:now}],
  ['weather',{city:'大连',code:0,temp:3,rain:10,high:6,low:-2}],['approval'],['done'],['error']
]){
  const page={id:data?name:'hero',data},s={kind:name,headline:defaults.labels[name]};
  const m=instrument(page,s,defaults,now),k=m.ink;
  stills.push(Buffer.from(new Uint16Array([((k>>8)&0xf800)|((k>>5)&0x7e0)|((k>>3)&31)]).buffer),
    Buffer.from(rgb565(template(page,s,m,defaults,now)).buffer));
}
fs.writeFileSync('.pio/stills.bin',Buffer.concat(stills));
for(let i=1;i<=9;i++){
  const b=stills[2*i-1];
  fs.writeFileSync('.pio/page'+i+'.bin',regionFrame(new Uint16Array(b.buffer,b.byteOffset,57600),null));
}
require('node:child_process').execFileSync('./.pio/pulse_preview.exe');
const raw=fs.readFileSync('.pio/pulse.bin'),sheet=createCanvas(732,732),c=sheet.getContext('2d');
c.fillStyle='#28292b';c.fillRect(0,0,732,732);
for(let i=0;i<9;i++){
  const tile=c.createImageData(240,240);
  for(let j=0;j<57600;j++){
    const k=raw.readUInt16LE(2*(57600*i+j));
    tile.data.set([(k>>11)*255/31,((k>>5)&63)*255/63,(k&31)*255/31,255],j*4);
  }
  c.putImageData(tile,i%3*246,Math.floor(i/3)*246);
}
fs.writeFileSync('.pio/pulse.png',sheet.toBuffer('image/png'));
