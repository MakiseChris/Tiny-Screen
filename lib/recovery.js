'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {collectUsage}=require('./work');

function checkpoint(file, sessions) {
  if (!sessions.dirty) return;
  fs.mkdirSync(path.dirname(file), { recursive:true });
  const temporary = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify({records:[...sessions.entries.values()],history:sessions.history}));
  fs.renameSync(temporary, file);
  sessions.dirty = false;
}

function restore(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rows = Array.isArray(saved) ? saved : saved.records;
    const records = rows.filter(r => r && typeof r.key === 'string' && Array.isArray(r.closed) &&
      Array.isArray(r.finished) && Number.isFinite(r.lastSeen));
    const history = Array.isArray(saved.history) ? saved.history.filter(r =>
      r && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(r.day) && ['codex','antigravity'].includes(r.agent) &&
      [r.input,r.output,r.ms].every(n=>Number.isSafeInteger(n)&&n>=0)) : [];
    return {records,history};
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Ignoring invalid state file', error.message);
    return {records:[],history:[]};
  }
}

// Follow only local, known transcript layouts. Never treat a network payload as an arbitrary filename.
class Transcripts {
  constructor(sessions, home = os.homedir()) {
    this.sessions = sessions;
    this.roots = {
      codex: path.join(home,'.codex','sessions'),
      antigravity: path.join(home,'.gemini','antigravity','brain'),
    };
    this.agyCli=path.join(home,'.gemini','antigravity-cli','brain');
    this.cursors = new Map();
    this.excluded = new Set();
    this.discoverAt = 0;
    this.since = Date.now() - 300000;
    this.paused = new Set();
    this.resumedAt = {};
  }

  setPaused(agent, paused, now) {
    if (paused) {
      this.paused.add(agent);
      for (const [file,cursor] of this.cursors) if (cursor.agent===agent) this.cursors.delete(file);
    } else {
      this.paused.delete(agent);
      this.resumedAt[agent] = now;
      this.discoverAt = 0;
    }
  }

  watch(file, agent, id) {
    if (this.paused.has(agent) || !file || !id || !this.roots[agent] || !/^[\da-f-]{16,64}$/i.test(id)) return;
    const resolved = path.resolve(file).replace(/transcript_full\.jsonl$/i,'transcript.jsonl');
    const relative = path.relative(this.roots[agent],resolved).replaceAll('\\','/');
    if (agent === 'codex') {
      if (!/^\d{4}\/\d{2}\/\d{2}\/rollout-[\dT-]+[a-f\d-]+\.jsonl$/i.test(relative) ||
          !relative.endsWith(id+'.jsonl')) return;
    } else {
      const expected=id+'/.system_generated/logs/transcript.jsonl';
      if(relative!==expected && path.relative(this.agyCli,resolved).replaceAll('\\','/')!==expected)return;
    }
    if (this.cursors.has(resolved) || this.excluded.has(resolved)) return;
    if (agent === 'codex') {
      // Desktop approval reviews and child agents have their own rollout files.
      // Only top-level threads get independent display slots.
      let fd;
      try {
        fd = fs.openSync(resolved,'r');
        const bytes = Buffer.alloc(65536);
        const n = fs.readSync(fd,bytes,0,bytes.length,0);
        const first = bytes.toString('utf8',0,n).split('\n',1)[0];
        if (!first) return;
        const meta = JSON.parse(first);
        if (meta.type === 'session_meta' && (meta.payload?.parent_thread_id || meta.payload?.source?.subagent)) {
          this.excluded.add(resolved);
          if (this.sessions.entries.delete(agent+'/'+id)) this.sessions.dirty = true;
          return;
        }
      } catch { return; }
      finally { if (fd !== undefined) fs.closeSync(fd); }
    }
    this.cursors.set(resolved, {agent, id, offset:0, tail:Buffer.alloc(0)});
  }

