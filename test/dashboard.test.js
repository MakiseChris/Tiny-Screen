'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {Dashboard,defaults,settings,light,networks,seal}=require('../lib/dashboard');
const {Metrics,codexQuota,agyQuota}=require('../lib/metrics');
const {render,strips,fadeFrame}=require('../lib/screen');

test('offline weather follows the configured city and weather switch',()=>{
  const d=new Dashboard();
  d.config=structuredClone(defaults);
  assert.equal(d.config.city,'北京');
  assert.equal(settings({...d.config,city:undefined}).city,'北京');
  assert.equal(settings({...d.config,city:'上海'}).city,'上海');
  assert.equal(require('../lib/scene-test').sequence(1000).find(s=>s.page.id==='weather').page.data.city,'北京');
  assert.equal(d.clockWeather(1000),false);
  d.config.pages.find(p=>p.id==='weather').enabled=true;
  assert.deepEqual(d.clockWeather(1000),{city:'北京',lat:39.9042,lon:116.4074});
  d.config.city='上海';
  assert.equal(d.clockWeather(1000),false);
  d.metrics.cache.weather={city:'上海',lat:31.2,lon:121.5,temp:7,code:2,at:1000};
  assert.deepEqual(d.clockWeather(91000),{city:'上海',lat:31.2,lon:121.5,temp:7,code:2,age:90});
  d.config.pages.find(p=>p.id==='weather').enabled=false;
  assert.equal(d.clockWeather(91000),false);
});

test('default forecast uses the same Beijing coordinates as the offline clock',async t=>{
  const {forecast}=require('../lib/metrics');
  const request=t.mock.method(globalThis,'fetch',async url=>{
    const u=new URL(url);
    assert.equal(u.hostname,'api.open-meteo.com');
    assert.equal(u.searchParams.get('latitude'),'39.9042');
    assert.equal(u.searchParams.get('longitude'),'116.4074');
    return {ok:true,json:async()=>({current:{temperature_2m:12,weather_code:0},
      daily:{temperature_2m_max:[17],temperature_2m_min:[6],precipitation_probability_max:[0]}})};
  });
  for(const city of [defaults.city,'北京市','Beijing']){
    assert.equal((await forecast(city)).city,city);
  }
  assert.equal(request.mock.callCount(),3);
});

test('settings validate limits, order and night hours across midnight',()=>{
  const copy=structuredClone(defaults);
  copy.pages.reverse();
  assert.deepEqual(settings(copy),copy);
  assert.deepEqual([23,0,6,7,22].map(h=>light(copy,h)),[20,20,20,100,100]);
  assert.throws(()=>settings({...copy,danger:30}));
  assert.throws(()=>settings({...copy,pages:[]}));
  assert.throws(()=>settings({...copy,pages:copy.pages.map(p=>({...p,enabled:false}))}));
  copy.pages[1].seconds=0;
  assert.throws(()=>settings(copy));
});

test('network order, server validation, blank password retention and authenticated control frames',()=>{
  const known=[{ssid:'home',server:'192.168.1.20'}];
  const office={ssid:'office',key:'example-secret',server:'10.0.0.8:8766'};
  const profiles=networks([office,...known],known);
  assert.deepEqual(profiles,[office,{ssid:'home',key:'',server:'192.168.1.20:8765'}]);
  assert.throws(()=>networks(known,[]));
  assert.throws(()=>networks([office,office],known));
  assert.throws(()=>networks(Array.from({length:6},(_,i)=>({...office,ssid:String(i)})),known));
  for (const server of ['127.0.0.1','http://10.0.0.1','224.1.0.1','192.168.0.8:65536','10.0.0.1:12:4'])
    assert.throws(()=>networks([{...office,server}],known));
  const key=crypto.randomBytes(32),packet=seal(key,'abc',{profiles});
  assert.equal(packet[0],78);
  assert.equal(packet.includes(office.key),false);
  const read=challenge=>{
    const d=crypto.createDecipheriv('chacha20-poly1305',key,packet.subarray(1,13),{authTagLength:16});
    d.setAuthTag(packet.subarray(13,29));
    d.setAAD(Buffer.from(challenge));
    return JSON.parse(Buffer.concat([d.update(packet.subarray(29)),d.final()]));
  };
  assert.deepEqual(read('abc'),{profiles});
  assert.throws(()=>read('def'));
  packet[30]^=1;
  assert.throws(()=>read('abc'));
});

