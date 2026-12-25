# 参与 TinyScreen

欢迎用闲置手机、不同批次的 MG01 或其他局域网设备试用。报告问题时请写清板型、系统、电脑端和固件版本、复现步骤、预期与实际结果。请先遮住任务内容、账号、设备地址和二维码。密钥泄露等情况见[安全说明](SECURITY.md)。

## 第一次构建

使用 Node.js 24，在项目根目录执行以下命令。解压的纯源码应先做分享检查，编译后目录会包含本地文件。

```sh
npm run share:check
npm ci --ignore-scripts
npm test
```

没有刷机镜像时，镜像一致性测试会跳过。运行 `npm start` 后可按[首页](README.md)试用。修改本地业务逻辑时，请把回归测试放在 `test/`，使用虚构数据和临时目录，不依赖个人 Agent 会话或真实设备。

| 内容 | 入口 |
| --- | --- |
| 本地服务、局域网授权 | [server.js](server.js)、[lib/access.js](lib/access.js) |
| 手机看板、设备连接、烧录页 | [public/](public/) |
| 状态、轮播和绘图 | [lib/](lib/)、[主题预览脚本](previews/themes.js) |
| 通知和接入 | [示例](examples/)、[Node 脚本](notify_glance.js)、[Python 脚本](notify_glance.py) |
| MG01、字模和传输协议 | [固件指南](firmware/README.md)、[字模](docs/GLYPHS.md)、[协议](docs/PROTOCOL.md) |
| Windows 应用和安装包 | [desktop/](desktop/)、[tools/](tools/) |

## 验证小电视

安装支持 C++17 的 clang++，或用环境变量 `CXX` 指定兼容的编译器。安装 Python 3.12 和 PlatformIO Core，确保 `pio` 在 PATH 中。

```sh
npm run test:native
python -m pip install platformio==6.2.0
npm run firmware:build
npm run test:release
```

第一条命令在电脑上验证转场、离线时钟、连接恢复和旧版主题。通用固件编译后再执行 `npm run test:native -- --panel`，还会使用 ArduinoJson 运行掌机与 Pulse 大字的局部刷新和圆环间距测试。使用 Zig 0.13.0 时，`CXX` 可设置为 Zig 可执行文件的路径。布局变更后按[预览说明](docs/GLYPHS.md)重建 WebAssembly 和示例图。首次构建需要下载工具链和依赖。固件升级时先改 [version.h](firmware/src/version.h)，执行 `node tools/firmware.js sync` 更新烧录清单后重新构建。请关注程序区和 1 MiB OTA 上限，两种构建都要留出空间。

如需验证配对版，在独立工作副本按[配对步骤](firmware/README.md#可选的个人配对版)生成自己的密钥并编译。不要把配对版镜像放到网页或公共下载中。请在备用设备上测试 USB 恢复、首次配网、访问码更换、掉线重连、提醒清除和提前备份后的 OTA。

## Windows 桌面包

在 Windows x64 上准备 x64 Node.js、Windows PowerShell 和 .NET Framework 的 MSBuild、C# 编译器与 WPF 引用程序集。项目目标为 .NET Framework 4.5.1。先完成通用固件构建。首次打包会下载当前 Node.js 版本的许可文本。

```powershell
npm run desktop:build
npm run desktop:test
```

构建生成 `TinyScreen-Setup.exe`。测试解包并使用隔离配置验证，保留测试端口 28765 空闲。双击安装程序会更改当前用户的安装、接入和自启动配置，已有 TinyScreen 的电脑请按升级处理。

## 分享前检查

1. 从干净的源码目录开始，保留 MIT、第三方授权、硬件致谢、示例和字模。新增依赖或素材请在[第三方说明](THIRD-PARTY-NOTICES.md)标明来源、版本和授权。
2. 执行 `npm run share:check`。有 Git 元数据时检查已跟踪文件和未忽略的新文件。解压版会扫描源码目录并跳过运行缓存。工具只检查部分模式，仍需人工复核文件清单、变更内容和历史。不要直接压缩使用过的工作目录。
3. 确认不含网络配置、密钥、个人固件、刷机备份、会话、日志、依赖目录或安装包。公开代码时只分享源码。若另行分发通用固件或安装包，请核对实际链接组件的许可、对应源码与重新链接材料。
4. [自动检查](.github/workflows/check.yml)会测试源码和两种固件，临时密钥只在构建环境生成。工作流不上传构建产物。桌面打包与实机验证需另行完成。
