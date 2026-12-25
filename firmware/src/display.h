#pragma once
#include <stdint.h>
#include <stddef.h>

namespace screen {
// One rounding per RGB565 channel. Weight ranges from 0 to 256.
inline uint16_t blend(uint16_t a,uint16_t b,int weight){
    auto channel=[=](int shift,int mask){
        return ((((a>>shift)&mask)*(256-weight)+((b>>shift)&mask)*weight+128)>>8)<<shift;
    };
    return channel(11,31)|channel(5,63)|channel(0,31);
}
bool initFont();
uint8_t terminalPixel(int face,unsigned glyph,int x,int y);
enum State { Idle, Working, Approval, Done, Error };

struct View {
    State state = Idle;
    bool anti = false;
    char clock[6] = "--:--";
    char position[6] = {};
    // Pre-shaped text keeps Unicode decoding and glyph lookup out of the animation loop.
    struct Glyph { uint16_t index, x; };
    Glyph task[300];
    int length = 0, width = 0;
    bool mono=false;
    void setTask(const char *utf8,bool monospace=false,bool lcdText=false);
    int offset(uint32_t elapsed,int span=0) const;
    void pulseRow(uint16_t *pixels,int y,int scroll,uint16_t ink) const;
    void labelRow(uint16_t *pixels,int y,int span,uint16_t ink,uint16_t bg,int scale,int scroll=0) const;
    void lcdRow(uint16_t *pixels,int y,int span,const uint16_t *ramp) const;
    void row(uint16_t *pixels, int y, int scroll) const;
};
void titleRow(uint16_t *pixels, State state, int y, const int8_t *wave, uint16_t ink);
unsigned digitFace(int pitch,int height);
void digitRow(uint16_t *out,unsigned face,int digit,int pitch,int height,int row,const uint16_t *ramp);
void lcdNumberRow(uint16_t *out,int digit,int row,const uint16_t *ramp);
enum class Face { Label, Metric, Rate, Hero };
// Fit wide fields using the spare three rows of the four-row SPI strip.
struct LargeLine {
    struct Cell { unsigned pos; uint8_t w,h; };
    Cell cells[24];
    int n=0,width=0,height=0,gap=0;
    void set(const char *value,Face face);
    void setWord(int job);
    void row(uint16_t *out,int y,int span,int align,const uint16_t *ramp) const;
};
template<class Panel>
void largeText(Panel &lcd,uint16_t *buf,const char *value,int x,int cy,int span,
               uint16_t ink,int align=0,Face face=Face::Label){
    LargeLine line;
    line.set(value,face);
    uint16_t ramp[16];
    for(int i=0;i<16;i++)ramp[i]=blend(0,ink,(256*i+7)/15);
    lcd.startWrite();
    lcd.setAddrWindow(x,cy-line.height/2,span,line.height);
    for(int y=0;y<line.height;y++){
        line.row(buf,y,span,align,ramp);
        lcd.pushPixels(buf,span);
    }
    lcd.endWrite();
}
unsigned clockDigit(char ch,bool stacked);
unsigned clockRow(unsigned pos,uint16_t *out,int width,const uint16_t *ramp);
unsigned tickOffset(int index);
unsigned tickSpan(unsigned pos,int &x,int &y,int &width,uint16_t *buf,uint16_t ink);
}
