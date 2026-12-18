/* Run node previews/themes.js to rebuild the offline demo and comparison. */
const fs = require('node:fs');
const {createCanvas,GifEncoder} = require('@napi-rs/canvas');
process.chdir(__dirname);
const clocks = fs.readFileSync('../lib/clocks.js','utf8');
const dotCode=fs.readFileSync('../lib/dots.js','utf8');
const {dotPaths,paintMovingDots}=require('../lib/dots');
const clockCode=dotCode.slice(0,dotCode.indexOf('module.exports'))+
  clocks.slice(clocks.indexOf('const two'),clocks.indexOf('function renderClock'));

function studio(createCanvas,renderTheme,transition){
  const names = ['时钟','Codex 额度','Antigravity 额度','大连天气','实时网速','工作中','工作简报','等待审批','等待输入','等待选择','长时间无更新','已完成','出错','静默'];
  function screen(term,i,t,date){
    const tick=Math.floor(t/1000), id=['clock','codex','agy','weather','network'][i]||(i===13?'quiet':'hero');
    const kind=['working','working','approval','input','choice','stale','done','error'][i-5];
    const status={kind,agent:[8,9].includes(i)?'antigravity':'codex',task:'TinyScreen',count:2,index:1,
      elapsed:([84,84,8,14,11,365,156,108][i-5]||0)+(i<11?tick:0)};
    const samples=[
      true,{windows:[{label:'5H',pct:82,reset:+date+7200000},{label:'WEEK',pct:57}]},
      {windows:[{label:'5H',pct:64}],secondary:[{pct:78}],at:+date},
      {city:'大连',code:0,temp:3,high:6,low:-2,rain:10},
      {down:(35.3+Math.sin(tick*.7)*3)*1048576,up:(2.4+Math.sin(tick)*.3)*1048576,
       trend:Array.from({length:42},(_,j)=>{const n=j+tick;return 1e6*(15+7*Math.sin(n*.35)+5*Math.cos(n*.93))})}
    ];
    const index=[1,2,4,3][Math.floor(t/1500)%4];
    const info=i===6?{id:['','codex','agy','weather','network'][index],data:samples[index]}:null;
    return renderTheme(term==='dots'?'dots':term?'terminal':'retro',{id,data:samples[i]},status,+date,t,info);
  }
  let routes;
  function paint(c,term,old,i,t,age,date,reduce=false){
    const next=screen(term,i,t,date);
    const urgent=[7,8,9,12].includes(i);
    const duration=term==='dots'?(urgent?320:520):(urgent?240:360);
    if(reduce||age>=duration||old===i){c.drawImage(next,0,0);return}
    const prev=screen(term,old,t,date);
    if(term!=='dots'&&old+i===11&&(old===5||old===6)){
      c.drawImage(prev,0,0);c.globalAlpha=age/duration;c.drawImage(next,0,0);c.globalAlpha=1;return;
    }
    if(term==='dots'){
      if(!routes||routes.old!==old||routes.i!==i||age<routes.age)
        routes={old,i,paths:dotPaths(prev.dots,next.dots)};
      routes.age=age;
      paintMovingDots(c,routes.paths,age/duration);
      return;
    }
    const bitmap=canvas=>canvas.getContext('2d').getImageData(0,0,240,240);
    const dest=bitmap(next);
    const words=new Uint32Array(dest.data.buffer);
    words.set(transition(new Uint32Array(bitmap(prev).data.buffer),words,term,age/duration));
    next.getContext('2d').putImageData(dest,0,0);
    c.drawImage(next,0,0);
  }
  return {names,paint};
}

const {renderTheme,transition}=require('../lib/themes');
const demo=studio(createCanvas,renderTheme,transition);

// Use the same 3 × 3 arrangement as the firmware's Pulse preview.
if (process.argv.includes('--readme')) {
  const date = new Date(2026,11,14,9,41,35);
  const scenes = [5,4,0,1,2,3,7,11,12];
  const dir = '../docs/themes';
  fs.mkdirSync(dir,{recursive:true});
  for (const [name,style] of [['retro',false],['dots','dots'],['terminal',true]]) {
    const sheet = createCanvas(732,732);
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#28292b';
    ctx.fillRect(0,0,732,732);
    scenes.forEach((scene,n)=>{
      ctx.save();
      ctx.translate(n%3*246,Math.floor(n/3)*246);
      demo.paint(ctx,style,scene,scene,400,500,date);
      ctx.restore();
    });
    fs.writeFileSync(dir+'/'+name+'.png',sheet.toBuffer('image/png'));
  }
  process.exit(0);
}

