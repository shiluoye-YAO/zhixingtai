using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Zhixingtai;

/* v5.90：安装版检查更新 / 一键升级
 * 流程：读 GitHub Releases 最新版（私有仓库用本机已有凭据，不把令牌写进代码）
 *   → 页面点「一键升级并重启」→ 下载 zip 到临时目录（带进度）→ 校验并解压（防路径穿越）
 *   → 生成 apply-update.ps1 并启动 → 主程序退出 → 脚本等待退出、备份安装目录、robocopy 覆盖、失败自动回滚、最后重新启动知行台。
 * 用户数据在 %LOCALAPPDATA%\Zhixingtai，升级过程完全不碰。
 */
internal sealed class UpdateInfo
{
	public bool ok { get; set; }

	public string current { get; set; }

	public string latest { get; set; }

	public bool hasUpdate { get; set; }

	public string name { get; set; }

	public string notes { get; set; }

	public string publishedAt { get; set; }

	public string htmlUrl { get; set; }

	public string assetName { get; set; }

	public string assetUrl { get; set; }

	public string assetApiUrl { get; set; }

	public long assetId { get; set; }

	public long assetSize { get; set; }

	public string lastLog { get; set; }

	public string error { get; set; }

	public string checkedAt { get; set; }
}

internal static class Updater
{
	public const string Owner = "shiluoye-YAO";

	public const string Repo = "zhixingtai";

	private static readonly string[] CredTargets = new string[2] { "GitHub - https://api.github.com/shiluoye-YAO", "GitHub - https://api.github.com" };

