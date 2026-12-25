'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
process.env.DONE_AUTO_CLEAR_MS = '300';
const { server } = require('../server');

let base;
before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

async function hook(agent, payload) {
  const child = spawn(process.execPath, [require.resolve('../notify_glance.js'), '--' + agent + '-hook'], {
    env: { ...process.env, GLANCE_URL: base }
  });
  child.stdin.end(JSON.stringify(payload));
  const [code] = await once(child, 'close');
  assert.equal(code, 0);
}
async function poll() {
  const response = await fetch(base + '/api/status');
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.ok(Number.isInteger(body.clockSecond) && body.clockSecond>=0 && body.clockSecond<60);
  assert.match(response.headers.get('x-tinyscreen-clock'), /^\d\d:\d\d$/);
  const token = response.headers.get('x-tinyscreen-version');
  assert.ok(token);
  return { ...body.status, token };
}
function clear(token) {
  return fetch(base + '/api/reset', { method: 'POST', headers: { 'X-TinyScreen-Version': token } });
}

test('real hooks, stale clear protection and done timeout', async () => {
  assert.equal((await poll()).state, 'idle');
  await hook('codex', { hook_event_name: 'UserPromptSubmit', prompt: '重构登录鉴权' });
  const working = await poll();
  assert.equal(working.task, '重构登录鉴权');
  assert.equal(working.state, 'working');
  assert.equal((await clear(working.token)).status, 409);
  await hook('antigravity', { hookEventName: 'PreToolUse', toolCall: { name: 'ask_question' } });
  const approval = await poll();
  assert.equal(approval.agent, 'antigravity');
  assert.equal(approval.state, 'your_turn');
  assert.equal(approval.reason, 'approval');
  await hook('codex', { hook_event_name: 'Stop', error: '测试失败' });
  assert.equal((await clear(approval.token)).status, 409);
  const error = await poll();
  assert.equal(error.state, 'error');
  assert.equal((await clear(error.token)).status, 200);
  assert.equal((await poll()).state, 'idle');
  await hook('codex', { hook_event_name: 'Stop' });
  assert.equal((await poll()).reason, 'done');
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal((await poll()).state, 'idle');
});

test('screen WebSocket pushes async questions, rejects stale resets and resyncs on reconnect', async t => {
  const connect = () => new WebSocket(base.replace('http:','ws:') + '/mg01');
  const next = async socket => JSON.parse((await once(socket,'message', {signal:AbortSignal.timeout(3000)}))[0]);
  const ws = connect();
  t.after(() => ws.terminate());
  const initial = await next(ws);
  assert.match(initial.clock,/^\d\d:\d\d$/);
  const pending = next(ws);
  const meta = {session_id:'test-ag',turn_id:'123'};
  await hook('codex',{...meta,hook_event_name:'PreToolUse',tool_name:'request_user_input_async',tool_use_id:'abc'});
  const alert = (await pending).data;
  assert.equal(alert.reason,'approval');
  assert.equal(alert.headline,'need input.');
  assert.equal(alert.version,(await poll()).token);
  ws.send(JSON.stringify({type:'reset',version:initial.data.version}));
  assert.equal((await next(ws)).data.version,alert.version);
  const other = connect();
  t.after(() => other.terminate());
  assert.equal((await next(other)).data.version,alert.version);
  const canceled = next(other);
  await hook('codex',{...meta,hook_event_name:'Interrupt'});
  assert.equal((await canceled).data.state,'idle');
});

test('settings are local, reject foreign writes and issue real PNG previews',async()=>{
  const request=(name,body,headers={})=>fetch(base+'/manage/'+name,{method:'POST',
    headers:{'Content-Type':'application/json','X-TinyScreen':'settings',...headers},body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/settings')).status,200);
  const {config,device}=await (await fetch(base+'/manage/state')).json();
  assert.equal(config.city,'北京');
  assert.equal(device,null);
  assert.equal((await request('config',config,{Origin:'https://example.org'})).status,403);
  assert.equal((await request('config',config,{'X-TinyScreen':''})).status,403);
  assert.equal((await request('config',{...config,warn:2})).status,400);
  assert.equal((await request('networks',{profiles:[]})).status,400);
  const img=await request('preview',{config,page:'clock'});
  assert.equal(img.headers.get('content-type'),'image/png');
  const bytes=Buffer.from(await img.arrayBuffer());
  assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[240,240]);
  const labels={...config.labels,choice:'选一个'};
  assert.equal((await request('config',{...config,labels})).status,200);
  await hook('codex',{hook_event_name:'PreToolUse',tool_name:'request_user_input_async',
    tool_input:{questions:[{options:['a','b']}]}});
  const status=await poll();
  assert.equal(status.headline,'选一个');
  assert.equal(status.kind,'choice');
  await clear(status.token);
  await request('config',config);
});

test('clock previews are drafts, saving applies each style and Pulse can be restored',async t=>{
  const state=async()=> (await fetch(base+'/manage/state')).json();
  const post=(route,data)=>fetch(base+'/manage/'+route,{method:'POST',
    headers:{'Content-Type':'application/json','X-TinyScreen':'settings'},body:JSON.stringify(data)});
  const {config,clockStyles}=await state();
  t.after(async()=>{await post('config',config);});
  assert.deepEqual(clockStyles.map(s=>s.id),['pulse','pulseLarge','pulseMono','retro','retroLarge','terminal']);
  let saved=config;
  for(const clockStyle of ['retro','retroLarge','retro','terminal','pulseMono','pulseLarge','pulse']){
    const draft={...config,clockStyle};
    const preview=await post('preview',{page:'clock',config:draft});
    assert.equal(preview.headers.get('content-type'),'image/png');
    const image=Buffer.from(await preview.arrayBuffer());
    assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],[240,240]);
    assert.deepEqual((await state()).config,saved);
    assert.equal((await post('config',draft)).status,200);
    assert.deepEqual((await state()).config,draft);
    if(['retroLarge','retro','pulseLarge'].includes(clockStyle)){
      const snapshot=await (await fetch(base+'/api/status',{headers:{'X-TinyScreen-Mode':'poll'}})).json();
      assert.equal(snapshot.status.theme,clockStyle);
      assert.equal(snapshot.status.stats,undefined);
      assert.equal((await poll()).theme,undefined);
    }
    saved=draft;
  }
  assert.equal((await post('config',{...config,clockStyle:'unknown'})).status,400);
  assert.deepEqual((await state()).config,config);
});

