#pragma once
#include "display.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace pulse {
enum Mode { Off, Work, Network, Clock, Codex, Agent, Weather, Approval, Done, Error, Quiet, Summary };
constexpr float Tau=6.2831853f;
constexpr uint16_t White=0xf7bf, Gray=0xa535, Dim=0x3186;
inline uint16_t color(unsigned hex) {
    return ((hex>>8)&0xf800)|((hex>>5)&0x7e0)|((hex>>3)&31);
}
inline float clamp(float x) {return std::min(1.f,std::max(0.f,x));}
inline float ease(float x) {x=1-clamp(x); return 1-x*x*x;}
// The header belongs to the panel, not to a page snapshot. Both renderers
// sample the same continuous phase, even when a page restarts its own clock.
struct HeaderBars {
    static constexpr int X=15,Y=14,W=14,H=16;
    uint16_t halves[3][8];
    static uint16_t blend(uint16_t a,uint16_t b,int weight){
        return screen::blend(a,b,weight);
    }
    HeaderBars(uint32_t now,uint16_t ink){
        // Unsigned phase wraps smoothly with millis(). One turn is ~1047 ms.
        float phase=float(now*4101392u>>16)*(Tau/65536.f);
        for(int i=0;i<3;i++){
            int radius=int((5.5f+2*sinf(phase-i*1.3f))*256);
            for(int j=0;j<8;j++)
                halves[i][j]=blend(0,ink,std::max(0,std::min(256,radius-256*j)));
        }
    }
    void row(uint16_t *out,int y) const {
        std::fill_n(out,W,0);
        for(int i=0;i<3;i++)std::fill_n(out+5*i,3,halves[i][y<8?7-y:y-8]);
    }
    template<class Panel>
    void draw(Panel &lcd,uint16_t *buf,int x=X) const {
        for(int y=0;y<H;y++)row(buf+y*W,y);
        lcd.startWrite();
        lcd.setAddrWindow(x,Y,W,H);
        lcd.pushPixels(buf,W*H);
        lcd.endWrite();
    }
};
// Adjacent columns are equally spaced. Rotate the sine/cosine pair
// instead of evaluating a new transcendental function for every column.
// Reset at each frame so rounding cannot accumulate across animations.
struct Phase {
    float s,c,ds,dc;
    Phase(float start,float step):s(sinf(start)),c(cosf(start)),ds(sinf(step)),dc(cosf(step)){}
    void advance(){
        const float prev=s;
        s=s*dc+c*ds;
        c=c*dc-prev*ds;
    }
};
struct Sample {
    Mode mode=Off;
    uint16_t ink=0;
    int pct=0,sec=0,weather=0,dot=0;
    bool stacked=false,large=false;
    char rates[2][7]={};
    uint8_t bars[42]={};
};

// Double-buffer only the animated band. Two bits per pixel fit the largest
// effect in 4.9 KiB. The RGB565 scanline buffer is shared with the decoder.
struct Band {
    static constexpr int W=216,H=92;
    uint8_t bits[H][W/4];
    void clear() {memset(bits,0,sizeof bits);}
    void point(int x,int y,int k) {
        if (unsigned(x)>=W || unsigned(y)>=H) return;
        int shift=(x&3)*2;
        uint8_t &v=bits[y][x/4];
        v=(v&~(3<<shift))|(k<<shift);
    }
    void box(int x,int y,int w,int h,int k) {
        for(int j=y;j<y+h;j++) for(int i=x;i<x+w;i++) point(i,j,k);
    }
    void line(int x,int y,int u,int v,int thick,int k) {
        int dx=u-x,dy=v-y,n=std::max(1,std::max(abs(dx),abs(dy)));
        for(int i=0;i<=n;i++) box(x+dx*i/n-thick/2,y+dy*i/n-thick/2,thick,thick,k);
    }
    template<class Panel>
    void flush(Panel &lcd,uint16_t *buf,int x,int y,int w,int h,uint16_t ink,int skip=0) {
        const uint16_t palette[]={0,ink,White,Dim};
        lcd.startWrite();
        lcd.setAddrWindow(x,y+skip,w,h-skip);
        for(int j=skip;j<h;j++){
            int i=0;
            for(;i+4<=w;i+=4){
                unsigned b=bits[j][i/4];
                buf[i]=palette[b&3];buf[i+1]=palette[(b>>2)&3];
                buf[i+2]=palette[(b>>4)&3];buf[i+3]=palette[b>>6];
            }
            for(;i<w;i++) buf[i]=palette[(bits[j][i/4]>>((i&3)*2))&3];
            lcd.pushPixels(buf,w);
        }
        lcd.endWrite();
    }
};

