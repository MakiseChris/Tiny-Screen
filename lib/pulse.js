'use strict';
const {createCanvas}=require('@napi-rs/canvas');
const {labels}=require('./screen');
const {renderClock}=require('./clocks');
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
  if(id==='network'){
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
  c.textBaseline='middle';c.textAlign='right';c.font='bold 17px Arial';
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
function instrument(page,s,config,now) {
  const {id,data:d}=page;
  const customClock=id==='clock' && config?.clockStyle && config.clockStyle!=='pulse';
  const mode=id==='hero'?({working:1,stale:1,approval:7,input:7,choice:7,done:8,error:9}[s.kind]):
    customClock?10:({network:2,clock:3,codex:4,agy:5,weather:6,quiet:10}[id]);
  let color=mode===9?red:mode===7||mode===6?amber:
    mode===2||mode===5||mode===8||id==='hero'&&s.agent==='antigravity'?mint:ice;
  const out={mode,dot:0};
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

function template(page,s,m,config,now,preview=false) {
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
    const size=m.mode===1||m.mode===7?48:60;
    txt(word,13,157,size,white,standard?188:212);
    if(preview && m.dot){
      c.fillStyle=a;c.beginPath();c.arc(m.dot,172,5,0,Math.PI*2);c.fill();
    }
    foot(preview?'TinyScreen':'',preview?'1/2':'');
  } else if(id==='clock'){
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
    header(d.city+' · open-meteo.com',hm(date));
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
module.exports={instrument,template,infoRow};
