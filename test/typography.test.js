'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {defaults}=require('../lib/dashboard');
const {settingsPreview}=require('../lib/settings-preview');

async function snapshot(page,options={},data=null){
  const ctx=createCanvas(240,240).getContext('2d');
  ctx.drawImage(await loadImage(settingsPreview({...defaults,...options},page,data,95000)),0,0);
  return (x,y,w,h)=>ctx.getImageData(x,y,w,h).data;
}

test('Pulse Large keeps 100% inside the dial on both quota pages',async()=>{
  for(const page of ['codex','agy']){
    const render=pct=>snapshot(page,{clockStyle:'pulseLarge'},{at:95000,windows:[{label:'WEEK',pct}]});
    const full=await render(100),near=await render(99);
    // Both values light all 60 ticks. Changing the number must leave both
    // sides of the ring untouched, including the long ticks on the left.
    for(const x of [0,171])assert.deepEqual(full(x,90,69,52),near(x,90,69,52));
    assert.notDeepEqual(full(69,99,102,40),near(69,99,102,40));
    const pixels=full(0,90,240,52);
    for(let i=0;i<pixels.length;i+=4)if(pixels[i]>220 && pixels[i+1]>220){
      const x=(i/4)%240;
      assert.ok(x>=69 && x<171,page+' reading crossed into the ring');
    }
  }
});

test('double-size headlines have native edges and leave the rest of the page untouched',async()=>{
  for(const [clockStyle,x,y,w] of [['pulse',14,143,212],['terminal',67,50,148],['retro',67,56,148]]){
    const render=working=>snapshot('working',{clockStyle,labels:{...defaults.labels,working}});
    const a=await render('Aa8'), b=await render('输入A');
    assert.deepEqual(a(0,0,240,y),b(0,0,240,y));
    assert.deepEqual(a(0,y+32,240,208-y),b(0,y+32,240,208-y));
    assert.deepEqual(a(0,y,x,32),b(0,y,x,32));
    assert.deepEqual(a(x+w,y,240-x-w,32),b(x+w,y,240-x-w,32));
    const rgba=a(x,y,w,32);
    let fineEdges=0;
    for(let j=0;j<32;j+=2)for(let i=0;i<w;i+=2){
      const p=(j*w+i)*4+1;
      if(rgba[p]!==rgba[p+4]||rgba[p]!==rgba[p+w*4])fineEdges++;
    }
    assert.ok(fineEdges>30,clockStyle+' must not repeat a low-resolution bitmap');
  }
});

test('white small text uses a neutral coverage mask with an inter-letter gap',async()=>{
  const frame=await snapshot('working',{clockStyle:'pulse'});
  const header=frame(36,14,42,16);
  const levels=new Set();
  for(let i=0;i<header.length;i+=4){
    const [r,g,b]=header.subarray(i,i+3);
    assert.equal(r,b);
    assert.ok(Math.abs(g-r)<=6);
    levels.add(g);
  }
  assert.ok(levels.size>32);
  for(const column of [8,17,25,32,41]){
    for(let j=0;j<16;j++)assert.equal(header[(j*42+column)*4],0);
  }
});

test('Pulse network readouts retain visible digits and decimal points across cell widths',async()=>{
  // 999.99 KB/s rounds up after the unit has been selected.
  for(const [down,value] of [[0,'0'],[1023,'1023'],[1024,'1.0'],[125952,'123.0'],
                            [1023999,'1000.0'],[1048575,'1024']]){
    const frame=await snapshot('network',{clockStyle:'pulse'},{down,up:0,trend:[]});
    const data=frame(47,47,128,40);
    let groups=0,last=false;
    for(let x=0;x<128;x++){
      let lit=false;
      for(let y=0;y<40;y++)if(data[(y*128+x)*4]>100)lit=true;
      if(lit&&!last)groups++;
      last=lit;
    }
    assert.equal(groups,value.length,value);
  }
});
