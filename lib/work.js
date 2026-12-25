'use strict';

const count=n=>Number.isSafeInteger(n) && n>=0;

// Only retain counters, never response bodies or reasoning. Hooks and logs
// arrive independently, so lastEvent is not a watermark for token samples.
function collectUsage(session,row,at) {
  const codex=session.agent==='codex',prev=session.usage;
  // Antigravity timestamps are rounded down to whole seconds.
  if(at<(codex?session.started:Math.floor(session.started/1000)*1000) || at<prev?.at)return false;
  let input,output,cache,totals,step,model;
  if(codex){
    if(row.type!=='event_msg'||row.payload?.type!=='token_count')return false;
    const info=row.payload.info,last=info?.last_token_usage,total=info?.total_token_usage;
    if(!last && !total)return false;
    if(count(total?.input_tokens)&&count(total.output_tokens)){
      totals={input:total.input_tokens,output:total.output_tokens,cache:total.cached_input_tokens};
    }
    // A session total spans many turns. Start with the latest request only,
    // then take deltas to handle repeated samples and gaps in the log.
    const before=prev?.totals;
    if(totals && before && totals.input>=before.input && totals.output>=before.output){
      input=totals.input-before.input;
      output=totals.output-before.output;
      if(!input&&!output)return false;
      cache=totals.cache-before.cache;
    }else{
      if(!last || at===prev?.at)return false;
      input=last.input_tokens;output=last.output_tokens;cache=last.cached_input_tokens;
    }
  }else{
    if(row.type!=='PLANNER_RESPONSE'||row.status!=='DONE')return false;
    step=row.step_index;
    if(count(step)&&count(prev?.step)?step<=prev.step:at===prev?.at)return false;
    model=typeof row.model==='string'?row.model.slice(0,96):prev?.model;
    input=row.input_tokens;output=row.output_tokens;cache=row.cache_read_tokens;
    if(count(input)&&count(cache))input+=cache;
  }
  if(!count(input)||!count(output))return false;
  const known=count(cache)&&cache<=input&&(!prev||count(prev.cache));
  session.usage={at,totals,step,model,input:(prev?.input||0)+input,
    output:(prev?.output||0)+output,cache:known?(prev?.cache||0)+cache:undefined};
  return true;
}

function compact(n){
  if(n<1000)return String(n);
  const unit=n<999500?1000:1000000;
  return Number((n/unit).toPrecision(3))+(unit===1000?'K':'M');
}

function readings(task) {
  const u=task.usage;
  if(!u)return {speed:'—',total:'—',input:'—',cache:'—'};
  const seconds=Math.max(1,task.elapsed||0);
  return {speed:'≈'+(u.output/seconds).toFixed(1),total:compact(u.output),input:compact(u.input),
    cache:u.input&&count(u.cache)?Math.round(100*u.cache/u.input)+'%':'—'};
}

function workInfo(task,quota,age){
  const data={...readings(task),agent:task.agent,waiting:!task.usage};
  const pages=[{id:'output',seconds:8,data,left:data.speed+' tok/s',right:'输出 '+data.total}];
  if(task.usage)pages.push({id:'input',seconds:4,data,left:'输入 '+data.input,right:'缓存 '+data.cache});
  if(quota)pages.push({id:'quota',seconds:4,data:{...data,...quota},left:quota.label,right:quota.pct+'%'});
  if(data.waiting){pages[0].left='等待用量数据';pages[0].right='— tok/s';}
  const period=pages.reduce((n,p)=>n+p.seconds*1000,0);
  let offset=Math.max(0,age)%period;
  for(const page of pages){
    offset-=page.seconds*1000;
    if(offset<0)return {...page,remaining:-offset};
  }
}

module.exports={collectUsage,readings,workInfo};
