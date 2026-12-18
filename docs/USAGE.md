# TinyScreen 使用手册

[返回首页](../README.md) · [共享和数据说明](../SECURITY.md) · [MG01 开发与恢复](../firmware/README.md)

## Windows 桌面应用

在 Windows 10/11 x64 上，从源码[构建](../CONTRIBUTING.md)后，只需复制 **`TinyScreen-Setup.exe`** 到目标电脑并双击安装。安装包内置桌面应用、Node.js、服务、原生渲染组件和通用烧录页面，无需下载依赖、安装 npm 或保留源码目录。可按需勾选 Codex 和 Antigravity 通知，使用对应功能时仍需安装并登录相应客户端。若客户端提示信任钩子，请核对命令后确认。

首次安装会启动一次服务。从开始菜单或桌面打开 **TinyScreen**，窗口顶部可以启停服务、切换当前用户登录 Windows 后自动启动服务。关闭窗口不会停止服务。首次启动若 Windows 提示网络访问，请根据需要允许专用网络，以便局域网小屏连接。

| 设置页 | 可调整的内容 |
|---|---|
| 主题与轮播 | 界面主题、页面顺序、停留秒数和开关 |
| 屏幕与提醒 | 日间和夜间亮度、夜间时段、额度提醒阈值、天气城市 |
| 任务文案 | 审批、回复、选择、工作、完成、异常和长时间无更新时的标题 |
| 网络与固件 | 连接优先级、Wi-Fi 密码、服务 IP 和端口、本机或自选固件的无线更新 |
| 应用接入 | 查看 Codex 和 Antigravity 的客户端、通知钩子、额度获取状态，分别接入或断开 |

点页面名称或选中任务文案即可预览。前三页共用“保存设置”，服务停止时仍可预览和保存，启动时生效。联网设置需小屏在线，已保存的网络密码留空可沿用。“保存到小屏”会重启设备。

在「应用接入」点「接入」或「补全接入」，会为当前用户添加缺失的 TinyScreen 通知钩子。显示「已配置」表示在本机找到了对应命令，客户端如提示信任仍需确认。「重新检测」检查本机安装和钩子，并读取服务最近的额度状态，不主动查询账号。额度页开关在「主题与轮播」中。

「断开」只移除当前安装为该客户端配置的通知命令，同时暂停该客户端的任务恢复和额度更新。其他应用的钩子、配对和轮播设置会保留。重新接入后恢复原设置。服务停止时也能管理接入。

### 换电脑与升级

