'use strict';
const {defaultLocation}=require('./weather-default');
const {spawn} = require('node:child_process');
const {readAgyUsage} = require('./agy-usage');
const {readCodexUsage} = require('./codex-usage');
const quotaInterval=30*60*1000;
const agyMinInterval=5*60*1000;
const agyStopDelay=30000;
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const clamp = n => Math.max(0,Math.min(100,Math.round(n)));
function codexQuota(limits,at) {
  if (!limits || (limits.limit_id && limits.limit_id !== 'codex')) return null;
  const windows = [limits.primary, limits.secondary].filter(w => w && Number.isFinite(w.used_percent) && w.window_minutes>0)
    .map(w => ({label:w.window_minutes===10080?'WEEK':w.window_minutes===300?'5H':w.window_minutes+' MIN',
      pct:clamp(100-w.used_percent), reset:(w.resets_at || 0)*1000}));
  return windows.length ? {name:'Codex',at,windows} : null;
}
function agyQuota(output,at) {
  const groups = output.command?.data?.groups;
  if (!Array.isArray(groups)) throw Error('额度格式不可用');
  return groups.map(group => ({
    name:group.name.replace(/ models$/i,'').replace('Claude and GPT','Claude / GPT'),
    at, windows:group.buckets.filter(w=>!w.disabled && Number.isFinite(w.remaining_fraction)).map(w => ({
      label:w.window==='weekly'?'WEEK':w.window.toUpperCase(),
      pct:clamp(w.remaining_fraction*100),reset:Math.max(0,Date.parse(w.reset_time)||0)
    })).filter(w=>!w.reset || w.reset>at)
  })).filter(g=>g.windows.length);
}

async function getJson(url) {
  const res = await fetch(url,{signal:AbortSignal.timeout(12000)});
  if (!res.ok) throw Error('HTTP '+res.status);
  return res.json();
}
async function forecast(city) {
  const location=defaultLocation(city);
  let {lat,lon}=location||{};
  if (!location) {
    const params = new URLSearchParams({name:city,language:'zh',count:'1'});
    const place = (await getJson('https://geocoding-api.open-meteo.com/v1/search?'+params)).results?.[0];
    if (!place) throw Error('未找到城市');
    lat=place.latitude;
    lon=place.longitude;
  }
  const params = new URLSearchParams({latitude:lat,longitude:lon,current:'temperature_2m,weather_code',
    daily:'temperature_2m_max,temperature_2m_min,precipitation_probability_max',timezone:'auto',forecast_days:1});
  const {current,daily} = await getJson('https://api.open-meteo.com/v1/forecast?'+params);
  const temp = current.temperature_2m, high=daily.temperature_2m_max[0], low=daily.temperature_2m_min[0];
  if (![temp,high,low,current.weather_code].every(Number.isFinite)) throw Error('天气数据不完整');
  return {city,lat,lon,at:Date.now(),temp:Math.round(temp),high:Math.round(high),low:Math.round(low),
    rain:daily.precipitation_probability_max[0],code:current.weather_code};
}

