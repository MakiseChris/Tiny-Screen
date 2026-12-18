#!/usr/bin/env node
'use strict';

/**
 * TinyScreen CLI Notifier (Node.js · Zero Dependencies)
 *
 * Usage:
 *   node notify_glance.js working --agent codex --task "重构登录模块"
 *   node notify_glance.js your_turn --agent antigravity --task "TinyScreen"
 *   node notify_glance.js error --agent codex --task "npm test 失败"
 *   node notify_glance.js idle
 *   node notify_glance.js --demo [--interval 3.5] [--loop]
 *   node notify_glance.js --codex-hook           (reads Codex hooks.json JSON from stdin)
 *   node notify_glance.js --antigravity-hook     (reads Antigravity hooks.json JSON from stdin)
 *   node notify_glance.js '{"type":"agent-turn-complete",...}'  (auto-detected Codex notify hook)
 */

const observedAt = Date.now() - Math.round(process.uptime() * 1000);
const http = require('http');
const https = require('https');
const path = require('path');

const DEFAULT_URL = process.env.GLANCE_URL || 'http://127.0.0.1:8765';
const VALID_STATES = new Set(['idle', 'working', 'your_turn', 'done', 'approval', 'error']);

const DEMO_SEQUENCE = [
  { agent: 'codex', state: 'working', task: '运行: npm test -- auth.spec.ts' },
  { agent: 'codex', state: 'your_turn', reason: 'approval', task: '等待审批: npm install express' },
  { agent: 'codex', state: 'your_turn', reason: 'done', task: 'assignee-selection' },
  { agent: 'antigravity', state: 'working', task: '[2/4] 优化 WebSocket 心跳与底栏滚动' },
  { agent: 'antigravity', state: 'your_turn', reason: 'approval', task: '等待你的选择' },
  { agent: 'antigravity', state: 'your_turn', reason: 'done', task: '任务已完成' },
  { agent: 'codex', state: 'error', task: 'npm test 失败：auth.spec.ts (2 failed)' },
  { agent: '', state: 'idle', task: '' },
];

function cleanText(text, maxLen = 72) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
}

function projectNameFromPath(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return '';
  const cleaned = dirPath.replace(/[\\/]+$/, '');
  const base = path.win32.basename(cleaned);
  return /^tinyscreen$/i.test(base) ? '' : base;
}

function postStatus(baseUrl, payload, timeoutMs = 2000, signal) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      const normalized = baseUrl.endsWith('/api/status')
        ? baseUrl
        : `${baseUrl.replace(/\/+$/, '')}/api/status`;
      target = new URL(normalized);
    } catch (err) {
      reject(new Error(`Invalid URL "${baseUrl}": ${err.message}`));
      return;
    }

    const body = JSON.stringify(payload);
    const client = target.protocol === 'https:' ? https : http;

    const req = client.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: timeoutMs,
        signal,
      },
      (res) => {
        let data = '';
        res.on('error', reject);
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ statusCode: res.statusCode, body: data });
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryParseJson(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function mapCodexNotifyPayload(obj) {
  const eventType = String(obj.type || obj.event || 'agent-turn-complete').toLowerCase();
  let state = 'your_turn';
  if (eventType.includes('error') || eventType.includes('fail')) {
    state = 'error';
  } else if (eventType.includes('start') || eventType.includes('work') || eventType.includes('run')) {
    state = 'working';
  } else if (eventType.includes('idle')) {
    state = 'idle';
  }

  const project = projectNameFromPath(obj.cwd);
  const inputs = Array.isArray(obj['input-messages'])
    ? obj['input-messages']
    : Array.isArray(obj.input_messages)
      ? obj.input_messages
      : [];
  const lastInput = inputs.length ? cleanText(inputs[inputs.length - 1], 44) : '';
  const errMsg = cleanText(obj.error || obj.message || '', 80);

  let task = '';
  if (state === 'error' && errMsg) {
    task = project ? `${project} · ${errMsg}` : errMsg;
  } else if (project && lastInput) {
    task = `${project} · ${lastInput}`;
  } else {
    task = project || lastInput || 'Codex turn complete';
  }

  return { agent: 'codex', state, task };
}

function readStdin(timeoutMs = 500) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }
    let data = '';
    const timer = setTimeout(() => {
      process.stdin.pause();
      resolve(data);
    }, timeoutMs);

    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function hookSummary(value, limit) {
  const chars = Array.from(cleanText(value, Infinity));
  return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…';
}

function firstText(...values) {
  return values.find(v => typeof v === 'string' && v.trim())?.trim() || '';
}

function stepLabel(label, target) {
  return hookSummary(target ? `${label}: ${target}` : label, 64);
}

