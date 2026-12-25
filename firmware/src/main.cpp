#include <Arduino.h>
#include <ArduinoJson.h>
#include <EEPROM.h>
#include <ESP8266HTTPClient.h>
#include <ESP8266WiFi.h>
#include <ESP8266WiFiGratuitous.h>
#include <WiFiClientSecureBearSSL.h>
#include <time.h>
#include "weather_root.h"
#include <TFT_eSPI.h>
#include <WiFiManager.h>
#include <WebSocketsClient.h>
#include "version.h"
#include "display.h"
#include "offline_clock.h"
#include "link_recovery.h"
#include "page_fade.h"
#include "pulse.h"
#ifdef TINYSCREEN_PRIVATE

#include "../private/control.h"
#include <Crypto.h>
#include <Updater.h>
#endif

namespace {
constexpr int AddressSize = 22;  // IPv4:port + terminator
constexpr int Strip = 4;
TFT_eSPI lcd;
uint16_t pixels[Strip * 240];
screen::View view;
WiFiManager wm;
LinkRecovery transport;
// WebSockets 2.7.1 sets the timeout *after* connect on ESP8266. Bound the
// initial plain LAN dial too, then let the library own the handshake/frames.
class ScreenSocket : public WebSocketsClient {
public:
    bool busy() const { return _client.tcp!=nullptr; }
    void drop() {
        if(!_client.tcp)return;
        _client.tcp->stop(20);
        clientDisconnect(&_client);
    }
    void service() {
        if(clientIsConnected(&_client)) {
            handleClientData();
            return;
        }
        if(!LinkRecovery::due(millis(),transport.nextAttempt))return;
        _client.cWsRXsize=0;
        _client.tcp=new(std::nothrow) WiFiClient;
        if(!_client.tcp){transport.failed(millis());return;}
        _client.tcp->setTimeout(700);
        if(!_client.tcp->connect(_host.c_str(),_port)){drop();return;}
        connectedCb();
    }
} socketClient;
WiFiEventHandler disconnectedHandler;
uint32_t wifiDrops=0,wsDrops=0,maxLoopMs=0;
int wifiReason=0,httpCode=0;
bool socketReady = false;
OfflineClock localClock;
bool offlinePage=false;
bool fontOK=false;
bool needsStatusPage=true;
uint32_t offlineAfterMs=0;
bool usedNtp=false,shownWeather=false,fetchedWeather=false;
int weatherHttp=0;
uint32_t timerBase, timerSeconds;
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
uint32_t sessionStart;
uint32_t restartAt, frameCount;
String challenge;
uint32_t lastGood, lastFrame, nextWifiRetry;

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
    socketClient.drop();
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

__attribute__((noinline)) void hello() {
    JsonDocument doc;
    doc["type"]="hello";
    doc["v"]=3;
    doc["local"]=1;
    doc["retroLarge"]=1;
    doc["pulseLarge"]=1;
    doc["scenes"]=1;
    doc["ip"]=WiFi.localIP().toString();
#ifdef TINYSCREEN_PRIVATE
    challenge=String(ESP.random(),HEX)+String(ESP.random(),HEX)+String(ESP.random(),HEX);
    doc["challenge"]=challenge;
    doc["ota"]=1;
    doc["firmware"]=TINYSCREEN_VERSION;
    doc["font"]=fontOK;
    doc["wifiDrops"]=wifiDrops;
    doc["wifiReason"]=wifiReason;
    doc["wsDrops"]=wsDrops;
    doc["reset"]=ESP.getResetInfoPtr()->reason;
    doc["wifiMs"]=millis()-transport.wifiSince;
    doc["maxLoopMs"]=maxLoopMs;
    doc["pollCode"]=httpCode;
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
__attribute__((noinline)) void configure(uint8_t *p,size_t len) {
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
void pulseDraw(uint32_t now) {
    uint32_t start=micros();
    player.draw(lcd,pixels,now);
    player.drawUs=micros()-start;
}

#include "local_ui.h"

void messageHeader() {
    lcd.fillScreen(TFT_BLACK);
    lcd.setTextColor(0x4ed6,TFT_BLACK);
    lcd.drawString("TINYSCREEN",16,18,2);
    lcd.setTextColor(TFT_WHITE,TFT_BLACK);
}

void showMessage(const String &title, const String &a, const String &b, const String &c) {
    offlinePage=false;
    needsStatusPage=true;

    // Boot and Wi-Fi setup also run outside the normal animation loop.
    static bool boot=true;

    player.sample.mode=pulse::Off;
    fade.start(millis());
    auto draw=[&](const uint8_t *,size_t) {
        messageHeader();
        lcd.drawString(title, 16, 57, 4);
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
    static constexpr float DefaultLat=39.9042f,DefaultLon=116.4074f;
    char city[129]="北京";
    char updated[6]="--:--";
    float lat=DefaultLat,lon=DefaultLon;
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
        else if(fabs(lat-DefaultLat)<0.001f && fabs(lon-DefaultLon)<0.001f)strcpy(city,"北京");
        else snprintf(city,sizeof city,"%.2f, %.2f",lat,lon);
        unsigned age=w["age"]|3600u;
        if(age<3600 && (!valid || now-sampled>=age*1000))
            set(w["temp"]|999,w["code"]|-1,now-age*1000);
    }
    void fetch(uint32_t now) {
        if(!enabled || (valid && now-sampled<900000) ||
           !WiFi.isConnected() || (retry && int32_t(now-retry)<0) ||
           time(nullptr)<1700000000) return;
        retry=now+300000;
        BearSSL::X509List root(weatherRoot);
        BearSSL::WiFiClientSecure client;
        client.setTrustAnchors(&root);
        client.setBufferSizes(8192,512);
        client.setTimeout(1500);
        HTTPClient http;
        http.setTimeout(1500);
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
        field(city,16,137,105,TFT_WHITE);
        lcd.drawRightString(String("Updated ")+updated,224,137,2);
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
    lcd.fillRect(16,57,80,28,TFT_BLACK);
    lcd.drawString(label,16,57,4);
}

void portal() {
    brightness=100;
    socketClient.drop();
    socketReady = false;
    online = false;
    String name = "TinyScreen-" + String(ESP.getChipId(), HEX);
    char password[11];
    snprintf(password, sizeof password, "%010lu", (unsigned long)ESP.random());
    address.setValue(endpoint.c_str(), AddressSize-1);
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

#include "local_status.h"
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
__attribute__((noinline)) void receiveOta(uint8_t *p,size_t len) {
    if(restartAt || !challenge.length() || len<=33 || len>33+4096) return;
    String aad="ota:"+challenge;
    if(!experimental::crypto::ChaCha20Poly1305::decrypt(p+29,len-29,ControlKey,nullptr,0,
            p+1,p+13,aad.c_str(),aad.length())) return;
    uint32_t value;
    memcpy(&value,p+29,4);
    otaLast=millis();
    if(!otaSize){
        if(len!=65 || value<4120 || value>0x100000) return;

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

// Keep the WebSocket callback shallow. Parse and apply the owned message only
// after the network stack unwinds. handleClientData consumes one frame per call.
std::unique_ptr<uint8_t[]> pendingStatus;
size_t pendingLength=0;
__attribute__((noinline)) void applyPendingStatus(){
    auto bytes=std::move(pendingStatus);
    JsonDocument doc;
    if(deserializeJson(doc,bytes.get(),pendingLength,DeserializationOption::NestingLimit(6)))return;
    if(doc["type"]!="status" || doc["local"]!=1)return;
    JsonObjectConst data=doc["data"];
    localClock.sync(doc["clock"]|"",doc["clockSecond"]|-1,millis());
    if(!acceptStatus(data,data["version"]|""))return;
    clockWeather.configure(doc["clockWeather"],millis());
    lastGood=millis();
    transport.accepted(lastGood);
    offlinePage=false;
    offlineAfterMs=0;
    online=true;
}

void beginPush() {
    int sep = endpoint.indexOf(':');
    socketClient.begin(endpoint.substring(0,sep), endpoint.substring(sep+1).toInt(), "/mg01", "");
    socketClient.setExtraHeaders((String("X-TinyScreen-View: ")+viewer).c_str());
    socketClient.onEvent([](WStype_t type, uint8_t *payload, size_t length) {
#ifdef TINYSCREEN_PRIVATE
        if(type==WStype_BIN && length && payload[0]==0x55) return receiveOta(payload,length);
        if(otaSize){
            if(type==WStype_DISCONNECTED && !restartAt) restartAt=millis()+500;
            return;
        }
#endif
        if (type==WStype_CONNECTED) { transport.openedAt=millis(); hello(); return; }
        if (type==WStype_DISCONNECTED) {
            if(transport.streaming) ++wsDrops;
            transport.failed(millis());

            return;
        }
        if (type==WStype_BIN && length) {
#ifdef TINYSCREEN_PRIVATE
            if(payload[0]==0x4e)return configure(payload,length);
#endif
            ++unexpectedBinary;
            return;
        }
        if (type != WStype_TEXT || length > 4096) return;
        pendingStatus.reset(new(std::nothrow) uint8_t[length+1]);
        if(!pendingStatus)return;
        memcpy(pendingStatus.get(),payload,length);
        pendingStatus[length]=0;
        pendingLength=length;
    });
    socketReady = true;
}

__attribute__((noinline)) bool request(bool clear = false) {
    WiFiClient client;
    HTTPClient http;
    if (!http.begin(client, "http://" + endpoint + (clear ? "/api/reset" : "/api/status"))) return false;
    http.addHeader("X-TinyScreen-View",viewer);
    http.setTimeout(clear?1400:650);
    http.setReuse(false);
    if (clear) {
        http.addHeader("X-TinyScreen-Version",version);
        int code = http.POST("");
        http.end();
        return code == 200;
    }
    const char *headers[] = {"X-TinyScreen-Clock", "X-TinyScreen-Version"};
    http.collectHeaders(headers,2);
    http.addHeader("X-TinyScreen-Mode","poll");
    int code = httpCode = http.GET();
    bool ok = false;
    if (code == 200 && http.getSize() > 0 && http.getSize() <= 4096) {
        JsonDocument doc;
        auto err = deserializeJson(doc, http.getStream(), DeserializationOption::NestingLimit(4));
        if (!err && doc["ok"] == true && doc["status"].is<JsonObject>()) {
            String token = http.header(headers[1]);
            if (!token.length()) token = doc["status"]["updatedAt"].as<String>();
            localClock.sync(http.header(headers[0]).c_str(),doc["clockSecond"] | -1,millis());
            clockWeather.configure(doc["clockWeather"],millis());
            // HTTP has no dashboard frames. An idle poll must neither paint
            // the legacy idle page nor postpone the offline clock deadline.
            if (doc["status"]["state"] == "idle") {
                if (online && view.state != screen::Idle) drawOfflineClock(millis());
                ok = true;
            } else if (acceptStatus(doc["status"], token)) {
                offlinePage = false;
                lastGood = millis();
                online = true;
                ok = true;
            }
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
                Serial.printf("TinyScreen MG01 | AP=%d WiFi=%d server=%d ws=%d heap=%u profiles=%d light=%d frames=%u fades=%u darkMs=%u mode=%d fps=%u drawUs=%u theme=%d fields=%u font=%d\n",
                              wm.getConfigPortalActive(), WiFi.isConnected(), online,
                              socketReady && socketClient.isConnected(), ESP.getFreeHeap(),profiles.count,brightness,frameCount,
                              fade.completed,fade.darkMs,player.sample.mode,player.fps,player.drawUs,theme,statsUpdates,int(fontOK));
            } else if (serialLine == "clear" && online && view.state >= screen::Approval) {
                Serial.println(request(true) ? F("Cleared") : F("Alert changed or server offline"));
                transport.nextPoll = millis();
            }
            serialLine = "";
        } else if (serialLine.length()<16) serialLine += c;
    }
}
}

void setup() {
    Serial.begin(115200);
    Serial.println(F("\nTinyScreen MG01 " TINYSCREEN_VERSION));
    fontOK=screen::initFont();
    Serial.printf("MG01-CJK-v1: %s\n",fontOK?"verified":"missing or corrupt");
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
    disconnectedHandler=WiFi.onStationModeDisconnected([](const WiFiEventStationModeDisconnected &e){
        wifiReason=int(e.reason);
        ++wifiDrops;
    });
    lastGood = millis();
    transport.station(false,lastGood);
    if (!endpoint.length() || !viewer[0]) portal();
    else {
        showMessage("Connecting",endpoint,"Joining Wi-Fi...","USB: setup / clear");
        joinNetwork();
    }
}

void loop() {
    static uint32_t previous=millis();
    const uint32_t started=millis();
    maxLoopMs=std::max(maxLoopMs,started-previous);
    previous=started;
    if (restartAt && int32_t(millis()-restartAt)>=0) ESP.restart();
#ifdef TINYSCREEN_PRIVATE
    if(otaSize){
        if(!restartAt && (!WiFi.isConnected() || millis()-otaLast>15000)) ESP.restart();
        if(!restartAt)socketClient.service();
        delay(1);
        return;
    }
#endif
    handleSerial();
    if (transport.wifi && !WiFi.isConnected()) {
        socketClient.drop();
        socketReady=false;
        transport.station(false,millis());
        // Give the SDK a chance to re-associate with the current AP first.
        nextWifiRetry=millis()+5000;
    }
    if (!wm.getConfigPortalActive() && !WiFi.isConnected() &&
        LinkRecovery::due(millis(),nextWifiRetry)) rotateNetwork();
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
        socketClient.drop();
        socketReady=false;
        lastGood = millis();
        showMessage("Connecting", endpoint, WiFi.localIP().toString(),"Checking service...");
    }
    if (!forceSetup && viewer[0] && endpoint.length() && WiFi.isConnected()) {
        static uint32_t announced;
        if (!socketReady) {
            if(wm.getConfigPortalActive())wm.stopConfigPortal();
            WiFi.setSleepMode(WIFI_NONE_SLEEP);
            transport.station(true,millis());
            announced=millis()-15000;
            beginPush();
        }
        // Refresh peer ARP caches on joining and during sustained outages.
        if(!transport.streaming && millis()-announced>=15000){
            experimental::ESP8266WiFiGratuitous::stationKeepAliveNow();
            announced=millis();
        }
        socketClient.service();
        if(pendingStatus)applyPendingStatus();
    }
#ifdef TINYSCREEN_PRIVATE
    if(otaSize) return;
#endif
    fade.tick(millis(),backlight,drawPage,millis);
    uint32_t now = millis();
    // A dead TCP socket can stay "connected" for minutes. A fresh negotiated
    // status is the liveness test.
    if (socketClient.isConnected() && transport.silent(now)) socketClient.drop();
#ifdef TINYSCREEN_PRIVATE
    static uint32_t reported;
    if (transport.streaming && now-reported >= 5000 && !otaSize) {
        reported=now;
        static char report[392];
        snprintf(report,sizeof report,"{\"type\":\"link\",\"rssi\":%d,\"gap\":%lu,\"up\":%lu,\"heap\":%u,\"maxLoopMs\":%lu,\"channel\":%d,\"mode\":%d,\"frames\":%u,\"fps\":%u,\"seen\":%u,\"binary\":%u,\"stack\":%u,\"theme\":%d,\"themes\":%u,\"fields\":%u,\"draws\":%u}",
                 int(WiFi.RSSI()),(unsigned long)(now-transport.lastPush),(unsigned long)now,
                 ESP.getFreeHeap(),(unsigned long)maxLoopMs,int(WiFi.channel()),int(player.sample.mode),unsigned(frameCount),player.fps,seenModes,unexpectedBinary,unsigned(ESP.getFreeContStack()),theme,themeSeen,statsUpdates,styled::updates);
        if(socketClient.sendTXT(report))maxLoopMs=0;
    }
#endif
    // Avoid starting a blocking HTTP retry just before the clock deadline.
    bool nearTimeout=!offlinePage && now-lastGood>=OfflineClock::Timeout-1500 &&
                     now-lastGood<OfflineClock::Timeout;
    if (!forceSetup && endpoint.length() && !offlinePage && now-lastGood>=OfflineClock::Timeout)
        drawOfflineClock(now);
    if (socketReady && !socketClient.busy() && !nearTimeout && transport.poll(now) && WiFi.isConnected()) {
        bool ok = request();
        now = millis();
        transport.polled(now,ok);
    }
    if (!forceSetup && endpoint.length() && (offlinePage || now-lastGood >= OfflineClock::Timeout)) {
        drawOfflineClock(now);
        if (socketReady && !socketClient.busy() && transport.weatherDue(now,lastGood))
            clockWeather.fetch(now);
    }
    if (!wm.getConfigPortalActive() && !WiFi.isConnected() && transport.needsPortal(now,profiles.count))
        portal();
    if (online) animate(now);
    delay(2);
}
