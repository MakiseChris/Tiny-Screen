#pragma once
#include <stdint.h>

// All deadlines use the board's wrapping millis() clock. Wi-Fi association,
// a negotiated status and an HTTP snapshot are distinct events.
struct LinkRecovery {
    bool wifi=false, streaming=false;
    uint8_t failures=0;
    uint32_t wifiSince=0, lastPush=0, nextAttempt=0, nextPoll=0;
    uint32_t openedAt=0;
    static bool due(uint32_t now,uint32_t deadline) { return int32_t(now-deadline)>=0; }
    void station(bool connected,uint32_t now) {
        wifi=connected;
        streaming=false;
        wifiSince=nextAttempt=now;
        nextPoll=now+3200;
        failures=0;
    }
    bool needsPortal(uint32_t now,unsigned count) const {
        const uint32_t wait=count>2 ? count*12000u : 30000u;
        return !wifi && now-wifiSince>=wait;
    }
    void failed(uint32_t now) {
        if(streaming)nextPoll=now+3200;
        streaming=false;
        nextAttempt=now+(250u<<failures);
        if(failures<3)++failures;
    }
    void accepted(uint32_t now) {
        streaming=true;
        failures=0;
        lastPush=now;
    }
    bool silent(uint32_t now) const {
        return streaming ? now-lastPush>=6500 : now-openedAt>=3000;
    }
    bool poll(uint32_t now) const {
        return wifi && !streaming && due(now,nextPoll);
    }
    void polled(uint32_t now,bool ok) { nextPoll=now+(ok?1800:4500); }
    bool weatherDue(uint32_t now,uint32_t lastGood) const {
        return wifi && !streaming && now-lastGood>=120000 && int32_t(nextAttempt-now)>1000;
    }
};
