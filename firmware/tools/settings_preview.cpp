// Stateless snapshots for PC settings. No board I/O or persistent preferences.
#include "preview_panel.h"

static char packet[8192];
extern "C" {
void *loadAtlas(unsigned size){
    if(tinyAtlas)return nullptr;
    return const_cast<uint8_t *>(tinyAtlas=static_cast<uint8_t *>(malloc(size)));
}
char *input(){return packet;}
const uint16_t *snapshot(unsigned len,unsigned phase){
    if(len>sizeof packet)return nullptr;
    JsonDocument doc;
    if(deserializeJson(doc,packet,len))return nullptr;
    ms=1000+phase;
    needsStatusPage=true;
    localClock.sync(doc["clock"]|"00:00",doc["clockSecond"]|0,ms);
    if(!acceptStatus(doc["data"],""))return nullptr;
    fade.cancel();
    // Draw the settled page at the requested point in its animation.
    player.first=false;
    player.started=1000;
    player.changed=ms-500;
    drawPage(nullptr,0);
    if(styledTheme()){
        styled::since=1000;
        styled::draw(ms,false);
    }
    return lcd.data;
}
}