	[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
	private struct CREDENTIAL
	{
		public uint Flags;

		public uint Type;

		public string TargetName;

		public string Comment;

		public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;

		public uint CredentialBlobSize;

		public IntPtr CredentialBlob;

		public uint Persist;

		public uint AttributeCount;

		public IntPtr Attributes;

		public string TargetAlias;

		public string UserName;
	}

	[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
	private static extern bool CredReadW(string target, uint type, uint reservedFlag, out IntPtr credentialPtr);

	[DllImport("advapi32.dll", SetLastError = true)]
	private static extern void CredFree(IntPtr buffer);

	public static string CurrentVersionText()
	{
		try
		{
			Version version = typeof(Updater).Assembly.GetName().Version;
			if (version != null)
			{
				return version.Major + "." + version.Minor;
			}
		}
		catch
		{
		}
		return "0.0";
	}

	public static string InstallDir()
	{
		try
		{
			string text = Process.GetCurrentProcess().MainModule.FileName;
			if (!string.IsNullOrEmpty(text))
			{
				return Path.GetDirectoryName(text);
			}
		}
		catch
		{
		}
		return AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
	}

	public static string DataDir()
	{
		string text = Environment.GetEnvironmentVariable("ZXT_DATA_DIR");
		if (!string.IsNullOrEmpty(text))
		{
			return text;
		}
		return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhixingtai");
	}

	public static string UpdateDir()
	{
		return Path.Combine(Path.GetTempPath(), "zxt-update");
	}

	public static string LastLog()
	{
		try
		{
			string path = Path.Combine(DataDir(), "update.log");
			if (!File.Exists(path))
			{
				return "";
			}
			string[] array = File.ReadAllLines(path, Encoding.UTF8);
			List<string> list = new List<string>();
			for (int num = array.Length - 1; num >= 0 && list.Count < 4; num--)
			{
				if (!string.IsNullOrWhiteSpace(array[num]))
				{
					list.Insert(0, array[num].Trim());
				}
			}
			string text = string.Join("\n", list.ToArray());
			return (text.Length > 500) ? text.Substring(text.Length - 500) : text;
		}
		catch
		{
			return "";
		}
	}

	public static string ToJson(UpdateInfo info)
	{
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		javaScriptSerializer.MaxJsonLength = 8388608;
		return javaScriptSerializer.Serialize(info);
	}

	public static string ParseVersionText(string s)
	{
		if (string.IsNullOrEmpty(s))
		{
			return "";
		}
		Match match = Regex.Match(s.Trim(), "^[vV]?(\\d+(?:\\.\\d+){0,3})");
		return match.Success ? match.Groups[1].Value : "";
	}

	public static int CompareVersions(string a, string b)
	{
		int[] array = ParseParts(a);
		int[] array2 = ParseParts(b);
		for (int i = 0; i < 4; i++)
		{
			if (array[i] != array2[i])
			{
				return (array[i] > array2[i]) ? 1 : (-1);
			}
		}
		return 0;
	}

	private static int[] ParseParts(string s)
	{
		int[] array = new int[4];
		string text = ParseVersionText(s);
		if (text.Length == 0)
		{
			return array;
		}
		string[] array2 = text.Split('.');
		for (int i = 0; i < array2.Length && i < 4; i++)
		{
			int num;
			int.TryParse(array2[i], out num);
			array[i] = num;
		}
		return array;
	}

	private static string ApiBase()
	{
		string text = Environment.GetEnvironmentVariable("ZHIXINGTAI_UPDATE_API");
		if (!string.IsNullOrEmpty(text))
		{
			return text.TrimEnd('/');
		}
		return "https://api.github.com/repos/" + Owner + "/" + Repo;
	}

	private static bool IsCustomApi()
	{
		return !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ZHIXINGTAI_UPDATE_API"));
	}

	private static string Str(Dictionary<string, object> d, string key)
	{
		object value;
		if (d != null && d.TryGetValue(key, out value) && value != null)
		{
			return Convert.ToString(value) ?? "";
		}
		return "";
	}

	private static long Long(Dictionary<string, object> d, string key)
	{
		object value;
		if (d != null && d.TryGetValue(key, out value) && value != null)
		{
			try
			{
				return Convert.ToInt64(value);
			}
			catch
			{
				return 0L;
			}
		}
		return 0L;
	}

	public static string Token()
	{
		string text = Environment.GetEnvironmentVariable("ZHIXINGTAI_GITHUB_TOKEN");
		if (!string.IsNullOrEmpty(text))
		{
			return text.Trim();
		}
		text = Environment.GetEnvironmentVariable("GITHUB_TOKEN");
		if (!string.IsNullOrEmpty(text))
		{
			return text.Trim();
		}
		try
		{
			string path = Path.Combine(DataDir(), "github-token.txt");
			if (File.Exists(path))
			{
				text = File.ReadAllText(path, Encoding.UTF8).Trim();
				if (text.Length > 0)
				{
					return text;
				}
			}
		}
		catch
		{
		}
		string[] credTargets = CredTargets;
		foreach (string text2 in credTargets)
		{
			text = CredToken(text2);
			if (!string.IsNullOrEmpty(text))
			{
				return text;
			}
		}
		return null;
	}

	private static string CredToken(string target)
	{
		IntPtr credentialPtr = IntPtr.Zero;
		try
		{
			if (!CredReadW(target, 1u, 0u, out credentialPtr) || credentialPtr == IntPtr.Zero)
			{
				return null;
			}
			CREDENTIAL cREDENTIAL = (CREDENTIAL)Marshal.PtrToStructure(credentialPtr, typeof(CREDENTIAL));
			if (cREDENTIAL.CredentialBlob == IntPtr.Zero || cREDENTIAL.CredentialBlobSize == 0)
			{
				return null;
			}
			byte[] array = new byte[cREDENTIAL.CredentialBlobSize];
			Marshal.Copy(cREDENTIAL.CredentialBlob, array, 0, array.Length);
			string text = Encoding.UTF8.GetString(array).TrimEnd('\0').Trim();
			return (text.Length > 0) ? text : null;
		}
		catch
		{
			return null;
		}
		finally
		{
			if (credentialPtr != IntPtr.Zero)
			{
				try
				{
					CredFree(credentialPtr);
				}
				catch
				{
				}
			}
		}
	}

	private static string HttpGetString(string url, string token, string accept, out int status)
	{
		status = 0;
		try
		{
			HttpWebRequest httpWebRequest = (HttpWebRequest)WebRequest.Create(url);
			httpWebRequest.UserAgent = "Zhixingtai-Updater/" + CurrentVersionText();
			httpWebRequest.Accept = accept ?? "*/*";
			httpWebRequest.Timeout = 20000;
			httpWebRequest.ReadWriteTimeout = 20000;
			httpWebRequest.AllowAutoRedirect = true;
			if (!string.IsNullOrEmpty(token))
			{
				httpWebRequest.Headers["Authorization"] = "Bearer " + token;
			}
			using (HttpWebResponse httpWebResponse = (HttpWebResponse)httpWebRequest.GetResponse())
			using (Stream stream = httpWebResponse.GetResponseStream())
			using (StreamReader streamReader = new StreamReader(stream, Encoding.UTF8))
			{
				status = (int)httpWebResponse.StatusCode;
				return streamReader.ReadToEnd();
			}
		}
		catch (WebException ex)
		{
			HttpWebResponse httpWebResponse2 = ex.Response as HttpWebResponse;
			if (httpWebResponse2 != null)
			{
				status = (int)httpWebResponse2.StatusCode;
				return "";
			}
			throw new InvalidOperationException("连不上更新服务：" + ex.Message);
		}
	}

	public static UpdateInfo Check()
	{
		UpdateInfo updateInfo = new UpdateInfo
		{
			ok = false,
			current = CurrentVersionText(),
			checkedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
			latest = "",
			name = "",
			notes = "",
			publishedAt = "",
			htmlUrl = "",
			assetName = "",
			assetUrl = "",
			assetApiUrl = "",
			error = ""
		};
		try
		{
			string token = Token();
			bool flag = IsCustomApi();
			int status;
			string text = HttpGetString(ApiBase() + "/releases/latest", token, flag ? "application/json" : "application/vnd.github+json", out status);
			if (status == 404)
			{
				throw new InvalidOperationException((token == null && !flag) ? "仓库是私有的（或还没发布 Release）。可以把只读 GitHub token 放进数据目录的 github-token.txt，或设置环境变量 ZHIXINGTAI_GITHUB_TOKEN 后再试。" : "没找到 Release（返回 404）");
			}
			if (status == 401 || status == 403)
			{
				throw new InvalidOperationException("GitHub 拒绝访问（HTTP " + status + "），token 可能过期或没有读取权限");
			}
			if (status < 200 || status >= 300)
			{
				throw new InvalidOperationException("更新服务返回 HTTP " + status);
			}
			JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
			javaScriptSerializer.MaxJsonLength = 8388608;
			Dictionary<string, object> dictionary = javaScriptSerializer.DeserializeObject(text) as Dictionary<string, object>;
			if (dictionary == null)
			{
				throw new InvalidOperationException("Release 数据解析失败");
			}
			string text2 = Str(dictionary, "tag_name");
			if (text2.Length == 0)
			{
				text2 = Str(dictionary, "name");
			}
			updateInfo.latest = ParseVersionText(text2);
			if (updateInfo.latest.Length == 0)
			{
				throw new InvalidOperationException("Release 里没有可识别的版本号（tag_name=" + text2 + "）");
			}
			updateInfo.name = Str(dictionary, "name");
			updateInfo.notes = Str(dictionary, "body");
			updateInfo.publishedAt = Str(dictionary, "published_at");
			updateInfo.htmlUrl = Str(dictionary, "html_url");
			object value;
			if (dictionary.TryGetValue("assets", out value) && value is object[] array)
			{
				object[] array2 = array;
				string latestLower = updateInfo.latest.ToLowerInvariant();
				string idealName = "zhixingtai-" + latestLower + "-win-x64.zip";
				int bestScore = -1;
				foreach (object obj in array2)
				{
					Dictionary<string, object> dictionary2 = obj as Dictionary<string, object>;
					if (dictionary2 == null)
					{
						continue;
					}
					string text3 = Str(dictionary2, "name");
					string lower = text3.ToLowerInvariant();
					if (!lower.EndsWith(".zip", StringComparison.Ordinal))
					{
						continue;
					}
					/* v5.93：同一 Release 里还有 macOS / Linux 的 zip，Windows 一键升级只能拿 Windows 安装包，绝不能拿 mac / linux 包 */
					if (lower.IndexOf("mac", StringComparison.Ordinal) >= 0 || lower.IndexOf("osx", StringComparison.Ordinal) >= 0 || lower.IndexOf("darwin", StringComparison.Ordinal) >= 0 || lower.IndexOf("linux", StringComparison.Ordinal) >= 0 || lower.IndexOf("arm64", StringComparison.Ordinal) >= 0 || lower.IndexOf("aarch64", StringComparison.Ordinal) >= 0)
					{
						continue;
					}
					int score = 0;
					if (lower.IndexOf(latestLower, StringComparison.Ordinal) >= 0)
					{
						score += 8;
					}
					if (lower.IndexOf("win", StringComparison.Ordinal) >= 0)
					{
						score += 4;
					}
					if (lower.IndexOf("x64", StringComparison.Ordinal) >= 0)
					{
						score += 1;
					}
					if (lower.IndexOf("portable", StringComparison.Ordinal) >= 0)
					{
						score -= 2;
					}
					if (lower.IndexOf("zhixingtai", StringComparison.Ordinal) >= 0)
					{
						score += 1;
					}
					if (lower == idealName)
					{
						score += 3;
					}
					if (updateInfo.assetName.Length == 0 || score > bestScore)
					{
						bestScore = score;
						updateInfo.assetName = text3;
						updateInfo.assetUrl = Str(dictionary2, "browser_download_url");
						updateInfo.assetApiUrl = Str(dictionary2, "url");
						updateInfo.assetId = Long(dictionary2, "id");
						updateInfo.assetSize = Long(dictionary2, "size");
					}
				}
			}
			updateInfo.hasUpdate = CompareVersions(updateInfo.latest, updateInfo.current) > 0;
			updateInfo.ok = true;
		}
		catch (Exception ex)
		{
			updateInfo.error = ex.Message;
			updateInfo.hasUpdate = false;
		}
		updateInfo.lastLog = LastLog();
		return updateInfo;
	}

	private static void ValidateUrl(string url)
	{
		Uri uri;
		if (!Uri.TryCreate(url, UriKind.Absolute, out uri))
		{
			throw new InvalidOperationException("安装包下载地址不合法");
		}
		bool flag = uri.Scheme == Uri.UriSchemeHttps;
		bool flag2 = uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback;
		if (!flag && !flag2)
		{
			throw new InvalidOperationException("安装包下载地址必须是 https（本机测试除外）");
		}
	}

	public static string DownloadAndStage(UpdateInfo info, Action<int, string> progress)
	{
		if (info == null || !info.ok || !info.hasUpdate)
		{
			throw new InvalidOperationException("没有可用的新版本信息，请先检查更新");
		}
		string token = Token();
		string text = info.assetUrl;
		bool flag = false;
		if (!string.IsNullOrEmpty(info.assetApiUrl) && token != null && info.assetApiUrl.IndexOf("api.github.com", StringComparison.OrdinalIgnoreCase) >= 0)
		{
			text = info.assetApiUrl;
			flag = true;
		}
		if (string.IsNullOrEmpty(text))
		{
			text = info.assetApiUrl;
			flag = token != null;
		}
		if (string.IsNullOrEmpty(text))
		{
			throw new InvalidOperationException("这个 Release 里没有 zip 安装包，无法一键升级");
		}
		ValidateUrl(text);
		string text2 = Path.Combine(UpdateDir(), "download");
		Directory.CreateDirectory(text2);
		string fileName = Path.GetFileName(info.assetName);
		if (string.IsNullOrEmpty(fileName))
		{
			fileName = "zhixingtai-" + info.latest + ".zip";
		}
		string text3 = Path.Combine(text2, fileName);
		if (File.Exists(text3))
		{
			File.Delete(text3);
		}
		if (progress != null)
		{
			progress(0, "开始下载 " + fileName);
		}
		string text4 = text;
		bool flag2 = flag;
		for (int i = 0; i < 6; i++)
		{
			HttpWebRequest httpWebRequest = (HttpWebRequest)WebRequest.Create(text4);
			httpWebRequest.UserAgent = "Zhixingtai-Updater/" + CurrentVersionText();
			httpWebRequest.Timeout = 30000;
			httpWebRequest.ReadWriteTimeout = 60000;
			httpWebRequest.AllowAutoRedirect = false;
			if (flag2 && token != null)
			{
				httpWebRequest.Headers["Authorization"] = "Bearer " + token;
				httpWebRequest.Accept = "application/octet-stream";
			}
			try
			{
				using HttpWebResponse httpWebResponse = (HttpWebResponse)httpWebRequest.GetResponse();
				int num = (int)httpWebResponse.StatusCode;
				if (num >= 300 && num < 400)
				{
					string text5 = httpWebResponse.Headers["Location"];
					if (string.IsNullOrEmpty(text5))
					{
						throw new InvalidOperationException("下载跳转缺少 Location");
					}
					Uri uri = new Uri(new Uri(text4), text5);
					if (!string.Equals(uri.Host, new Uri(text4).Host, StringComparison.OrdinalIgnoreCase))
					{
						flag2 = false;
					}
					if (uri.Scheme != Uri.UriSchemeHttps && !uri.IsLoopback)
					{
						throw new InvalidOperationException("下载跳转到了不安全的地址：" + uri.Scheme);
					}
					text4 = uri.AbsoluteUri;
					continue;
				}
				long contentLength = httpWebResponse.ContentLength;
				long num2 = 0L;
				int num3 = -1;
				using (Stream stream = httpWebResponse.GetResponseStream())
				using (FileStream fileStream = new FileStream(text3, FileMode.Create, FileAccess.Write, FileShare.None))
				{
					byte[] array = new byte[65536];
					int num4;
					while ((num4 = stream.Read(array, 0, array.Length)) > 0)
					{
						fileStream.Write(array, 0, num4);
						num2 += num4;
						if (contentLength > 0 && progress != null)
						{
							int num5 = (int)Math.Min(78L, num2 * 78L / contentLength);
							if (num5 != num3)
							{
								num3 = num5;
								progress(num5, "已下载 " + num2 / 1024 + " / " + contentLength / 1024 + " KB");
							}
						}
					}
				}
				break;
			}
			catch (WebException ex)
			{
				HttpWebResponse httpWebResponse2 = ex.Response as HttpWebResponse;
				int num6 = (httpWebResponse2 != null) ? ((int)httpWebResponse2.StatusCode) : 0;
				if (num6 == 401 || num6 == 403)
				{
					throw new InvalidOperationException("下载安装包被拒绝（HTTP " + num6 + "），token 可能没有读取 Release 资产的权限");
				}
				if (num6 == 404)
				{
					throw new InvalidOperationException("安装包下载地址返回 404：" + text4);
				}
				throw new InvalidOperationException("下载安装包失败：" + ex.Message);
			}
		}
		if (!File.Exists(text3))
		{
			throw new InvalidOperationException("没有下载到安装包");
		}
		if (new FileInfo(text3).Length < 100L)
		{
			throw new InvalidOperationException("下载到的安装包太小，可能不完整");
		}
		if (progress != null)
		{
			progress(80, "下载完成，正在校验压缩包…");
		}
		string text6 = Path.Combine(UpdateDir(), "stage-" + info.latest);
		if (Directory.Exists(text6))
		{
			Directory.Delete(text6, true);
		}
		Directory.CreateDirectory(text6);
		ZipArchive zipArchive;
		try
		{
			zipArchive = ZipFile.OpenRead(text3);
		}
		catch (Exception exZip)
		{
			throw new InvalidOperationException("安装包不是有效的 zip：" + exZip.Message);
		}
		using (zipArchive)
		{
			string text7 = "";
			bool flag3 = false;
			foreach (ZipArchiveEntry entry in zipArchive.Entries)
			{
				string text8 = entry.FullName.Replace('\\', '/').TrimStart('/');
				if (text8 == "知行台.exe")
				{
					flag3 = true;
					break;
				}
			}
			if (!flag3)
			{
				foreach (ZipArchiveEntry entry2 in zipArchive.Entries)
				{
					string text9 = entry2.FullName.Replace('\\', '/').TrimStart('/');
					if (text9.EndsWith("/知行台.exe", StringComparison.Ordinal))
					{
						text7 = text9.Substring(0, text9.Length - "知行台.exe".Length);
						break;
					}
				}
			}
			bool flag4 = false;
			bool flag5 = false;
			int num7 = zipArchive.Entries.Count;
			int num8 = 0;
			foreach (ZipArchiveEntry entry3 in zipArchive.Entries)
			{
				num8++;
				string text10 = entry3.FullName.Replace('\\', '/').TrimStart('/');
				if (text7.Length > 0)
				{
					if (!text10.StartsWith(text7, StringComparison.OrdinalIgnoreCase))
					{
						continue;
					}
					text10 = text10.Substring(text7.Length);
				}
				if (text10.Length == 0 || text10.EndsWith("/"))
				{
					continue;
				}
				if (text10.StartsWith("__MACOSX/", StringComparison.OrdinalIgnoreCase) || text10.EndsWith("/.DS_Store"))
				{
					continue;
				}
				if (text10.IndexOf(':') >= 0)
				{
					continue;
				}
				string[] array2 = text10.Split('/');
				bool flag6 = false;
				for (int j = 0; j < array2.Length; j++)
				{
					if (array2[j] == ".." || array2[j] == "." || array2[j].Length == 0)
					{
						flag6 = true;
						break;
					}
				}
				if (flag6)
				{
					throw new InvalidOperationException("安装包里含有不安全的路径：" + entry3.FullName);
				}
				string path = Path.Combine(text6, text10.Replace('/', Path.DirectorySeparatorChar));
				Directory.CreateDirectory(Path.GetDirectoryName(path));
				if (text10.Equals("知行台.exe", StringComparison.OrdinalIgnoreCase))
				{
					flag4 = true;
				}
				if (text10.Equals("app/index.html", StringComparison.OrdinalIgnoreCase))
				{
					flag5 = true;
				}
				entry3.ExtractToFile(path, true);
				if (progress != null && (num8 % 25 == 0 || num8 == num7))
				{
					int value = 80 + (int)((long)num8 * 19L / Math.Max(1, num7));
					value = Math.Min(99, value);
					progress(value, "正在解压 " + num8 + "/" + num7);
				}
			}
			if (!flag4 || !flag5)
			{
				throw new InvalidOperationException("安装包里缺少 知行台.exe 或 app/index.html，不是有效的知行台安装包");
			}
		}
		if (progress != null)
		{
			progress(100, "校验通过，准备重启升级");
		}
		return text6;
	}

	private static string CleanArg(string s)
	{
		return (s ?? "").Replace("\"", "").Replace("\r", " ").Replace("\n", " ").Trim();
	}

	private static string OneLineLog(string s)
	{
		return (s ?? "").Replace("|", "/").Replace("\r", " ").Replace("\n", " ");
	}

	public static void LaunchApply(string stageDir, string newVersion)
	{
		string text = InstallDir();
		string text2 = Path.Combine(text, "知行台.exe");
		if (!File.Exists(text2))
		{
			throw new InvalidOperationException("安装目录里找不到 知行台.exe：" + text);
		}
		string text3 = UpdateDir();
		Directory.CreateDirectory(text3);
		string text4 = Path.Combine(text3, "backup-" + CurrentVersionText() + "-" + DateTime.Now.ToString("yyyyMMdd-HHmmss"));
		if (Directory.Exists(text4))
		{
			Directory.Delete(text4, true);
		}
		string text5 = DataDir();
		Directory.CreateDirectory(text5);
		string text6 = Path.Combine(text5, "update.log");
		string text7 = Path.Combine(text3, "apply-update.ps1");
		File.WriteAllText(text7, ApplyScript, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
		int id = Process.GetCurrentProcess().Id;
		string arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + text7 + "\" -OldPid " + id + " -Stage \"" + CleanArg(stageDir) + "\" -Target \"" + CleanArg(text) + "\" -Backup \"" + CleanArg(text4) + "\" -Exe \"" + CleanArg(text2) + "\" -Log \"" + CleanArg(text6) + "\" -NewVersion \"" + CleanArg(newVersion) + "\"";
		ProcessStartInfo processStartInfo = new ProcessStartInfo("powershell.exe", arguments);
		processStartInfo.UseShellExecute = false;
		processStartInfo.CreateNoWindow = true;
		processStartInfo.WindowStyle = ProcessWindowStyle.Hidden;
		processStartInfo.WorkingDirectory = text3;
		Process.Start(processStartInfo);
	}

	public static string SafeMessage(Exception ex)
	{
		string text = (ex == null) ? "" : (ex.Message ?? "");
		return text.Replace("|", "/").Replace("\r", " ").Replace("\n", " ");
	}

	private const string ApplyScript = @"param(
  [int]$OldPid = 0,
  [string]$Stage = '',
  [string]$Target = '',
  [string]$Backup = '',
  [string]$Exe = '',
  [string]$Log = '',
  [string]$NewVersion = ''
)
$ErrorActionPreference = 'Stop'
function Write-Log([string]$m) {
  try { Add-Content -LiteralPath $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) -Encoding UTF8 } catch { }
}
function Copy-Tree([string]$From, [string]$To, [switch]$Mirror) {
  $robo = Join-Path $env:WINDIR 'System32\robocopy.exe'
  if (Test-Path -LiteralPath $robo) {
    $mode = '/E'
    if ($Mirror) { $mode = '/MIR' }
    & $robo $From $To $mode /IS /IT /R:2 /W:1 /NP /NJH /NJS /NDL /NC /NS | Out-Null
    $code = $LASTEXITCODE
    if (($code -band 4) -ne 0 -or $code -ge 8) { throw ('robocopy 退出码 ' + $code) }
  } else {
    if (-not (Test-Path -LiteralPath $To)) { New-Item -ItemType Directory -Force -Path $To | Out-Null }
    Get-ChildItem -LiteralPath $From -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $To -Recurse -Force }
  }
}
Write-Log ('开始升级到 v' + $NewVersion + '（等待旧进程 ' + $OldPid + ' 退出）')
try {
  if ($OldPid -gt 0) {
    try { Wait-Process -Id $OldPid -Timeout 30 -ErrorAction SilentlyContinue } catch { }
  }
  Start-Sleep -Milliseconds 900
  New-Item -ItemType Directory -Force -Path $Backup | Out-Null
  $backupOk = $false
  try { Copy-Tree $Target $Backup; $backupOk = $true } catch { Write-Log ('备份跳过：' + $_.Exception.Message) }
  $ok = $false
  $lastErr = ''
  for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
    try { Copy-Tree $Stage $Target; $ok = $true }
    catch { $lastErr = $_.Exception.Message; Start-Sleep -Milliseconds 900 }
  }
  if ($ok) {
    Write-Log ('OK 已升级到 v' + $NewVersion)
  } else {
    Write-Log ('FAIL 覆盖失败：' + $lastErr + '；开始回滚')
    if ($backupOk) {
      try { Copy-Tree $Backup $Target -Mirror; Write-Log 'ROLLBACK 已恢复到升级前版本' } catch { Write-Log ('ROLLBACK-FAIL ' + $_.Exception.Message) }
    } else {
      Write-Log 'ROLLBACK-SKIP 备份不可用，跳过回滚以免删掉安装目录里的文件'
    }
  }
} catch { Write-Log ('FAIL ' + $_.Exception.Message) }
finally {
  try { Start-Process -FilePath $Exe -WorkingDirectory $Target } catch { Write-Log ('RESTART-FAIL ' + $_.Exception.Message) }
}
";
}
