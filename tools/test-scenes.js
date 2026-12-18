'use strict';
const http=require('node:http');
const request=http.request({
  hostname:'127.0.0.1',port:8765,path:'/manage/test-scenes'+(process.argv.includes('--stress')?'?stress=1':''),method:'POST',
  headers:{'X-TinyScreen':'settings'}
},res=>{
  if(res.statusCode===404){
    console.error('请先运行 .\\Start-TinyScreen.cmd --restart 加载新版服务。');
    process.exitCode=1;
    res.resume();
    return;
  }
  if(res.statusCode!==200) process.exitCode=1;
  res.pipe(process.stdout);
  res.on('aborted',()=>{console.error('测试连接中断');process.exitCode=1;});
});
request.on('error',err=>{
  console.error('无法连接 TinyScreen，请先启动本地服务。',err.message);
  process.exitCode=1;
});
request.setTimeout(30000,()=>request.destroy(new Error('等待服务响应超时')));
request.end();