function codexToolStep(name, input) {
  const command = firstText(input.command, input.cmd, input.CommandLine);
  const file = firstText(input.file_path, input.path, input.Path);
  const basename = path.win32.basename(file);
  const query = firstText(input.pattern, input.query, input.url);
  const target = command || file || query;
  switch (name.toLowerCase()) {
    case 'bash': case 'shell': case 'exec_command': case 'run_command': case 'powershell': case 'shell_command':
      return { target: command || name, step: stepLabel('运行', command) };
    case 'edit': case 'write': case 'apply_patch': case 'edit_file': case 'write_file': {
      const patch = firstText(input.patch, input.input, input.command, input);
      const match = patch.match(/^\*\*\* (?:Add|Update|Delete) File: (.+)/m);
      const filename = basename || (match && path.win32.basename(match[1].trim()));
      return { target: filename || name, step: filename ? stepLabel('修改', filename) : '修改代码' };
    }
    case 'read': case 'grep': case 'glob': case 'read_file': case 'search':
      return { target: query || basename || name, step: stepLabel('检索', query || basename) };
    default:
      return { target: target || name, step: stepLabel(name || 'Codex', target) };
  }
}

function mapCodexHookPayload(obj, { alertOnPermission = false } = {}) {
  const event = obj.hook_event_name || obj.hookEventName;
  const project = projectNameFromPath(typeof obj.cwd === 'string' ? obj.cwd.trim() : '');
  const withProject = (detail) => [project, detail].filter(Boolean).join(' · ');
  switch (event) {
    case 'UserPromptSubmit':
      return { agent: 'codex', state: 'working', task: withProject(hookSummary(obj.prompt, 44)) || 'Codex' };
    case 'Stop': {
      let detail = obj.error;
      if (detail && typeof detail === 'object') {
        detail = Object.keys(detail).length ? detail.message || obj.reason || 'Codex error' : '';
      }
      const error = hookSummary(detail, 80);
      if (error) return { agent: 'codex', state: 'error', task: withProject(error) };
      const task = project || hookSummary(obj.last_assistant_message, 72) || 'Codex turn complete';
      return { agent: 'codex', state: 'your_turn', reason: 'done', task };
    }
    case 'PermissionRequest':
    case 'PreToolUse':
    case 'PostToolUse': {
      const name = firstText(obj.tool_name);
      const input = obj.tool_input || {};
      let state = 'working';
      let reason = '';
      let detail;
      if (event === 'PermissionRequest') {
        const target = firstText(input.command, input.cmd, input.CommandLine, input.file_path, input.path,
          input.Path, input.query, input.url, name);
        if (alertOnPermission) {
          state = 'your_turn';
          reason = 'approval';
          detail = target ? stepLabel('等待审批', target) : '等待权限审批';
        } else {
          state = 'working';
          detail = target ? stepLabel('审批检查', target) : '审批检查中';
        }
      } else if (event === 'PreToolUse' && /(?:^|__)(request_user_input(?:_async)?|ask_user_question)$/.test(name.toLowerCase())) {
        state = 'your_turn';
        reason = 'approval';
        detail = hasOptions(input) ? '等待你的选择' : '等待你的回复';
      } else {
        const { step, target } = codexToolStep(name, input);
        const failed = hasError(obj.error);
        detail = event === 'PreToolUse' ? step : stepLabel(failed ? '失败' : '完成', target);
      }
      const payload = { agent: 'codex', state, task: withProject(detail) };
      if (reason) payload.reason = reason;
      return payload;
    }
    case 'Interrupt':
    case 'SessionEnd':
      return { agent: 'codex', state: 'idle', task: '' };
    default:
      return null;
  }
}

function hasError(value) {
  if (value && typeof value === 'object') return Object.keys(value).length > 0;
  return typeof value === 'string' ? Boolean(value.trim()) : Boolean(value);
}

function currentStep(steps) {
  if (!Array.isArray(steps)) return '';
  const statuses = steps.map(step => step?.status);
  let i = statuses.indexOf('in_progress');
  if (i < 0) i = statuses.lastIndexOf('done');
  if (i < 0) i = statuses.indexOf('pending');
  if (i < 0) return '';
  return hookSummary(`[${i + 1}/${steps.length}] ${firstText(steps[i].title)}`, 64);
}

function antigravityStep(name, args, failed) {
  switch (name) {
    case 'run_command': return stepLabel(failed ? '命令异常' : '运行', firstText(args.toolSummary, args.CommandLine));
    case 'edit_file': case 'write_file': return stepLabel('编辑', path.win32.basename(firstText(args.Path)));
    case 'search_web': return stepLabel('搜索', firstText(args.query));
    case 'invoke_subagent': return stepLabel('子代理', firstText(args.Role));
    case 'run_workflow': return stepLabel('工作流', firstText(args.Description));
    default: return hookSummary(name || 'Antigravity', 64);
  }
}

