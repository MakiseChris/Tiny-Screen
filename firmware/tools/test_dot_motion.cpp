#include "../src/dot_motion.h"
#include "../src/regions.h"
#include <cassert>
#include <cstdio>
#include <cstring>
struct Panel {
    unsigned rows,lit;
    uint16_t image[200][200];
    void startWrite(){rows=lit=0;}
    void setAddrWindow(unsigned x,unsigned y,unsigned w,unsigned h){
        assert(x==20&&y==20&&w==200&&h==200);
    }
    void pushPixels(uint16_t *pixels,unsigned n){
        assert(n==200);
        memcpy(image[rows],pixels,400);
        for(unsigned i=0;i<n;i++)if(pixels[i])++lit;
        ++rows;
    }
    void endWrite(){assert(rows==200&&lit>0);}
};
int main(int argc,char **argv){
    uint8_t packet[2+240*8+2]={0x45,240};
    for(unsigned i=0;i<240;i++){
        const uint8_t path[]={uint8_t(i%2?26:214),uint8_t(i%3?214:26),10,1,
                             uint8_t(i%5?214:26),uint8_t(i%7?26:214),10,0};
        memcpy(packet+2+i*8,path,8);
    }
    assert(screen::dotTarget(packet,sizeof packet)==sizeof packet-1);
    assert(!screen::dotTarget(packet,sizeof packet-1));
    uint16_t storage[962]={};
    storage[0]=storage[961]=0xabcd;
    Panel lcd;
    for(int i=0;i<=100;i++){
        screen::dotMotion(lcd,storage+1,packet,i*.01f,[]{});
        assert(storage[0]==0xabcd && storage[961]==0xabcd);
    }
    packet[5]=4;
    assert(!screen::dotTarget(packet,sizeof packet));
    uint8_t caption[]={0x45,1,120,90,6,1,140,90,6,1,3,
        30,40,1,1,4,36,46,3, 30,40,1,1,9,36,46,3, 60,40,1,1,0,36,46,3, 0x52};
    assert(screen::dotTarget(caption,sizeof caption)==sizeof caption-1);
    for(int i=0;i<3;i++){
        screen::dotMotion(lcd,storage+1,caption,.5f*i,[]{});
        assert(lcd.image[20][40]==0xf79d);
        if(i==0)assert(lcd.image[20][10]==0xf79d);
        if(i==1)assert(lcd.image[25][10]==0xfac3);
        if(i==2)assert(lcd.image[20][10]==0xfac3);
    }
    caption[11]=19;
    assert(!screen::dotTarget(caption,sizeof caption));
    for(int i=1;i<argc;i++){
        uint8_t data[15360];
        auto file=fopen(argv[i],"rb");assert(file);
        size_t n=fread(data,1,sizeof data,file);fclose(file);
        unsigned offset=screen::dotTarget(data,n);
        assert(offset&&screen::validRegions(data+offset,n-offset));
        for(int j=0;j<=20;j++)screen::dotMotion(lcd,storage+1,data,j*.05f,[]{});
        assert(storage[0]==0xabcd && storage[961]==0xabcd);
    }
    printf("%d captured transitions verified\n",argc-1);
    printf("101 frames verified at maximum capacity\n");
}
