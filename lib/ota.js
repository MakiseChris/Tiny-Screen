'use strict';
const crypto=require('node:crypto');

function inspect(image,key) {
  if(image.length<4120 || image.length>0x100000 || image[0]!==0xe9 ||
     image.readUInt32LE(4112)!==image.length || !image.includes(key))
    throw Error('固件格式或配对密钥不匹配。无线更新需要本机配对的 MG01 固件（.bin）。');
  let crc=0xffffffff;
  for(let i=0;i<image.length;i++){
    if(i<4112 || i>=4120) crc^=image[i]<<24;
    for(let bit=0;bit<8;bit++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
  }
  if((crc>>>0)!==image.readUInt32LE(4116)) throw Error('固件 CRC 校验失败');
  return crypto.createHash('md5').update(image).digest('hex');
}

function transfer(ws,key,image,digest,progress) {
  const aad=Buffer.from('ota:'+ws.challenge);
  return new Promise((resolve,reject)=>{
    let timer,expected=0;
    function finish(error){
      clearTimeout(timer);
      ws.off('close',closed);
      delete ws.otaAck;
      if(error) reject(Error(error));
      else resolve();
    }
    const closed=()=>finish('传输中断，请等小屏重新上线后再试');
    function send(value,data){
      const prefix=Buffer.alloc(4);
      prefix.writeUInt32LE(value);
      const nonce=crypto.randomBytes(12);
      const cipher=crypto.createCipheriv('chacha20-poly1305',key,nonce);
      cipher.setAAD(aad);
      const bytes=Buffer.concat([cipher.update(prefix),cipher.update(data),cipher.final()]);
      clearTimeout(timer);
      timer=setTimeout(closed,18000);
      ws.send(Buffer.concat([Buffer.from([0x55]),nonce,cipher.getAuthTag(),bytes]));
    }
    ws.once('close',closed);
    ws.otaAck=offset=>{
      if(offset!==expected) return finish('设备写入或校验失败，请检查小屏');
      progress(Math.floor(offset*100/image.length));
      if(offset===image.length) return finish();
      expected=Math.min(offset+4096,image.length);
      send(offset,image.subarray(offset,expected));
    };
    send(image.length,Buffer.from(digest));
  });
}
module.exports={inspect,transfer};
