'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Dashboard}=require('../lib/dashboard');
const {sequence}=require('../lib/scene-test');
const {pushLocal}=require('../lib/local-display');

test('local panels receive only bounded JSON snapshots for every scene and rotation',()=>{
  const d=new Dashboard(),now=Date.now(),sent=[];
  const ws={readyState:1,bufferedAmount:0,send:p=>{
    assert.equal(typeof p,'string');
    assert.ok(Buffer.byteLength(p)<=4096);
    assert.doesNotMatch(p,/"(canvas|picture|motion|slideId|pixels|frame|scene)":/);
    const doc=JSON.parse(p);
    assert.equal(doc.local,1);
    sent.push(doc.data);
  }};
  d.hello(ws,{v:3,local:1,scenes:1});
  const cases=sequence(now);
  for(const {status,page} of cases)pushLocal(d,ws,d.status(status),75,true,now,page);
  assert.equal(sent.length,cases.length);
  d.available=()=>cases.slice(0,5).map(({page})=>({...page,seconds:5}));
  const idle=d.status({state:'idle'});
  d.push(ws,idle,true,now);
  assert.deepEqual(sent.at(-1).pages.map(p=>p.id),['clock','codex','agy','weather','network']);
  d.push(ws,idle,false,now+20);
  d.tickSlides([ws],()=>idle,now+80);
  assert.equal(sent.length,cases.length+1);
  d.available=()=>[];
  d.push(ws,idle,true,now);
  assert.equal(sent.at(-1).pages[0].id,'clock');
  d.push(ws,d.status({state:'working',agent:'codex',task:'任务'.repeat(400)}),true,now);
  assert.equal(sent.at(-1).task.length,300);
  assert.ok(sent.at(-1).stats);
  d.config={...d.config,clockStyle:'retroLarge'};
  d.push(ws,idle,true,now);
  assert.equal(sent.at(-1).theme,'retro');
  d.config={...d.config,clockStyle:'pulseLarge'};
  d.push(ws,idle,true,now);
  assert.equal(sent.at(-1).theme,'pulse');
  assert.equal(sent.at(-1).stacked,false);
  d.hello(ws,{v:3,local:1,scenes:1,retroLarge:1,pulseLarge:1});
  for(const theme of ['pulseLarge','pulse','retroLarge','retro','terminal']){
    d.config={...d.config,clockStyle:theme};
    d.push(ws,idle,false,now);
    assert.equal(sent.at(-1).theme,theme);
    assert.equal(sent.at(-1).stacked,!['pulse','pulseLarge'].includes(theme));
    assert.ok(Number.isInteger(sent.at(-1).zone));
    for(const {status,page} of cases){
      pushLocal(d,ws,d.status(status),75,true,now,page,theme);
      assert.equal(sent.at(-1).theme,theme);
    }
  }
});
