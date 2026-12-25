'use strict';

const DOT_DIGITS = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

const dotColors=['#f5f3eb','#ff581c','#9d9e99','#383935'];
const dotPad=n=>String(n).padStart(2,'0');
const dotShapes={
  ...DOT_DIGITS,
  '%':['11001','11001','00010','00100','01000','10011','10011'],
  '.':['0','0','0','0','0','0','1'],
  '-':['000','000','000','111','000','000','000'],
  '°':['111','101','111','000','000','000','000'],
  ':':['0','0','1','0','1','0','0']
};
const dotIcons={
  approval:['001111100','011000110','110000011','000000011','000001110','000111000','000110000','000000000','000110000','000110000'],
  input:['11000000000','01100000000','00110000000','00011000000','00001100000','00011000000','00110000000','01100011111','11000011111'],
  choice:['00000000100','00000000010','00001111111','00010000010','00100000100','11000000000','00100000100','00010000010','00001111111','00000000010','00000000100'],
  done:['00000000001','00000000011','00000000110','00000001100','10000011000','11000110000','01101100000','00111000000','00010000000'],
  error:['110000011','111000111','011101110','001111100','000111000','001111100','011101110','111000111','110000011'],
  quiet:['000011100','001111000','011110000','111100000','111100000','111110001','011111111','001111110','000111100']
};
function dotRate(n){
  const j=n>=1048576?2:n>=1024?1:0,v=n/1024**j;
  return [v.toFixed(j&&v<100?1:0),['B/s','KB/s','MB/s'][j]];
}
function dotQuota(d){
  return d.windows.find(w=>w.label==='5H')||d.windows.find(w=>w.label==='WEEK')||d.windows[0];
}
function dotCircle(c,x,y,r,color){
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
}

function drawLabel(c,label,dy=0){
  const {size,color,align,value,x,y,width}=label;
  c.font='bold '+size+'px Consolas,"Courier New","Microsoft YaHei",monospace';
  c.fillStyle=dotColors[color];c.textAlign=align;c.textBaseline='middle';
  c.fillText(value,x,y+dy,width);
}

// Each line scrolls inside its own slot. Labels shared by both pages stay put.
function labelSlides(before=[],after=[]){
  const slides=[];
  for(const label of before){
    const fixed=after.some(l=>l.key===label.key);
    slides.push({...label,mode:fixed?0:1});
  }
  for(const label of after){
    if(!before.some(l=>l.key===label.key))slides.push({...label,mode:2});
  }
  for(const label of slides){
    const line=slides.filter(l=>l.slot===label.slot);
    // If the two baselines move apart, each needs only its own line height.
    // If they converge, share the clipping window to prevent collisions.
    const converge=line.some(a=>a.mode===1&&line.some(b=>b.mode===2&&b.y<=a.y));
    const bounds=converge?line:[label];
    label.top=Math.min(...bounds.map(l=>l.y-Math.ceil(l.size*.6)));
    label.bottom=Math.max(...bounds.map(l=>l.y+Math.ceil(l.size*.6)));
  }
  return slides;
}
function slideOffset(label,p){
  const height=label.bottom-label.top;
  const shift=Math.round(height*p*p*(3-2*p));
  return label.mode===0?0:(label.mode===2?height:0)-shift;
}

