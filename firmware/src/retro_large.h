// Included inside styled. The LCD frame has a 194 px usable width (23..216).
// Both the static and live paths paint complete, non-overlapping value slots.
namespace big {
void palette(uint16_t *ramp,bool inverse){
    for(int i=0;i<16;i++)ramp[i]=screen::blend(inverse?ink:bg,inverse?bg:ink,(i*256+7)/15);
}

// Fixed UI vocabulary, native 17 px. User-supplied text uses the full atlas below.
void line(const char *value,int x,int cy,int width,int align=0,bool inverse=false){
    view.setTask(value,true,true);
    int dx=std::max(0,width-view.width)*align/2;
    uint16_t ramp[16];
    palette(ramp,inverse);
    lcd.startWrite();lcd.setAddrWindow(x,cy-10,width,20);
    for(int y=0;y<20;y++){
        std::fill_n(pixels,width,ramp[0]);
        view.lcdRow(pixels+dx,y,width-dx,ramp);
        lcd.pushPixels(pixels,width);
    }
    lcd.endWrite();
}

// Long headlines and city names pause at both ends instead of losing a character.
bool scrolling=false;
void custom(const char *value,int x,int cy,int width,int phase,bool inverse=false){
    view.setTask(value,true);
    int extra=2*view.width-width;
    scrolling=extra>0;
    int offset=scrolling?std::clamp((phase%(16+(extra+3)/4)-8)*4,0,extra):extra/2;
    lcd.startWrite();lcd.setAddrWindow(x,cy-16,width,32);
    for(int y=0;y<32;y++){
        view.labelRow(pixels,y,width,inverse?bg:ink,inverse?ink:bg,2,offset);
        lcd.pushPixels(pixels,width);
    }
    lcd.endWrite();
}

void reading(const char *value,int x,int cy,int width){
    int n=strlen(value);
    if(!n || n>6 || strspn(value,metricChars)!=size_t(n)){value="--";n=2;}
    if(n*14>width){value="--";n=2;}
    int ids[6];
    for(int i=0;i<n;i++)ids[i]=strchr(metricChars,value[i])-metricChars;
    uint16_t ramp[16];palette(ramp,false);
    lcd.startWrite();lcd.setAddrWindow(x,cy-13,width,26);
    for(int y=0;y<26;y++){
        std::fill_n(pixels,width,bg);
        for(int i=0;i<n;i++)
            screen::lcdNumberRow(pixels+(width-n*14)/2+i*14,ids[i],y,ramp);
        lcd.pushPixels(pixels,width);
    }
    lcd.endWrite();
}

void header(){
    bool idle=view.state==screen::Idle;
    int mode=player.sample.mode;
    const char *name=!idle?(view.anti?"ANTIGRAVITY":"CODEX"):
        mode==pulse::Network?"NETWORK":mode==pulse::Weather?"WEATHER":
        mode==pulse::Agent?"ANTIGRAVITY":mode==pulse::Codex?"CODEX":"IDLE";
    const char *tag=idle?(mode==pulse::Codex?"01":mode==pulse::Agent?"02":
        mode==pulse::Weather?"03":mode==pulse::Network?"04":"ZZ"):
        *view.position?view.position:urgent()?"!!":"AI";
    int w=std::max(28,int(strlen(tag))*10+6);
    if(w>30 && view.anti)name="AGY";
    line(tag,23,34,w,1,true);
    line(name,23+w,34,141-w,1);
    line(view.clock,164,34,53,2);
}

void clockPage(bool full,bool minute,int sec){
    if(full){
        line("24H",23,34,38,1,true);
        for(int i=0;i<4;i++)box(69+i*5,37-i*3,3,5+i*3,ink);
        line(weekday,101,34,42,1);line(dateText,149,34,68,2);
        line("SEC",24,190,36);
    }
    if(minute){
        for(int i=0;i<4;i++)segment(view.clock[i+(i>=2)],24+i*44+(i>=2?22:0),63,38,98,8);
    }
    for(int y:{87,128})box(115,y,10,10,sec%2?ghost:ink);
    for(int i=0;i<15;i++)box(24+i*9,204,6,10,i<(sec+1)/4?ink:ghost);
    segment('0'+sec/10,164,180,23,36,5);
    segment('0'+sec%10,193,180,23,36,5);
}

void stats(const Usage *old){
    const auto &u=usage;
    if(!old){
        box(24,81,192,1,ink);
        line("tok/s",110,112,50);
        line("缓存",161,92,56,1);
        box(24,128,192,1,ink);
        box(119,131,2,40,ink);
        line("输入",24,139,92,1);line("输出",124,139,92,1);
    }
    if(!old||strcmp(old->speed,u.speed)){
        const char *v=usageVisible?u.speed:"--";
        int n=strlen(v);
        if(!n||n>7||strspn(v,"0123456789.")!=size_t(n))v="--";
        if(n>=7 && *v!='-'){
            box(23,88,86,7,bg);line(v,23,105,86,1);box(23,115,86,7,bg);
        }else speedField(v,23,88,86,34,22,false);
    }
    if(!old||strcmp(old->cache,u.cache))reading(usageVisible?u.cache:"--",161,115,56);
    if(!old||strcmp(old->input,u.input))reading(usageVisible?u.input:"--",24,162,92);
    if(!old||strcmp(old->output,u.output))reading(usageVisible?u.output:"--",124,162,92);
    if(!old||strcmp(old->label,u.label)){
        const char *s=!usageVisible?"剩余额度":strstr(u.label,"5h ")?"5h 剩余":
            strstr(u.label,"本周")?"本周剩余":"剩余额度";
        line(s,23,197,73);
    }
    if(!old||strcmp(old->pct,u.pct)){
        const char *v=usageVisible?u.pct:"--";
        int filled=(std::clamp(atoi(v),0,100)*16+50)/100;
        for(int i=0;i<16;i++)box(103+3*i,189,2,16,i<filled?ink:color(0x588030));
        reading(v,160,197,56);
    }
}

void quota(const LocalPage &page){
    const auto &s=player.sample;
    box(23,55,194,114,bg);
    char n[5];snprintf(n,sizeof n,"%d",s.pct);
    int w=s.pct==100?27:40;
    int start=24+(100-int(strlen(n))*(w+5))/2;
    digits(n,start,61,w,68);
    reading("%",start+int(strlen(n))*(w+5),116,16);
    line(page.detail,149,82,67,1,true);
    line("剩余",149,111,67,1);
    blocks((s.pct+2)/5,148);
    const char *left=!strcmp(page.left,"Claude / GPT")?"Claude/GPT":page.left;
    int right=std::min(110,10*int(strlen(page.right)));
    line(left,23,197,194-right);
    if(right)line(page.right,217-right,197,right,2);
}

void network(const LocalPage &page){
    const auto &s=player.sample;
    for(int i=0;i<2;i++){
        int y=75+45*i;
        line(i?"UP":"DN",23,y,23);
        speedField(s.rates[i],49,y-18,120,36,20,true);
        line(i?page.right:page.left,171,y,46,2);
    }
    for(int j=0;j<42;j++){
        int h=std::max(1,s.bars[j]*25/41),x=25+j*9/2;
        box(x,143,3,25-h,bg);box(x,168-h,3,h,ink);
    }
    line("下载趋势",23,197,90);line(page.caption,124,197,93,2);
}

void weather(const LocalPage &page,bool refresh,bool tick,int sec,int p){
    if(refresh){
        box(23,54,103,82,bg);
        int n=strlen(page.temp),w=n==1?42:31;
        int x=24+(100-n*(w+5)-(page.degrees<0?13:0))/2;
        if(page.degrees<0){box(x,92,10,4,ink);x+=13;}
        digits(page.temp,x,61,w,66);
        lcd.drawCircle(x+n*(w+5)+1,70,4,ink);
        line(page.caption,139,157,77,2);
        line(page.left,23,187,194,1);
        line(*page.right?page.right:"降水 --",23,208,194,1);
    }
    if(refresh||tick)weatherIcon(player.sample.weather,sec);
    if(refresh||(scrolling&&phase!=p))custom(page.detail,24,154,100,p);
}

void status(bool full,int p){
    if(job==0){
        if(full)stats(nullptr);
        if(full||phase!=p)robot(p,25,49);
        if(*headline){
            if(full||(scrolling&&phase!=p))custom(headline,66,64,150,p);
        }else if(full)large(words[job],66,64,150,1);
        return;
    }
    if(full){
        badge(132,68,5,ink);
        if(job==7)line("STANDBY",23,197,194,1);
        else field(subtitles[job],23,181,194,ink,1,bg,2);
    }
    if(full||phase!=p)robot(p,83,65);
    if(*headline&&job!=7){
        if(full&&urgent())box(24,113,192,44,ink);
        if(full||(scrolling&&phase!=p))custom(headline,24,135,192,p,urgent());
    }else if(full)large(words[job],24,135,192,0);
}

void draw(bool full,bool minute,int sec,int p){
    auto mode=player.sample.mode;
    bool working=view.state!=screen::Idle&&job==0;
    if(full){
        scrolling=false;
        if(!working)box(24,49,192,2,ink);
        box(24,working?176:174,192,2,ink);
    }
    if(mode==pulse::Clock){
        if(minute||sec!=second)clockPage(full,minute,sec);
        return;
    }
    if(full)header();
    else if(minute)line(view.clock,164,34,53,2);
    auto &page=pages[pageIndex];
    if(view.state!=screen::Idle||mode==pulse::Quiet)status(full,p);
    else if(mode==pulse::Weather)weather(page,full||dirty,sec!=second,sec,p);
    else if(full||dirty){
        if(mode==pulse::Network)network(page);
        else quota(page);
    }
}
}
