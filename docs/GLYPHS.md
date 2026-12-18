# 字模和预览工具

以下命令以项目根目录为起点，另有标明时切换至 firmware 目录。

运行 `node previews/themes.js --readme` 可以重新生成首页的复古掌机、极简点阵和终端监视九宫格，输出到 `docs/themes/`。Pulse 使用下方的固件预览工具生成。

- `src/atlas.bin` 和 `src/atlas.h` 已生成，普通编译无需下载字体。需要再生成时，将 [@fontsource/inter 5.3.2](https://www.npmjs.com/package/@fontsource/inter/v/5.3.2) 解压到 `fonts/package`，将 [Fusion Pixel 12px monospaced TTF](https://github.com/TakWolf/fusion-pixel-font/releases/tag/2026.11.10) 解压到 `fonts/fusion`。安装 Pillow、fonttools、brotli 后执行 `python firmware/tools/fonts.py fonts`，再清理并重新编译。字体授权在 [licenses](../firmware/licenses/)。
- 在 firmware 目录（先创建 .pio 目录）执行 `clang++ -std=c++17 -O2 src/display.cpp tools/pulse_preview.cpp -o .pio/pulse_preview.exe`，然后执行 `node tools/pulse_preview.js`，可在 `.pio/pulse.png` 查看九种画面。
- 在 firmware 目录（先创建 .pio 目录）执行 `clang++ -std=c++17 src/display.cpp tools/preview.cpp -o .pio/preview.exe`，运行 `.pio/preview.exe` 会校验中英文任务显示、滚动和字符回退，并把同一绘制程序的八个示例输出到 `.pio/preview.ppm`。
- 在 firmware 目录（先创建 .pio 目录）执行 `clang++ -std=c++17 tools/test_fade.cpp -o .pio/test_fade.exe`，运行 `.pio/test_fade.exe` 可验证帧解码、转场时序、背光恢复和计时器回绕。
