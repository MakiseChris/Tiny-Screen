// Local dashboard. No framebuffer: compose scanlines in the shared SPI strip.
// Included inside main.cpp's anonymous namespace after the panel and clock.
struct LocalPage {
    pulse::Sample sample;
    uint32_t duration=8000;
    char heading[44]={},caption[40]={},left[40]={},right[28]={},temp[8]={},detail[32]={};
    int degrees=0;
};
LocalPage pages[6];
unsigned pageCount=0,pageIndex=0,seenModes=0,unexpectedBinary=0;
uint32_t pageSince=0,waveAt=0;
char dateText[8],weekday[5],headline[80];
struct Usage {
    char label[36],pct[12],input[16],output[16],cache[12],speed[16];
    uint16_t color;
} usage;
bool usageVisible=false;
unsigned statsUpdates=0,themeSeen=0;
int theme=0,year=0,zoneMinutes=0,job=0;
constexpr int RetroLarge=3;
constexpr int PulseLarge=4;
bool styledTheme(){return theme!=0 && theme!=PulseLarge;}

uint16_t accent(int pct,JsonObjectConst data,uint16_t normal){
    return pct<(data["danger"]|10)?pulse::color(0xff3d42):
        pct<(data["warn"]|25)?pulse::color(0xffb800):normal;
}
void speedLabel(float n,char *dst,char *unit){
    int i=n>=1048576?2:n>=1024?1:0;
    float v=constrain(n,0.f,9999.f*1048576)/(i==2?1048576:i?1024:1);
    // Avoid printf's floating-point conversion stack on the ESP8266.
    if(i && v<1000){
        unsigned tenths=std::min(10000u,unsigned(v*10+.5f));
        snprintf(dst,7,"%u.%u",tenths/10,tenths%10);
    }else snprintf(dst,7,"%u",unsigned(v+.5f));
    strcpy(unit,i==2?"MB/s":i?"KB/s":"B/s");
}
__attribute__((noinline)) void loadPages(JsonObjectConst data,uint32_t now){
    const auto previous=player.sample.mode;
    pageCount=0;
    pageIndex=0;
    strlcpy(dateText,data["date"]|"--/--",sizeof dateText);
    const char *days[]={"SUN","MON","TUE","WED","THU","FRI","SAT"};
    strcpy(weekday,days[constrain(data["day"]|0,0,6)]);
    for(JsonObjectConst d:data["pages"].as<JsonArrayConst>()){
        if(pageCount>=6) break;
        LocalPage &p=pages[pageCount];
        p=LocalPage{};
        p.duration=1000u*constrain(d["seconds"]|8,2,3600);
        auto &s=p.sample;
        s.large=theme==PulseLarge;
        s.ink=pulse::color(0xa8b8ff);
        if(d["id"]=="network"){
            s.mode=pulse::Network;s.ink=pulse::color(0x20e8b0);
            strcpy(p.heading,"NETWORK");
            speedLabel(d["down"]|0.f,s.rates[0],p.left);
            speedLabel(d["up"]|0.f,s.rates[1],p.right);
            auto trend=d["trend"].as<JsonArrayConst>();
            float peak=1024;
            for(auto v:trend)peak=std::max(peak,v.as<float>());
            int j=42-std::min(42,int(trend.size()));
            for(auto v:trend)if(j<42)s.bars[j++]=2+int(39*std::max(0.f,v.as<float>())/peak+.5f);
            snprintf(p.caption,sizeof p.caption,"%u s",unsigned(trend.size()));
        }else if(d["id"]=="codex" || d["id"]=="agy"){
            bool ag=d["id"]=="agy";
            s.mode=ag?pulse::Agent:pulse::Codex;
            s.pct=constrain(d["pct"]|0,0,100);
            s.ink=accent(s.pct,data,ag?pulse::color(0x20e8b0):s.ink);
            strcpy(p.heading,ag?"ANTIGRAVITY":"CODEX");
            strlcpy(p.detail,ag?"GEMINI":d["label"]|"",sizeof p.detail);
            snprintf(p.caption,sizeof p.caption,"%s 剩余",ag?"Gemini":d["label"]=="WEEK"?"本周":d["label"]|"");
            if(!d["remaining"].isNull()){
                strlcpy(p.left,d["other"]|"",sizeof p.left);
                snprintf(p.right,sizeof p.right,"%d%%",d["remaining"]|0);
            }else{
                strcpy(p.left,d["reset"]==true?"重置":"更新于");
                strlcpy(p.right,d["time"]|"",sizeof p.right);
            }
        }else if(d["id"]=="weather"){
            s.mode=pulse::Weather;s.ink=pulse::color(0xffb800);
            int c=s.weather=d["code"]|0;
            snprintf(p.heading,sizeof p.heading,"%s  WEATHER",d["city"]|"");
            strlcpy(p.detail,d["city"]|"",sizeof p.detail);
            p.degrees=constrain(d["temp"]|0,-99,99);
            snprintf(p.temp,sizeof p.temp,"%u",unsigned(abs(p.degrees))%100);
            snprintf(p.caption,sizeof p.caption,"%s",c==0?"晴":c<4?"多云":c<50?"雾":c>=95?"雷雨":(c>=71&&c<=77)||c>=85?"雪":"雨");
            snprintf(p.left,sizeof p.left,"H %d C   L %d C",d["high"]|0,d["low"]|0);
            if(s.large)snprintf(p.left,sizeof p.left,"H %d°   L %d°",d["high"]|0,d["low"]|0);
            if(!d["rain"].isNull())snprintf(p.right,sizeof p.right,"降水 %d%%",d["rain"]|0);
        }else if(d["id"]=="quiet"){
            s.mode=pulse::Quiet;
        }else{
            s.mode=pulse::Clock;s.stacked=!s.large && (data["stacked"]|true);
            strcpy(p.heading,"LOCAL TIME");
        }
        if(previous==s.mode)pageIndex=pageCount;
        ++pageCount;
    }
    if(!pageCount){
        pages[0]=LocalPage{};
        pages[0].sample.mode=pulse::Clock;
        pages[0].sample.ink=pulse::color(0xa8b8ff);
        pages[0].sample.large=theme==PulseLarge;
        pages[0].sample.stacked=theme!=PulseLarge;
        pageCount=1;
    }
    if(pages[pageIndex].sample.mode!=previous)pageSince=now;
}