const themeCode=fs.readFileSync('../lib/themes.js','utf8');
const source=clockCode+clocks.slice(clocks.indexOf('function renderClock'),clocks.indexOf('module.exports'))+
  themeCode.slice(themeCode.indexOf('const themed'),themeCode.indexOf('module.exports'))+
  '\nconst demo=('+studio.toString()+')(createCanvas,renderTheme,transition);';
const date=new Date(2026,11,15,14,36,28);
function sheet(list,columns,file){
  const canvas=createCanvas(columns*254+14,Math.ceil(list.length/columns)*254+14),c=canvas.getContext('2d');
  c.fillStyle='#111516';c.fillRect(0,0,canvas.width,canvas.height);
  list.forEach(([i,term],n)=>{
    c.save();c.translate(14+n%columns*254,14+Math.floor(n/columns)*254);
    if(i==='rain')c.drawImage(renderTheme('dots',{id:'weather',data:{city:'上海',temp:12,code:63,rain:80,high:16,low:8}}, {},+date),0,0);
    else demo.paint(c,term,i,i,400,500,date);
    c.restore();
  });
  fs.writeFileSync(file,canvas.toBuffer('image/png'));
}
sheet(demo.names.flatMap((_,i)=>[[i,false],[i,true]]),4,'themes-all.png');
sheet([0,1,5,7].flatMap(i=>[[i,false],[i,true]]),4,'themes-sample.png');
sheet([0,1,2,3,'rain',4,5,6,7,8,9,10,11,12,13].map(i=>[i,'dots']),5,'dots-all.png');

