using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace Zhixingtai;

/* v5.97：C# 外壳启动时校验 app/ 网页层完整性。
 * 构建前由 tools/gen-app-integrity.js --cs 生成 AppIntegrity.g.cs（ExpectedRoot / FileCount）；
 * 算法与 desktop/integrity.js 完全一致：按相对路径 Ordinal 排序，逐文件 SHA-256，
 * 拼接 "相对路径\0sha256\n" 后再 SHA-256；唯一排除 app/js/keys.local.js（用户自己的 API Key 文件）。
 * 任何改文件 / 删文件 / 加文件都会让外壳拒绝启动，必须重新安装官方版本。 */
internal static class AppIntegrity
{
	private const string IgnoredRel = "js/keys.local.js";

	public static bool Verify(string appDir, out string reason)
	{
		try
		{
			if (string.IsNullOrEmpty(appDir) || !Directory.Exists(appDir))
			{
				reason = "找不到应用文件目录";
				return false;
			}
			List<string> rels = new List<string>();
			Collect(appDir, "", rels);
			rels.RemoveAll(delegate(string r) { return r == IgnoredRel; });
			rels.Sort(StringComparer.Ordinal);
			if (AppIntegrityManifest.FileCount > 0 && rels.Count != AppIntegrityManifest.FileCount)
			{
				reason = "应用文件数量不一致（" + rels.Count + " / " + AppIntegrityManifest.FileCount + "）";
				return false;
			}
			StringBuilder sb = new StringBuilder();
			foreach (string rel in rels)
			{
				string full = Path.Combine(appDir, rel.Replace('/', Path.DirectorySeparatorChar));
				byte[] data = NormalizeLineEndings(File.ReadAllBytes(full));
				sb.Append(rel).Append('\0').Append(Hex(Sha256(data))).Append('\n');
			}
			string root = Hex(Sha256(Encoding.UTF8.GetBytes(sb.ToString())));
			if (!string.Equals(root, AppIntegrityManifest.ExpectedRoot, StringComparison.OrdinalIgnoreCase))
			{
				reason = "应用文件与发行清单不一致（可能被修改或损坏）";
				return false;
			}
			reason = "";
			return true;
		}
		catch (Exception ex)
		{
			reason = ex.Message;
			return false;
		}
	}

	private static void Collect(string dir, string relDir, List<string> rels)
	{
		foreach (string file in Directory.GetFiles(dir))
		{
			string name = Path.GetFileName(file);
			rels.Add(string.IsNullOrEmpty(relDir) ? name : relDir + "/" + name);
		}
		foreach (string sub in Directory.GetDirectories(dir))
		{
			string name = Path.GetFileName(sub);
			Collect(sub, string.IsNullOrEmpty(relDir) ? name : relDir + "/" + name, rels);
		}
	}

	/* 统一换行：CRLF 视为 LF（与 desktop/integrity.js 一致，避免 Windows / Linux 检出差异导致摘要不同） */
	private static byte[] NormalizeLineEndings(byte[] data)
	{
		using (MemoryStream ms = new MemoryStream(data.Length))
		{
			for (int i = 0; i < data.Length; i++)
			{
				if (data[i] == 0x0D && i + 1 < data.Length && data[i + 1] == 0x0A) continue;
				ms.WriteByte(data[i]);
			}
			return ms.ToArray();
		}
	}

	private static byte[] Sha256(byte[] data)
	{
		using (SHA256 sha = SHA256.Create())
		{
			return sha.ComputeHash(data);
		}
	}

	private static string Hex(byte[] bytes)
	{
		StringBuilder sb = new StringBuilder(bytes.Length * 2);
		for (int i = 0; i < bytes.Length; i++)
		{
			sb.Append(bytes[i].ToString("x2"));
		}
		return sb.ToString();
	}
}