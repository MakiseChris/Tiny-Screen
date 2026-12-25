'use strict';
const {defaultCity}=require('./weather-default');

// Separate sample data keeps the test independent of live metrics and sessions.
function sequence(now) {
  const idle=(title,id,data=true)=>({title,page:{id,data},status:{state:'idle'}});
  const hero=(title,state,reason='',prompt='',agent='codex')=>({
    title,page:{id:'hero'},status:{state,reason,prompt,agent,startedAt:now,task:'切换测试 · '+title}
  });
  const work=hero('工作','working');
  const clock=idle('时钟','clock');
  return [
    clock,
    idle('Codex 周额度','codex',{at:now,windows:[{label:'WEEK',pct:95}]}),
    idle('Antigravity 额度','agy',{at:now,windows:[{label:'5H',pct:64}],secondary:[{pct:78}]}),
    idle('天气','weather',{city:defaultCity,code:0,temp:3,high:6,low:-2,rain:10}),
    idle('网速','network',{up:2500000,down:37000000,trend:Array.from({length:42},(_,i)=>3000000+2000000*Math.sin(i*.5))}),
    work,hero('等待审批','your_turn','approval','approval'),
    work,hero('完成','your_turn','done'),clock,
    hero('Antigravity 工作','working','','','antigravity'),
    hero('等待输入','your_turn','approval','input'),
    hero('等待选择','your_turn','approval','choice'),
    hero('错误','error'),idle('静默','quiet')
  ];
}
// Exercise a busy work page and an incoming change during a running scene.
// Keep the standard one-second demonstration unchanged.
function stressSequence(now){
  const demo=sequence(now);
  const clock=demo.find(s=>s.page.id==='clock');
  const quota=demo.find(s=>s.page.id==='codex');
  const work=demo.find(s=>s.status.state==='working');
  const prompt=demo.find(s=>s.status.reason==='approval');
  const done=demo.find(s=>s.status.reason==='done');
  const compact={...work,info:quota.page,hold:1550};
  return [clock,compact,prompt,compact,done,clock,{...quota,hold:220},work,prompt];
}
module.exports={sequence,stressSequence};
