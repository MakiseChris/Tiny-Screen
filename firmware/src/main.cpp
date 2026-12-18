#include <Arduino.h>
#include "version.h"
#include <ArduinoJson.h>
#include <EEPROM.h>
#include <ESP8266HTTPClient.h>
#include <ESP8266WiFi.h>
#include <WiFiClientSecureBearSSL.h>
#include <time.h>
#include "weather_root.h"
#include <TFT_eSPI.h>
#include <WiFiManager.h>
#include <WebSocketsClient.h>
#include "display.h"
#include "offline_clock.h"
#include "page_fade.h"
#include "regions.h"
#include "dot_motion.h"
#include "pulse.h"
#include "scenes.h"
#ifdef TINYSCREEN_PRIVATE
#include "../private/control.h"
#include <Crypto.h>
#include <Updater.h>
#endif

namespace {
constexpr uint32_t PollMs = 1000;
constexpr uint32_t PortalDelay = 30000;
constexpr int AddressSize = 22;  // IPv4:port + terminator
constexpr int Strip = 4;
TFT_eSPI lcd;
uint16_t pixels[Strip * 240];
screen::View view;
WiFiManager wm;
WebSocketsClient socketClient;
bool socketReady = false;
OfflineClock localClock;
bool offlinePage=false;
bool themeCanvas=false;
bool needsStatusPage=true;
uint32_t offlineAfterMs=0;
bool usedNtp=false,shownWeather=false,fetchedWeather=false;
int weatherHttp=0;
uint32_t lastPush, timerBase, timerSeconds;
uint32_t awaitingPushSince;
WiFiManagerParameter address("host", "TinyScreen PC (IPv4:port)", "", AddressSize-1,
    "required placeholder='192.168.1.10:8765' pattern='[0-9.]+(:[0-9]+)?'");
// One read/reset credential per display. Separate from the OTA key and Wi-Fi passwords.
constexpr unsigned AccessOffset=800;
char viewer[25]={};
WiFiManagerParameter viewerField("viewer", "TinyScreen access code (24 characters)", "", 24,
    "type='password' autocomplete='off' placeholder='Leave blank to keep current code'");
String endpoint, version, serialLine;
bool online = false, saved = false, forceSetup = false;
struct Network {
    char ssid[33], key[65], server[AddressSize];
};
struct Profiles {
    uint32_t magic;
    uint8_t count;
    Network items[5];
    uint32_t checksum;
} profiles{};
static_assert(64+sizeof(Profiles)<=AccessOffset && AccessOffset+sizeof(viewer)<=1024,"EEPROM layout");
constexpr uint32_t ProfileMagic = 0x544e3301;
uint8_t wifiIndex, brightness=100;
PageFade fade;
pulse::Player player;
std::unique_ptr<scenes::Mask> previousMask;
scenes::Kind transition=scenes::None;
uint32_t waveStart;
float waveCompact;
uint32_t pictureAt;
unsigned sceneCount,sceneFrames,sceneMs;
bool canvas, waitingPicture;
// 0x50 is a speculative preload. 0x51 is followed immediately by a commit
// on the same ordered socket. Both keep the current page alive during I/O.
// Short WebSocket messages let loop() keep animating between chunks.
struct SlideCache {
    std::unique_ptr<uint8_t[]> bytes;
    unsigned id=0,size=0,used=0;
    void clear(){ bytes.reset(); id=size=used=0; }
    bool ready(unsigned key) const {return key && key==id && used==size;}
    void append(const uint8_t *p,size_t n){
        if(n<=7 || n>1031 || waitingPicture)return;
        unsigned key=p[1]+256u*p[2],total=p[3]+256u*p[4],offset=p[5]+256u*p[6];
        n-=7;
        if(!key || total>15*1024 || offset+n>total)return;
        if(!offset){
            clear();
            if(ESP.getFreeHeap()<total+8000)return;
            bytes.reset(new(std::nothrow) uint8_t[total]);
            if(!bytes)return;
            id=key;size=total;
        }
        if(key!=id || total!=size || offset!=used)return;
        memcpy(bytes.get()+used,p+7,n);
        used+=n;
        if(used==size && p[0]==0x50){
            String ack=String("{\"type\":\"slideReady\",\"id\":")+id+"}";
            socketClient.sendTXT(ack);
        }
    }
} slideCache;
uint32_t sessionStart, patches, patchUs, patchPixels;
uint32_t restartAt, frameCount;
String challenge;
uint32_t lastGood, nextPoll, taskSince, lastFrame, nextWifiRetry;
int lastScroll = 0;

uint32_t checksum(const Profiles &data) {
    uint32_t hash=2166136261u;
    const auto bytes=reinterpret_cast<const uint8_t*>(&data);
    for (size_t i=0;i<offsetof(Profiles, checksum);i++) hash=(hash^bytes[i])*16777619u;
    return hash;
}
bool persistProfiles(Profiles &data) {
    data.magic=ProfileMagic;
    data.checksum=checksum(data);
    EEPROM.put(64,data);
    return EEPROM.commit();
}
int findSSID(const String &ssid) {
    for (int i=0;i<profiles.count;i++) if (ssid==profiles.items[i].ssid) return i;
    return -1;
}
void joinNetwork() {
    if (!profiles.count) return;
    if (socketReady) socketClient.disconnect();
    socketReady=false;
    const Network &n=profiles.items[wifiIndex];
    endpoint=n.server;
    WiFi.persistent(false);
    WiFi.begin(n.ssid,n.key);
    nextWifiRetry=millis()+12000;
}
void rotateNetwork() {
    if (profiles.count) {
        wifiIndex=(wifiIndex+1)%profiles.count;
        joinNetwork();
    }
}
void backlight(unsigned level) {
    static unsigned previous = 1023;
    const unsigned duty = (brightness * 1023u * level + 51200u) / 102400u;
    if (duty == previous) return;
    previous = duty;
    analogWrite(TFT_BL, 1023 - duty);
}

void stopFade() {
    fade.cancel();
    backlight(1024);
}

String normalizeAddress(String raw) {
    raw.trim();
    int colon = raw.indexOf(':');
    String ip = colon < 0 ? raw : raw.substring(0, colon);
    String port = colon < 0 ? "8765" : raw.substring(colon+1);
    IPAddress parsed;
    if (!parsed.fromString(ip) || parsed[0] == 0 || parsed[0] == 127 || parsed[0] >= 224) return "";
    if (port.length() > 5 || !port.length()) return "";
    for (char c : port) if (!isDigit(c)) return "";
    long n = port.toInt();
    if (n < 1 || n > 65535) return "";
    return parsed.toString() + ":" + String(n);
}

void hello() {
    JsonDocument doc;
    doc["type"]="hello";
    doc["v"]=3;
    doc["fade"]="rle1";
    doc["regions"]=1;
    doc["pulse"]=1;
    doc["themes"]=1;
    doc["themeFade"]=1;
    doc["dotMove"]=2;
    doc["scenes"]=1;
    doc["slideCache"]=1;
    doc["stage"]=1;
    doc["infoRow"]=1;
    doc["ip"]=WiFi.localIP().toString();
#ifdef TINYSCREEN_PRIVATE
    challenge=String(ESP.random(),HEX)+String(ESP.random(),HEX)+String(ESP.random(),HEX);
    doc["challenge"]=challenge;
    doc["ota"]=1;
    doc["firmware"]=TINYSCREEN_VERSION;
    if(offlineAfterMs) {
        doc["offlineAfterMs"]=offlineAfterMs;
        doc["offlineNtp"]=usedNtp;
        doc["offlineWeather"]=shownWeather;
        doc["weatherFetched"]=fetchedWeather;
        doc["weatherHttp"]=weatherHttp;
    }
    doc["sketch"]=ESP.getSketchMD5();
    doc["otaProof"]=experimental::crypto::SHA256::hmac("ota:"+challenge+":"+ESP.getSketchMD5(),ControlKey,32,32);
    doc["active"]=WiFi.SSID();
    JsonArray list=doc["profiles"].to<JsonArray>();
    for (int i=0;i<profiles.count;i++) {
        JsonObject p=list.add<JsonObject>();
        p["ssid"]=profiles.items[i].ssid;
        p["server"]=profiles.items[i].server;
    }
    doc["proof"]=experimental::crypto::SHA256::hmac("hello:"+challenge,ControlKey,32,32);
#endif
    String json;
    serializeJson(doc,json);
    socketClient.sendTXT(json);
}
#ifdef TINYSCREEN_PRIVATE
void configure(uint8_t *p,size_t len) {
    if (len<=29 || len>3072 || !challenge.length()) return;
    if (!experimental::crypto::ChaCha20Poly1305::decrypt(p+29,len-29,ControlKey,nullptr,0,
            p+1,p+13,challenge.c_str(),challenge.length())) return;
    JsonDocument doc;
    if (deserializeJson(doc,p+29,len-29)) return;
    JsonArrayConst list=doc["profiles"];
    if (!list.size() || list.size()>5) return;
    Profiles data{};
    for (JsonObjectConst row:list) {
        String name=row["ssid"] | "";
        int old=findSSID(name);
        String key=row["key"] | "";
        if (!key.length() && old>=0) key=profiles.items[old].key;
        String host=normalizeAddress(row["server"] | "");
        if (!host.length() || !name.length() || name.length()>32 || key.length()>64) return;
        Network &item=data.items[data.count++];
        name.toCharArray(item.ssid,sizeof item.ssid);
        key.toCharArray(item.key,sizeof item.key);
        host.toCharArray(item.server,sizeof item.server);
    }
    bool ok=persistProfiles(data);
    JsonDocument ack;
    ack["type"]="saved";
    ack["id"]=doc["id"];
    ack["ok"]=ok;
    String json;
    serializeJson(ack,json);
    socketClient.sendTXT(json);
    if (ok) {
        profiles=data;
        challenge="";
        restartAt=millis()+1000;
    }
}
#endif
struct PixelWriter {
    int y;
    unsigned pos=0;
    void run(const uint8_t *p) {
        uint16_t color=p[1] | (p[2]<<8);
        for (int j=0;j<p[0];j++) {
            pixels[pos++]=color;
            if (pos==Strip*240) {
                lcd.pushImage(0,y,240,Strip,pixels);
                y+=Strip;
                pos=0;
                yield();
            }
        }
    }
};

void paint(int top,int end,int scroll,int x=0,int width=240);

void pulseText(bool header,int scroll) {
    if(themeCanvas)return;
    int y=header?14:208,x=header?182:15,w=header?46:213;
    lcd.startWrite();
    lcd.setAddrWindow(x,y,w,16);
    for(int j=0;j<16;j++){
        view.pulseRow(pixels,y+j,scroll,player.sample.ink);
        lcd.pushPixels(pixels+x,w);
    }
    lcd.endWrite();
}

void pulseDraw(uint32_t now) {
    uint32_t start=micros();
    player.draw(lcd,pixels,now);
    player.drawUs=micros()-start;
}

void drawRegions(const uint8_t *p,size_t len) {
    unsigned area=0;
    lcd.startWrite();
    screen::regions(p,len,pixels,[&](unsigned x,unsigned y,unsigned w,unsigned h,unsigned row) {
        if (!row) {
            lcd.setAddrWindow(x,y,w,h);
            area+=w*h;
        }
        lcd.pushPixels(pixels,w);
        if (row%32==31) yield();
    });
    lcd.endWrite();
    if (p[1]==screen::Delta) patchPixels=area;
}

// Runs only after the previous page has faded. Local pages refer to the latest
// task state; streamed pages have already arrived and passed validation.
void drawPage(const uint8_t *data,size_t length) {
    uint32_t now=millis();
    if (!data) {
        paint(0,240,0);
        if (player.sample.mode==pulse::Work) pulseDraw(now);
    } else if (data[0]==0x46) {
        PixelWriter writer{0};
        decodePage(data+1,length-1,[&](const uint8_t *p){ writer.run(p); });
    } else {
        if (data[1]==screen::Hero) {
            paint(0,38,0);
            paint(190,240,0);
        }
        drawRegions(data,length);
        if(player.sample.mode!=pulse::Off){
            pulseDraw(millis());
            if(view.state!=screen::Idle) {
                pulseText(true,0);
                pulseText(false,0);
            }
        }
    }
    lastFrame=millis();
    ++frameCount;
}

// Only keep owned bytes between loop iterations. WebSocket payloads expire
// when the receive callback returns.
struct Playback {
    std::unique_ptr<uint8_t[]> pages;
    std::unique_ptr<scenes::Mask> before,after;
    scenes::Kind kind=scenes::None;
    uint32_t start=0,last=0;
    size_t pagesSize=0;
    unsigned frames=0,worst=0,wait=0;
    bool textChanged=false;
    float progress=0;
    void clear(){pages.reset();before.reset();after.reset();kind=scenes::None;}
} scene;

void finishScene(bool interrupted){
    sceneFrames=scene.frames;
    sceneMs=millis()-scene.start;
    ++sceneCount;
    unsigned kind=scene.kind;
    scene.clear();
    // Restore full color for the moving labels. Keep the quota ring and
    // refine its edge coverage over the next six live frames.
    player.shown=player.tick=player.arrowPhase=-1;
    player.refine=0;
    player.rolling=true;
    if(scene.textChanged && view.state!=screen::Idle){
        pulseText(true,0);
        pulseText(false,lastScroll);
    }
    player.last=millis()-33;
    lastFrame=millis();
    ++frameCount;
    char report[196];
    snprintf(report,sizeof report,
        "{\"type\":\"sceneStats\",\"kind\":%u,\"frames\":%u,\"ms\":%u,\"maxGap\":%u,\"startMs\":%u,\"cut\":%d,\"heap\":%u}",
        kind,sceneFrames,sceneMs,scene.worst,scene.wait,int(interrupted),ESP.getFreeHeap());
    Serial.println(report);
    if(socketClient.isConnected())socketClient.sendTXT(report);
}

void stepScene(bool finish=false){
    if(!scene.pages)return;
    const uint32_t now=millis(),elapsed=now-scene.start;
    if(!finish && scene.frames && now-scene.last<32)return;
    if(!scene.frames)scene.wait=now-pictureAt;
    const auto k=scene.kind;
    if(k==scenes::DotMove){
        const unsigned duration=(view.state==screen::Approval || view.state==screen::Error)?320:520;
        const auto p=scene.pages.get();
        if(finish || elapsed+16>=duration){
            const unsigned offset=screen::dotTarget(p,scene.pagesSize);
            drawRegions(p+offset,scene.pagesSize-offset);
            finishScene(finish);
        }else{
            screen::dotMotion(lcd,pixels,p,(elapsed+16.f)/duration,[](){yield();});
            if(scene.frames)scene.worst=std::max(scene.worst,unsigned(now-scene.last));
            scene.last=now;
            ++scene.frames;
        }
        return;
    }
    if(k==scenes::RetroFade || k==scenes::TerminalFade){
        const unsigned duration=(view.state==screen::Approval || view.state==screen::Error)?240:360;
        const unsigned t=finish?duration:std::min(duration,unsigned(elapsed)+16);
        const bool incoming=2*t>=duration;
        const unsigned distance=incoming?2*t-duration:duration-2*t;
        const unsigned gain=unsigned(32*scenes::smooth(float(distance)/duration)+.5f);
        auto pair=scene.pages.get();
        const size_t split=3+pair[1]+256u*pair[2];
        screen::themeFade(lcd,pixels,pair+(incoming?split:3),incoming?scene.pagesSize-split:split-3,
                          k==scenes::TerminalFade,gain,[](){yield();});
        if(scene.frames)scene.worst=std::max(scene.worst,unsigned(now-scene.last));
        scene.last=now;
        ++scene.frames;
        if(t==duration)finishScene(finish);
        return;
    }
    // The display already contains the starting pose. Sample at the
    // middle of the outgoing scan instead of retransmitting that pose.
    const float p=finish?1.f:pulse::clamp((elapsed+16.f)/scenes::duration(k));
    const scenes::Frame prior(k,scene.progress),frame(k,p);
    const bool refresh=k==scenes::Rise ||
        (k==scenes::Push && elapsed/250!=(scene.last-scene.start)/250) ||
        (k==scenes::Finish && p>=.39f);
    if(!scene.frames || refresh){
        if(k==scenes::Finish)player.started=scene.start+std::min(elapsed,278u);
        scene.after->capture(player,view,0,pixels,now);
        if(scene.after->overflow){
            auto page=scene.pages.get();
            drawPage(page+3+page[1]+256u*page[2],scene.pagesSize-3-page[1]-256u*page[2]);
            finishScene(true);
            return;
        }
    }
    int gain=0;
    if((k==scenes::Push && frame.travel<222) || (k==scenes::Finish && frame.fold>2)){
        const auto mode=player.sample.mode;
        player.sample.mode=pulse::Work;
        float age=(now-waveStart)*.001f;
        float compact=waveCompact*(1-scenes::smooth(elapsed/230.f));
        player.effect(fmodf(age,600.f),age,compact);
        player.sample.mode=mode;
        gain=int(32*scenes::smooth((compact-.45f)/.55f));
    }
    const auto page=scene.pages.get();
    scenes::render(lcd,pixels,page+3,page+3+page[1]+256u*page[2],
        *scene.before,*scene.after,frame,now,[]{yield();},&player.band,&prior,gain);
    if(scene.frames)scene.worst=std::max(scene.worst,unsigned(now-scene.last));
    scene.progress=p;
    scene.last=now;
    ++scene.frames;
    if(p>=1)finishScene(finish);
}

bool startScene(const uint8_t *data,size_t length){
    const bool staged=data==slideCache.bytes.get();
    if(transition==scenes::RetroFade || transition==scenes::TerminalFade || transition==scenes::DotMove){
        if(!staged)return false;
    }else{
        if(!previousMask || previousMask->overflow)return false;
        if(ESP.getFreeHeap()<sizeof(scenes::Mask)+5000+(staged?0:length))return false;
        scene.after.reset(new(std::nothrow) scenes::Mask);
        if(!scene.after)return false;
    }
    if(staged)scene.pages=std::move(slideCache.bytes);
    else {
        scene.pages.reset(new(std::nothrow) uint8_t[length]);
        if(!scene.pages){scene.clear();return false;}
        memcpy(scene.pages.get(),data,length);
    }
    scene.pagesSize=length;
    scene.before=std::move(previousMask);
    scene.kind=transition;
    scene.start=millis();
    scene.last=scene.start;
    scene.textChanged=false;
    scene.frames=scene.worst=0;
    scene.progress=0;
    const bool moving=transition==scenes::Finish || transition==scenes::Rise || transition==scenes::Push;
    player.started=scene.start-(moving?0:800);
    player.first=false;
    player.changed=scene.start-400;
    player.rateAt=scene.start;
    player.frames=0;
    return true;
}

void receivePage(const uint8_t *data,size_t length) {
    if (!canvas || !length || length>15*1024) return;
    if(data[0]==0x45){
        if(!waitingPicture || !themeCanvas)return;
        unsigned offset=screen::dotTarget(data,length);
        if(!offset)return;
        if(!screen::validRegions(data+offset,length-offset) || data[offset+1]!=screen::Page)return;
        if(transition==scenes::DotMove && startScene(data,length)){
            waitingPicture=false;
            return;
        }
        data+=offset;length-=offset;
    }
    if(data[0]==0x53){
        if(transition==scenes::DotMove)return;
        if(length<3 || !waitingPicture || player.sample.mode==pulse::Off)return;
        unsigned n=data[1]+256u*data[2];
        if(n+3>=length)return;
        const uint8_t *prev=data+3,*next=prev+n;
        if(!screen::validRegions(prev,n) || prev[1]!=screen::Page ||
           !screen::validRegions(next,length-3-n) || next[1]!=screen::Page)return;
        stopFade();
        const bool played=startScene(data,length);
        previousMask.reset();
        if(played){waitingPicture=false;return;}
        data=next;length-=3+n;
    }
    const bool idle=view.state==screen::Idle || player.sample.mode!=pulse::Off;
    if (data[0]==0x46) {
        if (!idle || !decodePage(data+1,length-1,[](const uint8_t *){})) return;
    } else {
        if (!screen::validRegions(data,length)) return;
        if (data[1]==screen::Delta) {
            stepScene(true);
            if (!idle || waitingPicture) return;
            fade.tick(millis(),backlight,drawPage,millis,true);
            const uint32_t begin=micros();
            drawRegions(data,length);
            patchUs=micros()-begin;
            ++patches;
            return;
        }
        if (idle!=(data[1]==screen::Page)) return;
    }
    waitingPicture=false;
    if(themeCanvas && data[0]==0x52 && data[1]==screen::Page){
        stopFade();
        drawPage(data,length);
        return;
    }
    if (!fade.start(millis(),data,length)) {
        backlight(1024);
        drawPage(data,length);
    }
}

void receiveStrip(const uint8_t *p,size_t len) {
    if (!canvas || len<6 || len%3 || len>5763 || !p[2] || p[2]>8) return;
    int y=p[1], end=y+p[2];
    if (end>240 || (view.state!=screen::Idle && (y<38 || end>190))) return;
    unsigned total=0;
    for (size_t i=3;i<len;i+=3) total+=p[i];
    if (total!=240u*p[2]) return;
    fade.tick(millis(),backlight,drawPage,millis,true);
    PixelWriter writer{y};
    for (size_t i=3;i<len;i+=3) writer.run(p+i);
    if (writer.pos) lcd.pushImage(0,writer.y,240,writer.pos/240,pixels);
    if (end==240 || (view.state!=screen::Idle && end==190)) ++frameCount;
}

void messageHeader() {
    lcd.fillScreen(TFT_BLACK);
    lcd.setTextColor(0x4ed6,TFT_BLACK);
    lcd.drawString("TINYSCREEN",16,18,2);
    lcd.setTextColor(TFT_WHITE,TFT_BLACK);
}

void showMessage(const String &title, const String &a, const String &b, const String &c) {
    offlinePage=false;
    needsStatusPage=true;
    scene.clear();slideCache.clear();previousMask.reset();
    // Boot and Wi-Fi setup also run outside the normal animation loop.
    static bool boot=true;
    waitingPicture=false;
    player.sample.mode=pulse::Off;
    awaitingPushSince=0;
    fade.start(millis());
    auto draw=[&](const uint8_t *,size_t) {
        messageHeader();
        lcd.setTextSize(lcd.textWidth(title,2)<=104 ? 2 : 1);
        lcd.drawString(title,16,57,2);
        lcd.setTextSize(1);
        lcd.drawString(a, 16, 108, 2);
        lcd.drawString(b, 16, 137, 2);
        lcd.drawString(c, 16, 181, 2);
    };
    while (fade.active()) {
        fade.tick(millis(),backlight,draw,millis,boot);
        delay(2);
    }
    boot=false;
}

struct ClockWeather {
    char city[129]="Dalian";
    char updated[6]="--:--";
    float lat=38.914f,lon=121.615f;
    bool enabled=false,valid=false,dirty=true;
    int temp=0,code=0;
    uint32_t sampled=0,retry=0;

