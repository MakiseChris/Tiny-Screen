#include "display.h"
#include <algorithm>
#include <cstring>
#ifdef ARDUINO
#include <Arduino.h>
#include <pgmspace.h>
extern "C" const uint8_t tinyAtlas[];
#else
extern const uint8_t *tinyAtlas;
static uint8_t at(unsigned pos) { return tinyAtlas[pos]; }
#endif

namespace screen {
struct Mask { unsigned pos; int w, h; };
#include "atlas.h"
using namespace assets;
using std::min;
using std::max;

#ifdef ARDUINO
// The 4M1M layout places OTA images at 0x300000 - roundedSize (max 1 MiB).
// Keep the font outside both program slots and the LittleFS partition.
constexpr uint32_t fontBase=0x140000;
static_assert(count*20<=0x61000,"resource slot too small");
static bool fontReady=false;
bool initFont(){
    uint32_t buf[64],crc=~0u;
    if(ESP.getFlashChipRealSize()<0x400000)return false;
    for(unsigned i=0;i<count*20;i+=sizeof buf){
        unsigned n=min(unsigned(sizeof buf),count*20-i);
        if(!ESP.flashRead(fontBase+i,buf,n))return false;
        for(unsigned j=0;j<n;j++){
            crc^=reinterpret_cast<uint8_t*>(buf)[j];
            for(int k=0;k<8;k++)crc=(crc>>1)^((crc&1)?0xedb88320u:0);
        }
        if(!(i%8192))yield();
    }
    fontReady=(~crc==cjkCRC);
    return fontReady;
}
static uint8_t at(unsigned pos){
    return pgm_read_byte(tinyAtlas+(pos<drums?pos:pos-count*20));
}
static unsigned codeAt(unsigned index){
    uint32_t code=0;
    if(!fontReady || !ESP.flashRead(fontBase+20*index,&code,4))return 0;
    return code&65535;
}
// Cache whole glyphs. A scrolling line needs at most 16 visible CJK cells.
static const uint8_t *bitmap(unsigned index){
    struct Cell {uint32_t record[5]; unsigned id;};
    static Cell cells[24]={};
    static unsigned next=0;
    for(auto &c:cells)if(c.id==index+1)return reinterpret_cast<uint8_t*>(c.record)+2;
    Cell &c=cells[next++%24];
    c.id=0;
    if(!ESP.flashRead(fontBase+20*index,c.record,20))return nullptr;
    c.id=index+1;
    return reinterpret_cast<uint8_t*>(c.record)+2;
}
#else
bool initFont(){return true;}
static unsigned codeAt(unsigned i){return at(cjk+i*20)|(at(cjk+i*20+1)<<8);}
static const uint8_t *bitmap(unsigned i){return tinyAtlas+cjk+i*20+2;}
#endif

uint8_t terminalPixel(int face,unsigned glyph,int x,int y){
    const unsigned offset=face==0?monoTitle:face==1?monoLCD:face==2?monoLarge:monoRate;
    int w=face==0?24:face==1?20:face==2?37:16;
    int h=face==0?44:face==1?34:face==2?60:32;
    return at(offset+(glyph*h+y)*w+x);
}

static uint16_t glyph(unsigned cp) {
    if (cp >= 32 && cp < 127) return cp;
    int a = 0, b = count;
    while (a < b) {
        int mid = (a + b) / 2;
        unsigned code = codeAt(mid);
        if (code == cp) return 128 + mid;
        if (code < cp) a = mid + 1;
        else b = mid;
    }
    return '?';
}

static unsigned latinPos(int ch) { return latin + (ch - 32) * 257; }

static unsigned lcdGlyph(unsigned cp){
    if(cp>=32 && cp<127)return cp;
    for(unsigned i=0;i<lcdCount;i++){
        unsigned pos=lcdCodes+2*i;
        if(cp==unsigned(at(pos)|(at(pos+1)<<8)))return 128+i;
    }
    return '?';
}

static unsigned nextCode(const uint8_t *&p){
    unsigned cp=*p++;
    if(cp<128)return cp;
    int n=cp>=240?3:cp>=224?2:1;
    cp&=0x3f>>n;
    while(n--){
        if((*p&0xc0)!=0x80)return '?';
        cp=(cp<<6)|(*p++&63);
    }
    return cp;
}
void View::setTask(const char *utf8,bool monospace,bool lcdText) {
    mono=monospace;
    length = width = 0;
    auto p = reinterpret_cast<const uint8_t *>(utf8);
    while (*p && length < 300) {
        unsigned cp=nextCode(p);
        uint16_t index = lcdText?lcdGlyph(cp):glyph(cp);
        task[length++] = {index, uint16_t(width)};
        width += lcdText ? (index<128?10:18) : index < 128 ? (mono?7:at(latinPos(index))) : 12;
    }
}

int View::offset(uint32_t elapsed,int span) const {
    int extra = width - (span ? span : state == Idle ? 171 : 168);
    if (extra <= 0) return 0;
    int travel = (extra + 10) * 50;
    int t = int(elapsed % (travel + 2400)) - 1200;
    return max(0, min(t, travel)) / 50;
}

constexpr uint16_t rgb(unsigned hex) {
    return ((hex >> 8) & 0xf800) | ((hex >> 5) & 0x07e0) | ((hex >> 3) & 31);
}

// Blend red/blue and green together, separated by guard bits.
static uint16_t mix(uint16_t a, uint16_t b, int opacity) {
    uint32_t x = (uint32_t(a) | (uint32_t(a) << 16)) & 0x07e0f81f;
    uint32_t z = (uint32_t(b) | (uint32_t(b) << 16)) & 0x07e0f81f;
    uint32_t v = (x + (((z - x) * ((opacity + 4) >> 3)) >> 5)) & 0x07e0f81f;
    return v | (v >> 16);
}

// Keep 8-bit coverage until the final RGB565 rounding, including on inverse LCD text.
static uint16_t textMix(uint16_t paper,uint16_t ink,unsigned alpha){
    if(!alpha)return paper;
    if(alpha==255)return ink;
    return blend(paper,ink,alpha+(alpha>>7));
}

static uint16_t cjkRow(const uint8_t *bits,int y){
    if(y<0 || y>=12)return 0;
    int i=y*12/8;
    return ((bits[i]<<8|bits[i+1])>>(y%2?0:4))&0xfff;
}

// Fill only the inside of diagonal steps. Never erode a one-pixel stroke
// or blur two parallel strokes into each other. Outside the cell is blank.
static void chinese(uint16_t *out,const uint8_t *bits,int row,int start,int end,int scale,uint16_t ink){
    int y=row/scale;
    unsigned above=cjkRow(bits,y-1),mid=cjkRow(bits,y),below=cjkRow(bits,y+1);
    for(int i=start;i<end;i++){
        unsigned p=0x800>>(scale==2?i/2:i);
        if(mid&p){out[i-start]=ink;continue;}
        bool up=above&p,down=below&p,left=mid&(p<<1),right=mid&(p>>1);
        if(up==down || left==right)continue;
        if((up?above:below)&(left?p<<1:p>>1))continue;
        if(scale==2 && ((i%2!=right)||(row%2!=down)))continue;
        out[i-start]=textMix(out[i-start],ink,scale==2?184:56);
    }
}

struct Line {
    uint16_t *px;
    int y;

