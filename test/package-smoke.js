'use strict';
// This file is copied outside the checkout and run by the extracted node.exe.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const engine = path.dirname(process.execPath);
const data = path.join(process.env.LOCALAPPDATA,'TinyScreen');
const exec = (script,input) => execFileSync(process.execPath,[path.join(engine,script)], {
  cwd:engine, input:JSON.stringify(input), encoding:'utf8', windowsHide:true
});
const offline = request => JSON.parse(exec('tools/desktop-settings.js',request));
async function smoke() {
  assert.equal(process.execPath,path.join(__dirname,'New PC','engine','node.exe'));
  for(const file of ['project.txt','engine/.runtime','engine/firmware/private','engine/.env','engine/firmware/.pio'])
    assert.ok(!fs.existsSync(path.resolve(engine, '..', file)),file);
  for(const file of ['lib/dashboard.js','lib/settings-preview.wasm','firmware/src/atlas.bin','notify_glance.js','Node-LICENSE.txt','LICENSE','THIRD-PARTY-NOTICES.md','firmware/licenses/WebSockets.txt','tools/Start-TinyScreen.ps1',
    'tools/Install-TinyScreen.ps1','node_modules/@napi-rs/canvas-win32-x64-msvc/icudtl.dat'])
    assert.ok(fs.existsSync(path.join(engine,file)),file);
  const defaults = offline({action:'state'});
  assert.deepEqual(defaults.config, defaults.defaults);
  const {update,desktop} = require(path.join(engine,'tools/agent-hooks.js'));
  const context={root:engine,home:path.join(__dirname,'Profile'),folder:data,env:process.env};
  for (const agent of ['codex','antigravity']) {
    assert.equal(desktop({action:'inspect'},context)[agent].hook,'absent');
    assert.equal(desktop({action:'connect',agent},context)[agent].hook,'ready');
    assert.equal(desktop({action:'disconnect',agent},context)[agent].paused,true);
    const file=path.join(__dirname,agent+'-test.json');
    assert.equal(update(file,agent,{root:engine,add:false}),false);
    assert.equal(update(file,agent,{root:engine,add:true}),true);
    assert.equal(update(file,agent,{root:engine,add:true}),false);
    const hooks=fs.readFileSync(file,'utf8');
    assert.ok(hooks.includes('/engine/node.exe') && hooks.includes('/engine/notify_glance.js'));
    assert.ok(!hooks.includes('/path/to/'));
    assert.equal(update(file,agent,{root:engine,remove:true}),true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{});
  }
  const config = {...defaults.config, brightness: 42, city:'杭州'};
  for (const slide of config.pages) slide.enabled = slide.id === 'clock';
  // Save without touching the default service port of the machine doing the build.
  const {edit} = require(path.join(engine,'tools/desktop-settings.js'));
  edit(data,{action:'config',config});
  assert.deepEqual(offline({action:'state'}).config,config);
  assert.ok(fs.existsSync(path.join(data,'settings.json')));
  const server = spawn(process.execPath, [path.join(engine,'server.js')], {cwd:engine, windowsHide:true,
    env:{...process.env,HOST:'127.0.0.1',PORT:'28765'},stdio:['ignore','ignore','inherit']});
  const base='http://127.0.0.1:28765';
  const stop=once(server,'exit');
  try {
    for(let i=0;i<60;i++){
      assert.equal(server.exitCode,null);
      const health=await fetch(base+'/health').then(r=>r.json()).catch(()=>null);
      if(health?.pid===server.pid) break;
      await sleep(150);
    }
    assert.equal((await (await fetch(base+'/health')).json()).pid,server.pid);
    for (const route of ['/','/settings','/access.html','/manage/access','/flash/','/flash/tools/install-button.js','/flash/TinyScreen-MG01.bin','/flash/TinyScreen-CJK.bin']) {
      const res=await fetch(base+route);
      assert.ok(res.ok,route);
      assert.ok((await res.arrayBuffer()).byteLength>100);
    }
    const state = await (await fetch(base+'/manage/state')).json();
    assert.equal(state.service.entry,path.join(engine,'server.js'));
    assert.equal(state.quotas.codex.mode,'empty');
    assert.equal(state.quotas.antigravity.mode,'empty');
    assert.deepEqual(state.config,config);
    const post=(route,body)=>fetch(base+'/manage/'+route,{method:'POST',body:JSON.stringify(body),
      headers:{'Content-Type':'application/json','X-TinyScreen':'settings'}});
    for(const theme of state.clockStyles) {
      const res=await post('preview',{config:{...config,clockStyle:theme.id},page:'clock'});
      assert.equal(res.status,200);
      assert.equal(Buffer.from(await res.arrayBuffer()).readUInt32BE(16),240);
    }
    // Exercise the packaged hook, service and scheduler without querying an account.
    const agent='antigravity';
    desktop({action:'connect',agent},context);
    const enabled=structuredClone(config);
    enabled.pages.find(p=>p.id==='agy').enabled=true;
    assert.ok((await post('config',enabled)).ok);
    const start=Date.now();
    const reply=execFileSync(process.execPath,[path.join(engine,'notify_glance.js'),'--antigravity-hook','--url',base],{
      cwd:engine,encoding:'utf8',windowsHide:true,
      input:JSON.stringify({conversationId:'fixture',hookEventName:'Stop',terminationReason:'NO_TOOL_CALL'})
    });
    assert.equal(JSON.parse(reply).decision,'allow');
    const saved=path.join(data,'metrics.json');
    for(let i=0;i<30 && !fs.existsSync(saved);i++) await sleep(100);
    const metrics=JSON.parse(fs.readFileSync(saved,'utf8'));
    assert.ok(metrics.agyDue>=start+30000 && metrics.agyDue<=Date.now()+30000);
    assert.equal(metrics.agyRetry,undefined);
    assert.equal(metrics.agy,undefined);
    desktop({action:'disconnect',agent},context);
    console.log('Antigravity Stop scheduled a refresh without querying while offline.');
    assert.ok((await post('config',{...config,brightness:43})).ok);
    assert.equal(offline({action:'state'}).config.brightness,43);
    console.log('Clean install, bundled service, flasher, all themes and settings passed:',process.version);
  } finally {
    if(server.exitCode===null) server.kill();
    await stop;
  }
}
smoke().catch(e=>{ console.error(e); process.exitCode=1; });