// Capture the actual coordinates as the page is painted. No screen readback
// or feature detection is needed to animate a change of page.
function drawDotPage(c,page,s,now,age=0,info=null){
  const {id,data:d}=page,date=new Date(now),hm=date.toTimeString().slice(0,5);
  const points=[],phase=Math.floor(age/200);
  points.labels=[];
  c.fillStyle='#000';c.fillRect(0,0,240,240);
  function dot(x,y,r=3,color=0){
    x=Math.round(x);y=Math.round(y);
    points.push([x,y,r,color]);
    dotCircle(c,x,y,r,dotColors[color]);
  }
  function text(value,x,y,size=13,color=0,align='center',width=188){
    if(!value)return;
    const slot=y<48?0:y<80?1:y<145?2:y<190?3:4;
    const label={value,x,y,size,color,align,width,slot};
    label.key=JSON.stringify(label);
    points.labels.push(label);
    drawLabel(c,label);
  }
  function grid(rows,x,y,step,r,color){
    const left=x-(rows[0].length-1)*step/2,top=y-(rows.length-1)*step/2;
    rows.forEach((row,j)=>[...row].forEach((v,k)=>{if(v==='1')dot(left+k*step,top+j*step,r,color)}));
  }
  function number(str,x,y,pitch,width){
    const chars=[...str],cols=chars.reduce((v,ch)=>v+dotShapes[ch][0].length+1,-1);
    const step=Math.min(pitch,width/cols),r=Math.max(1,Math.round(step*.8)/2);
    let left=x-(cols-1)*step/2;
    for(const ch of chars){
      const rows=dotShapes[ch],n=rows[0].length;
      grid(rows,left+(n-1)*step/2,y,step,r,':%°'.includes(ch)?1:0);
      left+=(n+1)*step;
    }
  }
  function orbit(cx,cy,r,n,fn,offset=0){
    for(let j=0;j<n;j++){
      const a=(j+offset)*Math.PI*2/n-Math.PI/2;
      fn(cx+Math.cos(a)*r,cy+Math.sin(a)*r,j);
    }
  }
  function footer(label,value){
    text(label,26,202,13,2,'left',109);text(value,214,202,15,0,'right',77);
  }
  if(id==='clock'){
    const sec=date.getSeconds();
    orbit(120,120,94,60,(x,y,j)=>dot(x,y,j===sec?5:j%5?1.5:2.5,j===sec?1:j<sec?0:3));
    text(['SUN','MON','TUE','WED','THU','FRI','SAT'][date.getDay()]+'  '+dotPad(date.getMonth()+1)+'.'+dotPad(date.getDate()),120,60,13,2);
    number(hm,120,118,7.5,173);
    text(dotPad(sec)+' SEC',120,177,14,1);
    return points;
  }
  const hero=id==='hero',kind=hero?s.kind:id;
  const name=hero?(s.agent==='antigravity'?'ANTIGRAVITY':'CODEX'):
    {codex:'CODEX',agy:'ANTIGRAVITY',weather:'WEATHER',network:'NETWORK',quiet:'STANDBY'}[id];
  const elapsed=s.elapsed||0;
  const time=elapsed>=3600?Math.floor(elapsed/3600)+'h'+dotPad(Math.floor(elapsed/60)%60):
    dotPad(Math.floor(elapsed/60))+':'+dotPad(elapsed%60);
  dot(30,35,4,1);text(name,43,35,14,0,'left',109);
  text(hero?time:hm,214,35,14,2,'right',58);
  if(id==='codex'||id==='agy'){
    const main=dotQuota(d),gemini=id==='agy'&&d.secondary?.length;
    const other=gemini?dotQuota({windows:d.secondary}):d.windows.find(w=>w!==main);
    number(Math.round(main.pct)+'%',120,101,10,184);
    for(let n=0;n<24;n++)dot(28+n*8,154,3,n<Math.round(main.pct*.24)?1:3);
    text((id==='agy'?'GEMINI':main.label)+' LEFT',120,175,12,2);
    if(other)footer(gemini?'Claude / GPT':other.label+' LEFT',other.pct+'%');
    else footer(main.reset?'RESET':'UPDATED',new Date(main.reset||d.at||now).toTimeString().slice(0,5));
  }else if(id==='network'){
    const [v,u]=dotRate(d.down);
    number(v,120,90,8,180);
    text('↓  '+u,120,131,14,1);
    const samples=d.trend.slice(-24),max=Math.max(...samples,1024);
    for(let j=0;j<24;j++){
      const n=samples[j+samples.length-24],h=n==null?0:Math.round(n/max*4);
      for(let k=0;k<=h;k++)dot(28+8*j,177-7*k,2.5,n==null?3:k===h?1:0);
    }
    footer('↑ UPLOAD',dotRate(d.up).join(' '));
  }else if(id==='weather'){
    const v=d.code,sky=v===0?'晴':v<4?'多云':v<50?'雾':[71,73,75,77,85,86].includes(v)?'雪':v>=95?'雷雨':'雨';
    number(Math.round(d.temp)+'°',77,105,9,100);
    if(v===0){
      orbit(176,105,17,14,(x,y)=>dot(x,y,3,1));
      orbit(176,105,31,10,(x,y)=>dot(x,y,3,1),Math.floor(age/1000)*.25);
      orbit(176,105,9,7,(x,y)=>dot(x,y,3,1));
      dot(176,105,3,1);
    }else{
      grid(['00011110000','00110011000','01100001110','11000000011','10000000001','01111111110'],178,98,6.5,2.5,0);
      if(v>=4)for(let n=0;n<4;n++)dot(154+14*n,126+((n+Math.floor(age/1000))%2)*7,3,1);
    }
    text(d.city+'  /  '+sky,120,162,16,0);
    footer('↑ '+d.high+'°  ↓ '+d.low+'°',Number.isFinite(d.rain)?'雨 '+d.rain+'%':'');
  }else{
    if(kind==='working'){
      for(const [r,n,dir] of [[39,28,1],[27,20,-1],[15,12,1]]){
        orbit(120,103,r,n,(x,y,j)=>{
          const k=(j+n-dir*phase%n)%n;
          dot(x,y,k===0?4:3,k<3?1:k<6?3:k<10?2:0);
        });
      }
      dot(120,103,4,1);
    }else if(kind==='stale'){
      orbit(120,103,38,28,(x,y)=>dot(x,y,3.5,2));
      for(let j=0;j<4;j++)dot(120,103-8*j,3,1);
      for(let j=1;j<=3;j++)dot(120+6*j,103+5*j,3,1);
    }else{
      grid(dotIcons[kind],120,103,8,3.5,['approval','error'].includes(kind)?1:0);
    }
    const title=s.custom||({working:'WORKING',approval:'APPROVE?',input:'INPUT',choice:'CHOOSE',stale:'STALE',done:'DONE',error:'ERROR',quiet:'SLEEP'})[kind];
    if(info?.left){
      text(title,120,159,19,0);
      const chars=Array.from(s.task||'执行中'),extra=Math.max(0,chars.length-15);
      const start=Math.min(extra,Math.max(0,Math.floor(age/320)%(extra+9)-4));
      text(chars.slice(start,start+15).join(''),120,180,12,2);
    }else text(title,120,166,24,0);
    if(info){
      const a=info.data;
      if(info.left)footer(info.left,info.right);
      else if(info.id==='weather')footer(a.city,a.temp+'°C');
      else if(info.id==='network')footer('↓ DOWNLOAD',dotRate(a.down).join(' '));
      else footer(info.id==='agy'?'GEMINI':dotQuota(a).label+' LEFT',dotQuota(a).pct+'%');
    }else{
      const message=({approval:'等待审批',input:'等待输入',choice:'等待选择',stale:'长时间无更新',done:'任务完成',error:'运行出错',quiet:'等待任务',working:'执行中'})[kind];
      const task=Array.from(s.task||message),extra=Math.max(0,task.length-12);
      const start=Math.min(extra,Math.max(0,Math.floor(age/320)%(extra+9)-4));
      if(s.count>1){
        text(task.slice(start,start+12).join(''),26,201,13,2,'left',141);
        text(s.index+'/'+s.count,214,201,14,1,'right',43);
      }else text(task.slice(start,start+12).join(''),120,201,14,2);
    }
  }
  return points;
}
// Match nearby emitters before moving them. Split/merge only the excess dots,
// giving each one a zero-radius endpoint so pages with different counts join.
function dotPaths(source,target){
  const length=Math.max(source.length,target.length);
  const expand=points=>Array.from({length},(_,i)=>{
    const p=points[i%points.length];
    return i<points.length?p:[p[0],p[1],0,p[3]];
  });
  const a=expand(source),b=expand(target);
  const cost=(p,q)=>(p[0]-q[0])**2+(p[1]-q[1])**2+16*(p[2]-q[2])**2+(p[3]===q[3]?0:144);
  for(let pass=0;pass<8;pass++){
    let swapped=false;
    for(let i=0;i<length;i++)for(let j=i+1;j<length;j++){
      if(cost(a[i],b[j])+cost(a[j],b[i])<cost(a[i],b[i])+cost(a[j],b[j])){
        const tmp=b[j];b[j]=b[i];b[i]=tmp;swapped=true;
      }
    }
    if(!swapped)break;
  }
  const paths=a.map(([x,y,r,k],i)=>[x,y,2*r,k,b[i][0],b[i][1],2*b[i][2],b[i][3]]);
  paths.labels=labelSlides(source.labels,target.labels);
  return paths;
}
function movingDots(paths,p){
  return paths.map(([x,y,r,k,u,v,s,l])=>{
    const t=Math.min(1,Math.max(0,(p-.12*(x+y)/480)/.88));
    const f=t*t*(3-2*t),bend=.38*f*(1-f);
    const clamp=a=>Math.min(214,Math.max(26,Math.round(a)));
    return [clamp(x+(u-x)*f-(v-y)*bend),clamp(y+(v-y)*f+(u-x)*bend),
      (r+(s-r)*f)/2,k,l,f];
  });
}
function paintMovingDots(c,paths,p){
  c.fillStyle='#000';c.fillRect(0,0,240,240);
  for(const [x,y,r,k,l,f] of movingDots(paths,p)){
    if(r<.45)continue;
    const a=parseInt(dotColors[k].slice(1),16),b=parseInt(dotColors[l].slice(1),16);
    const channels=[16,8,0].map(shift=>Math.round(((a>>shift)&255)*(1-f)+((b>>shift)&255)*f));
    dotCircle(c,x,y,r,'rgb('+channels.join(',')+')');
  }
  for(const label of paths.labels){
    c.save();
    c.beginPath();c.rect(20,label.top,200,label.bottom-label.top);c.clip();
    drawLabel(c,label,slideOffset(label,p));
    c.restore();
  }
}
module.exports={drawDotPage,dotPaths,paintMovingDots,movingDots,drawLabel,slideOffset};
