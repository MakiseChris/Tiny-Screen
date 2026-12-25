'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Dashboard, defaults } = require('../lib/dashboard');
const { edit } = require('../tools/desktop-settings');
const { binding, update } = require('../tools/agent-hooks');
const { locations } = require('../lib/paths');
const { settingsPreview } = require('../lib/settings-preview');
const { createCanvas,loadImage } = require('@napi-rs/canvas');

test('firmware previews follow the selected theme, draft text and local LCD animation',async()=>{
  const now=95000; // Start at the neutral pose, independent of local time zone.
  const draft={...defaults,clockStyle:'retro'};
  const snap=(page,config=draft,time=now)=>settingsPreview(config,page,null,time);
  const working=snap('working');
  const ctx=createCanvas(240,240).getContext('2d');
  ctx.drawImage(await loadImage(working),0,0);
  // Compensated LCD paper, viewfinder bracket and a filled quota segment.
  const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
  assert.deepEqual(pixel(32,62),[16,32,8,255]);
  assert.deepEqual(pixel(84,197),pixel(32,62));
  assert.deepEqual(pixel(39,63),[132,174,74,255]);
  assert.ok(!working.equals(snap('working',draft,now+960)));
  assert.ok(!working.equals(snap('working',{...draft,labels:{...draft.labels,working:'处理中'}})));
  for(const clockStyle of ['pulse','pulseLarge','pulseMono','terminal','retro','retroLarge']){
    for(const page of [...draft.pages.map(p=>p.id),...Object.keys(draft.labels)]){
      const png=snap(page,{...draft,clockStyle});
      assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[240,240]);
    }
  }
  assert.ok(working.equals(snap('working')));
  for(const page of [...draft.pages.map(p=>p.id),...Object.keys(draft.labels)]){
    const original=snap(page);
    assert.ok(!original.equals(snap(page,{...draft,clockStyle:'retroLarge'})),page);
    assert.ok(original.equals(snap(page)),page);
  }
  assert.ok(!snap('clock',defaults).equals(snap('clock',{...defaults,clockStyle:'pulseMono'})));
  const large={...defaults,clockStyle:'pulseLarge'};
  for(const page of ['working','input','clock','weather','network','codex','agy','done','error']){
    const original=snap(page,defaults);
    assert.ok(!original.equals(snap(page,large)),page);
    assert.ok(original.equals(snap(page,defaults)),page);
  }
  assert.ok(!snap('working',large).equals(snap('working',large,now+500)));
  const network=down=>settingsPreview(draft,'network',{down,up:0,trend:[down]},now);
  assert.ok(!network(0).equals(network(123456)));
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinyscreen-display-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('bundled runtime keeps settings, pairing and private OTA outside the versioned files', t => {
  const dir = fixture(t);
  const local = path.join(dir, 'Local Data');
  const engine = path.join(dir, 'engine');
  fs.mkdirSync(engine);
  assert.equal(locations(engine,local).runtime,path.join(engine,'.runtime'));
  fs.writeFileSync(path.join(engine,'node.exe'),'');
  const data = path.join(local,'TinyScreen');
  assert.deepEqual(locations(engine,local),{
    runtime:data,key:path.join(data,'control.key'),firmware:path.join(data,'firmware.bin')
  });
});

for (const agent of ['codex','antigravity']) {
  test('upgrade only migrates known '+agent+' TinyScreen commands and leaves other tools intact', t => {
    const dir = fixture(t);
    const file = path.join(dir,'hooks.json');
    const root = path.join(dir,'New PC','engine');
    const previous = path.join(dir,'Workspace');
    const old = 'node "' + path.join(previous,'notify_glance.js').replaceAll('\\','/') + '" --'+agent+'-hook';
    const section = agent === 'codex' ? 'hooks' : 'tinyscreen-glance';
    const other = {type:'command',command:'node another.js'};
    const config = {unrelated:true,[section]:{Stop:[{hooks:[other,{type:'command',command:old,timeout:5}]}]}};
    fs.writeFileSync(file,JSON.stringify(config));
    assert.equal(update(file,agent,{root,previous:'other project'}),false);
    assert.equal(update(file,agent,{root,previous}),true);
    assert.equal(update(file,agent,{root,previous}),false);
    const read = () => JSON.parse(fs.readFileSync(file,'utf8'));
    assert.equal(read()[section].Stop[0].hooks[1].command,binding(root,agent));
    assert.equal(update(file,agent,{root,remove:true}),true);
    assert.deepEqual(read(),{unrelated:true,[section]:{Stop:[{hooks:[other]}]}});
  });
}

test('offline settings round trip through the same file as the service, without starting collectors', t => {
  const dir = fixture(t);
  const {config, clockStyles} = edit(dir, {action:'state'});
  assert.deepEqual(config, defaults);
  const draft = structuredClone(config);
  draft.pages.reverse();
  draft.pages[0].seconds = 37;
  draft.labels.choice = '请选一个';
  draft.city = '苏州';
  draft.brightness = 42;
  draft.dim = 8;
  draft.night = false;
  draft.warn = 25;
  draft.danger = 12;
  for (const style of clockStyles) {
    draft.clockStyle = style.id;
    for (const page of ['clock','choice']) {
      const {png} = edit(dir, { action:'preview', config:draft, page });
      const bytes = Buffer.from(png, 'base64');
      assert.equal(bytes.readUInt32BE(16), 240);
      assert.equal(bytes.readUInt32BE(20), 240);
    }
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  edit(dir, {action:'config', config:draft});
  const live = new Dashboard(dir);
  assert.deepEqual(live.config, draft);
  live.saveConfig(defaults);
  assert.deepEqual(edit(dir, {action:'state'}).config, defaults);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
});

test('offline editor rejects invalid saves and never exposes device actions', t => {
  const dir = fixture(t);
  edit(dir, {action:'config', config:defaults});
  for (const action of ['ota','networks','stop','start']) {
    assert.throws(() => edit(dir, {action}));
  }
  assert.throws(() => edit(dir, {action:'config', config:{...defaults, dim:0}}));
  assert.throws(() => edit(dir, {action:'preview', config:defaults, page:'nope'}));
  assert.deepEqual(edit(dir, {action:'state'}).config, defaults);
});
