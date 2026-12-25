'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Sessions} = require('../lib/sessions');
const {Transcripts, checkpoint, restore} = require('../lib/recovery');

const base = { agent:'codex', sessionId:'A', turnId:'one', state:'working', reason:'', task:'run' };
const options = { doneMs:10000, rotateMs:5000, staleMs:300000 };

test('done lasts three seconds alone or one pulse with another task', () => {
  for (const multi of [false,true]) {
    const sessions = new Sessions({doneMs:3000});
    sessions.apply(base,100);
    if (multi) sessions.apply({...base,sessionId:'B'},200);
    sessions.apply({...base,state:'your_turn',reason:'done'},1000);
    sessions.select(1000);
    const end = multi ? 2880 : 4000;
    sessions.select(end-1);
    assert.equal(sessions.visible.reason,'done');
    sessions.select(end);
    assert.equal(sessions.visible.state,multi ? 'working' : 'idle');
  }
});

test('desktop suggestion turns stay hidden after restart, late callbacks and coexisting real turns',()=>{
  const task='This is an app-generated request for a sugg…';
  const sessions=new Sessions({...options,records:[{key:'codex/B',agent:'codex',task,turn:'ghost',
    started:10,lastEvent:10,lastSeen:10,state:'working',closed:[],finished:[],transcript:''}]});
  sessions.apply(base,100);
  sessions.select(100);
  assert.equal(sessions.visible.count,1);
  assert.equal(sessions.entries.get('codex/B').state,'idle');
  const suggestion={...base,sessionId:'C',task:'TinyScreen · '+task,event:'UserPromptSubmit'};
  assert.equal(sessions.apply(suggestion,200),false);
  assert.equal(sessions.apply({...suggestion,event:'PreToolUse',task:'tool'},300),false);
  assert.equal(sessions.apply({...suggestion,sessionId:'A',turnId:'background'},310),false);
  assert.equal(sessions.entries.get('codex/A').task,'run');
  sessions.apply({...suggestion,turnId:'new',task:'real work'},400);
  sessions.select(410);
  assert.equal(sessions.visible.count,2);
});

test('priorities, per-session dismissal, rotation, deduplication and independent timers', () => {
  const sessions = new Sessions(options);
  function event(patch, time) {
    sessions.apply({...base, ...patch},time);
    sessions.select(time);
    return sessions.snapshot(time);
  }
  const first = event({},1000);
  assert.equal(event({},1500).version, first.version);
  const b = {sessionId:'B',agent:'antigravity'};
  assert.equal(event(b,2000).count,2);
  sessions.select(6000);
  assert.equal(sessions.visible.agent,'antigravity');
  assert.equal(sessions.snapshot(6000).elapsed,4);
  event({state:'your_turn',reason:'approval'},7000);
  assert.equal(event({...b,task:'other'},9000).reason,'approval');
  assert.equal(sessions.snapshot(9000).elapsed,2);
  assert.equal(event({...b,state:'error'},10000).state,'error');
  sessions.clear(11000);
  sessions.select(11000);
  assert.equal(sessions.visible.reason,'approval');
  assert.equal(event({state:'your_turn',reason:'done'},13000).elapsed,12);
  assert.equal(event({...b,turnId:'two'},14000).reason,'done');
  sessions.select(23000);
  assert.equal(sessions.visible.agent,'antigravity');
  assert.equal(sessions.visible.state,'working');
  sessions.select(315000);
  assert.ok(sessions.visible.stale);
  assert.equal(event({...b,turnId:'two'},316000).stale,false);
});

test('old callbacks cannot resurrect a finished turn, stale tool or cleared alert', () => {
  const s = new Sessions(options);
  const send = (patch,time) => s.apply({...base,...patch},time);
  send({event:'PostToolUse',toolId:'tool1'},1500);
  assert.equal(send({event:'PreToolUse',toolId:'tool1'},1650),false);
  send({event:'Stop',state:'your_turn',reason:'done'},2000);
  assert.equal(send({event:'PostToolUse'},3000),false);
  s.select(3000);
  s.clear(4000);
  assert.equal(send({event:'Stop',state:'your_turn',reason:'done'},4500),false);
  send({event:'UserPromptSubmit',turnId:'two'},5000);
  assert.equal(send({event:'Stop',state:'error'},6000),false);
  assert.equal(send({turnId:'two',observedAt:4000},6000),false);
  s.select(6000);
  assert.equal(s.visible.state,'working');
  send({turnId:'two',event:'Interrupt',state:'idle'},7100);
  s.select(7100);
  assert.equal(s.visible.state,'idle');
});

