'use strict';
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function windowsCli() {
  const local = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData/Local'),'agy/bin/agy.exe');
  return fs.existsSync(local) ? local : 'agy.exe';
}

// On Windows the CLI can fail during shutdown after sending a complete reply.
function successfulUsage(output) {
  let reply;
  try { reply=JSON.parse(output); } catch { return false; }
  return reply?.status==='SUCCESS' && reply?.command?.name==='usage' &&
    Array.isArray(reply.command.data?.groups);
}

function readAgyUsage(launch=execFile,platform=process.platform) {
  const windows=platform==='win32';
  const options={windowsHide:true,shell:false,timeout:23000,maxBuffer:1024*1024};
  // After 15 minutes agy's detached updater can launch a visible "agy --version".
  // windowsHide only covers our child. Skip updates for this query alone.
  if (windows) options.env={...process.env,AGY_CLI_DISABLE_AUTO_UPDATE:'true'};
  return new Promise((resolve,reject)=>{
    const child=launch(windows?windowsCli():'agy',['usage','--json'],options,(error,stdout)=>{
      if (!error || (windows && error.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && successfulUsage(stdout))) {
        resolve(stdout);
      } else reject(error);
    });
    child.stdin?.end();
  });
}
module.exports = {readAgyUsage};
