# Tiny Screen

拿旧手机或 MG01 小电视当副屏，看 Codex / Antigravity 现在是在干活、等你确认、跑完了还是报错。多会话同时跑时优先弹报错和待确认，手机点一下就能消掉当前提醒。

| Pulse | 复古掌机 |
| :---: | :---: |
| [![Pulse 主题九种画面](public/flash/preview.png)](public/flash/preview.png) | [![复古掌机主题九种画面](docs/themes/retro.png)](docs/themes/retro.png) |
| **极简点阵** | **终端监视** |
| [![极简点阵主题九种画面](docs/themes/dots.png)](docs/themes/dots.png) | [![终端监视主题九种画面](docs/themes/terminal.png)](docs/themes/terminal.png) |

个人做着玩的小项目。电脑跑个本地服务，手机开浏览器看，MG01 连 Wi-Fi 收画面，内置 Pulse、复古掌机、极简点阵、终端监视四套主题（空闲时小屏能轮播时钟、网速、额度和天气）。

[使用手册](docs/USAGE.md) · [MG01 刷机与配网](firmware/README.md) · [构建与贡献](CONTRIBUTING.md) · [安全与隐私](SECURITY.md) · [许可与来源](THIRD-PARTY-NOTICES.md)

## 先跑起来看看

装好 Node.js（22+，推荐 24），光看网页不用装 PlatformIO、Agent 或桌面端：

```sh
npm ci
npm start
```

打开 [127.0.0.1:8765](http://127.0.0.1:8765/)，再开个终端跑 `npm run demo` 看状态切换；想预览小屏主题点右上角图标或进 [设置页](http://127.0.0.1:8765/settings)。

`8765` 已经被旧服务占着的话，在 PowerShell 里换个端口并行试跑，打开 [127.0.0.1:8876](http://127.0.0.1:8876/)：

```powershell
$env:PORT = '8876'; npm start
```

```powershell
$env:GLANCE_URL = 'http://127.0.0.1:8876'; npm run demo
```

## 连设备

- **旧手机**：打开 [连接设备](http://127.0.0.1:8765/access.html)，选局域网 IPv4 开共享，同一网络扫码。任务摘要默认隐藏，要看自己开。
- **MG01**：先核对板型并备份原机，装好 PlatformIO 跑 `npm run firmware:build`，用 Chrome / Edge 打开 [烧录页](http://127.0.0.1:8765/flash/) 刷入。连热点填 Wi-Fi、电脑地址和 24 位访问码，刷机和恢复见 [firmware/README.md](firmware/README.md)。
- **Windows 桌面端**：按 [CONTRIBUTING.md](CONTRIBUTING.md) 打包后可在界面里管服务、主题、钩子和自启。安装会复用现有目录和配置（装过旧版会走升级），想并行试用换个端口就行。

服务默认只监听本机。共享画面走明文 HTTP / WebSocket，只在信得过的局域网开；二维码、访问码、个人固件、密钥和备份都别往外发。

## 接入 Codex / Antigravity

Windows 安装版在「应用接入」里勾一下就行。源码跑的话，把模板里的 `/path/to/TinyScreen` 改成本机绝对路径，合并进现有配置（别盖掉原有钩子，客户端弹窗核对命令后再信任）。

| 客户端 | 模板 | 显示内容 |
| --- | --- | --- |
| Codex | [Hooks](examples/codex-hooks.json) · [回合结束通知](examples/codex-config.toml) | 步骤、选择、完成、报错 |
| Antigravity | [Hooks](examples/antigravity-hooks.json) · [手动规则](examples/antigravity-rule-GEMINI.md) | 进度、提问、完成 |
| 其他工具 | [命令行 / HTTP 接口](docs/USAGE.md) | 自定义任务与提醒 |

- 源码模式默认不扫日志，要补齐漏掉的会话启动前设 `TINYSCREEN_LOGS=1`。
- 账号额度只在已配对小屏在线、开了对应页且本机客户端可用时才查。
- 天气默认关闭，打开后用 [Open-Meteo](https://open-meteo.com/) 非商业免费接口。

## 致谢与许可

小屏用的 **MG01 成品小电视**，SD2 硬件方案来自 [Q21182889 的立创开源工程](https://oshwhub.com/q21182889/sd2)（原工程参考了 [MisakaBanBan 的初代 SD²](https://oshwhub.com/MisakaBanBan/small_desktop_display) 等设计），感谢上游公开资料。接线和 ST7789 驱动参考了 [pengchujin/esp8266-ai 的引脚配置](https://github.com/pengchujin/esp8266-ai/blob/main/firmware/platformio.ini) 和 [开发文档](https://github.com/pengchujin/esp8266-ai/blob/main/docs/DEVELOPMENT.md)，本地服务、钩子和显示协议是这边单独写的。外观一样的壳子接线未必一样，刷之前注意核对。

自有代码 [MIT](LICENSE)（使用、修改、分发、商用都行，留好版权和许可声明）。第三方库、字体、硬件设计和天气接口按各自原条款，见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
