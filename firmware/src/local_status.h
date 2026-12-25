bool updateClock(uint32_t now) {
    if (view.state == screen::Idle) return false;
    unsigned secs = timerSeconds;
    if (view.state == screen::Working || view.state == screen::Approval)
        secs += (now-timerBase)/1000;
    unsigned left = secs < 3600 ? secs/60 : std::min(99u,secs/3600);
    unsigned right = secs < 3600 ? secs%60 : secs/60%60;
    char label[6] = {char('0'+left/10), char('0'+left%10), secs < 3600 ? ':' : 'h',
                     char('0'+right/10), char('0'+right%10), 0};
    if (!strcmp(label,view.clock)) return false;
    memcpy(view.clock,label,sizeof label);
    return true;
}

void animate(uint32_t now){
    if(fade.pending() || player.sample.mode==pulse::Off)return;
    if(view.state==screen::Idle){
        if(pageCount>1 && now-pageSince>=pages[pageIndex].duration){
            pageIndex=(pageIndex+1)%pageCount;
            pageSince=now;
            auto s=pages[pageIndex].sample;
            s.sec=localClock.seconds(now)%60;
            player.update(s,now,true);
            localClock.read(now,view.clock);
            fade.start(now);
            return;
        }
        if(styledTheme()){
            if(now-styled::lastTick>=80){
                localClock.read(now,view.clock);
                styled::draw(now,false);
            }
            return;
        }
        const unsigned t=localClock.seconds(now);
        if(player.sample.mode==pulse::Clock && int(t%60)!=player.sample.sec){
            auto sample=player.sample;
            sample.sec=t%60;
            player.update(sample,now,false);
        }
        if(now-lastFrame>=150){
            lastFrame=now;
            char hm[6];localClock.read(now,hm);
            if(strcmp(hm,view.clock)){
                memcpy(view.clock,hm,6);
                if(player.sample.mode==pulse::Clock)bigTime();
                else if(player.sample.mode!=pulse::Quiet)headerTime();
            }
        }
    }else{
        if(styledTheme()){
            if(now-styled::lastTick>=60){
                updateClock(now);
                styled::draw(now,false);
            }
            return;
        }
        if(theme==PulseLarge){
            if(now-waveAt>=80 && (!job || largePulse::scrolling))largePulse::animate(now);
        }else if(usageVisible && !*headline && now-waveAt>=80)title(now);
        if(now-lastFrame>=50){
            lastFrame=now;
            if(updateClock(now))headerTime();
        }
    }
    if(now-player.last>=33)pulseDraw(now);
}