// Server-shaped 208 x 20 glyph masks, packed four alpha samples per byte.
struct InfoRow {
    static constexpr int Bytes=52*20;
    struct Strip { uint8_t bits[Bytes]; uint16_t ink; int split; };
    Strip strips[2];
    int current=0;
    bool visible=false,opening=false,settled=false;
    uint32_t since=0;
    void receive(const uint8_t *p,size_t n,uint32_t now){
        if(n==1){visible=false;return;}
        if(n!=Bytes+4)return;
        current^=1;
        Strip &s=strips[current];
        s.ink=p[1]|(p[2]<<8);
        s.split=p[3];
        memcpy(s.bits,p+4,Bytes);
        opening=!visible;
        settled=false;
        visible=true;
        since=now;
    }
    static float smooth(float x){x=clamp(x);return x*x*(3-2*x);}
    float amount(uint32_t now) const {
        return !visible?0.f:opening?smooth((now-since)/550.f):1.f;
    }
    template<class Panel>
    void draw(Panel &lcd,uint16_t *buf,uint32_t now,float amount) const {
        float gain=smooth((amount-.45f)/.55f);
        if(!gain)return;
        int shift=opening?0:int(32*smooth((now-since)/450.f));
        lcd.startWrite();
        lcd.setAddrWindow(12,38,216,32);
        for(int y=0;y<32;y++){
            int line=y+shift;
            int r=(line%32)-6+int(6*(1-gain));
            std::fill_n(buf,216,0);
            if(r>=0 && r<20){
                const Strip &src=strips[!opening && line<32?current^1:current];
                uint16_t palette[2][4];
                for(int k=0;k<2;k++)for(int i=0;i<4;i++){
                    unsigned c=k?src.ink:White,a=unsigned(i*gain*32/3);
                    palette[k][i]=(((c&0xf81f)*a>>5)&0xf81f)|(((c&0x7e0)*a>>5)&0x7e0);
                }
                for(int x=0;x<208;x++)
                    buf[x+4]=palette[x<18 || x>=src.split][(src.bits[r*52+x/4]>>((x%4)*2))&3];
            }
            lcd.pushPixels(buf,216);
        }
        lcd.endWrite();
    }
};

struct Player {
    InfoRow info;
    Sample sample;
    Band band;
    uint32_t changed=0,started=0,last=0,frames=0,rateAt=0;
    unsigned fps=0,drawUs=0;
    char old[2][7]={};
    uint8_t previous[42]={};
    int tick=-1,fill=-1,shown=-1,refine=60,arrowPhase=-1;
    bool rolling=false,first=true,readingChanged=false;

