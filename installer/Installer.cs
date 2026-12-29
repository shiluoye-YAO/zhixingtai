/* 知行台安装器 / 卸载器（WinForms，.NET Framework 4.x）
 * 由 installer\build-installer.ps1 编译，应用本体以 zip 资源 ZxtPayload.zip 内嵌在本 exe 里。
 * 功能：
 *   安装：解压内嵌应用到 %LOCALAPPDATA%\Programs\Zhixingtai（可改目录）→ 复制安装器自身 → 创建桌面/开始菜单快捷方式
 *         → 写入「应用和功能」卸载项（HKCU）→ 可选启动；覆盖安装前自动备份，失败自动回滚；不碰用户数据目录。
 *   卸载：--uninstall [/quiet] [/purge-data] 或界面按钮 → 关闭正在运行的知行台 → 删快捷方式/注册表/程序目录；
 *         默认保留 %LOCALAPPDATA%\Zhixingtai 里的任务与设置（加 /purge-data 才删）。
 *   静默安装：--install [/quiet] [/target=目录] [/no-desktop] [/no-startmenu] [/launch]（供脚本/企业分发用）。
 *   安装目录里运行它=修复/重装；卸载后自动清理自身。
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ZhixingtaiInstaller
{
    static class Core
    {
        public static string DefaultTarget
        {
            get
            {
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Zhixingtai");
            }
        }

        public static string DataDir
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhixingtai"); }
        }

        public static string AppExeName { get { return "\u77e5\u884c\u53f0.exe"; } }
        public static string InstallerName { get { return "\u77e5\u884c\u53f0\u5b89\u88c5\u5668.exe"; } }
        public static string AppDisplayName { get { return "\u77e5\u884c\u53f0"; } }
        const string RegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Zhixingtai";
        const string ResourceName = "ZxtPayload.zip";

        public static void CopyDir(string src, string dst)
        {
            Directory.CreateDirectory(dst);
            foreach (string f in Directory.GetFiles(src))
            {
                File.Copy(f, Path.Combine(dst, Path.GetFileName(f)), true);
            }
            foreach (string d in Directory.GetDirectories(src))
            {
                CopyDir(d, Path.Combine(dst, Path.GetFileName(d)));
            }
        }

        static string ExtractPayload(string tempDir)
        {
            Directory.CreateDirectory(tempDir);
            byte[] bytes;
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName))
            {
                if (s == null) throw new Exception("\u5b89\u88c5\u5305\u635f\u574f\uff1a\u627e\u4e0d\u5230\u5185\u5d4c\u7684\u5e94\u7528\u6570\u636e");
                using (MemoryStream ms = new MemoryStream())
                {
                    s.CopyTo(ms);
                    bytes = ms.ToArray();
                }
            }
            string zipPath = Path.Combine(tempDir, "payload.zip");
            File.WriteAllBytes(zipPath, bytes);
            string extractDir = Path.Combine(tempDir, "payload");
            ZipFile.ExtractToDirectory(zipPath, extractDir);
            if (!File.Exists(Path.Combine(extractDir, AppExeName)))
            {
                string[] subs = Directory.GetDirectories(extractDir);
                if (subs.Length == 1 && File.Exists(Path.Combine(subs[0], AppExeName))) extractDir = subs[0];
            }
            if (!File.Exists(Path.Combine(extractDir, AppExeName)) || !File.Exists(Path.Combine(extractDir, "app", "index.html")))
            {
                throw new Exception("\u5b89\u88c5\u5305\u4e0d\u5b8c\u6574\uff1a\u7f3a\u5c11 " + AppExeName + " \u6216 app\\index.html");
            }
            return extractDir;
        }

        static string ReadVersion(string appDir)
        {
            try
            {
                string vf = Path.Combine(appDir, "VERSION");
                if (File.Exists(vf))
                {
                    string v = File.ReadAllText(vf).Trim();
                    if (v.Length > 0) return v;
                }
                string vj = Path.Combine(appDir, "app", "js", "version.js");
                if (File.Exists(vj))
                {
                    string t = File.ReadAllText(vj);
                    int i = t.IndexOf("ZXT_WEB_VERSION");
                    if (i >= 0)
                    {
                        int a = t.IndexOf('\'', i); int b = a >= 0 ? t.IndexOf('\'', a + 1) : -1;
                        if (a >= 0 && b > a) return t.Substring(a + 1, b - a - 1);
                    }
                }
            }
            catch { }
            Version asm = Assembly.GetExecutingAssembly().GetName().Version;
            return asm == null ? "0.0" : (asm.Major + "." + asm.Minor);
        }

        public static void CreateShortcut(string lnk, string targetExe, string workDir)
        {
            try
            {
                Type t = Type.GetTypeFromProgID("WScript.Shell");
                if (t == null) return;
                object sh = Activator.CreateInstance(t);
                object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
                Type st = sc.GetType();
                st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetExe });
                st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workDir });
                st.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { AppDisplayName });
                string icon = Path.Combine(workDir, "app.ico");
                st.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { (File.Exists(icon) ? icon : targetExe) + ",0" });
                st.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
                Marshal.FinalReleaseComObject(sc);
                Marshal.FinalReleaseComObject(sh);
            }
            catch { }
        }

        public static void RemoveShortcuts()
        {
            try { File.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppDisplayName + ".lnk")); } catch { }
            try
            {
                string prog = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                File.Delete(Path.Combine(prog, AppDisplayName + ".lnk"));
                string dir = Path.Combine(prog, AppDisplayName);
                string lnk = Path.Combine(dir, AppDisplayName + ".lnk");
                if (File.Exists(lnk)) File.Delete(lnk);
                if (Directory.Exists(dir) && Directory.GetFileSystemEntries(dir).Length == 0) Directory.Delete(dir);
            }
            catch { }
        }

        static long DirSize(string dir)
        {
            long n = 0;
            try
            {
                foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) { try { n += new FileInfo(f).Length; } catch { } }
            }
            catch { }
            return n;
        }

        public static void WriteUninstallEntry(string target, string version)
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RegPath))
                {
                    if (k == null) return;
                    string installer = Path.Combine(target, InstallerName);
                    k.SetValue("DisplayName", AppDisplayName);
                    k.SetValue("DisplayVersion", version);
                    k.SetValue("Publisher", AppDisplayName);
                    k.SetValue("InstallLocation", target);
                    string icon = Path.Combine(target, "app.ico");
                    k.SetValue("DisplayIcon", (File.Exists(icon) ? icon : Path.Combine(target, AppExeName)) + ",0");
                    k.SetValue("UninstallString", "\"" + installer + "\" --uninstall");
                    k.SetValue("QuietUninstallString", "\"" + installer + "\" --uninstall /quiet");
                    k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    long kb = DirSize(target) / 1024;
                    k.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, Math.Max(0, kb)), RegistryValueKind.DWord);
                }
            }
            catch { }
        }

        public static string ReadInstallLocation()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RegPath))
                {
                    if (k == null) return null;
                    object v = k.GetValue("InstallLocation");
                    return v == null ? null : Convert.ToString(v);
                }
            }
            catch { return null; }
        }

        public static void DeleteUninstallEntry()
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(RegPath, false); } catch { }
        }

        public static void KillAppIn(string target)
        {
            string exe = "";
            try { exe = Path.GetFullPath(Path.Combine(target, AppExeName)); } catch { }
            foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(AppExeName)))
            {
                try
                {
                    string path = "";
                    try { path = Path.GetFullPath(p.MainModule.FileName); } catch { }
                    if (exe.Length > 0 && string.Equals(path, exe, StringComparison.OrdinalIgnoreCase))
                    {
                        p.Kill();
                        p.WaitForExit(4000);
                    }
                }
                catch { }
            }
        }

        static void ScheduleDirCleanup(string dir, string selfPath)
        {
            try
            {
                if (!Directory.Exists(dir)) return;
                string qDir = dir.TrimEnd('\\');
                string args = "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"" + qDir + "\"";
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", args);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
        }

        public static string Install(string target, bool desktop, bool startMenu, Action<int, string> progress)
        {
            if (string.IsNullOrWhiteSpace(target)) target = DefaultTarget;
            target = Path.GetFullPath(target.Trim());
            string temp = Path.Combine(Path.GetTempPath(), "zxt-install-" + Guid.NewGuid().ToString("N"));
            bool hadExisting = false;
            string backup = Path.Combine(temp, "backup");
            try
            {
                if (progress != null) progress(5, "\u6b63\u5728\u89e3\u538b\u5b89\u88c5\u5305\u2026");
                string src = ExtractPayload(temp);
                string ver = ReadVersion(src);

                if (File.Exists(Path.Combine(target, AppExeName)))
                {
                    KillAppIn(target);
                }
                Directory.CreateDirectory(target);
                hadExisting = Directory.GetFileSystemEntries(target).Length > 0;
                if (hadExisting)
                {
                    if (progress != null) progress(20, "\u6b63\u5728\u5907\u4efd\u65e7\u7248\u672c\u2026");
                    CopyDir(target, backup);
                }
                try
                {
                    if (progress != null) progress(45, "\u6b63\u5728\u590d\u5236\u6587\u4ef6\u2026");
                    CopyDir(src, target);

                    string self = Assembly.GetExecutingAssembly().Location;
                    string destInstaller = Path.Combine(target, InstallerName);
                    if (!string.Equals(Path.GetFullPath(self), Path.GetFullPath(destInstaller), StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.Copy(self, destInstaller, true); } catch { }
                    }

                    if (progress != null) progress(80, "\u6b63\u5728\u521b\u5efa\u5feb\u6377\u65b9\u5f0f\u4e0e\u5378\u8f7d\u9879\u2026");
                    string appExe = Path.Combine(target, AppExeName);
                    if (desktop)
                    {
                        CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppDisplayName + ".lnk"), appExe, target);
                    }
                    if (startMenu)
                    {
                        string sd = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppDisplayName);
                        Directory.CreateDirectory(sd);
                        CreateShortcut(Path.Combine(sd, AppDisplayName + ".lnk"), appExe, target);
                    }
                    WriteUninstallEntry(target, ver);
                    if (progress != null) progress(100, "\u5b89\u88c5\u5b8c\u6210\uff08v" + ver + "\uff09");
                    return ver;
                }
                catch
                {
                    try
                    {
                        if (Directory.Exists(target))
                        {
                            foreach (string e in Directory.GetFileSystemEntries(target))
                            {
                                try { if (Directory.Exists(e)) Directory.Delete(e, true); else File.Delete(e); } catch { }
                            }
                        }
                        if (hadExisting && Directory.Exists(backup)) CopyDir(backup, target);
                    }
                    catch { }
                    throw;
                }
            }
            finally
            {
                try { Directory.Delete(temp, true); } catch { }
            }
        }

        public static void Uninstall(bool quiet, bool purgeData)
        {
            string target = ReadInstallLocation();
            if (string.IsNullOrWhiteSpace(target)) target = DefaultTarget;
            if (!quiet)
            {
                DialogResult r = MessageBox.Show(
                    "\u786e\u5b9a\u5378\u8f7d " + AppDisplayName + " \u5417\uff1f\n\n\u7a0b\u5e8f\u76ee\u5f55\uff1a" + target + "\n\u7528\u6237\u6570\u636e\uff08\u4efb\u52a1\u3001\u8bbe\u7f6e\uff09\u9ed8\u8ba4\u4fdd\u7559\u3002\n\n\u70b9\u300c\u662f\u300d\uff1a\u5378\u8f7d\u5e76\u4fdd\u7559\u6570\u636e\n\u70b9\u300c\u5426\u300d\uff1a\u5378\u8f7d\u5e76\u5220\u9664\u6570\u636e\n\u70b9\u300c\u53d6\u6d88\u300d\uff1a\u4e0d\u5378\u8f7d",
                    AppDisplayName + " \u5378\u8f7d", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
                if (r == DialogResult.Cancel) return;
                purgeData = (r == DialogResult.No);
            }
            try { KillAppIn(target); } catch { }
            RemoveShortcuts();
            DeleteUninstallEntry();
            string self = "";
            try { self = Path.GetFullPath(Assembly.GetExecutingAssembly().Location); } catch { }
            if (Directory.Exists(target))
            {
                foreach (string e in Directory.GetFileSystemEntries(target))
                {
                    try
                    {
                        if (self.Length > 0 && string.Equals(Path.GetFullPath(e), self, StringComparison.OrdinalIgnoreCase)) continue;
                        if (Directory.Exists(e)) Directory.Delete(e, true); else File.Delete(e);
                    }
                    catch { }
                }
                try { if (Directory.GetFileSystemEntries(target).Length == 0) Directory.Delete(target); } catch { }
                if (Directory.Exists(target)) ScheduleDirCleanup(target, self);
            }
            if (purgeData)
            {
                try { if (Directory.Exists(DataDir)) Directory.Delete(DataDir, true); } catch { }
            }
        }
    }

    class InstallForm : Form
    {
        TextBox txtTarget;
        CheckBox chkDesktop, chkStart, chkLaunch;
        Button btnInstall, btnBrowse, btnUninstall, btnClose;
        ProgressBar bar;
        Label lblStatus, lblTitle, lblDesc, lblPath;
        bool done = false;

        public InstallForm()
        {
            Text = Core.AppDisplayName + " \u5b89\u88c5\u7a0b\u5e8f";
            ClientSize = new Size(600, 360);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Microsoft YaHei UI", 9F);
            BackColor = Color.FromArgb(250, 249, 246);

            lblTitle = new Label();
            lblTitle.Text = "\u5b89\u88c5 " + Core.AppDisplayName + " \u5230\u672c\u673a";
            lblTitle.Font = new Font("Microsoft YaHei UI", 16F, FontStyle.Bold);
            lblTitle.AutoSize = true;
            lblTitle.Location = new Point(24, 20);
            Controls.Add(lblTitle);

            lblDesc = new Label();
            lblDesc.Text = "\u672c\u5730\u79bb\u7ebf\u8fd0\u884c\u7684\u884c\u7a0b\u3001\u4efb\u52a1\u4e0e\u81ea\u52a8\u6392\u671f\u5de5\u5177\uff1b\u5b89\u88c5\u4e0d\u4f1a\u52a8\u4f60\u5df2\u6709\u7684\u6570\u636e\u3002";
            lblDesc.ForeColor = Color.FromArgb(95, 99, 104);
            lblDesc.AutoSize = true;
            lblDesc.Location = new Point(27, 62);
            Controls.Add(lblDesc);

            lblPath = new Label();
            lblPath.Text = "\u5b89\u88c5\u76ee\u5f55";
            lblPath.AutoSize = true;
            lblPath.Location = new Point(27, 100);
            Controls.Add(lblPath);

            txtTarget = new TextBox();
            txtTarget.Text = Core.ReadInstallLocation() ?? Core.DefaultTarget;
            txtTarget.Location = new Point(30, 124);
            txtTarget.Width = 450;
            Controls.Add(txtTarget);

            btnBrowse = new Button();
            btnBrowse.Text = "\u6d4f\u89c8\u2026";
            btnBrowse.Location = new Point(488, 122);
            btnBrowse.Width = 82;
            btnBrowse.Click += delegate
            {
                using (FolderBrowserDialog d = new FolderBrowserDialog())
                {
                    d.Description = "\u9009\u62e9\u5b89\u88c5\u76ee\u5f55";
                    try { if (Directory.Exists(txtTarget.Text)) d.SelectedPath = txtTarget.Text; } catch { }
                    if (d.ShowDialog() == DialogResult.OK) txtTarget.Text = d.SelectedPath;
                }
            };
            Controls.Add(btnBrowse);

            chkDesktop = new CheckBox();
            chkDesktop.Text = "\u521b\u5efa\u684c\u9762\u5feb\u6377\u65b9\u5f0f";
            chkDesktop.Checked = true;
            chkDesktop.AutoSize = true;
            chkDesktop.Location = new Point(30, 162);
            Controls.Add(chkDesktop);

            chkStart = new CheckBox();
            chkStart.Text = "\u521b\u5efa\u5f00\u59cb\u83dc\u5355\u5feb\u6377\u65b9\u5f0f";
            chkStart.Checked = true;
            chkStart.AutoSize = true;
            chkStart.Location = new Point(210, 162);
            Controls.Add(chkStart);

            chkLaunch = new CheckBox();
            chkLaunch.Text = "\u5b89\u88c5\u5b8c\u6210\u540e\u7acb\u5373\u542f\u52a8";
            chkLaunch.Checked = true;
            chkLaunch.AutoSize = true;
            chkLaunch.Location = new Point(420, 162);
            Controls.Add(chkLaunch);

            bar = new ProgressBar();
            bar.Location = new Point(30, 204);
            bar.Width = 540;
            bar.Height = 18;
            bar.Minimum = 0; bar.Maximum = 100;
            Controls.Add(bar);

            lblStatus = new Label();
            lblStatus.Text = "\u5c31\u7eea\uff1a\u70b9\u300c\u7acb\u5373\u5b89\u88c5\u300d\u5f00\u59cb";
            lblStatus.ForeColor = Color.FromArgb(60, 64, 67);
            lblStatus.AutoSize = true;
            lblStatus.Location = new Point(30, 230);
            Controls.Add(lblStatus);

            btnUninstall = new Button();
            btnUninstall.Text = "\u5378\u8f7d\u5df2\u5b89\u88c5\u7248\u672c";
            btnUninstall.Location = new Point(30, 300);
            btnUninstall.Width = 130;
            btnUninstall.Click += delegate
            {
                Core.Uninstall(false, false);
                Close();
            };
            Controls.Add(btnUninstall);

            btnClose = new Button();
            btnClose.Text = "\u9000\u51fa";
            btnClose.Location = new Point(388, 298);
            btnClose.Width = 82;
            btnClose.Click += delegate { Close(); };
            Controls.Add(btnClose);

            btnInstall = new Button();
            btnInstall.Text = "\u7acb\u5373\u5b89\u88c5";
            btnInstall.Location = new Point(480, 298);
            btnInstall.Width = 92;
            btnInstall.BackColor = Color.FromArgb(48, 104, 84);
            btnInstall.ForeColor = Color.White;
            btnInstall.FlatStyle = FlatStyle.Flat;
            btnInstall.FlatAppearance.BorderSize = 0;
            btnInstall.Click += delegate { OnInstall(); };
            Controls.Add(btnInstall);
        }

        void SetProgress(int pct, string text)
        {
            bar.Value = Math.Max(0, Math.Min(100, pct));
            if (text != null) lblStatus.Text = text;
            Application.DoEvents();
        }

        void OnInstall()
        {
            if (done) { Close(); return; }
            string target = txtTarget.Text.Trim();
            if (target.Length == 0) { MessageBox.Show("\u5b89\u88c5\u76ee\u5f55\u4e0d\u80fd\u4e3a\u7a7a"); return; }
            btnInstall.Enabled = false; btnClose.Enabled = false; btnBrowse.Enabled = false; btnUninstall.Enabled = false;
            try
            {
                string ver = Core.Install(target, chkDesktop.Checked, chkStart.Checked, SetProgress);
                done = true;
                btnInstall.Enabled = true;
                btnInstall.Text = "\u5b8c\u6210";
                btnClose.Enabled = true;
                if (chkLaunch.Checked)
                {
                    try
                    {
                        ProcessStartInfo psi = new ProcessStartInfo(Path.Combine(target, Core.AppExeName));
                        psi.WorkingDirectory = target;
                        psi.UseShellExecute = true;
                        Process.Start(psi);
                    }
                    catch { }
                }
                MessageBox.Show(Core.AppDisplayName + " v" + ver + " \u5df2\u5b89\u88c5\u5230\uff1a\n" + Path.GetFullPath(target), "\u5b89\u88c5\u5b8c\u6210", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception ex)
            {
                lblStatus.Text = "\u5b89\u88c5\u5931\u8d25";
                btnInstall.Enabled = true; btnClose.Enabled = true; btnBrowse.Enabled = true; btnUninstall.Enabled = true;
                MessageBox.Show("\u5b89\u88c5\u5931\u8d25\uff1a" + ex.Message + "\n\n\u5982\u679c\u5df2\u5b89\u88c5\u7248\u672c\u6b63\u5728\u8fd0\u884c\uff0c\u8bf7\u5148\u5b8c\u5168\u9000\u51fa\u540e\u91cd\u8bd5\u3002", "\u5b89\u88c5\u5931\u8d25", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            bool uninstall = args.Any(a => string.Equals(a, "--uninstall", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "/uninstall", StringComparison.OrdinalIgnoreCase));
            bool quiet = args.Any(a => string.Equals(a, "/quiet", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "/silent", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--quiet", StringComparison.OrdinalIgnoreCase));
            bool purge = args.Any(a => string.Equals(a, "/purge-data", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--purge-data", StringComparison.OrdinalIgnoreCase));
            bool install = args.Any(a => string.Equals(a, "--install", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "/install", StringComparison.OrdinalIgnoreCase));
            if (uninstall)
            {
                Core.Uninstall(quiet, purge);
                return 0;
            }
            if (install)
            {
                string target = null;
                foreach (string a in args)
                {
                    if (a.StartsWith("/target=", StringComparison.OrdinalIgnoreCase) || a.StartsWith("--target=", StringComparison.OrdinalIgnoreCase))
                        target = a.Substring(a.IndexOf('=') + 1).Trim('"');
                    else if (a.StartsWith("/dir=", StringComparison.OrdinalIgnoreCase) || a.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase))
                        target = a.Substring(a.IndexOf('=') + 1).Trim('"');
                }
                bool noDesktop = args.Any(a => string.Equals(a, "/no-desktop", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--no-desktop", StringComparison.OrdinalIgnoreCase));
                bool noStart = args.Any(a => string.Equals(a, "/no-startmenu", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--no-startmenu", StringComparison.OrdinalIgnoreCase));
                bool launch = args.Any(a => string.Equals(a, "/launch", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "--launch", StringComparison.OrdinalIgnoreCase));
                try
                {
                    string ver = Core.Install(target, !noDesktop, !noStart, null);
                    if (launch)
                    {
                        string tg = string.IsNullOrWhiteSpace(target) ? Core.DefaultTarget : Path.GetFullPath(target.Trim());
                        ProcessStartInfo psi = new ProcessStartInfo(Path.Combine(tg, Core.AppExeName));
                        psi.WorkingDirectory = tg;
                        psi.UseShellExecute = true;
                        Process.Start(psi);
                    }
                    return 0;
                }
                catch { return 1; }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new InstallForm());
            return 0;
        }
    }
}