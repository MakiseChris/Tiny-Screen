#include "../src/display.h"
#include <cassert>
#include <fstream>
#include <iterator>
#include <vector>
#include <cstring>

const uint8_t *tinyAtlas;
using namespace screen;

int main() {
    std::ifstream input("src/atlas.bin", std::ios::binary);
    std::vector<uint8_t> bytes(std::istreambuf_iterator<char>(input), {});
    assert(!bytes.empty());
    tinyAtlas = bytes.data();
    std::ofstream output(".pio/preview.ppm", std::ios::binary);
    assert(output.is_open());
    output << "P6\n" << 240*4 << " " << 240*2 << "\n255\n";
    View views[8];
    const State states[] = {Idle, Working, Working, Error, Approval, Approval, Done, Done};
    const char *tasks[] = {"WAITING FOR AGENT", "重构登录鉴权 · 正在编辑 auth.ts", "TinyScreen · 生成 240×240 预览",
        "npm test 失败 (exit 1)", "assignee-selection", "请确认 UI 方案", "任务已完成", "完成 · TinyScreen"};
    for (int i=0; i<8; ++i) {
        auto &v = views[i];
        v.state = states[i];
        v.anti = i==2 || i==5 || i==7;
        const char *times[] = {"18:36","01:24","04:53","03:08","00:43","00:09","05:18","12:13"};
        memcpy(v.clock, times[i], 6);
        if (i==1 || i==2) memcpy(v.position, i==1 ? "1/2" : "2/2",4);
        v.setTask(tasks[i]);
        for (int j=0; j<v.length; ++j) assert(v.task[j].index != '?');
    }
    uint16_t line[240];
    for (int i : {1,2}) {
        for (int y=38;y<130;++y) {
            views[i].row(line,y,0);
            for (auto pixel : line) assert(pixel==0);
        }
        views[i].row(line,153,0);
        for (int x=170;x<224;++x) assert(line[x]==0);
    }
    for (int y=0; y<480; ++y) {
        for (int col=0; col<4; ++col) {
            views[y/240*4+col].row(line,y%240,0);
            for (auto pixel : line) {
                output.put((pixel>>11)*255/31);
                output.put(((pixel>>5)&63)*255/63);
                output.put((pixel&31)*255/31);
            }
        }
    }
    View &v = views[1];
    v.state=screen::Working;
    v.width=168;
    assert(v.offset(2200)==0);
    v.width=169;
    assert(v.offset(2200)>0);
    v.setTask("中文任务 · abcdefghijklmnopqrstuvwxyz / very long footer 测试");
    assert(v.offset(0)==0 && v.offset(2200)>0 && v.width>171);
    for (int t=0; t<12000; t+=37)
        for (int y=150; y<225; ++y) v.row(line,y,v.offset(t));
    v.setTask("🙂");
    assert(v.length==1 && v.task[0].index=='?');
}
