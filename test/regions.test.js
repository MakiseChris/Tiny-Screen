'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Dashboard,defaults}=require('../lib/dashboard');
const {render,rgb565,regionFrame,strips}=require('../lib/screen');

function apply(frame,pixels) {
  assert.equal(frame[0],0x52);
  assert.ok(frame.length<=15*1024);
  const table=4+4*frame[2];
  let offset=table+frame[3]*3,area=0;
  for(let k=4;k<table;k+=4) {
    const [x,y,w,h]=frame.subarray(k,k+4);
    assert.ok(w && h && x+w<=240 && y+h<=240);
    area+=w*h;
    for(let row=0;row<h;row++) {
      let target=(y+row)*240+x;
      const end=target+w;
      while(target<end) {
        const code=frame[offset++];
        assert.ok(code===255 || code<frame[3]);
        const i=code===255?offset:table+code*3;
        if(code===255) offset+=3;
        const n=frame[i]||frame[i+1];
        assert.ok(n && target+n<=end);
        if(frame[i]) pixels.fill(frame.readUInt16LE(i+1),target,target+n);
        else {
          assert.ok(row>0);
          pixels.copyWithin(target,target-240,target-240+n);
        }
        target+=n;
      }
    }
  }
  assert.equal(offset,frame.length);
  return area;
}

test('vertical Pulse rolls across midnight on older boards and stops when Working takes over',()=>{
  const d=new Dashboard(),messages=[],pixels=new Uint16Array(57600);
  const ws={readyState:1,send:b=>messages.push(b)};
  d.hello(ws,{pulse:1,regions:1,themes:1});
  d.config={...defaults,clockStyle:'pulseMono'};
  const midnight=+new Date(2026,11,23);
  const idle=()=>d.status({state:'idle'});
  d.push(ws,idle(),true,midnight-500);
  assert.equal(JSON.parse(messages.shift()).data.motion.mode,10);
  apply(messages.shift(),pixels);
  const seconds=()=>pixels.slice(194*240+186,224*240).filter((_,i)=>i%240<42);
  const old=seconds();
  const tick=t=>{
    d.tickSlides([ws],idle,midnight+t);
    for(const packet of messages.splice(0))apply(packet,pixels);
  };
  tick(80);
  const rolling=seconds();
  assert.notDeepEqual(rolling,old);
  tick(400);
  assert.notDeepEqual(rolling,seconds());
  assert.deepEqual(pixels,rgb565(render('clock',null,d.config,midnight+400)));
  d.push(ws,d.status({state:'working',agent:'codex',startedAt:midnight}),true,midnight+500);
  assert.ok(ws.last.work && !ws.last.stackedCanvas);
});

test('vertical firmware receives only seconds between minute changes and a paired slide on exit',()=>{
  const d=new Dashboard(),messages=[],ws={send:b=>messages.push(b)};
  d.hello(ws,{pulse:1,regions:1,scenes:1,stackedClock:1});
  d.config={...defaults,clockStyle:'pulseMono'};
  const idle=d.status({state:'idle'});
  d.push(ws,idle,true,38000);
  const motion=JSON.parse(messages.shift()).data.motion;
  assert.equal(motion.mode,3);
  assert.equal(motion.stacked,true);
  const base=new Uint16Array(57600);
  apply(messages.shift(),base);
  for(let y=0;y<240;y++)assert.ok(!base.subarray(240*y+160,240*y+184).some(Boolean));
  d.push(ws,idle,false,39000);
  assert.equal(JSON.parse(messages.shift()).data.motion.sec,39);
  assert.equal(messages.length,0);
  d.pushPulse(ws,idle,100,true,40000,{id:'network',data:{down:0,up:0,trend:[]}});
  assert.equal(JSON.parse(messages.shift()).data.scene,true);
  assert.equal(messages.shift()[0],0x53);
});

