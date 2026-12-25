using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

namespace TinyScreen
{
    public partial class SettingsWindow
    {
        private bool networkDirty, updating;
        private List<Profile> profiles = new List<Profile>();
        private string profileSource, firmware;
        private static readonly string PairingKey = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"TinyScreen\control.key");
        private bool DeviceBusy { get { return updating || (state != null && (state.update != null || state.writingNetwork)); } }

        private void RefreshDevice()
        {
            var device = state.device;
            VersionText.Text = device == null ? "" : device.firmware ?? "不支持无线更新";
            Address.Text = "本机地址   " + ((state.addresses ?? new string[0]).FirstOrDefault() ?? "—");
            NoDevice.Visibility = device == null ? Visibility.Visible : Visibility.Collapsed;
            NoDevice.Text = state.linkState == "unstable" ? "小屏上报中断，正在检查连接" :
                state.linkState == "poll" ? "小屏正在轮询，等待推送恢复" :
                state.screenIp == null ? "小屏未连接" : "小屏未配对";
            ImportKey.IsEnabled = !DeviceBusy;
            ExportKey.IsEnabled = !DeviceBusy && File.Exists(PairingKey);
            Networks.Visibility = device == null ? Visibility.Collapsed : Visibility.Visible;
            Networks.IsEnabled = !DeviceBusy;
            if (!networkDirty && profileSource != Source()) LoadProfiles();
            if (state.update != null)
            {
                Transfer.Value = state.update.percent;
                Transfer.Visibility = Visibility.Visible;
                ShowResult(state.update.percent < 100 ? "正在写入 " + state.update.percent + "%" : "正在重启并验证固件…");
            }
            else if (!updating && Transfer.Visibility == Visibility.Visible)
            {
                Transfer.Visibility = Visibility.Collapsed;
                ShowResult("");
            }
            Update.IsEnabled = !DeviceBusy && device != null && device.firmware != null;
            Pick.IsEnabled = ClearFile.IsEnabled = !DeviceBusy;
        }

        private string Source()
        {
            var device = state.device;
            return device == null ? "" : Service.Json(device.profiles.Select(p => new[] { p.ssid, p.server }).ToArray());
        }

        private void LoadProfiles()
        {
            profileSource = Source();
            profiles = state.device == null ? new List<Profile>() : Service.Copy(state.device.profiles);
            // An empty string tells the firmware to retain this SSID's saved key.
            foreach (var profile in profiles) profile.key = "";
            networkDirty = false;
            DrawProfiles();
        }

        private void ChangeNetwork() { networkDirty = true; UpdateButtons(); }

        private Button NetworkAction(string label, string title, string style, Action action)
        {
            var button = new Button { Style = (Style)FindResource(style), Content = label, ToolTip = title };
            AutomationProperties.SetName(button, title);
            button.Click += delegate { action(); };
            return button;
        }

        private void DrawProfiles()
        {
            Profiles.Children.Clear();
            foreach (var profile in profiles)
            {
                int index = profiles.IndexOf(profile);
                var panel = new StackPanel();
                var head = new DockPanel { Margin = new Thickness(0,0,0,6) };
                var actions = new StackPanel { Orientation = Orientation.Horizontal };
                DockPanel.SetDock(actions, Dock.Right);
                head.Children.Add(actions);
                var title = new TextBlock { Text = "网络 " + (index+1), FontWeight = FontWeights.DemiBold,
                    VerticalAlignment = VerticalAlignment.Center };
                head.Children.Add(title);
                var active = new TextBlock { Text = "当前连接", Foreground = Green, Margin = new Thickness(14,0,0,0),
                    VerticalAlignment = VerticalAlignment.Center, Visibility = profile.ssid == state.device.active ?
                    Visibility.Visible : Visibility.Collapsed };
                head.Children.Add(active);
                panel.Children.Add(head);

                foreach (int delta in new[] {-1,1})
                {
                    int target = index+delta;
                    var arrow = NetworkAction(delta < 0 ? "\uE74A" : "\uE74B", delta < 0 ? "上移" : "下移", "Arrow", delegate {
                        profiles.RemoveAt(index);
                        profiles.Insert(target, profile);
                        ChangeNetwork();
                        DrawProfiles();
                    });
                    arrow.IsEnabled = target >= 0 && target < profiles.Count;
                    actions.Children.Add(arrow);
                }
                var remove = NetworkAction("移除", "移除网络", "Flat", delegate {
                    profiles.Remove(profile);
                    ChangeNetwork();
                    DrawProfiles();
                });
                remove.IsEnabled = profiles.Count > 1;
                actions.Children.Add(remove);

                var ssid = new TextBox { Text = profile.ssid, MaxLength = 32 };
                var password = new PasswordBox { Password = profile.key ?? "", MaxLength = 64 };
                var address = new TextBox { Text = profile.server, MaxLength = 21 };
                var passwordRow = Field("Wi-Fi 密码", password, 48);
                Action updateLabel = delegate {
                    bool known = state.device != null && state.device.profiles.Any(p => p.ssid == profile.ssid);
                    ((TextBlock)passwordRow.Children[0]).Text = known && String.IsNullOrEmpty(profile.key) ? "密码（沿用原密码）" : "Wi-Fi 密码";
                };
                updateLabel();
                ssid.TextChanged += delegate {
                    profile.ssid = ssid.Text;
                    active.Visibility = state.device != null && profile.ssid == state.device.active ? Visibility.Visible : Visibility.Collapsed;
                    updateLabel();
                    ChangeNetwork();
                };
                password.PasswordChanged += delegate { profile.key = password.Password; updateLabel(); ChangeNetwork(); };
                address.TextChanged += delegate { profile.server = address.Text; ChangeNetwork(); };
                panel.Children.Add(Field("Wi-Fi 名称", ssid, 48));
                panel.Children.Add(passwordRow);
                panel.Children.Add(Field("服务 IP 与端口", address, 48));
                Profiles.Children.Add(new Border { Child = panel, Style = (Style)FindResource("Card"),
                    Padding = new Thickness(18,10,18,15), Margin = new Thickness(0,0,0,14) });
            }
            Add.IsEnabled = profiles.Count < 5;
            UpdateButtons();
        }

