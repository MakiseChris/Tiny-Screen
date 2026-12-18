'use strict';
const { randomUUID } = require('node:crypto');
const text = value => typeof value === 'string' ? value.trim().slice(0, 160) : '';
const rank = s => s.state === 'error' ? 4 : s.reason === 'approval' ? 3 :
  s.reason === 'done' ? 2 : s.state === 'working' ? 1 : 0;
const terminal = s => s.state === 'idle' || s.state === 'error' || s.reason === 'done';

// Both hook clients shorten the prompt to 44 characters. Desktop's internal
// suggestion turns have no rollout path and can arrive without a Stop hook.
function suggestion(agent,task,transcript) {
  return agent==='codex' && !transcript &&
    /(?:^| · )This is an app-generated request for a sugg(?:…$|estion\b)/.test(task||'');
}

function suppressSuggestion(record,turn) {
  if(turn && !record.closed.includes(turn)) record.closed=[...record.closed,turn].slice(-16);
  if(!record.turn || record.turn===turn) {
    Object.assign(record,{state:'idle',reason:'',task:'',turn});
  }
}

function describe(input) {
  if (input.state !== 'working' || !input.tool) return input.task;
  const name = text(input.tool).toLowerCase().split('__').pop();
  const command = String(input.command || '');
  let detail;
  if (['bash','shell','exec_command','run_command','powershell','shell_command'].includes(name)) {
    const rules = [
      [/\b(?:npm|pnpm|yarn) (?:run )?test\b|\b(?:pytest|jest|vitest|go test|cargo test|node --test)\b/i,'运行测试'],
      [/\b(?:npm|pnpm|yarn) (?:run )?build\b|\b(?:pio run|cargo build|cmake|hvigorw)\b/i,'编译项目'],
      [/\b(?:npm|pnpm|yarn|pip|uv pip) (?:ci|install|add)\b/i,'安装依赖'],
      [/\bgit (?:status|diff|log)\b/i,'检查代码变更'],
      [/\b(?:rg|grep|select-string)\b/i,'检索代码'],
      [/\b(?:get-content|cat|head|tail|type)\b/i,'阅读文件'],
      [/\b(?:get-childitem|ls|dir)\b/i,'查看目录'],
    ];
    detail = rules.find(([pattern]) => pattern.test(command))?.[1] || '运行命令';
  } else if (['web','run','search_web','web_search','web_fetch'].includes(name)) {
    detail = '查阅资料';
  } else if (['apply_patch','edit','write','edit_file','write_file'].includes(name)) {
    const file = input.task.split(' · ').pop().replace(/^(修改|编辑|完成|失败):\s*/, '');
    detail = ['apply_patch','修改代码','edit','write'].includes(file) ? '修改代码' : '修改 ' + file;
  } else if (['read_file','read','grep','glob','search'].includes(name)) {
    detail = name.startsWith('read') ? '阅读文件' : '检索代码';
  } else if (['request_user_input','request_user_input_async','ask_question','ask_user_question'].includes(name)) {
    detail = '继续处理任务';
  } else if (name === 'exec' || name === 'wait') detail = '执行工具';
  if (!detail) return input.task;
  const prefix = input.failed ? '失败 · ' : input.event === 'PostToolUse' ? '完成 · ' : '';
  return [text(input.project), prefix + detail].filter(Boolean).join(' · ');
}

// Keep closed turns as tombstones so delayed callbacks cannot reopen them.
class Sessions {
  constructor({ doneMs, rotateMs = 5000, staleMs = 300000, records = [] }) {
    this.doneMs = doneMs;
    this.rotateMs = rotateMs;
    this.staleMs = staleMs;
    this.entries = new Map(records.map(s => [s.key, s]));
    this.selected = '';
    this.rotateAt = 0;
    this.visible = null;
    this.dirty = false;
    for(const s of this.entries.values()) {
      if(s.state==='working' && s.lastSeen===s.started && suggestion(s.agent,s.task,s.transcript)) {
        suppressSuggestion(s,s.turn);
        this.dirty=true;
      }
    }
  }

