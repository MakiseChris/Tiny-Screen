using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace TinyScreen
{
    public class AgentInfo
    {
        public bool cli { get; set; }
        public bool app { get; set; }
        public string hook { get; set; }
        public bool owned { get; set; }
        public bool paused { get; set; }
    }

    public class AgentSnapshot
    {
        public AgentInfo codex { get; set; }
        public AgentInfo antigravity { get; set; }
        public string error { get; set; }
    }

    public class QuotaStatus
    {
        public string mode { get; set; }
        public long at { get; set; }
    }

    public partial class SettingsWindow
    {
        private AgentSnapshot agents;
        private bool agentBusy;
        private static readonly Brush Amber = new SolidColorBrush(Color.FromRgb(225,144,32));

        private static string AgentName(string agent) { return agent == "codex" ? "Codex" : "Antigravity"; }

        private static object StatusRow(string label, string value, Brush dot)
        {
            return new { Label = label, Value = value, Dot = dot };
        }

        private object QuotaRow(string id, AgentInfo info)
        {
            const string label = "额度获取";
            if (info.paused) return StatusRow(label,"已暂停",Grey);
            if (!online) return StatusRow(label,"服务已停止",Grey);
            var slide = state.config.pages.First(p => p.id == (id == "codex" ? "codex" : "agy"));
            QuotaStatus quota;
            if (state.quotas == null || !state.quotas.TryGetValue(id,out quota))
                return StatusRow(label,"暂无数据",Grey);
            if (!slide.enabled)
                return StatusRow(label,quota.at > 0 ? "轮播已关闭 · 有缓存" : "轮播已关闭",Grey);
            if (quota.mode == "loading") return StatusRow(label,"获取中…",Amber);
            if (quota.mode == "error") return StatusRow(label,quota.at > 0 ? "更新失败 · 使用缓存" : "获取失败",Amber);
            if (quota.at > 0)
            {
                var time = new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(quota.at).ToLocalTime();
                string stamp = time.ToString(time.Date == DateTime.Today ? "HH:mm" : "MM/dd HH:mm");
                bool fresh = quota.mode == "ready";
                return StatusRow(label,(fresh ? "已获取 · " : "缓存 · ") + stamp,fresh ? Green : Amber);
            }
            if (!info.cli) return StatusRow(label,id == "antigravity" ? "未检测到 agy" : "等待会话数据",Amber);
            if (state.device == null) return StatusRow(label,id == "codex" ? "等待会话或小屏连接" : "等待小屏连接",Grey);
            return StatusRow(label,"等待数据",Grey);
        }

        private object Card(string id, AgentInfo info)
        {
            bool installed = info.app || info.cli;
            bool partial = info.hook == "partial";
            bool external = info.hook == "external";
            bool invalid = info.hook == "invalid";
            bool connected = info.hook == "ready" && !info.paused;
            string hook = invalid ? "配置无法读取" : external ? "其他安装的钩子" :
                partial ? "配置不完整" : connected ? "已配置" : info.paused ? "已断开" : "未配置";
            var icon = new Slide { id = id == "codex" ? "codex" : "agy" };
            return new {
                Agent = id, Title = AgentName(id), Icon = icon.Icon,
                Tint = id == "codex" ? "#E9E7FF" : "#E2F0FF",
                Accent = id == "codex" ? "#5245D9" : "#286EB7",
                Disconnect = info.owned ? Visibility.Visible : Visibility.Collapsed,
                Connect = !connected && !external && !invalid ? Visibility.Visible : Visibility.Collapsed,
                ConnectLabel = partial ? "补全接入" : "接入",
                Rows = new[] {
                    StatusRow("客户端",installed ? "已安装" : "未检测到",installed ? Green : Grey),
                    StatusRow("通知钩子",hook,connected ? Green : invalid || partial || external ? Amber : Grey),
                    QuotaRow(id,info)
                }
            };
        }

        private void DisplayAgents()
        {
            if (tab != 4 || agents == null) return;
            CodexCard.Content = Card("codex",agents.codex);
            AntigravityCard.Content = Card("antigravity",agents.antigravity);
        }

        private async void CheckAgents(string action, string agent = null, bool manual = false)
        {
            if (agentBusy) return;
            agentBusy = true;
            UpdateButtons();
            try
            {
                agents = await service.Agents(action,agent);
                if (manual && tab == 4) await Refresh();
                DisplayAgents();
                if (tab == 4)
                {
                    if (action == "connect") Notify(AgentName(agent) + " 已接入");
                    else if (action == "disconnect") Notify(AgentName(agent) + " 已断开");
                    else if (manual) Notify("检测完成");
                }
            }
            catch (Exception ex) { Report(ex); }
            finally { agentBusy = false; UpdateButtons(); }
        }

        private void ConnectAgent(object sender, RoutedEventArgs e)
        {
            CheckAgents("connect",(string)((Button)sender).Tag);
        }

        private void DisconnectAgent(object sender, RoutedEventArgs e)
        {
            string agent = (string)((Button)sender).Tag;
            if (Confirm("断开 " + AgentName(agent) + "？将暂停任务提醒和额度更新，保留轮播设置。"))
                CheckAgents("disconnect",agent);
        }

        private void DetectAgentsClick(object sender, RoutedEventArgs e)
        {
            CheckAgents("inspect",null,true);
        }
    }
}
