// Host-only regression checks. Link with display.cpp like local_preview.cpp.
#define main preview_driver
#include "local_preview.cpp"
#undef main

int main(){
    std::ifstream font("src/atlas.bin",std::ios::binary);
    std::vector<uint8_t> bytes(std::istreambuf_iterator<char>(font),{});
    assert(!bytes.empty());tinyAtlas=bytes.data();
    JsonDocument data;
    assert(!deserializeJson(data,R"({"state":"working","theme":"retro","task":"正在优化工作界面","elapsed":84,"stats":{"speed":"≈22.2","input":"32.5K","total":"1.84K","cache":"80%"},"limit":{"label":"Codex 5h 剩余","pct":68}})"));
    online=true;
    assert(acceptStatus(data.as<JsonObjectConst>(),"test"));
    ms+=200;fade.tick(ms,backlight,drawPage,millis);
    ms+=200;fade.tick(ms,backlight,drawPage,millis);
    assert(!fade.active());
    std::ofstream out(".pio/retro-work.bin",std::ios::binary);
    for(int i=0;i<24;i++){
        styled::draw(styled::since+i*160,false);
        out.write((char*)lcd.data,sizeof lcd.data);
    }
    std::vector<uint16_t> baseline(lcd.data,lcd.data+240*240);
    for(auto speed:{"—","≈0.0","≈100.0","≈9999.0","≈22.2"}){
        data["stats"]["speed"]=speed;
        assert(acceptStatus(data.as<JsonObjectConst>(),"test"));
        assert(!fade.active() && !lcd.left);
        for(int y=0;y<240;y++)for(int x=0;x<240;x++){
            if(x>=25 && x<116 && y>=100 && y<136)continue;
            assert(lcd.data[y*240+x]==baseline[y*240+x]);
        }
    }
    assert(std::equal(baseline.begin(),baseline.end(),lcd.data));
    // Even an older sender may include task text. Never render or scroll it.
    data["task"]="sensitive task name";
    assert(acceptStatus(data.as<JsonObjectConst>(),"changed"));
    assert(!fade.active());
    styled::draw(styled::since+23*160,false);
    assert(std::equal(baseline.begin(),baseline.end(),lcd.data));

    // The large version keeps alerts and counters separate from the title.
    data["theme"]="retroLarge";
    data["agent"]="antigravity";
    assert(acceptStatus(data.as<JsonObjectConst>(),"large"));
    ms+=200;fade.tick(ms,backlight,drawPage,millis);
    ms+=200;fade.tick(ms,backlight,drawPage,millis);
    assert(theme==RetroLarge && !fade.active());
    for(int i=0;i<4;i++){
        bool wide=i%2;
        data["count"]=wide?99:1;
        data["index"]=wide?98:1;
        data["stats"]["speed"]=wide?"≈12345.6":"≈1.0";
        data["stats"]["input"]=wide?"98.7M":"0";
        data["stats"]["total"]=wide?"1.34K":"—";
        data["stats"]["cache"]=wide?"100%":"0%";
        data["limit"]["label"]=wide?"本周剩余":"5h 剩余";
        data["limit"]["pct"]=wide?100:0;
        assert(acceptStatus(data.as<JsonObjectConst>(),"live"));
        assert(!fade.active() && !lcd.left);
        std::copy_n(lcd.data,240*240,baseline.begin());
        styled::draw(ms,true);
        assert(std::equal(baseline.begin(),baseline.end(),lcd.data));
    }

    // A live network update must match a fresh page even when the digit
    // count, unit and decimal point all change. Exercise both rows.
    assert(!deserializeJson(data,R"({"state":"idle","theme":"retro","date":"12/24","pages":[{"id":"network"}]})"));
    localClock.sync("09:41",0,ms);
    const int rates[]={1023,1024000,1023999,910131,37000000,2500,8,0,500,1024,1048576};
    constexpr int count=sizeof rates/sizeof rates[0];
    for(const char *style:{"retro","retroLarge"})for(int i=0;i<count;i++){
        data["theme"]=style;
        data["pages"][0]["down"]=rates[i];
        data["pages"][0]["up"]=rates[(i+5)%count];
        assert(acceptStatus(data.as<JsonObjectConst>(),"net"));
        if(!i){
            ms+=200;fade.tick(ms,backlight,drawPage,millis);
            ms+=200;fade.tick(ms,backlight,drawPage,millis);
        }
        assert(!fade.active());
        ms+=100;animate(ms);
        assert(!lcd.left);
        std::copy_n(lcd.data,240*240,baseline.begin());
        styled::draw(ms,true);
        assert(std::equal(baseline.begin(),baseline.end(),lcd.data));
    }
}
