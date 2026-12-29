using System;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace Zhixingtai;

internal static class Program
{
	private static Mutex mutex;

	private static EventWaitHandle wake;

	[STAThread]
	private static void Main(string[] args)
	{
		bool createdNew = true;
		try
		{
			mutex = new Mutex(initiallyOwned: true, "Local\\Zhixingtai_SingleInstance_v1", out createdNew);
		}
		catch
		{
			createdNew = true;
		}
		if (!createdNew)
		{
			try
			{
				if (EventWaitHandle.TryOpenExisting("Zhixingtai_Wake_v1", out var result))
				{
					result.Set();
					Thread.Sleep(120);
				}
				return;
			}
			catch
			{
				return;
			}
		}
		Application.EnableVisualStyles();
		Application.SetCompatibleTextRenderingDefault(defaultValue: false);
		try
		{
			ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
			try
			{
				ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls13;
			}
			catch
			{
			}
			ServicePointManager.DefaultConnectionLimit = 32;
			ServicePointManager.Expect100Continue = false;
		}
		catch
		{
		}
		string baseDirectory = AppDomain.CurrentDomain.BaseDirectory;
		string text = Path.Combine(baseDirectory, "app");
		if (!Directory.Exists(text))
		{
			text = baseDirectory;
		}
		string integrityReason;
		if (!AppIntegrity.Verify(text, out integrityReason))
		{
			MessageBox.Show("应用文件完整性校验失败，程序不能启动：" + integrityReason + "\n请重新安装官方版本。", "知行台", MessageBoxButtons.OK, MessageBoxIcon.Hand);
			return;
		}
		bool startHidden = false;
		for (int i = 0; i < args.Length; i++)
		{
			if (args[i] == "-tray")
			{
				startHidden = true;
			}
		}
		LocalServer localServer = new LocalServer(text);
		try
		{
			localServer.Start();
		}
		catch (Exception ex)
		{
			MessageBox.Show("转发服务启动失败：" + ex.Message, "知行台", MessageBoxButtons.OK, MessageBoxIcon.Hand);
			return;
		}
		MainForm form = new MainForm(text, localServer.Port);
		form.StartHidden = startHidden;
		form.McpUrl = localServer.McpUrl;
		form.McpAuditUrl = localServer.McpAuditUrl;
		form.McpConfigUrl = localServer.McpConfigUrl;
		form.McpStdioPath = Path.Combine(baseDirectory, "mcp-stdio.ps1");
		form.Server = localServer;
		localServer.AppBridge = form.CallApp;
		try
		{
			wake = new EventWaitHandle(initialState: false, EventResetMode.AutoReset, "Zhixingtai_Wake_v1");
			Thread thread = new Thread(() =>
			{
				while (true)
				{
					wake.WaitOne();
					try
					{
						form.BeginInvoke((MethodInvoker)(() =>
						{
							form.ShowApp();
						}));
					}
					catch
					{
						break;
					}
				}
			});
			thread.IsBackground = true;
			thread.Start();
		}
		catch
		{
		}
		Application.Run(form);
		try
		{
			localServer.Stop();
		}
		catch
		{
		}
		try
		{
			mutex.ReleaseMutex();
		}
		catch
		{
		}
	}
}
