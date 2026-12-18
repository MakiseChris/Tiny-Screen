#pragma once
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <memory>

// Packet body: 255 RGB565 runs, then byte indices. 0xff introduces a literal run.
// Validate the complete frame before touching the current picture or backlight.
template<class Emit>
bool decodePage(const uint8_t *data, size_t length, Emit emit) {
    unsigned total = 0;
    for (size_t i = 255*3; i < length;) {
        unsigned code = data[i++];
        const uint8_t *run = data + code*3;
        if (code == 255) {
            if (length-i < 3) return false;
            run = data+i;
            i += 3;
        }
        total += run[0];
        if (!run[0] || total > 240*240) return false;
        emit(run);
    }
    return total == 240*240;
}

class PageFade {
    // The WebSocket library owns its payload only for the duration of onEvent.
    std::unique_ptr<uint8_t,decltype(&free)> page{nullptr,free};
    size_t size = 0;
    uint32_t since = 0;
    bool falling = false, rising = false;
    unsigned level = 1024, from = 1024;

    static unsigned ease(unsigned ms, unsigned duration) {
        // Integer smoothstep, with zero slope at both ends.
        const uint32_t t = ms * 1024 / duration;
        return (t * t * (3072 - 2*t) + (1u << 19)) >> 20;
    }

public:
    static constexpr unsigned OutMs = 120, InMs = 180;
    unsigned completed = 0;
    uint32_t darkMs = 0;

    void cancel() {
        page.reset();
        falling = rising = false;
        level = 1024;
    }

    bool pending() const { return falling; }
    bool active() const { return falling || rising; }

    // A local screen needs no payload. Replacing a pending page keeps the
    // original fade-out deadline, even when several status events arrive.
    bool start(uint32_t now, const uint8_t *data=nullptr, size_t length=0) {
        page.reset();
        if (length) {
            page.reset(static_cast<uint8_t *>(malloc(length)));
            if (!page) { cancel(); return false; }
            memcpy(page.get(),data,length);
        }
        size = length;
        if (!falling) {
            from = level;
            since = now;
        }
        falling = true;
        rising = false;
        return true;
    }

    template<class Light, class Draw, class Clock>
    void tick(uint32_t now, Light light, Draw draw, Clock clock, bool beforeDelta=false) {
        const uint32_t elapsed = now - since;
        if (falling) {
            if (elapsed < OutMs && !beforeDelta) {
                level = (from * (1024 - ease(elapsed, OutMs))) >> 10;
                light(level);
                return;
            }
            // No network I/O while dark. A queued delta needs its base image first.
            level = 0;
            light(level);
            draw(page.get(),size);
            page.reset();
            since = clock();
            darkMs = since - now;
            falling = false;
            rising = true;
        } else if (rising && elapsed < InMs) {
            level = ease(elapsed, InMs);
            light(level);
        } else {
            if (rising) ++completed;
            rising = false;
            level = 1024;
            light(level);
        }
    }
};
