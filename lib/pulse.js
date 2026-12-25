'use strict';
const {createCanvas}=require('@napi-rs/canvas');
const {labels}=require('./screen');
const {renderClock,renderStacked}=require('./clocks');
const {readings}=require('./work');
const ice='#a8b8ff',mint='#20e8b0',amber='#ffb800',red='#ff3d42',white='#f7f8fa',gray='#a4a6ad';
const two=n=>String(n).padStart(2,'0');
const hm=d=>d.toTimeString().slice(0,5);
const accent=(p,c)=>p<c.danger?red:p<c.warn?amber:null;
function rate(n) {
  const unit=n>=1048576?2:n>=1024?1:0;
  const x=n/1024**unit;
  return [unit && x<1000?x.toFixed(1):String(Math.round(x)),['B/s','KB/s','MB/s'][unit]];
}
function quota(data) {
  return data.windows.find(w=>w.label==='5H')||data.windows.find(w=>w.label==='WEEK')||data.windows[0];
}
function conditions(v) {
  return v===0?'晴':v<4?'多云':v<50?'雾':[71,73,75,77,85,86].includes(v)?'雪':v>=95?'雷雨':'雨';
}

// Shape once per rotation. The panel only needs alpha and the accent boundary.
function infoRow(id,d,config) {
  const c=createCanvas(208,20).getContext('2d');
  let label,value,ink;
  c.strokeStyle=c.fillStyle='white';
  c.lineWidth=2;
  if(id==='output'||id==='input'||id==='quota'){
    ink=d.agent==='antigravity'?mint:ice;
    if(id==='output'){
      label=d.waiting?'等待用量数据':d.speed+' tok/s';
      value=d.waiting?'— tok/s':'输出 '+d.total;
      c.beginPath();c.arc(8,11,7,.85*Math.PI,2.15*Math.PI);c.stroke();
      c.beginPath();c.moveTo(8,11);c.lineTo(12,7);c.stroke();
    }else if(id==='input'){
      label='输入 '+d.input;value='缓存 '+d.cache;
      c.beginPath();c.moveTo(8,2);c.lineTo(8,12);c.moveTo(4,8);c.lineTo(8,12);c.lineTo(12,8);
      c.moveTo(1,12);c.lineTo(1,17);c.lineTo(15,17);c.lineTo(15,12);c.stroke();
    }else{
      label=d.label;value=d.pct+'%';ink=accent(d.pct,config)||ink;
      c.beginPath();c.arc(8,10,7,-Math.PI/2,Math.PI*(d.pct/50-.5));c.stroke();
    }
  }else if(id==='network'){
    label='下载速度';value=rate(d.down).join(' ');ink=mint;
    c.beginPath();c.moveTo(8,3);c.lineTo(8,17);c.moveTo(2,11);c.lineTo(8,17);c.lineTo(14,11);c.stroke();
  } else if(id==='weather'){
    label=d.city+' · '+conditions(d.code);value=d.temp+'°C';ink=amber;
    c.beginPath();c.arc(8,10,4,0,2*Math.PI);c.fill();
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      c.beginPath();c.moveTo(8+6*Math.cos(a),10+6*Math.sin(a));
      c.lineTo(8+8*Math.cos(a),10+8*Math.sin(a));c.stroke();
    }
  } else {
    const {label:window,pct}=quota(d);
    label=(id==='agy'?'Gemini ':window==='5H'?'5 小时':window==='WEEK'?'本周':window)+'剩余';
    value=pct+'%';ink=accent(pct,config)||(id==='agy'?mint:ice);
    c.beginPath();c.arc(8,10,7,-Math.PI/2,Math.PI*(pct/50-.5));c.stroke();
  }
  c.textBaseline='middle';c.textAlign='right';c.font='bold 17px Arial,"Microsoft YaHei",sans-serif';
  const split=208-Math.min(105,Math.ceil(c.measureText(value).width)+2);
  c.fillText(value,208,10,103);
  c.textAlign='left';c.font='bold 14px "Microsoft YaHei", sans-serif';
  c.fillText(label,23,10,split-30);
  const pixels=c.getImageData(0,0,208,20).data,k=parseInt(ink.slice(1),16);
  const packet=Buffer.alloc(1044);
  packet[0]=0x49;packet.writeUInt16LE(((k>>8)&0xf800)|((k>>5)&0x7e0)|((k>>3)&31),1);
  packet[3]=split;
  for(let i=0;i<208*20;i++)packet[4+(i>>2)]|=(pixels[4*i+3]>>6)<<((i%4)*2);
  return packet;
}
// Only this small record changes at the instrument sampling rate.
function instrument(page,s,config,now,stackedClock=false) {
  const {id,data:d}=page;
  const stacked=id==='clock' && config?.clockStyle==='pulseMono' && stackedClock;
  const customClock=id==='clock' && config?.clockStyle && !['pulse','pulseLarge'].includes(config.clockStyle) && !stacked;
  const mode=id==='hero'?({working:1,stale:1,approval:7,input:7,choice:7,done:8,error:9}[s.kind]):
    customClock?10:({network:2,clock:3,codex:4,agy:5,weather:6,quiet:10}[id]);
  let color=mode===9?red:mode===7||mode===6?amber:
    mode===2||mode===5||mode===8||id==='hero'&&s.agent==='antigravity'?mint:ice;
  const out={mode,dot:0};
  if(stacked)out.stacked=true;
  if(id==='hero' && s.headline===labels[s.kind]) out.dot=({working:213,approval:213,done:166,error:158})[s.kind]||0;
  if(mode===2){
    const [down,du]=rate(d.down),[up,uu]=rate(d.up);
    const peak=Math.max(1024,...d.trend);
    Object.assign(out,{down,up,du,uu,bars:d.trend.slice(-42).map(v=>2+Math.round(39*v/peak))});
  } else if(mode===3) out.sec=new Date(now).getSeconds();
  else if(mode===4||mode===5) {
    const primary=quota(d);
    out.window=primary.label;
    out.pct=primary.pct;
    color=accent(out.pct,config)||color;
  } else if(mode===6) out.weather=d.code;
  out.ink=parseInt(color.slice(1),16);
  return out;
}