test('semantic tool summaries', () => {
  const s = new Sessions(options);
  for (const [command,expected] of [['npm run build','编译项目'],['npm test','运行测试'],
    ['rg TODO','检索代码'],['Get-Content foo','阅读文件']]) {
    s.apply({...base,tool:'Bash',command,project:'Demo',event:'PreToolUse'});
    s.select();
    assert.equal(s.visible.task,'Demo · '+expected);
  }
});

test('clearing a question hides it without closing the running turn', () => {
  const s = new Sessions(options);
  s.apply(base,1000);
  s.apply({...base,state:'your_turn',reason:'approval',toolId:'ask'},2000);
  s.select(2100);
  s.clear(2200);
  s.select(2200);
  assert.equal(s.visible.state,'idle');
  assert.ok(s.apply({...base,event:'PostToolUse',toolId:'ask'},3000));
  s.select(3000);
  assert.equal(s.visible.state,'working');
  assert.equal(s.snapshot(3000).elapsed,2);
});

test('restart restores active sessions, follows partial log records and ignores approval workers', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'tinyscreen-test-'));
  t.after(() => fs.rmSync(home,{recursive:true,force:true}));
  const file = path.join(home,'sessions.json');
  const id = '11111111-1111-1111-1111-111111111111';
  const folder = path.join(home,'.codex/sessions/2026/12/14');
  fs.mkdirSync(folder,{recursive:true});
  const log = path.join(folder,'rollout-2026-12-14T08-00-00-'+id+'.jsonl');
  const now = Date.now();
  const row = (type,ms) => JSON.stringify({timestamp:new Date(now+ms).toISOString(),
    type:'event_msg',payload:{type,turn_id:'one'}})+'\n';
  fs.writeFileSync(log,JSON.stringify({type:'session_meta',payload:{}})+'\n'+row('task_started',0));
  const s = new Sessions(options);
  const logs = new Transcripts(s,home);
  logs.watch(log,'codex',id);
  logs.poll(now);
  s.select(now);
  assert.equal(s.visible.state,'working');
  checkpoint(file,s);
  const resumed = new Sessions({...options,...restore(file)});
  const follow = new Transcripts(resumed,home);
  follow.watch(log,'codex',id);
  const stop = row('task_complete',2000);
  fs.appendFileSync(log,stop.slice(0,22));
  follow.poll(now+2000);
  resumed.select(now+2000);
  assert.equal(resumed.visible.state,'working');
  fs.appendFileSync(log,stop.slice(22));
  follow.poll(now+3000);
  resumed.select(now+3000);
  assert.equal(resumed.visible.reason,'done');
  assert.equal(resumed.snapshot(now+3000).elapsed,2);
  const child = id.replaceAll('1','2');
  const childFile = log.replace(id,child);
  fs.writeFileSync(childFile,JSON.stringify({type:'session_meta',payload:{parent_thread_id:id}})+'\n'+row('task_started',0));
  follow.watch(childFile,'codex',child);
  assert.ok(!follow.cursors.has(childFile));
  const ag = path.join(home,'.gemini/antigravity/brain',id,'.system_generated/logs/transcript.jsonl');
  fs.mkdirSync(path.dirname(ag),{recursive:true});
  fs.writeFileSync(ag,JSON.stringify({created_at:new Date(now).toISOString(),type:'USER_INPUT'})+'\n');
  follow.watch(ag,'antigravity',id);
  follow.poll(now+4000);
  assert.equal(resumed.entries.get('antigravity/'+id).state,'working');
  fs.appendFileSync(ag,JSON.stringify({created_at:new Date(now+5000).toISOString(),type:'PLANNER_RESPONSE',
    status:'DONE',content:'ok'})+'\n');
  follow.poll(now+6000);
  assert.equal(resumed.entries.get('antigravity/'+id).reason,'done');
});
