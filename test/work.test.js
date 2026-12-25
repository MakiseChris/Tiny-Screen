'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Sessions}=require('../lib/sessions');
const {Transcripts,checkpoint,restore}=require('../lib/recovery');
const {Dashboard}=require('../lib/dashboard');
const {Metrics}=require('../lib/metrics');
const {readings,workInfo}=require('../lib/work');
const {rgb565,regionFrame}=require('../lib/screen');
const {renderSplit}=require('../lib/split');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const codex={agent:'codex',sessionId:'C',turnId:'one',state:'working',task:'编辑 · server.js'};
const agy={agent:'antigravity',sessionId:'A',state:'working',task:'运行 · npm test'};
const usage=(input_tokens,output_tokens,cached_input_tokens)=>({input_tokens,output_tokens,cached_input_tokens});
const token=(at,total,last)=>({type:'event_msg',timestamp:new Date(at).toISOString(),
  payload:{type:'token_count',info:{total_token_usage:total,last_token_usage:last}}});
const reply=(step_index,model='gemini-4-neon-high')=>({created_at:new Date(2000).toISOString(),type:'PLANNER_RESPONSE',
  status:'DONE',step_index,model,tool_calls:[{}],input_tokens:200,output_tokens:90,cache_read_tokens:800});

test('local usage aggregates deltas across midnight, replay, restart and session cleanup',t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'ts-stats-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const file=path.join(home,'sessions.json');
  const midnight=new Date(2026,4,2).getTime();
  const cursor={agent:'codex',id:'C'};
  const initial=new Sessions({});
  initial.apply(codex,midnight-3000);
  fs.writeFileSync(file,JSON.stringify([...initial.entries.values()]));
  const s=new Sessions(restore(file));
  const row=token(midnight-1000,usage(600,80,200),usage(100,40,20));
  new Transcripts(s).consume(cursor,row,midnight);
  checkpoint(file,s);
  const resumed=new Sessions(restore(file)),logs=new Transcripts(resumed);
  logs.consume(cursor,row,midnight);
  logs.consume(cursor,token(midnight+2000,usage(800,120,300)),midnight+2000);
  resumed.apply({...codex,turnId:'two',event:'UserPromptSubmit'},midnight+3000);
  logs.consume(cursor,token(midnight+4000,usage(900,130,330),usage(100,10,30)),midnight+4000);
  resumed.apply(agy,midnight+1000);
  logs.consume({agent:'antigravity',id:'A'},{...reply(1),created_at:new Date(midnight+2000).toISOString()},midnight+4000);
  resumed.select(midnight+2*86400000);
  assert.equal(resumed.entries.size,0);
  assert.deepEqual(resumed.statistics(midnight+2*86400000),[
    {day:'2026-05-01',agent:'codex',input:100,output:40,ms:2000},
    {day:'2026-05-02',agent:'codex',input:300,output:50,ms:4000},
    {day:'2026-05-02',agent:'antigravity',input:1000,output:90,ms:1000}
  ]);
  assert.deepEqual(resumed.statistics(new Date(2026,4,9).getTime()),[]);
});

test('Codex counts the turn, not the whole conversation, across repeats, restarts and new turns',()=>{
  const s=new Sessions({}),logs=new Transcripts(s);
  s.apply(codex,1000);
  s.apply({...codex,event:'PostToolUse'},5000);
  const cursor={agent:'codex',id:'C'};
  const row=token(2000,usage(50100,2800,40080),usage(100,40,80));
  logs.consume(cursor,row,5500);
  logs.consume(cursor,row,5500);
  const resumed=new Sessions({records:JSON.parse(JSON.stringify([...s.entries.values()]))});
  const follow=new Transcripts(resumed);
  follow.consume(cursor,row,6000);
  follow.consume(cursor,token(6000,usage(50300,3000,40200),usage(50,50,10)),6000);
  resumed.select(7000);
  assert.deepEqual(readings(resumed.panelTasks(7000)[0]),{speed:'≈40.0',total:'240',input:'300',cache:'67%'});
  assert.equal(resumed.snapshot(7000).usage,undefined);
  resumed.apply({...codex,turnId:'two',event:'UserPromptSubmit'},8000);
  follow.consume(cursor,row,8500);
  assert.equal(resumed.panelTasks(8500)[0].usage,undefined);
});

test('Antigravity uses ordered step indices within a second and separate cache reads',()=>{
  const s=new Sessions({}),logs=new Transcripts(s);
  s.apply(agy,2123);
  for(const row of [reply(1),reply(1),reply(2,'claude-opus'),{...reply(3),status:'ERROR'}])
    logs.consume({agent:'antigravity',id:'A'},row,4000);
  s.select(4000);
  const [task]=s.panelTasks(12123);
  assert.equal(task.usage.model,'claude-opus');
  assert.deepEqual(readings(task),{speed:'≈18.0',total:'180',input:'2K',cache:'80%'});
});

test('active Antigravity hook resolves its full log to the compact log and backfills beyond 128 KiB',t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'ts-usage-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const id='11111111-1111-1111-1111-111111111111';
  for(const folder of ['antigravity','antigravity-cli']){
    const dir=path.join(home,'.gemini',folder,'brain',id,'.system_generated/logs');
    fs.mkdirSync(dir,{recursive:true});
    const s=new Sessions({}),logs=new Transcripts(s,home);
    logs.discoverAt=Infinity;
    s.apply({...agy,sessionId:id,transcript:path.join(dir,'transcript_full.jsonl')},1000);
    fs.writeFileSync(path.join(dir,'transcript.jsonl'),[reply(1),{text:'x'.repeat(150000)},reply(2)]
      .map(row=>JSON.stringify(row)).join('\n')+'\n');
    logs.poll(4000);s.select(4000);
    assert.equal(s.panelTasks(4000)[0].usage.output,180);
  }
});

