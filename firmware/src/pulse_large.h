// Native 240 x 240 Pulse layout. The player still owns the animated icons,
// clock, quota ring and throughput graph. Only dirty fields cross the SPI bus.
namespace largePulse {
using screen::Face;
using pulse::White;
constexpr uint16_t gray=0xb5b8,rule=0x2946;
bool scrolling=false;

void text(const char *value,int x,int cy,int w,uint16_t ink=White,int align=0,Face face=Face::Label){
    screen::largeText(lcd,pixels,value,x,cy,w,ink,align,face);
}
void position(){
    int counter=*view.position?(strlen(view.position)>3?52:32):0;
    text(view.anti?"ANTIGRAVITY":"CODEX",37,22,126-counter,White);
    if(counter)text(view.position,163-counter,22,counter,gray,2);
}
void divider(int y){lcd.drawFastHLine(14,y,212,rule);}

void stats(const Usage *old=nullptr){
    const uint16_t ink=player.sample.ink;
    const char *speed=usageVisible?usage.speed:"--";
    if(!old || strcmp(speed,old->speed)){
        // Same window for a four-digit speed and an unusually long one.
        text(speed,13,67,149,White,0,Face::Hero);
    }
    if(!old){
        text("tok/s",165,78,62,ink,2);
        divider(101);
        text("输入",13,119,75,gray);
        text("输出",94,119,75,gray);
        text("缓存",172,119,55,gray,2);
        divider(201);
    }
    if(!old || strcmp(usage.input,old->input))
        text(usageVisible?usage.input:"--",13,145,75,White,0,Face::Metric);
    if(!old || strcmp(usage.output,old->output))
        text(usageVisible?usage.output:"--",94,145,75,White,0,Face::Metric);
    if(!old || strcmp(usage.cache,old->cache))
        text(usageVisible?usage.cache:"--",172,145,55,ink,2,Face::Metric);
    if(!old || strcmp(usage.label,old->label)){
        const char *label=usageVisible?usage.label:"剩余额度";
        if(strstr(label,"5h"))label="5h 剩余";
        else if(strstr(label,"本周"))label="本周剩余";
        text(label,13,182,77);
    }
    if(!old || strcmp(usage.pct,old->pct) || usage.color!=old->color){
        const char *value=usageVisible?usage.pct:"--";
        uint16_t color=usageVisible?usage.color:gray;
        int active=(atoi(value)*11+50)/100;
        for(int i=0;i<11;i++)lcd.fillRect(94+6*i,175,4,14,i<active?color:rule);
        text(value,163,182,64,color,2,Face::Metric);
    }
}

void titleMask(uint32_t now){
    int cy=job?156:220;
    if(*headline){
        int w=job?214:100;
        view.setTask(headline);
        scrolling=2*view.width>w;
        int shift=2*view.offset(player.first?0:now-player.started,w/2);
        lcd.startWrite();lcd.setAddrWindow(13,cy-16,w,32);
        for(int y=0;y<32;y++){
            view.labelRow(pixels,y,w,White,0,2,shift);
            lcd.pushPixels(pixels,w);
        }
        lcd.endWrite();
        return;
    }
    screen::LargeLine line;
    line.setWord(job);
    uint16_t ramp[16],tint[16];
    pulse::Player::palette(White,ramp);
    pulse::Player::palette(player.sample.ink,tint);
    int8_t water[100];
    if(!job){
        pulse::Phase wave(-float(now%3200)*pulse::Tau/3200,.082f);
        for(auto &h:water){h=10+int(3*wave.s);wave.advance();}
    }
    lcd.startWrite();lcd.setAddrWindow(13,cy-line.height/2,line.width,line.height);
    for(int y=0;y<line.height;y++){
        line.row(pixels,y,line.width,0,ramp);
        if(!job)for(int x=0;x<line.width;x++)if(y<water[x] && pixels[x])
            pixels[x]=tint[(pixels[x]&31)/2];
        lcd.pushPixels(pixels,line.width);
    }
    lcd.endWrite();
}
void animate(uint32_t now){
    waveAt=now;
    if(!*headline || scrolling)titleMask(now);
    if(job)return;
    // One contiguous band, including the gaps left behind by shorter bars.
    pulse::Phase a(-float(now%2400)*pulse::Tau/2400,.34f);
    pulse::Phase b(float(now%1600)*pulse::Tau/1600,.51f);
    int heights[22],bright=now/100%22;
    for(int &h:heights){
        h=2+int(7*a.s*a.s+2*b.s*b.s);
        a.advance();b.advance();
    }
    lcd.startWrite();lcd.setAddrWindow(119,209,108,22);
    for(int y=-11;y<11;y++){
        std::fill_n(pixels,108,0);
        for(int i=0;i<22;i++)if(y>=-heights[i] && y<heights[i])
            std::fill_n(pixels+5*i,3,(i+22-bright)%22<2?White:player.sample.ink);
        lcd.pushPixels(pixels,108);
    }
    lcd.endWrite();
}
void page(uint32_t now){
    const auto &s=player.sample;
    const auto &p=pages[pageIndex];
    auto ink=s.ink;
    scrolling=false;
    if(s.mode==pulse::Quiet)return;
    if(view.state!=screen::Idle){
        position();headerTime();
        if(!job)stats();
        else{
            divider(191);
            text(styled::subtitles[job],13,215,135);
            text(job<=3?"WAIT":styled::words[job],149,215,78,ink,2);
        }
        scrolling=*headline;
        animate(now);
        return;
    }
    if(s.mode==pulse::Clock){
        text(p.heading,37,22,124);
        text(weekday,167,22,60,ink,2);
        bigTime();
        text(dateText,14,207,115,White,0,Face::Metric);
        return;
    }
    if(s.mode==pulse::Weather){
        // City names outside the fixed UI vocabulary use the full CJK font.
        view.setTask(p.detail,true,true);
        bool known=true;
        for(int i=0;i<view.length;i++)if(view.task[i].index=='?')known=false;
        if(!known)label(p.detail,37,6,126,White,0,2);
        else text(view.width>48?p.detail:p.heading,37,22,126);
    }else text(p.heading,37,22,126);
    headerTime();divider(191);
    if(s.mode==pulse::Network){
        for(int i=0;i<2;i++){
            int y=64+i*51,dir=i?-1:1;
            uint16_t color=i?gray:ink;
            text(i?"上传":"下载",167,y-11,60,color,2);
            text(i?p.right:p.left,167,y+11,60,color,2);
            lcd.fillRect(22,y-11,3,23,color);
            for(int j=0;j<10;j++){
                lcd.drawFastHLine(21-j,y+dir*(10-j),5,color);
                lcd.drawFastHLine(21+j,y+dir*(10-j),5,color);
            }
        }
        text("下载趋势",14,215,125);
        text(p.caption,149,215,78,ink,2);
    }else if(s.mode==pulse::Weather){
        char temp[8];snprintf(temp,sizeof temp,"%d",p.degrees);
        int width=std::min(83,int(strlen(temp))*42);
        text(temp,13,92,width,White,0,Face::Hero);
        for(int y=-8;y<=8;y++){
            int outer=int(sqrtf(72-y*y)),inner=abs(y)>4?0:int(sqrtf(24-y*y))+1;
            lcd.drawFastHLine(23+width-outer,76+y,outer-inner+1,White);
            lcd.drawFastHLine(23+width+inner,76+y,outer-inner+1,White);
        }
        text(p.caption,13,163,90);
        text(p.right,105,163,122,gray,2);
        text(p.left,13,215,143);
        text(dateText,157,215,70,ink,2);
    }else{
        text(p.caption,71,155,98,ink,1);
        int w=strchr(p.right,'%')?140:88;
        text(p.left,13,215,w,White);
        text(p.right,16+w,215,211-w,ink,2);
    }
}
}
