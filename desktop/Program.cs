using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;

[assembly: AssemblyTitle("TinyScreen 设置")]
[assembly: AssemblyProduct("TinyScreen")]
[assembly: AssemblyVersion("1.5.0.0")]

namespace TinyScreen
{
    internal static class Program
    {
        [DllImport("user32.dll", CharSet=CharSet.Unicode)]
        private static extern IntPtr FindWindow(string type, string name);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);

        [STAThread]
        public static int Main()
        {
            try
            {
                var exe = Assembly.GetExecutingAssembly().Location;
                var folder = Path.GetDirectoryName(exe);
                var root = Path.Combine(folder, "engine");
                if (!File.Exists(Path.Combine(root, "server.js")) || !File.Exists(Path.Combine(root, "node.exe")))
                    throw new IOException("TinyScreen 运行文件缺失，请重新安装。");
                bool first;
                using (var mutex = new Mutex(true, @"Local\TinyScreen-Settings-8765", out first))
                {
                    if (!first)
                    {
                        IntPtr window = FindWindow(null, "TinyScreen 设置");
                        if (IsIconic(window)) ShowWindow(window, 9);
                        SetForegroundWindow(window);
                        return 0;
                    }
                    return new Application().Run(new SettingsWindow(root));
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.GetBaseException().Message, "TinyScreen", MessageBoxButton.OK, MessageBoxImage.Error);
                return 1;
            }
        }
    }
}