function sampleWork(){
  return {stats:readings({elapsed:84,usage:{input:32500,cache:26000,output:1840}}),
    limit:{label:'5h 剩余',pct:68}};
}

// Keep the font's antialiased edges fixed as the two waterlines move.
function workFrame(base,age) {
  const {canvas,mask,ink}=base,c=canvas.getContext('2d');
  const t=age*Math.PI/2000;
  c.save();
  c.translate(12,126);
  c.fillStyle=ink===mint?'#119774':'#6078e4';
  c.fillRect(0,0,216,64);
  for(const [offset,phase,color] of [[25,t,ink],[33,-t*2,white]]){
    c.fillStyle=color;
    c.beginPath();c.moveTo(0,64);
    for(let x=0;x<=216;x+=2)
      c.lineTo(x,offset+7*Math.sin(x*.063+phase)+2*Math.sin(x*.09-t*2));
    c.lineTo(216,64);c.fill();
  }
  c.globalCompositeOperation='destination-in';
  c.beginPath();c.rect(0,0,216,64);c.clip();
  c.drawImage(mask,0,0);
  c.globalCompositeOperation='destination-over';
  c.fillStyle='black';c.fillRect(0,0,216,64);
  c.restore();
  return canvas;
}

function template(page,s,m,config,now,preview=false,work=null) {
  const canvas=createCanvas(240,240),c=canvas.getContext('2d');
  const {data:d,id}=page, date=new Date(now),a='#'+m.ink.toString(16).padStart(6,'0');
  const txt=(str,x,y,size,k=white,w=210,align='left')=>{
    c.fillStyle=k;c.font='bold '+size+'px Arial, "Microsoft YaHei", sans-serif';
    c.textBaseline='middle';c.textAlign=align;c.fillText(str,x,y,w);
  };
  const box=(x,y,w,h,k)=>{c.fillStyle=k;c.fillRect(x,y,w,h);};
  const header=(label,r='')=>{
    txt(label,36,22,12,white,124);
    if(r)txt(r,225,22,13,a,65,'right');
    if(preview) [9,15,6].forEach((h,j)=>box(15+j*5,22-h/2,3,h,a));
  };
  const foot=(left,right)=>{
    box(15,194,210,1,'#303236');
    txt(left,15,216,13,white,140);txt(right,225,216,13,a,64,'right');
  };
  box(0,0,240,240,'#000');
  if(id==='hero'){
    header(s.agent==='antigravity'?'ANTIGRAVITY':'CODEX',preview?'01:24':'');
    const standard=s.headline===labels[s.kind];
    const word=standard?({working:'working',done:'done',approval:'approve',error:'error'}[s.kind]||s.headline):s.headline;
    if(work || (preview && s.kind==='working')){
      const {stats,limit}=work||sampleWork();
      const color=limit?accent(limit.pct,config)||a:gray;
      txt(limit?.label||'剩余额度',15,50,14,white,150);
      txt(limit?limit.pct+'%':'—',225,50,21,color,58,'right');
      box(15,67,210,1,'#303236');
      for(const [x,label,value,detail] of [[15,'输入',stats.input,'缓存 '+stats.cache],
                                          [125,'输出',stats.total,stats.speed+' tok/s']]){
        txt(label,x,87,13,gray,29);
        txt(value,x+100,87,19,white,68,'right');
        txt(detail,x+100,110,13,a,100,'right');
      }
      const mask=createCanvas(216,64),g=mask.getContext('2d');
      g.font='bold 54px Arial, "Microsoft YaHei", sans-serif';
      g.textBaseline='middle';g.fillText(word,1,30,standard?191:214);
      if(standard){g.beginPath();g.arc(201,46,5,0,Math.PI*2);g.fill();}
      if(!preview)[9,15,6].forEach((h,j)=>box(15+j*5,22-h/2,3,h,a));
      foot(preview?'TinyScreen':'',preview?'1/2':'');
      const base={canvas,mask,ink:a};
      return preview?workFrame(base,now):base;
    }
    const size=m.mode===1||m.mode===7?48:60;
    txt(word,13,157,size,white,standard?188:212);
    if(preview && m.dot){
      c.fillStyle=a;c.beginPath();c.arc(m.dot,172,5,0,Math.PI*2);c.fill();
    }
    foot(preview?'TinyScreen':'',preview?'1/2':'');
  } else if(id==='clock'){
    if(m.stacked){
      renderStacked(c,date,!preview);
      return canvas;
    }
    if(renderClock(c,config?.clockStyle,now)) return canvas;
    header('LOCAL TIME',['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()]);
    txt(two(date.getHours()),64,91,83,white,96,'center');
    txt(two(date.getMinutes()),176,91,83,white,96,'center');
    txt(date.getFullYear()+' / '+two(date.getMonth()+1)+' / '+two(date.getDate()),16,206,17,white,154);
  } else if(id==='network'){
    header('NETWORK',hm(date));
    for(let i=0;i<2;i++){
      const y=67+48*i,k=i?gray:a;
      txt(i?'↑':'↓',14,y,30,k);txt(i?'上传':'下载',224,y-8,13,k,40,'right');
      txt(i?m.uu:m.du,224,y+9,12,k,40,'right');
    }
    foot('下载趋势',Math.min(42,d.trend.length)+' s');
  } else if(id==='codex'||id==='agy'){
    const ag=id==='agy',main=quota(d),other=d.windows.find(w=>w!==main);
    header(ag?'ANTIGRAVITY':'CODEX',hm(date));
    txt((ag?'Gemini ':main.label==='WEEK'?'本周 ':main.label+' ')+'剩余',120,154,13,a,104,'center');
    if(ag&&d.secondary?.length) foot('Claude / GPT',quota({windows:d.secondary}).pct+'%');
    else if(other) foot(other.label==='WEEK'?'本周剩余':other.label+' 剩余',other.pct+'%');
    else {
      const reset=new Date(main.reset||d.at);
      foot(main.reset?'重置  '+two(reset.getMonth()+1)+'/'+two(reset.getDate()):'更新于',hm(reset));
    }
  } else if(id==='weather'){
    header(d.city+'   WEATHER',hm(date));
    txt(d.temp+'°',12,103,76,white,106);
    const v=d.code;
    txt(conditions(v),16,165,19);
    if(Number.isFinite(d.rain)) txt('降水  '+d.rain+'%',224,166,13,gray,100,'right');
    foot('↑  '+d.high+'°     ↓  '+d.low+'°',two(date.getMonth()+1)+'/'+two(date.getDate()));
  } else {header('IDLE',hm(date));txt('all',15,90,48,gray);txt('quiet.',15,138,48,gray);foot('WAITING FOR AGENT','');}
  if(preview) decorate(c,m,txt,box,a);
  return canvas;
}

// Single still for the settings page. The device animates these layers locally.
function decorate(c,m,txt,box,a){
  const line=(x,y,u,v,w,k)=>{c.strokeStyle=k;c.lineWidth=w;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();};
  const ray=(x,y,r,l,t,w,k)=>line(x+r*Math.cos(t),y+r*Math.sin(t),x+(r+l)*Math.cos(t),y+(r+l)*Math.sin(t),w,k);
  const mode=m.mode;
  if(mode===3){
    for(const y of [75,99]) box(116,y,8,8,a);
    for(let j=0;j<60;j++){
      const h=j===m.sec?28:j%5?10:18;
      box(16+Math.round(j*205/59),157-h/2,3,h,j===m.sec?white:j<m.sec?a:'#303236');
    }
    txt(two(m.sec),205,206,33,a,42,'center');
  }else if(mode===4||mode===5){
    for(let j=0;j<60;j++){
      const l=j%5?12:19;
      ray(120,124,83-l,l,Math.PI*2*(.38+j/59*.74),3.4,j<m.pct*.6?a:'#303236');
    }
    txt(m.pct+'%',120,119,52,white,124,'center');
  } else if(mode===2){
    txt(m.down,112,67,46,white,125,'center');txt(m.up,112,115,46,white,125,'center');
    m.bars.forEach((h,i)=>box(222-5*(m.bars.length-i-1),186-h,3,h,a));
  } else if(mode===6){
    c.fillStyle=a;c.beginPath();c.arc(170,88,24,0,7);c.fill();
    for(let j=0;j<18;j++)ray(170,88,31,11,j*Math.PI/9,3,a);
    for(let i=0;i<5;i++)box(116,103+i*7,108,5,'black');
  } else if(mode===7){
    for(let x=22;x<210;x+=35){
      c.beginPath();c.moveTo(x,52);c.lineTo(x+21,81);c.lineTo(x,110);
      c.strokeStyle=x<92?white:a;c.lineWidth=10;c.stroke();
    }
  } else if(mode===8){
    for(let i=0;i<12;i++)ray(120,84,36,8,i*Math.PI/6,3,a);
    c.beginPath();c.moveTo(98,83);c.lineTo(113,98);c.lineTo(142,69);
    c.strokeStyle=a;c.lineWidth=8;c.stroke();
  } else if(mode===1||mode===9){
    for(let i=0;i<41;i++){
      const h=mode===1?7+54*Math.sin(i*.25)**2*Math.sin(i*Math.PI/41):4+55*Math.exp(-((i-20)**2)/28);
      box(18+5*i,84-h/2,3,h,i>27&&i<31?white:a);
    }
  }
}
// Two independent halves of a host-rendered theme. The panel already accepts
// 240 x 240 RGB565 pages followed by small changed rectangles.
function split(tasks,age){
  const canvas=createCanvas(240,240),c=canvas.getContext('2d');
  function box(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h);}
  function text(s,x,y,z,color,width,align='left',weight='bold'){
    c.font=weight+' '+z+'px Arial,"Microsoft YaHei",sans-serif';
    c.textBaseline='middle';c.textAlign=align;c.fillStyle=color;c.fillText(s,x,y,width);
  }
  box(0,0,240,240,'black');box(15,119,210,1,'#303236');
  for(const [index,s] of tasks.entries()){
    c.save();c.translate(0,index*120);
    const t=age/1000+1.24+index*1.8;
    const k=s.kind,work=k==='working',done=k==='done';
    const ink=k==='error'?red:work||done?(index?mint:ice):amber;
    const {speed,total}=readings(s);
    const mins=Math.floor(s.elapsed/60);
    const timer=mins>=60?Math.floor(mins/60)+'h'+two(mins%60):two(mins)+':'+two(s.elapsed%60);
    text(index?'ANTIGRAVITY':'CODEX',36,22,13,white,130);
    text(timer,225,22,14,ink,55,'right');
    function line(points,w,color=ink){
      c.beginPath();c.strokeStyle=color;c.lineWidth=w;c.lineJoin=c.lineCap='round';
      points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();
    }
    if(work){
      for(let i=0;i<3;i++){
        const h=Math.round(5.3+2*Math.sin(6*t-i*1.3));
        box(15+i*5,22-h,3,2*h,ink);
      }
      if(s.usage){
        text('≈',14,60,19,ink,13);
        text(speed.slice(1),29,60,32,ink,66);
        text('tok/s',98,65,12,gray,29);
      }else text('working.',14,60,25,white,112);
      for(let j=0;j<23;j++){
        const u=j/22,f=u*40;
        const v=.64*Math.sin(-t*3.4+f*.25)+.36*Math.cos(t*2.5+f*.16);
        const h=Math.floor((6+64*(.18+.82*Math.sin(Math.PI*u))*(.18+.82*v*v))*.55);
        const y=Math.round(60+4*Math.sin(f*.15-t*3)-h/2);
        box(134+j*4,y-4,3,2,'#303236');
        box(134+j*4,y,3,h,Math.abs(u-(t*.64)%1)<.045?white:ink);
      }
    }else{
      text(s.headline,14,60,32,white,151);
      if(done){
        line([[15,22],[20,27],[29,17]],2);
        line([[189,59],[199,69],[220,48]],4);
      }else{
        box(16,16,4,12,ink);box(24,16,4,12,ink);
        for(let i=0;i<3;i++){
          const x=177+i*17;
          line([[x,51],[x+8,60],[x,69]],4,i===Math.floor(t*3)%3?white:ink);
        }
      }
    }
    const task=s.task||'执行中';
    c.font='13px Arial,"Microsoft YaHei",sans-serif';
    const extra=Math.max(0,Math.ceil(c.measureText(task).width)-120);
    const offset=Math.min(extra,Math.max(0,Math.floor(age/50)%(extra+48)-24));
    c.save();c.beginPath();c.rect(15,85,120,24);c.clip();
    text(task,15-offset,97,13,white,120+extra,'left','normal');
    c.restore();
    text('输出',146,97,12,gray,26);text(total,225,97,15,white,49,'right');
    c.restore();
  }
  return canvas;
}
module.exports={instrument,template,sampleWork,workFrame,infoRow,split};