    void set(int t,int c,uint32_t at) {
        if(t < -100 || t>70 || c<0 || c>99) return;
        temp=t; code=c; sampled=at; valid=dirty=true;
        strcpy(updated,"--:--");
    }
    void configure(JsonVariantConst w,uint32_t now) {
        if(w.isNull()) return;
        enabled=w.is<JsonObjectConst>();
        if(!enabled) {valid=false;return;}
        float a=w["lat"]|1000.f,b=w["lon"]|1000.f;
        if(fabs(a)>90 || fabs(b)>180) {enabled=valid=false;return;}
        if(lat!=a || lon!=b) {valid=false;retry=0;}
        lat=a;lon=b;
        const char *name=w["city"]|"";
        if(*name)strlcpy(city,name,sizeof city);
        else if(fabs(lat-38.914f)<0.001f && fabs(lon-121.615f)<0.001f)strcpy(city,"Dalian");
        else snprintf(city,sizeof city,"%.2f, %.2f",lat,lon);
        unsigned age=w["age"]|3600u;
        if(age<3600 && (!valid || now-sampled>=age*1000))
            set(w["temp"]|999,w["code"]|-1,now-age*1000);
    }
    void fetch(uint32_t now) {
        if(!enabled || !WiFi.isConnected() || (retry && int32_t(now-retry)<0) ||
           time(nullptr)<1700000000) return;
        retry=now+300000;
        BearSSL::X509List root(weatherRoot);
        BearSSL::WiFiClientSecure client;
        client.setTrustAnchors(&root);
        client.setBufferSizes(8192,512);
        client.setTimeout(5000);
        HTTPClient http;
        http.setTimeout(5000);
        String url=String("https://api.open-meteo.com/v1/forecast?latitude=")+String(lat,4)+
                   "&longitude="+String(lon,4)+"&current=temperature_2m,weather_code";
        if(!http.begin(client,url)) return;
        weatherHttp=http.GET();
        if(weatherHttp==200 && http.getSize()<=2048) {
            JsonDocument doc;
            if(!deserializeJson(doc,http.getString(),DeserializationOption::NestingLimit(3))) {
                JsonObjectConst c=doc["current"];
                if(c["temperature_2m"].is<float>() && c["weather_code"].is<int>()) {
                    set(lroundf(c["temperature_2m"].as<float>()),c["weather_code"].as<int>(),millis());
                    retry=millis()+900000;
                    fetchedWeather=true;
                }
            }
        }
        http.end();
    }
    void draw(uint32_t now) {
        if(valid && now-sampled>=3600000) {valid=false;dirty=true;}
        if(valid && localClock.synced && updated[0]=='-')dirty=true;
        if(!dirty) return;
        dirty=false;
        shownWeather=valid;
        lcd.fillRect(16,108,208,46,TFT_BLACK);
        if(!valid) return;
        const char *sky=code==0?"Clear":code<3?"Partly cloudy":code==3?"Cloudy":
            code<=48?"Fog":code>=95?"Storm":(code>=71 && code<=77)||code>=85?"Snow":"Rain";
        lcd.setTextColor(TFT_WHITE,TFT_BLACK);
        lcd.drawString(String(sky)+"  "+String(temp)+" C",16,108,2);
        if(updated[0]=='-')localClock.sampledAt(now,sampled,updated);
        // Reuse the UTF-8 ticker glyphs while offline. Reconnection reloads the task.
        view.setTask(city);
        lcd.startWrite();
        lcd.setAddrWindow(16,137,105,16);
        for(int j=0;j<16;j++){
            view.pulseRow(pixels,208+j,0,TFT_WHITE);
            lcd.pushPixels(pixels+15,105);
        }
        lcd.endWrite();
        lcd.drawRightString(String(updated),224,137,2);
        lcd.drawRightString("open-meteo.com",224,125,1);
    }
} clockWeather;

void drawOfflineClock(uint32_t now) {
    static char previous[6];
    char label[6];
    time_t utc=time(nullptr);
    usedNtp=utc>=1700000000;
    if(usedNtp) {
        localClock.base=(utc+8*3600)%86400;
        localClock.at=now;
        localClock.synced=true;
    }
    localClock.read(now,label);
    if (!offlinePage) {
        offlineAfterMs=now-lastGood;
        fetchedWeather=false;
        online=false;
        version="";
        if (socketReady) socketClient.disconnect();
        socketReady=false;
        lastPush=awaitingPushSince=0;
        scene.clear();
        slideCache.clear();
        previousMask.reset();
        waitingPicture=canvas=false;
        player.sample.mode=pulse::Off;
        stopFade();
        messageHeader();
        lcd.fillCircle(220,26,4,TFT_RED);
        clockWeather.dirty=true;
        needsStatusPage=true;
        offlinePage=true;
    } else if (!strcmp(previous,label)) {
        clockWeather.draw(now);
        return;
    }
    clockWeather.draw(now);
    memcpy(previous,label,sizeof label);
    lcd.setTextColor(TFT_WHITE,TFT_BLACK);
    lcd.fillRect(16,57,104,32,TFT_BLACK);
    lcd.setTextSize(2);
    lcd.drawString(label,16,57,2);
    lcd.setTextSize(1);
}

void portal() {
    brightness=100;
    if (socketReady) socketClient.disconnect();
    socketReady = false;
    online = false;
    String name = "TinyScreen-" + String(ESP.getChipId(), HEX);
    char password[11];
    snprintf(password, sizeof password, "%010lu", (unsigned long)ESP.random());
    address.setValue(endpoint.c_str(), AddressSize-1);
    viewerField.setValue("",24);
    if (offlinePage && !forceSetup) {
        lcd.setTextColor(TFT_WHITE,TFT_BLACK);
        lcd.drawString(name,16,174,2);
        lcd.drawString(String("Key: ")+password,16,194,2);
        lcd.drawString("http://192.168.4.1",16,214,2);
    } else showMessage("Wi-Fi setup", name, String("Key: ") + password, "http://192.168.4.1");
    wm.startConfigPortal(name.c_str(), password);
    Serial.printf("Setup AP: %s at %s\n", name.c_str(), WiFi.softAPIP().toString().c_str());
    nextWifiRetry = millis() + 15000;
}

void paint(int top,int end,int scroll,int x,int width) {
    lcd.startWrite();
    lcd.setAddrWindow(x,top,width,end-top);
    for (int y=top;y<end;++y) {
        view.row(pixels,y,scroll);
        lcd.pushPixels(pixels+x,width);
        if ((y-top)%24==23) yield();
    }
    lcd.endWrite();
}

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

void paintTicker(int scroll) {
    if (view.state==screen::Working)
        paint(208,224,scroll,15,213);
    else if (view.state==screen::Idle)
        paint(202,218,scroll,41,171);
    else paint(207,223,scroll,16,168);
}

void animate(uint32_t now) {
    if (waitingPicture || fade.pending()) return;
    if (player.sample.mode!=pulse::Off) {
        if(now-player.last>=33) pulseDraw(now);
        if(view.state!=screen::Idle && now-lastFrame>=50) {
            lastFrame=now;
            if(updateClock(now)) pulseText(true,0);
            int scroll=view.offset(now-taskSince);
            if(scroll!=lastScroll) pulseText(false,scroll);
            lastScroll=scroll;
        }
        return;
    }
    if(canvas && view.state==screen::Idle) return;
    if (now-lastFrame>=50) {
        lastFrame=now;
        if (updateClock(now)) paint(14,32,0,175,50);
        int scroll=view.offset(now-taskSince);
        if (scroll!=lastScroll) {
            paintTicker(scroll);
            lastScroll=scroll;
        }
    }
}

bool acceptStatus(JsonObjectConst status, const String &clock, const String &token) {
    const char *state = status["state"] | "";
    screen::State next;
    if (!strcmp(state,"idle")) next = screen::Idle;
    else if (!strcmp(state,"working")) next = screen::Working;
    else if (!strcmp(state,"your_turn"))
        next = status["reason"] == "approval" ? screen::Approval : screen::Done;
    else if (!strcmp(state,"error")) next = screen::Error;
    else return false;

    bool anti = status["agent"] == "antigravity";
    bool streaming = status["canvas"] | false;
    JsonObjectConst motion=status["motion"];
    int mode=motion["mode"]|0;
    if (!streaming || mode<1 || mode>pulse::Quiet) mode=0;
    const bool localWork=!streaming && next==screen::Working;
    if(localWork) mode=pulse::Work;
    const bool themed=mode==pulse::Quiet && motion["theme"]==true;
    previousMask.reset();
    transition=scenes::kind(player.sample.mode,static_cast<pulse::Mode>(mode));
    const bool cached=slideCache.ready(status["slideId"]|0u);
    if(themed && themeCanvas && cached && !needsStatusPage && online && !fade.pending()){
        if(motion["fade"]==1)transition=scenes::RetroFade;
        if(motion["fade"]==2)transition=scenes::TerminalFade;
        if(motion["dots"]==true)transition=scenes::DotMove;
    }
    themeCanvas=themed;
    if(!cached && (status["picture"]==true || next!=screen::Idle))slideCache.clear();
    // The outgoing info strip fades with the moving wave. Never delay
    // acceptance of a prompt or a completion to play a separate exit.
    if(status["scene"]==true && status["picture"]==true && transition!=scenes::None &&
       !waitingPicture && !fade.pending() && online &&
       ESP.getFreeHeap()>sizeof(scenes::Mask)+(cached?sizeof(scenes::Mask)+5100:18000)){
        previousMask.reset(new(std::nothrow) scenes::Mask);
        waveStart=player.started;
        waveCompact=player.sample.mode==pulse::Work?player.info.amount(millis()):0;
        if(previousMask)previousMask->capture(player,view,lastScroll,pixels,millis());
    }
    if (status["brightness"].is<int>()) brightness=constrain(status["brightness"].as<int>(),5,100);
    const uint32_t started=uint32_t(status["startedAt"].as<uint64_t>());
    bool redraw = needsStatusPage || canvas != streaming || !online || view.state != next || view.anti != anti || player.sample.mode!=mode ||
                  (next!=screen::Idle && started!=sessionStart);
    sessionStart=started;
    canvas=streaming;
    bool changed = redraw || !token.length() || token != version;
    bool tick = next == screen::Idle && clock.length() == 5 && clock[2]==':' && clock != view.clock;
    if (tick) {
        for (int i=0; i<5; ++i) if (i!=2 && !isDigit(clock[i])) return false;
        clock.toCharArray(view.clock, sizeof view.clock);
    }
    needsStatusPage=false;
    view.state = next;
    view.anti = anti;
    version = token;
    uint32_t now = millis();
    timerBase = now;
    timerSeconds = status["elapsed"] | 0u;
    tick = updateClock(now) || tick;
    unsigned count = std::min(99u, status["count"] | 0u);
    if (count > 1) snprintf(view.position,sizeof view.position,"%u/%u",
                            std::min(count,status["index"] | 1u), count);
    else view.position[0] = 0;
    if (changed) {
        Serial.printf("Status: %s%s\n", state, next == screen::Done ? "/done" :
                      next == screen::Approval ? "/approval" : "");
        const char *task = status["task"] | "";
        if (!*task) {
            switch (next) {
                case screen::Idle: task = "WAITING FOR AGENT"; break;
                case screen::Working: task = "正在处理任务..."; break;
                case screen::Approval: task = "等待确认"; break;
                case screen::Done: task = "任务已完成"; break;
                case screen::Error: task = "请检查终端日志"; break;
            }
        }
        view.setTask(task);
        taskSince = now;
        lastScroll = 0;
    }
    if(mode){
        pulse::Sample sample;
        sample.mode=static_cast<pulse::Mode>(mode);
        sample.ink=pulse::color(motion["ink"]|0xffffffu);
        sample.pct=constrain(motion["pct"]|0,0,100);
        sample.sec=constrain(motion["sec"]|0,0,59);
        sample.weather=motion["weather"]|0;
        sample.dot=constrain(motion["dot"]|0,0,225);
        strlcpy(sample.rates[0],motion["down"]|"",sizeof sample.rates[0]);
        strlcpy(sample.rates[1],motion["up"]|"",sizeof sample.rates[1]);
        JsonArrayConst bars=motion["bars"];
        int x=42-std::min(42,int(bars.size()));
        for(JsonVariantConst v:bars) {
            if(x>=42) break;
            sample.bars[x++]=constrain(v.as<int>(),0,41);
        }
        if(localWork) {
            sample.ink=pulse::color(anti?0x20e8b0:0xa8b8ff);
            sample.dot=164;
        }
        player.update(sample,now,localWork?redraw:status["picture"]==true);
    } else player.sample.mode=pulse::Off;
    if (streaming && status["picture"]==true) {
        // Keep the previous image intact until the paired frame is complete.
        if (fade.pending()) stopFade();
        waitingPicture=true;
        return true;
    }
    if (waitingPicture && !streaming) redraw=true;
    waitingPicture=false;
    if(localWork && redraw) {
        fade.start(now);
        return true;
    }
    if(mode){
        if(scene.pages && (changed || tick))scene.textChanged=true;
        if(next!=screen::Idle && !fade.pending() && !scene.pages){
            if(changed) pulseText(false,0);
            if(tick) pulseText(true,0);
        }
        return true;
    }
    if (canvas && next==screen::Idle) return true;
    if (redraw) {
        if (canvas) {
            // Legacy servers stream the task center as independent strips.
            stopFade();
            paint(0,38,0);
            paint(190,240,0);
        } else fade.start(now);
    } else if (!fade.pending()) {
        if (changed) paintTicker(0);
        if (tick || changed) paint(14,32,0,130,95);
    }
    return true;
}

#ifdef TINYSCREEN_PRIVATE
uint32_t otaSize,otaOffset,otaLast;
void otaReply(bool ok) {
    String ack=String("{\"type\":\"ota\",\"offset\":")+(ok?int(otaOffset):-1)+"}";
    socketClient.sendTXT(ack);
    if(!ok || otaOffset==otaSize){
        challenge="";
        lcd.drawString(ok?"Restarting...":"Failed. Restarting...",16,181,2);
        restartAt=millis()+800;
    }
}

// Authenticated header (size + MD5), then strictly ordered offset + data.
void receiveOta(uint8_t *p,size_t len) {
    if(restartAt || !challenge.length() || len<=33 || len>33+4096) return;
    String aad="ota:"+challenge;
    if(!experimental::crypto::ChaCha20Poly1305::decrypt(p+29,len-29,ControlKey,nullptr,0,
            p+1,p+13,aad.c_str(),aad.length())) return;
    uint32_t value;
    memcpy(&value,p+29,4);
    otaLast=millis();
    if(!otaSize){
        if(len!=65 || value<4120 || value>0x100000) return;
        previousMask.reset();
        showMessage("Wi-Fi update","Keep power on","","");
        char md5[33]={};
        memcpy(md5,p+33,32);
        otaSize=value;
        return otaReply(Update.begin(value,U_FLASH) && Update.setMD5(md5));
    }
    size_t n=len-33;
    if(value!=otaOffset || n>otaSize-otaOffset || Update.write(p+33,n)!=n)
        return otaReply(false);
    otaOffset+=n;
    int percent=otaOffset*100/otaSize;
    lcd.fillRect(16,143,percent*2,8,0x4ed6);
    lcd.drawString(String(percent)+"%  ",16,156,2);
    otaReply(otaOffset!=otaSize || Update.end());
}
#endif

void beginPush() {
    int sep = endpoint.indexOf(':');
    socketClient.begin(endpoint.substring(0,sep), endpoint.substring(sep+1).toInt(), "/mg01", "");
    socketClient.setExtraHeaders((String("X-TinyScreen-View: ")+viewer).c_str());
    socketClient.setReconnectInterval(1200);
    socketClient.enableHeartbeat(12000,4000,2);
    socketClient.onEvent([](WStype_t type, uint8_t *payload, size_t length) {
#ifdef TINYSCREEN_PRIVATE
        if(type==WStype_BIN && length && payload[0]==0x55) return receiveOta(payload,length);
        if(otaSize){
            if(type==WStype_DISCONNECTED && !restartAt) restartAt=millis()+500;
            return;
        }
#endif
        if (type==WStype_CONNECTED) { hello(); return; }
        if (type==WStype_DISCONNECTED) { scene.clear();slideCache.clear();previousMask.reset();waitingPicture=false;lastPush=0;return; }
        if (type==WStype_BIN && length) {
            if(payload[0]==0x50 || payload[0]==0x51){
                if(payload[0]==0x51 && length>=7 && !payload[5] && !payload[6])stepScene(true);
                slideCache.append(payload,length);
            }
            else if (payload[0]==0x49 && player.sample.mode==pulse::Work && view.state==screen::Working)
                player.info.receive(payload,length,millis());
            else if (payload[0]==0x54) receiveStrip(payload,length);
            else if (payload[0]==0x46 || payload[0]==0x52 || payload[0]==0x53) receivePage(payload,length);
#ifdef TINYSCREEN_PRIVATE
            else if (payload[0]==0x4e) configure(payload,length);
#endif
            return;
        }
        if (type != WStype_TEXT || length > 4096) return;
        JsonDocument doc;
        if (deserializeJson(doc,payload,length,DeserializationOption::NestingLimit(6))) return;
        if (doc["type"] != "status") return;
        JsonObjectConst data = doc["data"];
        // A generic greeting precedes the response to hello. Only negotiated
        // statuses carry canvas, including explicit legacy fallback (false).
        if(!data["canvas"].is<bool>())return;
        const unsigned slideId=data["slideId"]|0u;
        if(slideId && !slideCache.ready(slideId)){
            slideCache.clear();
            socketClient.sendTXT("{\"type\":\"stageMiss\"}");
            return;
        }
        if(data["picture"]==true){
            stepScene(true);
            pictureAt=millis();
        }
        if (acceptStatus(data,doc["clock"] | "",data["version"] | "")) {
            localClock.sync(doc["clock"] | "",doc["clockSecond"] | -1,millis());
            clockWeather.configure(doc["clockWeather"],millis());
            if(slideId && slideCache.ready(slideId)){
                doc.clear();
                Serial.printf("Staged page %u bytes=%u\n",slideId,slideCache.size);
                receivePage(slideCache.bytes.get(),slideCache.size);
                slideCache.clear();
            }
            lastPush = lastGood = millis();
            awaitingPushSince=0;
            online = true;
        }
    });
    socketReady = true;
}

bool request(bool clear = false) {
    WiFiClient client;
    HTTPClient http;
    if (!http.begin(client, "http://" + endpoint + (clear ? "/api/reset" : "/api/status"))) return false;
    http.addHeader("X-TinyScreen-View",viewer);
    http.setTimeout(1400);
    http.setReuse(false);
    if (clear) {
        http.addHeader("X-TinyScreen-Version",version);
        int code = http.POST("");
        http.end();
        return code == 200;
    }
    const char *headers[] = {"X-TinyScreen-Clock", "X-TinyScreen-Version"};
    http.collectHeaders(headers,2);
    int code = http.GET();
    bool ok = false;
    if (code == 200 && http.getSize() > 0 && http.getSize() <= 4096) {
        JsonDocument doc;
        auto err = deserializeJson(doc, http.getStream(), DeserializationOption::NestingLimit(4));
        if (!err && doc["ok"] == true && doc["status"].is<JsonObject>()) {
            String token = http.header(headers[1]);
            if (!token.length()) token = doc["status"]["updatedAt"].as<String>();
            // HTTP proves reachability first. Give the negotiated page time
            // to arrive before using the basic UI on a sustained WS outage.
            if(!awaitingPushSince)awaitingPushSince=millis();
            localClock.sync(http.header(headers[0]).c_str(),doc["clockSecond"] | -1,millis());
            clockWeather.configure(doc["clockWeather"],millis());
            ok = millis()-awaitingPushSince<3200 ||
                acceptStatus(doc["status"], http.header(headers[0]), token);
        }
    }
    http.end();
    return ok;
}

void handleSerial() {
    while (Serial.available()) {
        char c = Serial.read();
        if (c == '\r' || c == '\n') {
            if (serialLine == "setup" && !wm.getConfigPortalActive()) {
                forceSetup = true;
                portal();
            } else if (serialLine == "info") {
                Serial.printf("TinyScreen MG01 | AP=%d WiFi=%d server=%d ws=%d heap=%u profiles=%d light=%d frames=%u fades=%u darkMs=%u patches=%u patchUs=%u patchPx=%u mode=%d fps=%u drawUs=%u scenes=%u steps=%u sceneMs=%u\n",
                              wm.getConfigPortalActive(), WiFi.isConnected(), online,
                              socketReady && socketClient.isConnected(), ESP.getFreeHeap(),profiles.count,brightness,frameCount,
                              fade.completed,fade.darkMs,patches,patchUs,patchPixels,player.sample.mode,player.fps,player.drawUs,sceneCount,sceneFrames,sceneMs);
            } else if (serialLine == "clear" && online && view.state >= screen::Approval) {
                Serial.println(request(true) ? F("Cleared") : F("Alert changed or server offline"));
                nextPoll = millis();
            }
            serialLine = "";
        } else if (serialLine.length()<16) serialLine += c;
    }
}
}

