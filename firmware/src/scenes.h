#pragma once
#include "pulse.h"
#include "regions.h"

namespace scenes {
using namespace pulse;
enum Kind { None, Slide, Rise, Finish, Push, Return, RetroFade, TerminalFade, DotMove };
inline Kind kind(Mode from,Mode to){
    bool idle=from>=Network && from<=Weather, next=to>=Network && to<=Weather;
    if(idle && next && from!=to) return Slide;
    if(idle && to==Work) return Rise;
    if(from==Work && to==Done) return Finish;
    if(from==Work && to==Approval) return Push;
    if(from==Done && next) return Return;
    return None;
}
inline int duration(Kind k){
    return k==Finish?720:k==Push?540:k==Slide?420:k==Rise?430:450;
}

// Sparse overlay for local instruments. Only lit 16x8 tiles consume storage.
// Static labels retain their original RGB565 antialiasing in the RLE stream.
struct Mask {
    uint8_t index[30][15],tiles[180][32];
    int used,x,y,left,width;
    uint16_t ink;
    bool overflow;
    void reset(uint16_t color){
        memset(index,0,sizeof index);
        used=0;ink=color;overflow=false;
    }
    void startWrite(){}
    void endWrite(){}
    void setAddrWindow(int a,int b,int w,int){left=x=a;y=b;width=w;}
    void pushPixels(const uint16_t *src,int n){
        while(n--){
            uint16_t c=*src++;
            if(c && unsigned(x)<240 && unsigned(y)<240){
                auto &slot=index[y>>3][x>>4];
                if(!slot){
                    if(used==180){overflow=true;return;}
                    memset(tiles[used],0,32);
                    slot=++used;
                }
                int k=c==ink?1:c==Dim?3:(c>>11)>16 && (c&31)>16?2:(c&0x7e0)>0x300?1:3;
                tiles[slot-1][(y&7)*4+((x&15)>>2)]|=k<<((x&3)*2);
            }
            if(++x==left+width){x=left;y++;}
        }
    }
    void overlay(uint16_t *dst,int row) const {
        const uint16_t colors[]={0,ink,White,Dim};
        for(int i=0;i<15;i++){
            int slot=index[row>>3][i];
            if(!slot)continue;
            auto p=tiles[slot-1]+(row&7)*4;
            for(int j=0;j<4;j++){
                unsigned bits=p[j];
                for(int x=i*16+4*j;bits;x++,bits>>=2)
                    if(bits&3) dst[x]=colors[bits&3];
            }
        }
    }
    void capture(Player &player,const screen::View &view,int scroll,uint16_t *buf,uint32_t now){
        reset(player.sample.ink);
        player.tick=player.fill=player.shown=-1;
        player.arrowPhase=-1;
        player.refine=60;
        player.info.settled=false;
        player.rolling=true;
        player.draw(*this,buf,now,false);
        if(view.state!=screen::Idle){
            for(int base:{14,208}){
                setAddrWindow(0,base,240,16);
                for(int r=base;r<base+16;r++){
                    view.pulseRow(buf,r,scroll,ink);
                    pushPixels(buf,240);
                }
            }
        }
    }
};

// Only used after validRegions() has checked both complete Page packets.
// A copy span refers to the last decoded row, so keep those rows unmodified.
struct Rows {
    const uint8_t *table,*next;
    explicit Rows(const uint8_t *p):table(p+8),next(table+3*p[3]){}
    void read(uint16_t *dst){
        for(int x=0;x<240;){
            int code=*next++;
            const auto run=code==255?next:table+code*3;
            if(code==255)next+=3;
            if(run[0]){
                std::fill_n(dst+x,run[0],uint16_t(run[1]|run[2]<<8));
                x+=run[0];
            }else x+=run[1];
        }
    }
};
inline float smooth(float p){p=clamp(p);return p*p*(3-2*p);}
inline uint16_t shade(uint16_t c,int f){
    uint32_t v=(uint32_t(c)|(uint32_t(c)<<16))&0x07e0f81f;
    v=((v*f)>>5)&0x07e0f81f;
    return uint16_t(v|(v>>16));
}
struct Layer {
    int dx=0,gain=32;
    void paint(uint16_t *out,const uint16_t *src) const {
        int n=240-abs(dx);
        if(n<=0 || !gain)return;
        if(dx<0)src-=dx;else out+=dx;
        if(gain==32)memcpy(out,src,n*2);
        else for(int i=0;i<n;i++)out[i]=shade(src[i],gain);
    }
};
struct Pair {
    Layer a,b;
    bool same(const Pair &other) const {
        return a.gain==other.a.gain && (!a.gain || a.dx==other.a.dx) &&
               b.gain==other.b.gain && (!b.gain || b.dx==other.b.dx);
    }
    Pair(float p,int shift){
        bool in=p>=.5f;
        float t=fabsf(2*p-1);
        a={-int(shift*(1-t)*(1-t)),in?0:int(32*smooth(t*1.7f))};
        b={int(shift*FrameOffset(t)),in?int(32*smooth(t*1.9f)):0};
    }
    static float FrameOffset(float t){return (1-t)*(1-t)*(1-t);}
};
struct Frame {
    Kind k;
    float p;
    Pair head,body,foot;
    int travel,fold;
    Frame(Kind kind,float progress):k(kind),p(progress),
        head(clamp(p/.42f),0),body(clamp((p-.06f)/.78f),kind==Push?90:32),
        foot(clamp((p-.44f)/.56f),22),
        travel(int(222*(1-pow3(1-clamp(p/.92f))*(1+3*clamp(p/.92f)))+.5f)),
        fold(int(108*(1-smooth(p/.39f)))){
        if(k==Slide){
            int x=int(240*(1-pow3(1-p)*(1+3*p))+.5f);
            body.a={-x,32};body.b={240-x,32};
        }
    }
    static float pow3(float x){return x*x*x;}
};

// Four scanlines shared with the normal display decoder.
template<class Panel,class Yield>
void render(Panel &lcd,uint16_t *buf,const uint8_t *oldPage,const uint8_t *newPage,
            const Mask &before,const Mask &after,const Frame &f,uint32_t now,Yield cooperate,const Band *wave=nullptr,
            const Frame *prior=nullptr,int infoGain=0){
    Rows old(oldPage),next(newPage);
    auto a=buf,b=buf+240,tmp=buf+480,out=buf+720;
    // The headline and footer settle at different times. Keep decoding
    // preceding rows for vertical RLE references, but skip unchanged SPI rows.
    int top=0,bottom=240;
    if(prior){
        if(f.head.same(prior->head))top=36;
        if(f.foot.same(prior->foot))bottom=191;
        if(f.k==Slide && f.body.same(prior->body) && top==36)top=191;
    }
    const HeaderBars bars(now,HeaderBars::blend(before.ink,after.ink,int(256*smooth(f.p/.42f))));
    // Even if the title is unchanged, the bars keep moving. Write their
    // tile separately only when this frame skips the header scanlines.
    if(top>0)bars.draw(lcd,buf);
    if(top>=bottom)return;
    const bool needOld=f.head.a.gain || f.body.a.gain || f.foot.a.gain ||
        (f.k==Rise && f.p<.48f);
    const bool needNew=f.head.b.gain || f.body.b.gain || f.foot.b.gain ||
        (f.k==Finish && f.p>=.39f) || (f.k==Rise && f.p>=.48f);
    lcd.startWrite();
    lcd.setAddrWindow(0,top,240,bottom-top);
    for(int y=0;y<bottom;y++){
        if(needOld)old.read(a);
        if(needNew)next.read(b);
        if(y<top)continue;
        std::fill_n(out,240,0);
        const Pair &layer=y<36?f.head:y>=191?f.foot:f.body;
        auto stamp=[&](const Mask &mask,const uint16_t *base,Layer l,int row){
            if(!l.gain)return;
            if(!l.dx && l.gain==32){
                memcpy(out,base,480);
                mask.overlay(out,row);
                return;
            }
            memcpy(tmp,base,480);
            mask.overlay(tmp,row);
            l.paint(out,tmp);
        };
        auto waveRow=[&](int row){
            std::fill_n(tmp,240,0);
            if(!wave){before.overlay(tmp,row);return;}
            const uint16_t colors[]={0,before.ink,White,Dim};
            for(int i=0;i<216;i++)tmp[12+i]=colors[(wave->bits[row-38][i/4]>>((i&3)*2))&3];
            if(infoGain && row<70){
                before.overlay(tmp,row);
                for(int i=12;i<228;i++)tmp[i]=shade(tmp[i],infoGain);
            }
        };
        if(y>=38 && y<130 && f.k==Push){
            int d=f.travel;
            if(d<222){
                waveRow(y);
                Layer{d,32}.paint(out,tmp);
            }
            // Reveal a complete miniature chevron at the left edge. A
            // rectangular crop would leave detached corners along the edge.
            if(abs(y-81)<=29){
                std::fill_n(tmp,240,0);
                after.overlay(tmp,y);
                for(int j=0;j<6;j++){
                    int src=16+j*35, x=src+d-222;
                    if(x>=16)memcpy(out+x,tmp+src,33*2);
                    else{
                        int w=x+33-16;
                        if(w<9 || abs(y-81)*33>29*w)continue;
                        int thick=12*w/33;
                        int dx=w-thick-abs(y-81)*21/29;
                        std::fill_n(out+16+dx,thick,tmp[src+21-abs(y-81)*21/29]);
                    }
                }
            }
        }else if(y>=38 && y<130 && f.k==Finish){
            if(f.fold>2 && abs(y-84)*108<46*f.fold){
                waveRow(84+(y-84)*108/f.fold);
                for(int i=-f.fold;i<f.fold;i++)out[120+i]=tmp[120+i*108/f.fold];
            }else if(f.p>=.39f) stamp(after,b,{0,32},y);
        }else if(y>=36 && y<191 && f.k==Rise){
            int dy=int(66*Frame::pow3(1-f.p));
            if(f.p<.48f)stamp(before,a,{0,int(32*(1-smooth(f.p/.48f)))},y);
            if(y<130){
                if(f.p>.24f && y-dy>=38)after.overlay(out,y-dy);
            }else if(f.p>=.48f) stamp(after,b,{0,int(32*smooth((f.p-.48f)/.32f))},y);
        }else{
            stamp(before,a,layer.a,y);
            stamp(after,b,layer.b,y);
        }
        if(y>=HeaderBars::Y && y<HeaderBars::Y+HeaderBars::H)
            bars.row(out+HeaderBars::X,y-HeaderBars::Y);
        lcd.pushPixels(out,240);
        if(y%60==59)cooperate();
    }
    lcd.endWrite();
}
}
