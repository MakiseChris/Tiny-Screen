'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Metrics,agyQuota}=require('../lib/metrics');
const {readWindowsReply}=require('../lib/agy-usage');

const minute=60000, start=Date.UTC(2026,11,17);
const config={pages:[{id:'agy',enabled:true}]};
const result=JSON.stringify({command:{name:'usage',data:{groups:[
  {name:'Gemini Models',buckets:[
    {window:'5h',remaining_fraction:0,reset_time:new Date(start+300*minute).toISOString()},
    {window:'weekly',remaining_fraction:0.6}
  ]},
  {name:'Claude and GPT models',buckets:[{window:'5h',remaining_fraction:1,reset_time:'0001-01-01T00:00:00Z'}]}
]}}});
function folder(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'TinyScreen-usage-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('Windows: transient lock and cleanup failure do not discard successful quota data',async t=>{
  const dir=folder(t);
  const m=new Metrics(dir);
  let reads=0,cleanups=0;
  const lock=Object.assign(Error('busy'),{code:'EBUSY'});
  const io={
    stat:async()=>({size:result.length}),
    readFile:async()=>{ if (++reads===1) throw lock; return result; },
    rm:async()=>{cleanups++;throw lock;}
  };
  await m.refreshAgy(start,()=>readWindowsReply(dir,async()=>{},1024,io));
  assert.equal(reads,2);
  assert.equal(cleanups,1);
  assert.equal(new Metrics(dir).cache.agy[0].at,start);
  assert.equal(m.cache.agyRetry,undefined);
  assert.equal(m.quotaStatus(m.pages(config,start),start).antigravity.mode,'ready');
});

test('Windows: only an explicit successful usage response survives a failed CLI shutdown',async t=>{
  const dir=folder(t);
  const exit=Error('exit');
  const run=async()=>{throw exit;};
  const body=JSON.parse(result);
  let output=JSON.stringify({...body,status:'SUCCESS'});
  const io={stat:async()=>({size:output.length}),readFile:async()=>output,rm:async()=>{}};
  const read=()=>readWindowsReply(dir,run,1024,io);
  assert.equal(await read(),output);
  for(const invalid of ['','{',result,JSON.stringify({...body,status:'ERROR'}),
    '{"status":"SUCCESS","command":{"name":"other","data":{"groups":[]}}}']) {
    output=invalid;
    await assert.rejects(read,exit);
  }
});

test('agy usage preserves zero, ignores unavailable limits and handles unstarted reset clocks',()=>{
  const data=JSON.parse(result);
  data.command.data.groups[0].buckets.push(
    {window:'weekly'}, {window:'5h',remaining_fraction:1,disabled:true},
    {window:'weekly',remaining_fraction:1,reset_time:new Date(start).toISOString()});
  const groups=agyQuota(data,start);
  assert.deepEqual(groups[0].windows,[
    {label:'5H',pct:0,reset:start+300*minute},{label:'WEEK',pct:60,reset:0}
  ]);
  assert.deepEqual(groups[1].windows,[{label:'5H',pct:100,reset:0}]);
});

test('only online paired screens with an enabled Antigravity page can start a query',()=>{
  const m=new Metrics();
  let n=0;
  m.refreshAgy=()=>n++;
  m.noteAgyStop(start);
  m.tick(config,false);
  m.tick({pages:[{id:'agy',enabled:false}]},true);
  m.paused.add('antigravity');
  m.tick(config,true);
  assert.equal(n,0);
  m.paused.clear();
  m.tick(config,true);
  assert.equal(n,1);
});

test('cold start, cached restart, 30 minute idle refresh and both model groups',async t=>{
  const dir=folder(t);
  let n=0;
  const read=async()=>{n++;return result;};
  await new Metrics(dir).refreshAgy(start,read);
  const m=new Metrics(dir);
  const now=start+29*minute;
  await m.refreshAgy(now,read);
  assert.equal(n,1);
  const sources=m.pages(config,now);
  assert.equal(sources.agy.secondary[0].pct,100);
  assert.equal(m.quotaStatus(sources,now).antigravity.mode,'ready');
  await m.refreshAgy(start+30*minute,read);
  assert.equal(n,2);
  assert.equal(m.cache.agy[0].at,start+30*minute);
});

