'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Dashboard}=require('../lib/dashboard');
const {sequence}=require('../lib/scene-test');

test('one-second scene demo covers all five transitions without changing the live carousel',()=>{
  const d=new Dashboard(),messages=[],ws={send:b=>messages.push(b)};
  d.hello(ws,{pulse:1,regions:1,scenes:1});
  d.selected='weather';d.until=80000;
  const modes=[];
  for(const [i,{status,page}] of sequence(1000).entries()){
    messages.length=0;
    assert.ok(d.pushPulse(ws,d.status(status),100,true,1000+i*1000,page));
    const s=JSON.parse(messages[0]).data;
    modes.push(s.motion.mode);
    assert.ok(messages[1].length<=15360);
    if([1,5,6,8,9].includes(i))assert.equal(messages[1][0],0x53);
  }
  assert.deepEqual(modes,[3,4,5,6,2,1,7,1,8,3,1,7,7,9,10]);
  assert.equal(d.selected,'weather');
  assert.equal(d.until,80000);
});

function device(scenes=0){
  const d=new Dashboard(),messages=[],ws={send:b=>messages.push(b)};
  d.hello(ws,{regions:1,pulse:1,fade:'rle1',scenes});
  function push(data,now=1000,force=true){
    messages.length=0;
    d.push(ws,d.status(data),force,now);
    const [text,frame]=messages;
    assert.ok(messages.length<=2);
    if(frame) assert.ok((frame[0]===0x52 || (scenes && frame[0]===0x53)) && frame.length<=15360);
    return [text&&JSON.parse(text).data,frame];
  }
  return {d,push};
}

test('scene pairs contain the old and new templates only for negotiated changes',()=>{
  const {push}=device(1);
  const work={state:'working',agent:'codex',startedAt:10};
  let [,base]=push(work);
  assert.equal(base[0],0x52);
  assert.equal(push({...work,task:'运行测试'})[1],undefined);
  for(const next of [{state:'your_turn',reason:'approval'},work,{state:'your_turn',reason:'done'},{state:'idle'}]){
    const [s,frame]=push(next);
    if(next===work){
      assert.equal(s.scene,undefined);
      assert.equal(frame[0],0x52);
      base=frame;
      continue;
    }
    assert.ok(s.scene);
    assert.equal(frame[0],0x53);
    const split=3+frame.readUInt16LE(1);
    assert.deepEqual(frame.subarray(3,split),base);
    base=frame.subarray(split);
    assert.deepEqual([...base.subarray(0,2)],[0x52,1]);
  }
});

test('Pulse updates task text and timer locally, replaces only changed page templates',()=>{
  const {push}=device();
  const work={state:'working',agent:'codex',startedAt:10};
  const [s,b]=push(work);
  assert.equal(s.motion.mode,1);
  assert.equal(b[1],1);
  assert.equal(push({...work,task:'运行测试'})[1],undefined);
  assert.equal(push(work,2000,false)[0],undefined);
  for(const [state,reason,prompt,id] of [['your_turn','approval','approval',7],['your_turn','approval','input',7],
    ['your_turn','approval','choice',7],['your_turn','done','',8],['error','','',9]]){
    const [status,image]=push({state,reason,prompt});
    assert.equal(status.motion.mode,id);
    assert.equal(image[1],1);
    assert.ok(status.picture);
  }
  assert.equal(push({state:'idle'})[0].motion.mode,3);
  const [tick,frame]=push({state:'idle'},3000,false);
  assert.equal(tick.motion.sec,3);
  assert.equal(frame,undefined);
});

test('Pulse sends numerical samples without animation frames, including rate unit boundaries',()=>{
  const {d,push}=device();
  d.config={...d.config,pages:[{id:'network',enabled:true,seconds:30}]};
  for(let i=0;i<4;i++){
    const now=i*1000,down=[1023,1024,2048,1048576][i];
    d.metrics.history=[{at:now,down,up:0}];
    const [s,b]=push({state:'idle'},now,false);
    assert.equal(s.motion.mode,2);
    assert.equal(s.motion.du,['B/s','KB/s','KB/s','MB/s'][i]);
    assert.equal(s.motion.down,['1023','1.0','2.0','1.0'][i]);
    assert.equal(b?.[1],[1,0,undefined,0][i]);
  }
});

