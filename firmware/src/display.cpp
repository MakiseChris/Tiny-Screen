#include "display.h"
#include <algorithm>
#include <cstring>
#ifdef ARDUINO
#include <pgmspace.h>
extern "C" const uint8_t tinyAtlas[];
static uint8_t at(unsigned pos) { return pgm_read_byte(tinyAtlas + pos); }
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

static uint16_t glyph(unsigned cp) {
    if (cp >= 32 && cp < 127) return cp;
    int a = 0, b = count;
    while (a < b) {
        int mid = (a + b) / 2;
        unsigned p = cjk + mid * 20;
        unsigned code = at(p) | (at(p+1) << 8);
        if (code == cp) return 128 + mid;
        if (code < cp) a = mid + 1;
        else b = mid;
    }
    return '?';
}

static unsigned latinPos(int ch) { return latin + (ch - 32) * 257; }

void View::setTask(const char *utf8) {
    length = width = 0;
    auto p = reinterpret_cast<const uint8_t *>(utf8);
    while (*p && length < 300) {
        unsigned cp = *p++;
        if (cp >= 128) {
            int n = cp >= 240 ? 3 : cp >= 224 ? 2 : 1;
            cp &= 0x3f >> n;
            while (n && (*p & 0xc0) == 0x80) {
                cp = (cp << 6) | (*p++ & 63);
                --n;
            }
            if (n) cp = '?';
        }
        uint16_t index = glyph(cp);
        task[length++] = {index, uint16_t(width)};
        width += index < 128 ? at(latinPos(index)) : 12;
    }
}

int View::offset(uint32_t elapsed) const {
    int extra = width - (state <= Working ? 171 : 168);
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

    void ticker(const View &v, int x, int top, int span, int scroll, uint16_t ink) {
        if (y < top || y >= top + 16) return;
        for (int i = 0; i < v.length; ++i) {
            int left = x + v.task[i].x - scroll;
            if (left >= x + span) break;
            if (left + 16 <= x) continue;
            int ch = v.task[i].index;
            if (ch < 128) {
                int skip = max(0, x-left);
                unsigned pos = latinPos(ch) + 1 + (y-top)*16 + skip;
                image({pos, 16-skip, 1}, left+skip, y, ink, x+span);
            } else if (y >= top+2 && y < top+14) {
                unsigned p = cjk + (ch-128)*20 + 2;
                int rowBit = (y-top-2)*12;
                for (int j = max(0, x-left); j < 12 && left+j < x+span; ++j) {
                    int bit = rowBit+j;
                    if (at(p + bit/8) & (128 >> (bit%8))) px[left+j] = ink;
                }
            }
        }
    }
};

unsigned tickOffset(int index) {
    const unsigned addr=ticks+index*2;
    return ticks+122+(at(addr)|(at(addr+1)<<8));
}

unsigned tickSpan(unsigned pos,int &x,int &y,int &width,uint16_t *buf,uint16_t ink) {
    x=at(pos++);y=at(pos++);width=at(pos++);
    for(int i=0;i<width;i++) buf[i]=mix(0,ink,at(pos++));
    return pos;
}

uint8_t digitAlpha(int digit,int x,int y) {
    uint8_t byte=at(drums+digit*520+y*13+x/2);
    return (x&1)?byte&15:byte>>4;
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
