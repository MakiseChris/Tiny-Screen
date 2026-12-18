'use strict';
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {setTimeout:sleep} = require('node:timers/promises');
const exec = promisify(execFile);

// The CLI may already have written a complete reply while its console clients
// are still shutting down. Neither a file lock nor a cleanup error is a quota error.
async function readWindowsReply(cwd,launch,maxBuffer,io=fs) {
  const file=path.join(cwd,'usage.json');
  try {
    let exitError;
    try { await launch(); } catch (e) { exitError=e; }
    let output;
    for (let i=0;;i++) {
      try {
        if ((await io.stat(file)).size > maxBuffer) throw Error('agy output too large');
        output=await io.readFile(file,'utf8');
        break;
      } catch (e) {
        if (i>=4 || !['EBUSY','EPERM','EACCES'].includes(e.code)) throw exitError || e;
        await sleep(100*(i+1));
      }
    }
    if (exitError) {
      let reply;
      try { reply=JSON.parse(output); } catch { throw exitError; }
      if (reply?.status!=='SUCCESS' || reply?.command?.name!=='usage' ||
          !Array.isArray(reply.command.data?.groups)) throw exitError;
    }
    return output;
  } finally {
    // Cleanup is independent of the result and may outlive this read.
    io.rm(cwd,{recursive:true,force:true,maxRetries:10,retryDelay:250})
      .catch(e=>console.warn('Antigravity temporary directory cleanup:',e.code));
  }
}

async function readAgyUsage() {
  const args = ['usage','--json'];
  const options = {windowsHide:true,timeout:23000,maxBuffer:1024*1024};
  if (process.platform !== 'win32') return (await exec('agy',args,options)).stdout;

  // agy can start its own console clients. Give them a headless console to
  // inherit. Redirect JSON separately so terminal escape codes never reach it.
  const system = path.join(process.env.SystemRoot,'System32');
  const local = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData/Local'),'agy/bin/agy.exe');
  const exe = require('node:fs').existsSync(local) ? local : 'agy.exe';
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(),'tinyscreen-agy-'));
  const command = 'call "%TINY_AGY%" '+args.join(' ')+' <nul >usage.json';
  return readWindowsReply(cwd,()=>exec(path.join(system,'conhost.exe'),
    ['--headless',path.join(system,'cmd.exe'),'/d','/v:off','/c',command],
    {...options,cwd,windowsVerbatimArguments:true,env:{...process.env,TINY_AGY:exe}}),options.maxBuffer);
}
module.exports = {readAgyUsage,readWindowsReply};
