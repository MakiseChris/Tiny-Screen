// Host regression test with the same RGB565 strip renderer as the device.
#ifdef NDEBUG
#undef NDEBUG
#endif
#include "preview_panel.h"
#include <fstream>
#include <vector>

int main(){
    std::ifstream font("src/atlas.bin",std::ios::binary);
    std::vector<uint8_t> bytes(std::istreambuf_iterator<char>(font),{});
    assert(!bytes.empty());tinyAtlas=bytes.data();
    JsonDocument data;
    assert(!deserializeJson(data,R"({"state":"working","theme":"pulseLarge","agent":"antigravity","elapsed":83,"stats":{"speed":"≈22.2","input":"32.5K","total":"1.84K","cache":"80%"},"limit":{"label":"Codex 5h 剩余","pct":68}})"));
    online=true;
    auto receive=[&](bool transition){
        assert(acceptStatus(data.as<JsonObjectConst>(),"test"));
        assert(fade.pending()==transition);
        if(transition)for(int j=0;j<2;j++){
            ms+=200;fade.tick(ms,backlight,drawPage,millis);
        }
        assert(!fade.active() && !lcd.left);
    };
    receive(true);
    assert(theme==PulseLarge && player.sample.mode==pulse::Summary);
    animate(ms); // Match the wave phase used for the full redraw below.
    std::vector<uint16_t> frame(lcd.data,lcd.data+240*240);
    for(int j=0;j<6;j++){
        bool wide=j%2;
        data["count"]=wide?99:1;
        data["index"]=wide?98:1;
        data["stats"]["speed"]=wide?"≈1234.5":"≈1.0";
        data["stats"]["input"]=wide?"98.7M":"0";
        data["stats"]["total"]=wide?"1.34K":"—";
        data["stats"]["cache"]=wide?"100%":"0%";
        data["limit"]["label"]=wide?"本周剩余":"Codex 5h 剩余";
        data["limit"]["pct"]=wide?100:0;
        receive(false);
        std::copy_n(lcd.data,240*240,frame.begin());
        largePulse::page(ms);
        assert(std::equal(frame.begin(),frame.end(),lcd.data));
    }
    lcd.written=0;
    data["stats"]["speed"]="≈99.9";
    receive(false);
    assert(lcd.written==149*54);
    std::copy_n(lcd.data,240*240,frame.begin());
    ms+=100;animate(ms);
    assert(!std::equal(frame.begin()+240*203,frame.end(),lcd.data+240*203));
    assert(std::equal(frame.begin()+240*35,frame.begin()+240*203,lcd.data+240*35));
    data["headline"]="正在编译一段很长的标题";
    receive(true);
    assert(largePulse::scrolling);
    ms+=2100;animate(ms);
    data.remove("stats");receive(true);
    assert(!usageVisible && player.sample.mode==pulse::Summary);
    data["kind"]="stale";receive(true);
    assert(player.sample.mode==pulse::Work);
    assert(!deserializeJson(data,R"({"state":"idle","theme":"pulseLarge","pages":[{"id":"clock","seconds":2},{"id":"network","seconds":2},{"id":"codex","pct":100,"seconds":2},{"id":"weather","temp":-12,"seconds":2},{"id":"quiet"}]})"));
    localClock.sync("09:41",59,ms);
    receive(true);
    assert(!player.sample.stacked);
    for(int j=0;j<95;j++){ms+=100;animate(ms);fade.tick(ms,backlight,drawPage,millis);}
    assert(player.sample.mode==pulse::Quiet);
    for(auto pixel:lcd.data)assert(pixel==0);
    data["theme"]="pulse";receive(true);
    assert(!theme && !player.sample.large);

    // Build the clearance mask from the actual antialiased tick spans.
    // A stale erase rectangle can cut a tick even if no digit touches it.
    static Panel dial;
    std::vector<bool> nearTick(240*240),tick(240*240);
    for(int i=0;i<60;i++)player.mark(dial,i,pulse::White);
    for(int y=0;y<240;y++)for(int x=0;x<240;x++)if(dial.data[y*240+x]){
        tick[y*240+x]=true;
        for(int j=-6;j<=6;j++)for(int k=-6;k<=6;k++)
            if(j*j+k*k<=36)nearTick[(y+j)*240+x+k]=true;
    }
    for(const char *id:{"codex","agy"}){
        assert(!deserializeJson(data,R"({"state":"idle","theme":"pulseLarge","pages":[{"label":"WEEK","pct":100}]})"));
        data["pages"][0]["id"]=id;
        receive(true);
        ms+=1000;
        for(int pct=0;pct<=101;pct++){
            auto s=player.sample;
            s.pct=pct==101?9:pct; // Also exercise a live 100% -> 9% update.
            player.update(s,ms,false);
            pulseDraw(ms);
            assert(player.shown==s.pct);
            for(int i=0;i<60;i++)
                player.mark(dial,i,i<(s.pct*60+50)/100?s.ink:pulse::Dim);
            int digits=0;
            for(int y=0;y<240;y++)for(int x=0;x<240;x++){
                int at=y*240+x;
                if(tick[at])assert(lcd.data[at]==dial.data[at]);
                if(y>=90 && y<142 && lcd.data[at]==pulse::White){
                    assert(!nearTick[at]);
                    ++digits;
                }
            }
            assert(digits>0);
        }
    }
}
