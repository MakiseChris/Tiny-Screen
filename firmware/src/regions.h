#pragma once
#include <stdint.h>
#include <stddef.h>
#include <algorithm>

namespace screen {
enum RegionMode { Delta, Page, Hero };

// Run once with a null scanline to validate the entire message before any
// display writes. A second pass expands each window in one reusable scanline.
template<class Row>
bool regions(const uint8_t *p, size_t len, uint16_t *line, Row emit) {
    if (len<8 || len>15*1024 || p[0]!=0x52 || p[1]>Hero || !p[2]) return false;
    const uint8_t *bounds=p+4;
    const unsigned table=4+4*p[2];
    size_t i=table+3*p[3];
    if (i>=len) return false;
    if (p[1]!=Delta) {
        const bool hero=p[1]==Hero;
        if (p[2]!=1 || bounds[0] || bounds[1]!=(hero?38:0) ||
            bounds[2]!=240 || bounds[3]!=(hero?152:240)) return false;
    }
    unsigned bottom=0;
    for (int k=0;k<p[2];++k,bounds+=4) {
        unsigned x=bounds[0], y=bounds[1], w=bounds[2], h=bounds[3];
        if (!w || !h || x+w>240 || y+h>240 || y<bottom) return false;
        bottom=y+h;
        for (unsigned row=0;row<h;++row) {
            for (unsigned col=0;col<w;) {
                if (i>=len) return false;
                unsigned code=p[i++];
                const uint8_t *run;
                if (code==255) {
                    if (len-i<3) return false;
                    run=p+i;
                    i+=3;
                } else {
                    if (code>=p[3]) return false;
                    run=p+table+code*3;
                }
                // A copy leaves the corresponding span of the previous row intact.
                unsigned n=run[0]?run[0]:run[1];
                if (!n || col+n>w || (!run[0] && (!row || run[2]))) return false;
                if (line && run[0]) std::fill_n(line+col,n,uint16_t(run[1]|run[2]<<8));
                col+=n;
            }
            if (line) emit(x,y,w,h,row);
        }
    }
    return i==len;
}

inline bool validRegions(const uint8_t *p,size_t len) {
    return regions(p,len,nullptr,[](unsigned,unsigned,unsigned,unsigned,unsigned){});
}

// Only touch the three content bands. The panel keeps the bezel and both
// separators at their original brightness throughout the transition.
template<class Panel,class Yield>
void themeFade(Panel &lcd,uint16_t *buf,const uint8_t *p,size_t len,
               bool terminal,unsigned gain,Yield pause){
    const unsigned x=terminal?0:20,w=240-2*x;
    const unsigned a=terminal?41:49,b=terminal?182:173,h=terminal?1:2;
    const uint32_t floor=terminal?0:0x52e8;
    const uint32_t rb=(floor&0xf81f)*(32-gain),g=(floor&0x07e0)*(32-gain);
    auto out=buf+240;
    lcd.startWrite();
    regions(p,len,buf,[&](unsigned,unsigned,unsigned,unsigned,unsigned y){
        if(y<x || y>=240-x || (y>=a && y<a+h) || (y>=b && y<b+h))return;
        if(y==x || y==a+h || y==b+h)
            lcd.setAddrWindow(x,y,w,(y<a?a:y<b?b:240-x)-y);
        // Preserve the source scanline for RLE copies on the next row.
        if(gain==32)lcd.pushPixels(buf+x,w);
        else{
            for(unsigned j=0;j<w;j++){
                const uint32_t c=buf[x+j];
                out[j]=((((c&0xf81f)*gain+rb)>>5)&0xf81f) |
                       ((((c&0x07e0)*gain+g)>>5)&0x07e0);
            }
            lcd.pushPixels(out,w);
        }
        if(y%32==31)pause();
    });
    lcd.endWrite();
}
}