test('dual tasks reconstruct across theme changes, alerts and return to one task',()=>{
  const {Sessions}=require('../lib/sessions');
  const {renderSplit}=require('../lib/split');
  const sessions=new Sessions({doneMs:10000});
  const d=new Dashboard(null,sessions);
  const codex={agent:'codex',sessionId:'1',state:'working',task:'项目 · 正在编辑 server.js 和测试文件'};
  const agy={agent:'antigravity',sessionId:'2',state:'working',task:'运行 · npm test'};
  sessions.apply(agy,1000);
  sessions.apply(codex,2000);
  sessions.entries.get('codex/1').usage={output:12345,input:100000,cache:53000};
  const pixels=new Uint16Array(57600),frames=[];
  const ws={readyState:1,send:packet=>{
    if(Buffer.isBuffer(packet)){apply(packet,pixels);frames.push(packet)}
  }};
  d.hello(ws,{regions:1,pulse:1,themes:1,infoRow:1});
  const push=now=>{
    sessions.select(now);
    d.push(ws,d.status(sessions.snapshot(now)),true,now);
  };
  let time=20000;
  for(const style of ['retro','dots','terminal','pulseMono','pulse','dots']){
    d.config={...defaults,clockStyle:style};
    push(time);
    assert.equal(ws.last.theme,'split');
    assert.equal(ws.last.style,style);
    assert.equal(frames.at(-1)[1],1);
    const check=ms=>{
      const rows=sessions.panelTasks(time+ms).map(s=>d.status(s));
      assert.deepEqual(pixels,rgb565(renderSplit(style,rows,ms)),style);
    };
    check(0);
    d.tickTheme(ws,time+200);
    check(200);
    assert.equal(frames.at(-1)[1],0);
    sessions.apply({...agy,state:'your_turn',reason:'approval',prompt:'choice'},time+400);
    push(time+400);check(400);
    sessions.apply({...agy,event:'PostToolUse'},time+600);
    push(time+600);check(600);
    time+=1000;
  }
  sessions.apply({...codex,state:'your_turn',reason:'done'},time);
  push(time);
  assert.equal(ws.last.tasks[0].kind,'done');
  push(time+10000);
  assert.equal(ws.last.theme,'dots');
  assert.equal(ws.last.status.agent,'antigravity');
  assert.equal(frames.at(-1)[1],1);
});

test('terminal edges are black and the graded RGB565 halo is stable between ticks',()=>{
  const frame=sec=>rgb565(render('clock',true,{clockStyle:'terminal'},new Date(2026,11,15,8,0,sec)));
  const pixels=frame(0);
  // Exclude the separate SEC_TICK label and seconds counter below the halo.
  const timeArea=image=>image.subarray(72*240,134*240);
  const at=(x,y)=>pixels[y*240+x];
  for(let i=0;i<240;i++) for(let n=0;n<7;n++) {
    assert.equal(at(i,n)|at(n,i)|at(i,239-n)|at(239-n,i),0);
  }
  assert.equal(at(40,7),0);
  assert.equal(at(10,52),0);
  assert.equal(at(229,200),0);
  const digits=timeArea(pixels);
  const greens=new Set();
  for(let i=0;i<digits.length;i++){
    const pixel=digits[i],x=i%240;
    if(x>=16 && x<24)assert.equal(pixel,0);
    if((pixel>>11)===0 && pixel)greens.add((pixel>>5)&63);
  }
  assert.ok(greens.size>=10);
  assert.ok(greens.has(1));
  assert.ok(digits.some(pixel=>(pixel>>11)>=26 && ((pixel>>5)&63)===63));
  assert.ok(regionFrame(pixels,null).length<=12000);
  const next=frame(1);
  assert.deepEqual(timeArea(next),digits);
  assert.deepEqual(next.subarray(0,72*240),pixels.subarray(0,72*240));
  assert.deepEqual(next.subarray(228*240),pixels.subarray(228*240));
  assert.ok(regionFrame(next,pixels).length<1024);
});

test('custom clock deltas reconstruct the exact display across midnight on both transports',()=>{
  for(const pulse of [0,1]) for(const clockStyle of ['retro','dots','terminal']) {
    const d=new Dashboard(),out=[],ws={send:b=>out.push(b)};
    d.hello(ws,{regions:1,pulse});
    d.config={...defaults,clockStyle};
    const pixels=new Uint16Array(240*240);
    for(let sec=58;sec<=61;sec++){
      const now=new Date(2026,11,31,23,59,sec).getTime();
      out.length=0;
      d.push(ws,d.status({state:'idle'}),false,now);
      const [packet]=out.filter(Buffer.isBuffer);
      assert.equal(packet[1],sec===58?1:0);
      apply(packet,pixels);
      assert.deepEqual(pixels,rgb565(render('clock',true,d.config,now)),clockStyle);
      assert.equal(ws.pulse,!!pulse);
      out.length=0;
      d.push(ws,d.status({state:'idle'}),false,now+250);
      assert.equal(out.length,0);
    }
  }
});

