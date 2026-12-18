'use strict';
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const path=require('node:path');
const fs=require('node:fs');

function readCodexUsage(launch=spawn) {
  const local=path.join(process.env.LOCALAPPDATA||'','Programs/OpenAI/Codex/bin/codex.exe');
  const exe=process.platform==='win32' && process.env.LOCALAPPDATA && fs.existsSync(local)?local:'codex';
  return new Promise((resolve,reject)=>{
    const child=launch(exe,['app-server'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    const lines=createInterface({input:child.stdout});
    let done=false,requested=false;
    const timeout=setTimeout(()=>finish(),20000);
    function finish(value){
      if(done)return;
      done=true;
      clearTimeout(timeout);
      lines.close();
      child.stdin.end();
      child.kill();
      if(value)resolve(value);
      else reject(Error('Codex 额度查询失败'));
    }
    child.on('error',()=>finish());
    child.on('close',()=>finish());
    child.stdin.on('error',()=>finish());
    child.stdout.on('error',()=>finish());
    lines.on('error',()=>finish());
    const send=message=>child.stdin.write(JSON.stringify(message)+'\n');
    lines.on('line',line=>{
      if(done)return;
      let msg;
      try { msg=JSON.parse(line); } catch { return; }
      if(msg?.id===1 && !requested){
        if(!msg.result)return finish();
        requested=true;
        send({method:'initialized'});
        send({id:2,method:'account/rateLimits/read',params:null});
      }else if(msg?.id===2 && requested){
        const r=msg.result;
        const limits=r?.rateLimitsByLimitId?.codex || r?.rateLimits;
        if(!limits || (limits.limitId && limits.limitId!=='codex'))return finish();
        const window=w=>w && ({used_percent:w.usedPercent,window_minutes:w.windowDurationMins,resets_at:w.resetsAt});
        finish({limit_id:'codex',primary:window(limits.primary),secondary:window(limits.secondary)});
      }
    });
    send({id:1,method:'initialize',params:{clientInfo:{name:'tinyscreen',title:'TinyScreen',version:'1.0.0'}}});
  });
}
module.exports={readCodexUsage};