// Composite once onto the actual paper. A field also clears the margins
// when a live value shrinks. Static labels only touch their own bounds.
void drawText(const char *text,int x,int y,int span,uint16_t ink,int align,
              uint16_t bg,int scale,bool field){
    view.setTask(text,theme!=0);
    int w=std::min(span/scale,view.width)*scale;
    int offset=(span-w)*align/2;
    if(!field){
        x+=offset;
        span=w;
        offset=0;
    }
    if(!span)return;
    lcd.startWrite();
    lcd.setAddrWindow(x,y,span,16*scale);
    for(int row=0;row<16*scale;row++){
        std::fill_n(pixels,offset,bg);
        view.labelRow(pixels+offset,row,w,ink,bg,scale);
        std::fill(pixels+offset+w,pixels+span,bg);
        lcd.pushPixels(pixels,span);
    }
    lcd.endWrite();
}
void label(const char *text,int x,int y,int span,uint16_t ink=0xffff,int align=0,int scale=1){
    drawText(text,x,y,span,ink,align,0,scale,false);
}
void field(const char *text,int x,int y,int span,uint16_t ink,int align=0,uint16_t bg=0,int scale=1){
    drawText(text,x,y,span,ink,align,bg,scale,true);
}
void bigTime(){
    const bool stacked=player.sample.stacked;
    const int w=stacked?70:48,h=stacked?100:78;
    uint16_t ramp[16];
    pulse::Player::palette(pulse::White,ramp);
    for(int pair=0;pair<2;pair++){
        const char *digits=view.clock+pair*3;
        unsigned a=screen::clockDigit(digits[0],stacked),b=screen::clockDigit(digits[1],stacked);
        lcd.startWrite();
        lcd.setAddrWindow(stacked?11:16+pair*112,stacked?12+pair*116:52,2*w,h);
        for(int y=0;y<h;y++){
            a=screen::clockRow(a,pixels,w,ramp);
            b=screen::clockRow(b,pixels+w,w,ramp);
            lcd.pushPixels(pixels,2*w);
        }
        lcd.endWrite();
    }
}
void headerTime(){
    if(theme==PulseLarge){
        screen::largeText(lcd,pixels,view.clock,166,22,61,player.sample.ink,2);
        return;
    }
    field(view.clock,172,14,54,player.sample.ink,2);
}
#include "metric_font.h"
// Native-size readings. Every field covers the previous value in one write.
void metric(const char *v,int x,int cy,int width,uint16_t fg,uint16_t paper){
    int n=strlen(v);
    if(!n || n>6 || n*12>width || strspn(v,metricChars)!=size_t(n)){v="--";n=2;}
    int ids[6];
    for(int i=0;i<n;i++)ids[i]=strchr(metricChars,v[i])-metricChars;
    uint16_t ramp[16];
    for(int i=0;i<16;i++)ramp[i]=pulse::HeaderBars::blend(paper,fg,i*17);
    lcd.startWrite();lcd.setAddrWindow(x,cy-11,width,22);
    for(int y=0;y<22;y++){
        std::fill_n(pixels,width,paper);
        for(int i=0;i<n;i++)for(int j=0;j<6;j++){
            const uint8_t *p=metricGlyphs[ids[i]]+6*y+j;
#ifdef ARDUINO
            uint8_t b=pgm_read_byte(p);
#else
            uint8_t b=*p;
#endif
            int at=width-12*(n-i)+2*j;
            pixels[at]=ramp[b>>4];pixels[at+1]=ramp[b&15];
        }
        lcd.pushPixels(pixels,width);
    }
    lcd.endWrite();
}
void title(uint32_t now){
    if(*headline){label(headline,14,143,212,pulse::White,0,2);return;}
    int8_t wave[184]={};
    if(view.state==screen::Working){
        float t=(now-player.started)%4000*(pulse::Tau/4000);
        pulse::Phase a(t,.063f),b(-2*t,.09f);
        for(auto &v:wave){v=29+int(7*a.s+2*b.s);a.advance();b.advance();}
    }
    lcd.startWrite();
    lcd.setAddrWindow(14,132,196,52);
    for(int y=0;y<52;y++){
        screen::titleRow(pixels,view.state,y,wave,player.sample.ink);
        lcd.pushPixels(pixels,196);
    }
    lcd.endWrite();
    waveAt=now;
}
#include "local_themes.h"
#include "pulse_large.h"
void drawPage(const uint8_t *,size_t){
    const auto &s=player.sample;
    const auto &p=pages[pageIndex];
    const auto ink=s.ink;
    themeSeen|=1u<<theme;
    if(styledTheme()){
        styled::draw(millis(),true);
        ++frameCount;
        seenModes|=1u<<s.mode;
        return;
    }
    lcd.fillScreen(0);
    if(theme==PulseLarge)largePulse::page(millis());
    else if(view.state!=screen::Idle){
        label(view.anti?"ANTIGRAVITY":"CODEX",36,14,138);
        if(usageVisible)styled::workStats();
        title(millis());
        lcd.drawFastHLine(15,194,210,pulse::Dim);
        headerTime();
        if(!usageVisible){
            field(styled::subtitles[job],15,208,152,0xffff);
            field(view.state==screen::Approval?"WAIT":styled::words[job],167,208,58,ink,2);
        }
        styled::position();
    }else if(s.mode==pulse::Clock){
        bigTime();
        if(s.stacked){
            label(weekday,188,91,51,ink,1);
            label(dateText,187,116,52,0xffff,1);
        }else{
            label(p.heading,36,14,120);label(weekday,170,14,55,ink,2);
            label(dateText,16,198,120);
        }
    }else if(s.mode!=pulse::Quiet){
        label(p.heading,36,14,134);headerTime();
        lcd.drawFastHLine(15,194,210,pulse::Dim);
        if(s.mode==pulse::Network){
            for(int i=0;i<2;i++){
                int y=67+48*i;
                uint16_t k=i?pulse::Gray:ink;
                label(i?"上传":"下载",180,y-16,45,k,2);
                label(i?p.right:p.left,177,y,48,k,2);
                int dir=i?-1:1;
                lcd.drawFastVLine(26,y-10,20,k);
                for(int j=0;j<8;j++)lcd.drawFastHLine(26-j,y+dir*(10-j),2*j+1,k);
            }
            label("下载趋势",15,208,110);label(p.caption,157,208,68,ink,2);
        }else if(s.mode==pulse::Weather){
            int w=37*strlen(p.temp),x=p.degrees<0?31:16;
            if(p.degrees<0)lcd.fillRect(13,99,15,4,0xffff);
            player.number(lcd,pixels,x+w/2,100,p.temp,p.temp,37,64,w,1,pulse::White);
            lcd.drawCircle(x+w+5,72,4,0xffff);
            label(p.caption,15,157,90);label(p.right,108,157,117,pulse::Gray,2);
            label(p.left,15,208,148);label(dateText,168,208,57,ink,2);
        }else{
            label(p.caption,68,146,104,ink,1);
            label(p.left,15,208,107);label(p.right,123,208,102,ink,2);
        }
    }
    pulseDraw(millis());
    lastFrame=millis();
    ++frameCount;
    seenModes|=1u<<s.mode;
}
