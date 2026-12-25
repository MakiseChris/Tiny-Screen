# 字模和预览工具

以下命令以项目根目录为起点，另有标明时切换至 firmware 目录。

运行 `npm run previews` 可以重建首页六组九宫格和 `previews/themes.html`。这些预览与桌面设置页共用 `lib/settings-preview.wasm` 和 `firmware/src/atlas.bin`。示例使用固定时间和虚构数据，Codex 额度设为 100%，便于检查刻度间距。

## 重建设置预览

仓库已包含无外部导入的 WebAssembly 模块。改动固件布局后，先运行 `npm run firmware:build` 准备 ArduinoJson，再用 Windows PowerShell 和 Zig 0.13.0 编译相同的 C++ 绘制代码。

```powershell
python -m pip install --target .runtime/preview-toolchain ziglang==0.13.0
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File tools/Build-Preview.ps1
npm run previews
npm test
```

已有 Zig 时可传入 `-Zig` 指定可执行文件。预览不访问硬件、网络或用户设置。4.x 的旧绘图工具仍可用于检查旧版协议。

## 字体资源

- `src/atlas.bin` 和 `src/atlas.h` 已生成，普通编译无需下载字体。需要再生成时，将 [@fontsource/inter 5.3.2](https://www.npmjs.com/package/@fontsource/inter/v/5.3.2) 解压到 `fonts/package`，将 [Fusion Pixel 12px monospaced TTF](https://github.com/TakWolf/fusion-pixel-font/releases/tag/2026.11.10) 解压到 `fonts/fusion`。还需将 DejaVu Sans Mono Bold 放到 `fonts/DejaVuSansMono-Bold.ttf`，将 Noto Sans SC 可变字体放到 `fonts/NotoSansSC-VF.ttf`。安装 Pillow、fonttools、brotli 后执行 `python firmware/tools/fonts.py fonts`，执行 `python firmware/tools/metric_font.py fonts/DejaVuSansMono-Bold.ttf` 可重新生成仪表字形。随后重新生成固件、预览模块和九宫格。字体授权在 [licenses](../firmware/licenses/)。
- 在 firmware 目录（先创建 .pio 目录）执行 `clang++ -std=c++17 -O2 src/display.cpp tools/pulse_preview.cpp -o .pio/pulse_preview.exe`，然后执行 `node tools/pulse_preview.js`，可在 `.pio/pulse.png` 查看九种画面。
- 在 firmware 目录（先创建 .pio 目录）执行 `clang++ -std=c++17 src/display.cpp tools/preview.cpp -o .pio/preview.exe`，运行 `.pio/preview.exe` 会校验中英文任务显示、滚动和字符回退，并把同一绘制程序的八个示例输出到 `.pio/preview.ppm`。
- 在 firmware 目录（先创建 .pio 目录）执行 `clang++ -std=c++17 tools/test_fade.cpp -o .pio/test_fade.exe`，运行 `.pio/test_fade.exe` 可验证帧解码、转场时序、背光恢复和计时器回绕。
