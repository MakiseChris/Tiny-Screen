#include "../src/link_recovery.h"
#include <cassert>
#include <cstdio>

static void scenarios(uint32_t start) {
    LinkRecovery r;
    r.station(false,start);
    assert(!r.needsPortal(start+29999,1));
    assert(r.needsPortal(start+30000,1));
    assert(!r.needsPortal(start+59999,5));
    assert(r.needsPortal(start+60000,5));
    r.station(true,start);
    assert(r.due(start,r.nextAttempt));
    assert(!r.poll(start+3199) && r.poll(start+3200));
    r.polled(start+3200,false);
    assert(!r.poll(start+7699) && r.poll(start+7700));
    r.openedAt=start;
    assert(!r.silent(start+2999) && r.silent(start+3000));
    r.accepted(start);
    assert(!r.poll(start+10000));
    assert(!r.silent(start+6499) && r.silent(start+6500));
    r.failed(start+6500);
    assert(!r.due(start+6749,r.nextAttempt) && r.due(start+6750,r.nextAttempt));
    assert(!r.poll(start+9699) && r.poll(start+9700));
    r.accepted(start+6900);
    assert(r.failures==0 && r.streaming);
    r.station(false,start+7000);
    assert(!r.poll(start+40000) && !r.streaming);
    r.station(true,start+40000);
    assert(r.due(start+40000,r.nextAttempt) && !r.needsPortal(start+40000,1));
    // Each failed dial and poll consumes its entire timeout in this model.
    // Test every possible restoration instant across a minute of downtime.
    unsigned worst=0;
    for(unsigned restored=1;restored<=60000;restored++){
        r.station(true,start);
        r.accepted(start);
        r.failed(start);
        unsigned t=0;
        for(;t<70000;t+=10){
            assert(!r.needsPortal(start+t,1));
            if(r.due(start+t,r.nextAttempt)){
                if(t>=restored)break;
                t+=700;
                r.failed(start+t);
            }
            if(r.poll(start+t)){
                t+=650;
                r.polled(start+t,false);
            }
            assert(!r.weatherDue(start+t,start));
        }
        assert(t-restored<3000);
        if(t-restored>worst)worst=t-restored;
    }
    assert(r.weatherDue(start+120000,start)==false);
    r.failed(start+120000);
    assert(r.weatherDue(start+120000,start));
    std::printf("60000 restoration times, worst delay to next dial %u ms\n",worst);
}
int main(){
    scenarios(0);
    scenarios(0xfffff000u);
}
