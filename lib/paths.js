'use strict';
const fs = require('node:fs');
const path = require('node:path');

function locations(root, local = process.env.LOCALAPPDATA) {
  const installed = fs.existsSync(path.join(root, 'node.exe'));
  const runtime = installed ? path.join(local, 'TinyScreen') : path.join(root, '.runtime');
  return {
    runtime,
    key: installed ? path.join(runtime, 'control.key') : path.join(root, 'firmware/private/control.key'),
    firmware: installed ? path.join(runtime, 'firmware.bin') : path.join(root, 'firmware/.pio/build/mg01_private/firmware.bin')
  };
}

module.exports = { locations, ...locations(path.resolve(__dirname, '..')) };