test('Stop waits for a quiet 30s, survives restart, and cannot bypass the five minute minimum',async t=>{
  const dir=folder(t),m=new Metrics(dir);
  let n=0;
  const read=async()=>{n++;return result;};
  await m.refreshAgy(start,read);
  m.noteAgyStop(start+6*minute);
  m.noteAgyStop(start+6*minute+15000);
  m.tick(config,false);
  const restarted=new Metrics(dir);
  const due=start+6*minute+45000;
  await restarted.refreshAgy(due-1,read);
  assert.equal(n,1);
  await restarted.refreshAgy(due,read);
  assert.equal(n,2);
  assert.equal(restarted.cache.agyDue,undefined);
  restarted.noteAgyStop(due+1000);
  await restarted.refreshAgy(due+5*minute-1,read);
  assert.equal(n,2);
  await restarted.refreshAgy(due+5*minute,read);
  assert.equal(n,3);
});

test('a continuous stream of short tasks cannot postpone a refresh indefinitely',async()=>{
  const m=new Metrics();
  let n=0;
  const read=async()=>{n++;return result;};
  for(let offset=0;offset<5*minute;offset+=10000) {
    m.noteAgyStop(start+offset);
    await m.refreshAgy(start+offset,read);
  }
  assert.equal(n,0);
  await m.refreshAgy(start+5*minute,read);
  assert.equal(n,1);
});

test('a second Stop during an in-flight request is kept without launching a parallel CLI',async()=>{
  const m=new Metrics();
  let n=0;
  const read=async()=>{n++;return result;};
  const pending=m.refreshAgy(start,read);
  m.noteAgyStop(start+1000);
  await m.refreshAgy(start+minute,read);
  await pending;
  assert.equal(n,1);
  await m.refreshAgy(start+5*minute,read);
  assert.equal(n,2);
  assert.equal(m.cache.agyDue,undefined);
});

test('backoff and good quota survive errors, more Stops and restarts, then reset on success',async t=>{
  const dir=folder(t);
  let m=new Metrics(dir), n=0;
  await m.refreshAgy(start,async()=>result);
  let now=start+30*minute;
  for(const wait of [5,10,20,40,60,60]) {
    await m.refreshAgy(now,async()=>{n++;return n%2?'bad json':'{"command":{"data":{"groups":[]}}}';});
    const due=now+wait*minute;
    m=new Metrics(dir);
    assert.equal(m.cache.agyRetry.at,due);
    assert.equal(m.cache.agy[0].at,start);
    assert.equal(m.quotaStatus(m.pages(config,now),now).antigravity.mode,'error');
    m.noteAgyStop(now+100);
    await m.refreshAgy(due-1,async()=>{n++;return result;});
    assert.equal(m.cache.agy[0].at,start);
    now=due;
  }
  assert.equal(n,6);
  await m.refreshAgy(now,async()=>result);
  assert.equal(m.cache.agyRetry,undefined);
  assert.equal(m.cache.agyDue,undefined);
  assert.equal(m.quotaStatus(m.pages(config,now),now).antigravity.mode,'ready');
});

test('a reset hides expired data and requests a new reading after the minimum interval',async()=>{
  const m=new Metrics();
  const previous=JSON.parse(result);
  previous.command.data.groups[0].buckets[0].reset_time=new Date(start+minute).toISOString();
  await m.refreshAgy(start,async()=>JSON.stringify(previous));
  assert.equal(m.pages(config,start+minute).agy.windows.length,1);
  await m.refreshAgy(start+minute,async()=>result);
  assert.equal(m.cache.agy[0].at,start);
  await m.refreshAgy(start+5*minute,async()=>result);
  assert.equal(m.pages(config,start+5*minute).agy.windows.length,2);
});
