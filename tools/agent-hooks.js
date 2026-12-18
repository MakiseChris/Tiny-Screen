'use strict';
// First install only adds integrations selected in Setup. An upgrade can rebind
// existing TinyScreen commands without changing the agent's other hooks or trust.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {agents,paused,setPaused} = require('../lib/agents');
const {runtime} = require('../lib/paths');
const targets = {
  codex:['.codex/hooks.json'],
  antigravity:['.gemini/config/plugins/tinyscreen-glance/hooks.json','.gemini/config/hooks.json']
};

function readEvents(original,agent) {
  const config=JSON.parse(original.replace(/^\uFEFF/,''));
  const section=agent==='codex'?'hooks':'tinyscreen-glance';
  const record = v => v && typeof v==='object' && !Array.isArray(v);
  if (!record(config) || (Object.hasOwn(config,section) && !record(config[section]))) throw Error('Invalid hooks');
  return {config,section,events:config[section] || {}};
}

function template(root,agent,command) {
  const json=fs.readFileSync(path.join(root,'tools',agent+'-hooks.json'),'utf8');
  return JSON.parse(json,(_,value)=>value==='@TinyScreen@'?command:value)[agent==='codex'?'hooks':'tinyscreen-glance'];
}

function binding(root, agent) {
  const quote = file => '"' + path.join(root, file).replaceAll('\\','/') + '"';
  return quote('node.exe') + ' ' + quote('notify_glance.js') + ' --' + agent + '-hook';
}

function update(file, agent, options) {
  const {root, previous, add, remove} = options;
  const command = binding(root, agent);
  const legacy = previous && 'node "' + path.join(previous,'notify_glance.js').replaceAll('\\','/') + '" --' + agent + '-hook';
  const exists = fs.existsSync(file);
  if (!exists && (!add || remove)) return false;
  const original = exists ? fs.readFileSync(file, 'utf8') : '';
  const {config,section,events} = readEvents(exists?original:'{}',agent);
  if (!config[section] && !add) return false;
  config[section]=events;
  let changed = false;
  function visit(rows) {
    for (let i=rows.length-1; i>=0; i--) {
      const row = rows[i];
      if (Array.isArray(row.hooks)) {
        const count = row.hooks.length;
        visit(row.hooks);
        if (count && !row.hooks.length) rows.splice(i,1);
        continue;
      }
      if (row.type !== 'command') continue;
      if (remove && row.command === command) {
        rows.splice(i,1);
        changed = true;
      } else if (!remove && legacy && row.command === legacy) {
        row.command = command;
        changed = true;
      }
    }
  }
  for (const [event,rows] of Object.entries(events)) {
    if (!Array.isArray(rows) || !rows.length) continue;
    visit(rows);
    if (!rows.length) delete events[event];
  }
  if (remove && changed && !Object.keys(events).length) delete config[section];
  if (add && !remove) {
    for (const [event,rows] of Object.entries(template(root,agent,command))) {
      if (options.skip?.has(event)) continue;
      const current = events[event] ??= [];
      if (current.some(row => (row.hooks || [row]).some(h => h.command?.includes('notify_glance.')))) continue;
      current.push(...rows);
      changed = true;
    }
  }
  if (!changed) return false;
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const temp = file + '.tinyscreen-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', {flag:'wx'});
  try {
    if (exists ? fs.readFileSync(file,'utf8')!==original : fs.existsSync(file)) throw Error('Hooks changed during installation');
    fs.renameSync(temp,file);
  } finally { if(fs.existsSync(temp)) fs.unlinkSync(temp); }
  return true;
}

function configure(args, home = os.homedir()) {
  const root = path.resolve(__dirname,'..');
  const previous = args[0] === '-' ? null : args[0];
  const linked = new Set();
  for (const agent of agents) for (const relative of targets[agent]) {
    const primary=relative===targets[agent].at(-1);
    const file = path.join(home,relative);
    const add = primary && !linked.has(agent) && args.includes('--'+agent);
    try {
      const done = update(file,agent,{root,previous,add,remove:args.includes('--remove')});
      if (add && !args.includes('--remove')) setPaused(runtime,agent,false);
      if (done || (!primary && fs.existsSync(file) && fs.readFileSync(file,'utf8').includes('notify_glance.')))
        linked.add(agent);
    } catch {
      console.error('Could not update TinyScreen commands in ' + relative);
      process.exitCode = 1;
    }
  }
}

