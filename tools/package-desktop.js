'use strict';
// Build a clean tree from an allowlist. Never package a checkout or the user's runtime.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const lock = require('../package-lock.json').packages;

function prepare(dest, license) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Build with Windows x64 Node.js');
  if (!fs.readFileSync(license, 'utf8').startsWith('Node.js is licensed')) throw Error('Invalid Node license');
  require('./firmware').verify();
  fs.mkdirSync(dest);
  const engine = path.join(dest, 'engine');
  const copy = (source, name, base = engine) => {
    const out = path.join(base, name);
    fs.mkdirSync(path.dirname(out), {recursive:true});
    fs.copyFileSync(source, out, fs.constants.COPYFILE_EXCL);
  };
  function files(folder, accept) {
    for (const item of fs.readdirSync(path.join(root, folder), {withFileTypes:true})) {
      if (item.isSymbolicLink()) throw Error('Unexpected link: ' + item.name);
      if (item.name === 'node_modules' || item.name.startsWith('.')) continue;
      const name = folder + '/' + item.name;
      if (item.isDirectory()) files(name, accept);
      else if (item.isFile() && accept(name)) copy(path.join(root, name), name);
    }
  }

  copy(path.join(root, '.runtime/desktop/TinyScreen.exe'), 'TinyScreen.exe', dest);
  copy(path.join(root, 'tools/Install-Desktop.ps1'), 'Install-Desktop.ps1', dest);
  copy(process.execPath, 'node.exe');
  copy(license, 'Node-LICENSE.txt');
  for (const name of ['LICENSE','THIRD-PARTY-NOTICES.md','SECURITY.md']) copy(path.join(root,name),name);
  const scripts = ['server.js','notify_glance.js','tools/Install-TinyScreen.ps1','tools/Start-TinyScreen.ps1',
    'tools/desktop-settings.js','tools/test-scenes.js','tools/agent-hooks.js'];
  for (const name of scripts) copy(path.join(root,name), name);
  files('lib', name => /^lib\/[^/]+\.js$/.test(name));
  for (const name of ['lib/settings-preview.wasm','firmware/src/atlas.bin'])
    copy(path.join(root,name),name);
  files('public', name => /^public\/[^/]+\.(?:html|css|js|json)$/.test(name) ||
    /^public\/flash\/(?:index\.html|manifest\.json|preview\.png|TinyScreen-MG01\.bin|TinyScreen-CJK\.bin)$/.test(name));
  files('firmware/licenses', name => /(?:license|\.txt$)/i.test(name));
  const publicBin = fs.readFileSync(path.join(engine, 'public/flash/TinyScreen-MG01.bin'));
  const key = path.join(root,'firmware/private/control.key');
  if (fs.existsSync(key) && publicBin.includes(fs.readFileSync(key))) throw Error('Private firmware in public/flash');

  // Only ship the dependency graph the server loads. ESP Web Tools has its own
  // pre-bundled browser distribution. Include licenses of its transitive packages too.
  const packages = new Set();
  function include(name, parent = '') {
    const nested = parent + '/node_modules/' + name;
    const folder = lock[nested] ? nested : 'node_modules/' + name;
    if (packages.has(folder)) return;
    const info = lock[folder];
    if (!info || require(path.join(root, folder, 'package.json')).version !== info.version)
      throw Error('Run npm ci before building: ' + name);
    packages.add(folder);
    for (const dep of Object.keys(info.dependencies || {})) include(dep, folder);
  }
  for (const name of Object.keys(lock[''].dependencies)) if (name !== 'esp-web-tools') include(name);
  include('@napi-rs/canvas-win32-x64-msvc');
  for (const folder of Object.keys(lock)) {
    if (!folder || !fs.existsSync(path.join(root, folder))) continue;
    files(folder, name => {
      const relative = name.slice(folder.length + 1);
      if (/^(?:licen[cs]e|notice|copying)/i.test(relative)) return true;
      if (folder === 'node_modules/esp-web-tools') return relative.startsWith('dist/web/');
      return packages.has(folder) && !/^(?:test|tests|bench|examples?)\//.test(relative)
        && /\.(?:json|[cm]?js|node|dat|wasm)$/i.test(relative);
    });
  }
  for (const name of ['@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node',
    '@napi-rs/canvas-win32-x64-msvc/icudtl.dat','esp-web-tools/dist/web/install-button.js']) {
    fs.accessSync(path.join(engine,'node_modules',name));
  }
  for (const agent of ['codex','antigravity']) {
    const template = fs.readFileSync(path.join(root, 'examples', agent + '-hooks.json'), 'utf8')
      .replaceAll('node \\"/path/to/TinyScreen/notify_glance.js\\" --' + agent + '-hook', '@TinyScreen@');
    if (!template.includes('@TinyScreen@') || template.includes('/path/to/')) throw Error('Check hook template');
    fs.writeFileSync(path.join(engine, 'tools', agent + '-hooks.json'), template);
  }
  fs.writeFileSync(path.join(engine, 'installed.json'), JSON.stringify({
    product: 'TinyScreen', platform:'win32-x64', node:process.version,
    nodeSha256:createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex')
  }, null, 2));
}

if (require.main === module) prepare(process.argv[2], process.argv[3]);
module.exports = { prepare };