function controls(){
  const contexts=Array.from(document.querySelectorAll('canvas'),el=>el.getContext('2d'));
  const nav=document.querySelector('nav'),play=document.querySelector('#play');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let auto=!reduced,old=0,i=0,start=performance.now(),last=-Infinity;
  const buttons=demo.names.map((name,index)=>{
    const b=document.createElement('button');
    b.textContent=name;b.onclick=()=>select(index,false);nav.append(b);return b;
  });
  function update(){
    buttons.forEach((b,n)=>b.setAttribute('aria-pressed',String(n===i)));
    play.textContent=auto?'暂停轮播':'开始轮播';
    document.querySelector('output').textContent=String(i+1).padStart(2,'0')+' / 14   ·   '+demo.names[i];
  }
  function select(index,run){
    old=i;i=(index+buttons.length)%buttons.length;start=performance.now();auto=run;update();
  }
  play.onclick=()=>{auto=!auto;if(auto)select(i,true);else update()};
  document.querySelector('#prev').onclick=()=>select(i-1,false);
  document.querySelector('#next').onclick=()=>select(i+1,false);
  window.onkeydown=e=>{
    if(e.key==='ArrowRight'||e.key==='ArrowLeft')select(i+(e.key==='ArrowRight'?1:-1),false);
  };
  function frame(now){
    if(auto&&now-start>(i===6?6200:3000))select(i+1,true);
    const age=Math.max(0,now-start);
    if(age<540||now-last>=195){
      const d=new Date();
      contexts.forEach((c,n)=>demo.paint(c,n===2?'dots':n===1,old,i,reduced?0:age,age,d,reduced));
      last=now;
    }
    requestAnimationFrame(frame);
  }
  update();requestAnimationFrame(frame);
}
fs.writeFileSync('themes.html',`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TinyScreen · 主题预览</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101313;color:#ecefe9;font:14px system-ui,"Microsoft YaHei",sans-serif}
main{max-width:820px;margin:5vh auto;padding:0 16px}header,section,footer{display:flex;align-items:center;justify-content:space-between;gap:10px}
header{border-bottom:1px solid #333938;padding-bottom:16px}strong{letter-spacing:2px;font:700 16px monospace}output{color:#a6e1bd;white-space:pre}
section{justify-content:space-evenly;margin:28px auto}figure{text-align:center;margin:0;min-width:0}canvas{display:block;width:min(100%,320px);height:auto;image-rendering:pixelated;box-shadow:0 14px 35px #0006;border-radius:6%}
figcaption{margin:16px 0 0;font-size:16px}small{display:block;color:#98a4a0;margin-top:5px;font-size:12px}
footer{justify-content:center;margin:20px 0}button{color:#dce5e1;background:#1c2221;border:1px solid #343d3a;border-radius:7px;padding:10px 5px;cursor:pointer;font:inherit}
button:hover{border-color:#96bca7}button[aria-pressed=true],#play{background:#c1eccf;color:#142219;border-color:transparent}
footer button{min-width:82px}nav{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}p{text-align:center;color:#98a4a0;font-size:12px;margin:20px auto}
@media(max-width:740px){nav{grid-template-columns:repeat(3,1fr)}body{font-size:12px}main{margin:3vh auto}small{font-size:11px}}
</style>
<main><header><strong>TinyScreen</strong><output></output></header>
<section><figure><canvas width="240" height="240"></canvas><figcaption>复古掌机<small>淡出淡入 · 固定分割线</small></figcaption></figure>
<figure><canvas width="240" height="240"></canvas><figcaption>终端监视<small>淡出淡入 · 固定分割线</small></figcaption></figure>
<figure><canvas width="240" height="240"></canvas><figcaption>极简点阵<small>点阵移动 · 520 ms</small></figcaption></figure></section>
<footer><button id="prev">← 上一页</button><button id="play"></button><button id="next">下一页 →</button></footer>
<nav></nav><p>点击场景或按 ← → 停留查看 · 时钟使用本机时间，其余为演示数据</p></main>
<script>function createCanvas(w,h){const el=document.createElement('canvas');el.width=w;el.height=h;return el}
${source}
(${controls.toString()})();
</script></html>`);
const gif=new GifEncoder(504,240), pair=createCanvas(504,240),g=pair.getContext('2d');
// Reserve the exact rule colors before GIF quantization, otherwise the
// encoder can change a stationary green line by a few levels per frame.
function gifPixels(){
  const pixels=new Uint32Array(g.getImageData(0,0,504,240).data.buffer);
  const counts=new Map();
  for(const color of pixels)counts.set(color,(counts.get(color)||0)+1);
  const palette=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)).slice(0,254);
  palette.push(pixels[49*504+100],pixels[41*504+364]);
  const nearest=new Map(palette.map(c=>[c,c]));
  for(const color of counts.keys()){
    if(nearest.has(color))continue;
    let best=Infinity;
    for(const c of palette){
      const distance=((color&255)-(c&255))**2+((color>>8&255)-(c>>8&255))**2+((color>>16&255)-(c>>16&255))**2;
      if(distance<best){nearest.set(color,c);best=distance}
    }
  }
  return new Uint8Array(pixels.map(c=>nearest.get(c)).buffer);
}
const order=[0,1,4,5,7,11,0];
let ms=0;
order.forEach((i,index)=>{
  const old=order[index-1]??i;
  for(const t of [...(index?[0,40,80,120,160,200,240,280,320,360]:[]),400,600,800,1000,1200,1400]){
    g.fillStyle='#101313';g.fillRect(0,0,504,240);
    for(const term of [false,true]){
      g.save();if(term)g.translate(264,0);
      demo.paint(g,term,old,i,t,t,new Date(+date+ms));g.restore();
    }
    const delay=t<400?40:200;
    gif.addFrame(gifPixels(),504,240,{delay});
    ms+=delay;
  }
});
fs.writeFileSync('themes.gif',gif.finish());

const dotGif=new GifEncoder(240,240),dc=createCanvas(240,240).getContext('2d');
const tour=[0,1,3,4,5,7,11,0];
for(const [index,i] of tour.entries()){
  const old=tour[index-1]??i;
  for(let t=0;t<1600;t+=40){
    demo.paint(dc,'dots',old,i,t,t,new Date(+date+index*1600+t));
    dotGif.addFrame(new Uint8Array(dc.getImageData(0,0,240,240).data.buffer),240,240,{delay:40});
  }
}
fs.writeFileSync('dots.gif',dotGif.finish());
