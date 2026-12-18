#include "../src/page_fade.h"
#include "../src/regions.h"
#include <cassert>
#include <vector>

int main() {
    std::vector<uint8_t> frame(255*3 + 239, 0);
    frame[0] = 240;
    frame.insert(frame.end(), {255,240,12,34});
    int rows=0;
    assert(decodePage(frame.data(),frame.size(),[&](const uint8_t *p) {
        assert(p[0]==240 && p[1]==(rows==239?12:0));
        ++rows;
    }));
    assert(rows==240);
    auto ignore=[](const uint8_t *){};
    for (unsigned truncated : {1,2,3,4,500})
        assert(!decodePage(frame.data(),frame.size()-truncated,ignore));
    frame[0]=241;
    assert(!decodePage(frame.data(),frame.size(),ignore));
    frame[0]=240;

    PageFade fade;
    uint32_t now = UINT32_MAX - 65;
    unsigned level = 1024, draws=0;
    auto tick = [&](bool delta=false) {
        fade.tick(now, [&](unsigned value) { level = value; },
            [&](const uint8_t *data, size_t size) {
                assert(level==0 && size==frame.size() && data!=frame.data());
                assert(!memcmp(data,frame.data(),size));
                ++draws;
                now += 30;
            }, [&] { return now; },delta);
    };
    assert(fade.start(now,frame.data(),frame.size()));
    for (int i=0; i<120; ++i,++now) {
        unsigned before=level;
        tick();
        assert(level<=before && draws==0);
        if (i==60) assert(level==512);
    }
    tick();
    assert(level==0 && draws==1 && fade.darkMs==30);
    for (int i=0; i<180; ++i) {
        unsigned before=level;
        ++now;
        tick();
        assert(level>=before && level<=1024);
    }
    assert(level==1024 && fade.completed==1);
    assert(fade.start(now,frame.data(),frame.size()));
    now+=60;
    fade.cancel();
    tick();
    assert(level==1024 && draws==1);
    assert(fade.start(now,frame.data(),frame.size()));
    now+=100;
    tick(true);
    assert(draws==2 && level==0);
    now+=90;
    tick();
    assert(level==512);
    fade.cancel();
    tick();
    assert(level==1024 && fade.completed==1);

    // New native status replaces a queued streamed frame without restarting
    // the fade-out or briefly displaying the superseded picture.
    assert(fade.start(now,frame.data(),frame.size()));
    now+=90;
    tick();
    assert(fade.pending() && level<512);
    assert(fade.start(now));
    now+=30;
    bool native=false;
    fade.tick(now,[&](unsigned v){level=v;},[&](const uint8_t *data,size_t size) {
        assert(!data && !size && !level);
        native=true;
    },[&] {return now;});
    assert(native && !fade.pending());
    now+=60;
    tick();
    unsigned dim=level;
    assert(dim>0 && dim<512);
    assert(fade.start(now));
    tick();
    assert(level==dim);
    fade.cancel();

    std::vector<uint8_t> b={0x52,0,1,1, 56,50,10,2, 10,1,2, 0,255,0,10,0};
    assert(screen::validRegions(b.data(),b.size()));
    for(size_t i=0;i<b.size();i++) assert(!screen::validRegions(b.data(),i));
    for(int i : {1,3,4,5,6,7,8,11,14,15}) {
        auto bad=b;
        bad[i]=251;
        assert(!screen::validRegions(bad.data(),bad.size()));
    }
    b[8]=0;
    assert(!screen::validRegions(b.data(),b.size()));
}
