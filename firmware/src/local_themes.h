// Retro LCD and terminal share data, type layout, dirty regions and timing.
// All coordinates refer to the native 240 x 240 panel.
namespace styled {
using pulse::color;
bool term,dirty=false;
uint16_t ink,bg,dim,ghost,bright;
uint32_t since,lastTick;
int phase,second;
char lastTime[6];
unsigned updates=0;
const char *const words[]={"WORKING","APPROVE?","INPUT","CHOOSE","STALE","DONE","ERROR","SLEEP"};
const char *const commands[]={"run","approve","read","select","ping","exit 0","exit 1","sleep"};
const char *const subtitles[]={"执行中","等待审批","等待输入","等待选择","长时间无更新","任务完成","运行出错","等待任务"};
const uint8_t icons[][5]={
    {4,12,31,6,4},{30,1,6,0,4},{16,8,4,8,19},{3,4,24,4,3},
    {31,10,4,10,31},{1,3,22,28,8},{17,10,4,10,17},{31,2,4,8,31}
};
bool urgent(){return (job>=1&&job<=3)||job==6;}
void box(int x,int y,int w,int h,uint16_t c){
    if(w>0 && h>0)lcd.fillRect(x,y,w,h,c);
}
void text(const char *v,int x,int cy,int w,int align=0,int scale=1){
    field(v,x,cy-8*scale,w,ink,align,bg,scale);
}
void frame(){
    if(term){
        lcd.fillScreen(0);
        for(int y:{41,182})box(18,y,204,1,color(0x146438));
        return;
    }
    lcd.fillScreen(color(0x243820));
    for(int j=0;j<3;j++){
        int inset=j==0?7:j==1?9:15;
        int r=j==2?5:10;
        auto k=j==0?color(0x102410):j==1?color(0x385430):bg;
        for(int y=0;y<r;y++){
            int d=r-int(sqrtf(r*r-(r-y-1)*(r-y-1)));
            for(int top:{inset+y,239-inset-y})box(inset+d,top,240-2*(inset+d),1,k);
        }
        box(inset,inset+r,240-2*inset,240-2*(inset+r),k);
    }
    box(15,15,210,4,color(0x609038));box(15,15,4,210,color(0x609038));
    for(int y=22;y<222;y+=4)box(19,y,202,1,color(0x78a440));
    if(theme!=RetroLarge){box(24,49,192,2,ink);box(24,173,192,2,ink);}
}
// Every cell is copied at 1:1. Words of different lengths keep the same baseline and pitch.
void large(const char *v,int x,int cy,int width,int face,int align=1,int slot=0){
    const char *alphabet=face==2?"0123456789:%-":face==3?"0123456789.":"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ:%.-?";
    int pitch=face==0?24:face==1?20:face==2?37:16;
    int height=face==0?44:face==1?34:face==2?60:32;
    unsigned ids[12];
    int n=0;
    for(;*v && n<12 && (n+1)*pitch<=width;v++,n++){
        const char *c=strchr(alphabet,*v);
        ids[n]=c?unsigned(c-alphabet):0;
    }
    int dx=(width-n*pitch)*align/2;
    uint16_t ramp[16];
    for(int i=0;i<16;i++)ramp[i]=pulse::HeaderBars::blend(0,color(0x00cb68),i*7);
    slot=std::max(slot,height);
    lcd.startWrite();lcd.setAddrWindow(x,cy-slot/2,width,slot);
    for(int row=0;row<slot;row++){
        int y=row-(slot-height)/2;
        uint16_t paper=term?0:urgent()?ink:bg;
        std::fill_n(pixels,width,paper);
        if(y>=0&&y<height)for(int j=0;j<n;j++)for(int k=0;k<pitch;k++){
            unsigned b=screen::terminalPixel(face,ids[j],k,y);
            int alpha=(b>>4)*17;
            pixels[dx+j*pitch+k]=term?pulse::HeaderBars::blend(ramp[b&15],bright,alpha):
                pulse::HeaderBars::blend(paper,urgent()?bg:ink,alpha);
        }
        lcd.pushPixels(pixels,width);
    }
    lcd.endWrite();
}
template<class Paint>
void segmentShape(char digit,int x,int y,int w,int h,int t,Paint paint){
    static const uint8_t masks[]={63,6,91,79,102,109,125,7,127,111};
    int m=digit>='0'&&digit<='9'?masks[digit-'0']:0;
    int half=h/2;
    for(int i=0;i<7;i++){
        uint16_t c=(m>>i)&1?ink:ghost;
        bool horizontal=i==0||i==3||i==6;
        for(int k=0;k<t;k++){
            int bevel=abs(2*k-t+1)/2+1;
            if(horizontal){
                int yy=i==0?0:i==3?h-t:half-t/2;
                paint(x+t/2+bevel,y+yy+k,w-t-2*bevel,1,c);
            }else{
                int xx=i==1||i==2?w-t:0,yy=i==1||i==5?0:half-t/2;
                paint(x+xx+k,y+yy+t/2+bevel,1,half-t/2-2*bevel,c);
            }
        }
    }
}
void segment(char digit,int x,int y,int w,int h,int t){
    segmentShape(digit,x,y,w,h,t,box);
}
void digits(const char *v,int x,int y,int w,int h){
    for(;*v;v++){
        if(*v=='-'){box(x,y+h/2,10,4,ink);x+=13;}
        else if(*v=='.'){box(x,y+h-6,6,6,ink);x+=11;}
        else{segment(*v,x,y,w,h,std::max(2,(w+2)/5));x+=w+5;}
    }
}
void blocks(int filled,int y){
    for(int i=0;i<20;i++){
        int x=term?20+i*10:25+i*96/10;
        box(x,y,7,14,i<filled?ink:ghost);
        if(term && i>=filled)box(x+1,y+1,5,12,color(0x041c10));
    }
}
void cursor(int sec){
    if(term)box(view.state==screen::Idle?210:37,209,8,11,sec%2?color(0x041c10):ink);
}
void clockFace(int sec,bool full,bool minute){
    char str[48];
    if(term){
        if(full){
            text("> SYS://TIME",20,26,140);
            box(173,17,48,18,ink);field("SYNC",174,18,46,ink,1,color(0x002414));
            field("SEC_TICK",20,136,87,dim);
            snprintf(str,sizeof str,"DATE : %04d-%s %s",year,dateText,weekday);
            for(char *c=str;*c;c++)if(*c=='/')*c='-';
            field(str,20,190,188,color(0x8cf5b4));
            snprintf(str,sizeof str,"ZONE : UTC%c%02d  [OK]",zoneMinutes<0?'-':'+',abs(zoneMinutes)/60);
            field(str,20,206,183,dim);
        }
        if(minute)large(view.clock,15,94,210,2);
        snprintf(str,sizeof str,"00:%02d / 60",sec);
        text(str,115,144,105,2);blocks((sec+1)/3,156);cursor(sec);
    }else{
        if(full){
            field("24H",24,26,34,bg,1,ink);
            for(int i=0;i<4;i++)box(66+5*i,38-3*i,3,4+3*i,ink);
            snprintf(str,sizeof str,"%s  %s",weekday,dateText);
            text(str,92,34,122,2);text("SEC",24,186,45);
        }
        if(minute){
            for(int i=0;i<4;i++)segment(view.clock[i+(i>=2)],25+i*44+(i>=2?22:0),74,36,84,8);
        }
        for(int y:{96,128})box(116,y,8,8,sec%2?ghost:ink);
        for(int i=0;i<15;i++)box(24+i*9,198,6,14,i<(sec+1)/4?ink:ghost);
        segment('0'+sec/10,170,182,20,32,4);segment('0'+sec%10,195,182,20,32,4);
    }
}
// The optional queue index fits in the header, without a task row.
namespace big { void header(); }
void position(){
    if(theme==RetroLarge)big::header();
    else if(!theme)field(view.position,130,14,41,player.sample.ink,2);
    else if(term)field(view.position,132,18,36,dim,2);
    else field(*view.position?view.position:urgent()?"!!":"AI",24,26,36,bg,1,ink);
}
void header(bool full){
    bool idle=view.state==screen::Idle;
    int mode=player.sample.mode;
    bool alert=!idle&&urgent();
    const char *name=!idle?(view.anti?"ANTIGRAVITY":"CODEX"):
        mode==pulse::Network?"NETWORK":mode==pulse::Weather?"WEATHER":
        mode==pulse::Agent?"ANTIGRAVITY":mode==pulse::Codex?"CODEX":"IDLE";
    if(term){
        if(full){
            char label[40];if(!idle)snprintf(label,sizeof label,"> %s",name);
            else snprintf(label,sizeof label,"> SYS://%s",name);
            text(label,20,26,148);box(173,17,48,18,alert?ink:ghost);
        }
        field(view.clock,174,18,46,alert?bg:ink,1,alert?ink:color(0x002414));
    }else{
        if(full){
            const char *id=mode==pulse::Codex?"01":mode==pulse::Agent?"02":
                mode==pulse::Weather?"03":mode==pulse::Network?"04":"ZZ";
            if(idle)field(id,24,26,32,bg,1,ink);
            text(name,63,34,99);
        }
        text(view.clock,164,34,52,2);
    }
    if(full&&!idle)position();
}
void foot(const char *a,const char *b,const char *sub){
    int x=term?20:25,w=term?200:190;
    field(a,x,term?190:180,105,term?color(0x9cfcbe):ink,0,bg);
    text(b,x+105,term?198:188,w-105,2);
    field(sub,x,term?207:197,180,dim,0,bg);
}
void weatherIcon(int c,int tick){
    const int cy=term?103:107;
    lcd.startWrite();lcd.setAddrWindow(126,cy-41,84,82);
    const int cloud[]={0x0f0,0x1f8,0x7fe,0xfff,0xfff,0x7fe};
    for(int y=-41;y<41;y++){
        std::fill_n(pixels,84,bg);
        if(!c){
            int r=(y+22)/5;
            if(y>=-22 && r<9){
                int w=r==0||r==8?25:r==1||r==7?35:45;
                std::fill_n(pixels+42-w/2,w,ink);
            }
            for(int i=0;i<8;i++){
                float a=(i+(tick%2)*.5f)*pulse::Tau/8;
                if(abs(y-int(roundf(35*sinf(a))))<3)std::fill_n(pixels+39+int(roundf(35*cosf(a))),6,ink);
            }
        }else{
            if(y>=-23 && y<13)for(int j=0;j<12;j++)if(cloud[(y+23)/6]&(2048>>j))std::fill_n(pixels+6+6*j,6,ink);
            if(c>=4)for(int j=0;j<3;j++){
                int dy=y-18-((tick+j)%2)*5;
                if(dy>=0&&dy<(c<50?3:8))std::fill_n(pixels+17+j*20,c<50?16:5,ink);
            }
        }
        lcd.pushPixels(pixels,84);
    }
    lcd.endWrite();
}
// Send the entire number, including leading space and old decimal positions,
// in one SPI window. Keep the strip inside the shared pixel buffer.
void speedField(const char *speed,int left,int y,int width,int height,int maxDigit,bool right){
    const int len=strcspn(speed," ");
    int n=0,dots=0;
    for(int i=0;i<len;i++){
        if(speed[i]>='0'&&speed[i]<='9')n++;
        if(speed[i]=='.')dots++;
    }
    const int w=n?std::min(maxDigit,(width-dots*11)/n-5):0;
    if(n && (dots>1 || n+dots!=len || w<9)){
        char value[10]={};
        memcpy(value,speed,std::min(len,9));
        field(value,left,y,width,ink,right?2:0,bg);
        box(left,y+16,width,height-16,bg);
        return;
    }
    const int start=right?width-n*(w+5)-dots*11:0;
    const int stripRows=int(sizeof pixels/sizeof pixels[0])/width;
    lcd.startWrite();lcd.setAddrWindow(left,y,width,height);
    for(int top=0;top<height;top+=stripRows){
        int rows=std::min(stripRows,height-top);
        std::fill_n(pixels,width*rows,bg);
        auto paint=[&](int x,int y,int dx,int dy,uint16_t c){
            for(int row=std::max(y,top);row<std::min(y+dy,top+rows);row++)
                std::fill_n(pixels+(row-top)*width+x,dx,c);
        };
        if(!n)paint(right?width-24:0,height/2-1,24,3,ink);
        else for(int i=0,x=start;i<len;i++){
            if(speed[i]=='.'){paint(x,height-6,6,6,ink);x+=11;}
            else{segmentShape(speed[i],x,0,w,height,std::max(2,(w+2)/5),paint);x+=w+5;}
        }
        lcd.pushPixels(pixels,width*rows);
    }
    lcd.endWrite();
}
void readings(const LocalPage &p){
    auto &s=player.sample;
    char v[40];
    if(s.mode==pulse::Codex||s.mode==pulse::Agent){
        snprintf(v,sizeof v,"%d",s.pct);
        if(term){
            char line[54];snprintf(line,sizeof line,"QUOTA_LEFT / %s",p.detail);
            field(line,20,52,200,dim);
            strcat(v,"%");large(v,26,109,188,2);
        }else{
            digits(v,26,65,s.pct>=100?25:39,67);
            text("%",117,113,35,0,2);text(p.detail,153,82,62,2);text("LEFT",153,111,62,2);
        }
        blocks((s.pct+2)/5,term?154:147);
        foot(p.left,p.right,p.caption);
    }else if(s.mode==pulse::Weather){
        snprintf(v,sizeof v,"%d",p.degrees);
        if(term){
            bool negative=p.degrees<0;
            box(20,98,13,4,negative?bright:0);
            large(p.temp,34,100,77,2,0);
            lcd.drawCircle(115,77,4,ink);
        }else{
            int w=strlen(v)==1?42:30;
            digits(v,26,66,w,69);
            lcd.drawCircle(30+strlen(p.temp)*(w+5)+(p.degrees<0?13:0),77,4,ink);
        }
        text(p.detail,25,155,120);text(p.caption,148,155,67,2);
        foot(p.left,*p.right?p.right:"--","RAIN CHANCE");
    }else if(s.mode==pulse::Network){
        for(int i=0;i<2;i++){
            int y=(term?70:75)+44*i;
            text(i?"UP":"DN",24,y,28);text(i?p.right:p.left,164,y,52,2);
            const char *value=s.rates[i];
            if(term)large(value,53,y,102,3,2);
            else speedField(value,54,y-16,101,32,17,true);
        }
        for(int j=0;j<42;j++){
            int h=s.bars[j]*29/41,x=26+j*9/2;
            box(x,137,3,29-h,bg);box(x,166-h,3,h,j==41?bright:ink);
        }
        foot("DOWN TREND",p.caption,"LIVE TRAFFIC");
    }
}

void badge(int x,int y,int u,uint16_t c){
    for(int j=0;j<5;j++)for(int i=0;i<5;i++)
        if(icons[job][j]&(16>>i))box(x+i*u,y+j*u,u,u,c);
}
// Choice 02. The entire 32x30 frame fits in the shared four-line SPI buffer.
void robot(int phase,int x,int y){
    static const int8_t look[]={0,0,0,0,1,2,2,2,2,1,0,0,0,0,0,0,-1,-2,-2,-2,-1,0,0,0};
    int t=phase%24,d=t>=12&&t<=14?2:0;
    std::fill_n(pixels,32*30,bg);
    auto mark=[](int x,int y,int w,int h){
        for(int j=0;j<h;j++)std::fill_n(pixels+(y+j)*32+x,w,ink);
    };
    for(int a:{2+d,23-d}){
        mark(a,5,7,3);mark(a,22,7,3);mark(a<16?a:a+4,8,3,14);
    }
    for(int a:{10,19}){
        if(job==7||t==13)mark(a,14,3,2);
        else if(job==5){mark(a,12,3,2);mark(a-2,14,2,3);mark(a+3,14,2,3);}
        else if(job==6){
            for(int i=0;i<5;i++){mark(a-1+i,13+i,2,1);mark(a+3-i,13+i,2,1);}
        }else mark(a+look[t],12,3,7);
    }
    lcd.startWrite();lcd.setAddrWindow(x,y,32,30);lcd.pushPixels(pixels,32*30);lcd.endWrite();
}

#include "retro_large.h"
// Only the speed shape and spacing differ. Each metric has a fixed window.
void workStats(const Usage *old=nullptr){
    if(theme==RetroLarge){big::stats(old);return;}
    const auto &u=usage;
    const bool retro=theme==1,terminal=theme==2;
    const int left=retro?25:terminal?20:15,right=240-left;
    const int speedY=theme?118:64,ioY=theme?157:112,quotaY=retro?197:terminal?204:213;
    const uint16_t fg=theme?bright:pulse::White,paper=theme?bg:0;
    const uint16_t accent=theme?ink:player.sample.ink;
    const uint16_t muted=theme?dim:pulse::Gray;
    if(!old){
        if(retro)box(24,92,192,1,ink);
        if(terminal)box(20,89,200,1,color(0x146438));
        field("tok/s",theme?119:129,speedY+1,37,muted,0,paper);
        box(theme?158:170,speedY-18,1,37,theme?ghost:pulse::Dim);
        field("缓存",right-48,speedY-22,48,muted,2,paper);
        field("输入",left,ioY-8,26,muted,0,paper);
        field("输出",126,ioY-8,26,muted,0,paper);
    }
    if(!old||strcmp(old->speed,u.speed)){
        const char *v=usageVisible?u.speed:"--";
        int n=strlen(v);
        if(!n||n>7||strspn(v,"0123456789.")!=size_t(n)){v="--";n=2;}
        if(retro)speedField(v,25,100,91,36,21,false);
        else if(terminal){
            if(n>6){
                char whole[7]={};
                memcpy(whole,v,std::min(size_t(6),strcspn(v,".")));
                large(whole,20,116,98,3,0,44);
            }
            else large(v,20,116,98,n<=4?0:n==5?1:3,0,44);
        }else if(*v=='-'){
            field("--",15,48,110,accent,1,0,2);
            box(15,44,110,4,0);box(15,80,110,4,0);
        }else{
            player.number(lcd,pixels,70,64,v,v,std::min(26,110/n),40,110,1,fg);
        }
    }
    if(!old||strcmp(old->cache,u.cache))metric(usageVisible?u.cache:"--",right-48,speedY+8,48,accent,paper);
    if(!old||strcmp(old->input,u.input))metric(usageVisible?u.input:"--",left+27,ioY,114-left-27,fg,paper);
    if(!old||strcmp(old->output,u.output))metric(usageVisible?u.output:"--",153,ioY,right-153,fg,paper);
    if(!old||strcmp(old->label,u.label)){
        const char *s=usageVisible?u.label:"剩余额度";
        if(strstr(s,"5h "))s="5h 剩余";
        else if(strstr(s,"本周"))s="本周剩余";
        else if(strlen(s)>12)s="剩余额度";
        field(s,left,quotaY-8,52,muted,0,paper);
    }
    if(!old||strcmp(old->pct,u.pct)||old->color!=u.color){
        const char *pct=usageVisible?u.pct:"--";
        const uint16_t lit=theme?ink:u.color;
        int filled=(std::min(100,atoi(pct))*16+50)/100;
        int step=theme?5:6;
        for(int i=0;i<16;i++)box(left+59+step*i,quotaY-6,step-2,12,
            i<filled?lit:retro?color(0x588030):terminal?ghost:pulse::Dim);
        metric(pct,right-48,quotaY,48,lit,paper);
    }
}
void statusBody(bool full,int p){
    const char *word=words[job];
    if(job==0){
        if(full){
            int y=term?66:72;
            if(*headline)field(headline,67,y-16,148,ink,1,bg,2);
            else large(word,67,y,148,1);
            workStats();
        }
        if(term){
            for(int i=0;i<4;i++)box(21+i*9,60,6,12,i<=p%4?ink:ghost);
        }else robot(p,26,56);
    }else if(term){
        if(full){
            char cmd[32];snprintf(cmd,sizeof cmd,"$ agent %s",commands[job]);
            field(cmd,21,53,195,dim);
            if(*headline&&job!=7)field(headline,19,92,201,bright,0,0,2);
            else large(word,19,108,201,0,0);
            uint16_t strip=urgent()?ink:color(0x002c18);
            box(21,146,198,24,strip);badge(28,151,3,urgent()?bg:ink);
            field(subtitles[job],53,150,111,urgent()?bg:ink,0,strip);
        }
        for(int i=0;i<6;i++)box(167+i*8,155,5,7,urgent()?(p%6==i?ink:bg):(job==5||i<=p%6?ink:ghost));
    }else{
        if(full){
            badge(130,79,5,ink);
            if(urgent())box(24,131,192,36,ink);
            if(*headline&&job!=7)field(headline,29,133,182,urgent()?bg:ink,1,urgent()?ink:bg,2);
            else large(word,29,149,182,1);
        }
        robot(p,84,76);
    }
}
void jobFoot(){
    if(job==7){foot("NO JOBS","Zzz","standby");return;}
    if(!job)return;
    if(term){
        field(">",20,206,14,ink);
    }else text(subtitles[job],25,197,190,1);
}
void draw(uint32_t now,bool full){
    term=theme==2;
    // Retro-only compensation for the panel's washed-out pale greens.
    ink=term?color(0x28ed8c):color(0x102008);
    bright=term?color(0xdaffea):ink;
    ghost=term?color(0x093a23):color(0x709c40);
    dim=term?color(0x35bc79):ink;
    bg=term?0:color(0x80ac48);
    if(full){
        since=now;phase=second=-1;
        frame();
    }
    auto mode=player.sample.mode;
    bool idle=view.state==screen::Idle;
    uint32_t age=now-since;
    int sec=localClock.seconds(now)%60,p=age/(term?200:160);
    bool minute=full||strcmp(lastTime,view.clock);
    if(minute)memcpy(lastTime,view.clock,6);
    if(theme==RetroLarge){
        big::draw(full,minute,sec,p);
    }else if(mode==pulse::Clock){
        if(full||minute||sec!=second)clockFace(sec,full,minute);
    }else{
        if(minute)header(full);
        if(!idle || mode==pulse::Quiet){
            if(full||phase!=p)statusBody(full,p);
            if(full)jobFoot();
        }else{
            if(full||dirty)readings(pages[pageIndex]);
            if(mode==pulse::Weather && (full||dirty||second!=sec))weatherIcon(player.sample.weather,sec);
        }
        if((full||second!=sec)&&(idle||job!=0))cursor(sec);
    }
    phase=p;second=sec;lastTick=now;dirty=false;
    ++updates;
}
}
