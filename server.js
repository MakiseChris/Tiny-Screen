'use strict';

const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const { access, isLocal } = require('./lib/access');

const PORT = Number(process.env.PORT) || 8765;
const HOST = '127.0.0.1';
const DONE_AUTO_CLEAR_MS =
  process.env.DONE_AUTO_CLEAR_MS !== undefined &&
  process.env.DONE_AUTO_CLEAR_MS.trim() !== '' &&
  Number.isFinite(Number(process.env.DONE_AUTO_CLEAR_MS))
    ? Math.max(0, Number(process.env.DONE_AUTO_CLEAR_MS))
    : 10000;
const VALID_STATES = new Set(['idle', 'working', 'your_turn', 'error']);
const VALID_REASONS = new Set(['', 'done', 'approval']);

const { Sessions } = require('./lib/sessions');
const { syncAgents } = require('./lib/agents');
const { Transcripts, restore, checkpoint } = require('./lib/recovery');
const stateFile = require.main === module ? path.join(require('./lib/paths').runtime,'sessions.json') : '';
const sessions = new Sessions({
  doneMs: DONE_AUTO_CLEAR_MS,
  staleMs: Number(process.env.STALE_MS) || 300000,
  rotateMs: Math.max(1000, Number(process.env.ROTATE_MS) || 5000),
  ...(stateFile ? restore(stateFile) : {}),
});
const installed = require('node:fs').existsSync(path.join(__dirname,'installed.json'));
const watchLogs = process.env.TINYSCREEN_LOGS === '1' || (installed && process.env.TINYSCREEN_LOGS !== '0');
const logs = stateFile && watchLogs ? new Transcripts(sessions) : null;
sessions.select();
const {Dashboard}=require('./lib/dashboard');
const link=require('./lib/screen-link');
const dashboard=new Dashboard(stateFile ? path.dirname(stateFile) : null,sessions);
if (logs) logs.onQuota=(value,at)=>dashboard.metrics.capture(value,at);
const status=()=>dashboard.status(sessions.snapshot());

function normalizeStateAndReason(rawState, rawReason) {
  const cleanedState =
    typeof rawState === 'string' ? rawState.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  const cleanedReason =
    typeof rawReason === 'string' ? rawReason.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';

  let state = cleanedState;
  let inferredReason = '';

  if (cleanedState === 'done' || cleanedState === 'completed' || cleanedState === 'finished') {
    state = 'your_turn';
    inferredReason = 'done';
  } else if (
    cleanedState === 'approval' ||
    cleanedState === 'approve' ||
    cleanedState === 'needs_approval' ||
    cleanedState === 'waiting' ||
    cleanedState === 'attention'
  ) {
    state = 'your_turn';
    inferredReason = 'approval';
  }

  let reason = '';
  if (state === 'your_turn') {
    const candidate = cleanedReason || inferredReason;
    if (
      candidate === 'approval' ||
      candidate === 'approve' ||
      candidate === 'permission' ||
      candidate === 'choice' ||
      candidate === 'input' ||
      candidate === 'question'
    ) {
      reason = 'approval';
    } else {
      reason = 'done';
    }
  }

  return { state, reason };
}

function normalizeAgent(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().slice(0, 40);
}

function normalizeTask(raw) {
  if (raw == null) return '';
  return String(raw).replace(/\s+/g, ' ').trim().slice(0, 300);
}

function formatClock(ts = Date.now()) {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      const isIPv4 = addr.family === 'IPv4' || addr.family === 4;
      if (!isIPv4 || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local

      let score = 0;
      const lowerName = name.toLowerCase();

      // Prefer typical home/office Wi-Fi & Ethernet adapters
      if (/(wi-?fi|wlan|wireless|en0|eth0|ethernet|以太网|无线)/i.test(lowerName)) {
        score += 40;
      }
      // Deprioritize virtual / VPN / WSL / container adapters
      if (/(vethernet|wsl|hyper-v|docker|vmware|virtualbox|vbox|tailscale|zerotier|tun|tap|wg|utun|loopback|clash|mihomo|sing-box|meta)/i.test(lowerName)) {
        score -= 80;
      }
      // Prefer RFC1918 private LAN ranges (especially 192.168.x.x)
      if (addr.address.startsWith('192.168.')) {
        score += 30;
      } else if (addr.address.startsWith('10.')) {
        score += 20;
      } else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr.address)) {
        score += 10;
      }

      candidates.push({ name, address: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer:true, maxPayload:64*1024 });
const sharing=access({app,server,wss,addresses:getLanAddresses,folder:stateFile && path.dirname(stateFile)});
app.use(express.json({ limit: '64kb' }));

