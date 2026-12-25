// Feed newline-delimited local status packets on stdin. Output RGB565 frames.
#include <iostream>
#include <fstream>
#include <vector>
#include "preview_panel.h"
int main(){
    std::ifstream font("src/atlas.bin",std::ios::binary);
    std::vector<uint8_t> bytes(std::istreambuf_iterator<char>(font),{});
    assert(!bytes.empty());tinyAtlas=bytes.data();
    uint16_t ramp[16];
    pulse::Player::palette(pulse::White,ramp);
    unsigned cursor=screen::clockDigit('0',true);
    for(bool stacked:{true,false}){
        int w=stacked?70:48,h=stacked?100:78;
        for(char digit='0';digit<='9';++digit){
            assert(cursor==screen::clockDigit(digit,stacked));
            unsigned solid=0,edges=0;
            for(int y=0;y<h;y++){
                cursor=screen::clockRow(cursor,pixels,w,ramp);
                assert(!pixels[0] && !pixels[w-1]);
                for(int x=0;x<w;x++){
                    solid+=pixels[x]==pulse::White;
                    edges+=pixels[x]!=0 && pixels[x]!=pulse::White;
                }
            }
            assert(solid>0 && edges>0 && edges<solid);
        }
    }
    assert(cursor==bytes.size());
    std::ofstream out(".pio/local.bin",std::ios::binary);
    String line;
    while(std::getline(std::cin,line)){
        JsonDocument doc;
        assert(!deserializeJson(doc,line));
        localClock.sync("09:41",35,ms);
        assert(acceptStatus(doc["data"],doc["data"]["version"]|""));
        if(usageVisible && doc["data"]["stats"]["speed"]=="≈22.2")
            assert(!strcmp(usage.speed,"22.2"));
        online=true;
        for(int j=0;j<32;j++,ms+=34){
            fade.tick(ms,backlight,drawPage,millis);
            animate(ms);
        }
        assert(!lcd.left);
        out.write((char*)lcd.data,sizeof lcd.data);
        if(usageVisible){
            // Shrinking a value must not clear the panel, fade or touch siblings.
            int prior=lcd.fills;
            lcd.written=0;
            doc["data"]["elapsed"]=timerSeconds+(ms-timerBase)/1000;
            doc["data"]["stats"]["speed"]="≈1.0";
            assert(acceptStatus(doc["data"],version));
            assert(!fade.active() && lcd.fills==prior);
            if(!theme)assert(lcd.written==110*40);
            if(theme==2)assert(lcd.written==98*44);
            if(theme==1 && job==0){
                assert(lcd.written==91*36);
                assert(lcd.start==100*240+25 && lcd.width==91);
            }
            assert(!lcd.left);
        }
    }
    std::cout<<"modes="<<seenModes<<" frames="<<frameCount<<"\n";
    return 0;
}
