using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace TinyScreen
{
    public partial class SettingsWindow : Window
    {
        private readonly Service service;
        private readonly DispatcherTimer poll = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        private readonly DispatcherTimer frames = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        private readonly DispatcherTimer debounce = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(180) };
        private readonly DispatcherTimer clearFeedback = new DispatcherTimer { Interval = TimeSpan.FromSeconds(4) };
        private State state;
        private Settings draft, baseline;
        private string page = "clock";
        private int tab, generation, frame;
        private bool online, refreshing, powerBusy, saving, rendering, startupBusy;
        private bool? startupEnabled;
        private DateTime startupChecked;
        private static readonly Brush Green = new SolidColorBrush(Color.FromRgb(14,166,119));
        private static readonly Brush Grey = new SolidColorBrush(Color.FromRgb(161,171,190));

        public SettingsWindow(string root)
        {
            service = new Service(root);
            InitializeComponent();
            Width = Math.Min(Width, SystemParameters.WorkArea.Width);
            Height = Math.Min(Height, SystemParameters.WorkArea.Height);
            poll.Tick += async delegate { if (!refreshing && !powerBusy && !saving) await Refresh(); };
            frames.Tick += async delegate {
                if (online && !rendering && !debounce.IsEnabled && IsVisible && WindowState != WindowState.Minimized)
                    await Preview();
            };
            debounce.Tick += async delegate { debounce.Stop(); await Preview(); };
            clearFeedback.Tick += delegate { clearFeedback.Stop(); Feedback.Text = ""; };
            Editor.AddHandler(TextBoxBase.TextChangedEvent, new RoutedEventHandler(Edited));
            Editor.AddHandler(RangeBase.ValueChangedEvent, new RoutedPropertyChangedEventHandler<double>(Edited));
            Editor.AddHandler(ToggleButton.CheckedEvent, new RoutedEventHandler(Edited));
            Editor.AddHandler(ToggleButton.UncheckedEvent, new RoutedEventHandler(Edited));
            City.GotKeyboardFocus += delegate { SelectPage("weather"); };
            Activated += async delegate {
                if (IsLoaded && !startupBusy && (DateTime.Now-startupChecked).TotalSeconds > 30) await CheckStartup();
            };
        }

        private void OpenSharing(object sender, RoutedEventArgs e)
        {
            try { System.Diagnostics.Process.Start("http://127.0.0.1:8765/access.html"); }
            catch (Exception ex) { Report(ex); }
        }

        private async void OnLoaded(object sender, RoutedEventArgs e)
        {
            poll.Start();
            frames.Start();
            await Task.WhenAll(Refresh(), CheckStartup());
        }

        private void OnClosing(object sender, CancelEventArgs e)
        {
            if (saving || powerBusy || updating || agentBusy) { Notify("正在处理，请稍候"); e.Cancel = true; return; }
            if ((Changed || networkDirty) && !Confirm("放弃未保存的修改并关闭窗口？")) { e.Cancel = true; return; }
            poll.Stop();
            frames.Stop();
            debounce.Stop();
            clearFeedback.Stop();
        }

        private bool Confirm(string text)
        {
            return MessageBox.Show(this, text, "TinyScreen", MessageBoxButton.OKCancel,
                MessageBoxImage.Question, MessageBoxResult.Cancel) == MessageBoxResult.OK;
        }

        private void Notify(string text)
        {
            Feedback.Text = text;
            clearFeedback.Stop();
            clearFeedback.Start();
        }

        private void Report(Exception ex)
        {
            var message = ex is HttpRequestException || ex is TaskCanceledException ? "服务没有响应，请稍后重试" : ex.Message;
            MessageBox.Show(this, message, "TinyScreen", MessageBoxButton.OK, MessageBoxImage.Warning);
        }

        private async Task CheckStartup(string change = null)
        {
            if (startupBusy) return;
            startupBusy = true;
            Startup.IsEnabled = false;
            try
            {
                const string script = "Install-TinyScreen";
                if (change != null) await service.Script(script, change, "无法更改开机自启");
                string result = await service.Script(script, "-Status", "无法读取开机自启");
                if (result != "on" && result != "off") throw new IOException("无法读取开机自启");
                startupEnabled = result == "on";
                Startup.IsChecked = startupEnabled;
                if (change != null && startupEnabled != (change == ""))
                    throw new IOException("开机自启未更改");
                Startup.Content = "开机自启";
            }
            catch (Exception ex)
            {
                if (change != null) { Startup.IsChecked = startupEnabled; Report(ex); }
                else { startupEnabled = null; Startup.Content = "重试自启检测"; Startup.IsChecked = false; }
            }
            finally
            {
                Startup.IsEnabled = true;
                startupBusy = false;
                startupChecked = DateTime.Now;
            }
        }

        private async void StartupClick(object sender, RoutedEventArgs e)
        {
            await CheckStartup(startupEnabled.HasValue ? (Startup.IsChecked == true ? "" : "-Remove") : null);
        }

        private async void PowerClick(object sender, RoutedEventArgs e)
        {
            if (!Editor.IsEnabled && !powerBusy) { await Refresh(); return; }
            bool restart = sender == RestartService;
            if (powerBusy || saving || DeviceBusy || agentBusy || (restart && !online)) return;
            bool stop = online && !restart;
            powerBusy = true;
            generation++;
            RestartService.IsEnabled = Power.IsEnabled = Editor.IsEnabled = false;
            ServiceText.Text = restart ? "正在重启" : stop ? "正在停止" : "正在启动";
            try
            {
                await service.Script("Start-TinyScreen", restart ? "-Restart" : stop ? "-Stop" : "-Recover",
                    restart ? "重启失败，请检查 %LOCALAPPDATA%\\TinyScreen\\error.log" :
                    stop ? "无法停止服务，请检查进程权限" : "启动失败，请检查 %LOCALAPPDATA%\\TinyScreen\\error.log");
            }
            catch (Exception ex) { Report(ex); }
            finally { powerBusy = false; }
            await Refresh();
        }

        private async Task Refresh(bool reload = false)
        {
            int current = ++generation;
            refreshing = true;
            try
            {
                var next = await service.Read();
                bool live = next != null;
                bool switched = state == null || live != online;
                if (!live)
                    next = switched || reload ? await service.Offline("state") : state;
                if (generation != current) return;
                online = live;
                state = next;
                ServiceDot.Fill = live ? Green : Grey;
                ServiceText.Text = live ? "服务运行中" : "服务已停止";
                PowerText.Text = live ? "停止服务" : "启动服务";
                PowerIcon.Text = live ? "\uE71A" : "\uE768";
                Power.Foreground = live ? (Brush)FindResource("Ink") : (Brush)FindResource("Accent");
                DeviceDot.Fill = state.device != null || state.screenIp != null ? Green : Grey;
                Connection.Text = state.linkState == "unstable" ? "连接不稳" :
                    state.linkState == "poll" ? "HTTP 轮询" :
                    state.device != null ? "小屏在线" : state.screenIp != null ? "在线 · 未配对" : "未连接";
                Ip.Text = state.device == null ? state.screenIp ?? "—" : state.device.ip;
                Light.Text = live ? state.brightness + "%" : "—";
                if (draft == null || reload || (!Changed && !baseline.Matches(next.config)))
                    LoadDraft(next.config);
                else if (switched) SelectPage(page);
                RefreshDevice();
                DisplayStatistics();
                DisplayAgents();
                Editor.IsEnabled = true;
                UpdateButtons();
            }
            catch (Exception ex)
            {
                if (generation != current) return;
                ServiceText.Text = ex is IOException ? ex.Message : "服务连接失败";
                ServiceDot.Fill = Grey;
                PowerText.Text = "重试";
                PowerIcon.Text = "\uE72C";
                Power.IsEnabled = true;
                RestartService.IsEnabled = false;
                Editor.IsEnabled = false;
                DeviceDot.Fill = Grey;
                Connection.Text = "未连接";
                Ip.Text = Light.Text = "—";
            }
            finally { if (generation == current) refreshing = false; }
        }

        private void LoadDraft(Settings value)
        {
            baseline = state.config;
            draft = Service.Copy(value);
            Panels.DataContext = draft;
            Themes.Children.Clear();
            var icons = new Dictionary<string, string> {
                {"pulse","\uE9D9"}, {"pulseLarge","\uE8E8"}, {"pulseMono","\uE8CC"}, {"retro","\uE7FC"},
                {"retroLarge","\uE8E9"}, {"terminal","\uE756"}
            };
            foreach (var theme in state.clockStyles)
            {
                var content = new StackPanel { Orientation = Orientation.Vertical };
                if (icons.ContainsKey(theme.id))
                    content.Children.Add(new TextBlock { Text = icons[theme.id], FontFamily = new FontFamily("Segoe MDL2 Assets"),
                        FontSize = 18, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0,0,0,5) });
                content.Children.Add(new Viewbox { StretchDirection = StretchDirection.DownOnly,
                    Child = new TextBlock { Text = theme.name.Replace("默认 ", ""), FontSize = 14 },
                    HorizontalAlignment = HorizontalAlignment.Center });
                var button = new RadioButton { Style = (Style)FindResource("Theme"), Content = content,
                    IsChecked = draft.clockStyle == theme.id };
                AutomationProperties.SetName(button, theme.name);
                button.Click += delegate { draft.clockStyle = theme.id; SelectPage(page); UpdateButtons(); };
                Themes.Children.Add(button);
            }
            Labels.Children.Clear();
            foreach (var key in draft.labels.Keys.ToArray())
            {
                var input = new TextBox { MaxLength = 20, Text = draft.labels[key] };
                input.TextChanged += delegate { draft.labels[key] = input.Text; };
                input.GotKeyboardFocus += delegate { SelectPage(key); };
                Labels.Children.Add(Field(Settings.Names[key], input, 56));
            }
            SelectPage(page);
            UpdateButtons();
        }

        private static DockPanel Field(string title, Control input, int height)
        {
            var row = new DockPanel { Height = height };
            AutomationProperties.SetName(input, title);
            row.Children.Add(new TextBlock { Text = title, Width = 152, VerticalAlignment = VerticalAlignment.Center });
            row.Children.Add(input);
            return row;
        }

        private void SwitchTab(object sender, RoutedEventArgs e)
        {
            if (draft == null) return;
            tab = Tabs.Children.IndexOf((UIElement)sender);
            for (int i=0; i<Panels.Children.Count; i++)
                Panels.Children[i].Visibility = i == tab ? Visibility.Visible : Visibility.Collapsed;
            Feedback.Text = "";
            Scroller.ScrollToTop();
            SelectPage(tab == 2 ? "approval" : "clock");
            UpdateButtons();
            if (tab == 4) CheckAgents("inspect");
            DisplayStatistics();
        }

        private void PeriodChanged(object sender, RoutedEventArgs e)
        {
            DisplayStatistics();
        }

        private static string Rate(IEnumerable<UsageDay> rows)
        {
            long ms = rows.Sum(r => r.ms);
            return ms == 0 ? "—" : (1000.0 * rows.Sum(r => r.output) / ms).ToString("N1");
        }

        private void DisplayStatistics()
        {
            if (tab != 5 || state == null) return;
            var rows = state.statistics ?? new UsageDay[0];
            var today = DateTime.Today;
            var period = Week.IsChecked == true ? rows :
                rows.Where(r => r.day == today.ToString("yyyy-MM-dd")).ToArray();
            StatsNotice.Text = !online ? "启动服务后可查看本地统计" :
                state.statistics == null ? "请更新并重启本地服务" :
                period.Length == 0 ? "所选时段暂无用量，等待应用上报" : "";
            StatsBody.Visibility = online && state.statistics != null ? Visibility.Visible : Visibility.Collapsed;
            Summary.ItemsSource = new[] {
                new { Label="输入 Token", Value=period.Sum(r => r.input).ToString("N0") },
                new { Label="输出 Token", Value=period.Sum(r => r.output).ToString("N0") },
                new { Label="平均输出 · tok/s", Value=Rate(period) }
            };
            Breakdown.ItemsSource = new[] { "codex", "antigravity" }.Select(id => {
                var data = period.Where(r => r.agent == id).ToArray();
                return new {
                    Name=id == "codex" ? "Codex" : "Antigravity",
                    Input=data.Length == 0 ? "—" : data.Sum(r => r.input).ToString("N0"),
                    Output=data.Length == 0 ? "—" : data.Sum(r => r.output).ToString("N0"),
                    Speed=Rate(data)
                };
            }).ToArray();
            var days = Enumerable.Range(-6,7).Select(i => {
                var date = today.AddDays(i);
                var data = rows.Where(r => r.day == date.ToString("yyyy-MM-dd"));
                return new { Label=i == 0 ? "今天" : date.ToString("MM/dd"),
                    Input=data.Sum(r => r.input), Output=data.Sum(r => r.output) };
            }).ToArray();
            double scale = 86.0 / Math.Max(1, days.Max(d => d.Input + d.Output));
            Trend.ItemsSource = days.Select(d => new {
                d.Label, InHeight=d.Input * scale, OutHeight=d.Output * scale,
                Hint=String.Format("{0}   输入 {1:N0}   输出 {2:N0}",d.Label,d.Input,d.Output)
            }).ToArray();
        }

        private void PreviewSlide(object sender, RoutedEventArgs e)
        {
            SelectPage(((Slide)((Button)sender).DataContext).id);
        }

        private void MovePage(object sender, RoutedEventArgs e)
        {
            var button = (Button)sender;
            var item = (Slide)button.DataContext;
            int from = draft.pages.IndexOf(item), to = from + Int32.Parse((string)button.Tag);
            if (to < 0 || to >= draft.pages.Count) return;
            draft.pages.Move(from, to);
            SelectPage(item.id);
            UpdateButtons();
        }

        private void ToggleWorkPreview(object sender, RoutedEventArgs e)
        {
            SelectPage(page == "working" ? "clock" : "working");
        }

        private void StepPreview(object sender, RoutedEventArgs e)
        {
            if (draft == null) return;
            var ids = tab == 2 ? draft.labels.Keys.ToList() : draft.pages.Select(p => p.id).Concat(draft.labels.Keys).ToList();
            int index = ids.IndexOf(page) + Int32.Parse((string)((Button)sender).Tag);
            SelectPage(ids[(index + ids.Count) % ids.Count]);
        }

        private void SelectPage(string id)
        {
            page = id;
            WorkPreview.Content = id == "working" ? "预览时钟" : "预览工作页";
            frames.Interval = TimeSpan.FromMilliseconds(draft.labels.ContainsKey(id) ? 160 : id == "clock" ? 250 : 1000);
            SchedulePreview();
        }

        private void SchedulePreview()
        {
            frame++;
            debounce.Stop();
            debounce.Start();
        }

        private async Task Preview()
        {
            if (draft == null || powerBusy || !Editor.IsEnabled) return;
            if (rendering) { SchedulePreview(); return; }
            rendering = true;
            int request = ++frame;
            try
            {
                var bytes = await service.Preview(draft, page, online);
                if (frame != request) return;
                var bitmap = new BitmapImage();
                using (var stream = new MemoryStream(bytes))
                {
                    bitmap.BeginInit();
                    bitmap.CacheOption = BitmapCacheOption.OnLoad;
                    bitmap.StreamSource = stream;
                    bitmap.EndInit();
                }
                Screen.Source = bitmap;
                bool available;
                bool demo = page == "working" || (!draft.labels.ContainsKey(page) && page != "clock" && page != "quiet" &&
                    (state.sources == null || !state.sources.TryGetValue(page, out available) || !available ||
                    (page == "weather" && draft.city != state.config.city)));
                Caption.Text = Settings.Names[page] + (demo ? " · 示例" : "");
            }
            catch (Exception) { /* Keep the last valid frame during partial edits or a service transition. */ }
            finally { rendering = false; }
        }

        private static bool Invalid(DependencyObject root)
        {
            if (Validation.GetHasError(root)) return true;
            for (int i=0; i<VisualTreeHelper.GetChildrenCount(root); i++)
                if (Invalid(VisualTreeHelper.GetChild(root,i))) return true;
            return false;
        }

        private bool Changed { get { return draft != null && (!draft.Matches(baseline) || Invalid(Playlist) || Invalid(Display)); } }

        private void Edited(object sender, RoutedEventArgs e)
        {
            if (draft == null || tab == 3 || e.OriginalSource is RadioButton || e.OriginalSource is ProgressBar) return;
            // Let WPF finish its two-way binding update before comparing with the persisted draft.
            Dispatcher.BeginInvoke(new Action(UpdateButtons), DispatcherPriority.Background);
            SchedulePreview();
        }

        private void UpdateButtons()
        {
            bool deviceTab = tab == 3;
            bool agentsTab = tab == 4;
            DetectAgents.Visibility = agentsTab ? Visibility.Visible : Visibility.Collapsed;
            Reset.Visibility = Save.Visibility = agentsTab || tab == 5 ? Visibility.Collapsed : Visibility.Visible;
            StatsNote.Visibility = tab == 5 ? Visibility.Visible : Visibility.Collapsed;
            DetectAgents.IsEnabled = AgentsPanel.IsEnabled = !agentBusy;
            DetectAgents.Content = agentBusy ? "检测中…" : "重新检测";
            Power.IsEnabled = !powerBusy && !saving && !DeviceBusy && !agentBusy;
            RestartService.IsEnabled = online && Editor.IsEnabled && Power.IsEnabled;
            Reset.Content = deviceTab ? "撤销修改" : "恢复默认值";
            Save.Content = deviceTab ? "保存到小屏" : "保存设置";
            Reset.IsEnabled = !saving && (!deviceTab || networkDirty);
            Save.IsEnabled = !saving && (deviceTab ? networkDirty && state.device != null && !DeviceBusy : Changed);
        }

        private void ResetClick(object sender, RoutedEventArgs e)
        {
            if (tab == 3) { LoadProfiles(); return; }
            if (Confirm("将主题、轮播、亮度和提醒文案恢复为默认值？"))
            {
                LoadDraft(state.defaults);
                Notify("已恢复默认值，保存后生效");
            }
        }

        private async void SaveClick(object sender, RoutedEventArgs e)
        {
            if (saving) return;
            bool deviceTab = tab == 3;
            if (deviceTab && !Confirm("保存网络设置并重启小屏？")) return;
            saving = true;
            generation++;
            Panels.IsEnabled = Tabs.IsEnabled = false;
            UpdateButtons();
            try
            {
                if (deviceTab)
                {
                    if (profileSource != Source()) throw new IOException("小屏网络已变化，请撤销修改后重试");
                    await service.Post("networks", new { profiles });
                    networkDirty = false;
                    profileSource = null;
                    profiles.Clear();
                    Profiles.Children.Clear();
                    Notify("已保存，小屏正在重启");
                }
                else
                {
                    if (Invalid(Playlist) || Invalid(Display)) throw new IOException("请检查标红的数字");
                    if (online) await service.Post("config", draft);
                    else await service.Offline("config", draft);
                    Notify("设置已保存");
                }
                await Refresh(!deviceTab);
            }
            catch (Exception ex) { Report(ex); }
            finally
            {
                saving = refreshing = false;
                Panels.IsEnabled = Tabs.IsEnabled = true;
                UpdateButtons();
            }
        }
    }
}