// Desktop commands arrive only over stdin from the installed WPF process.
// Filenames and command lines are derived here, never supplied by a web request.
function detectClient(agent, env) {
  const local=env.LOCALAPPDATA || '';
  const dirs=(env.PATH || '').split(path.delimiter).map(p=>p.replace(/^"|"$/g,'')).filter(path.isAbsolute);
  const onPath = file => dirs.some(dir=>{
    try { return fs.statSync(path.join(dir,file),{throwIfNoEntry:false})?.isFile(); }
    catch { return false; }
  });
  const installed = rel => [local,env.ProgramFiles,env['ProgramFiles(x86)']].filter(Boolean)
    .some(base=>fs.existsSync(path.join(base,base===local?'Programs':'',rel)));
  if (agent==='codex') return {
    cli:installed('OpenAI/Codex/bin/codex.exe') || onPath('codex.exe'),
    app:installed('OpenAI/Codex/Codex.exe') || installed('Codex/Codex.exe') || onPath('codex.cmd')
  };
  return {
    cli:!!local && fs.existsSync(path.join(local,'agy/bin/agy.exe')) || onPath('agy.exe'),
    app:installed('Antigravity/Antigravity.exe') || onPath('antigravity.cmd')
  };
}

function inspectHooks(agent,{root,home}) {
  const expected=binding(root,agent);
  const required=Object.keys(template(root,agent,expected));
  const found=new Set(), owned=[];
  let other=false;
  const files=targets[agent].map(name=>path.join(home,name));
  for(const file of files) {
    if (!fs.existsSync(file)) continue;
    const {events}=readEvents(fs.readFileSync(file,'utf8'),agent);
    for(const [name,rows] of Object.entries(events)) {
      if (!Array.isArray(rows)) {
        if (required.includes(name)) throw Error('Invalid event');
        continue;
      }
      for(const row of rows) for (const hook of row.hooks || [row]) {
        if (hook.type!=='command') continue;
        if (hook.command===expected) {
          found.add(name);
          if (!owned.includes(file)) owned.push(file);
        } else if (required.includes(name) && hook.command?.includes('notify_glance.')) other=true;
      }
    }
  }
  const complete=required.every(name=>found.has(name));
  const hook=complete?'ready':other?'external':owned.length?'partial':'absent';
  const target=owned[0] || files.find(file=>fs.existsSync(file)) || files.at(-1);
  return {hook,owned,found,target};
}

function desktop(request, context={root:path.resolve(__dirname,'..'),home:os.homedir(),folder:runtime,env:process.env}) {
  const {action,agent}=request;
  const {root,folder,env}=context;
  if (action!=='inspect') {
    if (!agents.includes(agent) || !['connect','disconnect'].includes(action)) throw Error('未知操作');
    const {hook,owned,target,found}=inspectHooks(agent,context);
    if (action==='disconnect') {
      for (const file of owned) update(file,agent,{root,remove:true});
      setPaused(folder,agent,true);
    } else {
      if (hook==='external') throw Error('已有其他 TinyScreen 钩子，未覆盖');
      update(target,agent,{root,add:true,skip:found});
      if (inspectHooks(agent,context).hook!=='ready') throw Error('钩子配置不完整，请重新检测');
      setPaused(folder,agent,false);
    }
  }
  const result={};
  for (const id of agents) {
    const status=result[id]={...detectClient(id,env),paused:paused(folder,id),hook:'invalid',owned:false};
    try {
      const {hook,owned}=inspectHooks(id,context);
      status.hook=hook;
      status.owned=owned.length>0;
    } catch { /* One malformed file must not hide the other application's status. */ }
  }
  return result;
}

if (require.main === module) {
  if (process.argv[2]==='--desktop') {
    try { process.stdout.write(JSON.stringify(desktop(JSON.parse(fs.readFileSync(0,'utf8'))))); }
    catch(e) {
      const error=e.message.startsWith('已有其他')?e.message:'无法更新通知钩子，请检查配置文件和写入权限';
      process.stdout.write(JSON.stringify({error}));
    }
  } else configure(process.argv.slice(2));
}
module.exports = { binding, update, desktop };
