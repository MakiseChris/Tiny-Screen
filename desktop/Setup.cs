using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("TinyScreen 安装程序")]
[assembly: AssemblyProduct("TinyScreen")]
[assembly: AssemblyVersion("1.4.0.0")]

internal static class Setup
{
    private static readonly string Programs = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
    private static readonly string Exe = Path.Combine(Programs, @"TinyScreen\TinyScreen.exe");

    private static void Extract(string directory)
    {
        if (Directory.Exists(directory)) throw new IOException("解压目录已存在。");
        Directory.CreateDirectory(directory);
        var prefix = Path.GetFullPath(directory).TrimEnd('\\') + "\\";
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read))
        {
            foreach (var entry in zip.Entries)
            {
                var file = Path.GetFullPath(Path.Combine(directory, entry.FullName));
                if (!file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                if (entry.Name.Length == 0) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                entry.ExtractToFile(file);
            }
        }
    }

    private static void Install(bool codex, bool antigravity)
    {
        string stage = Path.Combine(Programs, "TinyScreen-Setup-" + Guid.NewGuid().ToString("N"));
        try
        {
            Extract(stage);
            var script = Path.Combine(stage, "Install-Desktop.ps1");
            var start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,
                @"WindowsPowerShell\v1.0\powershell.exe"),
                "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File \"" + script + "\" -Install" +
                (codex ? " -Codex" : "") + (antigravity ? " -Antigravity" : "")) {
                WorkingDirectory = stage, UseShellExecute = false, CreateNoWindow = true
            };
            // A parent PowerShell 7 session can shadow Windows PowerShell's built-in modules.
            start.EnvironmentVariables.Remove("PSModulePath");
            using (var child = Process.Start(start))
            {
                child.WaitForExit();
                if (child.ExitCode != 0)
                {
                    var report = Path.Combine(stage, "install-error.txt");
                    string detail = File.Exists(report) ? File.ReadAllText(report) : "请检查安装目录和 Windows PowerShell 权限。";
                    throw new IOException("安装未完成。\n" + detail);
                }
            }
        }
        finally
        {
            if (Directory.Exists(stage) && Path.GetDirectoryName(Path.GetFullPath(stage)) == Programs)
            {
                try { Directory.Delete(stage, true); } catch (IOException) { }
            }
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool quiet = args.Length > 0;
        try
        {
            if (args.Length == 2 && args[0] == "--extract") { Extract(args[1]); return 0; }
            bool first;
            using (var guard = new Mutex(true, @"Local\TinyScreen-Setup", out first))
            {
                if (!first) throw new IOException("安装程序正在运行。");
                if (quiet)
                {
                    if (args.Length != 1 || args[0] != "--quiet") return 2;
                    Install(false, false);
                    return 0;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                bool upgrade = File.Exists(Exe);
                var form = new Form {
                    Text = "TinyScreen", Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
                    Font = new Font("Microsoft YaHei UI", 11), BackColor = Color.White,
                    FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false,
                    MinimizeBox = false, StartPosition = FormStartPosition.CenterScreen,
                    ClientSize = new Size(404, 263), AutoScaleMode = AutoScaleMode.Dpi
                };
                var title = new Label { Text = upgrade ? "更新 TinyScreen" : "安装 TinyScreen",
                    Font = new Font(form.Font.FontFamily, 17, FontStyle.Bold), AutoSize = true, Left = 24, Top = 22 };
                var codex = new CheckBox { Text = "Codex 通知、日志恢复与额度", AutoSize = true, Left = 30, Top = 86 };
                var agy = new CheckBox { Text = "Antigravity 通知、日志恢复与额度", AutoSize = true, Left = 30, Top = 125 };
                var install = new Button { Text = upgrade ? "更新并打开" : "安装并打开", Left = 28, Top = 190,
                    Width = 348, Height = 45, BackColor = Color.FromArgb(82,69,217), ForeColor = Color.White,
                    FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand };
                install.FlatAppearance.BorderSize = 0;
                form.Controls.AddRange(new Control[] { title, codex, agy, install });
                form.AcceptButton = install;
                form.FormClosing += delegate(object o, FormClosingEventArgs e) { if (!install.Enabled) e.Cancel = true; };
                install.Click += async delegate {
                    bool enableCodex = codex.Checked, enableAgy = agy.Checked;
                    string label = install.Text;
                    install.Enabled = codex.Enabled = agy.Enabled = false;
                    install.Text = "正在安装…";
                    try
                    {
                        await Task.Run(() => Install(enableCodex, enableAgy));
                        Process.Start(Exe);
                        install.Enabled = true;
                        form.Close();
                    }
                    catch (Exception error)
                    {
                        MessageBox.Show(form, error.Message, "TinyScreen", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        install.Text = label;
                        install.Enabled = codex.Enabled = agy.Enabled = true;
                    }
                };
                Application.Run(form);
                return 0;
            }
        }
        catch (Exception ex)
        {
            if (!quiet) MessageBox.Show(ex.Message, "TinyScreen", MessageBoxButtons.OK, MessageBoxIcon.Error);
            if (quiet) Console.Error.WriteLine(ex.Message);
            return 1;
        }
    }
}
