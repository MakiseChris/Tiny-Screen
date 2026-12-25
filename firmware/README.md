# TinyScreen · MG01 固件

目标为 ESP8266EX、4 MB Flash、ST7789 240 × 240 屏的 MG01 成品小电视。适配的硬件方案见 [Q21182889 的 SD2 工程](https://oshwhub.com/q21182889/sd2)和[早期项目页](https://oshwhub.com/Q21182889/esp-xiao-dian-shi)。该工程注明参考了 [MisakaBanBan 的 SD²](https://oshwhub.com/MisakaBanBan/small_desktop_display)、[xutoubee 的 ESP32 小电视](https://oshwhub.com/xmz0916/esp32-desktop-tv)和[稚晖君的 HoloCubic](https://github.com/peng-zhihui/HoloCubic)。

MG01 成品板与 SD2 的对应关系、接线和屏驱动参考 [pengchujin/esp8266-ai 开发说明](https://github.com/pengchujin/esp8266-ai/blob/main/docs/DEVELOPMENT.md)与[引脚配置](https://github.com/pengchujin/esp8266-ai/blob/main/firmware/platformio.ini)。本目录仅提供 TinyScreen 固件和开发工具。硬件工程、外壳、原厂软件及其许可归各自作者。

| 信号 | SCLK | MOSI | CS | DC | RST | 背光 |
| --- | --- | --- | --- | --- | --- | --- |
| GPIO | 14 | 13 | 15 | 0 | 2 | 5，低电平亮 |

使用 TFT_eSPI 的 ST7789_2_DRIVER。GPIO0 是屏幕 DC。请先核对接线、Flash 容量和串口，避免仅凭外观刷写。以下命令均从项目根目录运行。

## 安装与恢复

首次刷写会覆盖原程序。使用 USB 数据线，关闭占用串口的工具。下面的 PowerShell 示例按 4 MB 和 esptool 4.x 编写。将 COM7 换成实际串口，使用独立 Python 环境。备份中可能含密码，保存在本机并妥善保管。

```powershell
python -m pip install "esptool>=4,<5"
New-Item -ItemType Directory -Path firmware/backups -Force | Out-Null
$backup = "firmware/backups/MG01-$(Get-Date -Format yyyyMMdd-HHmmss).bin"
python -m esptool --chip esp8266 --port COM7 --baud 460800 read_flash 0 0x400000 $backup
if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $backup).Length -ne 4194304) { throw 'Backup failed' }
Get-FileHash -LiteralPath $backup
```

仅在需要恢复时执行下一条命令。先确认 `$backup` 指向该设备的完整原始备份，恢复会替换整个 Flash，包括后来的配网设置。

```powershell
python -m esptool --chip esp8266 --port COM7 --baud 460800 write_flash --flash_size keep 0 $backup
```

## 编译和烧录

准备 Node.js 22+、Python 3.12 和 PlatformIO Core，确保 `pio` 在 PATH 中。仓库附带完整字模，构建命令会分离出独立的中文字库。

```sh
python -m pip install platformio==6.2.0
npm ci
npm run firmware:build
npm run test:release
npm start
```

构建脚本只从 `firmware/.pio/build/mg01/firmware.bin` 读取通用镜像，校验版本、字模、大小和 eboot CRC 后放入本地烧录页。用电脑上的 Chrome 或 Edge 打开[本机安装页](http://127.0.0.1:8765/flash/)，选设备的 CH340 串口并保持供电。首次安装或从 4.x 升级时，网页将程序 `TinyScreen-MG01.bin` 写入 `0x0`，将 `TinyScreen-CJK.bin` 写入 `0x140000`。请勿只刷程序。重启后可在 115200 波特的串口中确认 `MG01-CJK-v1: verified`。没有镜像时手机看板仍可使用。

## 已烧录设备配网

1. 在电脑打开[连接设备](http://127.0.0.1:8765/access.html)，选择与小屏互通的私网 IPv4 地址，开启共享。记下带端口的地址和 24 位访问码。请只在可信网络启用。
2. 手机连接屏幕显示的 TinyScreen 热点，输入屏幕上的随机 Key。保留无互联网连接，打开 [192.168.4.1](http://192.168.4.1/) 并选择 Configure WiFi。
3. 选择 2.4 GHz 家庭 Wi-Fi 并填入密码。TinyScreen PC 填类似 `192.168.1.10:8765` 的地址。TinyScreen access code 填电脑显示的 24 位小写十六进制码。已有有效访问码时留空可沿用。保存后设备将重连。
4. 运行 `npm run demo` 试播。若连接失败，检查访问码、地址、防火墙、电脑休眠及路由器设备隔离。改码后原设备需重新配网。串口 115200，发送以换行结束的 `setup` 可主动配网，`info` 查看状态，`clear` 清除提醒。
5. 4.7 起服务要求访问码，旧固件需先通过 USB 升级。普通固件可显示和热点配网。访问码是每台小屏保存的一份共享凭据，所有网络配置共用，建议各网络指向同一台电脑。

## 可选的个人配对版

只有需要在电脑端管理网络或进行 OTA 时才需要配对版。配对密钥与上面的访问码用途不同。每位使用者在自己的电脑上生成密钥，Wi-Fi 密码始终通过设备配网，不写入源码。

```sh
npm run pairing:init
pio run -d firmware -e mg01_private
```

首次生成会创建 `firmware/private/control.key` 和 `control.h`，已有文件时明确拒绝覆盖。妥善保管两者。首次安装先执行 `npm run firmware:build` 生成字库。按实际端口替换 COM7，使用 USB 写入两个文件。

```sh
python -m esptool --chip esp8266 --port COM7 --baud 460800 write_flash --flash_size keep 0x0 firmware/.pio/build/mg01_private/firmware.bin 0x140000 public/flash/TinyScreen-CJK.bin
```

**不要复制到 public、提交、分享或用于公共安装包。**

源码服务在启动时读取本机密钥，生成后请重启。Windows 安装版可在“网络与固件”导入自己的 control.key。后续用同一对密钥重新编译，在本机[设置页](http://127.0.0.1:8765/settings#wifi)选择对应镜像升级，写入和重启期间保持连接与供电。镜像不得超过 1 MiB。CRC 和配对检查不能证明文件发布者的身份，请只刷可信构建。遗失密钥时请重新配对并通过 USB 重刷。

## 开发资料

- [平台参数和依赖](platformio.ini) · [固件版本](src/version.h) · [许可文本](licenses/)
- [显示协议与历史记录](../docs/PROTOCOL.md) · [字模和本机预览](../docs/GLYPHS.md)
- 服务通过 WebSocket 推送并在断线时回退 HTTP，两条通道均检查访问码。串口清屏请求还带状态版本以避免误清新任务。
- 天气默认关闭，启用后在设备上显示 [Open-Meteo](https://open-meteo.com/) 数据，时间使用 UTC+8。详见[安全说明](../SECURITY.md)。
