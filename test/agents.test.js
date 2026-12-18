'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {desktop,binding} = require('../tools/agent-hooks');
const {setPaused,syncAgents} = require('../lib/agents');
const {Metrics} = require('../lib/metrics');
const {Transcripts} = require('../lib/recovery');

function write(file, value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));
}
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'TinyScreen 接入 '));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const local=path.join(home,'AppData/Local');
  const root=path.join(local,'Programs/TinyScreen/engine');
  const folder=path.join(local,'TinyScreen');
  const env={LOCALAPPDATA:local,PATH:''};
  for (const agent of ['codex','antigravity']) {
    const file=agent+'-hooks.json';
    const template=read(path.join(__dirname,'../examples',file));
    write(path.join(root,'tools',file),JSON.stringify(template,(k,v)=>k==='command'?'@TinyScreen@':v));
  }
  return {home,root,local,folder,codex:path.join(home,'.codex/hooks.json'),
    agy:path.join(home,'.gemini/config/hooks.json'),
    plugin:path.join(home,'.gemini/config/plugins/tinyscreen-glance/hooks.json'),
    run:(action='inspect',agent)=>desktop({action,agent},{root,home,folder,env})};
}

test('inspection is read only and connect fills missing events without duplicating hooks', t=>{
  const {run,local,codex,root,folder}=fixture(t);
  assert.deepEqual(run().codex,{cli:false,app:false,paused:false,hook:'absent',owned:false});
  assert.ok(!fs.existsSync(codex) && !fs.existsSync(folder));
  write(path.join(local,'Programs/OpenAI/Codex/bin/codex.exe'),'');
  write(path.join(local,'agy/bin/agy.exe'),'');
  write(path.join(local,'Programs/Antigravity/Antigravity.exe'),'');
  assert.equal(run().codex.cli,true);
  assert.ok(run().antigravity.app && run().antigravity.cli);
  const foreign={type:'command',command:'other-tool'};
  const config={metadata:'keep',hooks:{Stop:[{hooks:[foreign]}]}};
  write(codex,config);
  assert.equal(run('connect','codex').codex.hook,'ready');
  const full=read(codex);
  assert.equal(Object.keys(full.hooks).length,4);
  assert.equal(full.hooks.Stop[1].hooks[0].command,binding(root,'codex'));
  assert.equal(full.hooks.Stop[1].hooks[0].async,true);
  const partial=structuredClone(full);
  delete partial.hooks.PreToolUse;
  write(codex,partial);
  assert.equal(run().codex.hook,'partial');
  run('connect','codex');
  run('connect','codex');
  assert.deepEqual(read(codex),full);
  assert.equal(run('disconnect','codex').codex.paused,true);
  assert.deepEqual(read(codex),config);
  assert.equal(run('connect','codex').codex.paused,false);
  assert.deepEqual(read(codex),full);
});

test('Antigravity handles existing plugin and global hooks without crossing client boundaries',t=>{
  const {run,plugin,agy,codex}=fixture(t);
  run('connect','codex');
  const before=fs.readFileSync(codex,'utf8');
  run('connect','antigravity');
  const section='tinyscreen-glance';
  const combined=read(agy)[section];
  write(plugin,{[section]:{Stop:combined.Stop}});
  write(agy,{other:{},[section]:{PreInvocation:combined.PreInvocation}});
  assert.equal(run().antigravity.hook,'partial');
  assert.equal(run('connect','antigravity').antigravity.hook,'ready');
  assert.equal(Object.keys(read(plugin)[section]).length,3);
  assert.equal(Object.keys(read(agy)[section]).length,1);
  const result=run('disconnect','antigravity');
  assert.deepEqual(read(plugin),{});
  assert.deepEqual(read(agy),{other:{}});
  assert.equal(result.antigravity.paused,true);
  assert.equal(result.codex.paused,false);
  assert.equal(fs.readFileSync(codex,'utf8'),before);
});

