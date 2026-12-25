'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const WebSocket=require('ws');
const link=require('../lib/screen-link');
const {Dashboard}=require('../lib/dashboard');

function board(){
  const ws={readyState:1,device:true,v3:true,paired:true,info:{ip:'192.168.1.5'},
    _socket:{remoteAddress:'192.168.1.5'},pings:0,ping(){this.pings++},terminate(){this.readyState=3}};
  link.heard(ws,0);
  return ws;
}

test('stale screen changes state after 11 seconds, two unanswered probes precede termination',()=>{
  const ws=board();
  for(let now=1000;now<=16000;now+=1000){
    link.probe(ws,now);
    assert.equal(link.connection([ws],0,now).linkState,now<11000?'push':now<16000?'unstable':'offline');
  }
  assert.ok(ws.pings>=2);
  assert.equal(ws.closeSource,'no-response');
  assert.equal(link.connection([ws],16000,18000).linkState,'poll');
  assert.equal(link.connection([ws],16000,22000).linkState,'offline');
});

test('pong proves transport, a new report restores display health, OTA is exempt',()=>{
  const ws=board(),msg={rssi:-60,gap:325,up:1000,heap:20000,maxLoopMs:20,channel:6};
  link.acceptLink(ws,msg,1000);
  link.heard(ws,12000);
  link.probe(ws,13000);
  assert.equal(ws.info.link.heap,20000);
  assert.equal(link.stale(ws,13000),true);
  link.acceptLink(ws,{...msg,gap:null},13000);
  assert.equal(ws.info.link.at,1000);
  link.acceptLink(ws,{...msg,up:14000},14000);
  assert.equal(link.stale(ws,14001),false);
  ws.otaAck=()=>{};
  for(let i=15;i<120;i++)link.probe(ws,i*1000);
  assert.equal(link.connection([ws],0,119000).linkState,'push');
  assert.equal(ws.pings,0);
  assert.equal(ws.readyState,1);
});

test('reconnect retires only a matching paired socket and leaves OTA and other screens alone',()=>{
  const [old,other,ota,fresh]=[board(),board(),board(),board()];
  other._socket.remoteAddress='192.168.1.6';
  ota.otaAck=()=>{};
  const clients=[old,other,ota,fresh];
  fresh.paired=false;
  link.replacePrevious(clients,fresh);
  assert.equal(old.readyState,1);
  fresh.paired=true;
  link.replacePrevious(clients,fresh);
  assert.deepEqual(clients.map(s=>s.readyState),[3,1,1,1]);
});

test('congestion coalesces work and resynchronizes with one complete current page',()=>{
  const d=new Dashboard(),sent=[],ws={readyState:1,send:m=>sent.push(m),bufferedAmount:0};
  d.hello(ws,{pulse:1,regions:1,scenes:1,infoRow:1});
  const work=task=>d.status({state:'working',agent:'codex',task,startedAt:100});
  d.push(ws,work('first'),true,1000);
  assert.equal(ws.statusAt,1000);
  sent.length=0;
  ws.bufferedAmount=18000;
  d.push(ws,work('obsolete'),true,3000);
  ws.bufferedAmount=6000;
  d.tickSlides([ws],()=>work('obsolete'),10000);
  d.push(ws,work('obsolete'),true,11000);
  assert.equal(sent.length,0);
  ws.bufferedAmount=0;
  d.push(ws,work('current'),false,12000);
  assert.equal(JSON.parse(sent[0]).data.task,'current');
  assert.equal(JSON.parse(sent[0]).data.picture,true);
  assert.equal(sent[1][1],1);
  assert.equal(ws.statusAt,12000);
});

test('loopback MG01 receives idle refresh, detects HTTP fallback and reconnects with latest data',async t=>{
  const {server,updateStatus}=require('../server');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const root='127.0.0.1:'+server.address().port;
  const clients=[];
  t.after(()=>{for(const c of clients)c.terminate();server.close();server.closeAllConnections()});
  const state=async()=> (await fetch('http://'+root+'/manage/state')).json();
  await fetch('http://'+root+'/api/status',{headers:{'X-TinyScreen-Mode':'poll'}});
  assert.equal((await state()).linkState,'poll');
  async function connect(){
    const c=new WebSocket('ws://'+root+'/mg01');
    clients.push(c);
    await once(c,'message',{signal:AbortSignal.timeout(2000)});
    c.send(JSON.stringify({type:'hello',v:3,pulse:1,regions:1}));
    return c;
  }
  async function status(c){
    for(;;){
      const [buf,binary]=await once(c,'message',{signal:AbortSignal.timeout(4100)});
      if(!binary)return JSON.parse(buf).data;
    }
  }
  updateStatus({state:'working',agent:'codex',task:'first'});
  const c=await connect();
  assert.equal((await status(c)).picture,true);
  assert.equal((await state()).linkState,'push');
  assert.equal((await status(c)).picture,false);
  c.terminate();
  await once(c,'close');
  updateStatus({state:'your_turn',reason:'approval',agent:'codex',task:'latest'});
  const fresh=await status(await connect());
  assert.equal(fresh.task,'latest');
  assert.equal(fresh.picture,true);
});
