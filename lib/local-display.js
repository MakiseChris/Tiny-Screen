'use strict';
// A bounded snapshot of readings. The board owns rotation, layout and all animation.
const {readings}=require('./work');
const two=n=>String(n).padStart(2,'0');
function measurement({id,seconds,data:d},now){
  const p={id,seconds};
  if(id==='network'){
    p.up=d.up;p.down=d.down;
    p.trend=d.trend.slice(-42).map(Math.round);
  }else if(id==='weather'){
    for(const k of ['city','code','high','low','temp','rain'])p[k]=d[k];
  }else if(id==='codex'||id==='agy'){
    const main=d.windows.find(w=>w.label==='5H')||d.windows.find(w=>w.label==='WEEK')||d.windows[0];
    const other=d.secondary?.[0]||d.windows.find(w=>w!==main);
    p.label=main.label;p.pct=main.pct;
    if(other){p.other=d.secondary?.length?'Claude / GPT':other.label;p.remaining=other.pct;}
    else{
      const t=new Date(main.reset||d.at||now);
      p.reset=!!main.reset;p.time=two(t.getMonth()+1)+'/'+two(t.getDate())+' '+t.toTimeString().slice(0,5);
    }
  }
  return p;
}
function localData(board,s,brightness,now,preview,style){
  const date=new Date(now),{clockStyle,warn,danger}=board.config;
  const {state,kind,reason,version,elapsed,agent,startedAt,index,count,task,headline}=s;
  const data={state,kind,reason,version,elapsed,agent,startedAt,index,count,task:[...(task||'')].slice(0,300).join(''),
    headline,brightness,warn,danger,stacked:!['pulse','pulseLarge'].includes(style||clockStyle),
    theme:style||clockStyle,year:date.getFullYear(),zone:-date.getTimezoneOffset(),
    date:two(date.getMonth()+1)+'/'+two(date.getDate()),day:date.getDay()};
  if(state==='idle'){
    const pages=Array.isArray(preview)?preview:preview?[preview]:board.available(now);
    data.pages=pages.length?pages.map(p=>measurement(p,now)):[{id:'clock'}];
  }else if(state==='working'){
    const t=preview?s:board.sessions?.panelTasks(now).find(t=>t.agent===agent)||s;
    data.stats=readings(t);
    data.limit=preview?{label:'5h 剩余',pct:68}:board.metrics.workQuota(t,now);
  }
  return data;
}
function pushLocal(board,ws,s,brightness,force,now,preview,style){
  // Older local renderers interpret an unknown theme as Pulse.
  if((style||board.config.clockStyle)==='retroLarge' && !ws.retroLarge)style='retro';
  if((style||board.config.clockStyle)==='pulseLarge' && !ws.pulseLarge)style='pulse';
  const data=localData(board,s,brightness,now,preview,style);
  const date=new Date(now),state=data.state;
  const key=JSON.stringify(data);
  if(force||ws.frame!==key){
    const payload=JSON.stringify({type:'status',local:1,clock:date.toTimeString().slice(0,5),
      clockSecond:date.getSeconds(),clockWeather:board.clockWeather(now),data});
    ws.send(payload);
    ws.statusAt=now;ws.frame=key;
    if(ws.info)ws.info.local={bytes:Buffer.byteLength(payload),state,packets:(ws.info.local?.packets||0)+1};
  }
  return true;
}
module.exports={pushLocal,localData};
