#pragma once
#include <stdint.h>
#include <stddef.h>
#include <algorithm>

namespace screen {
// 0x45, path count, [x,y,diameter,color] x 2 per path, label count,
// [x,y,w,h,mode/color,clipTop,clipBottom,packed 2-bit coverage], full target.
// The first 240 words stream one row, the remaining 720 hold 240 points.
inline unsigned dotTarget(const uint8_t *p,size_t n){
    if(n<2 || p[0]!=0x45 || !p[1] || p[1]>240 || n<=2u+8u*p[1])return 0;
    for(unsigned i=2;i<2u+8u*p[1];i+=4){
        if(p[i]<20 || p[i]>220 || p[i+1]<20 || p[i+1]>220 ||
           p[i+2]>10 || p[i+3]>3)return 0;
    }
    unsigned pos=2+8*p[1],count=p[pos++];
    if(count>10)return 0;
    for(unsigned i=0;i<count;i++){
        if(pos+7>n)return 0;
        const auto a=p+pos;
        if(a[0]<20 || !a[2] || !a[3] || a[0]+a[2]>220 || a[4]>=12 ||
           a[5]<20 || a[5]>a[1] || a[1]+a[3]>a[6] || a[6]>220)return 0;
        pos+=7+(a[2]*a[3]+3)/4;
    }
    return pos<n?pos:0;
}
inline uint16_t dotMix(uint16_t a,uint16_t b,unsigned t){
    return ((((a&0xf81f)*(32-t)+(b&0xf81f)*t)>>5)&0xf81f) |
           ((((a&0x07e0)*(32-t)+(b&0x07e0)*t)>>5)&0x07e0);
}
template<class Panel,class Yield>
void dotMotion(Panel &lcd,uint16_t *buf,const uint8_t *p,float progress,Yield pause){
    const uint16_t palette[]={0xf79d,0xfac3,0x9cf3,0x39c6};
    const unsigned count=p[1];
    const auto constrainDot=[](float v){return std::max(26,std::min(214,int(v+.5f)));};
    auto points=buf+240;
    for(unsigned j=0;j<count;j++){
        const auto d=p+2+j*8;
        float t=std::max(0.f,std::min(1.f,(progress-(d[0]+d[1])*.00025f)/.88f));
        float f=t*t*(3-2*t),bend=.38f*f*(1-f);
        int dx=d[4]-d[0],dy=d[5]-d[1];
        int x=constrainDot(d[0]+dx*f-dy*bend),y=constrainDot(d[1]+dy*f+dx*bend);
        points[j*3]=x|(y<<8);
        points[j*3+1]=int(d[2]+(d[6]-d[2])*f+.5f);
        points[j*3+2]=dotMix(palette[d[3]],palette[d[7]],unsigned(f*32+.5f));
    }
    lcd.startWrite();
    lcd.setAddrWindow(20,20,200,200);
    const auto labels=p+2+8*count;
    const float ease=progress*progress*(3-2*progress);
    for(int y=20;y<220;y++){
        std::fill_n(buf,200,0);
        for(unsigned j=0;j<count;j++){
            const uint16_t *q=points+j*3;
            int dy=2*(y-(q[0]>>8))+1,r=q[1];
            if(!r || dy>r || dy< -r)continue;
            const int cx=(q[0]&255)-20;
            for(int x=-(r+1)/2;x<(r+1)/2;x++){
                const int dx=x*2+1,delta=r*r-dy*dy-dx*dx;
                if(delta>=-r)buf[cx+x]=delta<r?dotMix(0,q[2],delta<0?9:24):q[2];
            }
        }
        auto a=labels+1;
        for(unsigned j=0;j<labels[0];j++){
            const int w=a[2],h=a[3],mode=a[4]>>2,height=a[6]-a[5];
            if(y>=a[5] && y<a[6]){
                const int row=y-a[1]+(mode?int(height*ease+.5f):0)-(mode==2?height:0);
                if(row>=0 && row<h){
                    const uint16_t ink=palette[a[4]&3];
                    for(int x=0;x<w;x++){
                        const int i=row*w+x;
                        const unsigned alpha=(a[7+i/4]>>((i&3)*2))&3;
                        if(alpha)buf[a[0]-20+x]=dotMix(0,ink,(alpha*32+1)/3);
                    }
                }
            }
            a+=7+(w*h+3)/4;
        }
        lcd.pushPixels(buf,200);
        if((y&31)==0)pause();
    }
    lcd.endWrite();
}
}