    void update(const Sample &s,uint32_t now,bool reset) {
        if (reset || sample.mode!=s.mode) {
            info.visible=false;
            first=true;
            sample=s;
            tick=fill=shown=-1;
            refine=60;arrowPhase=-1;
            rolling=true;
        }
        if (first || s.sec!=sample.sec || memcmp(s.rates,sample.rates,sizeof old) ||
            memcmp(s.bars,sample.bars,sizeof previous)) {
            memcpy(old,sample.rates,sizeof old);
            memcpy(previous,sample.bars,sizeof previous);
            changed=now;
            readingChanged=true;
            rolling=true;
        }
        if(sample.ink!=s.ink) fill=shown=arrowPhase=-1;
        sample=s;
    }
    void effect(float t,float age,float compact=0) {
        band.clear();
        switch(sample.mode){
        case Work:{
            const float highlight=fmodf(t*.64f,1);
            Phase a(-t*3.4f,.25f),b(t*2.5f,.16f),envelope(0,Tau/80),line(-t*3,.15f);
            for(int j=0;j<41;j++){
                float u=j/40.f,v=.64f*a.s+.36f*b.c;
                float amp=(.18f+.82f*envelope.s)*(.18f+.82f*v*v);
                int h=(6+64*amp)*(1-.42f*compact)*ease((age+.08f-u*.23f)*3);
                int y=48+15*compact+(9-4*compact)*line.s-h/2;
                int x=6+j*5;
                band.box(x,y,3,h,fabsf(u-highlight)<.045f?2:1);
                band.box(x,y-5,3,2,3);
                a.advance();b.advance();envelope.advance();line.advance();
            }
            break;
        }
        case Approval:
            // Keep the silhouette inside the band, move only the highlight.
            for(int j=0;j<6;j++){
                int x=4+j*35,k=(j+6-int(t*4)%6)%6<2?2:1;
                for(int y=-29;y<=29;y++) band.box(x+21-abs(y)*21/29,43+y,12,1,k);
            }
            break;
        case Error:
            for(int i=0;i<21;i++){
                float d=i-10-5*sinf(t*4);
                int h=4+55*expf(-d*d/7);
                band.box(6+i*10,43-h/2,5,h,1);
            }
            break;
        case Weather:{
            for(int i=0;i<18;i++){
                float a=i*Tau/18+t*.45f,x=cosf(a),y=sinf(a),r=40+4*sinf(t*4);
                band.line(52+31*x,46+31*y,52+r*x,46+r*y,3,1);
            }
            for(int y=-24;y<=24;y++){
                int h=sqrtf(576-y*y);
                band.box(52-h,46+y,2*h+1,1,1);
            }
            for(int i=0;i<5;i++) band.box(3+int(8*sinf(t*2+i*.6f)),61+i*7,101,5,0);
            if(sample.weather>0){
                for(int i=0;i<3;i++) band.box(8+int(6*sinf(t*2+i)),45+i*7,80-i*9,4,2);
                if(sample.weather>=50) for(int i=0;i<6;i++){
                    int x=16+i*12,y=65+(int(t*48)+i*7)%23;
                    band.line(x,y,x-2,y+5,2,2);
                }
            }
            break;
        }
        default:break;
        }
    }

    static void palette(uint16_t ink,uint16_t *ramp) {
        for(int i=0;i<16;i++) ramp[i]=(((ink>>11)*i/15)<<11)|((((ink>>5)&63)*i/15)<<5)|((ink&31)*i/15);
    }

    template<class Panel>
    void done(Panel &lcd,uint16_t *buf,float age) {
        // Mirror one octant. Project onto the nearest 30-degree spoke in
        // Q8 pixels, using identical edge coverage on all twelve rays.
        uint16_t ramp[16];
        palette(sample.ink,ramp);
        const float phase=std::max(0.f,age-.28f);
        const float wave=.5f-.5f*cosf(phase*Tau/1.6f);
        const int inner=int((34+2*wave)*256);
        const int outer=inner+int((5+3*wave)*256*ease(phase*4));
        const int left=int(15*clamp(age*7.5f));
        const int right=int(29*clamp((age-.133f)*4));
        lcd.startWrite();
        lcd.setAddrWindow(75,39,91,91);
        for(int y=-45;y<=45;y++){
            for(int x=0;x<=45;x++){
                int u=std::max(x,abs(y)),v=std::min(x,abs(y));
                int alpha=0;
                if(u>=28){
                    bool axis=v*256<=u*69;
                    int along=axis?u*256:u*222+v*128;
                    int across=axis?v*256:abs(v*222-u*128);
                    int cover=std::min({along-inner,outer-along,512-across});
                    alpha=std::min(15,std::max(0,cover/16));
                }
                buf[45-x]=buf[45+x]=ramp[alpha];
            }
            // Two 45-degree strokes with a shared joint.
            for(int x=-25;x<=25;x++){
                int a=x+y+23,b=x-y+21;
                int dist=7;
                if(a>=0 && a<=left*2) dist=abs(y-x-21);
                if(left==15 && b>=0 && b<=right*2) dist=std::min(dist,abs(y+x-7));
                if(left==15 && y>=14 && abs(x+7)<=y-14) dist=std::min(dist,y-14+abs(x+7));
                if(dist<=6) buf[45+x]=ramp[dist==6?3:dist==5?12:15];
            }
            lcd.pushPixels(buf,91);
        }
        lcd.endWrite();
    }

