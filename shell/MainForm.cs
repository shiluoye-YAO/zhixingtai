using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Speech.Synthesis;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace Zhixingtai;

internal class MainForm : Form
{
	private struct POINT
	{
		public int X;

		public int Y;
	}

	private struct MINMAXINFO
	{
		public POINT ptReserved;

		public POINT ptMaxSize;

		public POINT ptMaxPosition;

		public POINT ptMinTrackSize;

		public POINT ptMaxTrackSize;
	}

	private const int WM_NCHITTEST = 132;

	private const int WM_GETMINMAXINFO = 36;

	private const int WM_HOTKEY = 786;

	private const int HOTKEY_ID = 23162;

	private const int HOTKEY_ID2 = 23163;

	private const int HOTKEY_ID3 = 23164;

	private const int HOTKEY_ID4 = 23165;

	private const int HOTKEY_ID5 = 23166;

	private const int HOTKEY_ID6 = 23167;

	private const int HOTKEY_ID7 = 23168;

	private const int HOTKEY_ID8 = 23169;

	private const int MOD_ALT = 1;

	private const int MOD_CONTROL = 2;

	private const int MOD_NOREPEAT = 16384;

	private const byte VK_LWIN = 91;

	private const byte VK_H = 72;

	private const uint KEYEVENTF_KEYUP = 2u;

	private const string RunKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";

	private const string RunName = "Zhixingtai";

	private WebView2 view;

	private string appRoot;

	private string proxyUrl;

	private CoreWebView2Environment env;

	private NotifyIcon tray;

	private bool reallyExit;

	/* v5.90：检查更新 / 一键升级 */
	private UpdateInfo lastUpdateInfo;

	private int updateBusy;

	private static string UpdateLine(string s)
	{
		return (s ?? "").Replace("|", "/").Replace("\r", " ").Replace("\n", " ");
	}

	private bool trayHinted;

	public bool StartHidden;

	private string dataDir;

	private SpeechSynthesizer speaker;

	private PhoneServer phone;

	private string phoneUrl;

	public string McpUrl = "";

	public string McpAuditUrl = "";

	public string McpConfigUrl = "";

	public string McpStdioPath = "";

	public LocalServer Server;

	private int crashCount;

	private DateTime lastCrash = DateTime.MinValue;

	private bool savedTopMost;

	private ToolStripMenuItem topItem;

	private ToolStripMenuItem autoItem;

	private ToolStripMenuItem miniItem;

	private bool miniMode;

	private Rectangle miniPrevBounds;

	private FormWindowState miniPrevState;

	private bool miniPrevTopMost;

	private Size miniPrevMin = new Size(720, 540);

	protected override CreateParams CreateParams
	{
		get
		{
			CreateParams createParams = base.CreateParams;
			createParams.ClassStyle |= 131072;
			return createParams;
		}
	}

	private string BoundsFile => Path.Combine(dataDir, "window.txt");

	private string SyncDirFile => Path.Combine(dataDir, "syncfolder.txt");

	[DllImport("user32.dll")]
	private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

	[DllImport("user32.dll")]
	private static extern bool RegisterHotKey(IntPtr hWnd, int id, int mods, int vk);

	[DllImport("user32.dll")]
	private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

	[DllImport("user32.dll")]
	private static extern bool ReleaseCapture();

	[DllImport("user32.dll")]
	private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

	[DllImport("dwmapi.dll")]
	private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

	public MainForm(string root, int proxyPort)
	{
		appRoot = root;
		proxyUrl = "http://127.0.0.1:" + proxyPort;
		dataDir = Environment.GetEnvironmentVariable("ZXT_DATA_DIR");
		if (string.IsNullOrWhiteSpace(dataDir))
		{
			dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhixingtai");
		}
		Directory.CreateDirectory(dataDir);
		CleanupOldBackups();
		CleanupLegacyCache();
		Text = "知行台";
		FormBorderStyle = FormBorderStyle.None;
		BackColor = Color.FromArgb(244, 245, 249);
		MinimumSize = new Size(720, 540);
		StartPosition = FormStartPosition.Manual;
		KeyPreview = true;
		DoubleBuffered = true;
		SetStyle(ControlStyles.ResizeRedraw, value: true);
		LoadBounds();
		view = new WebView2();
		view.Dock = DockStyle.Fill;
		view.DefaultBackgroundColor = Color.FromArgb(244, 245, 249);
		Controls.Add(view);
		BuildTray();
		Load += OnFormLoad;
		Shown += (object param0, EventArgs param1) =>
		{
			TopMost = savedTopMost;
			view.Focus();
		};
	}

	private string GetSyncDir()
	{
		try
		{
			if (!File.Exists(SyncDirFile))
			{
				return "";
			}
			string text = File.ReadAllText(SyncDirFile, Encoding.UTF8).Trim();
			return (!string.IsNullOrEmpty(text) && Directory.Exists(text)) ? text : "";
		}
		catch
		{
			return "";
		}
	}

	private void LoadBounds()
	{
		Rectangle workingArea = Screen.PrimaryScreen.WorkingArea;
		int num = (int)Math.Round((double)workingArea.Width * 0.76);
		int num2 = (int)Math.Round((double)workingArea.Height * 0.86);
		if (num > 1800)
		{
			num = 1800;
		}
		if (num2 > 1060)
		{
			num2 = 1060;
		}
		if (num < 1120)
		{
			num = Math.Min(1120, workingArea.Width - 24);
		}
		if (num2 < 700)
		{
			num2 = Math.Min(700, workingArea.Height - 24);
		}
		int num3 = workingArea.X + (workingArea.Width - num) / 2;
		int num4 = workingArea.Y + (workingArea.Height - num2) / 2;
		bool flag = false;
		bool topMost = false;
		try
		{
			if (File.Exists(BoundsFile))
			{
				string[] array = File.ReadAllText(BoundsFile).Split(',');
				if (array.Length >= 5)
				{
					if (int.TryParse(array[0], out var result) && int.TryParse(array[1], out var result2) && int.TryParse(array[2], out var result3) && int.TryParse(array[3], out var result4))
					{
						Rectangle b = new Rectangle(result, result2, result3, result4);
						bool flag2 = false;
						Screen[] allScreens = Screen.AllScreens;
						foreach (Screen screen in allScreens)
						{
							Rectangle rectangle = Rectangle.Intersect(screen.WorkingArea, b);
							if (rectangle.Width >= 120 && rectangle.Height >= 80)
							{
								flag2 = true;
								break;
							}
						}
						if (result3 >= 720 && result4 >= 540 && flag2)
						{
							num3 = result;
							num4 = result2;
							num = result3;
							num2 = result4;
						}
					}
					flag = array[4].Trim() == "1";
					if (array.Length >= 6)
					{
						topMost = array[5].Trim() == "1";
					}
				}
			}
		}
		catch
		{
		}
		Bounds = new Rectangle(num3, num4, num, num2);
		TopMost = topMost;
		savedTopMost = topMost;
		if (flag)
		{
			WindowState = FormWindowState.Maximized;
		}
	}

	private void SaveBounds()
	{
		try
		{
			Rectangle rectangle;
			if (miniMode)
			{
				rectangle = miniPrevBounds;
			}
			else
			{
				rectangle = ((WindowState == FormWindowState.Normal) ? Bounds : RestoreBounds);
			}
			File.WriteAllText(BoundsFile, rectangle.X + "," + rectangle.Y + "," + rectangle.Width + "," + rectangle.Height + "," + (((miniMode ? miniPrevState : WindowState) == FormWindowState.Maximized) ? "1" : "0") + "," + ((miniMode ? miniPrevTopMost : TopMost) ? "1" : "0"));
		}
		catch
		{
		}
	}