        private void AddClick(object sender, RoutedEventArgs e)
        {
            profiles.Add(new Profile { ssid = "", key = "", server = state.addresses.FirstOrDefault() ??
                (profiles.Count > 0 ? profiles[0].server : "") });
            ChangeNetwork();
            DrawProfiles();
            Scroller.ScrollToEnd();
        }

        private void ShowResult(string message)
        {
            Result.Text = message;
            Result.Visibility = message.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
        }

        private void SelectFile(string file)
        {
            firmware = file;
            FileName.Text = Path.GetFileName(file);
            FileName.Visibility = ClearFile.Visibility = file == null ? Visibility.Collapsed : Visibility.Visible;
            Update.Content = file == null ? "安装本机固件" : "安装所选固件";
            ShowResult("");
        }

        private void PickClick(object sender, RoutedEventArgs e)
        {
            var dialog = new OpenFileDialog { Filter = "MG01 固件 (*.bin)|*.bin", CheckFileExists = true };
            if (dialog.ShowDialog(this) == true) SelectFile(dialog.FileName);
        }

        private void ClearClick(object sender, RoutedEventArgs e) { SelectFile(null); }

        private void ExportKeyClick(object sender, RoutedEventArgs e)
        {
            var dialog = new SaveFileDialog { FileName = "TinyScreen.key", Filter = "配对密钥 (*.key)|*.key" };
            if (!Confirm("持有密钥的人可以管理小屏。确认导出配对密钥？") || dialog.ShowDialog(this) != true) return;
            try
            {
                File.Copy(PairingKey, dialog.FileName, true);
                Notify("密钥已导出");
            }
            catch (Exception ex) { Report(ex); }
        }

        private async void ImportKeyClick(object sender, RoutedEventArgs e)
        {
            var dialog = new OpenFileDialog { Filter = "配对密钥 (*.key)|*.key" };
            if (dialog.ShowDialog(this) != true || DeviceBusy) return;
            if (!Confirm(online ? "导入配对密钥并重启电脑服务？" : "导入配对密钥？")) return;
            powerBusy = true;
            generation++;
            RestartService.IsEnabled = Power.IsEnabled = Editor.IsEnabled = false;
            try
            {
                if (new FileInfo(dialog.FileName).Length != 32) throw new IOException("无效的配对密钥");
                Directory.CreateDirectory(Path.GetDirectoryName(PairingKey));
                string temp = PairingKey + ".new";
                File.Copy(dialog.FileName, temp, true);
                if (File.Exists(PairingKey)) File.Replace(temp, PairingKey, PairingKey + ".bak");
                else File.Move(temp, PairingKey);
                if (online) await service.Script("Start-TinyScreen", "-Restart", "密钥已导入，请重新启动服务");
                Notify("密钥已导入");
            }
            catch (Exception ex) { Report(ex); }
            finally { powerBusy = false; }
            await Refresh();
        }

        private async void UpdateClick(object sender, RoutedEventArgs e)
        {
            if (DeviceBusy || !Confirm("安装“" + (Path.GetFileName(firmware) ?? "本机固件") + "”并重启小屏？请保持供电。")) return;
            updating = true;
            generation++;
            refreshing = false;
            poll.Interval = TimeSpan.FromSeconds(1);
            RefreshDevice();
            UpdateButtons();
            ShowResult("正在检查固件…");
            try
            {
                State result;
                if (firmware == null) result = await service.Post("ota", new {});
                else
                {
                    var file = new FileInfo(firmware);
                    if (file.Length < 4120 || file.Length > 1048576 || !file.Extension.Equals(".bin", StringComparison.OrdinalIgnoreCase))
                        throw new IOException("请选择有效的 .bin 固件，最大 1 MiB");
                    result = await service.Post("ota/file", File.ReadAllBytes(firmware));
                }
                ShowResult(result.message);
            }
            catch (Exception ex) { ShowResult(ex.Message); }
            finally
            {
                Transfer.Visibility = Visibility.Collapsed;
                updating = false;
                poll.Interval = TimeSpan.FromSeconds(3);
            }
            await Refresh();
        }
    }
}
