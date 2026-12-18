'use strict';
const {createCanvas}=require('@napi-rs/canvas');
const {renderClock}=require('./clocks');

const labels={approval:'approve?',input:'need input.',choice:'choose one.',working:'working.',done:'all done.',error:'error.',stale:'still here?'};
const mint='#65efc6',blue='#acb5ff',white='#f7f8ff',gray='#a0acc2',dark='#0a1020';
const hhmm=d=>d.toTimeString().slice(0,5);
const two=n=>String(n).padStart(2,'0');
const speed=n=>n<1024? n+' B/s':n<1048576?(n/1024).toFixed(1)+' KB/s':(n/1048576).toFixed(1)+' MB/s';
function resetText(reset,now) {
  if (!reset) return '';
  const minutes=Math.ceil((reset-now)/60000);
  const d=new Date(reset);
  return minutes>=1440 ? (d.getMonth()+1)+'/'+d.getDate()+' '+hhmm(d) :
    minutes>=60 ? Math.floor(minutes/60)+'h '+minutes%60+'m' : Math.max(0,minutes)+'m';
}
function render(id,data,config,now=Date.now()) {
  const canvas=createCanvas(240,240), c=canvas.getContext('2d');
  const date=new Date(now);
  function box(x,y,w,h,r,color) {
    if (w<=0) return;
    c.fillStyle=color;
    c.beginPath(); c.roundRect(x,y,w,h,Math.min(w/2,r)); c.fill();
  }
  function txt(str,x,y,size,ink=white,weight=700,align='left',width=208) {
    c.font=weight+' '+size+'px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.fillStyle=ink; c.textAlign=align; c.textBaseline='middle';
    c.fillText(str,x,y,width);
  }
  function dot(x,y,r,color) {
    c.fillStyle=color; c.beginPath(); c.arc(x,y,r,0,2*Math.PI); c.fill();
  }
  function line(x,y,x2,y2,col,w=2) {
    c.strokeStyle=col;c.lineWidth=w;c.lineCap='round';
    c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke();
  }
  function header(title,col) {
    dot(20,23,4,col);
    txt(title,32,23,12,col);
    txt(hhmm(date),224,23,13,gray,600,'right');
  }
  function stamp(time,limit) {
    const old=now-time>limit*60000;
    txt((old?'上次更新  ':'更新  ')+hhmm(new Date(time)),16,217,12,old?'#ffbc68':gray,500);
    txt('•  IDLE',224,217,11,mint,700,'right');
  }
  box(0,0,240,240,0,dark);
  if (id==='hero') {
    const {anti,kind,headline}=data;
    const error=kind==='error',work=['working','stale'].includes(kind);
    const bg=error?'#e01e26':work?(anti?'#061329':'#000000'):anti?'#1ee6b8':'#4f5ce0';
    const fg=anti && !work && !error?'#071915':white;
    box(0,0,240,240,0,bg);
    txt(anti?'ANTIGRAVITY':'CODEX',16,24,12,fg);
    txt('00:08',224,24,13,fg,600,'right');
    const split=headline.indexOf(' ');
    if (split>0) {
      txt(headline.slice(0,split),15,91,48,fg);
      txt(headline.slice(split+1),15,138,48,fg);
    } else txt(headline,15,110,47,fg);
    line(16,196,224,196,fg+'50',1);
    txt(data.task||'TinyScreen',16,215,13,fg,500);
  } else if (id==='clock') {
    if (renderClock(c,config?.clockStyle,now)) return canvas;
    box(16,16,61,24,12,'#153935');dot(29,28,3,mint);txt('IDLE',39,28,12,mint);
    txt(['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()],224,28,14,mint,600,'right');
    txt(hhmm(date),120,105,78,white,700,'center',216);
    for (let i=0;i<60;i++) box(17+i*3.46,154,2,i%5?5:10,1,i<=date.getSeconds()?mint:'#344057');
    txt(date.getFullYear()+'  /  '+two(date.getMonth()+1)+'  /  '+two(date.getDate()),16,204,18,gray,600);
    txt(two(date.getSeconds()),224,204,23,mint,700,'right');
  } else if (id==='quiet') {
    header('IDLE',gray);
    txt('all',16,92,48,gray); txt('quiet.',16,136,48,gray);
    txt('WAITING FOR AGENT',16,211,12,mint);
  } else if (!data) {
    header('TINYSCREEN',blue);txt('暂无数据',16,110,27);txt('轮播时将自动跳过',16,150,15,gray);
  } else if (id==='codex' || id==='agy') {
    const accent=id==='codex'?blue:mint;
    header(id==='codex'?'CODEX':'ANTIGRAVITY',accent);
    txt(id==='codex'?'订阅剩余':data.name,16,57,23);
    const single=data.windows.length===1;
    const rows=data.windows.slice().sort((a,b)=>a.label==='5H'?-1:b.label==='5H'?1:0).slice(0,2);
    rows.forEach(({label,pct,reset},i)=>{
      const ink=pct<config.danger?'#ff6471':pct<config.warn?'#ffb653':accent;
      const y=single?122:97+i*61;
      txt(label==='WEEK'?'本周剩余':label==='5H'?'5h 剩余':label,16,y,14,gray,600,'left',78);
      txt(pct+'%',224,y-2,single?51:29,ink,700,'right',128);
      box(16,y+(single?32:18),208,8,4,'#273249');
      box(16,y+(single?32:18),208*pct/100,8,4,ink);
      if (reset) txt('重置  '+resetText(reset,now),16,y+(single?55:37),11,gray,500);
    });
    if (id==='agy' && data.secondary?.length) {
      txt('Claude / GPT',16,218,12,gray,600);
      const values=['5H','WEEK'].map(label=>data.secondary.find(w=>w.label===label))
        .filter(Boolean).map(w=>(w.label==='5H'?'5h ':'周 ')+w.pct+'%');
      txt(values.join('   '),224,218,12,gray,600,'right',120);
    } else stamp(data.at,60);
  } else if (id==='network') {
    header('PC  /  NETWORK',mint);
    for (const [i,col,n] of [[0,mint,data.down],[1,blue,data.up]]) {
      const y=67+47*i;
      txt(i?'↑':'↓',16,y,29,col);
      txt(speed(n),49,y,31,white,700,'left',175);
    }
    const peak=Math.max(1024,...data.trend);
    box(16,147,208,49,7,'#111c30');
    data.trend.forEach((n,i)=>{
      const h=2+39*n/peak;
      box(220-(data.trend.length-1-i)*4.23,192-h,2.5,h,1,mint);
    });
    txt('下载趋势',16,217,13,gray,500);txt('最近 '+data.trend.length+' 秒',224,217,13,gray,500,'right');
  } else if (id==='weather') {
    header('open-meteo.com',blue);
    txt(data.city,16,60,22,white,700,'left',136);
    const code=data.code,snow=[71,73,75,77,85,86].includes(code);
    const text=code===0?'晴':code<4?'多云':code<50?'雾':snow?'雪':code>=95?'雷雨':'雨';
    if (code<3) {
      for(let i=0;i<8;i++) {
        let a=Math.PI*i/4;
        line(184+21*Math.cos(a),75+21*Math.sin(a),184+27*Math.cos(a),75+27*Math.sin(a),'#ffd66b',3);
      }
      dot(184,75,15,'#ffd66b');
    }
    if (code>0) {
      dot(168,97,14,white);dot(187,89,22,white);dot(207,97,14,white);
      box(168,94,39,17,0,white);
      if(code>=50) for(let i=0;i<3;i++) {
        if(snow) dot(171+i*16,122,3,white);
        else line(174+i*16,119,170+i*16,126,blue,3);
      }
    }
    txt(data.temp+'°',14,114,58,white,700,'left',136);
    txt(text,221,143,15,blue,600,'right');
    box(16,163,208,33,9,'#1b2841');
    txt('↑ '+data.high+'°   ↓ '+data.low+'°',25,179,15,white,600,'left',100);
    if (Number.isFinite(data.rain)) txt('降水 '+data.rain+'%',215,179,13,blue,600,'right',87);
    stamp(data.at,30);
  }
  return canvas;
}

// Bound even incompressible images to 5763 bytes per WS frame.
function strips(canvas,hero=false) {
  const src=canvas.getContext('2d').getImageData(0,0,240,240).data;
  const parts=[],end=hero?190:240;
  for(let y=hero?38:0;y<end;y+=8) {
    const rows=Math.min(8,end-y),buf=Buffer.allocUnsafe(3+rows*720);
    buf[0]=0x54; buf[1]=y; buf[2]=rows;
    let j=3,last=-1;
    for (let i=y*960;i<(y+rows)*960;i+=4) {
      const color=((src[i]&248)<<8)|((src[i+1]&252)<<3)|(src[i+2]>>3);
      if (last===color && buf[j-3]<255) buf[j-3]++;
      else {
        buf[j++]=1;buf[j++]=color&255;buf[j++]=color>>8;
        last=color;
      }
    }
    parts.push(Buffer.from(buf.subarray(0,j)));
  }
  return parts;
}

// A page must fit in a single ESP8266 WebSocket frame. Index the 255 most
// frequent RGB565 runs. 0xff escapes an unmodified three-byte run.
function fadeFrame(parts) {
  const runs=Buffer.concat(parts.map(p=>p.subarray(3)));
  return packRuns(runs,Buffer.from([0x46]));
}

function packRuns(runs,header) {
  const counts=new Map();
  for(let i=0;i<runs.length;i+=3) {
    const run=runs.readUIntLE(i,3);
    counts.set(run,(counts.get(run)||0)+1);
  }
  const table=[...counts.keys()].filter(k=>counts.get(k)>1)
    .sort((a,b)=>counts.get(b)-counts.get(a)).slice(0,255);
  const codes=new Map(table.map((run,i)=>[run,i]));
  const packet=Buffer.alloc(15*1024);
  header.copy(packet);
  const legacy=header[0]===0x46;
  if(!legacy) packet[3]=table.length;
  table.forEach((run,i)=>packet.writeUIntLE(run,header.length+i*3,3));
  let j=header.length+(legacy?255:table.length)*3;
  for(let i=0;i<runs.length;i+=3) {
    const run=runs.readUIntLE(i,3);
    const code=codes.get(run)??255;
    if(j+(code===255?4:1)>packet.length) return null;
    packet[j++]=code;
    if(code===255) j=packet.writeUIntLE(run,j,3);
  }
  return packet.subarray(0,j);
}

function rgb565(canvas) {
  const src=canvas.getContext('2d').getImageData(0,0,240,240).data;
  const pixels=new Uint16Array(240*240);
  for(let i=0,j=0;i<src.length;i+=4)
    pixels[j++]=((src[i]&248)<<8)|((src[i+1]&252)<<3)|(src[i+2]>>3);
  return pixels;
}

// Merge consecutive changed scanlines into tight windows. This keeps a changing
// number together and leaves fixed arrows, labels and gaps off the SPI bus.
function dirtyRegions(pixels,previous) {
  const regions=[];
  for(let y=0;y<240;y++) {
    const start=y*240;
    let x=0,right=240;
    while(x<right && pixels[start+x]===previous[start+x]) x++;
    if(x===right) continue;
    while(pixels[start+right-1]===previous[start+right-1]) right--;
    const last=regions.at(-1);
    if(last && y<=last.y+last.h+1) {
      right=Math.max(right,last.x+last.w);
      last.x=Math.min(x,last.x);
      last.w=right-last.x;
      last.h=y-last.y+1;
    } else regions.push({x,y,w:right-x,h:1});
  }
  return regions;
}

// 0x52: mode (delta / idle / task center), rectangle count, dictionary size,
// [x,y,w,h] per rectangle, dictionary and run indices. Runs never cross rows.
function regionFrame(pixels,previous,hero=false) {
  const regions=previous?dirtyRegions(pixels,previous):
    [{x:0,y:hero?38:0,w:240,h:hero?152:240}];
  if(!regions.length) return Buffer.alloc(0);
  const header=Buffer.alloc(4+regions.length*4);
  header.set([0x52,previous?0:hero?2:1,regions.length]);
  const area=regions.reduce((n,r)=>n+r.w*r.h,0);
  const runs=Buffer.allocUnsafe(area*3);
  let j=0;
  regions.forEach(({x,y,w,h},k)=>{
    header.set([x,y,w,h],4+4*k);
    for(let row=0;row<h;row++) {
      let i=(y+row)*240+x;
      const end=i+w;
      while(i<end) {
        // A zero count reuses a span of the previous row in the device's
        // line buffer. This is especially effective for vertical chart bars.
        let n=0;
        if(row) while(i+n<end && pixels[i+n]===pixels[i+n-240]) n++;
        if(n>=4) {
          runs[j++]=0; runs[j++]=n; runs[j++]=0;
        } else {
          n=1;
          while(i+n<end && pixels[i+n]===pixels[i]) n++;
          runs[j++]=n; runs[j++]=pixels[i]; runs[j++]=pixels[i]>>8;
        }
        i+=n;
      }
    }
  });
  return packRuns(runs.subarray(0,j),header);
}
module.exports={labels,render,strips,fadeFrame,rgb565,regionFrame};