  discover(now) {
    this.discoverAt = now + 30000;
    for (const [file,cursor] of this.cursors) {
      if (cursor.readAt < now-86400000) this.cursors.delete(file);
    }
    const list = dir => { try { return fs.readdirSync(dir); } catch { return []; } };
    for (const time of this.paused.has('codex') ? [] : [now, now-86400000]) {
      const d = new Date(time);
      const directory = path.join(this.roots.codex,String(d.getFullYear()),
        String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
      for (const file of list(directory).sort().slice(-24)) {
        const id = file.match(/-([a-f0-9-]{36})\.jsonl$/i)?.[1];
        this.watch(path.join(directory,file),'codex',id);
      }
    }
    if (this.paused.has('antigravity')) return;
    const root = this.roots.antigravity;
    const recent = list(root).map(id => {
      const file = path.join(root,id,'.system_generated','logs','transcript.jsonl');
      return {file,id,time:fs.statSync(file,{throwIfNoEntry:false})?.mtimeMs || 0};
    }).filter(item => item.time > now-86400000).sort((a,b) => b.time-a.time);
    for (const {file,id} of recent.slice(0,24)) this.watch(file,'antigravity',id);
  }

  consume(cursor, row, now) {
    const {agent,id} = cursor;
    const codex = agent === 'codex';
    const at = Date.parse(codex ? row.timestamp : row.created_at);
    if (!Number.isFinite(at) || at > now+5000 || this.paused.has(agent) || at < this.resumedAt[agent]) return;
    if (codex && row.type==='event_msg' && row.payload?.type==='token_count')
      this.onQuota?.(row.payload.rate_limits,at);
    const s = this.sessions.entries.get(agent+'/'+id);
    const previous=s?.usage;
    if (s && s.state!=='idle' && (!row.payload?.turn_id || !s.turn || row.payload.turn_id===s.turn)
        && collectUsage(s,row,at)) {
      this.sessions.recordUsage(s,previous,now);
      this.sessions.dirty=true;
    }
    if (at <= (s?.lastEvent ?? this.since)) return;
    const payload = codex ? row.payload : row;
    if (codex && row.type !== 'event_msg') return;
    if (!payload) return;
    const type = payload.type;
    const turn = payload.turn_id || '';
    const start = type === (codex ? 'task_started' : 'USER_INPUT');
    const cancel = codex && type === 'turn_aborted';
    const end = codex ? type === 'task_complete' :
      type === 'PLANNER_RESPONSE' && row.status === 'DONE' && !row.tool_calls?.length && Boolean(row.content);
    if (s && turn && s.turn && turn !== s.turn && !start) return;
    if (start && !(s && turn && s.turn === turn && s.state !== 'idle')) {
      this.sessions.apply({agent, sessionId:id, turnId:turn, observedAt:at, event:'LogStart',
        state:'working', reason:'', task:'正在处理任务'}, now);
    } else if ((end || cancel) && s && (s.state === 'working' || s.reason === 'approval' || s.dismissed)) {
      this.sessions.apply({agent, sessionId:id, turnId:turn, observedAt:at, event:'LogEnd',
        state: cancel ? 'idle' : 'your_turn', reason:cancel ? '' : 'done', task:'任务已完成'}, now);
    } else if (s && s.state === 'working' && at > s.lastSeen) {
      s.lastSeen = at;
      this.sessions.dirty = true;
    }
  }

  read(file, cursor, now) {
    const size = fs.statSync(file).size;
    if (cursor.offset === size) return;
    cursor.readAt = now;
    // A tool result can exceed the usual tail by itself. On active sessions
    // recover this turn's counters even on the first poll after an upgrade.
    const s=this.sessions.entries.get(cursor.agent+'/'+cursor.id);
    const limit = s && s.state!=='idle' ? 8*1024*1024 : 128*1024;
    if (cursor.offset > size || size-cursor.offset > limit) {
      cursor.offset = Math.max(0,size-limit);
      cursor.tail = Buffer.alloc(0);
    }
    const fd = fs.openSync(file,'r');
    const bytes = Buffer.alloc(size-cursor.offset);
    let read;
    try { read = fs.readSync(fd,bytes,0,bytes.length,cursor.offset); }
    finally { fs.closeSync(fd); }
    cursor.offset += read;
    const buffer = Buffer.concat([cursor.tail,bytes.subarray(0,read)]);
    const end = buffer.lastIndexOf(10)+1;
    cursor.tail = buffer.length-end > limit ? Buffer.alloc(0) : Buffer.from(buffer.subarray(end));
    for (const line of buffer.toString('utf8',0,end).split('\n')) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row) this.consume(cursor,row,now);
    }
  }

  poll(now = Date.now()) {
    if (now >= this.discoverAt) this.discover(now);
    for (const s of this.sessions.entries.values()) {
      if (s.state !== 'idle') this.watch(s.transcript,s.agent,s.key.split('/')[1]);
    }
    for (const [file,cursor] of this.cursors) {
      try { this.read(file,cursor,now); }
      catch { this.cursors.delete(file); }
    }
  }
}
module.exports = { checkpoint, restore, Transcripts };
