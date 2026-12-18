'use strict';
// Create a unique pair locally. Never print it, embed a network password or overwrite an existing pair.
const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');

function generate(folder) {
  fs.mkdirSync(folder, {recursive:true, mode:0o700});
  if (fs.lstatSync(folder).isSymbolicLink()) throw Error('Refusing linked pairing directory');
  const keyFile = path.join(folder,'control.key');
  const header = path.join(folder,'control.h');
  if (fs.existsSync(keyFile) || fs.existsSync(header)) throw Error('Pairing files exist. Back them up before rotating keys.');
  const key = randomBytes(32);
  const bytes = Array.from(key, b => '0x'+b.toString(16).padStart(2,'0')).join(',');
  const options = {flag:'wx',mode:0o600};
  fs.writeFileSync(keyFile,key,options);
  fs.writeFileSync(header,'#pragma once\nstatic const uint8_t ControlKey[32] = {'+bytes+'};\n',options);
}
if (require.main === module) {
  generate(path.join(__dirname,'../firmware/private'));
  console.log('Created local pairing files in firmware/private/. Keep both files and the paired image private.');
}
module.exports = {generate};