	private async void OnFormLoad(object sender, EventArgs e)
	{
		try
		{
			int corner = 2;
			try
			{
				DwmSetWindowAttribute(Handle, 33, ref corner, 4);
			}
			catch
			{
			}
			string udf = Path.Combine(dataDir, "WebView2");
			CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions("--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
			env = await CoreWebView2Environment.CreateAsync(null, udf, opts);
			await view.EnsureCoreWebView2Async(env);
			view.CoreWebView2.SetVirtualHostNameToFolderMapping("zhixingtai.app", appRoot, CoreWebView2HostResourceAccessKind.Allow);
			CoreWebView2Settings st = view.CoreWebView2.Settings;
			st.AreDefaultContextMenusEnabled = true;
			st.IsStatusBarEnabled = false;
			st.IsPasswordAutosaveEnabled = false;
			st.IsGeneralAutofillEnabled = false;
			st.AreDevToolsEnabled = true;
			st.IsZoomControlEnabled = true;
			st.AreBrowserAcceleratorKeysEnabled = true;
			view.CoreWebView2.WebMessageReceived += OnWebMessage;
			view.CoreWebView2.PermissionRequested += (object o, CoreWebView2PermissionRequestedEventArgs a) =>
			{
				if (!string.IsNullOrEmpty(a.Uri) && a.Uri.StartsWith("https://zhixingtai.app", StringComparison.OrdinalIgnoreCase) && (a.PermissionKind == CoreWebView2PermissionKind.Microphone || a.PermissionKind == CoreWebView2PermissionKind.ClipboardRead || a.PermissionKind == CoreWebView2PermissionKind.Notifications))
				{
					a.State = CoreWebView2PermissionState.Allow;
				}
			};
			view.CoreWebView2.NewWindowRequested += (object o, CoreWebView2NewWindowRequestedEventArgs a) =>
			{
				a.Handled = true;
				try
				{
					if (Uri.TryCreate(a.Uri, UriKind.Absolute, out var result) && (result.Scheme == Uri.UriSchemeHttp || result.Scheme == Uri.UriSchemeHttps || result.Scheme == "mailto"))
					{
						Process.Start(result.AbsoluteUri);
					}
				}
				catch
				{
				}
			};
			view.CoreWebView2.ProcessFailed += (object param0, CoreWebView2ProcessFailedEventArgs param1) =>
			{
				DateTime now = DateTime.Now;
				if ((now - lastCrash).TotalSeconds > 90.0)
				{
					crashCount = 0;
				}
				lastCrash = now;
				crashCount++;
				if (crashCount <= 3)
				{
					try
					{
						view.CoreWebView2.Reload();
						return;
					}
					catch
					{
						return;
					}
				}
				try
				{
					BeginInvoke((MethodInvoker)(() =>
					{
						MessageBox.Show("页面组件连续崩溃了几次，已暂停自动重载。\n\n可以先关掉知行台再打开；如果还不行，在设置里导出备份，然后重新安装一次（数据不会丢）。", "知行台", MessageBoxButtons.OK, MessageBoxIcon.Exclamation);
					}));
				}
				catch
				{
				}
			};
			try
			{
				Version av = Assembly.GetExecutingAssembly().GetName().Version;
				string vs = av.Major + "." + av.Minor.ToString("00");
				await view.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.ZXT_VERSION='" + vs + "';");
			}
			catch
			{
			}
			try
			{
				phone = new PhoneServer(Path.Combine(dataDir, "inbox"), PostToPage);
				phone.Start();
				phoneUrl = phone.Url;
				await view.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.ZXT_PHONE_URL='" + phoneUrl.Replace("'", "%27") + "';");
			}
			catch
			{
			}
			try
			{
				if (!string.IsNullOrEmpty(McpUrl))
				{
					string audit = (McpAuditUrl ?? "").Replace("\\", "\\\\").Replace("'", "\\'");
					string config = (McpConfigUrl ?? "").Replace("\\", "\\\\").Replace("'", "\\'");
					string stdio = (McpStdioPath ?? "").Replace("\\", "\\\\").Replace("'", "\\'");
					await view.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.ZXT_MCP_URL='" + McpUrl.Replace("'", "%27") + "';window.ZXT_MCP_AUDIT='" + audit + "';window.ZXT_MCP_CONFIG='" + config + "';window.ZXT_MCP_STDIO='" + stdio + "';");
				}
			}
			catch
			{
			}
			try
			{
				/* v5.92：插件沙箱桥地址与随机令牌（只注入主页面，沙箱 iframe 由主页面通过 postMessage 拿到） */
				if (Server != null && !string.IsNullOrEmpty(Server.PluginToken))
				{
					await view.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.ZXT_PLUGIN_BRIDGE='" + Server.PluginBridgeUrl + "';window.ZXT_PLUGIN_TOKEN='" + Server.PluginToken + "';");
				}
			}
			catch
			{
			}
			view.CoreWebView2.Navigate("https://zhixingtai.app/index.html?desktop=1&px=" + Uri.EscapeDataString(proxyUrl));
			if (StartHidden)
			{
				BeginInvoke((MethodInvoker)(() =>
				{
					HideToTray();
				}));
				return;
			}
			BeginInvoke((MethodInvoker)(() =>
			{
				TopMost = true;
				if (!savedTopMost)
				{
					TopMost = false;
				}
				Activate();
				view.Focus();
			}));
		}
		catch (Exception ex)
		{
			string text = "桌面外壳启动失败：\n" + ex.Message;
			if (ex.Message.IndexOf("WebView2", StringComparison.OrdinalIgnoreCase) >= 0 || ex.Message.IndexOf("WebView", StringComparison.OrdinalIgnoreCase) >= 0)
			{
				DialogResult dialogResult = MessageBox.Show(text + "\n\n看起来是缺少 Microsoft Edge WebView2 Runtime（Win11 一般自带）。\n现在打开官方下载页吗？装完再打开知行台就行，数据不会丢。", "知行台", MessageBoxButtons.YesNo, MessageBoxIcon.Exclamation);
				if (dialogResult == DialogResult.Yes)
				{
					try
					{
						Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
						return;
					}
					catch
					{
						return;
					}
				}
			}
			else
			{
				MessageBox.Show(text, "知行台", MessageBoxButtons.OK, MessageBoxIcon.Hand);
			}
		}
	}

	private void CleanupOldBackups()
	{
		try
		{
			string path = Path.Combine(dataDir, "backups");
			if (!Directory.Exists(path))
			{
				return;
			}
			string[] files = Directory.GetFiles(path, "*.json");
			foreach (string path2 in files)
			{
				try
				{
					string text = File.ReadAllText(path2, Encoding.UTF8);
					if (text.IndexOf("\"keys\"", StringComparison.Ordinal) >= 0 || text.IndexOf("\"voice\"", StringComparison.Ordinal) >= 0)
					{
						string input = Regex.Replace(text, "\"keys\"\\s*:\\s*\"(?:[^\"\\\\]|\\\\.)*\"", "\"keys\":\"\"");
						input = Regex.Replace(input, "\"keyIdx\"\\s*:\\s*\\d+", "\"keyIdx\":0");
						input = Regex.Replace(input, "\"voice\"\\s*:\\s*\\{[^{}]*\\}", "\"voice\":{}");
						if (!string.Equals(input, text, StringComparison.Ordinal))
						{
							File.WriteAllText(path2, input, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
						}
					}
				}
				catch
				{
				}
			}
		}
		catch
		{
		}
	}

	private void CleanupLegacyCache()
	{
		try
		{
			string path = Path.Combine(dataDir, "keys.local.js");
			if (File.Exists(path))
			{
				File.Delete(path);
			}
			string path2 = Path.Combine(dataDir, "cache-cleared-v460");
			if (File.Exists(path2))
			{
				return;
			}
			string text = Path.Combine(dataDir, "WebView2", "Default");
			if (!Directory.Exists(text))
			{
				text = Path.Combine(dataDir, "WebView2", "EBWebView", "Default");
			}
			string[] array = new string[3] { "Cache", "Code Cache", "GPUCache" };
			foreach (string path3 in array)
			{
				try
				{
					string path4 = Path.Combine(text, path3);
					if (Directory.Exists(path4))
					{
						Directory.Delete(path4, recursive: true);
					}
				}
				catch
				{
				}
			}
			File.WriteAllText(path2, DateTime.Now.ToString("s"), new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
		}
		catch
		{
		}
	}

	private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
	{
		try
		{
			if (!string.IsNullOrEmpty(e.Source) && !e.Source.StartsWith("https://zhixingtai.app", StringComparison.OrdinalIgnoreCase))
			{
				return;
			}
		}
		catch
		{
		}
		string text;
		try
		{
			text = e.TryGetWebMessageAsString();
		}
		catch
		{
			return;
		}
		if (string.IsNullOrEmpty(text))
		{
			return;
		}
		switch (text)
		{
		case "drag":
			ReleaseCapture();
			SendMessage(Handle, 161, (IntPtr)2, IntPtr.Zero);
			return;
		case "min":
			WindowState = FormWindowState.Minimized;
			return;
		case "max":
			ToggleMax();
			return;
		case "close":
			HideToTray();
			return;
		case "quit":
			reallyExit = true;
			Close();
			return;
		case "pin":
			TopMost = !TopMost;
			savedTopMost = TopMost;
			if (topItem != null)
			{
				topItem.Checked = TopMost;
			}
			SaveBounds();
			PostToPage("pin|" + (TopMost ? "1" : "0"));
			return;
		case "pin?":
			PostToPage("pin|" + (TopMost ? "1" : "0"));
			return;
		case "mini":
			ToggleMini();
			return;
		case "mcprotate":
			/* v5.89：设置页「换一个令牌」——换新令牌、刷新 mcp-url.txt，把新地址回传给页面（window.ZXT_MCP_* 由 desktop.js 更新） */
			if (Server != null)
			{
				try
				{
					Server.RotateToken();
					McpUrl = Server.McpUrl;
					McpAuditUrl = Server.McpAuditUrl;
					McpConfigUrl = Server.McpConfigUrl;
					PostToPage("mcprotated|" + McpUrl + "|" + McpAuditUrl + "|" + McpConfigUrl);
				}
				catch (Exception exRot)
				{
					PostToPage("mcprotated|!" + exRot.Message.Replace("|", "/"));
				}
			}
			return;
		case "updatecheck":
			/* v5.90：后台查 GitHub Releases 最新版（不阻塞界面），结果走 update-result|json */
			if (Interlocked.CompareExchange(ref updateBusy, 1, 0) != 0)
			{
				PostToPage("update-status|!" + ((lastUpdateInfo != null && lastUpdateInfo.hasUpdate) ? "更新正在处理中，稍等一下" : "正在检查，稍等一下"));
				return;
			}
			PostToPage("update-status|checking");
			new Thread((ThreadStart)delegate
			{
				try
				{
					UpdateInfo info = Updater.Check();
					lastUpdateInfo = info;
					PostToPage("update-result|" + Updater.ToJson(info));
				}
				catch (Exception exUpd)
				{
					PostToPage("update-status|!" + Updater.SafeMessage(exUpd));
				}
				finally
				{
					Interlocked.Exchange(ref updateBusy, 0);
				}
			})
			{
				IsBackground = true
			}.Start();
			return;
		case "updatedownload":
			/* v5.90：下载 + 校验 + 解压 + 启动升级脚本；成功后主程序退出，由脚本覆盖并重启 */
			if (Interlocked.CompareExchange(ref updateBusy, 1, 0) != 0)
			{
				PostToPage("update-status|!更新正在处理中，稍等一下");
				return;
			}
			{
				UpdateInfo info2 = lastUpdateInfo;
				if (info2 == null || !info2.ok || !info2.hasUpdate)
				{
					Interlocked.Exchange(ref updateBusy, 0);
					PostToPage("update-status|!请先检查更新，确认有新版本再升级");
					return;
				}
				new Thread((ThreadStart)delegate
				{
					try
					{
						string stage = Updater.DownloadAndStage(info2, delegate(int pct, string msg)
						{
							PostToPage("update-progress|" + pct + "|" + UpdateLine(msg));
						});
						Updater.LaunchApply(stage, info2.latest);
						PostToPage("update-applying|" + info2.latest);
						Thread.Sleep(450);
						BeginInvoke((MethodInvoker)delegate
						{
							reallyExit = true;
							Close();
						});
					}
					catch (Exception exUpd2)
					{
						Interlocked.Exchange(ref updateBusy, 0);
						PostToPage("update-status|!" + Updater.SafeMessage(exUpd2));
					}
				})
				{
					IsBackground = true
				}.Start();
			}
			return;
		}
		if (text.StartsWith("speak|"))
		{
			string[] array = text.Split(new char[1] { '|' }, 5);
			if (array.Length < 4)
			{
				return;
			}
			EnsureSpeaker();
			try
			{
				speaker.SpeakAsyncCancelAll();
			}
			catch
			{
			}
			double result = 1.0;
			double.TryParse(array[1], NumberStyles.Float, CultureInfo.InvariantCulture, out result);
			int num = (int)Math.Round((Math.Max(0.5, Math.Min(2.0, result)) - 1.0) * 8.0);
			if (num < -10)
			{
				num = -10;
			}
			if (num > 10)
			{
				num = 10;
			}
			speaker.Rate = num;
			string textToSpeak = array[3];
			if (array.Length >= 5)
			{
				int result2 = 80;
				int.TryParse(array[3], out result2);
				speaker.Volume = Math.Max(0, Math.Min(100, result2));
				textToSpeak = array[4];
			}
			if (!string.IsNullOrEmpty(array[2]))
			{
				try
				{
					speaker.SelectVoice(array[2]);
				}
				catch
				{
				}
			}
			try
			{
				speaker.SpeakAsync(textToSpeak);
				return;
			}
			catch
			{
				PostToPage("speakdone");
				return;
			}
		}
		switch (text)
		{
		case "speakpause":
			try
			{
				if (speaker != null)
				{
					speaker.Pause();
				}
				return;
			}
			catch
			{
				return;
			}
		case "speakresume":
			try
			{
				if (speaker != null)
				{
					speaker.Resume();
				}
				return;
			}
			catch
			{
				return;
			}
		case "speakstop":
			try
			{
				if (speaker != null)
				{
					speaker.SpeakAsyncCancelAll();
				}
			}
			catch
			{
			}
			PostToPage("speakdone");
			return;
		}
		if (text.StartsWith("notify|"))
		{
			string[] array2 = text.Split(new char[1] { '|' }, 3);
			if (array2.Length >= 2)
			{
				ShowBalloon(array2[1], (array2.Length > 2) ? array2[2] : "");
			}
			return;
		}
		if (text.StartsWith("title|"))
		{
			string text2 = text.Substring(6).Trim();
			if (text2.Length > 64)
			{
				text2 = text2.Substring(0, 64);
			}
			Text = ((text2.Length == 0) ? "知行台" : text2);
			return;
		}
		if (text.StartsWith("tray|"))
		{
			string text3 = text.Substring(5).Trim();
			if (tray != null && text3.Length > 0)
			{
				tray.Text = ((text3.Length > 60) ? text3.Substring(0, 60) : text3);
			}
			return;
		}
		switch (text)
		{
		case "ready":
			PostToPage("state|" + ((WindowState == FormWindowState.Maximized) ? "max" : "normal"));
			PostToPage("pin|" + (TopMost ? "1" : "0"));
			return;
		case "state":
			PostToPage("state|" + ((WindowState == FormWindowState.Maximized) ? "max" : "normal"));
			return;
		case "opendata":
			try
			{
				Directory.CreateDirectory(dataDir);
				Process.Start("explorer.exe", "\"" + dataDir + "\"");
				return;
			}
			catch
			{
				return;
			}
		case "backuplist":
			try
			{
				string path = Path.Combine(dataDir, "backups");
				Directory.CreateDirectory(path);
				FileInfo[] files = new DirectoryInfo(path).GetFiles("*.json");
				Array.Sort(files, (FileInfo a, FileInfo b) => b.LastWriteTime.CompareTo(a.LastWriteTime));
				StringBuilder stringBuilder = new StringBuilder();
				for (int num2 = 0; num2 < files.Length; num2++)
				{
					if (num2 > 0)
					{
						stringBuilder.Append("\n");
					}
					stringBuilder.Append(files[num2].Name).Append("|").Append(Math.Max(1L, files[num2].Length / 1024))
						.Append("|")
						.Append(files[num2].LastWriteTime.ToString("yyyy-MM-dd HH:mm"));
				}
				PostToPage("backuplist|" + stringBuilder.ToString());
				return;
			}
			catch (Exception ex)
			{
				try
				{
					PostToPage("backuplist|" + ex.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("backupread|"))
		{
			try
			{
				string fileName = Path.GetFileName(text.Substring(11));
				string path2 = Path.Combine(Path.Combine(dataDir, "backups"), fileName);
				if (!File.Exists(path2))
				{
					PostToPage("backupdata||没找到这份备份");
				}
				else
				{
					PostToPage("backupdata|" + fileName + "|" + File.ReadAllText(path2, Encoding.UTF8));
				}
				return;
			}
			catch (Exception ex2)
			{
				try
				{
					PostToPage("backupdata||" + ex2.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("savetext|"))
		{
			try
			{
				string text4 = text.Substring(9);
				int num3 = text4.IndexOf('|');
				string path3 = ((num3 < 0) ? "导出.txt" : Path.GetFileName(text4.Substring(0, num3)));
				string contents = ((num3 < 0) ? text4 : text4.Substring(num3 + 1));
				string text5 = Path.Combine(dataDir, "exports");
				Directory.CreateDirectory(text5);
				string text6 = Path.Combine(text5, path3);
				File.WriteAllText(text6, contents, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
				PostToPage("savetext|ok|" + text6);
				return;
			}
			catch (Exception ex3)
			{
				try
				{
					PostToPage("savetext|err|" + ex3.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("clipset|"))
		{
			try
			{
				string text7 = text.Substring(8);
				int num4 = text7.IndexOf(',');
				if (num4 >= 0)
				{
					text7 = text7.Substring(num4 + 1);
				}
				byte[] buffer = Convert.FromBase64String(text7);
				using (MemoryStream stream = new MemoryStream(buffer))
				{
					using Image image = Image.FromStream(stream);
					Clipboard.SetImage(image);
				}
				PostToPage("clipset|ok");
				return;
			}
			catch (Exception ex4)
			{
				try
				{
					PostToPage("clipset|err|" + ex4.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		switch (text)
		{
		case "clipread":
		{
			string text9 = "";
			bool flag = false;
			try
			{
				if (Clipboard.ContainsText())
				{
					text9 = Clipboard.GetText();
					flag = !string.IsNullOrWhiteSpace(text9);
				}
			}
			catch
			{
			}
			bool flag2 = false;
			List<string> list = new List<string>();
			try
			{
				if (Clipboard.ContainsFileDropList())
				{
					long num9 = 0L;
					StringEnumerator enumerator = Clipboard.GetFileDropList().GetEnumerator();
					try
					{
						while (enumerator.MoveNext())
						{
							string current = enumerator.Current;
							try
							{
								if (Directory.Exists(current))
								{
									flag2 = true;
									continue;
								}
								if (!File.Exists(current))
								{
									continue;
								}
								long length = new FileInfo(current).Length;
								if (length <= 16777216)
								{
									if (num9 + length > 33554432)
									{
										break;
									}
									list.Add(current);
									num9 += length;
									if (list.Count >= 6)
									{
										break;
									}
								}
								continue;
							}
							catch
							{
							}
						}
					}
					finally
					{
						if (enumerator is IDisposable disposable)
						{
							disposable.Dispose();
						}
					}
				}
			}
			catch
			{
			}
			if (list.Count > 0)
			{
				PostToPage("clipbegin|" + list.Count);
				foreach (string item in list)
				{
					try
					{
						string text10 = Path.GetFileName(item).Replace("|", "_");
						PostToPage("clipfile|" + text10 + "|" + Convert.ToBase64String(File.ReadAllBytes(item)));
					}
					catch
					{
					}
				}
				PostToPage("clipend");
				return;
			}
			if (flag2)
			{
				PostToPage("clipfolder");
				return;
			}
			if (flag)
			{
				if (text9.Length > 200000)
				{
					text9 = text9.Substring(0, 200000);
				}
				PostToPage("clip|" + text9);
				return;
			}
			try
			{
				if (Clipboard.ContainsImage())
				{
					using Image image2 = Clipboard.GetImage();
					if (image2 != null)
					{
						int num10 = 1600;
						double num11 = Math.Min(1.0, (double)num10 / (double)image2.Width);
						int num12 = Math.Max(1, (int)((double)image2.Width * num11));
						int num13 = Math.Max(1, (int)((double)image2.Height * num11));
						using Bitmap bitmap3 = new Bitmap(num12, num13);
						using (Graphics graphics2 = Graphics.FromImage(bitmap3))
						{
							graphics2.DrawImage(image2, 0, 0, num12, num13);
						}
						using MemoryStream memoryStream2 = new MemoryStream();
						bitmap3.Save(memoryStream2, ImageFormat.Png);
						PostToPage("clipimg|" + Convert.ToBase64String(memoryStream2.ToArray()));
						return;
					}
				}
			}
			catch
			{
			}
			PostToPage("clip|" + (text9 ?? ""));
			return;
		}
		case "shot":
		{
			Hide();
			Application.DoEvents();
			Thread.Sleep(260);
			Bitmap bitmap = null;
			try
			{
				using ShotOverlay shotOverlay = new ShotOverlay();
				shotOverlay.ShowDialog();
				if (!shotOverlay.Cancelled && shotOverlay.Shot != null)
				{
					bitmap = shotOverlay.Shot;
				}
			}
			catch (Exception ex5)
			{
				try
				{
					Show();
					Activate();
				}
				catch
				{
				}
				try
				{
					PostToPage("shot||" + ex5.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
			if (bitmap == null)
			{
				try
				{
					Show();
					Activate();
				}
				catch
				{
				}
				try
				{
					PostToPage("shotcancelled");
					return;
				}
				catch
				{
					return;
				}
			}
			try
			{
				int num5 = 1600;
				double num6 = Math.Min(1.0, (double)num5 / (double)bitmap.Width);
				int num7 = Math.Max(1, (int)((double)bitmap.Width * num6));
				int num8 = Math.Max(1, (int)((double)bitmap.Height * num6));
				using Bitmap bitmap2 = new Bitmap(num7, num8);
				using (Graphics graphics = Graphics.FromImage(bitmap2))
				{
					graphics.DrawImage(bitmap, 0, 0, num7, num8);
				}
				using MemoryStream memoryStream = new MemoryStream();
				bitmap2.Save(memoryStream, ImageFormat.Png);
				string text8 = Convert.ToBase64String(memoryStream.ToArray());
				Show();
				Activate();
				PostToPage("shot|" + text8);
				return;
			}
			catch (Exception ex6)
			{
				try
				{
					Show();
					Activate();
				}
				catch
				{
				}
				try
				{
					PostToPage("shot||" + ex6.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
			finally
			{
				bitmap?.Dispose();
			}
		}
		case "openbackups":
			try
			{
				string text12 = Path.Combine(dataDir, "backups");
				Directory.CreateDirectory(text12);
				Process.Start("explorer.exe", "\"" + text12 + "\"");
				return;
			}
			catch
			{
				return;
			}
		case "openapp":
			try
			{
				Process.Start("explorer.exe", "\"" + AppDomain.CurrentDomain.BaseDirectory + "\"");
				return;
			}
			catch
			{
				return;
			}
		case "opensetup":
			try
			{
				string text11 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "知行台安装器.exe");
				if (File.Exists(text11))
				{
					Process.Start(text11);
				}
				else
				{
					MessageBox.Show("安装器不在程序目录里。重新下载安装包，解压后运行「知行台安装器.exe」即可修复。", "知行台", MessageBoxButtons.OK, MessageBoxIcon.Asterisk);
				}
				return;
			}
			catch (Exception ex7)
			{
				MessageBox.Show("打开安装器失败：" + ex7.Message, "知行台", MessageBoxButtons.OK, MessageBoxIcon.Exclamation);
				return;
			}
		}
		if (text.StartsWith("log|"))
		{
			try
			{
				string text13 = Path.Combine(dataDir, "logs");
				Directory.CreateDirectory(text13);
				string text14 = Path.Combine(text13, "app-" + DateTime.Now.ToString("yyyyMMdd") + ".log");
				string contents2 = DateTime.Now.ToString("HH:mm:ss") + "  " + text.Substring(4).Replace("\r", " ").Replace("\n", " ") + "\r\n";
				if (File.Exists(text14) && new FileInfo(text14).Length > 2097152)
				{
					try
					{
						File.Move(text14, Path.Combine(text13, "app-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".log"));
					}
					catch
					{
					}
				}
				File.AppendAllText(text14, contents2, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
				try
				{
					FileInfo[] files2 = new DirectoryInfo(text13).GetFiles("app-*.log");
					for (int num14 = 0; num14 < files2.Length; num14++)
					{
						if ((DateTime.Now - files2[num14].LastWriteTime).TotalDays > 7.0)
						{
							try
							{
								files2[num14].Delete();
							}
							catch
							{
							}
						}
					}
					return;
				}
				catch
				{
					return;
				}
			}
			catch
			{
				return;
			}
		}
		switch (text)
		{
		case "openlogs":
			try
			{
				string text15 = Path.Combine(dataDir, "logs");
				Directory.CreateDirectory(text15);
				Process.Start("explorer.exe", "\"" + text15 + "\"");
				return;
			}
			catch
			{
				return;
			}
		case "autostart?":
			PostToPage("autostart|" + (IsAutoStart() ? "1" : "0"));
			return;
		case "syncfolder?":
			PostToPage("syncfolder|" + GetSyncDir());
			return;
		case "syncpick":
			try
			{
				using FolderBrowserDialog folderBrowserDialog = new FolderBrowserDialog();
				folderBrowserDialog.Description = "选一个会被网盘同步的文件夹，知行台每天会往这里多存一份备份";
				folderBrowserDialog.ShowNewFolderButton = true;
				if (folderBrowserDialog.ShowDialog() == DialogResult.OK)
				{
					string selectedPath = folderBrowserDialog.SelectedPath;
					if (selectedPath == Path.GetPathRoot(selectedPath))
					{
						throw new Exception("不要选盘符根目录，选一个具体文件夹");
					}
					Directory.CreateDirectory(dataDir);
					File.WriteAllText(SyncDirFile, selectedPath, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
					PostToPage("syncfolder|" + selectedPath);
					return;
				}
				return;
			}
			catch (Exception ex8)
			{
				try
				{
					PostToPage("syncfolder|!" + ex8.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("syncfolderset|"))
		{
			try
			{
				string text16 = text.Substring(14).Trim();
				if (string.IsNullOrEmpty(text16))
				{
					try
					{
						File.Delete(SyncDirFile);
					}
					catch
					{
					}
					PostToPage("syncfolder|");
					return;
				}
				text16 = Path.GetFullPath(text16);
				if (!Directory.Exists(text16))
				{
					throw new Exception("这个文件夹不存在");
				}
				if (!(text16 == Path.GetPathRoot(text16)))
				{
					Directory.CreateDirectory(dataDir);
					File.WriteAllText(SyncDirFile, text16, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
					PostToPage("syncfolder|" + text16);
					return;
				}
				throw new Exception("不要选盘符根目录");
			}
			catch (Exception ex9)
			{
				try
				{
					PostToPage("syncfolder|!" + ex9.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text == "keyvaultclear")
		{
			try
			{
				string text17 = Path.Combine(dataDir, "keys.dat");
				string path4 = text17 + ".bak";
				string path5 = text17 + ".tmp";
				if (File.Exists(text17))
				{
					File.Delete(text17);
				}
				if (File.Exists(path4))
				{
					File.Delete(path4);
				}
				if (File.Exists(path5))
				{
					File.Delete(path5);
				}
				return;
			}
			catch
			{
				return;
			}
		}
		if (text == "keyvault?")
		{
			try
			{
				string text18 = Path.Combine(dataDir, "keys.dat");
				string path6 = text18 + ".bak";
				if (!File.Exists(text18) && !File.Exists(path6))
				{
					PostToPage("keyvault|");
				}
				else
				{
					byte[] encryptedData;
					try
					{
						encryptedData = File.ReadAllBytes(text18);
					}
					catch
					{
						encryptedData = File.ReadAllBytes(path6);
					}
					byte[] inArray;
					try
					{
						inArray = ProtectedData.Unprotect(encryptedData, null, DataProtectionScope.CurrentUser);
					}
					catch
					{
						inArray = ProtectedData.Unprotect(File.ReadAllBytes(path6), null, DataProtectionScope.CurrentUser);
					}
					PostToPage("keyvault|" + Convert.ToBase64String(inArray));
				}
				return;
			}
			catch
			{
				try
				{
					PostToPage("keyvault|!");
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("keyvault|"))
		{
			try
			{
				string s = text.Substring(9);
				byte[] userData = Convert.FromBase64String(s);
				byte[] bytes = ProtectedData.Protect(userData, null, DataProtectionScope.CurrentUser);
				Directory.CreateDirectory(dataDir);
				string text19 = Path.Combine(dataDir, "keys.dat");
				string text20 = text19 + ".tmp";
				string destinationBackupFileName = text19 + ".bak";
				File.WriteAllBytes(text20, bytes);
				if (File.Exists(text19))
				{
					bool flag3 = false;
					try
					{
						ProtectedData.Unprotect(File.ReadAllBytes(text19), null, DataProtectionScope.CurrentUser);
						flag3 = true;
					}
					catch
					{
					}
					if (flag3)
					{
						File.Replace(text20, text19, destinationBackupFileName);
					}
					else
					{
						File.Copy(text20, text19, overwrite: true);
					}
				}
				else
				{
					File.Move(text20, text19);
				}
				return;
			}
			catch
			{
				return;
			}
		}
		if (text == "statejson?")
		{
			try
			{
				string path7 = Path.Combine(dataDir, "state.json");
				string path8 = Path.Combine(dataDir, "state.prev.json");
				string text21 = "";
				try
				{
					text21 = (File.Exists(path7) ? File.ReadAllText(path7, Encoding.UTF8) : "");
				}
				catch
				{
				}
				if (string.IsNullOrWhiteSpace(text21) || text21.TrimStart(new char[0])[0] != '{')
				{
					try
					{
						text21 = (File.Exists(path8) ? File.ReadAllText(path8, Encoding.UTF8) : text21);
					}
					catch
					{
					}
				}
				PostToPage("statejson|" + text21);
				return;
			}
			catch
			{
				try
				{
					PostToPage("statejson|");
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("statejson|") && text.Length > 10)
		{
			try
			{
				string contents3 = text.Substring(10);
				Directory.CreateDirectory(dataDir);
				string text22 = Path.Combine(dataDir, "state.json");
				string text23 = text22 + ".tmp";
				File.WriteAllText(text23, contents3, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
				if (File.Exists(text22))
				{
					File.Replace(text23, text22, Path.Combine(dataDir, "state.prev.json"));
				}
				else
				{
					File.Move(text23, text22);
				}
				return;
			}
			catch
			{
				return;
			}
		}
		if (text.StartsWith("backup|"))
		{
			try
			{
				string contents4 = text.Substring(7);
				string text24 = Path.Combine(dataDir, "backups");
				Directory.CreateDirectory(text24);
				string text25 = "知行台-" + DateTime.Now.ToString("yyyyMMdd-HHmm") + ".json";
				File.WriteAllText(Path.Combine(text24, text25), contents4, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
				FileInfo[] files3 = new DirectoryInfo(text24).GetFiles("*.json");
				Array.Sort(files3, (FileInfo a, FileInfo b) => b.LastWriteTime.CompareTo(a.LastWriteTime));
				for (int num15 = 14; num15 < files3.Length; num15++)
				{
					try
					{
						files3[num15].Delete();
					}
					catch
					{
					}
				}
				string syncDir = GetSyncDir();
				if (!string.IsNullOrEmpty(syncDir))
				{
					try
					{
						Directory.CreateDirectory(syncDir);
						File.WriteAllText(Path.Combine(syncDir, "知行台备份-" + DateTime.Now.ToString("yyyyMMdd-HHmm") + ".json"), contents4, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
						FileInfo[] files4 = new DirectoryInfo(syncDir).GetFiles("知行台备份-*.json");
						Array.Sort(files4, (FileInfo a, FileInfo b) => b.LastWriteTime.CompareTo(a.LastWriteTime));
						for (int num16 = 14; num16 < files4.Length; num16++)
						{
							try
							{
								files4[num16].Delete();
							}
							catch
							{
							}
						}
					}
					catch
					{
					}
				}
				PostToPage("backup|ok|" + text25);
				return;
			}
			catch (Exception ex10)
			{
				try
				{
					PostToPage("backup|err|" + ex10.Message.Replace("|", "/"));
					return;
				}
				catch
				{
					return;
				}
			}
		}
		if (text.StartsWith("autostart|"))
		{
			bool autoStart = text.Substring(10) == "1";
			SetAutoStart(autoStart);
			if (autoItem != null)
			{
				autoItem.Checked = IsAutoStart();
			}
			PostToPage("autostart|" + (IsAutoStart() ? "1" : "0"));
		}
		else if (text == "winh")
		{
			try
			{
				Activate();
				keybd_event(91, 0, 0u, UIntPtr.Zero);
				keybd_event(72, 0, 0u, UIntPtr.Zero);
				keybd_event(72, 0, 2u, UIntPtr.Zero);
				keybd_event(91, 0, 2u, UIntPtr.Zero);
			}
			catch
			{
			}
		}
	}

	public string CallApp(string tool, string argsJson)
	{
		if (view == null)
		{
			return "{\"ok\":false,\"error\":\"界面还没准备好\"}";
		}
		string script;
		if (tool == "__tools")
		{
			script = "window.ZxtApi?window.ZxtApi.tools:null";
		}
		else if (tool == "__plugin")
		{
			/* v5.92：插件沙箱同步桥 → 主页面 UserPlugins.bridge（宿主侧再校验一次权限） */
			/* UserPlugins 是顶层 const，不是 window 的属性；必须直接判断标识符是否存在（typeof 对未声明变量安全） */
			script = "(function(){try{return (typeof UserPlugins!=='undefined'&&UserPlugins.bridge)?UserPlugins.bridge(" + (string.IsNullOrWhiteSpace(argsJson) ? "{}" : argsJson) + "):{ok:false,error:'插件沙箱未加载'};}catch(e){return {ok:false,error:String(e&&e.message||e)};}})()";
		}
		else
		{
			script = "(function(){try{return window.ZxtApi?window.ZxtApi.callSync(" + JsStr(tool) + "," + (string.IsNullOrWhiteSpace(argsJson) ? "{}" : argsJson) + "):{ok:false,error:'本地 API 未加载'};}catch(e){return {ok:false,error:String(e&&e.message||e)};}})()";
		}
		string raw = null;
		string err = null;
		ManualResetEventSlim done = new ManualResetEventSlim(initialState: false);
		try
		{
			BeginInvoke((Action)(async () =>
			{
				int num = default;
				_ = num;
				_ = 0;
				try
				{
					_ = num;
					_ = 0;
					try
					{
						if (view.CoreWebView2 == null)
						{
							err = "界面还没准备好";
						}
						else
						{
							raw = await view.CoreWebView2.ExecuteScriptAsync(script);
						}
					}
					catch (Exception ex2)
					{
						err = ex2.Message;
					}
				}
				finally
				{
					done.Set();
				}
			}));
		}
		catch (Exception ex)
		{
			err = ex.Message;
		}
		if (!done.Wait(8000))
		{
			return "{\"ok\":false,\"error\":\"本地 API 超时\"}";
		}
		if (!string.IsNullOrEmpty(err))
		{
			return "{\"ok\":false,\"error\":" + JsStr(err) + "}";
		}
		if (string.IsNullOrEmpty(raw) || raw == "null")
		{
			return "{\"ok\":false,\"error\":\"本地 API 没有返回结果\"}";
		}
		return raw;
	}

	private static string JsStr(string s)
	{
		s = ((s == null) ? "" : s);
		return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r")
			.Replace("\n", "\\n")
			.Replace("\t", "\\t") + "\"";
	}

	private void PostToPage(string text)
	{
		try
		{
			if (InvokeRequired)
			{
				BeginInvoke((MethodInvoker)(() =>
				{
					PostToPage(text);
				}));
			}
			else
			{
				view.CoreWebView2.PostWebMessageAsString(text);
			}
		}
		catch
		{
		}
	}

	private void EnsureSpeaker()
	{
		if (speaker != null)
		{
			return;
		}
		speaker = new SpeechSynthesizer();
		speaker.SpeakCompleted += (object param0, SpeakCompletedEventArgs param1) =>
		{
			try
			{
				BeginInvoke((Action)(() =>
				{
					PostToPage("speakdone");
				}));
			}
			catch
			{
			}
		};
	}

	private void ToggleMax()
	{
		WindowState = ((WindowState != FormWindowState.Maximized) ? FormWindowState.Maximized : FormWindowState.Normal);
	}

	private void BuildTray()
	{
		tray = new NotifyIcon();
		try
		{
			tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
		}
		catch
		{
			tray.Icon = SystemIcons.Application;
		}
		tray.Text = "知行台";
		tray.Visible = true;
		ContextMenuStrip contextMenuStrip = new ContextMenuStrip();
		contextMenuStrip.Items.Add("打开知行台（Ctrl+Alt+Z）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
		});
		ToolStripMenuItem topItem = new ToolStripMenuItem("窗口置顶");
		topItem.CheckOnClick = true;
		topItem.Checked = savedTopMost;
		this.topItem = topItem;
		topItem.Click += (object param0, EventArgs param1) =>
		{
			TopMost = topItem.Checked;
			savedTopMost = TopMost;
			SaveBounds();
			PostToPage("pin|" + (TopMost ? "1" : "0"));
			ShowBalloon("知行台", TopMost ? "窗口已置顶，会一直压在其他窗口上面" : "已取消置顶");
		};
		contextMenuStrip.Items.Add(topItem);
		miniItem = new ToolStripMenuItem("今日小窗（右下角）");
		miniItem.Click += (object param0, EventArgs param1) =>
		{
			ShowApp();
			ToggleMini();
		};
		contextMenuStrip.Items.Add(miniItem);
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("随手记一句（Ctrl+Alt+N）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("wake");
		});
		contextMenuStrip.Items.Add("语音说一句（Ctrl+Alt+V）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("voice");
		});
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("开始专注（按设置时长）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("focus");
		});
		contextMenuStrip.Items.Add("休息 5 分钟（Ctrl+Alt+R）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("rest|5");
		});
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("今天还剩什么", null, (object param0, EventArgs param1) =>
		{
			PostToPage("summary");
		});
		contextMenuStrip.Items.Add("朗读今天的安排", null, (object param0, EventArgs param1) =>
		{
			PostToPage("speaktoday");
		});
		contextMenuStrip.Items.Add("朗读本周安排", null, (object param0, EventArgs param1) =>
		{
			PostToPage("speakweek");
		});
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("投喂文件 / 截图（Ctrl+Alt+F）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("ingest");
		});
		contextMenuStrip.Items.Add("截屏识别（Ctrl+Alt+X）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("shot");
		});
		contextMenuStrip.Items.Add("读剪贴板（Ctrl+Alt+C）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("clip");
		});
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("新建任务（Ctrl+Alt+T）", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("newtask");
		});
		contextMenuStrip.Items.Add("记一条注意事项", null, (object param0, EventArgs param1) =>
		{
			ShowApp();
			PostToPage("newnote");
		});
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("马上备份一份", null, (object param0, EventArgs param1) =>
		{
			PostToPage("backupnow");
			ShowBalloon("知行台", "正在把当前数据存到本机 backups 文件夹。");
		});
		contextMenuStrip.Items.Add("暂停提醒 1 小时", null, (object param0, EventArgs param1) =>
		{
			PostToPage("mute|60");
			ShowBalloon("知行台", "提醒已暂停 1 小时，到点不再弹窗。");
		});
		contextMenuStrip.Items.Add("恢复提醒", null, (object param0, EventArgs param1) =>
		{
			PostToPage("mute|0");
			ShowBalloon("知行台", "提醒已恢复，到点会正常弹窗。");
		});
		ToolStripMenuItem auto = new ToolStripMenuItem("开机自动启动");
		auto.Checked = IsAutoStart();
		autoItem = auto;
		auto.Click += (object param0, EventArgs param1) =>
		{
			SetAutoStart(!IsAutoStart());
			auto.Checked = IsAutoStart();
			ShowBalloon("知行台", auto.Checked ? "已设为开机自动启动" : "已取消开机自动启动");
		};
		contextMenuStrip.Items.Add(auto);
		contextMenuStrip.Items.Add(new ToolStripSeparator());
		contextMenuStrip.Items.Add("退出", null, (object param0, EventArgs param1) =>
		{
			reallyExit = true;
			Close();
		});
		tray.ContextMenuStrip = contextMenuStrip;
		tray.DoubleClick += (object param0, EventArgs param1) =>
		{
			ShowApp();
		};
		tray.BalloonTipClicked += (object param0, EventArgs param1) =>
		{
			ShowApp();
		};
	}

	private void ShowBalloon(string title, string body)
	{
		if (tray == null)
		{
			return;
		}
		try
		{
			tray.BalloonTipTitle = title;
			tray.BalloonTipText = body;
			tray.BalloonTipIcon = ToolTipIcon.Info;
			tray.ShowBalloonTip(8000);
		}
		catch
		{
		}
	}

	private void HideToTray()
	{
		SaveBounds();
		Hide();
		if (!trayHinted)
		{
			trayHinted = true;
			ShowBalloon("知行台还在后台", "日程提醒照常生效。点托盘图标，或按 Ctrl+Alt+Z 叫回来。");
		}
	}

	private void ToggleMini()
	{
		if (!miniMode)
		{
			miniPrevBounds = Bounds;
			miniPrevState = WindowState;
			miniPrevTopMost = TopMost;
			miniPrevMin = MinimumSize;
			if (WindowState == FormWindowState.Maximized)
			{
				WindowState = FormWindowState.Normal;
			}
			MinimumSize = new Size(320, 420);
			miniMode = true;
			int val = 430;
			int val2 = 660;
			Rectangle workingArea = Screen.FromControl(this).WorkingArea;
			val = Math.Min(val, workingArea.Width - 24);
			val2 = Math.Min(val2, workingArea.Height - 24);
			Bounds = new Rectangle(workingArea.Right - val - 16, workingArea.Bottom - val2 - 16, val, val2);
			TopMost = true;
			if (miniItem != null)
			{
				miniItem.Text = "还原主窗口";
			}
			PostToPage("mini|1");
			ShowBalloon("今日小窗", "已缩到右下角。再点一次「小窗」或托盘里的「还原主窗口」回来。");
		}
		else
		{
			miniMode = false;
			MinimumSize = miniPrevMin;
			Bounds = miniPrevBounds;
			if (miniPrevState == FormWindowState.Maximized)
			{
				WindowState = FormWindowState.Maximized;
			}
			TopMost = miniPrevTopMost;
			savedTopMost = TopMost;
			if (miniItem != null)
			{
				miniItem.Text = "今日小窗（右下角）";
			}
			PostToPage("mini|0");
			SaveBounds();
			ShowApp();
		}
	}

	public void ShowApp()
	{
		if (!Visible)
		{
			Show();
		}
		if (WindowState == FormWindowState.Minimized)
		{
			WindowState = FormWindowState.Normal;
		}
		BringToFront();
		Activate();
		SetForegroundWindow(Handle);
		view.Focus();
		PostToPage("wake");
	}

	[DllImport("user32.dll")]
	private static extern bool SetForegroundWindow(IntPtr h);

	private static bool IsAutoStart()
	{
		try
		{
			using RegistryKey registryKey = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
			if (registryKey == null)
			{
				return false;
			}
			string text = registryKey.GetValue("Zhixingtai") as string;
			if (string.IsNullOrEmpty(text))
			{
				return false;
			}
			return text.IndexOf(Application.ExecutablePath, StringComparison.OrdinalIgnoreCase) >= 0;
		}
		catch
		{
			return false;
		}
	}

	private static void SetAutoStart(bool on)
	{
		try
		{
			using RegistryKey registryKey = Registry.CurrentUser.CreateSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
			if (registryKey != null)
			{
				if (on)
				{
					registryKey.SetValue("Zhixingtai", "\"" + Application.ExecutablePath + "\" -tray");
				}
				else
				{
					registryKey.DeleteValue("Zhixingtai", throwOnMissingValue: false);
				}
			}
		}
		catch
		{
		}
	}

	protected override void WndProc(ref Message m)
	{
		if (m.Msg == 36)
		{
			MINMAXINFO structure = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));
			Rectangle workingArea = Screen.FromHandle(Handle).WorkingArea;
			structure.ptMaxPosition.X = workingArea.X;
			structure.ptMaxPosition.Y = workingArea.Y;
			structure.ptMaxSize.X = workingArea.Width;
			structure.ptMaxSize.Y = workingArea.Height;
			structure.ptMinTrackSize.X = (miniMode ? 320 : 900);
			structure.ptMinTrackSize.Y = (miniMode ? 420 : 620);
			Marshal.StructureToPtr(structure, m.LParam, fDeleteOld: true);
		}
		else if (m.Msg == 132 && WindowState == FormWindowState.Normal)
		{
			base.WndProc(ref m);
			if ((int)m.Result == 1)
			{
				Point point = PointToClient(Cursor.Position);
				int num = 5;
				bool flag = point.X <= num;
				bool flag2 = point.X >= ClientSize.Width - num;
				bool flag3 = point.Y <= num;
				bool flag4 = point.Y >= ClientSize.Height - num;
				if (flag3 && flag)
				{
					m.Result = (IntPtr)13;
				}
				else if (flag3 && flag2)
				{
					m.Result = (IntPtr)14;
				}
				else if (flag4 && flag)
				{
					m.Result = (IntPtr)16;
				}
				else if (flag4 && flag2)
				{
					m.Result = (IntPtr)17;
				}
				else if (flag)
				{
					m.Result = (IntPtr)10;
				}
				else if (flag2)
				{
					m.Result = (IntPtr)11;
				}
				else if (flag3)
				{
					m.Result = (IntPtr)12;
				}
				else if (flag4)
				{
					m.Result = (IntPtr)15;
				}
			}
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23162)
		{
			if (Visible && WindowState != FormWindowState.Minimized && ContainsFocus)
			{
				HideToTray();
			}
			else
			{
				ShowApp();
			}
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23163)
		{
			ShowApp();
			PostToPage("wake");
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23164)
		{
			ShowApp();
			PostToPage("rest|5");
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23165)
		{
			ShowApp();
			PostToPage("newtask");
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23167)
		{
			ShowApp();
			PostToPage("ingest");
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23169)
		{
			ShowApp();
			PostToPage("clip");
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23168)
		{
			ShowApp();
			PostToPage("shot");
		}
		else if (m.Msg == 786 && m.WParam.ToInt32() == 23166)
		{
			ShowApp();
			PostToPage("voice");
		}
		else
		{
			base.WndProc(ref m);
		}
	}

	protected override void OnHandleCreated(EventArgs e)
	{
		base.OnHandleCreated(e);
		string text = "";
		if (!RegisterHotKey(Handle, 23162, 16387, 90))
		{
			text += "Ctrl+Alt+Z ";
		}
		if (!RegisterHotKey(Handle, 23163, 16387, 78))
		{
			text += "Ctrl+Alt+N ";
		}
		if (!RegisterHotKey(Handle, 23164, 16387, 82))
		{
			text += "Ctrl+Alt+R ";
		}
		if (!RegisterHotKey(Handle, 23165, 16387, 84))
		{
			text += "Ctrl+Alt+T ";
		}
		if (!RegisterHotKey(Handle, 23166, 16387, 86))
		{
			text += "Ctrl+Alt+V ";
		}
		if (!RegisterHotKey(Handle, 23167, 16387, 70))
		{
			text += "Ctrl+Alt+F ";
		}
		if (!RegisterHotKey(Handle, 23168, 16387, 88))
		{
			text += "Ctrl+Alt+X ";
		}
		if (!RegisterHotKey(Handle, 23169, 16387, 67))
		{
			text += "Ctrl+Alt+C ";
		}
		if (text.Length <= 0)
		{
			return;
		}
		string msg = "这些全局快捷键已被其他软件占用：" + text.Trim() + "。软件内的按钮和菜单仍然能用。";
		try
		{
			BeginInvoke((MethodInvoker)(() =>
			{
				ShowBalloon("有快捷键被占用", msg);
			}));
		}
		catch
		{
		}
	}

	protected override void OnHandleDestroyed(EventArgs e)
	{
		UnregisterHotKey(Handle, 23162);
		UnregisterHotKey(Handle, 23163);
		UnregisterHotKey(Handle, 23164);
		UnregisterHotKey(Handle, 23165);
		UnregisterHotKey(Handle, 23166);
		UnregisterHotKey(Handle, 23167);
		UnregisterHotKey(Handle, 23168);
		UnregisterHotKey(Handle, 23169);
		base.OnHandleDestroyed(e);
	}

	protected override void OnFormClosing(FormClosingEventArgs e)
	{
		if (!reallyExit && e.CloseReason == CloseReason.UserClosing)
		{
			e.Cancel = true;
			HideToTray();
			return;
		}
		SaveBounds();
		try
		{
			if (phone != null)
			{
				phone.Stop();
				phone = null;
			}
		}
		catch
		{
		}
		try
		{
			if (speaker != null)
			{
				speaker.Dispose();
				speaker = null;
			}
		}
		catch
		{
		}
		try
		{
			if (tray != null)
			{
				tray.Visible = false;
				tray.Dispose();
			}
		}
		catch
		{
		}
		base.OnFormClosing(e);
	}

	protected override void OnResize(EventArgs e)
	{
		base.OnResize(e);
		if (view != null && view.CoreWebView2 != null)
		{
			PostToPage("state|" + ((WindowState == FormWindowState.Maximized) ? "max" : "normal"));
		}
	}
}
