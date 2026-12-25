using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.NetworkInformation;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace TinyScreen
{
    // Names mirror the local /manage API. UI-only properties never go on the wire.
    public class Slide
    {
        public string id { get; set; }
        public int seconds { get; set; }
        public bool enabled { get; set; }
        [ScriptIgnore] public string Title { get { return Settings.Names[id]; } }
        [ScriptIgnore] public string Icon
        {
            get
            {
                switch (id)
                {
                    case "clock": return "M9,1 A8,8 0 1 1 8.99,1 Z M9,5 L9,9 12,11";
                    case "codex": return "M5,4 L1,9 5,14 M13,4 L17,9 13,14 M11,2 L7,16";
                    case "agy": return "M1,16 L9,1 17,16 9,12 Z";
                    case "weather": return "M5,15 C-1,15 -1,8 4,7 C5,-1 15,0 15,8 C20,8 20,15 15,15 Z";
                    case "network": return "M1,7 L5,3 9,7 M5,3 L5,16 M10,12 L14,16 18,12 M14,16 L14,3";
                    default: return "M17,11 A8,8 0 1 1 7,1 A8,8 0 0 0 17,11 Z";
                }
            }
        }
    }

    public class Settings
    {
        public static readonly Dictionary<string,string> Names = new Dictionary<string,string> {
            {"clock","时钟"}, {"codex","Codex 额度"}, {"agy","Antigravity 额度"},
            {"network","电脑网速"}, {"weather","天气"}, {"quiet","静默页"},
            {"approval","等待审批"}, {"input","等待回复"}, {"choice","等待选择"},
            {"working","工作中"}, {"done","已完成"}, {"error","运行异常"}, {"stale","长时间无更新"}
        };
        public ObservableCollection<Slide> pages { get; set; }
        public string clockStyle { get; set; }
        public string city { get; set; }
        public int brightness { get; set; }
        public int dim { get; set; }
        public bool night { get; set; }
        public int from { get; set; }
        public int to { get; set; }
        public int warn { get; set; }
        public int danger { get; set; }
        public Dictionary<string,string> labels { get; set; }

        // Reflection and JSON property order can change after WPF first binds the
        // controls. Only the order of slides matters, not the order of fields.
        public bool Matches(Settings other)
        {
            return other != null && clockStyle == other.clockStyle && city == other.city &&
                brightness == other.brightness && dim == other.dim && night == other.night &&
                from == other.from && to == other.to && warn == other.warn && danger == other.danger &&
                pages.Count == other.pages.Count && pages.Zip(other.pages, (a,b) =>
                    a.id == b.id && a.enabled == b.enabled && a.seconds == b.seconds).All(same => same) &&
                labels.Count == other.labels.Count &&
                labels.All(pair => other.labels.ContainsKey(pair.Key) && other.labels[pair.Key] == pair.Value);
        }
    }

    public class Profile
    {
        public string ssid { get; set; }
        public string key { get; set; }
        public string server { get; set; }
    }

    public class Device
    {
        public string active { get; set; }
        public string firmware { get; set; }
        public string ip { get; set; }
        public List<Profile> profiles { get; set; }
    }

    public class Progress { public int percent { get; set; } }
    public class Theme { public string id { get; set; } public string name { get; set; } }
    public class Instance { public int pid { get; set; } public string entry { get; set; } }

    public class UsageDay
    {
        public string day { get; set; }
        public string agent { get; set; }
        public long input { get; set; }
        public long output { get; set; }
        public long ms { get; set; }
    }

    public class State
    {
        public UsageDay[] statistics { get; set; }
        public Settings config { get; set; }
        public Settings defaults { get; set; }
        public int brightness { get; set; }
        public Theme[] clockStyles { get; set; }
        public Dictionary<string,bool> sources { get; set; }
        public Device device { get; set; }
        public string screenIp { get; set; }
        public string linkState { get; set; }
        public Progress update { get; set; }
        public bool writingNetwork { get; set; }
        public Instance service { get; set; }
        public Dictionary<string,QuotaStatus> quotas { get; set; }
        public string[] addresses { get; set; }
        public string error { get; set; }
        public string message { get; set; }
        public string png { get; set; }
    }

    public class Service
    {
        private readonly string root;
        private static readonly HttpClient http = new HttpClient(new HttpClientHandler {
            AllowAutoRedirect = false, UseProxy = false, UseCookies = false
        }) {
            BaseAddress = new Uri("http://127.0.0.1:8765/manage/"),
            Timeout = TimeSpan.FromMinutes(5)
        };
        public Service(string folder) { root = folder; }

        public static string Json(object value) { return new JavaScriptSerializer().Serialize(value); }
        public static T Copy<T>(T value) { return new JavaScriptSerializer().Deserialize<T>(Json(value)); }

        private static State Decode(string json)
        {
            var value = new JavaScriptSerializer().Deserialize<State>(json);
            if (value == null) throw new IOException("服务没有响应");
            if (!String.IsNullOrEmpty(value.error)) throw new IOException(value.error);
            return value;
        }

        private static async Task<byte[]> Request(string route, object body = null)
        {
            using (var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, route))
            using (var timeout = new System.Threading.CancellationTokenSource(
                route.StartsWith("ota") ? 300000 : route == "networks" ? 15000 : 4000))
            {
                if (body != null)
                {
                    request.Headers.Add("X-TinyScreen", "settings");
                    if (body is byte[])
                    {
                        request.Content = new ByteArrayContent((byte[])body);
                        request.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
                    }
                    else request.Content = new StringContent(Json(body), Encoding.UTF8, "application/json");
                }
                using (var response = await http.SendAsync(request, timeout.Token))
                {
                    var bytes = await response.Content.ReadAsByteArrayAsync();
                    if (!response.IsSuccessStatusCode)
                    {
                        if (response.Content.Headers.ContentType != null &&
                            response.Content.Headers.ContentType.MediaType == "application/json")
                            Decode(Encoding.UTF8.GetString(bytes));
                        throw new IOException("无法访问本机服务");
                    }
                    return bytes;
                }
            }
        }

        public async Task<State> Read()
        {
            // Windows can spend several seconds reconnecting a pooled HTTP connection
            // immediately after Stop. Only request state if there is still a listener.
            try
            {
                var listeners = IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners();
                if (!Array.Exists(listeners, endpoint => endpoint.Port == http.BaseAddress.Port)) return null;
            }
            catch (NetworkInformationException) { /* Restricted environments can still use loopback HTTP. */ }
            try
            {
                var state = Decode(Encoding.UTF8.GetString(await Request("state")));
                if (state.config == null || state.clockStyles == null ||
                    (state.service != null && !String.Equals(state.service.entry, Path.Combine(root,"server.js"), StringComparison.OrdinalIgnoreCase)))
                    throw new IOException("8765 端口被其他服务占用");
                return state;
            }
            catch (HttpRequestException ex)
            {
                // Only connection refusal means stopped. Do not write offline through a timeout.
                for (Exception e = ex; e != null; e = e.InnerException)
                {
                    var socket = e as SocketException;
                    if (socket != null && socket.SocketErrorCode == SocketError.ConnectionRefused) return null;
                }
                throw;
            }
        }

        public async Task<State> Post(string route, object body)
        {
            return Decode(Encoding.UTF8.GetString(await Request(route, body)));
        }

        public async Task<byte[]> Preview(Settings config, string page, bool online)
        {
            if (online) return await Request("preview", new {config, page});
            return Convert.FromBase64String((await Offline("preview", config, page)).png);
        }

        public async Task<State> Offline(string action, Settings config = null, string page = null)
        {
            string node = Path.Combine(root, "node.exe");
            var result = await Run(node, "\"tools\\desktop-settings.js\"",
                "无法读取本地设置，请修复安装", Json(new {action, config, page}));
            return Decode(result);
        }

        public async Task<AgentSnapshot> Agents(string action, string agent)
        {
            var json = await Run(Path.Combine(root, "node.exe"), "\"tools\\agent-hooks.js\" --desktop",
                "无法检测应用接入状态", Json(new {action, agent}));
            var result = new JavaScriptSerializer().Deserialize<AgentSnapshot>(json);
            if (!String.IsNullOrEmpty(result.error)) throw new IOException(result.error);
            return result;
        }

        public Task<string> Script(string name, string args, string error)
        {
            var file = Path.Combine(root, "tools", name + ".ps1");
            return Run(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File \"" + file + "\" " + args,
                error, null, name != "Start-TinyScreen" || args == "-Stop");
        }

        private async Task<string> Run(string exe, string args, string error, string input, bool capture = true)
        {
            using (var process = new Process())
            {
                // A detached Node server inherits open handles from Windows PowerShell.
                // Never wait for EOF from the launcher when it starts that server.
                process.StartInfo = new ProcessStartInfo(exe, args) {
                    WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardInput = input != null, RedirectStandardOutput = capture,
                    RedirectStandardError = capture
                };
                if (capture) process.StartInfo.StandardOutputEncoding = Encoding.UTF8;
                process.StartInfo.EnvironmentVariables.Remove("NODE_PATH");
                process.StartInfo.EnvironmentVariables.Remove("NODE_OPTIONS");
                process.StartInfo.EnvironmentVariables.Remove("PSModulePath");
                process.Start();
                var output = capture ? process.StandardOutput.ReadToEndAsync() : Task.FromResult("");
                var errors = capture ? process.StandardError.ReadToEndAsync() : Task.FromResult("");
                if (input != null)
                {
                    var data = Encoding.UTF8.GetBytes(input);
                    await process.StandardInput.BaseStream.WriteAsync(data, 0, data.Length);
                    process.StandardInput.Close();
                }
                if (!await Task.Run(() => process.WaitForExit(45000)))
                {
                    process.Kill();
                    throw new IOException("操作超时，请重试");
                }
                if (process.ExitCode != 0)
                {
                    var detail = await errors;
                    if (detail.Contains("Device busy")) throw new IOException("小屏正在写入，请稍后重试");
                    if (detail.Contains("occupied by PID")) throw new IOException("8765 端口已被占用，未停止其他程序");
                    if (detail.Contains("name in use")) throw new IOException("自启动名称已被其他程序使用");
                    throw new IOException(error);
                }
                return (await output).Trim();
            }
        }
    }
}
