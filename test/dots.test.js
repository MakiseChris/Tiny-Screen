'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Dashboard,defaults,settings}=require('../lib/dashboard');
const {clockStyles}=require('../lib/clocks');
const {renderTheme}=require('../lib/themes');
const {dotPaths,movingDots,slideOffset}=require('../lib/dots');
const {rgb565,regionFrame}=require('../lib/screen');
const {sequence}=require('../lib/scene-test');

test('available clock styles and retired selections keep the rest of the settings',()=>{
  assert.deepEqual(clockStyles.map(x=>x.id),['pulse','pulseLarge','pulseMono','retro','retroLarge','terminal']);
  const config={...defaults,clockStyle:'aurora',brightness:43,city:'成都'};
  assert.deepEqual(settings(config),{...config,clockStyle:'pulse'});
  assert.deepEqual(settings({...config,clockStyle:'dots'}),{...config,clockStyle:'pulseMono'});
});

test('all dot pages and paths stay inside the 20px margin',()=>{
  const d=new Dashboard(),now=Date.now();
  const pages=sequence(now);
  pages.push(
    {page:{id:'hero'},status:{state:'working',stale:true}},
    {page:{id:'weather',data:{city:'哈尔滨',temp:-32,high:-19,low:-36,rain:86,code:75}}},
    {page:{id:'codex',data:{windows:[{label:'5H',pct:100},{label:'WEEK',pct:0}]}}},
    {page:{id:'network',data:{down:1023,up:10000000,trend:Array(42).fill(80000)}}},
    {page:{id:'hero'},status:{state:'working'},info:pages[1].page});
  let prev;
  for(const {page,status,info} of pages){
    const s=d.status({...status,task:'正在更新当前的任务以及执行单元测试',index:12,count:45,elapsed:12345});
    const canvas=renderTheme('dots',page,s,now,800,info);
    const p=rgb565(canvas);
    assert.ok(regionFrame(p,null));
    for(let y=0;y<240;y++)for(let x=0;x<240;x++)
      if(Math.min(x,y,239-x,239-y)<20)assert.equal(p[y*240+x],0);
    if(prev){
      const paths=dotPaths(prev,canvas.dots);
      assert.equal(paths.length,Math.max(prev.length,canvas.dots.length));
      assert.ok(paths.length<=240);
      let moved=false;
      for(let n=0;n<=16;n++){
        const points=movingDots(paths,n/16);
        for(const [i,[x,y,r]] of points.entries()){
          assert.ok(x-r>=20&&y-r>=20&&x+r<=220&&y+r<=220);
          const [a,b,,,u,v]=paths[i];
          if(n===0)assert.deepEqual([x,y],[a,b]);
          if(n===16)assert.deepEqual([x,y],[u,v]);
          if(n===8 && x!==u && x!==a && r>1)moved=true;
        }
      }
      assert.ok(moved);
    }
    prev=canvas.dots;
  }
});

test('dot move stages paths followed by a lossless target and recovers on older firmware',()=>{
  const now=Date.now(),steps=sequence(now);
  for(const dotMove of [0,1,2]){
    const d=new Dashboard(),out=[],ws={send:msg=>out.push(msg)};
    d.config={...defaults,clockStyle:'dots'};
    d.hello(ws,{regions:1,pulse:1,scenes:1,slideCache:1,stage:1,themes:1,themeFade:1,dotMove});
    for(const [i,{page,status}] of steps.entries()){
      const at=now+i*2000,s=d.status(status);
      out.length=0;
      assert.ok(d.pushPulse(ws,s,80,true,at,page));
      const data=JSON.parse(out.pop()).data;
      if(!i)continue;
      assert.equal(data.motion.fade,undefined);
      const target=rgb565(renderTheme('dots',page,s,at));
      if(dotMove===2){
        assert.ok(data.slideId && data.motion.dots);
        const packet=Buffer.concat(out.map(chunk=>chunk.subarray(7)));
        assert.equal(packet[0],0x45);
        assert.ok(packet[1]>0 && packet[1]<=240 && packet.length<=15360);
        let offset=2+packet[1]*8;
        const labels=packet[offset++];
        assert.ok(labels>0&&labels<=10);
        for(let j=0;j<labels;j++){
          const [x,y,w,h,flags,top,bottom]=packet.subarray(offset,offset+7);
          assert.ok(x>=20&&x+w<=220&&top>=20&&bottom<=220&&y>=top&&y+h<=bottom);
          assert.ok(flags<12&&w&&h);
          offset+=7+Math.ceil(w*h/4);
        }
        assert.deepEqual(packet.subarray(offset),regionFrame(target,null));
      }else{
        assert.ok(ws.last.paths);
        for(let t=40;t<=520&&ws.last.from;t+=40)d.tickTheme(ws,at+t);
        assert.ok(out.length>1);
      }
      assert.deepEqual(ws.last.pixels,target);
    }
  }
});

test('dot captions roll up together and unchanged captions remain stationary',()=>{
  const page={id:'hero'},now=Date.now();
  const render=(kind,elapsed)=>renderTheme('dots',page,{kind,elapsed,task:'项目测试'},now).dots;
  const routes=dotPaths(render('working',85),render('approval',5));
  const label=value=>routes.labels.find(l=>l.value===value);
  const old=label('WORKING'),next=label('APPROVE?');
  assert.equal(old.mode,1);
  assert.equal(next.mode,2);
  assert.equal(slideOffset(old,0),0);
  assert.equal(slideOffset(next,1),0);
  for(let n=0;n<=20;n++){
    const p=n/20;
    assert.equal(slideOffset(label('CODEX'),p),0);
    assert.equal(slideOffset(label('项目测试'),p),0);
    assert.equal(slideOffset(next,p)-slideOffset(old,p),old.bottom-old.top);
    assert.ok(slideOffset(old,p)<=0 && slideOffset(next,p)>=0);
  }
});
