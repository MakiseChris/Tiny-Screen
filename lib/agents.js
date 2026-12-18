'use strict';
const fs = require('node:fs');
const path = require('node:path');

const agents = ['codex','antigravity'];
function marker(folder,agent) {
  if (!agents.includes(agent)) throw Error('未知应用');
  return path.join(folder,agent+'.disabled');
}
function paused(folder,agent) {
  return fs.existsSync(marker(folder,agent));
}
function setPaused(folder,agent,value) {
  const file = marker(folder,agent);
  if (value) {
    fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(file,'');
  } else if (fs.existsSync(file)) fs.unlinkSync(file);
}

// An explicit disconnect also prevents log recovery from recreating a task.
// No marker means older installations retain their existing independent settings.
function syncAgents(folder,sessions,logs,metrics,now=Date.now()) {
  let changed=false;
  for(const agent of agents) {
    const off=paused(folder,agent);
    if (off===metrics.paused.has(agent)) continue;
    changed=true;
    if (off) {
      metrics.paused.add(agent);
      for(const [id,s] of sessions.entries) {
        if(s.agent===agent) { sessions.entries.delete(id); sessions.dirty=true; }
      }
    } else metrics.paused.delete(agent);
    logs?.setPaused(agent,off,now);
  }
  return changed;
}
module.exports={agents,paused,setPaused,syncAgents};
