'use strict';
const crypto=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs');
const net=require('node:net');
const {labels,render,strips,fadeFrame,rgb565,regionFrame}=require('./screen');
const {clockStyles,clockStyleIds,renderStacked}=require('./clocks');
const {Metrics}=require('./metrics');
const {defaultCity,defaultLocation}=require('./weather-default');
const pulse=require('./pulse');
const {renderSplit}=require('./split');
const {workInfo,readings}=require('./work');
const {themed,renderTheme,transition:themeTransition}=require('./themes');
const {dotPaths,paintMovingDots,movingDots,drawLabel}=require('./dots');
const {createCanvas}=require('@napi-rs/canvas');
const {sequence,stressSequence}=require('./scene-test');
const ota=require('./ota');
const link=require('./screen-link');
const {pushLocal}=require('./local-display');
const {settingsPreview}=require('./settings-preview');
const files=require('./paths');

const defaults={
  pages:['clock','codex','agy','network','weather','quiet'].map(id=>({id,enabled:id!=='quiet' && id!=='weather',seconds:id==='clock'?15:8})),
  clockStyle:'pulse',city:defaultCity,brightness:100,night:true,from:23,to:7,dim:20,warn:20,danger:10,labels
};
function check(ok,message='无效设置') { if(!ok) throw Error(message); }
function settings(input) {
  const result={};
  const ids=new Set(defaults.pages.map(p=>p.id));
  check(Array.isArray(input?.pages));
  result.pages=input.pages.map(({id,seconds,enabled})=>{
    check(ids.delete(id) && typeof enabled==='boolean');
    check(Number.isInteger(seconds) && seconds>=3 && seconds<=120,'每页停留时间为 3 至 120 秒');
    return {id,seconds,enabled};
  });
  check(!ids.size && result.pages.some(p=>p.enabled),'请至少开启一页');
  for(const [name,min,max,title] of [['brightness',5,100,'日间亮度'],['dim',5,100,'夜间亮度'],
    ['from',0,23,'夜间开始时间'],['to',0,23,'夜间结束时间'],['danger',1,99,'红色阈值'],['warn',2,100,'橙色阈值']]) {
    check(Number.isInteger(input[name]) && input[name]>=min && input[name]<=max,title+'应为 '+min+' 至 '+max+' 的整数');
    result[name]=input[name];
  }
  check(input.danger<input.warn,'红色阈值应小于橙色阈值');
  result.night=!!input.night;
  check(!result.night || result.from!==result.to,'夜间开始和结束时间不能相同');
  result.clockStyle=input.clockStyle??defaults.clockStyle;
  if(result.clockStyle==='aurora')result.clockStyle=defaults.clockStyle;
  if(result.clockStyle==='dots')result.clockStyle='pulseMono';
  check(clockStyleIds.has(result.clockStyle),'无效时钟样式');
  result.city=String(input.city??defaultCity).trim();
  check(result.city.length<=32 && (!result.pages.find(p=>p.id==='weather').enabled || result.city),'请填写天气城市');
  result.labels={};
  for (const key of Object.keys(labels)) {
    const value=String(input.labels?.[key]||'').trim();
    check(value && value.length<=20,'状态文案需要 1 至 20 个字符');
    result.labels[key]=value;
  }
  return result;
}
function light(config,hour) {
  const {night,from,to,brightness,dim}=config;
  const active=from<to ? hour>=from && hour<to : hour>=from || hour<to;
  return night && active ? Math.min(dim,brightness) : brightness;
}
function networks(input,stored) {
  check(Array.isArray(input) && input.length>=1 && input.length<=5,'可保存 1 至 5 组 Wi-Fi');
  const used=new Set();
  return input.map(({ssid,key='',server})=>{
    check(typeof ssid==='string' && ssid.trim() && Buffer.byteLength(ssid)<=32 && !ssid.includes('\0'),'Wi-Fi 名称限 32 字节');
    check(!used.has(ssid),'Wi-Fi 名称重复');
    used.add(ssid);
    check(typeof key==='string' && !key.includes('\0') &&
      ((!key && stored.some(p=>p.ssid===ssid)) || (Buffer.byteLength(key)>=8 && Buffer.byteLength(key)<=63) ||
        /^[a-f0-9]{64}$/i.test(key)),'新网络请输入 8 至 63 字节密码');
    const [ip,port='8765',extra]=String(server).trim().split(':');
    const first=Number(ip.split('.')[0]);
    check(net.isIPv4(ip) && first>0 && first<224 && first!==127 && extra===undefined &&
      /^\d{1,5}$/.test(port) && +port>0 && +port<=65535,'请输入有效的电脑 IPv4 和端口');
    return {ssid,key,server:ip+':'+Number(port)};
  });
}
function seal(key,challenge,data) {
  const nonce=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('chacha20-poly1305',key,nonce,{authTagLength:16});
  cipher.setAAD(Buffer.from(challenge));
  const bytes=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
  return Buffer.concat([Buffer.from([0x4e]),nonce,cipher.getAuthTag(),bytes]);
}
function sendNetworks(ws,key,profiles) {
  check(!ws.ack && !ws.otaAck,'设备正在更新，请稍后重试');
  const id=crypto.randomBytes(16).toString('hex');
  const bytes=seal(key,ws.challenge,{id,profiles});
  return new Promise((resolve,reject)=>{
    function done(ok) {
      clearTimeout(timer);
      ws.off('close',closed);
      ws.ack=null;
      if (ok) { ws.paired=false; resolve(); }
      else reject(Error('设备没有确认写入，请检查连接后重试'));
    }
    const closed=()=>done(false);
    const timer=setTimeout(closed,8000);
    ws.once('close',closed);
    ws.ack=msg=>{ if(msg.id===id) done(msg.ok===true); };
    ws.send(bytes);
  });
}
function scenePacket(previous,packet){
  const prev=regionFrame(previous,null);
  if(!prev || !packet || prev.length+packet.length+3>15*1024)return null;
  return Buffer.concat([Buffer.from([0x53,prev.length&255,prev.length>>8]),prev,packet]);
}
function themePair(previous,target){
  const packet=regionFrame(target,null);
  if(!packet)return null;
  // Only the fading source may lose color precision. Keep the destination
  // exact so later region updates always build on the correct pixels.
  let pair=scenePacket(previous,packet);
  for(const mask of [0xef7d,0xe71c,0xc610]){
    if(pair)break;
    pair=scenePacket(previous.map(c=>c&mask),packet);
  }
  return pair;
}
// Shape each caption once on the host, including custom CJK text. Crop the
// transparent margins and send four coverage levels, not one bitmap per frame.
function dotCaption(c,label){
  const {top,bottom,mode,color}=label;
  c.clearRect(0,0,240,240);
  drawLabel(c,label);
  const data=c.getImageData(20,top,200,bottom-top).data;
  let left=200,right=0,first=bottom,last=-1;
  for(let i=0;i<data.length/4;i++){
    if(data[4*i+3]<43)continue;
    const x=i%200,y=(i/200)|0;
    left=Math.min(left,x);right=Math.max(right,x);
    first=Math.min(first,y);last=Math.max(last,y);
  }
  if(last<0)return null;
  const w=right-left+1,h=last-first+1,mask=Buffer.alloc(7+Math.ceil(w*h/4));
  mask.set([20+left,top+first,w,h,4*mode+color,top,bottom]);
  for(let i=0;i<w*h;i++){
    const index=(first+Math.floor(i/w))*200+left+i%w;
    mask[7+(i>>2)]|=Math.round(data[4*index+3]/85)<<((i&3)*2);
  }
  return mask;
}
function dotPacket(paths,target){
  if(!paths.length||paths.length>240)return null;
  const packet=regionFrame(target,null);
  if(!packet)return null;
  const c=createCanvas(240,240).getContext('2d');
  const labels=paths.labels.map(label=>dotCaption(c,label)).filter(Boolean);
  // dot_motion.h accepts at most ten captions per transition.
  if(labels.length>10)return null;
  const header=Buffer.from([0x45,paths.length,...paths.flat(),labels.length]);
  const staged=Buffer.concat([header,...labels,packet]);
  return staged.length<=15*1024?staged:null;
}
class Dashboard {
  constructor(folder,sessions) {
    this.sessions=sessions;
    this.metrics=new Metrics(folder);
    this.config=defaults;
    if(folder) {
      this.file=path.join(folder,'settings.json');
      if(fs.existsSync(this.file)) {
        try { this.config=settings(JSON.parse(fs.readFileSync(this.file))); }
        catch(e) { console.warn('设置无效，使用默认值',e.message); }
      }
      const secret=files.key;
      if(fs.existsSync(secret)) this.key=fs.readFileSync(secret);
    }
  }
  status(s) {
    const kind=s.stale?'stale':s.reason==='approval'?s.prompt||'approval':s.reason||s.state;
    return {...s,kind,headline:this.config.labels[kind]||''};
  }
  clockWeather(now) {
    const w=this.metrics.cache.weather;
    if (!this.config.city || !this.config.pages.some(p=>p.id==='weather' && p.enabled)) return false;
    if (w?.city!==this.config.city || !Number.isFinite(w.lat) || !Number.isFinite(w.lon))
      return defaultLocation(this.config.city) || false;
    return {city:w.city,lat:w.lat,lon:w.lon,temp:w.temp,code:w.code,age:Math.max(0,Math.floor((now-w.at)/1000))};
  }
  available(now) {
    const sources=this.metrics.pages(this.config,now);
    const available=[];
    for(const page of this.config.pages) {
      const value=sources[page.id];
      if(!page.enabled || !value) continue;
      available.push({...page,data:value,key:page.id});
    }
    return available;
  }
  current(now) {
    const available=this.available(now);
    if (!available.length) return {id:'quiet',key:'quiet',data:true};
    let index=available.findIndex(p=>p.key===this.selected);
    if(index<0 || now>=this.until) {
      index=(index+1)%available.length;
      this.selected=available[index].key;
      this.until=now+available[index].seconds*1000;
    }
    return available[index];
  }
  hello(ws,msg) {
    ws.local=msg.local===1;
    ws.retroLarge=msg.retroLarge===1;
    ws.pulseLarge=msg.pulseLarge===1;
    ws.v3=true;
    ws.fade=msg.fade==='rle1';
    ws.regions=msg.regions===1;
    ws.pulse=ws.regions && msg.pulse===1;
    ws.nativeThemes=ws.pulse && msg.themes===1;
    ws.stackedClock=ws.pulse && msg.stackedClock===1;
    ws.themeFade=ws.nativeThemes && msg.themeFade===1;
    ws.dotMove=ws.nativeThemes && msg.dotMove===2;
    ws.scenes=ws.pulse && msg.scenes===1;
    ws.slideCache=ws.scenes && msg.slideCache===1;
    ws.stage=ws.slideCache && msg.stage===1;
    ws.performance=[];
    ws.pendingSlide=null;
    ws.infoRow=ws.pulse && msg.infoRow===1;
    ws.rotation=null;
    ws.frame=null;
    ws.last=null;
    ws.paired=false;
    if (!this.key || !/^[a-f0-9]{8,32}$/.test(msg.challenge)) return;
    const proof=crypto.createHmac('sha256',this.key).update('hello:'+msg.challenge).digest('hex');
    if(proof!==String(msg.proof).toLowerCase() || !Array.isArray(msg.profiles)) return;
    ws.challenge=msg.challenge;
    ws.info={active:String(msg.active),ip:String(msg.ip),profiles:msg.profiles.slice(0,5).map(p=>({ssid:String(p.ssid),server:String(p.server)}))};
    ws.paired=true;
    if(msg.ota===1){
      ws.info.firmware=msg.firmware;
      if(msg.local===1 && typeof msg.font==='boolean')ws.info.font=msg.font;
      if(Number.isInteger(msg.offlineAfterMs)) ws.info.lastOffline={
        afterMs:msg.offlineAfterMs,ntp:!!msg.offlineNtp,weather:!!msg.offlineWeather,
        fetched:!!msg.weatherFetched,http:msg.weatherHttp
      };
      const signature=crypto.createHmac('sha256',this.key).update('ota:'+msg.challenge+':'+msg.sketch).digest('hex');
      ws.sketch=signature===String(msg.otaProof).toLowerCase()?msg.sketch:null;
    }
  }
  prepareSlide(ws,page,at) {
    if(!ws.slideCache || !ws.last || ws.last.mode<2 || ws.last.mode>6 ||
       ws.last.id===page.id || ws.bufferedAmount>24000 || ws.otaAck)return;
    const s={state:'idle'},motion=pulse.instrument(page,s,this.config,at,ws.stackedClock);
    if(!(motion.mode>=2 && motion.mode<=6))return;
    const pixels=rgb565(pulse.template(page,s,motion,this.config,at));
    const packet=scenePacket(ws.last.pixels,regionFrame(pixels,null));
    if(!packet)return;
    const id=this.stagePacket(ws,packet,0x50);
    ws.pendingSlide={id,packet,ready:false};
  }
  stagePacket(ws,packet,type){
    const id=ws.slideSeq=(ws.slideSeq||0)%65535+1;
    for(let offset=0;offset<packet.length;offset+=1024){
      const header=Buffer.alloc(7);
      header[0]=type;
      header.writeUInt16LE(id,1);
      header.writeUInt16LE(packet.length,3);
      header.writeUInt16LE(offset,5);
      ws.send(Buffer.concat([header,packet.subarray(offset,offset+1024)]));
    }
    return id;
  }
  tickSlides(clients,getStatus,now=Date.now()){
    // Work strips use their own clock, independent of idle-page rotation.
    // A one-second sampler can otherwise miss a deadline by almost a second.
    for(const ws of clients){
      if(ws.local)continue;
      if(ws.resync || ws.bufferedAmount>12000)continue;
      if(ws.last?.stackedCanvas && ws.readyState===1 && !ws.otaAck){
        const state=ws.last;
        if(now<state.next)continue;
        const elapsed=now<state.firstBoundary?340:now%1000;
        state.next=now+(elapsed<280?40:100);
        renderStacked(state.stackedCanvas.getContext('2d'),new Date(now),false,elapsed/340);
        const pixels=rgb565(state.stackedCanvas);
        const delta=regionFrame(pixels,state.pixels);
        if(delta.length){ws.send(delta);state.pixels=pixels;}
        continue;
      }
      if(ws.last?.work && ws.readyState===1 && !ws.otaAck){
        const state=ws.last;
        if(now>=state.next){
          state.next=now+80;
          const pixels=rgb565(pulse.workFrame(state.work,now-state.since));
          const delta=regionFrame(pixels,state.pixels);
          if(delta?.length){ws.send(delta);state.pixels=pixels;}
        }
        continue;
      }
      if(ws.last?.theme && ws.readyState===1 && !ws.otaAck && !(ws.bufferedAmount>12000)){
        this.tickTheme(ws,now);
        continue;
      }
      if(ws.rotation?.due<=now && ws.readyState===1 && !ws.otaAck && !ws.stopTest){
        const s=getStatus();
        if(s.kind==='working' && s.state==='working')this.rotateInfo(ws,s,now);
      }
    }
    if(!this.selected || now<this.until-650)return;
    const due=now>=this.until;
    if(!due && this.preparedUntil===this.until)return;
    const targets=Array.from(clients).filter(ws=>ws.v3 && !ws.local && ws.readyState===1 && !ws.stopTest && !ws.otaAck);
    if(!targets.length)return;
    const s=getStatus();
    if(s.state!=='idle')return;
    if(due){
      for(const ws of targets)this.push(ws,s,false,now);
      return;
    }
    this.preparedUntil=this.until;
    const pages=this.available(this.until);
    const index=pages.findIndex(p=>p.key===this.selected);
    if(index<0 || pages.length<2)return;
    for(const ws of targets)this.prepareSlide(ws,pages[(index+1)%pages.length],this.until);
  }
  workInfo(s,now,since){
    const task=this.sessions?.panelTasks(now).find(t=>t.agent===s.agent) || s;
    const quota=this.metrics.workQuota(task,now);
    return workInfo(task,quota,now-since);
  }
  rotateInfo(ws,s,now) {
    const r=ws.rotation;
    const next=this.workInfo(s,now,r.since);
    r.due=now+next.remaining;
    // The board slides every new strip into view. Avoid reanimating identical
    // readings or sliding on each elapsed-second tick.
    const key=JSON.stringify([next.id,next.left,next.right]);
    if(key===r.key || (next.id===r.current && !r.waiting && now-r.sent<3000))return;
    const packet=pulse.infoRow(next.id,next.data,this.config);
    if(!r.packet?.equals(packet))ws.send(packet);
    Object.assign(r,{packet,key,current:next.id,sent:now,waiting:next.data.waiting});
  }
  pushSplit(ws,s,tasks,brightness,force,now){
    const style=({retroLarge:'retro',pulseLarge:'pulse'})[this.config.clockStyle]||this.config.clockStyle;
    const first=ws.last?.theme!=='split'||ws.last.style!==style;
    if(!first && !force && ws.bufferedAmount>12000)return true;
    const state=first?{theme:'split',style,mode:10,since:now,interval:themed(style)?200:100}:ws.last;
    state.tasks=tasks.map(t=>this.status(ws.project ? ws.project(t) : t));
    state.next=now+state.interval;
    const pixels=rgb565(renderSplit(style,state.tasks,now-state.since));
    const packet=regionFrame(pixels,state.pixels);
    if(!packet)return false;
    const data={...s,brightness,canvas:true,picture:first,motion:{mode:10,theme:true}};
    if(!ws.nativeThemes)data.state='idle';
    if(first&&ws.stage)data.slideId=this.stagePacket(ws,packet,0x51);
    ws.statusAt=now;
    ws.send(JSON.stringify({type:'status',clockWeather:this.clockWeather(now),
      clock:new Date(now).toTimeString().slice(0,5),clockSecond:new Date(now).getSeconds(),data}));
    if(!data.slideId&&packet.length)ws.send(packet);
    state.pixels=pixels;
    ws.last=state;ws.page='hero';ws.light=brightness;ws.canvas=true;
    ws.rotation=ws.pendingSlide=ws.frame=null;
    return true;
  }
  tickTheme(ws,now){
    const state=ws.last;
    if(now<state.fadeUntil)return;
    const age=now-state.since;
    let pixels;
    if(state.theme==='split'){
      if(now<state.next)return;
      state.next=now+state.interval;
      pixels=rgb565(renderSplit(state.style,state.tasks,age));
    }else if(state.from){
      const p=age/state.duration;
      if(state.paths&&p<1){
        const canvas=createCanvas(240,240);
        paintMovingDots(canvas.getContext('2d'),state.paths,p);
        pixels=rgb565(canvas);
        const labels=p<.5?state.sourceLabels:state.targetDots.labels;
        state.dots=movingDots(state.paths,p).filter(a=>a[2]>=.45)
          .map(([x,y,r,k,l,f])=>[x,y,Math.round(r*2)/2,f<.5?k:l]);
        state.dots.labels=labels;
      }else{
        pixels=themeTransition(state.from,state.target,state.theme==='terminal',p);
        if(state.paths){state.dots=state.targetDots;state.paths=state.targetDots=state.sourceLabels=null;}
      }
      if(p>=1)state.from=state.target=null;
    }else if(state.page.id==='hero' && now>=state.next){
      state.next=now+190;
      const canvas=renderTheme(state.theme,state.page,state.status,now,age,state.info);
      pixels=rgb565(canvas);
      state.dots=canvas.dots;
    }else return;
    const delta=regionFrame(pixels,state.pixels);
    if(delta?.length){ws.send(delta);state.pixels=pixels;}
  }
  pushTheme(ws,s,page,brightness,force,now,preview,theme=this.config.clockStyle){
    const hero=page.id==='hero',prev=ws.last;
    const id=hero?JSON.stringify([s.kind,s.agent,s.startedAt]):page.id;
    const changed=prev?.id!==id||prev.theme!==theme;
    if(!changed&&now<prev.fadeUntil)return true;
    const since=changed?now:prev.since;
    const status={...s,custom:s.headline!==labels[s.kind]?s.headline:''};
    let info;
    if(!preview&&hero&&s.kind==='working')info=this.workInfo(s,now,since);
    const key=JSON.stringify([id,page.data,hero&&[s.task,s.headline,s.elapsed,s.index,s.count],
      info?.left,info?.right,Math.floor(now/1000)]);
    if(!changed&&!force&&ws.frame===key&&ws.light===brightness)return true;
    const first=prev?.theme!==theme;
    const motion={mode:10,theme:true};
    // Older firmware always paints the Pulse ticker for a non-idle state.
    // Only its display envelope needs idle mode. Session tracking stays intact.
    const data={...s,brightness,canvas:true,picture:first,motion};
    if(!ws.nativeThemes)data.state='idle';
    const state=changed?{theme,id,mode:10,since,next:now+200,pixels:prev?.pixels}:prev;
    Object.assign(state,{page,status,info});
    let packet;
    if(changed||ws.frame!==key){
      const canvas=renderTheme(theme,page,status,now,now-since,info);
      const pixels=rgb565(canvas);
      const paths=!first&&changed&&theme==='dots'?dotPaths(prev.dots,canvas.dots):null;
      if(!first&&changed&&ws.stage){
        if(paths&&ws.dotMove)packet=dotPacket(paths,pixels);
        else if(!paths&&ws.themeFade)packet=themePair(prev.pixels,pixels);
      }
      if(packet){
        data.picture=true;
        if(paths)motion.dots=true;
        else motion.fade=theme==='retro'?1:2;
        state.dots=canvas.dots;
        state.pixels=pixels;
        // Allow the board to finish both halves before sending small live
        // patches. A different page (especially a prompt) can still preempt.
        state.fadeUntil=now+1500;
      }else if(!first&&(changed||state.from)){
        if(changed){
          state.from=prev.pixels;
          const urgent=['error','approval','input','choice'].includes(s.kind);
          state.duration=paths?(urgent?320:520):(urgent?240:360);
          state.paths=paths;
          state.dots=prev.dots;
          state.sourceLabels=prev.dots?.labels;
        }
        state.targetDots=canvas.dots;
        state.target=pixels;
      }else{
        packet=regionFrame(pixels,first?null:prev.pixels);
        if(!packet)return false;
        state.pixels=pixels;
        state.dots=canvas.dots;
      }
    }
    if(data.picture&&ws.stage)data.slideId=this.stagePacket(ws,packet,0x51);
    const date=new Date(now);
    ws.statusAt=now;
    ws.send(JSON.stringify({type:'status',clockWeather:this.clockWeather(now),clockSecond:date.getSeconds(),
      clock:date.toTimeString().slice(0,5),data}));
    if(!data.slideId&&packet?.length)ws.send(packet);
    ws.last=state;ws.frame=key;ws.light=brightness;ws.page=page.id;ws.canvas=true;
    ws.rotation=ws.pendingSlide=null;
    return true;
  }
  pushPulse(ws,s,brightness,force,now,preview) {
    const idle=s.state==='idle';
    if(idle && ws.bufferedAmount>24000) return;
    const page=preview || (idle?this.current(now):{id:'hero'});
    if(!idle&&!preview&&this.sessions){
      const tasks=this.sessions.panelTasks(now);
      if(tasks.length===2 && this.pushSplit(ws,s,tasks,brightness,force,now))return true;
    }
    if(this.config.clockStyle==='retroLarge')return this.pushTheme(ws,s,page,brightness,force,now,preview,'retro');
    if(themed(this.config.clockStyle))return this.pushTheme(ws,s,page,brightness,force,now,preview);
    if(ws.last?.theme)ws.last=ws.frame=null;
    const motion=pulse.instrument(page,s,this.config,now,ws.stackedClock);
    // Quiet suppresses the board's spectrum. Leave theme unset so its timer
    // and scrolling task footer continue to update independently.
    let work;
    if(ws.nativeThemes && page.id==='hero' && s.kind==='working'){
      const task=preview?s:this.sessions?.panelTasks(now).find(t=>t.agent===s.agent)||s;
      work=preview?pulse.sampleWork():{stats:readings(task),limit:this.metrics.workQuota(task,now)};
      motion.mode=10;
      motion.dot=0;
    }
    const id=idle?page.id:JSON.stringify([s.agent,s.kind,s.headline,s.startedAt]);
    const full=!ws.last || ws.last.id!==id || (id==='clock' && ws.last.style!==this.config.clockStyle);
    // Quiet mode leaves the whole clock to the server, including seconds.
    const customClock=id==='clock' && motion.mode===10;
    const hostStacked=customClock && this.config.clockStyle==='pulseMono';
    const key=JSON.stringify([id,id==='network'?[motion.du,motion.uu,motion.bars.length]:
      customClock?this.config.clockStyle:work?[work,this.config.warn,this.config.danger]:page.data,
      idle?(hostStacked?0:Math.floor(now/(customClock?1000:60000))):0]);
    let packet,pixels,base;
    const since=full?now:ws.last.since;
    if(full || ws.frame!==key){
      base=pulse.template(page,s,motion,this.config,now,false,work);
      pixels=rgb565(work?pulse.workFrame(base,now-since):base);
      packet=regionFrame(pixels,full?null:ws.last.pixels);
      if(!packet) return false;
    }
    const sample=JSON.stringify(motion);
    if(force || ws.light!==brightness || ws.sample!==sample || packet) {
      // Only page changes need the previous template. Its latest deltas are
      // already folded into ws.last.pixels, including network unit changes.
      let scene=false;
      const from=ws.last?.mode,to=motion.mode;
      const idleMode=m=>m>=2 && m<=6;
      const transition=(idleMode(from) && (idleMode(to)||to===1)) ||
        (from===1 && (to===7||to===8)) || (from===8 && idleMode(to));
      if(full && ws.scenes && ws.last?.pixels && from!==to && transition){
        const pair=scenePacket(ws.last.pixels,packet);
        if(pair){
          packet=pair;
          scene=true;
        }
      }
      // Compare both templates, including any deltas since preparation.
      // Dynamic readings still come from the current status.
      const cached=scene && ws.pendingSlide?.ready && ws.pendingSlide.packet.equals(packet);
      // For unpredictable task changes, stage before committing the status.
      // WebSocket preserves message order. A missing allocation requests
      // one plain full refresh instead of retrying indefinitely.
      const slideId=cached?ws.pendingSlide.id:
        (full && ws.stage && packet?.length ? this.stagePacket(ws,packet,0x51) : 0);
      ws.statusAt=now;
      ws.send(JSON.stringify({type:'status',clockWeather:this.clockWeather(now),clockSecond:new Date(now).getSeconds(),clock:new Date(now).toTimeString().slice(0,5),
        data:{...s,brightness,canvas:true,picture:full,motion,...(scene?{scene:true}:{}),
          ...(slideId?{slideId}:{})}}));
      if(full)ws.pendingSlide=null;
      if(!slideId && packet?.length) ws.send(packet);
      ws.light=brightness;
      ws.sample=sample;
      ws.canvas=true;
      ws.page=page.id;
      if(pixels) ws.last={id,pixels,mode:motion.mode};
      if(pixels && id==='clock')ws.last.style=this.config.clockStyle;
      if(pixels && hostStacked)Object.assign(ws.last,{stackedCanvas:base,firstBoundary:now-now%1000+1000,next:now+40});
      if(pixels && work)Object.assign(ws.last,{work:base,since,next:now+(full?400:80)});
      ws.frame=key;
    }
    if(ws.infoRow){
      if(!work && !preview && s.kind==='working' && s.state==='working'){
        if(full || !ws.rotation)ws.rotation={since:now};
        this.rotateInfo(ws,s,now);
      }else{
        ws.rotation=null;
      }
    }
    return true;
  }
  push(ws,s,force=false,now=Date.now()) {
    if(ws.otaAck) return;
    if(ws.stopTest){
      if(s.state==='error' || s.reason==='approval')ws.stopTest('收到真实提醒，已结束测试');
      return;
    }
    // Never queue a sequence of obsolete pictures behind a stalled socket.
    // Resume from one complete page, never a delta against a skipped frame.
    if(ws.bufferedAmount>(ws.resync?4096:12000)){
      ws.resync=true;
      return;
    }
    if(ws.resync){
      ws.resync=false;
      ws.last=ws.frame=ws.pendingSlide=ws.rotation=null;
      force=true;
    }
    const idle=s.state==='idle';
    if(!idle) this.selected=null;
    const hero=!idle && (['input','choice','stale'].includes(s.kind) || s.headline!==labels[s.kind]);
    const brightness=light(this.config,new Date(now).getHours());
    if(ws.local)return pushLocal(this,ws,s,brightness,force,now);
    if(ws.pulse) {
      if(this.pushPulse(ws,s,brightness,force,now)!==false) return;
      ws.pulse=false;
      ws.last=ws.frame=null;
      force=true;
    }
    const canvas=idle||hero;
    const status=(picture=false)=>{
      if(!picture && !force && ws.light===brightness && ws.canvas===canvas) return;
      ws.statusAt=now;
      ws.send(JSON.stringify({type:'status',clockWeather:this.clockWeather(now),clockSecond:new Date(now).getSeconds(),clock:new Date(now).toTimeString().slice(0,5),
        data:{...s,canvas,brightness,...(picture?{picture:true}:{})}}));
      ws.light=brightness;
      ws.canvas=canvas;
    };
    if(!canvas) {status();ws.frame=null;ws.last=null;return;}
    if(ws.bufferedAmount>24000 && !hero) return;
    const page=idle?this.current(now):{id:'hero',data:{kind:s.kind,headline:s.headline,anti:s.agent==='antigravity'}};
    const key=JSON.stringify([page.id,page.id==='clock'?this.config.clockStyle:page.data,hero?s.startedAt:Math.floor(now/(page.id==='clock'?1000:60000))]);
    if(ws.frame===key) {status();return;}
    const image=render(page.id,page.data,this.config,now);
    const changed=ws.last && ws.last.id!==page.id;
    if(ws.regions) {
      const pixels=rgb565(image);
      const previous=!hero && !changed && ws.last?.pixels;
      const packet=regionFrame(pixels,previous,hero);
      if(packet) {
        status(!previous);
        if(packet.length) ws.send(packet);
        ws.last={pixels,id:page.id};
        ws.frame=key;
        ws.page=page.id;
        return;
      }
    }
    status();
    const parts=strips(image,hero);
    const fade=ws.fade && idle && changed && ws.last.id!=='hero' && fadeFrame(parts);
    if (fade) ws.send(fade);
    else parts.forEach((part,index)=>{
      if(!ws.last?.parts || changed || !part.equals(ws.last.parts[index])) ws.send(part);
    });
    ws.last={parts,id:page.id};
    ws.frame=key;
    ws.page=page.id;
  }
  // Both the desktop editor (with the service stopped) and the live service
  // use the same validation, storage and 240px rendering path.
  preferences() {
    return {config:this.config,defaults,clockStyles,brightness:light(this.config,new Date().getHours())};
  }
  saveConfig(input) {
    const next=settings(input);
    if(this.file) {
      fs.mkdirSync(path.dirname(this.file),{recursive:true});
      const temp=this.file+'.'+process.pid+'.tmp';
      fs.writeFileSync(temp,JSON.stringify(next,null,2));
      fs.renameSync(temp,this.file);
    }
    this.config=next;
    this.selected=null;
  }
  preview({page,config}) {
    const draft=settings(config);
    const hero=Object.hasOwn(labels,page);
    check(hero || draft.pages.some(p=>p.id===page));
    return settingsPreview(draft,page,this.metrics.pages(draft)[page]);
  }
  mount(app,wss,addresses,publish,currentStatus) {
    const paired=()=>[...wss.clients].filter(ws=>ws.readyState===1 && ws.paired && !link.stale(ws));
    app.use(['/manage','/settings'],(req,res,next)=>{
      res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY'});
      const host=req.get('host');
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host) ||
        (req.get('origin') && req.get('origin')!=='http://'+host) ||
        (req.method==='POST' && req.get('X-TinyScreen')!=='settings')) return res.sendStatus(403);
      next();
    });
    app.get('/settings',(_req,res)=>res.sendFile(path.join(__dirname,'../public/settings.html')));
    let update=null;
    app.get('/manage/state',(req,res)=>{
      const {screen,linkState}=link.connection(wss.clients,this.lastPoll);
      const ws=screen?.paired?screen:null;
      const sources=this.metrics.pages(this.config);
      res.json({...this.preferences(),device:ws?.info||null,linkState,update,errors:this.metrics.errors,
        screenIp:screen?screen._socket.remoteAddress?.replace(/^::ffff:/,''):null,
        service:{pid:process.pid,entry:require.main?.filename,linkVersion:2},writingNetwork:paired().some(client=>!!client.ack),
        quotas:this.metrics.quotaStatus(sources),statistics:this.sessions?.statistics()||[],
        workingInfo:ws?.last?.theme==='split'?'split':ws?.last?.work?'usage':ws?.rotation?.current||null,performance:ws?.performance||[],
        sources:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,!!v])),
        addresses:addresses()});
    });
    const readImage=require('express').raw({type:'application/octet-stream',limit:'1mb',inflate:false});
    app.post('/manage/ota/file',(req,res,next)=>readImage(req,res,err=>{
      if(err || !Buffer.isBuffer(req.body) || !req.body.length)
        return res.status(400).json({error:'请选择有效的 .bin 固件，最大 1 MiB'});
      next();
    }),(req,res)=>install(req,res,req.body));
    app.post('/manage/ota',(req,res)=>install(req,res));
    const install=async(_req,res,uploaded)=>{
      if(update) return res.status(409).json({error:'正在更新中'});
      try {
        const devices=paired(),ws=devices[0];
        check(devices.length===1 && ws.info.firmware,'请连接一台支持无线更新的小屏');
        check(!ws.stopTest && !ws.ack,'请等待设备操作结束');
        const file=files.firmware;
        check(uploaded || fs.existsSync(file),'请先编译固件，或手动选择文件');
        const image=uploaded || fs.readFileSync(file);
        const digest=ota.inspect(image,this.key);
        if(image.includes('MG01-CJK-v1:') && !ws.info.font)
          throw Error('此固件需要独立中文字库，请先通过 USB 安装程序和字库。');
        if(ws.sketch===digest) return res.json({message:'小屏已在运行该固件，无需更新'});
        update={percent:0};
        await ota.transfer(ws,this.key,image,digest,p=>update.percent=p);
        ws.paired=false;
        for(let i=0;i<60;i++){
          await new Promise(resolve=>setTimeout(resolve,1000));
          const next=paired().find(other=>other!==ws && other.sketch===digest);
          if(next) return res.json({message:'更新成功，小屏已重新上线 · '+next.info.firmware});
        }
        throw Error('已发送，尚未确认新固件上线。请检查小屏和网络');
      } catch(e) { res.status(400).json({error:e.message}); }
      finally { update=null; }
    };
    app.post('/manage/test-scenes',(_req,res)=>{
      if(update)return res.status(409).send('正在更新固件');
      const devices=paired();
      const ws=devices[0];
      res.type('text/plain');
      if(devices.length!==1 || !(ws.local || ws.scenes))return res.status(409).send('请连接一台已配对且支持场景测试的小屏。\n');
      if(ws.stopTest)return res.status(409).send('切换测试已在运行。\n');
      const live=currentStatus(ws);
      if(live.state==='error'||live.reason==='approval')return res.status(409).send('请先处理当前审批或错误提醒。\n');
      const steps=(_req.query.stress==='1'?stressSequence:sequence)(Date.now());
      if(ws.local && _req.query.usage==='1'){
        const sample=steps.find(x=>x.status.state==='working');
        const updates=Array.from({length:10},(_,i)=>({...sample,hold:450,
          status:{...sample.status,usage:{input:32500,cache:26000,output:i%2?50:18000}}}));
        steps.splice(0,steps.length,...updates);
      }
      if(ws.local && _req.query.rotation==='1'){
        const pages=sequence(Date.now()).slice(0,5).map(({page})=>({...page,seconds:2}));
        steps.splice(0,steps.length,{title:'本地轮播',status:{state:'idle'},page:pages,hold:5600});
      }
      let i=0,timer,prepareTimer;
      const stop=(message)=>{
        if(ws.stopTest!==stop)return;
        clearTimeout(timer);
        clearTimeout(prepareTimer);
        delete ws.stopTest;
        ws.off('close',disconnected);
        if(ws.readyState===1){
          ws.frame=ws.last=null;
          this.push(ws,currentStatus(ws),true);
        }
        if(!res.destroyed)res.end(message+'\n');
      };
      const disconnected=()=>stop('小屏连接断开，已停止测试');
      ws.stopTest=stop;
      ws.once('close',disconnected);
      res.once('close',()=>stop('已取消'));
      const next=()=>{
        if(i===steps.length)return stop('测试结束，已恢复实时状态');
        if(ws.readyState!==1)return disconnected();
        const {title,page,status,info,hold=1000}=steps[i++];
        const now=Date.now();
        const s=this.status({...status,version:'scene-test-'+i,elapsed:i});
        try{
          const brightness=light(this.config,new Date(now).getHours());
          const ok=ws.local?pushLocal(this,ws,s,brightness,true,now,page,
            clockStyleIds.has(_req.query.theme)?_req.query.theme:undefined):themed(_req.query.theme)?
            this.pushTheme(ws,s,page,brightness,true,now,true,_req.query.theme):
            this.pushPulse(ws,s,brightness,true,now,page);
          if(!ok)
            return stop('画面发送失败，已停止测试');
          res.write(i+'/'+steps.length+'  '+title+'\n');
          if(info && ws.last?.theme){
            prepareTimer=setTimeout(()=>{if(ws.last?.theme)ws.last.info=info;},650);
          }else if(info && ws.infoRow && !ws.last?.work){
            prepareTimer=setTimeout(()=>ws.send(pulse.infoRow(info.id,info.data,this.config)),650);
          }else if(hold>520 && status.state==='idle' && steps[i]?.status.state==='idle' && ws.slideCache){
            prepareTimer=setTimeout(()=>this.prepareSlide(ws,steps[i].page,now+hold),520);
          }
          timer=setTimeout(next,hold);
        }catch(e){stop('测试中止：'+e.message);}
      };
      next();
    });
    app.post('/manage/config',(req,res)=>{
      try {
        this.saveConfig(req.body);
        for(const ws of wss.clients) { ws.frame=null; ws.last=null; }
        if(this.file) this.metrics.tick(this.config);
        publish();
        res.json({ok:true});
      } catch(e) { res.status(400).json({error:e.message}); }
    });
    app.post('/manage/networks',async(req,res)=>{
      try {
        const devices=paired();
        check(devices.length===1,'请连接一台已配对的小屏');
        const ws=devices[0];
        await sendNetworks(ws,this.key,networks(req.body?.profiles,ws.info.profiles));
        res.json({ok:true});
      } catch(e) { res.status(400).json({error:e.message}); }
    });
    app.post('/manage/preview',(req,res)=>{
      try {
        res.type('png').send(this.preview(req.body));
      } catch(e) {res.status(400).json({error:e.message});}
    });
  }
}
module.exports={Dashboard,defaults,settings,light,networks,seal};