test('custom Codex work titles share the black firmware background',()=>{
  for(const kind of ['working','stale']) {
    const bg=anti=>rgb565(render('hero',{kind,anti,headline:'自定义标题'},defaults))[100*240];
    assert.equal(bg(false),0);
    assert.notEqual(bg(true),0);
  }
});

test('one compact message updates both rates and the chart without changing any other pixels',()=>{
  const d=new Dashboard(),out=[],ws={send:b=>out.push(b)};
  d.hello(ws,{regions:1});
  d.config={...defaults,pages:[{id:'network',enabled:true,seconds:8}]};
  const image=new Uint16Array(240*240);
  let oldBytes=0,bytes=0,oldArea=0,area=0,prev;
  const samples=[0,1023,1024,1048575,1048576,98765432,0];
  for(let i=0;i<=60;i++) {
    const now=1800000000000+i*1000;
    d.metrics.history=Array.from({length:48},(_,k)=>({at:now,down:(i*3119+k*k*4441)%123456}));
    Object.assign(d.metrics.history.at(-1),{down:samples[i]??(i*772721)%17562987,up:i*2489});
    out.length=0;
    d.push(ws,d.status({state:'idle'}),false,now);
    const packets=out.filter(Buffer.isBuffer);
    assert.equal(packets.length,1);
    const packet=packets[0];
    assert.equal(packet[1],i?0:1);
    const written=apply(packet,image);
    const canvas=render('network',d.metrics.pages(d.config,now).network,d.config,now);
    assert.deepEqual(image,rgb565(canvas));
    const parts=strips(canvas);
    if(i) {
      area+=written;
      bytes+=packet.length;
      parts.forEach((p,j)=>{
        if(!p.equals(prev[j])) {oldBytes+=p.length;oldArea+=p[2]*240;}
      });
    }
    prev=parts;
  }
  assert.ok(area<oldArea*0.7 && bytes<oldBytes*0.5);
});

test('idle, native and custom pages switch without fading same-page details',()=>{
  const d=new Dashboard(),out=[],ws={send:b=>out.push(b)};
  d.hello(ws,{regions:1});
  const push=(state,extra={},now=1000)=>{
    out.length=0;
    d.push(ws,d.status({state,startedAt:1,...extra}),true,now);
    const [text,packet]=out;
    const status=JSON.parse(text).data;
    assert.equal(!!status.picture,!!packet && packet[1]!==0);
    return packet;
  };
  const image=new Uint16Array(240*240);
  assert.equal(apply(push('idle'),image),240*240);
  const tick=push('idle',{},2000);
  assert.equal(tick[1],0);
  apply(tick,image);
  assert.deepEqual(image,rgb565(render('clock',true,defaults,2000)));
  assert.equal(push('working'),undefined);
  const choice={reason:'approval',prompt:'choice'};
  const center=push('your_turn',choice);
  assert.equal(center[1],2);
  assert.equal(apply(center,image),152*240);
  const hero=rgb565(render('hero',{kind:'choice',headline:'choose one.'},defaults));
  assert.deepEqual(image.slice(38*240,190*240),hero.slice(38*240,190*240));
  assert.equal(push('your_turn',{...choice,task:'new text'}),undefined);
  assert.equal(push('your_turn',{...choice,prompt:'input'})[1],2);
  assert.equal(push('working',{stale:true})[1],2);
  assert.equal(push('error'),undefined);
  assert.equal(push('idle')[1],1);
  assert.equal(push('idle'),undefined);
  assert.equal(regionFrame(image,image).length,0);
});