void setup() {
    Serial.begin(115200);
    Serial.println(F("\nTinyScreen MG01 " TINYSCREEN_VERSION));
    lcd.init();
    lcd.setRotation(0);
    lcd.setSwapBytes(true);
    Serial.printf("ST7789 init: %dx%d\n", lcd.width(), lcd.height());
    analogWriteRange(1023);
    analogWriteFreq(8000);
    backlight(0);
    EEPROM.begin(1024);
    EEPROM.get(AccessOffset,viewer);
    viewer[24]=0;
    if(strspn(viewer,"0123456789abcdef")!=24) viewer[0]=0;
    char buf[AddressSize] = {};
    EEPROM.get(0,buf);
    buf[AddressSize-1] = 0;
    endpoint = normalizeAddress(buf);
    EEPROM.get(64,profiles);
    WiFi.mode(WIFI_STA);
    WiFi.setSleepMode(WIFI_NONE_SLEEP);
    configTime("CST-8","ntp.aliyun.com","ntp.tencent.com","pool.ntp.org");
    if (profiles.magic!=ProfileMagic || profiles.count<1 || profiles.count>5 ||
        checksum(profiles)!=profiles.checksum) {
        profiles={};
        String name=WiFi.SSID(),pass=WiFi.psk();
        if (name.length() && endpoint.length()) {
            profiles.count=1;
            auto &item=profiles.items[0];
            name.toCharArray(item.ssid,sizeof item.ssid);
            pass.toCharArray(item.key,sizeof item.key);
            endpoint.toCharArray(item.server,sizeof item.server);
        } else endpoint="";
    } else endpoint=profiles.items[0].server;
    wm.setDebugOutput(false);
    wm.setTitle("TinyScreen");
    wm.setConfigPortalBlocking(false);
    wm.setShowInfoUpdate(false);
    wm.setShowInfoErase(false);
    wm.setSaveConnectTimeout(15);
    wm.addParameter(&address);
    wm.addParameter(&viewerField);
    wm.setSaveConfigCallback([](){ saved = true; });
    WiFi.setAutoReconnect(true);
    lastGood = millis();
    if (!endpoint.length() || !viewer[0]) portal();
    else {
        showMessage("Connecting",endpoint,"Joining Wi-Fi...","USB: setup / clear");
        joinNetwork();
    }
}