test('only reported quota windows are shown and expired windows are dropped',()=>{
  const m=new Metrics();
  const weekly={primary:{used_percent:12,window_minutes:10080,resets_at:50}};
  assert.equal(codexQuota({...weekly,limit_id:'other'},1),null);
  m.capture(weekly,2000);
  m.capture({primary:{used_percent:50,window_minutes:300}},1000);
  assert.deepEqual(m.pages(defaults,5000).codex.windows,[{label:'WEEK',pct:88,reset:50000}]);
  assert.equal(m.pages(defaults,50000).codex,null);
  const groups=agyQuota({command:{data:{groups:[{name:'Claude and GPT models',buckets:[
    {window:'weekly',remaining_fraction:0.23},{window:'5h',remaining_fraction:1}
  ]}]}}},1000);
  assert.equal(groups[0].name,'Claude / GPT');
  assert.deepEqual(groups[0].windows.map(w=>w.pct),[23,100]);
});

test('idle rotation skips missing sources, combines both model groups on one page, resets after work',()=>{
  const d=new Dashboard();
  d.metrics.cache.agy=['Claude / GPT','Gemini'].map(name=>({name,windows:[{pct:97,label:'5H'}],at:1}));
  assert.equal(d.current(0).id,'clock');
  assert.equal(d.current(14999).id,'clock');
  assert.equal(d.current(15000).data.name,'Gemini');
  assert.equal(d.current(15000).data.secondary[0].pct,97);
  assert.equal(d.current(23000).id,'clock');
  d.metrics.cache.agy.pop();
  assert.equal(d.metrics.pages(defaults).agy,null);
  const messages=[],ws={send:m=>messages.push(m)};
  const idle=d.status({state:'idle'});
  d.push(ws,idle,true,24000);
  assert.equal(messages.length,31);
  assert.equal(JSON.parse(messages[0]).data.canvas,true);
  messages.length=0;
  d.push(ws,d.status({state:'working'}),true,24100);
  assert.equal(messages.length,1);
  assert.equal(JSON.parse(messages[0]).data.canvas,false);
  d.push(ws,idle,true,24200);
  assert.equal(ws.page,'clock');
  assert.equal(messages.length,32);
});

function unpack(frame) {
  assert.equal(frame[0],0x46);
  assert.ok(frame.length<=15*1024);
  const runs=[];
  for(let i=766;i<frame.length;) {
    const code=frame[i++];
    const start=code===255?i:1+code*3;
    runs.push(frame.subarray(start,start+3));
    if(code===255) i+=3;
  }
  return Buffer.concat(runs);
}

test('a full network chart fits one frame and oversized content falls back to strips',()=>{
  const chart={up:345554,down:12344386,trend:Array(48).fill(100000)};
  const parts=strips(render('network',chart,defaults));
  assert.deepEqual(unpack(fadeFrame(parts)),Buffer.concat(parts.map(p=>p.subarray(3))));
  const noise=Buffer.alloc(3+3*5000);
  for(let i=0;i<5000;i++) noise.writeUIntLE(i*256+1,3+i*3,3);
  assert.equal(fadeFrame([noise]),null);
});

test('fade is negotiated and sends a complete frame only between distinct idle pages',()=>{
  for (const fade of [undefined,'rle1']) {
    const d=new Dashboard(),messages=[],ws={send:m=>messages.push(m)};
    d.hello(ws,{fade});
    const push=(now,state='idle',prompt='')=>{
      messages.length=0;
      d.push(ws,d.status({state,prompt,reason:prompt?'approval':''}),true,now);
      return messages.filter(Buffer.isBuffer);
    };
    const plain=parts=>assert.ok(parts.every(p=>p[0]===0x54));
    d.metrics.cache.agy=[{name:'Gemini',windows:[{pct:97,label:'5H'}],at:1}];
    plain(push(0));
    const tick=push(1000);
    assert.ok(tick.length>0 && tick.length<30);
    plain(tick);
    const next=push(15000);
    assert.equal(next.length,fade?1:30);
    if (fade) assert.deepEqual(unpack(next[0]),Buffer.concat(ws.last.parts.map(p=>p.subarray(3))));
    else plain(next);
    plain(ws.last.parts);
    assert.equal(push(16000).length,0);
    plain(push(16100,'your_turn','choice'));
    plain(push(16200));
    assert.equal(push(16300,'working').length,0);
    plain(push(16400));
  }
});

test('every RGB565 strip decodes exactly, with no overlap into the live timer and ticker',()=>{
  for(const hero of [false,true]) {
    const canvas=render(hero?'hero':'clock',{kind:'choice',headline:'choose one.'},defaults);
    const src=canvas.getContext('2d').getImageData(0,0,240,240).data;
    let y=hero?38:0;
    for(const b of strips(canvas,hero)) {
      assert.equal(b[0],84);
      assert.equal(b[1],y);
      assert.ok(b.length<6000);
      let i=y*960;
      for(let j=3;j<b.length;j+=3) {
        const color=b.readUInt16LE(j+1);
        for(let n=0;n<b[j];n++,i+=4)
          assert.equal(color,((src[i]&248)<<8)|((src[i+1]&252)<<3)|(src[i+2]>>3));
      }
      y+=b[2];
      assert.equal(i,y*960);
    }
    assert.equal(y,hero?190:240);
  }
});
