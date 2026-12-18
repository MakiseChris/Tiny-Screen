'use strict';
// One request on stdin. No listener, hooks, telemetry collection or device access.
const fs = require('node:fs');
const { runtime } = require('../lib/paths');
const net = require('node:net');
const { Dashboard } = require('../lib/dashboard');

function edit(folder, { action, config, page }) {
  const dashboard = new Dashboard(folder);
  switch (action) {
    case 'state': return dashboard.preferences();
    case 'preview': return { png: dashboard.preview({config, page}).toString('base64') };
    case 'config':
      dashboard.saveConfig(config);
      return dashboard.preferences();
    default: throw Error('不支持此操作');
  }
}

async function main() {
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (request.action === 'config') {
    // A concurrent startup must not leave a running service with stale settings.
    await new Promise((resolve, reject) => {
      const socket = net.connect(8765, '127.0.0.1');
      const busy = () => {
        socket.destroy();
        reject(Error('服务状态已变化，请重新保存'));
      };
      socket.setTimeout(1200, busy);
      socket.once('connect', busy);
      socket.once('error', e => e.code === 'ECONNREFUSED' ? resolve() : busy());
    });
  }
  return edit(runtime, request);
}

if (require.main === module) {
  main().then(value => process.stdout.write(JSON.stringify(value)),
    e => process.stdout.write(JSON.stringify({ error: e.message })));
}
module.exports = { edit };