test('Codex uses weekly quota without a live 5H window and preserves zero remaining',()=>{
  const {d,push}=device();
  d.selected='codex'; d.until=6000;
  const week={window_minutes:10080,used_percent:5,resets_at:500};
  const short={window_minutes:300,used_percent:100,resets_at:3};
  const read=now=>{
    const {window,pct}=push({state:'idle'},now)[0].motion;
    return [window,pct];
  };
  d.metrics.capture({primary:week,secondary:null},1000);
  assert.deepEqual(read(1100),['WEEK',95]);
  d.metrics.capture({primary:week,secondary:short},2000);
  assert.deepEqual(read(2100),['5H',0]);
  assert.deepEqual(read(3100),['WEEK',95]);
  d.metrics.capture({primary:{...short,used_percent:null,resets_at:10},secondary:week},4000);
  assert.deepEqual(read(4100),['WEEK',95]);
});

test('Pulse uses real quota windows, thresholds, weather and custom headlines',()=>{
  const {d,push}=device();
  d.config=structuredClone(d.config);
  d.config.pages.find(p=>p.id==='weather').enabled=true;
  const windows=[{pct:8,label:'5H'},{pct:100,label:'WEEK'}];
  d.metrics.cache={codex:{windows,at:1},agy:[{name:'Gemini',windows,at:1}],
    weather:{city:d.config.city,code:61,at:1,temp:-8,high:-1,low:-15}};
  for(const [id,mode] of [['codex',4],['agy',5],['weather',6],['clock',3]]){
    d.selected=id;d.until=6000;
    const [s,b]=push({state:'idle'});
    assert.equal(s.motion.mode,mode);
    assert.equal(b[1],1);
    if(mode===4||mode===5) {assert.equal(s.motion.pct,8);assert.equal(s.motion.ink,0xff3d42);}
    if(mode===6) assert.equal(s.motion.weather,61);
  }
  d.config={...d.config,labels:{...d.config.labels,working:'正在执行自动化测试'}};
  const [s,b]=push({state:'working'});
  assert.equal(s.motion.dot,0);
  assert.equal(b[1],1);
});

test('Pulse keeps both counters visible and clips moving water to the working glyphs',()=>{
  const d=new Dashboard(),sent=[],ws={readyState:1,send:p=>sent.push(p)};
  d.hello(ws,{regions:1,pulse:1,themes:1,infoRow:1});
  const task={state:'working',agent:'codex',elapsed:84,startedAt:1};
  const status=()=>d.status(task);
  const push=now=>d.push(ws,status(),false,now);
  const rows=(y,end)=>ws.last.pixels.slice(y*240,end*240);
  push(100);
  const empty=rows(36,125);
  d.metrics.cache.codex={at:100,windows:[{label:'5H',pct:0}]};
  task.usage={input:32500,output:1840,cache:26000};
  push(1000);
  const stats=rows(36,125),mask=rows(126,190);
  const alpha=ws.last.work.mask.getContext('2d').getImageData(0,0,216,64).data;
  assert.notDeepEqual(stats.slice(0,30*240),empty.slice(0,30*240));
  for(const x of [15,125]){
    const counter=buf=>buf.slice(40*240,62*240).filter((_,i)=>i%240>=x && i%240<x+100);
    assert.notDeepEqual(counter(stats),counter(empty));
  }
  for(const now of [1540,8100,12100,16100]){
    d.tickSlides([ws],status,now);
    assert.deepEqual(rows(36,125),stats);
    const frame=rows(126,190);
    assert.ok(frame.every((pixel,i)=>{
      const x=i%240-12,y=Math.floor(i/240);
      return !pixel || (x>=0 && x<216 && alpha[(y*216+x)*4+3]>0);
    }));
    assert.equal(sent.at(-1)[1],0);
  }
  assert.notDeepEqual(rows(126,190),mask);
  assert.equal(ws.rotation,null);
  assert.ok(!sent.some(p=>p[0]===0x49));
  d.push(ws,d.status({state:'your_turn',reason:'approval'}),true,17000);
  const count=sent.length;
  d.tickSlides([ws],status,17500);
  assert.equal(sent.length,count);
});

