'use strict';
const {createCanvas}=require('@napi-rs/canvas');
const {retroBase,draw7Seg,compactTerminalGreens}=require('./clocks');
const {labels}=require('./screen');
const {readings}=require('./work');
const pulse=require('./pulse');
const white='#f5f3eb',orange='#ff581c',green='#28ed8c',dark='#1c2616',lcd='#a2b384';
const pad=n=>String(n).padStart(2,'0');
const words={working:'WORKING',done:'DONE',approval:'APPROVE?',input:'INPUT',choice:'CHOOSE',stale:'STALE',error:'ERROR'};

function renderSplit(style,tasks,t){
  if(style==='pulse'||style==='pulseMono')return pulse.split(tasks,t);
  const canvas=createCanvas(240,240),c=canvas.getContext('2d');
  const box=(x,y,w,h,k)=>{c.fillStyle=k;c.fillRect(x,y,w,h)};
  function text(value,x,y,size,color,width,align='left'){
    c.font='bold '+size+'px Consolas,"Courier New","Microsoft YaHei",monospace';
    c.fillStyle=color;c.textAlign=align;c.textBaseline='middle';c.fillText(value,x,y,width);
  }
  function ticker(value,x,y,width,color){
    c.font='bold 12px Consolas,"Courier New","Microsoft YaHei",monospace';
    const extra=Math.max(0,Math.ceil(c.measureText(value).width)-width);
    const offset=Math.min(extra,Math.max(0,Math.floor(t/50)%(extra+48)-24));
    c.save();c.beginPath();c.rect(x,y-10,width,20);c.clip();
    text(value,x-offset,y,12,color,width+extra);
    c.restore();
  }
  function dot(x,y,r,color){
    c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
  }
  function pixel(rows,x,y,unit,k){
    rows.forEach((row,i)=>[...row].forEach((v,j)=>{if(v==='1')box(x+j*unit,y+i*unit,unit,unit,k)}));
  }
  const retro=style==='retro',dots=style==='dots';
  box(0,0,240,240,'#000');
  if(retro){
    retroBase(c,true);
  }else if(dots){
    for(let j=0;j<26;j++)dot(20+j*8,120,1.25,'#464743');
  }else box(16,120,208,1,'#18653c');
  tasks.forEach((s,i)=>{
    c.save();c.translate(0,i*(retro?99:116));
    const phase=Math.floor(t/200)+i*3;
    const name=s.agent.toUpperCase(),minutes=Math.floor(s.elapsed/60);
    const clock=minutes>=60?Math.floor(minutes/60)+'h'+pad(minutes%60):pad(minutes)+':'+pad(s.elapsed%60);
    const {speed,total}=readings(s),num=s.usage?speed.slice(1):'—';
    const run=s.kind==='working',done=s.kind==='done',task=s.task||s.headline||words[s.kind];
    const alert=s.headline && s.headline!==labels[s.kind]?s.headline:words[s.kind];
    if(retro){
      box(25,26,23,15,dark);text('P'+(i+1),36,34,12,lcd,19,'center');
      text(name,54,34,13,dark,111);text(clock,214,34,14,dark,43,'right');
      if(run&&s.usage){
        let x=26;
        const width=Math.min(18,Math.floor(68/(num.length-1))-4);
        for(const ch of num){
          if(ch==='.'){box(x,78,5,5,dark);x+=9;}
          else {draw7Seg(c,x,51,width,32,3,ch,dark,'#91a175');x+=width+4;}
        }
        text('tok/s',107,77,13,dark,44);
      }else text(alert,26,68,done?28:25,dark,118);
      const y=51+(phase%4<2?2:0);
      pixel(['00000100000','00000100000','01111111110','11000000011','11000000011','11000000011','11000000011','01111111110','00011111000','00111111100','00110001100'],166,y,3,dark);
      for(const x of [175,187])box(x,y+12,3,phase%17===0?2:6,dark);
      box(163,y+12,3,9,dark);box(199,y+12,3,9,dark);
      if(!run)text(done?'+':'?',208,54,15,dark,10,'center');
      ticker(task,25,102,119,dark);text('OUT '+total,215,102,13,dark,67,'right');
    }else if(dots){
      dot(21,25,3.5,orange);text(name,33,25,14,white,120);text(clock,219,25,14,'#bdbeb6',54,'right');
      if(run){
        for(const [radius,n,dir] of [[22,18,1],[12,10,-1]]){
          for(let j=0;j<n;j++){
            const a=2*Math.PI*j/n,dist=(j+dir*phase+n*50)%n;
            dot(45+radius*Math.sin(a),64-radius*Math.cos(a),dist===0?3.3:2.3,dist<3?orange:dist<6?'#676764':white);
          }
        }
        dot(45,64,2.8,orange);
        text(num,90,64,35,white,80);text('tok/s',218,71,14,orange,44,'right');
      }else{
        pixel(done?['00001','00010','10100','01000']:['00100','00100','00100','00000','00100'],32,51,6,orange);
        text(alert,87,65,26,white,131);
      }
      ticker(task,19,102,117,'#bdbeb6');text('OUT '+total,219,102,13,white,74,'right');
    }else{
      text('> JOB://'+name,17,25,13,green,150);
      box(176,16,47,18,'#04341c');text(clock,199,25,13,green,45,'center');
      text(run?num:alert,16,62,run?36:26,'#daffea',run?83:137);
      if(run)text('tok/s',102,70,14,green,42);
      for(let j=0;j<8;j++){
        const h=run?5+Math.round(24*Math.sin(phase*.4+j*.46)**2):done?24:7;
        box(160+8*j,78-h,5,h,j<=phase%8?green:'#125735');
      }
      ticker('$ '+task,17,99,128,'#9cfcbe');text('OUT '+total,223,99,13,green,74,'right');
    }
    c.restore();
  });
  if(style==='terminal')compactTerminalGreens(c);
  return canvas;
}

module.exports={renderSplit};
