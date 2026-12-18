'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PassThrough}=require('node:stream');
const {EventEmitter}=require('node:events');
const {Metrics}=require('../lib/metrics');
const {readCodexUsage}=require('../lib/codex-usage');
const half=1800000,limits={primary:{used_percent:12,window_minutes:10080}};
test('quota client only initializes and reads the Codex bucket',async()=>{
 const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){}});
 const calls=[];
 child.stdin.on('data',data=>{
   const msg=JSON.parse(data);
   calls.push(msg.method);
   const result=msg.id===1?{}:{rateLimitsByLimitId:{codex:{primary:{usedPercent:12,windowDurationMins:10080,resetsAt:123}}}};
   if(msg.id)setImmediate(()=>child.stdout.write(JSON.stringify({id:msg.id,result})+'\n'));
 });
 const value=await readCodexUsage(()=>child);
 assert.deepEqual(calls,['initialize','initialized','account/rateLimits/read']);
 assert.equal(value.primary.used_percent,12);
 assert.equal(value.primary.resets_at,123);
});
test('only enabled and online screens trigger quota refresh',()=>{
 const m=new Metrics();let n=0;
 m.refreshCodex=()=>n++;
 const config={pages:[{id:'codex',enabled:true}]};
 m.tick(config,false);
 m.tick({pages:[]},true);
 assert.equal(n,0);
 m.tick(config,true);
 assert.equal(n,1);
});
test('30 minute threshold, single flight, fresh log wins and retry persists',async()=>{
 const m=new Metrics();let n=0;
 const read=async()=>{n++;return limits};
 m.capture(limits,1);
 await m.refreshCodex(half,read);
 assert.equal(n,0);
 await Promise.all([m.refreshCodex(half+1,read),m.refreshCodex(half+1,read)]);
 assert.equal(n,1);
 assert.equal(m.cache.codex.at,half+1);
 const pending=m.refreshCodex(2*half+1,read);
 m.capture(limits,2*half+2);
 await pending;
 assert.equal(m.cache.codex.at,2*half+2);
 let now=3*half+2;
 const fail=async()=>{throw Error()};
 for(const factor of [2,4,8,8]){
   await m.refreshCodex(now,fail);
   assert.equal(m.cache.codexRetry.at,now+factor*half);
   now+=factor*half;
   await m.refreshCodex(now-1,read);
   assert.equal(n,2);
 }
 m.capture(limits,now);
 assert.equal(m.cache.codexRetry,undefined);
});