function mapAntigravityHookPayload(obj) {
  const eventName = String(obj.hookEventName || '');
  const cwd = obj.cwd || (Array.isArray(obj.workspacePaths) ? obj.workspacePaths[0] : '');
  const project = projectNameFromPath(firstText(cwd));
  const prompt = hookSummary(obj.lastUserInput, 44);
  const termReason = String(obj.terminationReason || '').toUpperCase();
  const errorText = hookSummary(firstText(obj.error?.message, obj.error), 90);
  const toolName = firstText(obj.toolCall?.name);

  let state = 'working';
  let reason = '';
  let task = project && prompt ? `${project} · ${prompt}` : project || prompt || 'Antigravity';

  if (eventName === 'Stop') {
    if (termReason === 'ERROR' || hasError(obj.error)) {
      state = 'error';
      task = errorText || (project ? `${project} · 执行中断` : 'Antigravity 执行出错');
    } else if (termReason === 'USER_CANCELED') {
      state = 'idle';
      task = '';
    } else {
      state = 'your_turn';
      reason = 'done';
    }
  } else if (eventName === 'PreToolUse' || eventName === 'PostToolUse') {
    const args = obj.toolCall?.args || {};
    let detail = antigravityStep(toolName, args, hasError(obj.error));
    if (eventName === 'PreToolUse') {
      if (toolName.toLowerCase() === 'ask_question') {
        state = 'your_turn';
        reason = 'approval';
        detail = hasOptions(args) ? '等待你的选择' : '等待你的回复';
      } else if (toolName === 'update_focus') {
        detail = hookSummary(args.focus, 64) || toolName;
      } else if (toolName === 'update_steps') {
        detail = currentStep(args.steps) || toolName;
      }
    }
    task = [project, detail].filter(Boolean).join(' · ');
  }

  const payload = {
    agent: 'antigravity',
    state,
    task,
  };
  if (reason) payload.reason = reason;

  return {
    eventName,
    payload,
  };
}

function hasOptions(input) {
  return [input, ...(Array.isArray(input?.questions)?input.questions:[])].some(q=>
    [q?.options,q?.choices].some(list=>Array.isArray(list) && list.length));
}

function describeEvent(obj, codex) {
  const input = codex ? obj.tool_input : obj.toolCall?.args;
  return {
    sessionId: codex ? obj.session_id : obj.conversationId,
    turnId: codex ? obj.turn_id : undefined,
    event: obj.hook_event_name || obj.hookEventName,
    toolId: codex ? obj.tool_use_id : obj.toolCall?.id,
    tool: codex ? obj.tool_name : obj.toolCall?.name,
    hasOptions: hasOptions(input),
    command: firstText(input?.command, input?.cmd, input?.CommandLine).slice(0, 512),
    project: projectNameFromPath(obj.cwd || obj.workspacePaths?.[0]),
    failed: hasError(obj.error) || obj.tool_response?.exit_code > 0,
    transcript: codex ? obj.transcript_path : obj.transcriptPath,
    observedAt,
  };
}

function printHelp() {
  console.log(`TinyScreen CLI Notifier (Node.js)

Usage:
  node notify_glance.js <state> [--agent <name>] [--task <text>] [--url <url>]
  node notify_glance.js --demo [--interval <sec>] [--loop]
  node notify_glance.js --codex-hook       (read a Codex hooks.json event from stdin)
  node notify_glance.js --antigravity-hook

States:
  idle | working | your_turn | error

Examples:
  node notify_glance.js working --agent codex --task "重构登录模块"
  node notify_glance.js your_turn --agent antigravity --task "TinyScreen"
  node notify_glance.js error --agent codex --task "单测失败"
  node notify_glance.js idle
  node notify_glance.js --demo
`);
}

function parseArgs(argv) {
  const opts = {
    state: '',
    reason: '',
    agent: '',
    task: '',
    url: DEFAULT_URL,
    timeout: 2000,
    demo: false,
    loop: false,
    interval: 3.5,
    silent: false,
    codexHook: false,
    alertOnPermission: false,
    antigravityHook: false,
    codexJson: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    // Auto-detect Codex CLI `notify` JSON payload passed as argument
    const maybeJson = tryParseJson(arg);
    if (maybeJson) {
      opts.codexJson = maybeJson;
      continue;
    }

    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--demo') {
      opts.demo = true;
    } else if (arg === '--loop') {
      opts.loop = true;
    } else if (arg === '--silent' || arg === '-q') {
      opts.silent = true;
    } else if (arg === '--codex-hook') {
      opts.codexHook = true;
    } else if (arg === '--alert-on-permission') {
      opts.alertOnPermission = true;
    } else if (arg === '--antigravity-hook') {
      opts.antigravityHook = true;
    } else if (arg === '--agent' || arg === '-a') {
      opts.agent = argv[++i] || '';
    } else if (arg === '--state' || arg === '-s') {
      opts.state = argv[++i] || '';
    } else if (arg === '--reason' || arg === '-r') {
      opts.reason = argv[++i] || '';
    } else if (arg === '--task' || arg === '-t' || arg === '--message' || arg === '-m') {
      opts.task = argv[++i] || '';
    } else if (arg === '--url' || arg === '-u') {
      opts.url = argv[++i] || DEFAULT_URL;
    } else if (arg === '--interval') {
      const val = Number(argv[++i]);
      if (Number.isFinite(val) && val > 0) opts.interval = val;
    } else if (arg === '--timeout') {
      const val = Number(argv[++i]);
      if (Number.isFinite(val) && val > 0) opts.timeout = Math.round(val * 1000);
    } else if (!arg.startsWith('-') && !opts.state) {
      opts.state = arg;
    }
  }

  return opts;
}