- **新电脑**　安装后先在「网络与固件」打开共享页面，选定网卡并生成新访问码。用原电脑的同一页面导出密钥，再到新电脑导入，妥善保管 `.key` 文件。原小屏需要改为连接新地址。还需在小屏填写新访问码，可用[设备热点配网](../firmware/README.md#已烧录设备配网)。未配对的通用固件可显示画面，远程修改 Wi-Fi 和无线更新需要对应的配对版固件和密钥。
- **升级旧版**　保留旧项目至首次迁移完成。安装程序在本机迁移已有显示配置、会话缓存、配对密钥和对应的个人固件，将旧的 TinyScreen 登录启动项和匹配的通知命令指向安装目录。个人文件不会进入通用安装包。4.7 起需通过 USB 更新旧固件，重新配网并填写访问码。
- **安装位置**　`%LOCALAPPDATA%\Programs\TinyScreen` 下的 `engine` 包含私有运行时、服务和 `notify_glance.js`。安装不会更改系统 PATH。用户配置、日志、密钥和可选的个人固件位于 `%LOCALAPPDATA%\TinyScreen`。新电脑如需无线升级，可选择对应的个人 `.bin` 文件。
- **卸载**　从 Windows「设置 → 应用 → 已安装的应用」卸载 TinyScreen，会停止该服务、移除其自启项、通知命令、安装文件和快捷方式，保留用户数据。

## 小屏设置

双击 [Test-Scenes.cmd](../Test-Scenes.cmd) 或在项目目录执行 `npm run demo:scenes`，给已配对的 4.7 小屏发送 15 步示例画面，每秒切换一次，含转场时间。按 Ctrl+C 可提前结束。测试到期或中断后恢复实时状态，真实审批和错误会优先显示。测试不改会话、额度或轮播设置。

在 Windows 开始菜单打开 **TinyScreen**。服务运行时也可打开 [网页版设备设置](http://localhost:8765/settings)，或点本机看板右上方的调节图标。管理接口仅接受本机请求。

在「空闲轮播」的「时钟与界面主题」中选择样式，点击页面名称或状态文案查看预览，再点击「保存显示设置」。默认 Pulse、复古掌机、极简点阵和终端监视都支持时钟、轮播、工作简报和任务状态。掌机和终端切页时内容淡出再淡入，两条分割线保持原来的位置和亮度。极简点阵用暖白和橙色圆点组成图形，切页时圆点沿弧线移动到新位置。已下线的主题自动回退到 Pulse，其他显示设置保留。

运行 `node previews/themes.js` 可重新生成离线动画预览 `previews/themes.html`。固件 4.6.1 起支持本地淡出淡入，4.6.3 起支持本地点阵移动和文字滑入滑出。切页时相同文字留在原位，变化的文字向上滚动。当前服务要求 4.7 或更新版本的配套固件。掉线天气显示上次同步的地点和最近成功更新的时间。

MG01 的 Pulse 界面使用纯黑背景。空闲页横向滑动，收到任务时波形上浮。等待审批时箭头从左侧推走波形，标题从右侧进入。完成时波形收拢成对勾，随后分层切回空闲页。其余场景保留柔和淡入淡出。完整效果需同时更新电脑服务和小屏固件。手机看板沿用原配色。

- **空闲轮播**　时钟默认 15 秒，Codex、Antigravity、电脑网速每页默认 8 秒。天气默认关闭，可手动开启并选择城市，默认每页 8 秒。点击名称可预览。Codex 主环优先显示 5 小时额度，缺失或过期时显示周额度，剩余 0% 仍算有效。下方显示另一窗口或重置时间。Antigravity 主区域显示 Gemini，底部优先显示 Claude / GPT 剩余额度。可以排序、关闭页面、改为静默页或修改城市。任务提醒会中断轮播，恢复空闲后从第一张可用页面开始。手机看板保留原来的静默空闲页。
- **额度**　百分比为各时间窗口的剩余比例，独立于 API 账单余额。只显示返回的窗口，已过重置时间的值会隐藏。默认低于 20% 时变橙，低于 10% 时变红。只有已配对小屏在线、对应额度页开启且未断开该应用时，服务才会主动查询。
- **Codex**　优先读取本机会话的用量事件，连续 30 分钟没有新记录时调用本机 Codex App Server 的 `account/rateLimits/read`。失败后分别等待 1、2、4 小时重试，最长间隔 4 小时。新日志会重置计时。
- **Antigravity**　使用本机已登录的 [Antigravity CLI 1.5.22 或更高版本](https://antigravity.google/docs/cli/commands/usage/) 执行 `agy usage --json`。请使用与桌面应用一致的账号，Gemini API 密钥登录不支持此命令。服务在首次需要数据、缓存满 30 分钟或额度窗口重置后查询。收到任务完成的 `Stop` 钩子后等待 30 秒。连续完成的任务合并查询，合并等待最多 5 分钟。两次查询至少间隔 5 分钟。失败时保留未过期的额度，依次等待 5、10、20、40、60 分钟重试，最长间隔 1 小时。重启服务会沿用缓存和重试时间。
- **网速和天气**　网速为 Windows 上带网关的有线和无线网卡合计，包含其他程序流量。天气来自 [Open-Meteo](https://open-meteo.com/)，每 15 分钟更新。缺少有效数据时自动跳页，若没有可展示内容则显示静默页。
- **亮度与提醒**　默认 23 点至次日 7 点降至 20%，其余时间 100%。支持修改审批、提问、选择、工作、完成、错误和久未更新的标题。运行时保存立即生效。安装版保存到 `%LOCALAPPDATA%\TinyScreen\settings.json`，源码版保存到 `.runtime/settings.json`。
- **[Wi-Fi 与服务](http://localhost:8765/settings#wifi)**　小屏配对后可保存 1 至 5 组网络。上移或下移调整优先级，每个网络可填写独立的电脑 IPv4 和服务端口，省略端口时使用 8765。已保存的网络密码留空即可沿用。点“保存到小屏”后设备会重启。若服务地址错误或设备已离线，可按[配网说明](../firmware/README.md)恢复。

## Windows 自启动与恢复

启用“开机自启”后，计划任务 `TinyScreen Agent Monitor` 会在当前 Windows 用户登录后启动服务，使用普通用户权限、后台运行，电池供电时也能启动。安装版由桌面应用管理，直接使用安装目录中的 Node.js。以下命令适用于单独从源码运行服务的开发环境，两种方式共用 8765 端口。

- **单次恢复**　双击 [Start-TinyScreen.cmd](../Start-TinyScreen.cmd)。服务健康时沿用现有实例，未运行时启动。若连续两次检查失败，脚本仅尝试重启命令行与本项目绝对路径匹配的 Node 进程。其他程序占用 8765 时会提示冲突。
- **强制重启**　在项目根目录运行 `.\Start-TinyScreen.cmd --restart`。适用于修改了服务代码或接口仍有响应但显示异常的情况。脚本不会创建新的自启动项。
- **查看状态**　打开 [健康检查](http://localhost:8765/health)。`screens` 是已连上 WebSocket 的小屏数，`active` 是未清除的任务数。HTTP 兼容模式下的设备不会计入 screens。
- **排查**　查看 `.runtime/error.log` 与 `.runtime/server.log`。脚本固定监听 8765，直接用 `npm start` 时可用环境变量 PORT 自定义端口。局域网监听由[连接设备页面](http://127.0.0.1:8765/access.html)控制。

从源码运行服务时，先安装 Node.js、执行 `npm ci`，再按需运行以下命令。安装器优先创建登录计划任务，系统不支持时使用当前用户的启动文件夹。

```powershell
# 注册自启动
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\Install-TinyScreen.ps1
# 取消自启动，保留当前正在运行的服务
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\Install-TinyScreen.ps1 -Remove
```

## 多会话与状态恢复

服务忽略无会话日志路径且带应用自动建议标记的 Codex 内部请求。按 Agent 和会话 ID 分开记录任务，使用回合 ID、工具调用 ID 与时间过滤迟到的回调。没有 ID 的旧脚本和手动命令共用一个独立位置。显示顺序为报错、待确认、已完成、工作中、空闲。同级任务默认每 5 秒轮播，点击网页只清除当前提醒。完成默认 10 秒后自动清除，等待确认和报错保留至处理，超过 24 小时未更新的会话会清理。

同一工作步骤的连续更新会在 320 毫秒内合并。网页与小屏显示运行时长、等待时长、结束时的耗时，空闲时显示电脑时钟。超过 5 分钟没有新活动时，工作状态会显示“长时间无更新”。可通过 `ROTATE_MS`、`STALE_MS` 和 `DONE_AUTO_CLEAR_MS` 调整，完成自动清除时间设为 0 可关闭自动清除。

主服务将状态快照保存到 `.runtime/sessions.json`。源码模式需先设置 TINYSCREEN_LOGS=1，安装版需接入对应应用。启用后每 2.5 秒增量检查已知会话的本地 JSONL，扫描 Codex 的开始、完成、中断事件及 Antigravity 的用户输入和最终回复。只跟踪常用目录与最近的日志，每次最多读取文件尾部 128 KiB。日志格式变化、服务长时间离线或记录不完整时可能无法补齐，钩子仍为主要事件来源。可用 `TINYSCREEN_LOGS=0` 关闭日志校准。无需启动 Codex App Server。

## HTTP API 与命令行用法

### HTTP 接口

以下例子在服务电脑运行。写入只允许本机 JSON 请求。其他设备查看和清屏时需用 X-TinyScreen-View 请求头提供访问码。网页使用同源 WebSocket，设备连接路径为 /mg01。

- **`POST /api/status`** — 更新看板状态并实时推送给所有已连接手机：
  ```json
  {
    "agent": "codex",
    "state": "your_turn",
    "task": "assignee-selection"
  }
  ```
  - `agent`: `"codex"` | `"antigravity"`（也支持任意自定义名称）
  - `state`: `"idle"` | `"working"` | `"your_turn"` | `"error"`
  - `task`: 当前项目名、任务名或简短错误信息
  - `sessionId` 和 `turnId` 用于区分会话和回合。`state` 也可使用 `approval` 和 `done`，未指定 `reason` 的 `your_turn` 按完成处理。
- **`GET /api/status`** — 查询当前状态
- **`POST /api/reset`** — 清除当前显示的任务，自动选择下一项。必须附上 `GET /api/status` 返回的 `X-TinyScreen-Version` 响应头值，提醒已变化会返回 HTTP 409。

PowerShell 测试示例：

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8765/api/status `
  -ContentType "application/json" `
  -Body '{"agent":"codex","state":"your_turn","task":"assignee-selection"}'
```

curl 测试示例：

```bash
curl -X POST http://127.0.0.1:8765/api/status \
  -H "Content-Type: application/json" \
  -d '{"agent":"antigravity","state":"your_turn","task":"TinyScreen"}'
```

### CLI 脚本用法（`notify_glance.js` / `notify_glance.py`）

两个脚本均为**零外部依赖**，参数完全一致（默认请求 `http://127.0.0.1:8765`，可通过 `--url` 或环境变量 `GLANCE_URL` 覆盖）：

```bash
# Codex 开始工作
node notify_glance.js working --agent codex --task "重构登录鉴权"

# Codex 等待你处理（手机切 Codex 靛蓝紫）
node notify_glance.js approval --agent codex --task "assignee-selection"

# Antigravity 开始工作
node notify_glance.js working --agent antigravity --task "TinyScreen · 优化心跳"

# Antigravity 等待你处理（手机切亮薄荷青）
node notify_glance.js approval --agent antigravity --task "TinyScreen"

# 报错提示（手机切正红）
node notify_glance.js error --agent codex --task "npm test 失败 (exit 1)"

# 手动切回空闲（纯黑 OLED 省电）
node notify_glance.js idle
```

> 加上 `--silent`（`-q`）后，即使 TinyScreen 服务端未启动也会静默返回退出码 `0`，非常适合放进自动化钩子。

---

## Codex 接入

### 方式 A（推荐）— 桌面客户端与新版 CLI 的原生生命周期钩子

Windows 桌面客户端（codex-cli 0.173.x）的 `hooks` 已默认启用。桌面端的 `codex-computer-use.exe` 已使用 `config.toml` 的 `notify` 字段，覆盖它会替换 computer-use 的通知命令。TinyScreen 可通过独立的 `~/.codex/hooks.json` 接收事件。

1. 将 [examples/codex-hooks.json](../examples/codex-hooks.json) 复制为 `~/.codex/hooks.json`。如果文件已存在，将模板中四个事件的条目追加到对应的 `hooks` 事件数组。
2. 确认各个 `command` 中的脚本路径与本机一致。Python 用户可将命令换为 `python3 "/path/to/TinyScreen/notify_glance.py" --codex-hook`，在 JSON 字符串中将路径两侧的双引号写为 `\"`。
3. 如果客户端弹出 Hook 信任提示，在 **Settings → Hooks** 放行对应命令。

模板中的四个处理器均使用 `"async": true`。Codex 0.173.0 会在后台运行通知命令，继续处理当前回合。

- 提交提示后，手机进入暗色 `working`，显示项目名与提示摘要。`PreToolUse` / `PostToolUse` 显示中文步骤摘要或文件名，工具提问时显示「等待你的选择」。
- 回合结束时，`Stop` 切到 Codex 靛蓝紫 `your_turn`（`#4F5CE0`）；如携带错误，则切到 `error` 并显示摘要。服务离线时脚本仍在 1.5 秒内以退出码 0 返回一行 `{}`。
- **关于自动审批与 `PermissionRequest`**：Codex 会在自动审批（Guardian）评估**之前**就触发 `PermissionRequest`，因此默认模板不包含该事件以避免自动审批时误报「等待审批」。若你关闭了自动审批、完全手动审批命令，可在 `hooks.json` 额外增加 `PermissionRequest` 并传入 `--codex-hook --alert-on-permission`。

### 方式 B — 纯 CLI 兼容配置（`~/.codex/config.toml`）

Codex CLI 的 `notify` 钩子会在每个回合结束（`agent-turn-complete`）或需要介入时自动调用外部命令，并将事件 JSON 作为最后一个命令行参数传入。`notify_glance.js` 和 `notify_glance.py` 均已内置自动识别与解析，会自动提取当前项目目录名与指令摘要并把手机切到 **Codex 靛蓝紫 `all done.`**。

编辑 `~/.codex/config.toml`（Windows 路径为 `%USERPROFILE%\.codex\config.toml`），在文件**顶层**加入：

```toml
# Windows 推荐（使用 node，正斜杠避免 TOML 转义问题）
notify = ["node", "/path/to/TinyScreen/notify_glance.js"]

# macOS / Linux 或 Python 3 环境也可使用：
# notify = ["python3", "/path/to/TinyScreen/notify_glance.py"]
```

说明：
- 若 TinyScreen 服务当时没有启动，钩子会在 1.5 秒内静默放行，可配合异步钩子使用。
- 如在本机自定义端口，可在系统环境变量中设置 `GLANCE_URL=http://127.0.0.1:9000`。

---

## Antigravity 接入

提供两种方式：**推荐方式 A（原生 Hooks，完全自动、不消耗 Token）**；也可以按需使用 **方式 B（Rules / Workflow 规则模板）**。

### 方式 A（推荐）：Antigravity 生命周期钩子 `hooks.json`

将模板合并到全局 `~/.gemini/config/hooks.json` 或项目的 `.agents/hooks.json`，并按本机位置调整脚本路径。[Antigravity 钩子模板](../examples/antigravity-hooks.json)

- `PreInvocation` 切到深午夜蓝 `working`，显示项目与提示摘要。
- `PreToolUse` 仅监听 `ask_question`、`update_focus` 和 `update_steps`。提问时手机切到亮薄荷青，执行时实时显示阶段摘要或 `[i/总数] 步骤标题`。
- `PostToolUse` 在执行后显示命令、文件编辑、搜索、子代理及工作流摘要。命令审批沿用 Antigravity 的原有流程。
- `Stop` 在正常结束时切到 `your_turn`，异常中止时切到 `error`，用户取消时切到 `idle`。

> 使用 Python 3 时可将命令改为 `python3 "/path/to/TinyScreen/notify_glance.py" --antigravity-hook`。

### 方式 B：Antigravity Agent Rules / Workflow 规则模板

如果你希望在特定项目中由 Agent 按规则主动上报自定义任务名，可将下方模板复制到项目根目录的 `GEMINI.md` 或 `AGENTS.md`（也可参考 `examples/antigravity-rule-GEMINI.md`）：

```markdown
## TinyScreen 状态看板同步

执行多步编码、调试或命令任务时，使用本地脚本同步状态到桌面监控屏（服务未启动时 `--silent` 会静默跳过，切勿因此中断任务）：

1. 开始处理任务前：
   `node "/path/to/TinyScreen/notify_glance.js" working --agent antigravity --task "<简短项目或任务名>" --silent`
2. 任务完成、等待用户审批或需要用户输入前：
   `node "/path/to/TinyScreen/notify_glance.js" your_turn --agent antigravity --task "<简短项目或任务名>" --silent`
3. 遇到阻塞错误时：
   `node "/path/to/TinyScreen/notify_glance.js" error --agent antigravity --task "<简短错误原因>" --silent`
```

---