    void image(Mask m, int x, int top, uint16_t ink, int end = 240) {
        if (y < top || y >= top + m.h) return;
        unsigned pos = m.pos + (y - top) * m.w;
        for (int i = max(0, -x); i < m.w && x+i < end; ++i) {
            uint8_t alpha = at(pos+i);
            if (alpha) px[x+i] = mix(px[x+i], ink, alpha);
        }
    }

    void box(int x, int top, int w, int h, int r, uint16_t ink) {
        int dy = min(y-top, top+h-1-y);
        if (dy < 0) return;
        int d = 0;
        if (dy < r) {
            int yy = 2*(r-dy)-1;
            while (d < r && (2*(r-d)-1)*(2*(r-d)-1) + yy*yy > 4*r*r) ++d;
        }
        std::fill(px+x+d, px+x+w-d, ink);
    }

    void text(int ch, int x, int top, uint16_t ink) {
        image({latinPos(ch)+1, 16, 16}, x, top, ink);
    }

    void ticker(const View &v, int x, int top, int span, int scroll, uint16_t ink, int scale=1) {
        int row=y-top;
        if (row<0 || row>=16*scale) return;
        for (int i = 0; i < v.length; ++i) {
            int left = x + v.task[i].x*scale - scroll;
            if (left >= x + span) break;
            int ch = v.task[i].index;
            int width=(ch>=128?12:v.mono?7:16)*scale;
            int advance=(i+1<v.length?v.task[i+1].x:v.width)-v.task[i].x;
            int start=max(0,x-left),end=min(advance*scale,x+span-left);
            if(start>=end)continue;
            if (ch < 128) {
                unsigned pos;
                if(scale==1)pos=(v.mono?monoSmall+(ch-32)*112:latinPos(ch)+1)+row*width;
                else pos=(v.mono?monoDouble:latinDouble)+((ch-32)*32+row)*width/2;
                for(int j=start;j<end;j++){
                    unsigned a=at(pos+(scale==2?j/2:j));
                    if(scale==2)a=((j&1)?a&15:a>>4)*17;
                    if(a)px[left+j]=textMix(px[left+j],ink,a);
                }
            } else if(row>=2*scale && row<14*scale) {
                const uint8_t *bits=bitmap(ch-128);
                if(bits)chinese(px+(left+start),bits,row-2*scale,start,end,scale,ink);
            }
        }
    }
};

void View::labelRow(uint16_t *pixels,int y,int span,uint16_t ink,uint16_t bg,int scale,int scroll) const {
    std::fill_n(pixels,span,bg);
    Line{pixels,y}.ticker(*this,0,0,span,scroll,ink,scale);
}

void View::lcdRow(uint16_t *out,int y,int span,const uint16_t *ramp) const {
    for(int i=0;i<length;i++){
        int x=task[i].x,ch=task[i].index;
        bool cn=ch>=128;
        int pitch=cn?18:10;
        if(x+pitch>span)break;
        digitRow(out+x,cn?lcdChinese:lcdText,ch-(cn?128:32),pitch,20,y,ramp);
    }
}

void lcdNumberRow(uint16_t *out,int digit,int row,const uint16_t *ramp){
    digitRow(out,lcdMetric,digit,14,26,row,ramp);
}

void LargeLine::set(const char *value,Face face){
    const bool hero=face==Face::Hero;
    if(hero && strlen(value)>4)face=Face::Rate;
    const unsigned bases[]={pulseLabel,pulseMetric,pulseRate,pulseHero};
    const uint8_t heights[]={22,26,40,54};
    const char digits[]="0123456789.KM%-/";
    const unsigned base=bases[int(face)];
    // Keep the same write window when switching to a smaller font.
    height=hero?54:heights[int(face)];
    gap=face==Face::Hero?3:face==Face::Label?1:2;
    auto p=reinterpret_cast<const uint8_t *>(value);
    while(*p && n<24){
        unsigned cp=nextCode(p);
        unsigned id=lcdGlyph(cp);
        Cell c;
        if(face==Face::Label && id>=128)c={lcdChinese+180*(id-128),18,20};
        else{
            if(face!=Face::Label){
                const char *d=cp<128?strchr(digits,cp):nullptr;
                id=d?unsigned(d-digits):14; // em dash or unavailable reading
            }else id-=32;
            unsigned off=base+id*2;
            unsigned pos=base+at(off)+(at(off+1)<<8);
            c={pos+1,at(pos),heights[int(face)]};
        }
        if(width+gap+c.w>720)break;
        width+=c.w+(n?gap:0);
        cells[n++]=c;
    }
}
void LargeLine::setWord(int job){
    const auto &m=pulseWords[job];
    n=1;width=m.w;height=m.h;
    cells[0]={m.pos,uint8_t(width),uint8_t(height)};
}
void LargeLine::row(uint16_t *out,int y,int span,int align,const uint16_t *ramp) const {
    std::fill_n(out,span,0);
    uint16_t *dst=out+max(0,span-width)*align/2;
    uint16_t *src=width>span?out+240:dst;
    if(width>span)std::fill_n(src,width,0);
    for(int i=0,x=0;i<n;i++){
        auto &c=cells[i];
        int row=y-(height-c.h)/2;
        if(row>=0 && row<c.h)digitRow(src+x,c.pos,0,c.w,c.h,row,ramp);
        x+=c.w+gap;
    }
    // Fit long numbers to their own column without clipping the last digit.
    if(width>span)for(int i=0;i<span;i++){
        int pos=((2*i+1)*width-span)*128/span;
        dst[i]=blend(src[pos>>8],src[(pos>>8)+1],pos&255);
    }
}

void titleRow(uint16_t *pixels,State state,int y,const int8_t *wave,uint16_t ink) {
    Mask m=state==Working?waveWord:state==Approval?approve:state==Done?alert_done:error;
    std::fill_n(pixels,200,0);
    int row=y-(52-m.h)/2;
    if(row<0 || row>=m.h)return;
    unsigned pos=m.pos+row*m.w;
    for(int x=0;x<m.w;x++){
        uint16_t color=0xffff;
        if(state==Working && y<wave[x])color=y<wave[x]-9?mix(0,ink,155):ink;
        pixels[x]=textMix(0,color,at(pos+x));
    }
}

unsigned tickOffset(int index) {
    const unsigned addr=ticks+index*2;
    return ticks+122+(at(addr)|(at(addr+1)<<8));
}

unsigned tickSpan(unsigned pos,int &x,int &y,int &width,uint16_t *buf,uint16_t ink) {
    x=at(pos++);y=at(pos++);width=at(pos++);
    for(int i=0;i<width;i++) buf[i]=mix(0,ink,at(pos++));
    return pos;
}

unsigned clockDigit(char ch,bool stacked) {
    return ch>='0' && ch<='9'?clockOffsets[(stacked?0:10)+ch-'0']:0;
}

unsigned clockRow(unsigned pos,uint16_t *out,int width,const uint16_t *ramp) {
    if(!pos){std::fill_n(out,width,0);return 0;}
    for(int x=0;x<width;){
        const unsigned b=at(pos++);
        const int n=b<144?int(b%72)+1:1;
        std::fill_n(out+x,min(n,width-x),ramp[b<72?0:b<144?15:b&15]);
        x+=n;
    }
    return pos;
}

unsigned digitFace(int pitch,int height){
    return drumOffset(pitch,height);
}

void digitRow(uint16_t *out,unsigned face,int digit,int pitch,int height,int row,const uint16_t *ramp){
    // Odd pitches have alternate rows starting in the low nibble.
    int start=(digit*height+row)*pitch;
    for(int i=0;i<pitch;i++){
        unsigned byte=at(face+(start+i)/2);
        // Decimal cells overlap the padding of their neighbours.
        unsigned a=(start+i)&1?byte&15:byte>>4;
        if(a)out[i]=ramp[a];
    }
}

void View::pulseRow(uint16_t *pixels,int y,int scroll,uint16_t ink) const {
    std::fill(pixels,pixels+240,0);
    Line line{pixels,y};
    if(y<40) {
        for(int i=0;i<5;++i) line.text(clock[i],184+i*8,14,ink);
    } else {
        line.ticker(*this,15,208,168,scroll,0xffff);
        const char *tag=position[0]?position:state==Approval?"WAIT":state==Done?"DONE":state==Error?"ERR":"RUN";
        int x=225-strlen(tag)*8;
        for(int i=0;tag[i];++i) line.text(tag[i],x+i*8,208,ink);
    }
}

void View::row(uint16_t *pixels, int y, int scroll) const {
    Line line{pixels,y};
    if (state==Working) {
        // Local template for HTTP-only operation. Player draws the same wave as WebSocket.
        pulseRow(pixels,y,scroll,anti?rgb(0x20e8b0):rgb(0xa8b8ff));
        line.image(anti?ANTIGRAVITY:CODEX,36,18,0xffff);
        line.image(working,15,138,0xffff);
        line.box(15,194,210,1,0,rgb(0x303236));
        return;
    }
    bool idle=state==Idle,errorState=state==Error;
    bool mint=anti && !errorState && !idle;
    uint16_t bg=idle?0:errorState?rgb(0xe01e26):mint?rgb(0x1ee6b8):rgb(0x4f5ce0);
    uint16_t fg=idle?rgb(0x5c6370):mint?rgb(0x071915):0xffff;
    uint16_t muted=idle?rgb(0x8a92a0):mix(bg,fg,mint?194:212);
    uint16_t badge=mix(bg,errorState?0:fg,errorState?56:mint?31:46);
    std::fill(pixels,pixels+240,bg);
    if (y < 38) {
        if (idle) line.box(16,21,7,7,3,mix(0,muted,166));
        else if (errorState || mint) {
            if (y>=18 && y<=29) {
                int d=(y-18)/2;
                for (int i=-d; i<=d; ++i) {
                    bool edge = abs(i)==d || y==29;
                    bool bang = i==0 && ((y>=22 && y<=25) || y==27);
                    if (errorState ? (edge || bang) : (y < 25 || abs(i) >= (y-23)/2))
                        pixels[22+i]=fg;
                }
            }
        } else {
            line.box(16,18,12,12,3,fg);
            line.box(17,19,10,10,2,bg);
            if (y>=22 && y<=26) pixels[21-abs(y-24)]=fg;
            line.box(22,26,3,1,0,fg);
        }
        line.image(idle ? IDLE : anti ? ANTIGRAVITY : CODEX, idle ? 28 : 33,20,idle ? muted : fg);
        for (int i=0; position[i] && i<5; ++i) line.text(position[i],130+i*8,16,muted);
        for (int i=0; i<5; ++i) line.text(clock[i],175+i*8,16,muted);
        line.box(219,22,5,5,2,mint ? fg : rgb(0x22c55e));
    } else if (y < 190) {
        if (idle) {
            line.image(all,16,77,fg);
            line.image(quiet,16,118,fg);
        } else if (errorState) {
            line.image(error,16,85,fg);
            line.box(16,132,114,21,6,badge);
            line.image(action,24,138,fg);
        } else {
            if (state==Done) {
                line.image(alert_all,16,74,fg);
                line.image(alert_done,16,120,fg);
            } else line.image(approve,16,94,fg);
        }
    } else if (idle) {
        uint16_t ink=rgb(0x4fd1b5);
        line.box(16,195,208,30,15,rgb(0x1e2733));
        line.box(17,196,206,28,14,rgb(0x0c1015));
        line.box(28,207,6,6,3,ink);
        line.ticker(*this,41,202,171,scroll,ink);
    } else {
        line.box(16,196,208,1,0,mix(bg,fg,mint ? 56 : 72));
        line.ticker(*this,16,207,168,scroll,fg);
        line.box(192,205,32,20,5,badge);
        line.image(clear,198,211,fg);
    }
}
}
