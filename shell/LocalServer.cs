using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace Zhixingtai;

internal class LocalServer
{
	private TcpListener tcp;

	private Thread loop;

	private string root;

	private volatile bool running = true;

	public Func<string, string, string> AppBridge;

	private static readonly object AuditLock = new object();

	private static readonly string[] AllowedHosts = new string[21]
	{
		"ark.cn-beijing.volces.com", "maas-api.cn-huabei-1.xf-yun.com", "spark-api-open.xf-yun.com", "open.bigmodel.cn", "api.siliconflow.cn", "api.deepseek.com", "api.moonshot.cn", "dashscope.aliyuncs.com", "api.openai.com", "api.anthropic.com",
		"generativelanguage.googleapis.com", "api.mistral.ai", "openrouter.ai", "caldav.icloud.com", "caldav.google.com", "apidata.googleusercontent.com", "dav.jianguoyun.com", "dav.mail.qq.com", "caldav.feishu.cn", "127.0.0.1",
		"localhost"
	};

	private static DateTime extraHostsAt = DateTime.MinValue;

	private static string[] extraHostsCache = new string[0];

	public int Port { get; private set; }

	public string McpToken { get; private set; }

	public string McpUrl => "http://127.0.0.1:" + Port + "/mcp?t=" + McpToken;

	public string McpAuditUrl => "http://127.0.0.1:" + Port + "/mcp/audit?t=" + McpToken;

	public string McpConfigUrl => "http://127.0.0.1:" + Port + "/mcp/config?t=" + McpToken;

	public bool McpReadOnly { get; private set; }

	public string McpUrlFile => Path.Combine(McpDataDir(), "mcp-url.txt");

	private static string McpReadOnlyFile()
	{
		return Path.Combine(McpDataDir(), "mcp-readonly.txt");
	}

	private static bool LoadMcpReadOnly()
	{
		try
		{
			return File.Exists(McpReadOnlyFile()) && File.ReadAllText(McpReadOnlyFile(), Encoding.UTF8).Trim() == "1";
		}
		catch
		{
			return false;
		}
	}

	private static string McpDataDir()
	{
		string text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhixingtai");
		Directory.CreateDirectory(text);
		return text;
	}

	private static string ExtraHostsFile()
	{
		return Path.Combine(McpDataDir(), "allowed-hosts.txt");
	}

	private static string[] ExtraHosts()
	{
		try
		{
			string path = ExtraHostsFile();
			DateTime dateTime = (File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue);
			if (dateTime == extraHostsAt)
			{
				return extraHostsCache;
			}
			extraHostsAt = dateTime;
			if (!File.Exists(path))
			{
				extraHostsCache = new string[0];
				return extraHostsCache;
			}
			List<string> list = new List<string>();
			string[] array = File.ReadAllLines(path, Encoding.UTF8);
			foreach (string text in array)
			{
				string text2 = (text ?? "").Trim().ToLowerInvariant();
				if (text2.Length == 0 || text2.Length > 253)
				{
					continue;
				}
				bool flag = true;
				string text3 = text2;
				foreach (char c in text3)
				{
					if (!char.IsLetterOrDigit(c) && c != '.' && c != '-')
					{
						flag = false;
						break;
					}
				}
				if (flag && !(text2 == "localhost") && !text2.EndsWith(".local") && !IPAddress.TryParse(text2, out var _))
				{
					list.Add(text2);
				}
			}
			extraHostsCache = list.ToArray();
			return extraHostsCache;
		}
		catch
		{
			return extraHostsCache;
		}
	}

	public LocalServer(string appRoot)
	{
		root = appRoot;
		McpToken = LoadMcpToken();
		McpReadOnly = LoadMcpReadOnly();
	}

