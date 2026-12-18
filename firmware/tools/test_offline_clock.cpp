#include "../src/offline_clock.h"
#include <assert.h>

int main() {
    OfflineClock clock;
    char label[6];
    clock.read(0,label);
    assert(!strcmp(label,"--:--"));
    clock.sampledAt(0,0,label);
    assert(!strcmp(label,"--:--"));
    const uint32_t start=0xfffff000u;
    clock.sync("23:59",50,start);
    clock.read(start+9999,label);
    assert(!strcmp(label,"23:59"));
    clock.read(start+OfflineClock::Timeout,label);
    assert(!strcmp(label,"00:00"));
    clock.sampledAt(start+10000,start,label);
    assert(!strcmp(label,"23:59"));
    clock.sync("28:71",12,start+10001);
    clock.read(start+70000,label);
    assert(!strcmp(label,"00:01"));
    clock.sync("08:34",-1,100000);
    clock.sync("08:34",-1,150000);
    clock.read(160000,label);
    assert(!strcmp(label,"08:35"));
}
