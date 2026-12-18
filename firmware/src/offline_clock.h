#pragma once
#include <stdint.h>
#include <stdio.h>
#include <string.h>

struct OfflineClock {
    static constexpr uint32_t Timeout = 10000;
    uint32_t base = 0, at = 0;
    bool synced = false;

    void sync(const char *label, int second, uint32_t now) {
        if (!label || strlen(label)!=5 || label[2]!=':') return;
        for (int i=0;i<5;i++)
            if (i!=2 && (label[i]<'0' || label[i]>'9')) return;
        unsigned h=(label[0]-'0')*10+label[1]-'0';
        unsigned m=(label[3]-'0')*10+label[4]-'0';
        if (h>=24 || m>=60) return;
        // Older services send only HH:MM. Keep counting within the minute.
        if (second<0 || second>=60) {
            if (synced && seconds(now)/60==h*60+m) return;
            second=0;
        }
        base=(h*60+m)*60+second;
        at=now;
        synced=true;
    }

    uint32_t seconds(uint32_t now) const {
        return (base+(now-at)/1000)%86400;
    }

    void sampledAt(uint32_t now,uint32_t sample,char (&label)[6]) const {
        if(!synced){memcpy(label,"--:--",6);return;}
        const uint32_t t=(seconds(now)+86400-((now-sample)/1000)%86400)%86400;
        snprintf(label,sizeof label,"%02u:%02u",unsigned(t/3600),unsigned(t/60%60));
    }

    void read(uint32_t now, char (&label)[6]) {
        if (!synced) { memcpy(label,"--:--",sizeof label); return; }
        base=seconds(now);
        at=now-(now-at)%1000;
        snprintf(label,sizeof label,"%02u:%02u",unsigned(base/3600),unsigned(base/60%60));
    }
};