test('legacy work uses only output, input and current quota, restarting after a prompt',()=>{
  const d=new Dashboard(),rows=[],ws={send:b=>{if(b[0]===0x49)rows.push(b)}};
  d.hello(ws,{regions:1,pulse:1,infoRow:1});
  d.config={...d.config,pages:d.config.pages.map(p=>({...p,enabled:p.id!=='agy',seconds:p.id==='network'?7:3}))};
  d.metrics.cache.codex={at:1,windows:[{label:'5H',pct:78}]};
  d.metrics.pages=()=>{throw Error('idle rotation must not be used')};
  const work={state:'working',agent:'codex',startedAt:10,elapsed:200,usage:{output:9457,input:100000,cache:94000}};
  const push=(t,s=work)=>d.push(ws,d.status(s),false,t);
  push(0);push(2999,{...work,task:'edit'});assert.equal(rows.length,1);
  push(3000);assert.equal(ws.rotation.current,'output');
  assert.equal(rows[0].length,1044);assert.ok(rows[0].subarray(4).some(Boolean));
  push(8000);assert.equal(ws.rotation.current,'input');
  push(11999);assert.equal(rows.length,2);
  push(12000);assert.equal(ws.rotation.current,'quota');
  push(14000,{state:'your_turn',reason:'approval'});
  push(24000,{state:'your_turn',reason:'approval',prompt:'choice'});
  assert.equal(ws.rotation,null);push(25000);push(27999);assert.equal(rows.length,4);
  push(28000);assert.equal(ws.rotation.current,'output');
  push(31000,{state:'error'});assert.equal(ws.rotation,null);
});


test('idle preload leaves the page running, consumes only confirmed matching bytes at the deadline',()=>{
  for(const scenario of ['confirmed','missing ack','changed','legacy','interrupted']){
    const d=new Dashboard(),sent=[],ws={readyState:1,send:p=>sent.push(p)};
    d.hello(ws,{pulse:1,regions:1,scenes:1,slideCache:scenario==='legacy'?0:1});
    d.metrics.cache.codex={at:1,windows:[{label:'WEEK',pct:85}]};
    const idle=()=>d.status({state:'idle'});
    d.push(ws,idle(),true,0);
    sent.length=0;
    d.tickSlides([ws],idle,14349);
    assert.equal(sent.length,0);
    d.tickSlides([ws],idle,14350);
    assert.equal(d.selected,'clock');
    if(scenario==='legacy')assert.equal(sent.length,0);
    else {
      let offset=0;
      for(const part of sent){
        assert.equal(part[0],0x50);
        assert.equal(part.readUInt16LE(1),ws.pendingSlide.id);
        assert.equal(part.readUInt16LE(3),ws.pendingSlide.packet.length);
        assert.equal(part.readUInt16LE(5),offset);
        assert.ok(part.length<=1031);
        offset+=part.length-7;
      }
      assert.deepEqual(Buffer.concat(sent.map(p=>p.subarray(7))),ws.pendingSlide.packet);
      ws.pendingSlide.ready=scenario!=='missing ack';
    }
    sent.length=0;
    if(scenario==='changed')d.metrics.cache.codex.windows[0].label='5H';
    if(scenario==='interrupted'){
      d.push(ws,d.status({state:'working',agent:'codex',startedAt:14980}),true,14980);
      assert.equal(ws.pendingSlide,null);
      assert.equal(JSON.parse(sent[0]).data.motion.mode,1);
      continue;
    }
    d.tickSlides([ws],idle,14999);
    assert.equal(sent.length,0);
    d.tickSlides([ws],idle,15015);
    assert.equal(d.selected,'codex');
    const data=JSON.parse(sent[0]).data;
    assert.equal(data.motion.mode,4);
    if(scenario==='confirmed'){
      assert.equal(data.slideId,1);
      assert.equal(sent.length,1);
    }else{
      assert.equal(data.slideId,undefined);
      assert.equal(sent[1][0],0x53);
    }
    assert.equal(ws.pendingSlide,null);
  }
});

