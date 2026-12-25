#pragma once
// Shared 240x240 RGB565 panel for native tests and the settings preview.
#include <ArduinoJson.h>
#include "../src/pulse.h"
#include "../src/offline_clock.h"
#include "../src/page_fade.h"
#include <cassert>
#include <string>
const uint8_t *tinyAtlas;
#ifdef __wasm__
using String=const char *;
#else
using String=std::string;
#endif
#define constrain(x,l,h) std::clamp((x),(l),(h))
size_t strlcpy(char *d,const char *s,size_t n){return snprintf(d,n,"%s",s);}
struct Panel {
    uint16_t data[240*240];
    int fills=0,written=0;
    int start,width,left=0,pos;
    void startWrite(){assert(!left);}
    void endWrite(){assert(!left);}
    void setAddrWindow(int x,int y,int w,int h){
        assert(!left && x>=0 && y>=0 && x+w<=240 && y+h<=240);
        start=y*240+x;width=w;left=w*h;pos=0;
    }
    void pushPixels(uint16_t *src,int n){
        assert(n<=left);
        written+=n;
        while(n--){data[start+pos/width*240+pos%width]=*src++;pos++;left--;}
    }
    void fillRect(int x,int y,int w,int h,uint16_t c){
        fills++;
        assert(x>=0 && y>=0 && x+w<=240 && y+h<=240);
        for(int i=0;i<h;i++)std::fill_n(data+(y+i)*240+x,w,c);
    }
    void fillScreen(uint16_t c){fillRect(0,0,240,240,c);}
    void drawFastHLine(int x,int y,int w,uint16_t c){fillRect(x,y,w,1,c);}
    void drawFastVLine(int x,int y,int h,uint16_t c){fillRect(x,y,1,h,c);}
    void drawCircle(int x,int y,int r,uint16_t c){
        for(int i=0;i<40;i++)fillRect(x+round(r*cos(i*.16)),y+round(r*sin(i*.16)),1,1,c);
    }
} lcd;
screen::View view;
pulse::Player player;
PageFade fade;
OfflineClock localClock;
uint16_t pixels[960];
bool needsStatusPage=true,online=false;
uint32_t timerSeconds,timerBase,sessionStart,frameCount,lastFrame,ms=1000;
int brightness;
String version;
uint32_t millis(){return ms;}
void backlight(unsigned){}
void pulseDraw(uint32_t now){player.draw(lcd,pixels,now);}
#include "../src/local_ui.h"
#include "../src/local_status.h"