app.use('/flash/tools', express.static(path.join(__dirname, 'node_modules/esp-web-tools/dist/web')));
app.get('/flash/address.json', (req, res) => {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
    return res.sendStatus(403);
  }
  res.set('Cache-Control', 'no-store');
  res.json({ addresses: sharing.active() });
});
dashboard.mount(app,wss,sharing.active,publish,ws=>sharing.project(status(),ws?.remote));
sharing.mount();
app.use(express.static(path.join(__dirname, 'public')));

const forScreen = ws => sharing.project(status(),ws.remote);
function packet(ws) {
  return JSON.stringify({ type: 'status', clock: formatClock().slice(0,5), data: forScreen(ws) });
}

let pending;
function broadcastStatus(deviceOnly = false) {
  for (const client of wss.clients) {
    if ((deviceOnly && !client.device) || client.readyState !== WebSocket.OPEN) continue;
    if(client.v3) dashboard.push(client,forScreen(client),true);
    else client.send(packet(client));
  }
}

function publish() {
  clearTimeout(pending);
  pending = null;
  broadcastStatus();
}

function refresh() {
  const prev = sessions.visible;
  if (!sessions.select()) return;
  const next = sessions.visible;
  console.log(`[${formatClock()}] [${next.agent || 'system'}] ${next.state} ${next.reason}`);
  // Publish state changes immediately. Coalesce only bursts of working details.
  if (next.state === 'working' && prev.state === 'working' &&
      prev.agent === next.agent && prev.startedAt === next.startedAt && prev.index === next.index) {
    if (!pending) pending = setTimeout(publish, 320);
  } else publish();
}

function syncConnections() {
  if (stateFile && syncAgents(path.dirname(stateFile),sessions,logs,dashboard.metrics)) refresh();
}

function updateStatus(input) {
  const { state, reason } = normalizeStateAndReason(input.state, input.reason ?? input.kind);
  if (!VALID_STATES.has(state) || !VALID_REASONS.has(reason))
    return { ok:false, error:'Invalid state. Expected idle, working, your_turn, done, approval or error.' };
  const agent = normalizeAgent(input.agent) || sessions.visible.agent || 'codex';
  syncConnections();
  if (dashboard.metrics.paused.has(agent)) return {ok:true, status:status()};
  const prompt=input.prompt || (['input','question'].includes(input.reason)?'input':input.reason==='choice'?'choice':'');
  const accepted=sessions.apply({ ...input, prompt, agent, state, reason, task:normalizeTask(input.task ?? input.message) });
  if(accepted && logs && ['UserPromptSubmit','PreInvocation'].includes(input.event))logs.discoverAt=0;
  if (accepted && agent==='antigravity' && input.event==='Stop' && reason==='done' &&
      dashboard.config.pages.some(p=>p.id==='agy' && p.enabled)) dashboard.metrics.noteAgyStop();
  refresh();
  return { ok:true, status:status() };
}

function reset(expected) {
  if (expected !== undefined && (expected !== sessions.visible.version ||
      !['your_turn','error'].includes(sessions.visible.state))) return false;
  sessions.clear();
  refresh();
  return true;
}

function save() {
  if (!stateFile) return;
  try { checkpoint(stateFile,sessions); }
  catch (error) { console.warn('Snapshot write failed', error.message); }
}
function reconcile() {
  syncConnections();
  try { logs?.poll(); } catch (error) { console.warn('Transcript scan failed', error.message); }
  refresh();
  save();
}
const timers = [
  setInterval(()=>dashboard.tickSlides(wss.clients,status),40),
  setInterval(()=>{
    syncConnections();
    if(stateFile) dashboard.metrics.tick(dashboard.config,[...wss.clients].some(ws=>
      ws.device && ws.paired && !link.stale(ws) && ws.readyState===WebSocket.OPEN && !ws.otaAck));
    const now=Date.now();
    for(const ws of wss.clients){
      link.probe(ws,now);
      if(ws.v3 && ws.readyState===WebSocket.OPEN)dashboard.push(ws,forScreen(ws),now-ws.statusAt>=2500,now);
    }
  },1000),
  setInterval(refresh,100),
  setInterval(reconcile,2500),
  setInterval(save,500),
  // Legacy screens do not negotiate canvas updates.
  setInterval(()=>{
    for(const ws of wss.clients)if(ws.device && !ws.v3 && ws.readyState===WebSocket.OPEN)ws.send(packet(ws));
  },4000),
];
for (const timer of timers) timer.unref();
if (stateFile) {
  reconcile();
  process.on('exit',save);
}

app.get('/api/status', (req, res) => {
  const current=sharing.project(status(),!isLocal(req));
  if(req.get('X-TinyScreen-Mode')==='poll'){
    dashboard.lastPoll=Date.now();
    // Keep the selected LCD layout during push outages. Work counters and
    // quota data stay on the device stream, outside the public status.
    if(['retro','retroLarge','pulseLarge'].includes(dashboard.config.clockStyle))
      current.theme=dashboard.config.clockStyle;
  }
  const time = formatClock();
  res.set('X-TinyScreen-Clock', time.slice(0, 5));
  res.set('X-TinyScreen-Version', sessions.visible.version);
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, clockWeather:dashboard.clockWeather(Date.now()), clockSecond:Number(time.slice(6)), status:current });
});