    // Fixed-width drums slide only changed characters. Each output row
    // contains both the outgoing and incoming number before it goes to SPI.
    template<class Panel>
    void number(Panel &lcd,uint16_t *buf,int cx,int cy,const char *value,const char *before,
                int pitch,int h,int width,float progress,uint16_t ink) {
        uint16_t ramp[16];
        palette(ink,ramp);
        const unsigned face=screen::digitFace(pitch,h);
        if(!face)return;
        int count=strlen(value),shift[7]={},codes[2][7]={};
        int gap=strchr(value,'.')?pitch/2:0;
        for(int j=0;j<count;j++) {
            shift[j]=(value[j]==before[j] || progress>=1)?0:int((1-ease(progress*1.45f-j*.08f))*h);
            for(int i=0;i<2;i++){
                char ch=i?before[j]:value[j];
                codes[i][j]=ch=='.'?10:ch=='%'?11:ch>='0'&&ch<='9'?ch-'0':-1;
            }
        }
        lcd.startWrite();
        lcd.setAddrWindow(cx-width/2,cy-h/2,width,h);
        for(int y=0;y<h;y++){
            std::fill_n(buf,width,0);
            for(int j=0;j<count;j++){
                int row=y-shift[j],code=codes[row<0][j];
                if(code<0) continue;
                int x0=(width-count*pitch+gap)/2+j*pitch;
                if(gap && j>=count-2) x0-=j==count-2?gap/2:gap;
                screen::digitRow(buf+x0,face,code,pitch,h,row<0?row+h:row,ramp);
            }
            lcd.pushPixels(buf,width);
        }
        lcd.endWrite();
    }
    template<class Panel>
    void mark(Panel &lcd,int index,uint16_t ink) {
        uint16_t row[26];
        unsigned pos=screen::tickOffset(index),end=screen::tickOffset(index+1);
        lcd.startWrite();
        while(pos<end){
            int x,y,w;
            pos=screen::tickSpan(pos,x,y,w,row,ink);
            lcd.setAddrWindow(x,y,w,1);
            lcd.pushPixels(row,w);
        }
        lcd.endWrite();
    }
    template<class Panel>
    void draw(Panel &lcd,uint16_t *buf,uint32_t now,bool includeHeader=true) {
        const auto &s=sample;
        if(first){started=last=rateAt=now;frames=0;fps=0;}
        const float age=(now-started)*.001f,t=fmodf(age,600.f);
        float p=clamp((now-changed)/340.f);
        if(s.mode!=Quiet){
            if(includeHeader)HeaderBars(now,s.ink).draw(lcd,buf,s.stacked?199:HeaderBars::X);
            if(s.dot) {
                band.clear();
                int r=5+int(2*sinf(t*6));
                for(int y=-r;y<=r;y++){
                    int x=sqrtf(r*r-y*y);
                    band.box(7-x,7+y,2*x+1,1,1);
                }
                band.flush(lcd,buf,s.dot-7,165,15,15,s.ink);
            }
        }
        if(s.mode==Clock){
            int phase=std::min(9,int((now-changed)/100));
            if(s.stacked && tick!=s.sec*10+phase){
                tick=s.sec*10+phase;
                // Stream narrow rows directly. The horizontal band is only 92 pixels tall.
                lcd.startWrite();
                lcd.setAddrWindow(160,17,24,206);
                int row=0;
                for(int i=0;i<60;i++){
                    int y=(i*204+29)/59,delta=i-s.sec;
                    int w=delta==0?23:i%5?6:13;
                    if(delta>0 && delta<=4)w+=std::max(0,10-abs(delta*3-phase)*2);
                    std::fill_n(buf,24,0);
                    for(;row<y;row++)lcd.pushPixels(buf,24);
                    std::fill_n(buf+12-w/2,w,delta==0?White:delta<0?s.ink:Dim);
                    lcd.pushPixels(buf,24);
                    lcd.pushPixels(buf,24);
                    row+=2;
                }
                lcd.endWrite();
            }else if(tick!=s.sec*10+phase){
                tick=s.sec*10+phase;
                band.clear();
                for(int i=0;i<60;i++){
                    int h=i==s.sec?28: i%5?10:18;
                    if(i>s.sec && i-s.sec<=4) h+=std::max(0,10-abs((i-s.sec)*3-phase)*2);
                    band.box((i*205+29)/59,16-h/2,3,h,i==s.sec?2:i<s.sec?1:3);
                }
                band.flush(lcd,buf,16,141,208,32,s.ink);
                band.clear();
                band.box(1,1,8,8,phase<5?1:3);
                band.box(1,25,8,8,phase<5?1:3);
                band.flush(lcd,buf,115,74,10,34,s.ink);
            }
            if(rolling && (!s.large || readingChanged)){
                int prior=(s.sec+59)%60;
                char v[]={char('0'+s.sec/10),char('0'+s.sec%10),0};
                char before[]={char('0'+prior/10),char('0'+prior%10),0};
                if(s.large)screen::largeText(lcd,buf,v,160,205,67,s.ink,2,screen::Face::Rate);
                else number(lcd,buf,s.stacked?207:205,s.stacked?209:206,v,before,20,30,42,first?1:p,s.ink);
            }
        }else if(s.mode==Network){
            if(rolling && (!s.large || readingChanged)){
                for(int i=0;i<2;i++){
                    int pitch=std::min(26,int(126/std::max(size_t(1),strlen(s.rates[i]))));
                    if(s.large)screen::largeText(lcd,buf,s.rates[i],38,64+i*51,124,White,2,screen::Face::Rate);
                    else number(lcd,buf,111,67+i*48,s.rates[i],old[i],pitch,40,128,p,White);
                }
            }
            if(rolling){
                band.clear();
                for(int j=0;j<42;j++){
                    int h=previous[j]+(s.bars[j]-previous[j])*ease(p);
                    band.box(j*5,42-h,3,h,j>34?2:1);
                }
                band.flush(lcd,buf,17,144,208,42,s.ink);
            }
        }else if(s.mode==Codex||s.mode==Agent){
            int value=int(s.pct*ease(age*1.7f)+.5f),goal=(value*60+50)/100;
            if(goal!=fill){
                for(int i=0;i<60;i++) if(fill<0 || (i<goal)!=(i<fill)) mark(lcd,i,i<goal?s.ink:Dim);
                fill=goal;
            }
            // The scene already shows all 60 marks. Restore their full
            // antialiasing in small batches while the page is live.
            for(int end=std::min(60,refine+10);refine<end;++refine)
                mark(lcd,refine,refine<goal?s.ink:Dim);
            if(value!=shown){
                char label[6];snprintf(label,sizeof label,"%d%%",value);
                // Keep the entire erase window clear of the long dial ticks.
                // 0..99% fit at native width. Only 100% needs horizontal fitting.
                if(s.large)screen::largeText(lcd,buf,label,69,119,102,White,1,screen::Face::Rate);
                else number(lcd,buf,120,117,label,label,30,44,120,1,White);
                shown=value;
            }
        }else if(s.mode==Done){
            done(lcd,buf,age);
        }else if(s.mode!=Quiet && s.mode!=Summary){
            float compact=s.mode==Work?info.amount(now):0;
            // Approval changes only four times per second.
            if(s.mode!=Approval || arrowPhase!=int(t*4)){
                arrowPhase=int(t*4);
                effect(t,age,compact);
                if(s.mode==Weather) band.flush(lcd,buf,119,42,106,92,s.ink);
                else {
                    band.flush(lcd,buf,12,38,216,92,s.ink,compact>.45f?32:0);
                    if(compact && !info.settled){
                        info.draw(lcd,buf,now,compact);
                        info.settled=now-info.since>=(info.opening?550u:450u);
                    }
                }
            }
        }
        readingChanged=false;
        rolling=!first && p<1;
        first=false;
        last=now;
        frames++;
        if(now-rateAt>=1000){fps=frames*1000/(now-rateAt);rateAt=now;frames=0;}
    }
};
}