bool acceptStatus(JsonObjectConst status,const String &token){
    screen::State next;
    if(status["state"]=="idle")next=screen::Idle;
    else if(status["state"]=="working")next=screen::Working;
    else if(status["state"]=="your_turn")next=status["reason"]=="approval"?screen::Approval:screen::Done;
    else if(status["state"]=="error")next=screen::Error;
    else return false;
    uint32_t now=millis();
    bool anti=status["agent"]=="antigravity";
    uint32_t started=uint32_t(status["startedAt"].as<uint64_t>());
    bool redraw=needsStatusPage || !online || next!=view.state || view.anti!=anti;
    int style=status["theme"]=="retro"?1:status["theme"]=="terminal"?2:
        status["theme"]=="retroLarge"?RetroLarge:status["theme"]=="pulseLarge"?PulseLarge:0;
    int kind=next==screen::Idle?7:next==screen::Error?6:next==screen::Done?5:
        status["kind"]=="stale"?4:status["kind"]=="choice"?3:status["kind"]=="input"?2:
        next==screen::Approval?1:0;
    redraw|=style!=theme || kind!=job;
    theme=style;job=kind;
    year=status["year"]|0;zoneMinutes=status["zone"]|0;
    bool wasUsage=usageVisible;
    usageVisible=false;
    pulse::Sample sample;
    if(next==screen::Idle){
        const auto old=pages[pageIndex];
        char prior[8];memcpy(prior,dateText,8);
        loadPages(status,now);
        auto &p=pages[pageIndex];
        sample=p.sample;
        sample.sec=localClock.seconds(now)%60;
        if(styledTheme()){
            redraw|=player.sample.mode!=sample.mode || strcmp(dateText,prior);
            styled::dirty|=memcmp(&old,&p,sizeof p)!=0;
        }else redraw|=player.sample.mode!=sample.mode || old.sample.stacked!=sample.stacked ||
            old.sample.ink!=sample.ink || strcmp(dateText,prior) || strcmp(old.heading,p.heading) ||
            strcmp(old.caption,p.caption) || strcmp(old.left,p.left) || strcmp(old.right,p.right) ||
            old.degrees!=p.degrees;
        if(redraw)localClock.read(now,view.clock);
    }else{
        if(next!=screen::Working)redraw|=started!=sessionStart;
        bool stale=status["kind"]=="stale";
        usageVisible=next==screen::Working && !stale && status["stats"].is<JsonObjectConst>();
        sample.mode=next==screen::Working?(usageVisible || (theme==PulseLarge && !job)?pulse::Summary:pulse::Work):
            next==screen::Approval?pulse::Approval:next==screen::Done?pulse::Done:pulse::Error;
        sample.ink=pulse::color(next==screen::Approval?0xffb800:next==screen::Error?0xff3d42:
            anti || next==screen::Done?0x20e8b0:0xa8b8ff);
        const char *word=status["headline"]|"";
        if(theme && (!strcmp(word,"need input.") || !strcmp(word,"choose one.") ||
                     !strcmp(word,"still here?")))word="";
        if(!strcmp(word,"working.") || !strcmp(word,"approve?") || !strcmp(word,"all done.") ||
           !strcmp(word,"error."))word="";
        redraw|=strcmp(word,headline)!=0 || wasUsage!=usageVisible;
        strlcpy(headline,word,sizeof headline);
        sample.dot=theme!=PulseLarge && !*headline && next==screen::Working?218:0;
    }
    if(status["brightness"].is<int>())brightness=constrain(status["brightness"].as<int>(),5,100);
    if(!fade.active())backlight(1024);
    sessionStart=started;
    version=token;
    view.state=next;view.anti=anti;
    needsStatusPage=false;
    timerBase=now;timerSeconds=status["elapsed"]|0u;
    if(next!=screen::Idle){
        bool tick=updateClock(now);
        char prior[sizeof view.position];memcpy(prior,view.position,sizeof prior);
        unsigned count=std::min(99u,status["count"]|0u);
        if(count>1)snprintf(view.position,sizeof view.position,"%u/%u",std::min(count,status["index"]|1u),count);
        else view.position[0]=0;
        if(!redraw && !fade.pending() && strcmp(prior,view.position)){
            if(theme==PulseLarge)largePulse::position();
            else styled::position();
        }
        if(usageVisible){
            auto stats=status["stats"],limit=status["limit"];
            Usage u{};
            strlcpy(u.label,limit["label"]|"剩余额度",sizeof u.label);
            int pct=limit["pct"]|-1;
            if(pct<0)strcpy(u.pct,"--");else snprintf(u.pct,sizeof u.pct,"%d%%",pct);
            u.color=pct<0?pulse::Gray:accent(pct,status,sample.ink);
            strlcpy(u.input,stats["input"]|"--",sizeof u.input);
            strlcpy(u.output,stats["total"]|"--",sizeof u.output);
            strlcpy(u.cache,stats["cache"]|"--",sizeof u.cache);
            const char *speed=stats["speed"]|"--";
            if(!strncmp(speed,"≈",strlen("≈")))speed+=strlen("≈");
            strlcpy(u.speed,speed,sizeof u.speed);
            bool dirty=memcmp(&usage,&u,sizeof u)!=0;
            if(dirty){
                const Usage old=usage;
                usage=u;
                if(!redraw && !fade.pending()){
                    ++statsUpdates;
                    if(theme==PulseLarge)largePulse::stats(&old);
                    else styled::workStats(&old);
                }
            }
        }
        if(!styledTheme() && !redraw && !fade.pending() && tick)headerTime();
    }
    player.update(sample,now,redraw);
    if(redraw)fade.start(now);
    return true;
}
