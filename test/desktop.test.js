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