class Metrics {
  constructor(folder) {
    this.folder=folder;
    this.history=[];
    this.cache={};
    this.errors={};
    this.next={};
    this.busy=new Set();
    this.paused=new Set();
    this.startedAt=Date.now();
    if (folder) {
      this.file=path.join(folder,'metrics.json');
      try { this.cache=JSON.parse(fs.readFileSync(this.file,'utf8')) || {}; } catch {}
    }
  }
  persist() {
    if (!this.file) return;
    try {
      fs.mkdirSync(this.folder,{recursive:true});
      fs.writeFileSync(this.file+'.tmp',JSON.stringify(this.cache));
      fs.renameSync(this.file+'.tmp',this.file);
    } catch(e) { console.warn('Metrics cache:',e.message); }
  }
  capture(limits,at) {
    if (this.paused.has('codex') || !Number.isFinite(at) || at <= (this.cache.codex?.at || 0)) return;
    const value=codexQuota(limits,at);
    if (value) {
      this.cache.codex=value;
      delete this.cache.codexRetry;
      delete this.errors.codex;
      this.changed=true;
      return true;
    }
  }
  async refreshCodex(now=Date.now(),read=readCodexUsage){
    const previous=this.cache.codex?.at;
    const retry=this.cache.codexRetry;
    if(this.busy.has('codex') || now-(previous||this.startedAt)<quotaInterval || now<retry?.at)return;
    this.busy.add('codex');
    try {
      const limits=await read();
      if(this.paused.has('codex') || this.cache.codex?.at!==previous)return;
      if(!this.capture(limits,now))throw Error('empty');
    }catch{
      if(this.paused.has('codex') || this.cache.codex?.at!==previous)return;
      const delay=Math.min((retry?.delay||quotaInterval)*2,8*quotaInterval);
      this.cache.codexRetry={at:now+delay,delay};
      this.errors.codex='额度查询失败，已延后重试';
      this.changed=true;
    }finally{
      this.busy.delete('codex');
      if(this.changed){this.persist();this.changed=false;}
    }
  }
  noteAgyStop(now=Date.now()) {
    if (this.paused.has('antigravity')) return;
    // Only store a deadline. The regular tick checks the screen and settings
    // again before launching anything, including after a restart.
    // A stream of short tasks must not defer the refresh indefinitely.
    this.agyBatchUntil ??= now+agyMinInterval;
    this.cache.agyDue=Math.min(now+agyStopDelay,this.agyBatchUntil);
    this.changed=true;
  }
  async refreshAgy(now=Date.now(),read=readAgyUsage) {
    if (this.busy.has('agy') || this.paused.has('antigravity')) return;
    const {agy,agyDue,agyRetry}=this.cache;
    const last=agy?.[0]?.at;
    if (now<agyRetry?.at || (last && now-last<agyMinInterval)) return;
    const stale=!last || now-last>=quotaInterval ||
      agy.some(g=>g.windows.some(w=>w.reset>0 && w.reset<=now));
    if (agyDue ? now<agyDue : !stale && !agyRetry) return;
    this.agyBatchUntil=undefined;
    this.busy.add('agy');
    try {
      const output=await read();
      if (this.paused.has('antigravity')) return;
      const groups=agyQuota(JSON.parse(output),now);
      if (!groups.some(group=>/gemini/i.test(group.name))) throw Error('Missing Gemini quota');
      this.cache.agy=groups;
      // A Stop received during the query still needs a later refresh.
      if (this.cache.agyDue===agyDue) delete this.cache.agyDue;
      delete this.cache.agyRetry;
      delete this.errors.agy;
    } catch (e) {
      if (this.paused.has('antigravity')) return;
      // Never log raw CLI output, account data or process arguments.
      if (this.file) console.warn('Antigravity quota:',e.killed?'timeout':e.code || e.name);
      const delay=agyRetry ? Math.min(agyRetry.delay*2,60*60*1000) : agyMinInterval;
      this.cache.agyRetry={at:now+delay,delay};
      this.errors.agy='暂时无法获取 Antigravity 额度，已延后重试';
    } finally {
      this.busy.delete('agy');
    }
    this.persist();
  }
  async load(key,interval,read) {
    if (this.busy.has(key) || Date.now() < this.next[key]) return;
    this.busy.add(key);
    try {
      const data=await read();
      this.cache[key]=data;
      delete this.errors[key];
      this.next[key]=Date.now()+interval;
      this.persist();
    } catch(e) {
      this.errors[key]=e.message;
      this.next[key]=Date.now()+120000;
    } finally { this.busy.delete(key); }
  }
  tick(config,screenOnline=false) {
    if (this.changed) { this.persist(); this.changed=false; }
    const enabled = id => config.pages.some(p=>p.id===id && p.enabled);
    if(!this.paused.has('codex') && screenOnline && enabled('codex'))this.refreshCodex();
    if(!this.paused.has('antigravity') && screenOnline && enabled('agy'))this.refreshAgy();
    if (enabled('weather') && config.city) {
      if (this.city!==config.city) { this.city=config.city; this.next.weather=0; }
      this.load('weather',900000,async()=>{
        const city=this.city;
        const value=await forecast(city);
        if (city !== this.city) throw Error('城市已变更');
        return value;
      });
    }
    if (enabled('network') && !this.worker && Date.now() >= (this.next.network||0)) this.network();
    if (!enabled('network') && this.worker) this.worker.kill();
  }
  network() {
    if (process.platform!=='win32') { this.errors.network='仅支持 Windows'; return; }
    const worker=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command','-'],
      {windowsHide:true,stdio:['pipe','pipe','ignore']});
    this.worker=worker;
    worker.stdin.on('error',()=>{});
    // A single sampler exits when the parent's stdin pipe closes.
    worker.stdin.write("$parentId="+process.pid+"\n");
    worker.stdin.write("$ErrorActionPreference='Stop'\n");
    worker.stdin.write("while (Get-Process -Id $parentId -ErrorAction SilentlyContinue) { $rows=@(); foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) { if ($nic.OperationalStatus -eq 'Up' -and $nic.NetworkInterfaceType -in 'Wireless80211','Ethernet' -and $nic.GetIPProperties().GatewayAddresses.Count -gt 0 -and $nic.Description -notmatch 'Virtual|VMware|Tunnel|VPN|TAP-Windows') { $stats=$nic.GetIPv4Statistics(); $rows+=($nic.Id+','+$stats.BytesReceived+','+$stats.BytesSent) } }; [Console]::WriteLine(($rows -join ';')); Start-Sleep -Milliseconds 1000 }\n\n");
    let prev={},stamp=0;
    readline.createInterface({input:worker.stdout}).on('line',line=>{
      const now=Date.now(), dt=(now-stamp)/1000;
      const current={};
      let down=0,up=0,valid=false;
      for (const row of line.split(';')) {
        const [id,rx,tx]=row.split(',');
        if (!rx || !tx || !Number.isFinite(+rx) || !Number.isFinite(+tx)) continue;
        current[id]=[+rx,+tx];
        if (prev[id] && dt>0 && dt<6) {
          down+=Math.max(0,+rx-prev[id][0])/dt;
          up+=Math.max(0,+tx-prev[id][1])/dt;
          valid=true;
        }
      }
      if (valid) {
        this.history.push({at:now,down:Math.round(down),up:Math.round(up)});
        if (this.history.length>48) this.history.shift();
        delete this.errors.network;
      }
      prev=current;
      stamp=now;
    });
    worker.on('error',()=>{ this.errors.network='网速采样不可用'; });
    worker.on('close',()=>{ this.worker=null; this.next.network=Date.now()+30000; });
  }
  close() { this.worker?.kill(); }
  quotaStatus(sources,now=Date.now()) {
    const status = id => {
      const at = sources[id]?.at || 0;
      const failed = this.errors[id] || this.cache[id+'Retry']?.at>now;
      const mode = this.busy.has(id) ? 'loading' : failed ? 'error' : !at ? 'empty'
        : now-at >= quotaInterval ? 'cached' : 'ready';
      return {mode,at};
    };
    return {codex:status('codex'),antigravity:status('agy')};
  }
  workQuota(task,now) {
    const {agent,usage}=task;
    if(this.paused.has(agent))return;
    let group;
    if(agent==='codex')group=this.cache.codex;
    if(agent==='antigravity'){
      const family=/gemini|claude|gpt/i.exec(usage?.model)?.[0].toLowerCase();
      if(!family)return;
      group=this.cache.agy?.find(g=>g.name.toLowerCase().includes(family));
    }
    if(!group)return;
    const valid=group.windows.filter(w=>Number.isFinite(w.pct)&&(w.reset?w.reset>now:now-group.at<=2*quotaInterval));
    const w=valid.find(w=>w.label==='5H')||valid.find(w=>w.label==='WEEK')||valid[0];
    if(!w)return;
    const window=w.label==='5H'?'5h':w.label==='WEEK'?'本周':w.label;
    return {label:(agent==='codex'?'Codex':group.name)+' '+window+' 剩余',pct:w.pct};
  }
  pages(config,now=Date.now()) {
    const valid = g=>g && {...g, windows:g.windows.filter(w=>!w.reset || w.reset>now)};
    const codex=valid(this.cache.codex);
    const agy=(this.cache.agy||[]).map(valid).filter(g=>g.windows.length);
    const gemini=agy.find(g=>/gemini/i.test(g.name));
    const secondary=agy.find(g=>/claude|gpt/i.test(g.name) && now-g.at<=2*quotaInterval);
    const weather=this.cache.weather;
    const last=this.history.at(-1);
    return {
      clock:true,quiet:true,
      codex:!this.paused.has('codex') && codex?.windows.length ? codex : null,
      agy:!this.paused.has('antigravity') && gemini?{...gemini,secondary:secondary?.windows}:null,
      weather:weather && weather.city===config.city && now-weather.at<3600000 ? weather:null,
      network:last && now-last.at<6000 ? { ...last,trend:this.history.map(h=>h.down) }:null
    };
  }
}
module.exports={Metrics,forecast,codexQuota,agyQuota};
