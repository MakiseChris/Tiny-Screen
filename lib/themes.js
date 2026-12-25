'use strict';
const {createCanvas}=require('@napi-rs/canvas');
const {renderClock,retroBase,draw7Seg,compactTerminalGreens}=require('./clocks');
const {drawDotPage}=require('./dots');

const themed=style=>style==='terminal'||style==='retro'||style==='dots';
const pages=['clock','codex','agy','weather','network','working','info','approval','input','choice','stale','done','error','quiet'];
  const words = ['WORKING','WORKING','APPROVE?','INPUT','CHOOSE','STALE','DONE','ERROR','SLEEP'];
  const icons = [
    ['00100','01100','11111','00110','00100'],
    ['00100','01100','11111','00110','00100'],
    ['11110','00001','00110','00000','00100'],
    ['10000','01000','00100','01000','10011'],
    ['00011','00100','11000','00100','00011'],
    ['11111','01010','00100','01010','11111'],
    ['00001','00011','10110','11100','01000'],
    ['10001','01010','00100','01010','10001'],
    ['11111','00010','00100','01000','11111']
  ];
  const pad = v=>String(v).padStart(2,'0');
function renderTheme(style,page,s,now,age=0,info=null){
    const term=style==='terminal',date=new Date(now),d=page.data;
    const i=pages.indexOf(page.id==='hero'?s.kind:page.id);
    const canvas=createCanvas(240,240), c=canvas.getContext('2d');
    if(style==='dots'){
      canvas.dots=drawDotPage(c,page,s,now,age,info);
      return canvas;
    }
    if(!i){ renderClock(c,style,now); return canvas; }
    const ink=term?'#28ed8c':'#1c2616',bg=term?'#000':'#a2b384',ghost=term?'#093a23':'#91a175';
    const dim=term?'#35bc79':ink,white=term?'#daffea':ink;
    const phase=Math.floor(age/200), tick=Math.floor(age/1000), hm=date.toTimeString().slice(0,5);
    function rect(x,y,w,h,k=ink){c.fillStyle=k;c.fillRect(x,y,w,h)}
    function txt(s,x,y,z=13,k=ink,a='left',w=192){
      c.font='bold '+z+'px Consolas,"Courier New","Microsoft YaHei",monospace';
      c.textAlign=a;c.textBaseline='middle';c.fillStyle=k;c.fillText(s,x,y,w);
    }
    function big(s,x,y,z,w,a='center'){
      c.save();
      if(term){c.shadowColor='#00fc65';c.shadowBlur=8;txt(s,x,y,z,ink,a,w);c.shadowBlur=3}
      txt(s,x,y,z,white,a,w);c.restore();
    }
    function pixel(rows,x,y,u,k=ink){
      rows.forEach((r,b)=>[...r].forEach((v,j)=>{if(v==='1')rect(x+j*u,y+b*u,u,u,k)}))
    }
    function digits(s,x,y,w,h){
      for(const ch of s){
        if(ch==='-'){rect(x,y+Math.floor(h/2),10,4);x+=13}
        else if(ch==='.'){rect(x,y+h-6,6,6);x+=11}
        else {draw7Seg(c,x,y,w,h,Math.round(w*.19),ch,ink,ghost);x+=w+5}
      }
    }
    const agent=s.agent==='antigravity'?'ANTIGRAVITY':'CODEX';
    const head=['','CODEX','ANTIGRAVITY','WEATHER','NETWORK'][i]||(i===13?'IDLE':agent);
    const elapsed=s.elapsed||0;
    const value=i<5||i===13?hm:pad(Math.floor(elapsed/60))+':'+pad(elapsed%60);
    const urgent=[7,8,9,12].includes(i);
    if(term){
      rect(0,0,240,240,bg);
      txt('> '+(i<5||i===13?'SYS':'JOB')+'://'+head,20,26,12,ink,'left',147);
      rect(173,17,48,18,urgent?ink:ghost);rect(174,18,46,16,urgent?ink:'#002414');
      txt(value,197,26,12,urgent?bg:ink,'center');
      rect(18,41,204,1,'#146438');rect(18,182,204,1,'#146438');
    } else {
      retroBase(c);
      rect(24,26,32,16);txt(i<5?'0'+i:i===13?'ZZ':urgent?'!!':'AI',40,34,12,bg,'center');
      txt(head,63,34,13);txt(value,215,34,14,ink,'right');
    }
    function foot(label,v,sub){
      if(term){
        txt(label,20,198,12,'#9cfcbe','left',118);txt(v,220,198,12,ink,'right',78);
        txt('$ '+sub,20,215,11,dim,'left',180);if(tick%2===0)rect(211,209,8,11);
      } else {
        txt(label,25,188,13,ink,"left",123);txt(sub,25,205,11,ink,'left',129);txt(v,215,196,19,ink,'right',62);
      }
    }
    if(i===1||i===2){
      const main=quota(d), pct=main.pct, label=i===1?main.label:'GEMINI';
      const secondary=i===2&&d.secondary?.length;
      const other=secondary?quota({windows:d.secondary}):d.windows.find(w=>w!==main);
      const stamp=new Date(main.reset||d.at||now).toTimeString().slice(0,5);
      if(term){
        txt('QUOTA_LEFT / '+label,20,60,12,dim);
        big(pct+'%',120,109,68,174);
      }else{
        const w=pct>=100?25:39;
        digits(String(pct),26,65,w,67);
        txt('%',120,113,29);txt(label,215,82,15,ink,'right',61);txt('LEFT',215,111,15,ink,'right');
      }
      for(let j=0;j<20;j++)rect((term?21:25)+j*(term?10:9.6)|0,term?154:147,7,15,j<Math.round(pct/5)?ink:ghost);
      const stampLabel=main.reset?'RESET':'UPDATED';
      if(other)foot(secondary?'CLAUDE / GPT':other.label+' LEFT',other.pct+'%',stampLabel+' '+stamp);
      else foot(stampLabel,stamp,label+' LEFT');
    }else if(i===3){
      const temp=String(Math.round(d.temp)),v=d.code,x=168,y=term?103:107;
      if(term)big(temp+'°',22,100,72,96,'left');
      else {
        const w=temp.length===1?42:30;
        digits(temp,26,66,w,69);
        txt('°',26+temp.replace('-','').length*(w+5)+(temp[0]==='-'?13:0),82,30);
      }
      c.save();if(term){c.shadowBlur=6;c.shadowColor=ink}
      if(v===0){
        for(let a=0;a<8;a++){
          const b=(a+tick%2*.5)*Math.PI/4;
          rect(x+Math.round(35*Math.cos(b))-3,y+Math.round(35*Math.sin(b))-3,6,6);
        }
        pixel(['001111100','011111110','111111111','111111111','111111111','111111111','111111111','011111110','001111100'],x-22,y-22,5);
      }else{
        pixel(['000011110000','000111111000','011111111100','111111111111','111111111111','011111111110'],x-36,y-23,6);
        if(v>=4)for(let n=0;n<3;n++)rect(x-25+n*20,y+18+(tick+n)%2*5,v<50?16:5,v<50?3:8);
      }
      c.restore();
      txt(d.city,25,155,15,ink,'left',117);txt(conditions(v),215,155,15,ink,'right');
      foot('HI '+d.high+'°  LO '+d.low+'°',Number.isFinite(d.rain)?d.rain+'%':'--','RAIN CHANCE');
    }else if(i===4){
      for(let k=0;k<2;k++){
        const [speed,unit]=rate(k?d.up:d.down),y=(term?70:75)+k*44;
        txt(k?'UP':'DN',24,y,16);txt(unit,216,y,14,dim,'right');
        if(term)big(speed,155,y,38,96,'right');
        else{
          const n=speed.replace('.','').length,w=Math.min(21,Math.floor(91/n)-5);
          digits(speed,155-n*(w+5)-(speed.includes('.')?11:0),y-16,w,32);
        }
      }
      const trend=d.trend.slice(-42),peak=Math.max(1024,...trend);
      trend.forEach((v,j)=>{
        const h=2+Math.round(27*v/peak);
        rect(26+(42-trend.length+j)*4.5|0,166-h,3,h,j===trend.length-1?white:ink);
      });
      foot('DOWN TREND',trend.length+' s','LIVE TRAFFIC');
    }else{
      function title(word,y,size){
        const chars=Array.from(word), split=chars.length>10;
        const lines=split?[chars.slice(0,10).join(''),chars.slice(10).join('')]:[word];
        lines.forEach((line,n)=>{
          const cy=split?y+(n-.5)*(term?25:16):y;
          if(term)big(line,19,cy,split?22:size,201,'left');
          else txt(line,120,cy,split?15:size,urgent?bg:ink,'center',182);
        });
      }
      const j=i-5, word=s.custom||words[j], p=phase%8;
      const sub=['执行中','执行中','等待审批','等待输入','等待选择','长时间无更新','任务完成','运行出错','等待任务'][j];
      if(term){
        const cmd=['run','run','approve','read','select','ping','exit 0','exit 1','sleep'][j];
        txt('$ agent '+cmd,21,61,13,dim);
        title(word,109,46);
        rect(21,146,198,24,urgent?ink:'#002c18');
        pixel(icons[j],28,151,3,urgent?bg:ink);
        txt(sub,53,158,14,urgent?bg:ink);
        for(let n=0;n<6;n++)rect(167+n*8,155,5,7,urgent?(p%6===n?ink:bg):n<=(j===6?5:p%6)?ink:ghost);
      } else {
        const y=65+(j<2&&p%4<2?3:0);
        const blink=phase%20===19||j===8;
        pixel(['00000100000','00000100000','01111111110','11000000011','11000000011','11000000011','11000000011','01111111110','00011111000','00111111100','00110001100'],85,y,5);
        for(const x of [99,118]){
          if(j===7)pixel(['101','010','101'],x,y+21,3);
          else if(j===6)pixel(['010','101'],x,y+22,3);
          else rect(x,y+(blink?26:21),6,blink?3:9);
        }
        rect(80,y+20,5,14);rect(140,y+20,5,14);
        pixel(icons[j],159,y-3,5);
        if(j<2)for(let a=0;a<3;a++)rect(47+a*9,94,5,5,a<=p%3?ink:ghost);
        if(urgent)rect(24,131,192,36);
        title(word,149,32);
      }
      const pos=s.count>1?s.index+'/'+s.count:'';
      const task=s.task||agent;
      if(info){
        const a=info.data;
        if(info.left){
          const chars=Array.from(task),extra=Math.max(0,chars.length-16);
          const start=Math.min(extra,Math.max(0,Math.floor(age/320)%(extra+9)-4));
          txt(info.left,term?20:25,term?198:188,13,term?'#9cfcbe':ink,'left',100);
          txt(info.right,term?220:215,term?198:188,14,ink,'right',84);
          txt((term?'$ ':'')+chars.slice(start,start+16).join(''),term?20:25,term?215:205,12,dim,'left',182);
        }else if(info.id==='network')foot('DOWNLOAD',rate(a.down).join(' '),task);
        else if(info.id==='weather')foot(a.city,a.temp+'°C',task);
        else foot(info.id==='agy'?'GEMINI':quota(a).label+' LEFT',quota(a).pct+'%',task);
      }else if(i===13)foot('NO JOBS','Zzz',term?'standby':sub);
      else {
        const chars=Array.from(task);
        const offset=Math.min(Math.max(0,chars.length-9),Math.max(0,Math.floor(age/300)%(chars.length+1)-4));
        foot(chars.slice(offset,offset+12).join(''),pos,term?agent:sub);
      }
    }
    if(term)compactTerminalGreens(c);
    return canvas;
}

