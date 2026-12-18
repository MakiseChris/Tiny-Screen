'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {EventEmitter}=require('node:events');
const {transfer,inspect}=require('../lib/ota');

test('OTA uses authenticated ordered chunks including the last partial block',async()=>{
  const key=crypto.randomBytes(32), image=crypto.randomBytes(8210);
  const digest=crypto.createHash('md5').update(image).digest('hex');
  const ws=new EventEmitter(),frames=[],progress=[];
  ws.challenge='session';
  ws.send=frame=>frames.push(frame);
  const done=transfer(ws,key,image,digest,p=>progress.push(p));
  function read(){
    assert.equal(frames.length,1);
    const frame=frames.shift();
    assert.equal(frame[0],0x55);
    const cipher=crypto.createDecipheriv('chacha20-poly1305',key,frame.subarray(1,13));
    cipher.setAAD(Buffer.from('ota:session'));
    cipher.setAuthTag(frame.subarray(13,29));
    return Buffer.concat([cipher.update(frame.subarray(29)),cipher.final()]);
  }
  const header=read();
  assert.equal(header.readUInt32LE(),image.length);
  assert.equal(header.subarray(4).toString(),digest);
  for(let offset=0;offset<image.length;offset+=4096){
    ws.otaAck(offset);
    const chunk=read();
    assert.equal(chunk.readUInt32LE(),offset);
    assert.deepEqual(chunk.subarray(4),image.subarray(offset,offset+4096));
  }
  ws.otaAck(image.length);
  await done;
  assert.equal(progress.at(-1),100);
  assert.equal(ws.listenerCount('close'),0);
});

test('OTA rejects generic images and stops on disconnect or wrong offset',async()=>{
  const key=crypto.randomBytes(32);
  const image=Buffer.alloc(8192);
  image[0]=0xe9;
  image.writeUInt32LE(image.length,4112);
  const file=require('node:path').join(__dirname,'../public/flash/TinyScreen-MG01.bin');
  const fs=require('node:fs');
  if(fs.existsSync(file))assert.throws(()=>inspect(fs.readFileSync(file),key));
  assert.throws(()=>inspect(image,key));
  for(const fail of [ws=>ws.emit('close'),ws=>ws.otaAck(42)]){
    const ws=Object.assign(new EventEmitter(),{send(){},challenge:'abc'});
    const done=transfer(ws,key,image,'0'.repeat(32),()=>{});
    fail(ws);
    await assert.rejects(done);
    assert.equal(ws.otaAck,undefined);
  }
});
