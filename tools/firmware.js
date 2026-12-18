'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname,'..');
const at = file => path.join(root,file);
const read = file => fs.readFileSync(at(file));
const version = read('firmware/src/version.h').toString().match(/^#define TINYSCREEN_VERSION "(\d+\.\d+\.\d+)"$/m)[1];
const image = 'public/flash/TinyScreen-MG01.bin';
const manifest = 'public/flash/manifest.json';
const html = 'public/flash/index.html';
const build = 'firmware/.pio/build/mg01/firmware.bin';

function verifyImage(bin) {
  if (bin.length < 4120 || bin.length > 0x100000 || bin[0] !== 0xe9 ||
      bin.readUInt32LE(4112) !== bin.length ||
      !bin.includes('TinyScreen MG01 '+version+'\0') || !bin.includes(read('firmware/src/atlas.bin')))
    throw Error('Check the MG01 version, image size and atlas');
  if (bin.includes('otaProof') || bin.includes('hello:') && bin.includes('ota:'))
    throw Error('Paired builds must remain private');
  const key = at('firmware/private/control.key');
  if (fs.existsSync(key) && bin.includes(fs.readFileSync(key))) throw Error('Pairing key in public image');
  let crc = 0xffffffff;
  for (let i=0;i<bin.length;i++) {
    if (i<4112 || i>=4120) crc ^= bin[i]<<24;
    for(let j=0;j<8;j++) crc = (crc<<1) ^ (crc<0 ? 0x04c11db7 : 0);
  }
  if ((crc>>>0)!==bin.readUInt32LE(4116)) throw Error('Invalid eboot CRC');
}
function metadata(write=false) {
  const data = JSON.parse(read(manifest));
  const page = read(html).toString();
  const marker = '通用固件 v'+version;
  if (write) {
    data.version=version;
    fs.writeFileSync(at(manifest),JSON.stringify(data,null,2)+'\n');
    fs.writeFileSync(at(html),page.replace(/通用固件 v[\d.]+/,marker));
    return metadata();
  }
  const [board]=data.builds;
  if (data.version!==version || !page.includes(marker) || data.builds.length!==1 ||
      board.chipFamily!=='ESP8266' || board.parts.length!==1 ||
      board.parts[0].path!==path.basename(image) || board.parts[0].offset!==0)
    throw Error('Flash metadata mismatch. Run node tools/firmware.js sync');
}
function verify() {
  metadata();
  if (!fs.existsSync(at(image)) || !fs.existsSync(at(build))) throw Error('Run npm run firmware:build first');
  const bytes=read(image);
  if (!bytes.equals(read(build))) throw Error('Web image differs from the mg01 build');
  verifyImage(bytes);
  console.log('MG01 '+version+'  '+bytes.length+' bytes  SHA256 '+createHash('sha256').update(bytes).digest('hex'));
}
if (require.main===module) {
  const action=process.argv[2];
  if (action==='sync') metadata(true);
  else if (action==='verify') verify();
  else if (action==='stage') {
    const bin=read(build);
    verifyImage(bin);
    metadata(true);
    fs.writeFileSync(at(image),bin);
    verify();
  } else throw Error('Expected sync, stage or verify');
}
module.exports={metadata,verify,verifyImage,version};
