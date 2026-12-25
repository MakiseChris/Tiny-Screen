# 授权和来源

[MIT](LICENSE) 覆盖 TinyScreen 贡献者有权授权的代码。第三方组件保留各自的版权和许可。项目提供兼容 MG01 的软件，不分发原厂固件、主板设计或外壳模型。硬件和引脚参考见[硬件说明](firmware/README.md)。

## 固件

| 组件 | 使用范围 | 授权资料 |
| --- | --- | --- |
| [ESP8266 Arduino Core 3.1.2](https://github.com/esp8266/Arduino/tree/3.1.2) | Arduino 核心、Wi-Fi、HTTP、EEPROM 等 | [LGPL 2.1](firmware/licenses/ESP8266-Arduino-LGPL-2.1.txt)，部分文件允许后续版本 |
| [Links2004 WebSockets 2.7.1](https://github.com/Links2004/arduinoWebSockets/tree/2.7.1) | 设备推送 | [LGPL 2.1](firmware/licenses/WebSockets.txt) |
| [TFT_eSPI 2.5.43](https://github.com/Bodmer/TFT_eSPI) | ST7789 驱动、字形 | [Bodmer、Adafruit 等的原始声明](firmware/licenses/TFT_eSPI.txt) |
| [WiFiManager 2.0.17](https://github.com/tzapu/WiFiManager) | 设备配网 | [MIT](firmware/licenses/WiFiManager.txt) |
| [ArduinoJson 7.4.2](https://github.com/bblanchon/ArduinoJson) | 消息解析 | [MIT](firmware/licenses/ArduinoJson.txt) |
| Espressif NONOS SDK | 核心自带 ESP8266 SDK | [Espressif MIT，仅限 ESP8266](firmware/licenses/Espressif-SDK.txt) |
| Core 自带组件 | 引导、内存、网络、TLS 及解压 | [eboot](firmware/licenses/eboot.txt)、[umm_malloc](firmware/licenses/umm_malloc.txt)、[lwIP](firmware/licenses/lwIP.txt)、[BearSSL](firmware/licenses/BearSSL.txt)、[uzlib](firmware/licenses/uzlib.txt) |
| DejaVu Sans Mono Bold、Noto Sans SC | 终端、仪表及大字标签 | [DejaVu](firmware/licenses/DejaVuMono.txt)、[Noto Sans SC](firmware/licenses/NotoSansSC.txt) |
| Inter 和 Fusion Pixel | 预生成字模和字符表 | [Inter](firmware/licenses/Inter.txt)、[Fusion Pixel](firmware/licenses/FusionPixel.txt)、[上游字形声明](firmware/licenses/FusionSources/) |

以上核心和 WebSockets 库会静态链接到固件。允许为自身使用修改和重新链接，也允许为调试这些修改进行逆向工程。仓库提供应用源码、[固定依赖版本](firmware/platformio.ini)、字模和[构建说明](firmware/README.md)。源码目录不包含刷机镜像。分发自己编译的固件或内嵌固件的安装包时，请按所选 LGPL 第 6 条方式一并提供对应的完整库源码、改动、应用重建及重新链接材料和许可全文。请以实际链接的版本为准，并核对工具链运行库及其他组件的分发要求。上游链接方便追溯版本。

## 电脑端与网页

设置页的 WebAssembly 预览由固件 C++ 源码和 ArduinoJson 7.4.2 编译。构建工具与运行库的授权见 [Zig](firmware/licenses/Zig.txt)、[LLVM](firmware/licenses/LLVM.txt)、[WASI](firmware/licenses/WASI.txt)、[WASI Apache](firmware/licenses/WASI-Apache.txt)、[WASI LLVM](firmware/licenses/WASI-LLVM.txt)、[WASI MIT](firmware/licenses/WASI-MIT.txt)、[musl](firmware/licenses/Musl.txt) 和 [Cloudlibc](firmware/licenses/Cloudlibc.txt)。

JavaScript 包和精确依赖版本见 [package-lock.json](package-lock.json)。直接依赖包括 [Express](https://github.com/expressjs/express)、[ws](https://github.com/websockets/ws)、[Canvas](https://github.com/Brooooooklyn/canvas)、[ESP Web Tools](https://github.com/esphome/esp-web-tools) 和 [qrcode-terminal](https://github.com/gtanner/qrcode-terminal)。桌面打包脚本复制匹配版本的 Node.js LICENSE、安装的依赖所附许可和固件声明。系统字体由使用者的系统提供。手机页面的视觉设计参考了 Glance Box，产品名称和商标归各自权利人所有。本项目由社区独立维护。

## 天气数据

天气来自 [Open-Meteo](https://open-meteo.com/)，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供。显示时对部分数值取整，翻译天气代码并绘制图标。[数据许可和署名说明](https://open-meteo.com/en/licence)与 [API 服务条款](https://open-meteo.com/en/terms)分别适用。默认免费 API 供非商业用途使用。商业部署应使用适当的服务方案或保持天气关闭。此条款不改变 TinyScreen 自有代码的 MIT 许可。