test('malformed or externally managed hooks are preserved and do not block the other client',t=>{
  const {run,codex}=fixture(t);
  write(codex,'broken');
  assert.equal(run().codex.hook,'invalid');
  assert.throws(()=>run('connect','codex'));
  assert.equal(run('connect','antigravity').antigravity.hook,'ready');
  assert.equal(fs.readFileSync(codex,'utf8'),'broken');
  const existing={hooks:{Stop:[{hooks:[{type:'command',command:'node old/notify_glance.js'}]}]}};
  write(codex,existing);
  assert.equal(run().codex.hook,'external');
  assert.throws(()=>run('connect','codex'));
  assert.throws(()=>run('disconnect','../unsafe'));
  assert.throws(()=>run('other','codex'));
  assert.deepEqual(read(codex),existing);
});

test('disconnect stops recovery and quota polling for that client while retaining preferences',t=>{
  const {folder,home}=fixture(t);
  const sessions={entries:new Map([['1',{agent:'codex'}],['2',{agent:'antigravity'}]])};
  const logs=new Transcripts(sessions,home);
  const metrics=new Metrics();
  const now=Date.now(),calls=[];
  const config={pages:[{id:'agy',enabled:true},{id:'codex',enabled:true}]};
  const event=at=>({timestamp:new Date(at).toISOString(),type:'event_msg',payload:{type:'token_count'}});
  logs.onQuota=()=>calls.push('log');
  logs.cursors.set('example',{agent:'codex'});
  metrics.refreshCodex=()=>calls.push('codex');
  metrics.refreshAgy=()=>calls.push('agy');
  metrics.cache.codex={at:now,windows:[{pct:50}]};
  setPaused(folder,'codex',true);
  assert.ok(syncAgents(folder,sessions,logs,metrics,now));
  assert.deepEqual([...sessions.entries.keys()],['2']);
  assert.ok(sessions.dirty && !logs.cursors.size);
  assert.equal(metrics.pages(config).codex,null);
  metrics.tick(config,true);
  logs.consume({agent:'codex'},event(now),now);
  assert.deepEqual(calls,['agy']);
  setPaused(folder,'codex',false);
  setPaused(folder,'antigravity',true);
  syncAgents(folder,sessions,logs,metrics,now+100);
  logs.consume({agent:'codex'},event(now),now+200);
  logs.consume({agent:'codex'},event(now+200),now+200);
  metrics.tick(config,true);
  assert.deepEqual(calls,['agy','log','codex']);
  assert.ok(metrics.pages(config).codex && config.pages.every(p=>p.enabled));
});

test('a pending quota response cannot replace saved data after disconnect',async()=>{
  const metrics=new Metrics();
  const pending=[
    metrics.refreshCodex(Date.now()+1800001,async()=>({primary:{used_percent:50,window_minutes:300}})),
    metrics.refreshAgy(Date.now(),async()=>JSON.stringify({command:{data:{groups:[
      {name:'Gemini',buckets:[{window:'weekly',remaining_fraction:1}]}
    ]}}}))
  ];
  metrics.paused.add('codex');
  metrics.paused.add('antigravity');
  await Promise.all(pending);
  assert.deepEqual(metrics.cache,{});
  assert.deepEqual(metrics.errors,{});
  assert.equal(metrics.busy.size,0);
});

test('quota status distinguishes stale, loading, failed, current and expired data',()=>{
  const metrics=new Metrics();
  const now=Date.now();
  metrics.cache.codex={at:now,windows:[{pct:60,reset:now+1000}]};
  metrics.cache.agy=[{name:'Gemini',at:now-1801000,windows:[{pct:70}]}];
  const status=at=>metrics.quotaStatus(metrics.pages({},at),at);
  assert.equal(status(now).codex.mode,'ready');
  assert.equal(status(now).antigravity.mode,'cached');
  assert.equal(status(now+1000).codex.mode,'empty');
  metrics.busy.add('agy');
  assert.equal(status(now).antigravity.mode,'loading');
  metrics.busy.clear();
  metrics.errors.agy='error';
  assert.deepEqual(status(now).antigravity,{mode:'error',at:now-1801000});
});