	private static string LoadMcpToken()
	{
		try
		{
			string text = McpDataDir();
			Directory.CreateDirectory(text);
			string path = Path.Combine(text, "mcp-token.txt");
			if (File.Exists(path))
			{
				string text2 = File.ReadAllText(path, Encoding.UTF8).Trim();
				if (text2.Length >= 32)
				{
					return text2;
				}
			}
			byte[] array = new byte[24];
			using (RNGCryptoServiceProvider rNGCryptoServiceProvider = new RNGCryptoServiceProvider())
			{
				rNGCryptoServiceProvider.GetBytes(array);
			}
			string text3 = BitConverter.ToString(array).Replace("-", "").ToLowerInvariant();
			File.WriteAllText(path, text3, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
			return text3;
		}
		catch
		{
			return Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
		}
	}

	public int Start()
	{
		for (int i = 8787; i < 8820; i++)
		{
			try
			{
				TcpListener tcpListener = new TcpListener(IPAddress.Loopback, i);
				tcpListener.Start();
				tcp = tcpListener;
				Port = i;
			}
			catch
			{
				continue;
			}
			break;
		}
		if (tcp == null)
		{
			try
			{
				TcpListener tcpListener2 = new TcpListener(IPAddress.Loopback, 0);
				tcpListener2.Start();
				tcp = tcpListener2;
				Port = ((IPEndPoint)tcpListener2.LocalEndpoint).Port;
			}
			catch
			{
			}
		}
		if (tcp == null)
		{
			throw new Exception("8787-8819 和系统临时端口都占用了");
		}
		loop = new Thread(Loop);
		loop.IsBackground = true;
		loop.Start();
		try
		{
			File.WriteAllText(McpUrlFile, McpUrl, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
		}
		catch
		{
		}
		return Port;
	}

	public void Stop()
	{
		running = false;
		try
		{
			if (tcp != null)
			{
				tcp.Stop();
			}
		}
		catch
		{
		}
	}

	private void Loop()
	{
		while (running)
		{
			TcpClient tcpClient = null;
			try
			{
				tcpClient = tcp.AcceptTcpClient();
			}
			catch
			{
				break;
			}
			ThreadPool.QueueUserWorkItem(Handle, tcpClient);
		}
	}

	private void Handle(object state)
	{
		TcpClient tcpClient = (TcpClient)state;
		try
		{
			tcpClient.ReceiveTimeout = 30000;
			tcpClient.SendTimeout = 30000;
			using (tcpClient)
			{
				using NetworkStream s = tcpClient.GetStream();
				string text = ReadHead(s);
				if (text == null)
				{
					return;
				}
				string[] array = text.Split(new string[1] { "\r\n" }, StringSplitOptions.None);
				string[] array2 = array[0].Split(' ');
				if (array2.Length < 2)
				{
					return;
				}
				string text2 = array2[0].ToUpperInvariant();
				string text3 = array2[1];
				Dictionary<string, string> dictionary = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
				for (int i = 1; i < array.Length; i++)
				{
					int num = array[i].IndexOf(':');
					if (num > 0)
					{
						dictionary[array[i].Substring(0, num).Trim()] = array[i].Substring(num + 1).Trim();
					}
				}
				int result = 0;
				if (dictionary.ContainsKey("Content-Length"))
				{
					int.TryParse(dictionary["Content-Length"], out result);
				}
				byte[] body = ReadBody(s, result);
				if (dictionary.TryGetValue("Origin", out var value) && !string.IsNullOrEmpty(value))
				{
					bool flag = false;
					if (Uri.TryCreate(value, UriKind.Absolute, out var result2))
					{
						string text4 = (result2.Host ?? "").Trim('[', ']').ToLowerInvariant();
						flag = (result2.Scheme == Uri.UriSchemeHttps && text4 == "zhixingtai.app") || (result2.Scheme == Uri.UriSchemeHttp && (text4 == "127.0.0.1" || text4 == "localhost" || text4 == "::1"));
					}
					if (!flag)
					{
						Write(s, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("origin not allowed"), null);
						return;
					}
				}
				int num2 = text3.IndexOf('?');
				string text5 = ((num2 >= 0) ? text3.Substring(0, num2) : text3);
				string text6 = ((num2 >= 0) ? text3.Substring(num2 + 1) : "");
				if (text2 == "OPTIONS")
				{
					Write(s, 204, "No Content", "text/plain", new byte[0], null);
					return;
				}
				switch (text5)
				{
				case "/health":
					Write(s, 200, "OK", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("ok"), null);
					return;
				case "/mcp/config":
					McpConfig(s, text2, text6);
					return;
				case "/mcp/audit":
					McpAudit(s, text2, text6);
					return;
				case "/mcp":
					Mcp(s, text2, text6, body);
					return;
				case "/ocr":
					Ocr(s, text2, body);
					return;
				case "/image":
					ImagePages(s, text2, body);
					return;
				case "/office":
					Office(s, text2, body);
					return;
				case "/extract":
					Archive(s, text2, body);
					return;
				case "/fetch":
				{
					string url = null;
					if (!string.IsNullOrEmpty(text6))
					{
						string[] array3 = text6.Split('&');
						for (int j = 0; j < array3.Length; j++)
						{
							if (array3[j].StartsWith("url="))
							{
								url = Uri.UnescapeDataString(array3[j].Substring(4));
								break;
							}
						}
					}
					FetchPage(s, url);
					return;
				}
				}
				string text7 = text5.TrimStart('/');
				int num3 = text7.IndexOf('/');
				string text8 = ((num3 >= 0) ? text7.Substring(0, num3) : text7);
				if (text5 == "/proxy" || (text8.IndexOf('.') > 0 && !IsAsset(text5)))
				{
					string url2 = null;
					if (text5 == "/proxy")
					{
						if (!string.IsNullOrEmpty(text6))
						{
							string[] array4 = text6.Split('&');
							for (int k = 0; k < array4.Length; k++)
							{
								if (array4[k].StartsWith("url="))
								{
									url2 = Uri.UnescapeDataString(array4[k].Substring(4));
									break;
								}
							}
						}
					}
					else
					{
						url2 = "https://" + text7 + ((text6.Length > 0) ? ("?" + text6) : "");
					}
					ProxyUrl(s, text2, url2, dictionary, body);
				}
				else
				{
					ServeFile(s, text5);
				}
			}
		}
		catch
		{
		}
	}

	private void ImagePages(NetworkStream s, string method, byte[] body)
	{
		try
		{
			if (method != "POST")
			{
				Write(s, 405, "Method Not Allowed", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"POST only\"}"), null);
				return;
			}
			if (body == null || body.Length == 0)
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"empty body\"}"), null);
				return;
			}
			if (body.Length > 83886080)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"image too large\"}"), null);
				return;
			}
			string json = Encoding.UTF8.GetString(body);
			string text = JsonStr(json, "data");
			if (string.IsNullOrEmpty(text))
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"need data\"}"), null);
				return;
			}
			byte[] array = Convert.FromBase64String(text);
			if (array.Length == 0 || array.Length > 67108864)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"image too large\"}"), null);
				return;
			}
			List<string> list = new List<string>();
			using (MemoryStream stream = new MemoryStream(array, writable: false))
			{
				using Image image = Image.FromStream(stream, useEmbeddedColorManagement: true, validateImageData: true);
				int num = 1;
				try
				{
					num = image.GetFrameCount(FrameDimension.Page);
				}
				catch
				{
				}
				if (num < 1)
				{
					num = 1;
				}
				int num2 = Math.Min(num, 8);
				for (int i = 0; i < num2; i++)
				{
					if (num > 1)
					{
						try
						{
							image.SelectActiveFrame(FrameDimension.Page, i);
						}
						catch
						{
						}
					}
					int num3 = image.Width;
					int num4 = image.Height;
					if (num3 > 1600)
					{
						num4 = (int)Math.Round((double)num4 * 1600.0 / (double)num3);
						num3 = 1600;
					}
					if (num3 < 1 || num4 < 1)
					{
						continue;
					}
					using Bitmap bitmap = new Bitmap(num3, num4);
					using Graphics graphics = Graphics.FromImage(bitmap);
					using MemoryStream memoryStream = new MemoryStream();
					graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
					graphics.DrawImage(image, 0, 0, num3, num4);
					bitmap.Save(memoryStream, ImageFormat.Png);
					list.Add("data:image/png;base64," + Convert.ToBase64String(memoryStream.ToArray()));
				}
			}
			if (list.Count == 0)
			{
				throw new Exception("这个文件里没有可转换的页面");
			}
			StringBuilder stringBuilder = new StringBuilder("{\"ok\":true,\"pages\":[");
			for (int j = 0; j < list.Count; j++)
			{
				if (j > 0)
				{
					stringBuilder.Append(',');
				}
				stringBuilder.Append('"').Append(list[j]).Append('"');
			}
			stringBuilder.Append("]}");
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(stringBuilder.ToString()), null);
		}
		catch (Exception ex)
		{
			string s2 = "{\"ok\":false,\"error\":\"" + Escape(ex.Message) + "\"}";
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
		}
	}

	private void Ocr(NetworkStream s, string method, byte[] body)
	{
		string text = null;
		string text2 = null;
		try
		{
			if (method != "POST")
			{
				Write(s, 405, "Method Not Allowed", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"POST only\"}"), null);
				return;
			}
			if (body == null || body.Length == 0)
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"empty body\"}"), null);
				return;
			}
			if (body.Length > 33554432)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"image too large\"}"), null);
				return;
			}
			string text3 = Encoding.UTF8.GetString(body);
			int num = text3.IndexOf("base64,", StringComparison.OrdinalIgnoreCase);
			if (num < 0)
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"need data url\"}"), null);
				return;
			}
			string text4 = text3.Substring(0, num).ToLowerInvariant();
			string text5;
			if (text4.Contains("jpeg") || text4.Contains("jpg"))
			{
				text5 = "jpg";
			}
			else if (text4.Contains("webp"))
			{
				text5 = "webp";
			}
			else
			{
				text5 = (text4.Contains("bmp") ? "bmp" : "png");
			}
			byte[] array = Convert.FromBase64String(text3.Substring(num + 7).Trim());
			if (array.Length == 0 || array.Length > 33554432)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"image too large\"}"), null);
				return;
			}
			string text6 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ocr.ps1");
			if (!File.Exists(text6))
			{
				Write(s, 500, "Server Error", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"ocr.ps1 missing\"}"), null);
				return;
			}
			string text7 = Guid.NewGuid().ToString("N");
			text = Path.Combine(Path.GetTempPath(), "zxtocr_" + text7 + "." + text5);
			text2 = text + ".txt";
			File.WriteAllBytes(text, array);
			ProcessStartInfo processStartInfo = new ProcessStartInfo("powershell.exe");
			processStartInfo.UseShellExecute = false;
			processStartInfo.CreateNoWindow = true;
			processStartInfo.RedirectStandardOutput = true;
			processStartInfo.RedirectStandardError = true;
			processStartInfo.Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + text6 + "\" -Path \"" + text + "\" -Out \"" + text2 + "\"";
			using (Process process = Process.Start(processStartInfo))
			{
				if (process == null)
				{
					throw new Exception("powershell not started");
				}
				if (!process.WaitForExit(30000))
				{
					try
					{
						process.Kill();
					}
					catch
					{
					}
					throw new Exception("OCR timeout");
				}
			}
			string text8 = (File.Exists(text2) ? File.ReadAllText(text2, Encoding.UTF8).Trim() : "");
			if (text8.StartsWith("ERR:", StringComparison.OrdinalIgnoreCase))
			{
				string s2 = "{\"ok\":false,\"error\":\"" + Escape(text8.Substring(4).Trim()) + "\"}";
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
			}
			else if (text8 == "NOENGINE")
			{
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"no chinese ocr pack\"}"), null);
			}
			else
			{
				text8 = text8.Replace("\t", " ").Trim();
				string s3 = "{\"ok\":true,\"text\":\"" + Escape(text8) + "\"}";
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s3), null);
			}
		}
		catch (Exception ex)
		{
			string s4 = "{\"ok\":false,\"error\":\"" + Escape(ex.Message) + "\"}";
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s4), null);
		}
		finally
		{
			try
			{
				if (text != null && File.Exists(text))
				{
					File.Delete(text);
				}
			}
			catch
			{
			}
			try
			{
				if (text2 != null && File.Exists(text2))
				{
					File.Delete(text2);
				}
			}
			catch
			{
			}
		}
	}

	private void Office(NetworkStream s, string method, byte[] body)
	{
		string text = null;
		string text2 = null;
		try
		{
			if (method != "POST")
			{
				Write(s, 405, "Method Not Allowed", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"POST only\"}"), null);
				return;
			}
			if (body == null || body.Length == 0)
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"empty body\"}"), null);
				return;
			}
			if (body.Length > 100663296)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"file too large\"}"), null);
				return;
			}
			string json = Encoding.UTF8.GetString(body);
			string text3 = JsonStr(json, "ext").ToLowerInvariant();
			string text4 = JsonStr(json, "data");
			if (text3 != ".doc" && text3 != ".xls" && text3 != ".xlsb" && text3 != ".ppt" && text3 != ".wps" && text3 != ".et" && text3 != ".dps")
			{
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"unsupported office ext\"}"), null);
				return;
			}
			if (string.IsNullOrEmpty(text4))
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"need data\"}"), null);
				return;
			}
			byte[] array = Convert.FromBase64String(text4);
			if (array.Length == 0 || array.Length > 67108864)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"file too large\"}"), null);
				return;
			}
			string text5 = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "office.ps1");
			if (!File.Exists(text5))
			{
				Write(s, 500, "Server Error", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"office.ps1 missing\"}"), null);
				return;
			}
			string text6 = Guid.NewGuid().ToString("N");
			text = Path.Combine(Path.GetTempPath(), "zxtoffice_" + text6 + text3);
			text2 = text + ".txt";
			File.WriteAllBytes(text, array);
			ProcessStartInfo processStartInfo = new ProcessStartInfo("powershell.exe");
			processStartInfo.UseShellExecute = false;
			processStartInfo.CreateNoWindow = true;
			processStartInfo.RedirectStandardOutput = true;
			processStartInfo.RedirectStandardError = true;
			processStartInfo.Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + text5 + "\" -Path \"" + text + "\" -Out \"" + text2 + "\"";
			using (Process process = Process.Start(processStartInfo))
			{
				if (process == null)
				{
					throw new Exception("powershell not started");
				}
				if (!process.WaitForExit(90000))
				{
					try
					{
						process.Kill();
					}
					catch
					{
					}
					throw new Exception("Office 转换超时");
				}
			}
			string text7 = (File.Exists(text2) ? File.ReadAllText(text2, Encoding.UTF8).Trim() : "");
			if (text7.StartsWith("ERR:", StringComparison.OrdinalIgnoreCase))
			{
				string s2 = "{\"ok\":false,\"error\":\"" + Escape(text7.Substring(4).Trim()) + "\"}";
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
			}
			else if (text7.Length == 0)
			{
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"empty text\"}"), null);
			}
			else
			{
				string s3 = "{\"ok\":true,\"text\":\"" + Escape(text7) + "\"}";
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s3), null);
			}
		}
		catch (Exception ex)
		{
			string s4 = "{\"ok\":false,\"error\":\"" + Escape(ex.Message) + "\"}";
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s4), null);
		}
		finally
		{
			try
			{
				if (text != null && File.Exists(text))
				{
					File.Delete(text);
				}
			}
			catch
			{
			}
			try
			{
				if (text2 != null && File.Exists(text2))
				{
					File.Delete(text2);
				}
			}
			catch
			{
			}
		}
	}

	private static string JsonStr(string json, string key)
	{
		Match match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"([^\"]*)\"");
		if (!match.Success)
		{
			return "";
		}
		return match.Groups[1].Value;
	}

	private void Archive(NetworkStream s, string method, byte[] body)
	{
		string text = null;
		try
		{
			if (method != "POST")
			{
				Write(s, 405, "Method Not Allowed", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"POST only\"}"), null);
				return;
			}
			if (body == null || body.Length == 0)
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"empty body\"}"), null);
				return;
			}
			if (body.Length > 125829120)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"压缩包太大\"}"), null);
				return;
			}
			string json = Encoding.UTF8.GetString(body);
			string text2 = JsonStr(json, "name");
			string text3 = JsonStr(json, "data");
			if (string.IsNullOrEmpty(text3))
			{
				Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"need data\"}"), null);
				return;
			}
			byte[] array = Convert.FromBase64String(text3);
			if (array.Length == 0 || array.Length > 100663296)
			{
				Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"压缩包太大\"}"), null);
				return;
			}
			string text4 = Path.GetExtension(text2);
			if (string.IsNullOrEmpty(text4))
			{
				text4 = ".bin";
			}
			text4 = text4.ToLowerInvariant();
			string text5 = (text2 ?? "").ToLowerInvariant();
			if (text5.EndsWith(".tar.gz"))
			{
				text4 = ".tar.gz";
			}
			else if (text5.EndsWith(".tar.bz2"))
			{
				text4 = ".tar.bz2";
			}
			else if (text5.EndsWith(".tar.xz"))
			{
				text4 = ".tar.xz";
			}
			string text6 = Find7z();
			string text7 = null;
			if (text6 == null)
			{
				string text8 = Path.Combine(Environment.SystemDirectory, "tar.exe");
				try
				{
					if (File.Exists(text8))
					{
						text7 = text8;
					}
				}
				catch
				{
				}
			}
			int num;
			switch (text4)
			{
			default:
				num = ((text4 == ".tar.xz") ? 1 : 0);
				break;
			case ".tar":
			case ".tar.gz":
			case ".tgz":
			case ".tar.bz2":
			case ".tbz2":
				num = 1;
				break;
			}
			bool flag = (byte)num != 0;
			if (flag && text7 == null)
			{
				string text9 = Path.Combine(Environment.SystemDirectory, "tar.exe");
				try
				{
					if (File.Exists(text9))
					{
						text7 = text9;
					}
				}
				catch
				{
				}
			}
			if (flag && text7 != null)
			{
				text6 = null;
			}
			if (text6 == null && text7 == null)
			{
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"这台电脑没找到 7-Zip 或 tar，先把压缩包解成 zip 再丢\"}"), null);
				return;
			}
			string text10 = Guid.NewGuid().ToString("N");
			text = Path.Combine(Path.GetTempPath(), "zxtarc_" + text10);
			string text11 = Path.Combine(text, "out");
			Directory.CreateDirectory(text11);
			string text12 = Path.Combine(text, "in" + text4);
			File.WriteAllBytes(text12, array);
			ProcessStartInfo processStartInfo;
			if (text6 != null)
			{
				processStartInfo = new ProcessStartInfo(text6);
				processStartInfo.Arguments = "x -y -bd -bso0 -bsp0 -p\"\" -o\"" + text11 + "\" \"" + text12 + "\"";
			}
			else
			{
				processStartInfo = new ProcessStartInfo(text7);
				processStartInfo.Arguments = "-xf \"" + text12 + "\" -C \"" + text11 + "\"";
			}
			processStartInfo.UseShellExecute = false;
			processStartInfo.CreateNoWindow = true;
			processStartInfo.WorkingDirectory = text;
			processStartInfo.RedirectStandardInput = true;
			processStartInfo.RedirectStandardOutput = true;
			processStartInfo.RedirectStandardError = true;
			using (Process process = Process.Start(processStartInfo))
			{
				if (process == null)
				{
					throw new Exception("解压工具没启动起来");
				}
				try
				{
					process.StandardInput.Close();
				}
				catch
				{
				}
				if (!process.WaitForExit(60000))
				{
					try
					{
						process.Kill();
					}
					catch
					{
					}
					throw new Exception("解压超时，压缩包可能太大或带密码");
				}
			}
			string[] files = Directory.GetFiles(text11, "*", SearchOption.AllDirectories);
			StringBuilder stringBuilder = new StringBuilder();
			int num2 = 0;
			long num3 = 0L;
			string[] array2 = files;
			foreach (string text13 in array2)
			{
				if (num2 >= 24)
				{
					break;
				}
				long num4 = 0L;
				try
				{
					num4 = new FileInfo(text13).Length;
				}
				catch
				{
					continue;
				}
				if (num4 <= 0 || num4 > 67108864)
				{
					continue;
				}
				if (num3 + num4 > 100663296)
				{
					break;
				}
				string input = Path.GetExtension(text13).ToLowerInvariant();
				if (Regex.IsMatch(input, "^\\.(txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|log|srt|vtt|ics|eml|mhtml?|mht|epub|ofd|xmind|rtf|docx?|docm|xlsx?|xlsb|xlsm|pptx?|pptm|odt|ods|odp|ott|ots|otp|pdf|pages|numbers|key|png|jpe?g|jfif|webp|avif|svg|bmp|gif|heic|heif|tif|tiff|mp4|mov|m4v|webm|avi|mkv|mp3|wav|m4a|m4b|aac|flac|ogg|opus|wma|wps|et|dps)$"))
				{
					string t = text13.Substring(text11.Length).TrimStart('\\', '/').Replace('\\', '/');
					byte[] inArray = File.ReadAllBytes(text13);
					if (num2 > 0)
					{
						stringBuilder.Append(",");
					}
					stringBuilder.Append("{\"name\":\"" + Escape(t) + "\",\"data\":\"" + Convert.ToBase64String(inArray) + "\"}");
					num2++;
					num3 += num4;
				}
			}
			if (num2 == 0)
			{
				Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"压缩包里没有能读的文件\"}"), null);
				return;
			}
			string s2 = "{\"ok\":true,\"files\":[" + stringBuilder.ToString() + "]}";
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
		}
		catch (Exception ex)
		{
			string s3 = "{\"ok\":false,\"error\":\"" + Escape(ex.Message) + "\"}";
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s3), null);
		}
		finally
		{
			try
			{
				if (text != null && Directory.Exists(text))
				{
					Directory.Delete(text, recursive: true);
				}
			}
			catch
			{
			}
		}
	}

	private static string Find7z()
	{
		string[] array = new string[3]
		{
			Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "7-Zip", "7z.exe"),
			Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "7-Zip", "7z.exe"),
			Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "7z.exe")
		};
		string[] array2 = array;
		foreach (string text in array2)
		{
			try
			{
				if (File.Exists(text))
				{
					return text;
				}
			}
			catch
			{
			}
		}
		try
		{
			string text2 = Environment.GetEnvironmentVariable("PATH") ?? "";
			string[] array3 = text2.Split(new char[1] { ';' }, StringSplitOptions.RemoveEmptyEntries);
			foreach (string text3 in array3)
			{
				string text4 = text3.Trim().Trim('"');
				if (text4.Length != 0)
				{
					string text5 = Path.Combine(text4, "7z.exe");
					string text6 = Path.Combine(text4, "7za.exe");
					if (File.Exists(text5))
					{
						return text5;
					}
					if (File.Exists(text6))
					{
						return text6;
					}
				}
			}
		}
		catch
		{
		}
		return null;
	}

	private void FetchPage(NetworkStream s, string url)
	{
		if (string.IsNullOrEmpty(url) || (!url.StartsWith("http://") && !url.StartsWith("https://")))
		{
			Write(s, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("need a http(s) url"), null);
			return;
		}
		string text = url;
		for (int i = 0; i < 6; i++)
		{
			if (!AllowedRead(text))
			{
				Write(s, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("这个地址不允许读取"), null);
				return;
			}
			try
			{
				HttpWebRequest httpWebRequest = (HttpWebRequest)WebRequest.Create(text);
				httpWebRequest.Method = "GET";
				httpWebRequest.Timeout = 15000;
				httpWebRequest.ReadWriteTimeout = 15000;
				httpWebRequest.AllowAutoRedirect = false;
				httpWebRequest.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Zhixingtai/1.0";
				httpWebRequest.Accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
				httpWebRequest.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
				using HttpWebResponse httpWebResponse = (HttpWebResponse)httpWebRequest.GetResponse();
				int statusCode = (int)httpWebResponse.StatusCode;
				if (statusCode >= 300 && statusCode < 400 && !string.IsNullOrEmpty(httpWebResponse.Headers["Location"]))
				{
					try
					{
						text = new Uri(new Uri(text), httpWebResponse.Headers["Location"]).ToString();
					}
					catch
					{
						break;
					}
					continue;
				}
				using Stream stream = httpWebResponse.GetResponseStream();
				MemoryStream memoryStream = new MemoryStream();
				byte[] array = new byte[16384];
				int num = 0;
				int num2;
				while (stream != null && (num2 = stream.Read(array, 0, array.Length)) > 0)
				{
					num += num2;
					if (num > 4194304)
					{
						break;
					}
					memoryStream.Write(array, 0, num2);
				}
				string text2 = httpWebResponse.ContentType;
				if (string.IsNullOrEmpty(text2))
				{
					text2 = "text/html; charset=utf-8";
				}
				Write(s, 200, "OK", text2, memoryStream.ToArray(), null);
				return;
			}
			catch (Exception ex)
			{
				Write(s, 502, "Bad Gateway", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("抓取失败：" + ex.Message), null);
				return;
			}
		}
		Write(s, 508, "Loop Detected", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("跳转次数太多"), null);
	}

	private static string ReadHead(NetworkStream s)
	{
		MemoryStream memoryStream = new MemoryStream();
		int num;
		while ((num = s.ReadByte()) >= 0)
		{
			memoryStream.WriteByte((byte)num);
			byte[] buffer = memoryStream.GetBuffer();
			long length = memoryStream.Length;
			if (length >= 4 && buffer[length - 4] == 13 && buffer[length - 3] == 10 && buffer[length - 2] == 13 && buffer[length - 1] == 10)
			{
				return Encoding.UTF8.GetString(buffer, 0, (int)length - 4);
			}
			if (length > 65536)
			{
				break;
			}
		}
		return null;
	}

	private static byte[] ReadBody(NetworkStream s, int len)
	{
		if (len <= 0)
		{
			return new byte[0];
		}
		byte[] array = new byte[len];
		int i;
		int num;
		for (i = 0; i < len; i += num)
		{
			num = s.Read(array, i, len - i);
			if (num <= 0)
			{
				break;
			}
		}
		if (i == len)
		{
			return array;
		}
		byte[] array2 = new byte[i];
		Array.Copy(array, array2, i);
		return array2;
	}

	private void ServeFile(NetworkStream s, string path)
	{
		string text = Uri.UnescapeDataString(path);
		if (text == "/" || text.Length == 0)
		{
			text = "/index.html";
		}
		text = text.Replace('/', '\\').TrimStart('\\');
		if (text.Contains(".."))
		{
			Write(s, 403, "Forbidden", "text/plain", Encoding.UTF8.GetBytes("no"), null);
			return;
		}
		string text2 = Path.Combine(root, text);
		if (!File.Exists(text2))
		{
			Write(s, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found: " + text), null);
			return;
		}
		byte[] body = File.ReadAllBytes(text2);
		Write(s, 200, "OK", Mime(text2), body, null);
	}

	private static string Mime(string f)
	{
		switch (Path.GetExtension(f).ToLowerInvariant())
		{
		case ".html":
		case ".htm":
			return "text/html; charset=utf-8";
		case ".js":
			return "application/javascript; charset=utf-8";
		case ".css":
			return "text/css; charset=utf-8";
		case ".json":
			return "application/json; charset=utf-8";
		case ".png":
			return "image/png";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".svg":
			return "image/svg+xml";
		case ".ico":
			return "image/x-icon";
		case ".woff2":
			return "font/woff2";
		case ".md":
			return "text/markdown; charset=utf-8";
		default:
			return "application/octet-stream";
		}
	}

	private static bool IsLoopbackHost(string h)
	{
		switch (h)
		{
		case "localhost":
		case "127.0.0.1":
		case "::1":
		case "[::1]":
			return true;
		default:
		{
			if (IPAddress.TryParse(h.Trim('[', ']'), out var address))
			{
				return IPAddress.IsLoopback(address);
			}
			return false;
		}
		}
	}

	private static bool IsPrivateHost(string h)
	{
		string text = h.Trim('[', ']').ToLowerInvariant();
		if (text.EndsWith(".local") || text.EndsWith(".internal") || text == "localhost")
		{
			return true;
		}
		if (!IPAddress.TryParse(text, out var address))
		{
			return false;
		}
		if (address.IsIPv4MappedToIPv6)
		{
			address = address.MapToIPv4();
		}
		byte[] addressBytes = address.GetAddressBytes();
		if (address.AddressFamily == AddressFamily.InterNetworkV6)
		{
			if (address.IsIPv6LinkLocal || address.IsIPv6SiteLocal)
			{
				return true;
			}
			return (addressBytes[0] & 0xFE) == 252;
		}
		if (addressBytes.Length != 4)
		{
			return true;
		}
		if (addressBytes[0] == 10)
		{
			return true;
		}
		if (addressBytes[0] == 172 && addressBytes[1] >= 16 && addressBytes[1] <= 31)
		{
			return true;
		}
		if (addressBytes[0] == 192 && addressBytes[1] == 168)
		{
			return true;
		}
		if (addressBytes[0] == 169 && addressBytes[1] == 254)
		{
			return true;
		}
		if (addressBytes[0] == 100 && addressBytes[1] >= 64 && addressBytes[1] <= 127)
		{
			return true;
		}
		if (addressBytes[0] == 0)
		{
			return true;
		}
		return false;
	}

	private static bool Allowed(string url)
	{
		if (!Uri.TryCreate(url, UriKind.Absolute, out var result))
		{
			return false;
		}
		if (result.Scheme != "http" && result.Scheme != "https")
		{
			return false;
		}
		string text = result.Host.ToLowerInvariant();
		if (IsLoopbackHost(text))
		{
			return true;
		}
		string[] allowedHosts = AllowedHosts;
		foreach (string text2 in allowedHosts)
		{
			if (text == text2 || text.EndsWith("." + text2, StringComparison.OrdinalIgnoreCase))
			{
				return result.Scheme == "https";
			}
		}
		if (result.Scheme == "https")
		{
			return !IsPrivateHost(text);
		}
		return false;
	}

	private static bool AllowedRead(string url)
	{
		if (!Uri.TryCreate(url, UriKind.Absolute, out var result))
		{
			return false;
		}
		if (result.Scheme != "http" && result.Scheme != "https")
		{
			return false;
		}
		string h = result.Host.ToLowerInvariant();
		if (IsLoopbackHost(h))
		{
			return true;
		}
		return !IsPrivateHost(h);
	}

	private static bool IsAsset(string path)
	{
		switch (Path.GetExtension(path).ToLowerInvariant())
		{
		case ".html":
		case ".htm":
		case ".js":
		case ".css":
		case ".json":
		case ".png":
		case ".jpg":
		case ".jpeg":
		case ".svg":
		case ".ico":
		case ".woff2":
		case ".md":
			return true;
		default:
			return false;
		}
	}

	private void ProxyUrl(NetworkStream s, string method, string url, Dictionary<string, string> headers, byte[] body)
	{
		if (string.IsNullOrEmpty(url))
		{
			Write(s, 400, "Bad Request", "application/json", Encoding.UTF8.GetBytes("{\"error\":\"missing url\"}"), null);
			return;
		}
		if (!Allowed(url))
		{
			Write(s, 403, "Forbidden", "application/json", Encoding.UTF8.GetBytes("{\"error\":\"host not allowed\"}"), null);
			return;
		}
		bool streamStarted = false;
		try
		{
			HttpWebRequest httpWebRequest = (HttpWebRequest)WebRequest.Create(url);
			httpWebRequest.Method = method;
			httpWebRequest.AllowAutoRedirect = false;
			httpWebRequest.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
			httpWebRequest.Timeout = 120000;
			httpWebRequest.ReadWriteTimeout = 120000;
			bool wantStream = IsStreamRequest(url, body);
			if (wantStream)
			{
				/* 流式请求（SSE）：不让上游压缩、不掐整段超时，拿到数据就转发给页面 */
				httpWebRequest.AutomaticDecompression = DecompressionMethods.None;
				httpWebRequest.Headers["Accept-Encoding"] = "identity";
				httpWebRequest.Timeout = 300000;
				httpWebRequest.ReadWriteTimeout = 600000;
			}
			httpWebRequest.UserAgent = "ZhixingtaiDesktop/1.0";
			httpWebRequest.KeepAlive = false;
			httpWebRequest.Proxy = null;
			string text = null;
			if (headers.ContainsKey("Content-Type"))
			{
				text = headers["Content-Type"];
			}
			if (headers.ContainsKey("Authorization"))
			{
				httpWebRequest.Headers["Authorization"] = headers["Authorization"];
			}
			if (headers.ContainsKey("Depth"))
			{
				httpWebRequest.Headers["Depth"] = headers["Depth"];
			}
			if (headers.ContainsKey("If-Match"))
			{
				httpWebRequest.Headers["If-Match"] = headers["If-Match"];
			}
			if (headers.ContainsKey("If-None-Match"))
			{
				httpWebRequest.Headers["If-None-Match"] = headers["If-None-Match"];
			}
			if (headers.ContainsKey("x-api-key"))
			{
				httpWebRequest.Headers["x-api-key"] = headers["x-api-key"];
			}
			if (headers.ContainsKey("api-key"))
			{
				httpWebRequest.Headers["api-key"] = headers["api-key"];
			}
			if (headers.ContainsKey("x-goog-api-key"))
			{
				httpWebRequest.Headers["x-goog-api-key"] = headers["x-goog-api-key"];
			}
			if (headers.ContainsKey("anthropic-version"))
			{
				httpWebRequest.Headers["anthropic-version"] = headers["anthropic-version"];
			}
			if (headers.ContainsKey("anthropic-beta"))
			{
				httpWebRequest.Headers["anthropic-beta"] = headers["anthropic-beta"];
			}
			if (headers.ContainsKey("anthropic-dangerous-direct-browser-access"))
			{
				httpWebRequest.Headers["anthropic-dangerous-direct-browser-access"] = headers["anthropic-dangerous-direct-browser-access"];
			}
			if (headers.ContainsKey("openai-organization"))
			{
				httpWebRequest.Headers["openai-organization"] = headers["openai-organization"];
			}
			if (headers.ContainsKey("HTTP-Referer"))
			{
				httpWebRequest.Headers["HTTP-Referer"] = headers["HTTP-Referer"];
			}
			if (headers.ContainsKey("X-Title"))
			{
				httpWebRequest.Headers["X-Title"] = headers["X-Title"];
			}
			foreach (KeyValuePair<string, string> header in headers)
			{
				if (header.Key.StartsWith("x-", StringComparison.OrdinalIgnoreCase))
				{
					try
					{
						httpWebRequest.Headers[header.Key] = header.Value;
					}
					catch
					{
					}
				}
			}
			if (headers.ContainsKey("Accept"))
			{
				httpWebRequest.Accept = headers["Accept"];
			}
			if (!string.IsNullOrEmpty(text))
			{
				httpWebRequest.ContentType = text;
			}
			if (body != null && body.Length > 0 && method != "GET" && method != "HEAD")
			{
				httpWebRequest.ContentLength = body.Length;
				using Stream stream = httpWebRequest.GetRequestStream();
				stream.Write(body, 0, body.Length);
			}
			HttpWebResponse httpWebResponse;
			try
			{
				httpWebResponse = (HttpWebResponse)httpWebRequest.GetResponse();
			}
			catch (WebException ex)
			{
				httpWebResponse = ex.Response as HttpWebResponse;
				if (httpWebResponse == null)
				{
					string s2 = "{\"error\":\"" + Escape(ex.Message) + "\"}";
					Write(s, 502, "Bad Gateway", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
					return;
				}
			}
			using (httpWebResponse)
			{
				string text2 = httpWebResponse.ContentType;
				if (string.IsNullOrEmpty(text2))
				{
					text2 = "application/json; charset=utf-8";
				}
				Dictionary<string, string> extra = new Dictionary<string, string>();
				TryHeader(httpWebResponse, "ETag", "X-Zxt-ETag", extra);
				TryHeader(httpWebResponse, "Last-Modified", "X-Zxt-Last-Modified", extra);
				TryHeader(httpWebResponse, "Location", "X-Zxt-Location", extra);
				TryHeader(httpWebResponse, "Content-Location", "X-Zxt-Content-Location", extra);
				TryHeader(httpWebResponse, "DAV", "X-Zxt-DAV", extra);
				if (wantStream || text2.IndexOf("text/event-stream", StringComparison.OrdinalIgnoreCase) >= 0)
				{
					/* 边收边发：上游每来一块就立刻按 chunked 写给页面并 Flush，页面就能逐字显示 */
					using Stream stream3 = httpWebResponse.GetResponseStream();
					WriteStreamHead(s, (int)httpWebResponse.StatusCode, httpWebResponse.StatusDescription, text2, extra);
					streamStarted = true;
					byte[] buffer = new byte[4096];
					int nRead;
					while ((nRead = stream3.Read(buffer, 0, buffer.Length)) > 0)
					{
						WriteChunk(s, buffer, 0, nRead);
					}
					WriteChunkEnd(s);
					return;
				}
				byte[] body2;
				using (Stream stream2 = httpWebResponse.GetResponseStream())
				{
					using MemoryStream memoryStream = new MemoryStream();
					byte[] array = new byte[16384];
					int count;
					while ((count = stream2.Read(array, 0, array.Length)) > 0)
					{
						memoryStream.Write(array, 0, count);
					}
					body2 = memoryStream.ToArray();
				}
				Write(s, (int)httpWebResponse.StatusCode, httpWebResponse.StatusDescription, text2, body2, extra);
			}
		}
		catch (Exception ex2)
		{
			if (streamStarted)
			{
				/* 流已经开了头，中途断了就直接掐掉连接，不能再往里面塞 JSON */
				return;
			}
			string s3 = "{\"error\":\"" + Escape(ex2.Message) + "\"}";
			Write(s, 502, "Bad Gateway", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s3), null);
		}
	}

	/* 这一趟是不是流式请求：OpenAI 兼容看 body 里的 "stream":true；Gemini 看 alt=sse / :streamGenerateContent */
	private static bool IsStreamRequest(string url, byte[] body)
	{
		if (!string.IsNullOrEmpty(url) && (url.IndexOf("alt=sse", StringComparison.OrdinalIgnoreCase) >= 0 || url.IndexOf(":streamGenerateContent", StringComparison.OrdinalIgnoreCase) >= 0))
		{
			return true;
		}
		if (body != null && body.Length > 0 && body.Length < 2000000)
		{
			string input = Encoding.UTF8.GetString(body);
			if (Regex.IsMatch(input, "\"stream\"\\s*:\\s*true"))
			{
				return true;
			}
		}
		return false;
	}

	private static void WriteStreamHead(NetworkStream s, int code, string status, string ctype, Dictionary<string, string> extra)
	{
		StringBuilder stringBuilder = new StringBuilder();
		stringBuilder.Append("HTTP/1.1 ").Append(code).Append(' ').Append(status)
			.Append("\r\n");
		stringBuilder.Append("Content-Type: ").Append(ctype).Append("\r\n");
		stringBuilder.Append("Transfer-Encoding: chunked\r\n");
		stringBuilder.Append("Access-Control-Allow-Origin: *\r\n");
		stringBuilder.Append("Access-Control-Allow-Headers: *\r\n");
		stringBuilder.Append("Access-Control-Expose-Headers: *\r\n");
		stringBuilder.Append("Access-Control-Allow-Methods: GET,POST,PUT,DELETE,OPTIONS,PROPFIND,REPORT\r\n");
		stringBuilder.Append("Cache-Control: no-store\r\n");
		stringBuilder.Append("X-Content-Type-Options: nosniff\r\n");
		stringBuilder.Append("Referrer-Policy: no-referrer\r\n");
		stringBuilder.Append("X-Frame-Options: SAMEORIGIN\r\n");
		stringBuilder.Append("X-Zxt-Stream: 1\r\n");
		stringBuilder.Append("Connection: close\r\n");
		if (extra != null)
		{
			foreach (string key in extra.Keys)
			{
				stringBuilder.Append(key).Append(": ").Append(extra[key]).Append("\r\n");
			}
		}
		stringBuilder.Append("\r\n");
		byte[] bytes = Encoding.UTF8.GetBytes(stringBuilder.ToString());
		s.Write(bytes, 0, bytes.Length);
		s.Flush();
	}

	private static void WriteChunk(NetworkStream s, byte[] buf, int offset, int len)
	{
		if (len <= 0)
		{
			return;
		}
		byte[] bytes = Encoding.ASCII.GetBytes(len.ToString("x") + "\r\n");
		s.Write(bytes, 0, bytes.Length);
		s.Write(buf, offset, len);
		s.Write(new byte[2] { 13, 10 }, 0, 2);
		s.Flush();
	}

	private static void WriteChunkEnd(NetworkStream s)
	{
		byte[] bytes = Encoding.ASCII.GetBytes("0\r\n\r\n");
		s.Write(bytes, 0, bytes.Length);
		s.Flush();
	}

	private static void TryHeader(HttpWebResponse res, string name, string asName, Dictionary<string, string> extra)
	{
		try
		{
			string text = res.Headers[name];
			if (!string.IsNullOrEmpty(text))
			{
				extra[asName] = text.Replace("\r", "").Replace("\n", "");
			}
		}
		catch
		{
		}
	}

	private static string Escape(string t)
	{
		if (t == null)
		{
			return "";
		}
		return t.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "")
			.Replace("\n", "\\n")
			.Replace("\t", "\\t")
			.Replace("\b", "\\b")
			.Replace("\f", "\\f");
	}

	private void Mcp(NetworkStream s, string method, string query, byte[] body)
	{
		if (method != "POST")
		{
			Write(s, 405, "Method Not Allowed", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"MCP 只接受 POST\"}"), null);
			return;
		}
		string text = QueryValue(query, "t");
		if (string.IsNullOrEmpty(text) || text != McpToken)
		{
			Write(s, 401, "Unauthorized", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"令牌不对\"}"), null);
			return;
		}
		string input = ((body == null) ? "" : Encoding.UTF8.GetString(body));
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		javaScriptSerializer.MaxJsonLength = 16777216;
		Dictionary<string, object> dictionary;
		try
		{
			dictionary = javaScriptSerializer.Deserialize<Dictionary<string, object>>(input);
		}
		catch
		{
			Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"JSON 解析失败\"}}"), null);
			return;
		}
		if (dictionary == null)
		{
			Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"JSON 解析失败\"}}"), null);
			return;
		}
		bool flag = dictionary.ContainsKey("id") && dictionary["id"] != null;
		string idJson = (flag ? javaScriptSerializer.Serialize(dictionary["id"]) : "null");
		string text2 = (dictionary.ContainsKey("method") ? Convert.ToString(dictionary["method"]) : "");
		if (!flag)
		{
			Write(s, 202, "Accepted", "text/plain; charset=utf-8", new byte[0], null);
			return;
		}
		try
		{
			switch (text2)
			{
			case "initialize":
			{
				string obj4 = "2024-11-05";
				Dictionary<string, object> dictionary5 = (dictionary.ContainsKey("params") ? (dictionary["params"] as Dictionary<string, object>) : null);
				if (dictionary5 != null && dictionary5.ContainsKey("protocolVersion"))
				{
					string text10 = Convert.ToString(dictionary5["protocolVersion"]);
					if (!string.IsNullOrEmpty(text10))
					{
						obj4 = text10;
					}
				}
				string resultJson4 = "{\"protocolVersion\":" + javaScriptSerializer.Serialize(obj4) + ",\"capabilities\":{\"tools\":{},\"resources\":{},\"prompts\":{}},\"serverInfo\":{\"name\":\"zhixingtai\",\"version\":\"5.83\"}}";
				McpOk(s, idJson, resultJson4);
				break;
			}
			case "ping":
				McpOk(s, idJson, "{}");
				break;
			case "tools/list":
			{
				string text11 = ((AppBridge == null) ? null : AppBridge("__tools", "{}"));
				if (!string.IsNullOrEmpty(text11) && (!text11.TrimStart(new char[0]).StartsWith("{") || text11.IndexOf("\"ok\":false", StringComparison.Ordinal) < 0))
				{
					McpOk(s, idJson, "{\"tools\":" + text11 + "}");
				}
				else
				{
					McpError(s, idJson, -32603, "知行台页面还没准备好，先把主窗口打开再试");
				}
				break;
			}
			case "resources/list":
			{
				string resultJson7 = "{\"resources\":[{\"uri\":\"zhixingtai://today\",\"name\":\"今天的日程与任务\",\"description\":\"今天的日程、到期任务、习惯和未完成事项\",\"mimeType\":\"application/json\"},{\"uri\":\"zhixingtai://tasks\",\"name\":\"未完成任务\",\"description\":\"全部未完成任务，含截止时间、预计时长和优先级\",\"mimeType\":\"application/json\"},{\"uri\":\"zhixingtai://week\",\"name\":\"本周概览\",\"description\":\"未来 7 天的日程、截止任务和空档汇总\",\"mimeType\":\"application/json\"},{\"uri\":\"zhixingtai://stats\",\"name\":\"统计概览\",\"description\":\"最近 30 天完成率、逾期、专注分钟、课程分布、习惯和收支\",\"mimeType\":\"application/json\"}]}";
				McpOk(s, idJson, resultJson7);
				break;
			}
			case "resources/read":
			{
				Dictionary<string, object> dictionary4 = (dictionary.ContainsKey("params") ? (dictionary["params"] as Dictionary<string, object>) : null);
				string text7 = ((dictionary4 != null && dictionary4.ContainsKey("uri")) ? Convert.ToString(dictionary4["uri"]) : "");
				string text8 = text7 switch
				{
					"zhixingtai://stats" => "get_stats", 
					"zhixingtai://week" => "week_overview", 
					"zhixingtai://tasks" => "list_tasks", 
					"zhixingtai://today" => "get_today", 
					_ => null, 
				};
				if (string.IsNullOrEmpty(text8))
				{
					McpError(s, idJson, -32602, "不认识的资源：" + text7);
					break;
				}
				string text9 = ((AppBridge == null) ? null : AppBridge(text8, "{}"));
				if (string.IsNullOrEmpty(text9))
				{
					McpError(s, idJson, -32603, "知行台没有返回结果，先把主窗口打开再试");
					break;
				}
				string obj3 = McpTextOf(text9, javaScriptSerializer);
				string resultJson3 = "{\"contents\":[{\"uri\":" + javaScriptSerializer.Serialize(text7) + ",\"mimeType\":\"application/json\",\"text\":" + javaScriptSerializer.Serialize(obj3) + "}]}";
				McpOk(s, idJson, resultJson3);
				break;
			}
			case "prompts/list":
			{
				string resultJson6 = "{\"prompts\":[{\"name\":\"daily_plan\",\"title\":\"今天怎么安排\",\"description\":\"读取今天的数据，给出接下来两小时的可执行安排\",\"arguments\":[]},{\"name\":\"weekly_review\",\"title\":\"本周复盘\",\"description\":\"汇总本周完成、逾期和空档，给出下周重点\",\"arguments\":[]},{\"name\":\"monthly_review\",\"title\":\"月度盘点\",\"description\":\"读取统计资源，找出完成率、逾期和课程投入的变化\",\"arguments\":[]}]}";
				McpOk(s, idJson, resultJson6);
				break;
			}
			case "prompts/get":
			{
				Dictionary<string, object> dictionary6 = (dictionary.ContainsKey("params") ? (dictionary["params"] as Dictionary<string, object>) : null);
				string text12 = ((dictionary6 != null && dictionary6.ContainsKey("name")) ? Convert.ToString(dictionary6["name"]) : "");
				string obj5;
				switch (text12)
				{
				case "daily_plan":
					obj5 = "请先调用 get_today 读取今天的日程和未完成任务，再给我接下来 2 小时的安排：先做什么、每段多久、什么时候休息。只给可执行建议，不要改我的数据。";
					break;
				case "weekly_review":
					obj5 = "请先调用 week_overview 读取本周数据，再帮我复盘：完成了什么、哪里拖住了、下周最重要的三件事。不要改我的数据。";
					break;
				case "monthly_review":
					obj5 = "请先调用 get_stats，参数 days=30，读取最近 30 天的完成率、逾期、专注分钟、课程分布、习惯和收支，再帮我做月度盘点：哪类任务最拖、时间花在哪、下个月只保留哪三件重点。不要改我的数据。";
					break;
				default:
					McpError(s, idJson, -32602, "不认识的提示词：" + text12);
					return;
				}
				string resultJson5 = "{\"description\":" + javaScriptSerializer.Serialize((text12 == "daily_plan") ? "今天怎么安排" : ((text12 == "weekly_review") ? "本周复盘" : "月度盘点")) + ",\"messages\":[{\"role\":\"user\",\"content\":{\"type\":\"text\",\"text\":" + javaScriptSerializer.Serialize(obj5) + "}}]}";
				McpOk(s, idJson, resultJson5);
				break;
			}
			case "tools/call":
			{
				Dictionary<string, object> dictionary2 = (dictionary.ContainsKey("params") ? (dictionary["params"] as Dictionary<string, object>) : null);
				string text3 = ((dictionary2 != null && dictionary2.ContainsKey("name")) ? Convert.ToString(dictionary2["name"]) : "");
				if (string.IsNullOrEmpty(text3))
				{
					McpError(s, idJson, -32602, "缺少工具名");
					break;
				}
				if (McpReadOnly && IsMcpWriteTool(text3))
				{
					string text4 = "只读模式已开启，这次没有改数据。要允许 AI 改数据，在设置里关掉「只读模式」。";
					AuditMcp(text3, ok: false, 0, text4);
					string resultJson = "{\"content\":[{\"type\":\"text\",\"text\":" + javaScriptSerializer.Serialize(text4) + "}],\"isError\":true}";
					McpOk(s, idJson, resultJson);
					break;
				}
				string arg = "{}";
				if (dictionary2 != null && dictionary2.ContainsKey("arguments") && dictionary2["arguments"] != null)
				{
					arg = javaScriptSerializer.Serialize(dictionary2["arguments"]);
				}
				long num = Environment.TickCount;
				string text5 = ((AppBridge == null) ? null : AppBridge(text3, arg));
				if (string.IsNullOrEmpty(text5))
				{
					AuditMcp(text3, ok: false, (int)(Environment.TickCount - num), "页面没有返回结果");
					McpError(s, idJson, -32603, "知行台没有返回结果，先把主窗口打开再试");
					break;
				}
				bool flag2 = false;
				string text6 = text5;
				try
				{
					Dictionary<string, object> dictionary3 = javaScriptSerializer.Deserialize<Dictionary<string, object>>(text5);
					if (dictionary3 != null && dictionary3.ContainsKey("ok"))
					{
						if (Convert.ToBoolean(dictionary3["ok"]) && dictionary3.ContainsKey("result"))
						{
							text6 = javaScriptSerializer.Serialize(dictionary3["result"]);
						}
						else
						{
							flag2 = true;
							text6 = (dictionary3.ContainsKey("error") ? Convert.ToString(dictionary3["error"]) : "调用失败");
						}
					}
				}
				catch
				{
				}
				AuditMcp(text3, !flag2, (int)(Environment.TickCount - num), flag2 ? text6 : null);
				string resultJson2 = "{\"content\":[{\"type\":\"text\",\"text\":" + javaScriptSerializer.Serialize(text6) + "}],\"isError\":" + (flag2 ? "true" : "false") + "}";
				McpOk(s, idJson, resultJson2);
				break;
			}
			default:
				McpError(s, idJson, -32601, "不支持的方法：" + text2);
				break;
			}
		}
		catch (Exception ex)
		{
			McpError(s, idJson, -32603, ex.Message);
		}
	}

	private static bool IsMcpWriteTool(string name)
	{
		switch (name)
		{
		case "create_task":
		case "add_event":
		case "update_task":
		case "complete_task":
		case "add_note":
		case "check_habit":
		case "add_money":
			return true;
		default:
			return false;
		}
	}

	private void McpConfig(NetworkStream s, string method, string query)
	{
		string text = QueryValue(query, "t");
		if (string.IsNullOrEmpty(text) || text != McpToken)
		{
			Write(s, 401, "Unauthorized", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"令牌不对\"}"), null);
			return;
		}
		if (method == "GET")
		{
			string s2 = "{\"readOnly\":" + (McpReadOnly ? "true" : "false") + "}";
			Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
			return;
		}
		if (method != "POST")
		{
			Write(s, 405, "Method Not Allowed", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("GET/POST only"), null);
			return;
		}
		string text2 = QueryValue(query, "ro");
		McpReadOnly = text2 == "1" || string.Equals(text2, "true", StringComparison.OrdinalIgnoreCase);
		try
		{
			File.WriteAllText(McpReadOnlyFile(), McpReadOnly ? "1" : "0", new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
		}
		catch
		{
		}
		string s3 = "{\"ok\":true,\"readOnly\":" + (McpReadOnly ? "true" : "false") + "}";
		Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s3), null);
	}

	private static string McpTextOf(string raw, JavaScriptSerializer ser)
	{
		try
		{
			Dictionary<string, object> dictionary = ser.Deserialize<Dictionary<string, object>>(raw);
			if (dictionary != null && dictionary.ContainsKey("ok") && Convert.ToBoolean(dictionary["ok"]) && dictionary.ContainsKey("result"))
			{
				return ser.Serialize(dictionary["result"]);
			}
		}
		catch
		{
		}
		return raw;
	}

	private void AuditMcp(string tool, bool ok, int ms, string err)
	{
		try
		{
			JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
			string text = "{\"t\":" + (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds + ",\"tool\":" + javaScriptSerializer.Serialize(tool) + ",\"ok\":" + (ok ? "true" : "false") + ",\"ms\":" + ms + (string.IsNullOrEmpty(err) ? "" : (",\"error\":" + javaScriptSerializer.Serialize(err))) + "}";
			string text2 = Path.Combine(McpDataDir(), "mcp-audit.jsonl");
			lock (AuditLock)
			{
				File.AppendAllText(text2, text + "\n", new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
				FileInfo fileInfo = new FileInfo(text2);
				if (fileInfo.Length > 262144)
				{
					string[] array = File.ReadAllLines(text2, Encoding.UTF8);
					int num = Math.Min(200, array.Length);
					string[] array2 = new string[num];
					Array.Copy(array, array.Length - num, array2, 0, num);
					File.WriteAllLines(text2, array2, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
				}
			}
		}
		catch
		{
		}
	}

	private void McpAudit(NetworkStream s, string method, string query)
	{
		if (method != "GET")
		{
			Write(s, 405, "Method Not Allowed", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("GET only"), null);
			return;
		}
		string text = QueryValue(query, "t");
		if (string.IsNullOrEmpty(text) || text != McpToken)
		{
			Write(s, 401, "Unauthorized", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"error\":\"令牌不对\"}"), null);
			return;
		}
		List<string> list = new List<string>();
		try
		{
			string path = Path.Combine(McpDataDir(), "mcp-audit.jsonl");
			if (File.Exists(path))
			{
				string[] array = File.ReadAllLines(path, Encoding.UTF8);
				int num = Math.Max(0, array.Length - 30);
				for (int i = num; i < array.Length; i++)
				{
					string text2 = array[i].Trim();
					if (text2.StartsWith("{") && text2.EndsWith("}"))
					{
						list.Add(text2);
					}
				}
			}
		}
		catch
		{
		}
		string s2 = "{\"items\":[" + string.Join(",", list.ToArray()) + "]}";
		Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
	}

	private static string QueryValue(string query, string key)
	{
		if (string.IsNullOrEmpty(query))
		{
			return null;
		}
		string[] array = query.Split('&');
		for (int i = 0; i < array.Length; i++)
		{
			int num = array[i].IndexOf('=');
			if (num > 0 && array[i].Substring(0, num) == key)
			{
				return Uri.UnescapeDataString(array[i].Substring(num + 1));
			}
		}
		return null;
	}

	private static void McpOk(NetworkStream s, string idJson, string resultJson)
	{
		string s2 = "{\"jsonrpc\":\"2.0\",\"id\":" + idJson + ",\"result\":" + resultJson + "}";
		Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
	}

	private static void McpError(NetworkStream s, string idJson, int code, string message)
	{
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		string s2 = "{\"jsonrpc\":\"2.0\",\"id\":" + idJson + ",\"error\":{\"code\":" + code + ",\"message\":" + javaScriptSerializer.Serialize(message) + "}}";
		Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), null);
	}

	private static void Write(NetworkStream s, int code, string status, string ctype, byte[] body, Dictionary<string, string> extra)
	{
		StringBuilder stringBuilder = new StringBuilder();
		stringBuilder.Append("HTTP/1.1 ").Append(code).Append(' ')
			.Append(status)
			.Append("\r\n");
		stringBuilder.Append("Content-Type: ").Append(ctype).Append("\r\n");
		stringBuilder.Append("Content-Length: ").Append(body?.Length ?? 0).Append("\r\n");
		stringBuilder.Append("Access-Control-Allow-Origin: *\r\n");
		stringBuilder.Append("Access-Control-Allow-Headers: *\r\n");
		stringBuilder.Append("Access-Control-Expose-Headers: *\r\n");
		stringBuilder.Append("Access-Control-Allow-Methods: GET,POST,PUT,DELETE,OPTIONS,PROPFIND,REPORT\r\n");
		stringBuilder.Append("Cache-Control: no-store\r\n");
		stringBuilder.Append("X-Content-Type-Options: nosniff\r\n");
		stringBuilder.Append("Referrer-Policy: no-referrer\r\n");
		stringBuilder.Append("X-Frame-Options: SAMEORIGIN\r\n");
		stringBuilder.Append("Connection: close\r\n");
		if (extra != null)
		{
			foreach (string key in extra.Keys)
			{
				stringBuilder.Append(key).Append(": ").Append(extra[key])
					.Append("\r\n");
			}
		}
		stringBuilder.Append("\r\n");
		byte[] bytes = Encoding.UTF8.GetBytes(stringBuilder.ToString());
		s.Write(bytes, 0, bytes.Length);
		if (body != null && body.Length > 0)
		{
			s.Write(body, 0, body.Length);
		}
		s.Flush();
	}
}
