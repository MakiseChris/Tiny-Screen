#include "../src/regions.h"
#include <cassert>
#include <cstdio>
#include <algorithm>

// Pass one full 240x240 region packet as a binary file argument.
struct Panel {
    bool terminal;
    unsigned gain;
    uint16_t expected[240*240]={};
    bool hit[240*240]={};
    unsigned x,y,w,pos,end,count=0,passes=0;
    void startWrite(){}
    void endWrite(){assert(pos==end);++passes;}
    void setAddrWindow(unsigned left,unsigned top,unsigned width,unsigned height){
        if(count)assert(pos==end);
        x=left;y=top;w=width;pos=0;end=w*height;
    }
    void pushPixels(uint16_t *p,unsigned n){
        while(n--){
            unsigned a=x+pos%w,b=y+pos/w,k=b*240+a;
            if(terminal)assert(a<240 && b<240 && b!=41 && b!=182);
            else {
                assert(a>=20 && a<220 && b>=20 && b<220);
                assert(b!=49 && b!=50 && b!=173 && b!=174);
            }
            const unsigned floor=terminal?0:0x52e8;
            for(unsigned shift:{0u,5u,11u}){
                const unsigned mask=shift==5?63:31;
                unsigned c=(expected[k]>>shift)&mask,base=(floor>>shift)&mask;
                assert((c*gain+base*(32-gain))/32==((*p>>shift)&mask));
            }
            assert(!hit[k]);
            ++p;
            hit[k]=true;
            ++pos;++count;
        }
    }
};

int main(int argc,char **argv){
    assert(argc==2);
    auto file=fopen(argv[1],"rb");
    assert(file);
    uint8_t packet[15360];
    size_t size=fread(packet,1,sizeof packet,file);
    fclose(file);
    assert(screen::validRegions(packet,size));
    uint16_t buf[960]={};
    Panel panel{};
    screen::regions(packet,size,buf,[&](unsigned,unsigned,unsigned,unsigned,unsigned row){
        std::copy_n(buf,240,panel.expected+240*row);
    });
    for(bool terminal:{false,true})for(unsigned gain=0;gain<=32;gain++){
        panel.terminal=terminal;
        panel.gain=gain;
        panel.count=0;
        std::fill_n(panel.hit,240*240,false);
        screen::themeFade(panel,buf,packet,size,terminal,gain,[](){});
        assert(panel.count==(terminal?240*238:200*196));
    }
    assert(panel.passes==66);
    printf("%zu bytes, all 66 frames verified\n",size);
}