function quota(d){
  return d.windows.find(w=>w.label==='5H')||d.windows.find(w=>w.label==='WEEK')||d.windows[0];
}
function rate(n){
  const j=n>=1048576?2:n>=1024?1:0;
  const v=n/1024**j;
  return [j&&v<1000?v.toFixed(1):String(Math.round(v)),['B/s','KB/s','MB/s'][j]];
}
function conditions(v){
  return v===0?'晴':v<4?'多云':v<50?'雾':[71,73,75,77,85,86].includes(v)?'雪':v>=95?'雷雨':'雨';
}

// Dim the contents, never the backlight. The LCD keeps its bezel and
// fades to a muted olive, so the dark separators remain visible.
function transition(from,to,term,p){
  if(p<=0)return from;
  if(p>=1)return to;
  const source=p<0.5?from:to;
  const frame=source.slice();
  const t=Math.abs(2*p-1),gain=Math.round(32*t*t*(3-2*t));
  const packed=source.BYTES_PER_ELEMENT===2;
  const base=term?0:0x52e8;
  const lo=(base&0xf81f)*(32-gain),mid=(base&0x07e0)*(32-gain);
  const edge=term?0:20;
  for(let y=edge;y<240-edge;y++){
    if(term?(y===41||y===182):(y===49||y===50||y===173||y===174))continue;
    for(let i=y*240+edge,end=(y+1)*240-edge;i<end;i++){
      const c=source[i];
      if(packed){
        frame[i]=(((c&0xf81f)*gain+lo)>>5&0xf81f)|(((c&0x07e0)*gain+mid)>>5&0x07e0);
      }else{
        // RGBA bytes in the offline canvas preview.
        const floor=term?0:0x405c50;
        frame[i]=0xff000000|((((c&0xff00ff)*gain+(floor&0xff00ff)*(32-gain))>>5)&0xff00ff)|
          ((((c&0xff00)*gain+(floor&0xff00)*(32-gain))>>5)&0xff00);
      }
    }
  }
  return frame;
}
module.exports={themed,renderTheme,transition};