  apply(input, now = Date.now()) {
    const { agent, state, reason } = input;
    const id = text(input.sessionId);
    const key = id ? agent + '/' + id : 'manual';
    const prev = this.entries.get(key);
    const turn = text(input.turnId);
    const toolId = text(input.toolId);
    const at = Math.min(now, Number(input.observedAt) || now);
    if(id && turn && input.event==='UserPromptSubmit' && suggestion(agent,input.task,input.transcript)){
      const record=prev||{key,agent,closed:[],finished:[],lastSeen:at,lastEvent:at,started:at};
      suppressSuggestion(record,turn);
      this.entries.set(key,record);
      this.dirty=true;
      return false;
    }
    const start = ['UserPromptSubmit','PreInvocation','LogStart'].includes(input.event);
    const different = Boolean(turn && prev?.turn && turn !== prev.turn);
    const resume = prev?.dismissed && !different && !start;
    if (prev && id) {
      if (at < prev.lastEvent || (turn && prev.closed.includes(turn))) return false;
      if (different && !start && !terminal(prev) && input.event !== 'LogEnd') {
        // A tool in a newer turn may arrive before its start. UUIDv7 orders Codex turns.
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-7/i.test(turn) || turn < prev.turn) return false;
      }
      if (different && /^[a-f0-9]{8}-[a-f0-9]{4}-7/i.test(turn) && turn < prev.turn) return false;
      if (!resume && terminal(prev) && !different && !start && input.event && state === 'working') return false;
      if (terminal(prev) && !different && turn && prev.turn && start) return false;
      if (!resume && prev.state === 'idle' && terminal(input) && !different && input.event) return false;
      if (resume && reason === 'approval' && prev.waiting === toolId) return false;
      if (prev.state === 'error' && reason === 'done' && !different) return false;
      if (!different && !start && toolId && prev.finished.includes(toolId)) return false;
      if (!different && !start && prev.reason === 'approval' && state === 'working' &&
          input.event === 'PostToolUse' && prev.waiting && toolId !== prev.waiting) return false;
    }
    const fresh = !prev || different || (start && (terminal(prev) || (!turn && input.event !== 'PreInvocation'))) ||
      (!id && terminal(prev) && state === 'working');
    const closed = prev ? prev.closed.slice() : [];
    if (different) closed.push(prev.turn);
    const task = state === 'idle' ? '' : describe(input);
    const prompt = reason !== 'approval' ? '' :
      input.event==='PermissionRequest' ? 'approval' :
      input.hasOptions || input.prompt==='choice' ? 'choice' :
      /(?:ask_question|ask_user_question|request_user_input(?:_async)?)$/.test(text(input.tool).toLowerCase()) ||
      input.prompt==='input' ? 'input' : /等待(你的)?选择/.test(task) ? 'choice' : 'approval';
    const same = !fresh && prev.state === state && prev.reason === reason;
    const record = {
      key, agent, state, reason, prompt, task, turn: turn || (fresh ? '' : prev.turn),
      closed: closed.slice(-16), finished: fresh ? [] : prev.finished,
      waiting: reason === 'approval' ? toolId : '',
      started: fresh ? at : prev.started, changed: same ? prev.changed : at,
      lastEvent: at, lastSeen: Math.max(at, fresh ? 0 : prev.lastSeen),
      updatedAt: same && task === prev.task ? prev.updatedAt : now,
      transcript: textPath(input.transcript) || prev?.transcript || '',
    };
    if (input.event === 'PostToolUse' && toolId) record.finished = [...record.finished, toolId].slice(-24);
    this.entries.set(key, record);
    this.dirty = true;
    return true;
  }

  clear(now = Date.now()) {
    const s = this.entries.get(this.selected);
    if (s) {
      s.dismissed = s.reason === 'approval';
      Object.assign(s, {state: 'idle', reason: '', task: '', lastEvent: now, updatedAt: now});
      this.dirty = true;
    }
  }

  select(now = Date.now()) {
    let best = 0, group = [];
    for (const [key, s] of this.entries) {
      if (s.reason === 'done' && this.doneMs && now >= s.changed + this.doneMs) {
        Object.assign(s, {state:'idle', reason:'', task:''});
        this.dirty = true;
      }
      if (now - s.lastSeen > (s.state === 'idle' ? 3600000 : 86400000)) {
        this.entries.delete(key);
        this.dirty = true;
        continue;
      }
      const score = rank(s);
      if (!score || score < best) continue;
      if (score > best) group = [];
      best = score;
      group.push(s);
    }
    let index = group.findIndex(s => s.key === this.selected);
    if (index < 0 || now >= this.rotateAt) {
      index = group.length ? (index + 1) % group.length : -1;
      this.rotateAt = now + this.rotateMs;
    }
    const s = group[index];
    const stale = Boolean(s && s.state === 'working' && now - s.lastSeen >= this.staleMs);
    const task = stale ? '长时间无更新 · ' + s.task : s?.task || '';
    const signature = JSON.stringify([s?.key, s?.agent, s?.turn, s?.state, s?.reason, s?.prompt, task, s?.started, group.length, index]);
    if (this.signature === signature) return false;
    this.signature = signature;
    this.selected = s?.key || '';
    this.visible = {
      agent: s?.agent || '', state: s?.state || 'idle', task, reason: s?.reason || '',
      updatedAt: s?.updatedAt || now, version: randomUUID(), stale, prompt:s?.prompt || '',
      index: index + 1, count: group.length, startedAt: s?.started || 0, changedAt: s?.changed || 0,
    };
    return true;
  }

  snapshot(now = Date.now()) {
    const s = this.visible;
    const end = terminal(s) ? s.changedAt : now;
    const begin = s.reason === 'approval' ? s.changedAt : s.startedAt;
    return { ...s, elapsed: Math.max(0, Math.floor((end - begin) / 1000)) };
  }
}

function textPath(value) {
  return typeof value === 'string' ? value.slice(0, 1024) : '';
}

module.exports = { Sessions };
