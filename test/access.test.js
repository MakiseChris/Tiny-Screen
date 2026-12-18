'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {viewer,summary,sameHost,privateIP} = require('../lib/access');
const {generate} = require('../tools/pairing');
const {paused,syncAgents,setPaused} = require('../lib/agents');

test('browser and MG01 require an enabled, matching LAN access code before the first packet',()=>{
  const config={ip:'192.168.1.8',code:crypto.randomBytes(12).toString('hex')};
  const req={socket:{remoteAddress:'192.168.1.3',localAddress:config.ip,localPort:8765},
    headers:{host:config.ip+':8765'}};
  assert.equal(viewer(req,null),false);
  assert.equal(viewer(req,config),false);
  req.headers['x-tinyscreen-view']=config.code;
  assert.equal(viewer(req,config),true);
  assert.equal(viewer(req,{...config,ip:'192.168.1.9'}),false);
  delete req.headers['x-tinyscreen-view'];
  req.headers.origin='http://'+req.headers.host;
  req.headers['sec-websocket-protocol']='ts.'+config.code;
  assert.equal(viewer(req,config),true);
  assert.equal(viewer(req,{...config,code:crypto.randomBytes(12).toString('hex')}),false);
  req.headers.origin='https://other.invalid';
  assert.equal(viewer(req,config),false);
  for(const ip of ['127.0.0.1','172.15.1.2','172.32.1.2','8.8.8.8','0.0.0.0','10.bad'])
    assert.equal(privateIP(ip),false);
});
test('loopback uses an explicit host, rejects foreign origins and redacts remote summaries',()=>{
  const req={socket:{remoteAddress:'::ffff:127.0.0.1'},headers:{host:'localhost:8765'}};
  assert.equal(viewer(req,null),true);
  req.headers.host='invalid.example';
  assert.equal(sameHost(req),false);
  const s={state:'working',task:'private line',version:'v1'};
  assert.deepEqual(summary(s,true,false),{...s,task:''});
  assert.equal(summary(s,false,false),s);
  assert.equal(summary(s,true,true),s);
});
test('local pairing uses matching unique key material, refuses overwrites and has no Wi-Fi presets',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tinyscreen-key-'));
  t.after(()=>fs.rmSync(temp,{force:true,recursive:true}));
  const keys=['one','two'].map(name=>{
    const dir=path.join(temp,name);
    generate(dir);
    const bytes=fs.readFileSync(path.join(dir,'control.key'));
    assert.throws(()=>generate(dir));
    assert.equal(bytes.length,32);
    const header=fs.readFileSync(path.join(dir,'control.h'),'utf8');
    assert.deepEqual(Buffer.from(header.match(/0x[0-9a-f]{2}/g).map(Number)),bytes);
    assert.equal(fs.existsSync(path.join(dir,'network.h')),false);
    return bytes;
  });
  assert.notDeepEqual(keys[0],keys[1]);
});
test('first-install opt-outs pause both recovery and metrics before discovery',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tinyscreen-consent-'));
  t.after(()=>fs.rmSync(temp,{force:true,recursive:true}));
  const ids=['codex','antigravity'];
  const calls=[],metrics={paused:new Set()};
  for(const id of ids)setPaused(temp,id,true);
  syncAgents(temp,{entries:new Map()},{setPaused:(id,off)=>calls.push([id,off])},metrics);
  assert.ok(ids.every(id=>paused(temp,id) && metrics.paused.has(id)));
  assert.deepEqual(calls,ids.map(id=>[id,true]));
});

test('sharing advertises only the enabled adapter and invalidates old viewers on rotation',async t=>{
  // Exercise the state changes without ever opening a real LAN port.
  const {EventEmitter}=require('node:events');
  const http=require('node:http');
  const {access}=require('../lib/access');
  const ip='192.168.1.55', port=9876;
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ts-access-'));
  t.after(()=>fs.rmSync(folder,{force:true,recursive:true}));
  const server=Object.assign(new EventEmitter(),{address:()=>({port})});
  const clients=new Set();
  const routes={};
  const app={
    use(fn){routes.filter=fn;},
    get(name,fn){routes.read=fn;},
    post(name,fn){routes.write=fn;},
  };
  let listening, closed=0;
  t.mock.method(http,'createServer',()=>Object.assign(new EventEmitter(),{
    listen(p,host,cb){listening={p,host};cb();},
    close(){closed++;},closeAllConnections(){},
  }));
  const share=access({app,server,wss:{clients,close(){}},folder,
    addresses:()=>[{address:'10.0.0.10'},{address:ip}]});
  share.mount();
  const read=()=>{
    let data;
    routes.read({},{json(obj){data=obj;}});
    return data;
  };
  const change=async(action,details=false)=>{
    let ok=false;
    await routes.write({body:{action,ip,details}},{json(obj){ok=obj.ok;}});
    assert.equal(ok,true);
  };
  const allowed=(method,path,code)=>{
    let status;
    routes.filter({method,path,headers:{host:ip+':'+port,'x-tinyscreen-view':code},
      socket:{remoteAddress:'192.168.1.4',localAddress:ip,localPort:port}},
      {set(){},sendStatus(v){status=v;}},()=>{status=200;});
    return status;
  };
  assert.deepEqual(share.active(),[]);
  await change('enable');
  assert.deepEqual(listening,{p:port,host:ip});
  assert.deepEqual(share.active(),[ip+':'+port]);
  const original=read();
  assert.ok(original.qr.length>0 && original.url.endsWith('#view='+original.code));
  assert.equal(share.project({task:'hidden'},true).task,'');
  assert.equal(allowed('GET','/api/status',original.code),200);
  assert.equal(allowed('GET','/api/status',''),403);
  assert.equal(allowed('GET','/manage/access',original.code),403);
  assert.equal(allowed('POST','/api/status',original.code),403);
  assert.equal(allowed('POST','/api/reset',original.code),200);
  let disconnected=false;
  clients.add({remote:true,terminate(){disconnected=true;clients.delete(this);}});
  await change('rotate',true);
  assert.equal(disconnected,true);
  assert.notEqual(read().code,original.code);
  assert.equal(allowed('GET','/api/status',original.code),403);
  assert.equal(share.project({task:'visible'},true).task,'visible');
  await change('disable');
  assert.equal(read().code,undefined);
  assert.deepEqual(share.active(),[]);
  assert.equal(closed,2);
  assert.equal(fs.existsSync(path.join(folder,'viewer.json')),false);
  server.emit('close');
});