async function runDemo(opts) {
  console.log(`TinyScreen 演示模式已启动 -> ${opts.url}（间隔 ${opts.interval}s）`);
  console.log('按 Ctrl+C 随时停止。\n');

  let interrupted = false;
  process.on('SIGINT', () => {
    interrupted = true;
    console.log('\n演示已停止。');
    process.exit(0);
  });

  do {
    for (const item of DEMO_SEQUENCE) {
      if (interrupted) break;
      const label = item.agent ? `${item.agent.toUpperCase()} / ${item.state}` : item.state;
      console.log(`-> [${label}] ${item.task || '(空闲)'}`);
      try {
        await postStatus(opts.url, item, opts.timeout);
      } catch (err) {
        console.error(`发送失败：${err.message}`);
        console.error('请确认 TinyScreen 服务已启动（npm start）。');
        process.exit(1);
      }
      await sleep(Math.round(opts.interval * 1000));
    }
  } while (opts.loop && !interrupted);

  console.log('\n演示完成！');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.codexHook || opts.antigravityHook) {
    let reply = '{}\n';
    // Bound stdin, DNS and the entire response together, including slow streams.
    let replied = false;
    const finish = () => {
      if (replied) return;
      replied = true;
      process.stdout.write(reply, () => process.exit(0));
    };
    const timeout = Math.min(opts.timeout, 1100);
    const timer = setTimeout(finish, timeout);
    try {
      const obj = tryParseJson(await readStdin(timeout)) || {};
      let payload;
      if (opts.codexHook) {
        payload = mapCodexHookPayload(obj, { alertOnPermission: opts.alertOnPermission });
      } else {
        if (['PreToolUse', 'Stop'].includes(obj.hookEventName)) reply = '{"decision":"allow"}\n';
        payload = mapAntigravityHookPayload(obj).payload;
      }
      if (payload && (obj.hook_event_name || obj.hookEventName)) {
        await postStatus(opts.url, { ...payload, ...describeEvent(obj, opts.codexHook) }, timeout);
      }
    } catch {
      // Notification delivery is best effort.
    }
    clearTimeout(timer);
    finish();
    return;
  }

  // Mode 2: Codex CLI `notify` hook JSON payload
  if (opts.codexJson) {
    const obj = opts.codexJson;
    const payload = { ...mapCodexNotifyPayload(obj), sessionId: obj['thread-id'] || obj.thread_id,
      turnId: obj['turn-id'] || obj.turn_id, event: 'Notify', observedAt };
    try {
      await postStatus(opts.url, payload, Math.min(opts.timeout, 1500));
    } catch {
      // Fail-open: never disrupt Codex CLI if TinyScreen server is offline
    }
    return;
  }

  // Mode 3: Demo cycle
  if (opts.demo) {
    await runDemo(opts);
    return;
  }

  // Mode 4: Manual single status update
  const normalizedState = opts.state.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!VALID_STATES.has(normalizedState)) {
    printHelp();
    process.exit(opts.silent ? 0 : 1);
  }

  const finalState =
    normalizedState === 'done' || normalizedState === 'approval' ? 'your_turn' : normalizedState;
  const finalReason =
    opts.reason.trim().toLowerCase() ||
    (normalizedState === 'done' || normalizedState === 'approval' ? normalizedState : '');

  const payload = {
    agent: opts.agent || (finalState === 'idle' ? '' : 'codex'),
    state: finalState,
    task: opts.task,
  };
  if (finalReason && finalState === 'your_turn') {
    payload.reason = finalReason;
  }

  try {
    await postStatus(opts.url, payload, opts.timeout);
    if (!opts.silent) {
      const tag = payload.agent ? payload.agent.toUpperCase() : 'SYSTEM';
      console.log(`OK [${tag}] ${payload.state}${payload.task ? ` — ${payload.task}` : ''}`);
    }
  } catch (err) {
    if (!opts.silent) {
      console.error(`TinyScreen 更新失败: ${err.message}`);
      process.exit(1);
    }
  }
}

main();
