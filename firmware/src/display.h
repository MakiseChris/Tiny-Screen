#pragma once
#include <stdint.h>
#include <stddef.h>

namespace screen {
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
    void setTask(const char *utf8);
    int offset(uint32_t elapsed) const;
    void pulseRow(uint16_t *pixels,int y,int scroll,uint16_t ink) const;
    void row(uint16_t *pixels, int y, int scroll) const;
};
uint8_t digitAlpha(int digit,int x,int y);
unsigned tickOffset(int index);
unsigned tickSpan(unsigned pos,int &x,int &y,int &width,uint16_t *buf,uint16_t ink);
}
