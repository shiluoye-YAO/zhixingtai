using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace Zhixingtai;

internal class PhoneServer
{
	private TcpListener tcp;

	private Thread loop;

	private volatile bool running = true;

	private string inbox;

	private Action<string> notify;

	public int Port { get; private set; }

	public string Token { get; private set; }

	public string Url { get; private set; }

	public PhoneServer(string inboxDir, Action<string> notifyPage)
	{
		inbox = inboxDir;
		notify = notifyPage;
		Directory.CreateDirectory(inbox);
	}

	public void Start()
	{
		byte[] array = new byte[6];
		using (RandomNumberGenerator randomNumberGenerator = RandomNumberGenerator.Create())
		{
			randomNumberGenerator.GetBytes(array);
		}
		Token = BitConverter.ToString(array).Replace("-", "").ToLowerInvariant();
		for (int i = 8791; i < 8830; i++)
		{
			try
			{
				TcpListener tcpListener = new TcpListener(IPAddress.Any, i);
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
			throw new Exception("8791-8829 都被占用了，手机传文件起不来");
		}
		string text = LanIPv4();
		Url = "http://" + text + ":" + Port + "/m?t=" + Token;
		loop = new Thread(Loop);
		loop.IsBackground = true;
		loop.Start();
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
			tcpClient.ReceiveTimeout = 120000;
			tcpClient.SendTimeout = 120000;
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
				int num2 = text3.IndexOf('?');
				string text4 = ((num2 >= 0) ? text3.Substring(0, num2) : text3);
				string q = ((num2 >= 0) ? text3.Substring(num2 + 1) : "");
				string text5 = Query(q, "t");
				if (text2 == "OPTIONS")
				{
					Write(s, 204, "No Content", "text/plain", new byte[0], Cors());
					return;
				}
				switch (text4)
				{
				case "/ping":
					Write(s, 200, "OK", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("ok"), null);
					break;
				case "/m":
					if (text5 != Token)
					{
						Write(s, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("链接已过期"), null);
					}
					else
					{
						Write(s, 200, "OK", "text/html; charset=utf-8", Encoding.UTF8.GetBytes(Page()), null);
					}
					break;
				case "/up":
					if (text5 != Token)
					{
						Write(s, 403, "Forbidden", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"token\"}"), Cors());
					}
					else
					{
						Upload(s, text2, dictionary, result);
					}
					break;
				case "/inbox":
					if (text5 != Token)
					{
						Write(s, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("token"), Cors());
					}
					else
					{
						ServeInbox(s, Query(q, "name"));
					}
					break;
				default:
					Write(s, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"), null);
					break;
				}
			}
		}
		catch
		{
		}
	}

	private void Upload(NetworkStream s, string method, Dictionary<string, string> headers, int len)
	{
		if (method != "POST")
		{
			Write(s, 405, "Method Not Allowed", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"POST only\"}"), Cors());
			return;
		}
		if (len <= 0 || len > 125829120)
		{
			Write(s, 413, "Too Large", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"文件为空或超过 120MB\"}"), Cors());
			return;
		}
		string text = (headers.ContainsKey("X-File-Name") ? headers["X-File-Name"] : "手机文件");
		try
		{
			text = Uri.UnescapeDataString(text);
		}
		catch
		{
		}
		string text2 = SafeName(text);
		string extension = Path.GetExtension(text2);
		string text3 = DateTime.Now.ToString("HHmmss") + "-" + Guid.NewGuid().ToString("N").Substring(0, 6) + extension;
		string path = Path.Combine(inbox, text3);
		byte[] array = ReadBody(s, len);
		if (array == null || array.Length == 0)
		{
			Write(s, 400, "Bad Request", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"empty body\"}"), Cors());
			return;
		}
		File.WriteAllBytes(path, array);
		string text4 = text2;
		try
		{
			notify("phonefile|" + text4.Replace("|", "_") + "|" + text3 + "|" + Token);
		}
		catch
		{
		}
		string s2 = "{\"ok\":true,\"name\":\"" + Json(text4) + "\",\"size\":" + array.Length + "}";
		Write(s, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(s2), Cors());
	}

	private void ServeInbox(NetworkStream s, string name)
	{
		try
		{
			name = Path.GetFileName(name ?? "");
			if (string.IsNullOrEmpty(name))
			{
				Write(s, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("name"), Cors());
				return;
			}
			string fullPath = Path.GetFullPath(Path.Combine(inbox, name));
			if (!fullPath.StartsWith(Path.GetFullPath(inbox), StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
			{
				Write(s, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("not found"), Cors());
				return;
			}
			byte[] body = File.ReadAllBytes(fullPath);
			string ctype = Mime(Path.GetExtension(fullPath));
			Dictionary<string, string> dictionary = Cors();
			dictionary["Content-Disposition"] = "inline; filename*=UTF-8''" + Uri.EscapeDataString(name);
			Write(s, 200, "OK", ctype, body, dictionary);
		}
		catch
		{
			try
			{
				Write(s, 500, "Error", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("error"), Cors());
			}
			catch
			{
			}
		}
	}

	private string Page()
	{
		string text = "<!doctype html>\n<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<title>传到知行台</title>\n<style>\n:root{color-scheme:light dark;--bg:#f3f1fb;--card:#fff;--ink:#1c1830;--muted:#6f6a86;--line:#e4e0f2;--pri:#6f5be8;--ok:#1f9d63}\n@media(prefers-color-scheme:dark){:root{--bg:#14121d;--card:#1e1b2b;--ink:#f4f1ff;--muted:#a8a2be;--line:#322d45;--pri:#a493ff;--ok:#54d39a}}\n*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Microsoft YaHei\",sans-serif;padding:22px 16px 40px}\n.wrap{max-width:520px;margin:0 auto}.brand{display:flex;align-items:center;gap:10px;margin-bottom:18px;font-weight:700;letter-spacing:.02em}\n.logo{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#8b7bff,#5a45cf);color:#fff;display:grid;place-items:center;font-size:18px}\nh1{font-size:24px;line-height:1.3;margin:0 0 6px}.sub{color:var(--muted);font-size:14px;margin:0 0 18px}\n.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px;box-shadow:0 10px 30px rgba(28,24,48,.06)}\n.pick{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0 8px}\nbutton,.btn{appearance:none;border:0;border-radius:12px;padding:14px 12px;font:inherit;font-weight:650;cursor:pointer;text-align:center;display:block;width:100%}\n.primary{background:var(--pri);color:#fff}.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}\ninput[type=file]{display:none}\n.tip{font-size:13px;color:var(--muted);margin:12px 0 0}.list{margin:16px 0 0;padding:0;list-style:none;display:grid;gap:8px}\n.item{display:flex;align-items:center;gap:10px;padding:11px 12px;border:1px solid var(--line);border-radius:12px;font-size:14px;background:color-mix(in srgb,var(--card) 88%,var(--pri) 12%)}\n.item .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.item .s{color:var(--muted);font-size:12px;white-space:nowrap}\n.bar{height:4px;border-radius:99px;background:var(--line);overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;width:0;background:var(--pri);transition:width .2s}\n.ok{color:var(--ok);font-weight:700}.err{color:#d14343}.foot{text-align:center;color:var(--muted);font-size:12px;margin-top:22px}\n</style></head><body><div class=\"wrap\">\n<div class=\"brand\"><div class=\"logo\">知</div><div>知行台 · 手机传文件</div></div>\n<h1>把文件放到电脑上</h1>\n<p class=\"sub\">手机和电脑连同一个 Wi-Fi，选完就会自动进入电脑上的「投喂」。</p>\n<div class=\"card\">\n<div class=\"pick\">\n<label class=\"btn primary\" for=\"f\">选文件 / 相册</label>\n<label class=\"btn ghost\" for=\"c\">拍照 / 录像</label>\n<input id=\"f\" type=\"file\" multiple>\n<input id=\"c\" type=\"file\" accept=\"image/*,video/*\" capture=\"environment\">\n</div>\n<p class=\"tip\">支持图片、视频、PDF、Word、Excel、PPT、压缩包，单个最大 120MB。传完不用停在这个页面。</p>\n<ul class=\"list\" id=\"list\"></ul>\n</div>\n<div class=\"foot\">文件只走当前局域网，不经过云端。</div>\n</div>\n<script>\nconst token=new URLSearchParams(location.search).get('t')||'';\nconst list=document.getElementById('list');\nfunction size(n){if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(0)+' KB';return (n/1048576).toFixed(1)+' MB'}\nfunction esc(s){const d=document.createElement('div');d.textContent=String(s);return d.innerHTML}\nfunction send(file){\n const li=document.createElement('li');li.className='item';\n li.innerHTML='<div class=\"n\">'+esc(file.name)+'<div class=\"bar\"><i></i></div></div><div class=\"s\">等待</div>';\n list.prepend(li);const st=li.querySelector('.s'),bar=li.querySelector('.bar i');\n const xhr=new XMLHttpRequest();xhr.open('POST','/up?t='+encodeURIComponent(token));\n xhr.setRequestHeader('Content-Type',file.type||'application/octet-stream');\n xhr.setRequestHeader('X-File-Name',encodeURIComponent(file.name));\n xhr.upload.onprogress=e=>{if(e.lengthComputable){const p=Math.round(e.loaded/e.total*100);bar.style.width=p+'%';st.textContent=p+'%'}};\n xhr.onload=()=>{let r={};try{r=JSON.parse(xhr.responseText)}catch(_){}\n  if(xhr.status===200&&r.ok){bar.style.width='100%';st.className='s ok';st.textContent='已传到电脑 ✓'}else{st.className='s err';st.textContent=r.error||'失败'}};\n xhr.onerror=()=>{st.className='s err';st.textContent='网络断了'};\n xhr.send(file);\n}\nfunction bind(id){const el=document.getElementById(id);el.onchange=()=>{const fs=[...el.files];el.value='';fs.forEach(send)}}\nbind('f');bind('c');\n</script></body></html>";
		return text.Replace("__TOKEN__", Token);
	}

	private static string Query(string q, string key)
	{
		if (string.IsNullOrEmpty(q))
		{
			return "";
		}
		string[] array = q.Split('&');
		for (int i = 0; i < array.Length; i++)
		{
			int num = array[i].IndexOf('=');
			string text = ((num >= 0) ? array[i].Substring(0, num) : array[i]);
			if (text == key)
			{
				if (num < 0)
				{
					return "";
				}
				return Uri.UnescapeDataString(array[i].Substring(num + 1));
			}
		}
		return "";
	}

	private static string SafeName(string name)
	{
		name = Path.GetFileName((name ?? "").Replace('\\', '/'));
		char[] invalidFileNameChars = Path.GetInvalidFileNameChars();
		foreach (char oldChar in invalidFileNameChars)
		{
			name = name.Replace(oldChar, '_');
		}
		name = name.Trim().Trim('.');
		if (string.IsNullOrEmpty(name))
		{
			name = "手机文件";
		}
		if (name.Length > 90)
		{
			name = name.Substring(0, 70) + Path.GetExtension(name);
		}
		return name;
	}

	private static string Json(string s)
	{
		if (s == null)
		{
			return "";
		}
		return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r")
			.Replace("\n", "\\n");
	}

	private static Dictionary<string, string> Cors()
	{
		Dictionary<string, string> dictionary = new Dictionary<string, string>();
		dictionary["Access-Control-Allow-Origin"] = "*";
		dictionary["Access-Control-Allow-Headers"] = "Content-Type, X-File-Name";
		dictionary["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
		return dictionary;
	}

	private static string Mime(string ext)
	{
		ext = (ext ?? "").ToLowerInvariant();
		switch (ext)
		{
		case ".png":
			return "image/png";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".gif":
			return "image/gif";
		case ".webp":
			return "image/webp";
		case ".heic":
		case ".heif":
			return "image/heic";
		case ".pdf":
			return "application/pdf";
		case ".mp4":
			return "video/mp4";
		case ".mov":
			return "video/quicktime";
		case ".mp3":
			return "audio/mpeg";
		case ".wav":
			return "audio/wav";
		case ".txt":
		case ".md":
			return "text/plain; charset=utf-8";
		default:
			return "application/octet-stream";
		}
	}

	private static string LanIPv4()
	{
		string text = null;
		int num = -1;
		try
		{
			NetworkInterface[] allNetworkInterfaces = NetworkInterface.GetAllNetworkInterfaces();
			foreach (NetworkInterface networkInterface in allNetworkInterfaces)
			{
				if (networkInterface.OperationalStatus != OperationalStatus.Up || networkInterface.NetworkInterfaceType == NetworkInterfaceType.Loopback || networkInterface.NetworkInterfaceType == NetworkInterfaceType.Tunnel)
				{
					continue;
				}
				foreach (UnicastIPAddressInformation unicastAddress in networkInterface.GetIPProperties().UnicastAddresses)
				{
					if (unicastAddress.Address.AddressFamily != AddressFamily.InterNetwork)
					{
						continue;
					}
					string text2 = unicastAddress.Address.ToString();
					if (!text2.StartsWith("127.") && !text2.StartsWith("169.254."))
					{
						int num2 = 1;
						if (text2.StartsWith("192.168."))
						{
							num2 = 4;
						}
						else if (text2.StartsWith("10."))
						{
							num2 = 3;
						}
						else if (text2.StartsWith("172."))
						{
							num2 = 2;
						}
						if (networkInterface.NetworkInterfaceType == NetworkInterfaceType.Wireless80211)
						{
							num2++;
						}
						if (num2 > num)
						{
							num = num2;
							text = text2;
						}
					}
				}
			}
		}
		catch
		{
		}
		return text ?? "127.0.0.1";
	}

	private static string ReadHead(NetworkStream s)
	{
		MemoryStream memoryStream = new MemoryStream();
		int num = 0;
		while (memoryStream.Length < 65536)
		{
			int num2 = s.ReadByte();
			if (num2 < 0)
			{
				break;
			}
			memoryStream.WriteByte((byte)num2);
			num = (num << 8) | num2;
			if (num == 218762506)
			{
				break;
			}
		}
		if (memoryStream.Length != 0)
		{
			return Encoding.UTF8.GetString(memoryStream.ToArray());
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

	private static void Write(NetworkStream s, int code, string status, string ctype, byte[] body, Dictionary<string, string> extra)
	{
		if (body == null)
		{
			body = new byte[0];
		}
		StringBuilder stringBuilder = new StringBuilder();
		stringBuilder.Append("HTTP/1.1 ").Append(code).Append(' ')
			.Append(status)
			.Append("\r\n");
		stringBuilder.Append("Content-Type: ").Append(ctype).Append("\r\n");
		stringBuilder.Append("Content-Length: ").Append(body.Length).Append("\r\n");
		stringBuilder.Append("Cache-Control: no-store\r\n");
		stringBuilder.Append("Connection: close\r\n");
		if (extra != null)
		{
			foreach (KeyValuePair<string, string> item in extra)
			{
				stringBuilder.Append(item.Key).Append(": ").Append(item.Value)
					.Append("\r\n");
			}
		}
		stringBuilder.Append("\r\n");
		byte[] bytes = Encoding.UTF8.GetBytes(stringBuilder.ToString());
		s.Write(bytes, 0, bytes.Length);
		if (body.Length > 0)
		{
			s.Write(body, 0, body.Length);
		}
	}
}
