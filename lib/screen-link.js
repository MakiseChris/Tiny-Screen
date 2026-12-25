'use strict';

// Mobile browsers have their own heartbeat. On MG01 a pong proves the TCP
// path, while a link report also proves the board has accepted fresh status.
function stale(ws,now=Date.now()){
  if(ws.otaAck || ws.ack)return false;
  const at=ws.info?.link?.at ?? ws.heardAt;
  return at!=null && now-at>=11000;
}

function probe(ws,now){
  if(ws.readyState!==1 || !ws.device)return;
  if(ws.otaAck || ws.ack){
    ws.heardAt=now;
    return;
  }
  const quiet=now-ws.heardAt;
  if(quiet>=16000 && ws.probes>=2){
    ws.closeSource='no-response';
    ws.terminate();
    return;
  }
  if(quiet>=5500 && (!ws.probedAt || now-ws.probedAt>=4000)){
    ws.probedAt=now;
    ws.probes++;
    ws.ping();
  }
}

function heard(ws,now=Date.now()){
  ws.heardAt=now;
  ws.probes=0;
  ws.isAlive=true;
}

function diagnostics(msg,fields){
  const result={};
  for(const name of fields)if(Number.isSafeInteger(msg[name]))result[name]=msg[name];
  return result;
}

function acceptLink(ws,msg,now=Date.now()){
  if(!ws.paired || ![msg.rssi,msg.gap,msg.up].every(Number.isSafeInteger))return;
  ws.info.link={at:now,rssi:msg.rssi,pushAgeMs:msg.gap,uptimeMs:msg.up,
    ...diagnostics(msg,['heap','maxLoopMs','channel','mode','fps','frames','seen','binary','stack','theme','themes','fields','draws'])};
  heard(ws,now);
}

function replacePrevious(clients,ws){
  // Only retire a previous, authenticated connection from this same peer.
  if(!ws.paired || !ws._socket?.remoteAddress)return;
  for(const old of clients){
    if(old===ws || !old.paired || old.readyState!==1 || old.otaAck || old.ack)continue;
    if(old._socket?.remoteAddress===ws._socket.remoteAddress && old.info.ip===ws.info.ip){
      old.closeSource='replaced';
      old.terminate();
    }
  }
}

function connection(clients,lastPoll,now=Date.now()){
  const screens=[...clients].filter(c=>c.device && c.readyState===1 && c.v3);
  const live=screens.filter(c=>!stale(c,now));
  const screen=live.find(c=>c.paired) || live[0];
  const linkState=screen?'push':lastPoll && now-lastPoll<6000?'poll':screens.length?'unstable':'offline';
  return {screen,linkState};
}

module.exports={stale,probe,heard,diagnostics,acceptLink,replacePrevious,connection};
