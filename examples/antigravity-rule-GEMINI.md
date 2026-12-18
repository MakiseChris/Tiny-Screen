# TinyScreen 状态看板同步规则（可复制到项目的 GEMINI.md / AGENTS.md 或 ~/.gemini/config/）

在执行需要多步操作、编写代码或运行命令的任务时，通过本地 TinyScreen 脚本同步状态到桌面副屏（如果服务未启动，`--silent` 会静默忽略，不要报错中断主任务）：

1. **开始处理任务时**：先执行一次状态更新为 `working`（带上简短项目/任务名）：
   ```bash
   node "/path/to/TinyScreen/notify_glance.js" working --agent antigravity --task "<简短项目或任务名>" --silent
   ```
2. **完成任务、需要用户确认/审批或等待下一步指示前**：更新状态为 `your_turn`：
   ```bash
   node "/path/to/TinyScreen/notify_glance.js" your_turn --agent antigravity --task "<简短项目或任务名>" --silent
   ```
3. **遇到无法自动解决的阻塞错误时**：更新状态为 `error` 并附简短错误原因：
   ```bash
   node "/path/to/TinyScreen/notify_glance.js" error --agent antigravity --task "<简短错误原因>" --silent
   ```

> 仅回答简单纯文本提问时无需调用；使用 Python 环境时可将 `node ".../notify_glance.js"` 替换为 `python3 "/path/to/TinyScreen/notify_glance.py"`。