test('4.5 streams task changes before committing the new status, including cache misses',()=>{
  const d=new Dashboard(),sent=[],ws={readyState:1,send:p=>sent.push(p)};
  d.hello(ws,{pulse:1,regions:1,scenes:1,slideCache:1,stage:1});
  let last=0;
  for(const [i,{status,page}] of sequence(1000).entries()){
    sent.length=0;
    d.pushPulse(ws,d.status(status),100,true,1000+i*1000,page);
    const data=JSON.parse(sent.pop()).data;
    assert.equal(data.slideId,++last);
    assert.ok(sent.length>0);
    let offset=0;
    for(const part of sent){
      assert.equal(part[0],0x51);
      assert.equal(part.readUInt16LE(1),data.slideId);
      assert.equal(part.readUInt16LE(5),offset);
      assert.ok(part.length<=1031);
      offset+=part.length-7;
    }
    assert.equal(offset,sent[0].readUInt16LE(3));
    assert.equal(sent[0][7],data.scene?0x53:0x52);
  }
});

test('the working strip does not wait for the next one-second sample',()=>{
  const d=new Dashboard(),rows=[],ws={readyState:1,send:p=>{if(p[0]===0x49)rows.push(p)}};
  d.hello(ws,{regions:1,pulse:1,infoRow:1});
  d.metrics.pages=()=>({network:{down:1024},weather:{city:'北京',code:0,temp:5}});
  const status=()=>d.status({state:'working',agent:'codex',startedAt:1,elapsed:5,usage:{output:100,input:300,cache:100}});
  d.push(ws,status(),true,5);
  d.push(ws,status(),false,8004);
  assert.equal(rows.length,1);
  d.tickSlides([ws],status,8010);
  assert.equal(rows.length,2);
  assert.equal(ws.rotation.current,'input');
  d.tickSlides([ws],status,8030);
  assert.equal(rows.length,2);
  d.tickSlides([ws],status,16020);
  assert.equal(rows.length,3);
  assert.equal(ws.rotation.current,'output');
});

test('custom clock styles validate, render compact full frames and send 1s deltas without local overlay',()=>{
  const {settings,defaults}=require('../lib/dashboard');
  const {render}=require('../lib/screen');
  assert.equal(settings({...defaults,clockStyle:undefined}).clockStyle,'pulse');
  assert.throws(()=>settings({...defaults,clockStyle:'unknown'}));
  const t0=new Date(2026,11,15,10,8,36).getTime();
  for(const style of ['retro','dots','terminal']){
    assert.equal(settings({...defaults,clockStyle:style}).clockStyle,style==='dots'?'pulseMono':style);
    const {d,push}=device();
    d.config={...d.config,clockStyle:style};
    const [s1,full]=push({state:'idle'},t0,true);
    assert.equal(s1.motion.mode,10);
    assert.equal(full[0],0x52);
    assert.equal(full[1],1);
    assert.ok(full.length<=12000,`${style} full frame too large: ${full.length}`);
    const [s2,delta]=push({state:'idle'},t0+1000,false);
    assert.equal(s2.motion.mode,10);
    assert.equal(delta[0],0x52);
    assert.equal(delta[1],0);
    assert.ok(delta.length<2048,`${style} 1s delta too large: ${delta.length}`);
    assert.equal(render('clock',true,d.config,t0).width,240);
  }
});