test('single task themes all show work readings independently of enabled idle slides',()=>{
  for(const clockStyle of ['retro','terminal','dots']){
    const s=new Sessions({}),d=new Dashboard(null,s);
    const ws={send(){}};
    d.config={...d.config,clockStyle};
    d.hello(ws,{regions:1,pulse:1,themes:1});
    s.apply(agy,1000);
    new Transcripts(s).consume({agent:'antigravity',id:'A'},reply(1,'claude-opus'),3000);
    d.metrics.cache.agy=[{name:'Claude / GPT',windows:[{label:'5H',pct:28,reset:50000}]}];
    for(const [time,expected] of [[3000,'output'],[11000,'input'],[15000,'quota'],[19000,'output']]){
      s.select(time);d.push(ws,d.status(s.snapshot(time)),false,time);
      assert.equal(ws.last.info.id,expected);
      if(expected==='quota')assert.equal(ws.last.info.right,'28%');
    }
  }
});

test('quota follows the active family, respects expiry, zero and unknown models',()=>{
  const m=new Metrics();
  const windows=[{label:'WEEK',pct:65,reset:9000},{label:'5H',pct:0,reset:5000}];
  m.cache.codex={windows};
  m.cache.agy=[{name:'Gemini',windows},{name:'Claude / GPT',at:1,windows:[{label:'5H',pct:83}]}];
  assert.equal(m.workQuota(codex,1000).pct,0);
  assert.equal(m.workQuota(codex,5000).pct,65);
  assert.equal(m.workQuota(codex,9000),undefined);
  for(const [model,pct] of [['gemini-4',0],['claude-opus',83],['gpt-5',83],['other',undefined]]){
    assert.equal(m.workQuota({...agy,usage:{model}},1000)?.pct,pct);
  }
  assert.equal(m.workQuota(agy,1000),undefined);
  assert.equal(workInfo(agy,null,8500).left,'等待用量数据');
  m.paused.add('antigravity');
  assert.equal(m.workQuota({...agy,usage:{model:'gemini'}},1000),undefined);
});

test('Pulse splits by agent independently of priority and reverts after the done timer',()=>{
  const s=new Sessions({doneMs:10000}),d=new Dashboard(null,s);
  const sent=[],ws={readyState:1,send:m=>sent.push(m)};
  d.hello(ws,{pulse:1,regions:1,themes:1,infoRow:1});
  function push(now){
    sent.length=0;s.select(now);d.push(ws,d.status(s.snapshot(now)),true,now);
    return JSON.parse(sent[0]).data;
  }
  s.apply(agy,1000);s.apply(codex,2000);
  assert.equal(push(2100).motion.theme,true);
  assert.equal(ws.last.theme,'split');
  assert.deepEqual(ws.last.tasks.map(t=>t.agent),['codex','antigravity']);
  assert.equal(sent[1][1],1);
  d.tickSlides([ws],()=>s.snapshot(2250),2250);
  assert.equal(sent[2][1],0);
  assert.ok(sent[2].length<3000);
  s.apply({...agy,state:'your_turn',reason:'approval',prompt:'choice'},4000);
  assert.equal(push(4010).kind,'choice');
  assert.deepEqual(ws.last.tasks.map(t=>t.kind),['working','choice']);
  assert.equal(ws.last.tasks[1].elapsed,3);
  s.apply({...agy,event:'PostToolUse'},5000);
  s.apply({...codex,state:'your_turn',reason:'done'},6000);
  assert.equal(push(7879).kind,'done');
  assert.equal(ws.last.tasks[0].elapsed,4);
  assert.equal(push(7880).motion.mode,10);
  assert.equal(ws.rotation,null);
  assert.ok(ws.last.work);
  assert.equal(ws.last.theme,undefined);
  assert.equal(sent.at(-1)[0],0x52);
  s.apply({...agy,sessionId:'B'},17000);
  assert.equal(push(18000).motion.mode,10);
});

test('remote split screens project both task names before drawing pixels',()=>{
  const {summary}=require('../lib/access');
  const sessions=new Sessions({doneMs:10000}),d=new Dashboard(null,sessions);
  const ws={readyState:1,project:t=>summary(t,true,false),send(){}};
  d.hello(ws,{pulse:1,regions:1,themes:1,infoRow:1});
  sessions.apply({...agy,task:'private one'},1000);
  sessions.apply({...codex,task:'private two'},2000);
  sessions.select(2100);
  d.push(ws,ws.project(d.status(sessions.snapshot(2100))),true,2100);
  assert.deepEqual(ws.last.tasks.map(t=>t.task),['','']);
  assert.ok(sessions.panelTasks(2100).every(t=>t.task));
});

test('long labels, task text and token counts fit the board packet budget',()=>{
  const task={elapsed:8253,task:'测试任务 · 阅读文件和编辑主程序',usage:{output:9123456}};
  for(const style of ['pulse','retro','dots','terminal'])for(const kind of ['working','approval','input','choice','done','error','stale']){
    const tasks=[codex,agy].map(t=>({...t,...task,kind,headline:'正在等待你的选择'}));
    const image=rgb565(renderSplit(style,tasks,1000));
    assert.ok(regionFrame(image,null)?.length<=15360,style+' '+kind);
  }
});
