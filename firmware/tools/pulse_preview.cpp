#include "../src/pulse.h"
#include "../src/scenes.h"
#include <iostream>
#include <cassert>
#include <fstream>
#include <iterator>
#include <vector>
const uint8_t *tinyAtlas;

struct Panel {
    uint16_t data[240*240];
    unsigned written=0;
    int start,width,left,pos;
    void startWrite(){ left=0; }
    void endWrite(){ assert(!left); }
    void setAddrWindow(int x,int y,int w,int h){
        assert(!left && x>=0 && y>=0 && x+w<=240 && y+h<=240);
        start=y*240+x;width=w;left=w*h;pos=0;
    }
    void pushPixels(uint16_t *src,int n){
        assert(n<=left);
        written+=n;
        while(n--){
            data[start+pos/width*240+pos%width]=*src++;
            pos++;left--;
        }
    }
};

int main(){
    std::ifstream font("src/atlas.bin",std::ios::binary),in(".pio/stills.bin",std::ios::binary);
    std::ofstream out(".pio/pulse.bin",std::ios::binary);
    std::vector<uint8_t> bytes(std::istreambuf_iterator<char>(font),{});
    assert(in && out && !bytes.empty());
    tinyAtlas=bytes.data();
    pulse::Player anim;
    uint16_t buf[960]={};
    Panel panel;
    scenes::Mask masks[10];
    std::vector<uint8_t> packets[10];
    for(int id=1;id<=9;id++){
        pulse::Sample s;
        s.mode=pulse::Mode(id);
        s.pct=id==4?95:64;s.sec=35;
        memcpy(s.rates[0],"35.4",5);memcpy(s.rates[1],"2.4",4);
        s.dot=id==1||id==7?213:id==8?166:id==9?158:0;
        for(int j=0;j<42;j++)s.bars[j]=22+12*sin(j*.42)+7*cos(j*1.24);
        assert(in.read((char*)&s.ink,2));
        assert(in.read((char*)panel.data,sizeof panel.data));
        anim.update(s,0,true);
        for(int ms=0;ms<=1710;ms+=30) {
            anim.draw(panel,buf,ms);
            if(id==1 && ms>=360){
                for(int x=12;x<228;x++){
                    bool lit=false;
                    for(int y=38;y<130;y++) lit|=panel.data[y*240+x]!=0;
                    assert(lit==(x>=18 && x<=220 && (x-18)%5<3));
                }
            }
            if(id==7){
                for(int y=52;y<=110;y++){
                    int starts=0;
                    for(int x=12;x<228;x++){
                        auto row=panel.data+y*240;
                        if(row[x] && !row[x-1])starts++;
                    }
                    assert(starts==6 && !panel.data[y*240+12] && !panel.data[y*240+227]);
                }
            }
            if(id==8){
                auto pixel=[&](int x,int y){return panel.data[(84+y)*240+120+x];};
                for(int y=0;y<=45;y++) for(int x=28;x<=45;x++){
                    assert(pixel(x,y)==pixel(-x,y) && pixel(x,y)==pixel(x,-y));
                    assert(pixel(x,y)==pixel(y,x) && pixel(x,y)==pixel(-y,-x));
                }
                if(ms>=540) assert(pixel(38,0) && pixel(33,19));
            }
        }
        screen::View view;
        if(id==1||id>=7){
            view.state=id==1?screen::Working:id==7?screen::Approval:id==8?screen::Done:screen::Error;
            view.setTask(id==1?"重构登录流程":id==7?"等待命令确认":id==8?"测试全部通过":"构建失败");
            memcpy(view.clock,"01:24",6);
            for(int row=0;row<16;row++) for(int y:{14+row,208+row}){
                view.pulseRow(buf,y,0,s.ink);
                int x=y<40?182:15;
                std::copy(buf+x,buf+228,panel.data+y*240+x);
            }
        }
        out.write((char*)panel.data,sizeof panel.data);
        masks[id].capture(anim,view,0,buf,1710);
        std::cout<<id<<" tiles "<<masks[id].used<<std::endl;
        assert(!masks[id].overflow);
        std::ifstream file(std::string(".pio/page")+char('0'+id)+".bin",std::ios::binary);
        packets[id].assign(std::istreambuf_iterator<char>(file),{});
        assert(screen::validRegions(packets[id].data(),packets[id].size()));
    }
    std::ofstream scenesFile(".pio/scenes.bin",std::ios::binary);
    Panel incremental{},reference{};
    for(auto pair:{std::pair<int,int>{3,2},{2,1},{1,8},{1,7},{8,3},{4,5},{5,6}}){
        auto a=pair.first,b=pair.second;
        auto k=scenes::kind(pulse::Mode(a),pulse::Mode(b));
        assert(k!=scenes::None);
        incremental.written=0;
        for(int i=0;i<=20;i++){
            scenes::Frame frame(k,i/20.f),prior(k,(i-1)/20.f);
            const uint32_t now=1710+i*scenes::duration(k)/20;
            scenes::render(panel,buf,packets[a].data(),packets[b].data(),masks[a],masks[b],frame,now,[]{});
            scenes::render(incremental,buf,packets[a].data(),packets[b].data(),masks[a],masks[b],frame,now,[]{},nullptr,i?&prior:nullptr);
            assert(!memcmp(panel.data,incremental.data,sizeof panel.data));
            // A fading or skipped title must never hide or freeze the bars.
            for(int x:{15,20,25})assert(panel.data[21*240+x]!=0);
            if(i==0 || i>=9){
                pulse::Player live;
                pulse::Sample sample;
                sample.mode=pulse::Work;
                sample.ink=masks[i?b:a].ink;
                live.update(sample,now,true);
                live.draw(reference,buf,now);
                for(int y=14;y<30;y++)assert(!memcmp(reference.data+y*240+15,incremental.data+y*240+15,28));
            }
            assert(std::count_if(panel.data,panel.data+57600,[](uint16_t c){return c!=0;})>100);
            scenesFile.write((char*)incremental.data,sizeof incremental.data);
        }
        assert(incremental.written<21*57600);
        std::cout<<"scene "<<k<<" wrote "<<incremental.written<<" of "<<21*57600<<" pixels\n";
    }
    // A settled strip must survive repeated wave redraws and be invalidated
    // on the next strip, including when captured for a task transition.
    pulse::Sample s;
    s.mode=pulse::Work;s.ink=pulse::White;
    uint8_t packet[pulse::InfoRow::Bytes+4]={0x49,255,255,100};
    memset(packet+4,255,sizeof packet-4);
    anim.update(s,2000,true);
    anim.draw(panel,buf,2000);
    anim.info.receive(packet,sizeof packet,2100);
    anim.draw(panel,buf,2700);
    assert(anim.info.settled);
    panel.written=0;
    anim.draw(panel,buf,2750);
    assert(panel.written==216*60+14*16);
    assert(panel.data[48*240+26]!=0);
    anim.info.receive(packet,sizeof packet,2800);
    assert(!anim.info.settled);
    anim.draw(panel,buf,3300);
    screen::View work;
    work.state=screen::Working;
    masks[1].capture(anim,work,0,buf,3320);
    assert(!masks[1].overflow);
    s.mode=pulse::Approval;
    anim.update(s,3400,true);
    anim.draw(panel,buf,3400);
    panel.written=0;
    anim.draw(panel,buf,3433);
    assert(panel.written==14*16);
}