test('device opts into compressed idle frames and receives a live task immediately',async t=>{
  const ws=new WebSocket(base.replace('http:','ws:')+'/mg01');
  t.after(()=>ws.terminate());
  await once(ws,'message');
  const signal=AbortSignal.timeout(3000);
  let rows=0;
  const ready=new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason));
    ws.on('message',(b,binary)=>{
      if(!binary) return;
      if(b[0]!==84 || b[1]!==rows) return reject(Error('Invalid strip order'));
      rows+=b[2];
      if(rows===240) resolve();
    });
  });
  ws.send(JSON.stringify({type:'hello',v:3}));
  await ready;
  const result=new Promise(resolve=>{
    ws.on('message',(b,binary)=>{
      if(!binary && JSON.parse(b).data?.state==='working') resolve(JSON.parse(b).data);
    });
  });
  await hook('codex',{hook_event_name:'UserPromptSubmit',prompt:'开始工作'});
  const active=await Promise.race([result,once(signal,'abort').then(()=>{throw Error('Task timeout');})]);
  assert.equal(active.canvas,false);
  assert.equal(active.headline,'working.');
  await hook('codex',{hook_event_name:'Interrupt'});
});

test('local flasher serves resources and matching metadata even before a build', async () => {
  require('../tools/firmware').metadata();
  for (const resource of ['', 'tools/install-button.js', 'preview.png', 'address.json']) {
    const response = await fetch(base + '/flash/' + resource);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  const manifest = await (await fetch(base + '/flash/manifest.json')).json();
  const [build] = manifest.builds;
  assert.equal(build.chipFamily, 'ESP8266');
  assert.equal(build.parts[0].offset, 0);
});

test('built ESP8266 image matches the atlas and eboot CRC', {skip: !fs.existsSync(path.join(__dirname,'../public/flash/TinyScreen-MG01.bin'))}, async () => {
  const response = await fetch(base + '/flash/TinyScreen-MG01.bin');
  const bin = Buffer.from(await response.arrayBuffer());
  assert.equal(bin[0], 0xe9);
  assert.equal(bin.readUInt32LE(4112), bin.length);
  const [build]=(await (await fetch(base+'/flash/manifest.json')).json()).builds;
  const atlas=fs.readFileSync(path.join(__dirname, '../firmware/src/atlas.bin'));
  const resource=build.parts[1];
  assert.equal(resource.offset,0x140000);
  const font=Buffer.from(await (await fetch(base+'/flash/'+resource.path)).arrayBuffer());
  assert.equal(font.length,19714*20);
  const start=atlas.indexOf(font);
  assert.ok(start>0 && !bin.includes(font));
  assert.ok(bin.includes(Buffer.concat([atlas.subarray(0,start),atlas.subarray(start+font.length)])));
  assert.ok(bin.length<0x100000 && resource.offset+font.length<=0x200000);
  const expected = bin.readUInt32LE(4116);
  bin.fill(0, 4112, 4120);
  let crc = 0xffffffff;
  for (const byte of bin) {
    crc ^= byte << 24;
    for (let i = 0; i < 8; i++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  assert.equal(crc >>> 0, expected);
});

test('local access settings require same-origin management and no state is broadcast to foreign origins',async()=>{
  const s=await fetch(base+'/manage/access').then(r=>r.json());
  assert.equal(s.ip,'');
  assert.equal(s.code,undefined);
  assert.deepEqual((await fetch(base+'/flash/address.json').then(r=>r.json())).addresses,[]);
  assert.deepEqual((await fetch(base+'/manage/state').then(r=>r.json())).addresses,[]);
  assert.equal((await fetch(base+'/manage/access',{method:'POST'})).status,403);
  const denied=await fetch(base+'/api/status',{headers:{Origin:'https://example.invalid'}});
  assert.equal(denied.status,403);
  assert.equal(denied.headers.get('access-control-allow-origin'),null);
  assert.equal((await fetch(base+'/api/reset',{method:'POST'})).status,409);
  assert.equal((await fetch(base+'/api/status',{method:'POST',body:'not JSON'})).status,403);
  const socket=new WebSocket(base.replace('http:','ws:'),{origin:'https://example.invalid'});
  const [error]=await once(socket,'error',{signal:AbortSignal.timeout(3000)});
  assert.match(error.message,/403/);
});