void loop() {
    if (restartAt && int32_t(millis()-restartAt)>=0) ESP.restart();
#ifdef TINYSCREEN_PRIVATE
    if(otaSize){
        if(!restartAt && (!WiFi.isConnected() || millis()-otaLast>15000)) ESP.restart();
        socketClient.loop();
        delay(1);
        return;
    }
#endif
    handleSerial();
    if (!wm.getConfigPortalActive() && !WiFi.isConnected() &&
        int32_t(millis()-nextWifiRetry)>=0) rotateNetwork();
    if (wm.getConfigPortalActive()) {
        wm.process();
        if (!wm.getConfigPortalActive()) forceSetup = false;
        // WiFiManager disables the station when it starts a portal during a
        // Wi-Fi outage. Rejoin the saved network once the router returns.
        if (!saved && !forceSetup && endpoint.length() && !WiFi.isConnected() &&
            !WiFi.softAPgetStationNum() && int32_t(millis()-nextWifiRetry) >= 0) {
            rotateNetwork();
        }
    }
    if (saved) {
        saved = false;
        forceSetup = false;
        String parsed = normalizeAddress(address.getValue());
        if (!parsed.length()) {
            showMessage("Invalid address","Enter PC IPv4:port","Example: 192.168.1.10:8765","Retrying setup...");
            delay(2500);
            portal();
            return;
        }
        const char *code=viewerField.getValue();
        if (*code && strlen(code)==24 && strspn(code,"0123456789abcdef")==24) {
            memcpy(viewer,code,25);
            EEPROM.put(AccessOffset,viewer);
        } else if (*code || !viewer[0]) {
            showMessage("Invalid access code","Enter the 24 characters","from TinyScreen","Retrying setup...");
            delay(2500);
            portal();
            return;
        }
        endpoint = parsed;
        int index=findSSID(WiFi.SSID());
        if (index<0) index=profiles.count<5 ? profiles.count++ : 4;
        wifiIndex=index;
        auto &item=profiles.items[index];
        WiFi.SSID().toCharArray(item.ssid,sizeof item.ssid);
        WiFi.psk().toCharArray(item.key,sizeof item.key);
        endpoint.toCharArray(item.server,sizeof item.server);
        if (!persistProfiles(profiles)) Serial.println(F("Profile write failed"));
        lastGood = nextPoll = millis();
        showMessage("Connecting", endpoint, WiFi.localIP().toString(),"Checking service...");
    }
    if (socketReady && online && WiFi.isConnected()) socketClient.loop();
#ifdef TINYSCREEN_PRIVATE
    if(otaSize) return;
#endif
    if(scene.pages){
        stepScene();
        if(scene.pages && millis()-scene.last<32)delay(1);
        return;
    }
    if(waitingPicture && millis()-pictureAt>2000){
        waitingPicture=false;
        previousMask.reset();
        socketClient.disconnect();
    }
    fade.tick(millis(),backlight,drawPage,millis);
    uint32_t now = millis();
    bool pushing = socketReady && WiFi.isConnected() && socketClient.isConnected() &&
                   lastPush && now-lastPush < 6000; // Leave time for HTTP before the 10s deadline.
#ifdef TINYSCREEN_PRIVATE
    static uint32_t reported;
    if (pushing && now-reported >= 5000 && !otaSize) {
        reported=now;
        char report[96];
        snprintf(report,sizeof report,"{\"type\":\"link\",\"rssi\":%d,\"gap\":%lu,\"up\":%lu}",
                 int(WiFi.RSSI()),(unsigned long)(now-lastPush),(unsigned long)now);
        socketClient.sendTXT(report);
    }
#endif
    // Avoid starting a blocking HTTP retry just before the clock deadline.
    bool nearTimeout=!offlinePage && now-lastGood>=OfflineClock::Timeout-1500 &&
                     now-lastGood<OfflineClock::Timeout;
    if (!forceSetup && endpoint.length() && !offlinePage && now-lastGood>=OfflineClock::Timeout)
        drawOfflineClock(now);
    if (!pushing && !nearTimeout && !forceSetup && endpoint.length() && int32_t(now-nextPoll) >= 0) {
        bool wifi = WiFi.status() == WL_CONNECTED;
        bool ok = wifi && request();
        now = millis();
        if (ok) {
            // Keep the clock visible until the first negotiated frame arrives.
            if (offlinePage) lcd.fillRect(216,22,9,9,TFT_BLACK);
            offlinePage=false;
            lastGood = now;
            online = true;
            if (wm.getConfigPortalActive()) wm.stopConfigPortal();
            if (!socketReady) beginPush();
        }
        nextPoll = now + (ok || online ? PollMs : 2500);
    }
    if (!forceSetup && endpoint.length() && (offlinePage || now-lastGood >= OfflineClock::Timeout)) {
        drawOfflineClock(now);
        clockWeather.fetch(now);
    }
    if (!online && !wm.getConfigPortalActive() && (!endpoint.length() || now-lastGood >= std::max(PortalDelay,uint32_t(profiles.count*12000))))
        portal();
    if (online && (!awaitingPushSince || player.sample.mode!=pulse::Off ||
                   now-awaitingPushSince>=3200)) animate(now);
    delay(2);
}