test('themed scenes reconstruct after transitions, keep LCD rules fixed and terminal rim black',()=>{
  const {sequence}=require('../lib/scene-test');
  const {renderTheme}=require('../lib/themes');
  for(const clockStyle of ['retro','terminal'])for(const themes of [0,1]){
    const d=new Dashboard(),pixels=new Uint16Array(57600);
    d.config={...defaults,clockStyle};
    let packets=0;
    const ws={readyState:1,send(frame){
      if(!Buffer.isBuffer(frame))return;
      packets++;
      apply(frame,pixels);
      for(let x=0;x<240;x++){
        if(clockStyle==='retro'){
          if(x>=24&&x<216)for(const y of [49,50,173,174])assert.equal(pixels[y*240+x],0x1922);
        }else {
          if(x>=18&&x<222)for(const y of [41,182])assert.equal(pixels[y*240+x],0x0b07);
          for(let k=0;k<7;k++)
            assert.equal(pixels[x+k*240]|pixels[x+(239-k)*240]|pixels[x*240+k]|pixels[x*240+239-k],0);
        }
      }
    }};
    d.hello(ws,{pulse:1,regions:1,themes});
    const t0=Date.now(),steps=sequence(t0);
    steps.push({status:{state:'working',stale:true},page:{id:'hero'}});
    for(const [n,{page,status}] of steps.entries()){
      const now=t0+n*1000,s=d.status({...status,elapsed:32});
      packets=0;
      assert.ok(d.pushPulse(ws,s,80,true,now,page));
      if(ws.last.from)for(let ms=40;ms<=360&&ws.last.from;ms+=40)d.tickTheme(ws,now+ms);
      assert.ok(packets>0);
      assert.deepEqual(pixels,rgb565(renderTheme(clockStyle,page,s,now)));
    }
  }
});

test('interrupted fade ends at the newest prompt, including custom text',()=>{
  const d=new Dashboard(),pixels=new Uint16Array(57600);
  const {transition}=require('../lib/themes');
  assert.equal(transition(pixels,new Uint16Array(57600),true,0),pixels);
  d.config={...defaults,clockStyle:'terminal',labels:{...defaults.labels,approval:'请确认操作'}};
  const ws={send:frame=>{if(Buffer.isBuffer(frame))apply(frame,pixels)}};
  d.hello(ws,{pulse:1,regions:1,themes:1});
  d.push(ws,d.status({state:'idle'}),true,1000);
  d.push(ws,d.status({state:'working'}),true,2000);
  d.tickTheme(ws,2120);
  d.push(ws,d.status({state:'your_turn',reason:'approval'}),true,2121);
  const target=ws.last.target;
  assert.equal(ws.last.status.custom,'请确认操作');
  d.tickTheme(ws,2361);
  assert.deepEqual(pixels,target);
});

test('theme fades dim uniformly, with a stable frame and fixed rules',()=>{
  const {transition}=require('../lib/themes');
  for(const term of [false,true]){
    const old=new Uint16Array(57600).fill(0xffff),next=new Uint16Array(57600).fill(0xc618);
    const rules=term?[41,182]:[49,50,173,174];
    for(const y of rules)for(const page of [old,next])page.fill(123,y*240,(y+1)*240);
    const samples=[];
    for(let n=0;n<=20;n++){
      const frame=transition(old,next,term,n/20);
      for(const y of rules)assert.ok(frame.subarray(y*240,(y+1)*240).every(v=>v===123));
      const center=frame[120*240+120];
      assert.equal(frame[30*240+100],center);
      assert.equal(frame[200*240+100],center);
      samples.push(center);
      if(!term&&n<10)assert.equal(frame[0],0xffff);
    }
    assert.equal(samples[10],term?0:0x52e8);
    for(let i=1;i<=20;i++)assert.ok(i<=10?samples[i]<=samples[i-1]:samples[i]>=samples[i-1]);
  }
});

test('4.6.1 stages one pair per fade, retains the exact target and holds live patches',()=>{
  const {sequence}=require('../lib/scene-test');
  for(const clockStyle of ['retro','terminal']){
    const d=new Dashboard(),out=[],ws={send:p=>out.push(p)};
    d.config={...defaults,clockStyle};
    d.hello(ws,{pulse:1,regions:1,themes:1,themeFade:1,stage:1,slideCache:1,scenes:1});
    for(const [i,{status,page}] of sequence(0).entries()){
      out.length=0;
      const now=i*2000;
      assert.ok(d.pushPulse(ws,d.status(status),85,true,now,page));
      const data=JSON.parse(out.pop()).data;
      assert.ok(data.slideId && data.picture);
      assert.ok(out.every(chunk=>chunk[0]===0x51 && chunk.length<=1031));
      const packet=Buffer.concat(out.map(chunk=>chunk.subarray(7)));
      assert.ok(packet.length<=15360);
      if(!i)continue;
      assert.equal(data.motion.fade,clockStyle==='retro'?1:2);
      assert.equal(packet[0],0x53);
      const target=new Uint16Array(57600);
      apply(packet.subarray(3+packet.readUInt16LE(1)),target);
      assert.deepEqual(target,ws.last.pixels);
      out.length=0;
      d.tickTheme(ws,now+200);
      assert.equal(out.length,0);
    }
  }
});