app.post('/api/status', (req, res) => {
  if (!isLocal(req) || !req.is('application/json')) return res.sendStatus(403);
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const result = updateStatus(body);

  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/reset', (req, res) => {
  // A delayed clear from a polling screen must not dismiss a newer task.
  const expected = req.get('X-TinyScreen-Version');
  if (!expected || !reset(expected)) return res.status(409).json({ok:false,error:'Alert changed'});
  res.json({ ok:true, status:sharing.project(status(),!isLocal(req)) });
});

app.get('/health', (_req, res) => {
  res.json({ ok:true, service:'TinyScreen', version:3, pid:process.pid,
    clients:wss.clients.size, screens:[...wss.clients].filter(c => c.device && c.readyState===1 && !link.stale(c)).length,
    active:[...sessions.entries.values()].filter(s => s.state !== 'idle').length,
    uptime:Math.floor(process.uptime()) });
});

wss.on('connection', (ws, req) => {
  ws.remote = !isLocal(req);
  ws.project = s => sharing.project(s,ws.remote);
  ws.device = req.url === '/mg01';
  const connectedAt=Date.now();
  ws.on('close', code => {
    if(stateFile && ws.paired) console.log(new Date().toISOString(),'MG01 closed',code,
      'durationMs',Date.now()-connectedAt,'source',ws.closeSource||'socket','lastLink',ws.info.link);
  });
  link.heard(ws,connectedAt);
  ws.on('pong', () => link.heard(ws));
  ws.on('error',error=>{
    if(stateFile && ws.device)console.warn(new Date().toISOString(),'MG01 socket error',error.code);
  });
  ws.send(packet(ws));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if(ws.device)link.heard(ws);
      if (ws.device && msg?.type==='hello' && msg.v===3) {
        dashboard.hello(ws,msg);
        if(ws.paired) {
          ws.info.connectedAt=connectedAt;
          ws.info.diagnostics=link.diagnostics(msg,['wifiDrops','wifiReason','wsDrops','reset','wifiMs','maxLoopMs','pollCode']);
          link.replacePrevious(wss.clients,ws);
          if(stateFile) console.log(new Date().toISOString(),'MG01 connected',ws.info.firmware,ws.info.lastOffline,ws.info.diagnostics);
        }
        dashboard.push(ws,forScreen(ws),true);
      } else if (msg?.type==='link') {
        link.acceptLink(ws,msg);
      } else if (msg?.type==='slideReady' && ws.pendingSlide && ws.pendingSlide.id===msg.id) {
        ws.pendingSlide.ready=true;
      } else if (msg?.type==='stageMiss' && ws.stage) {
        ws.stage=ws.slideCache=false;
        ws.pendingSlide=ws.last=ws.frame=null;
        if(ws.stopTest)ws.stopTest('缓存不足，已恢复实时显示');
        else dashboard.push(ws,forScreen(ws),true);
      } else if (msg?.type==='sceneStats' && (ws.paired || ws.themeFade)) {
        const {kind,frames,ms,maxGap,startMs,cut,heap}=msg;
        if([kind,frames,ms,maxGap,startMs,cut,heap].every(Number.isSafeInteger)){
          if(!cut && [6,7,8].includes(kind) && ws.last?.theme)ws.last.fadeUntil=0;
          ws.performance.push({at:Date.now(),kind,frames,ms,maxGap,startMs,cut,heap});
          if(ws.performance.length>32)ws.performance.shift();
        }
      } else if (msg?.type==='ota') {
        ws.otaAck?.(msg.offset);
      } else if (msg?.type==='saved') {
        ws.ack?.(msg);
      } else if (msg && msg.type === 'reset') {
        if (!msg.version || !reset(msg.version)) ws.send(packet(ws));
      } else if (msg && msg.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      }
    } catch {
      // Ignore malformed frames
    }
  });
});

// Keep mobile WebSocket connections clean and detect silent Wi-Fi drops
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if(ws.device || ws.readyState!==WebSocket.OPEN)continue;
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);
heartbeatTimer.unref();

wss.on('close', () => {
  dashboard.metrics.close();
  clearInterval(heartbeatTimer);
  clearTimeout(pending);
  for (const timer of timers) clearInterval(timer);
  save();
});

function printStartupBanner() {
  const base='http://127.0.0.1:'+PORT;
  console.log('TinyScreen  '+base+'/');
  console.log('手机与 MG01 接入  '+base+'/access.html');
  console.log('USB 烧录  '+base+'/flash/');
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    printStartupBanner();
  });
}

module.exports = { app, server, updateStatus, getLanAddresses, getStatus: () => sessions.snapshot() };
