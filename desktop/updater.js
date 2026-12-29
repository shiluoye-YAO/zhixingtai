/* 知行台跨平台桌面版 · 自动更新（纯 Node，可单测，不依赖 Electron）
 *
 * 支持的自动覆盖升级：
 *   - Linux AppImage：下载并校验 AppImage → 退出后由 /bin/sh 助手替换原文件并重启
 *   - Windows NSIS 安装版：下载并校验 setup.exe → 退出后静默安装（/S --updated --force-run）
 *   - Windows 便携版：下载并校验 portable.exe → 退出后由 PowerShell 助手替换原 exe 并重启
 * 其它形态（macOS 未签名、Linux tar.gz / 解压目录、开发模式）返回 unsupported，由主进程打开发布页。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

function parseVer(s) {
  const m = /^[vV]?(\d+(?:\.\d+){0,3})/.exec(String(s || '').trim());
  return m ? m[1] : '';
}

function cmpVer(a, b) {
  const pa = parseVer(a).split('.').map(x => parseInt(x, 10) || 0);
  const pb = parseVer(b).split('.').map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < 4; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

/* 当前运行形态：
 *   appimage / nsis / portable 可以自动覆盖升级；unsupported 只能打开发布页 */
function detectUpdateMode(platform, env, isPackaged) {
  const e = env || {};
  if (!isPackaged) return 'unsupported';
  if (platform === 'linux') return e.APPIMAGE ? 'appimage' : 'unsupported';
  if (platform === 'win32') return (e.PORTABLE_EXECUTABLE_FILE || e.PORTABLE_EXECUTABLE_DIR) ? 'portable' : 'nsis';
  return 'unsupported';
}

function normArch(arch) {
  const a = String(arch || '').toLowerCase();
  if (a === 'x64' || a === 'amd64' || a === 'x86_64') return 'x64';
  if (a === 'arm64' || a === 'aarch64') return 'arm64';
  return a;
}

function assetEligible(name, platform, arch, mode) {
  const n = String(name || '').toLowerCase();
  const a = normArch(arch);
  if (platform === 'win32' && a === 'x64') {
    if (mode === 'nsis') return /^zhixingtai-[\d.]+-win-x64-setup\.exe$/.test(n);
    if (mode === 'portable') return /^zhixingtai-[\d.]+-win-x64-portable\.exe$/.test(n);
    return false;
  }
  if (platform === 'linux' && mode === 'appimage') {
    if (a === 'x64') return /^zhixingtai-[\d.]+-linux-x86_64\.appimage$/.test(n);
    if (a === 'arm64') return /^zhixingtai-[\d.]+-linux-aarch64\.appimage$/.test(n);
    return false;
  }
  return false;
}

/* 从 Release 资产里挑当前平台 / 当前形态能用的那一个；挑不到返回 null（不回退到别的平台包） */
function pickAsset(assets, opts) {
  const o = opts || {};
  const list = Array.isArray(assets) ? assets : [];
  const latest = String(o.latest || '');
  const ok = [];
  for (const a of list) {
    if (!a || typeof a.name !== 'string') continue;
    if (!assetEligible(a.name, o.platform, o.arch, o.mode)) continue;
    ok.push(a);
  }
  if (!ok.length) return null;
  if (latest) {
    const withVer = ok.filter(a => a.name.toLowerCase().indexOf(latest.toLowerCase()) >= 0);
    if (withVer.length) return withVer[0];
  }
  return ok[0];
}

/* GitHub Release 资产带 digest: "sha256:<64 hex>"；没有合法摘要一律拒绝 */
function normalizeDigest(digest) {
  const m = /^sha256:([0-9a-fA-F]{64})$/.exec(String(digest || '').trim());
  return m ? m[1].toLowerCase() : '';
}

function safeUpdateFilename(name) {
  let s = String(name || 'update.bin').replace(/[\\/:*?"<>|\0\r\n]/g, '_').replace(/\.{2,}/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 160);
  if (!s) return 'update.bin';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = '_' + s;
  return s;
}

function updateStagingDir(tempRoot, version) {
  return path.join(tempRoot || os.tmpdir(), 'zxt-desktop-update', safeUpdateFilename(version || 'unknown'));
}

function appImageUpdatePath(target) {
  return path.resolve(String(target || '')) + '.update';
}

/* 下载并校验（sha256 + 大小）；先写 .part，全部通过后才改名到 dest；任何失败都清理 .part */
async function downloadUpdateAsset(asset, opts) {
  const o = opts || {};
  const a = asset || {};
  const dest = path.resolve(String(o.dest || ''));
  if (!dest) throw new Error('缺少下载目标路径');
  const expected = normalizeDigest(a.digest);
  if (!expected) throw new Error('Release 资产缺少 sha256 校验值，已拒绝下载');
  const expectedSize = Number(a.size || 0) || 0;
  const fetchImpl = o.fetchImpl || fetch;
  const headers = Object.assign({ 'User-Agent': 'Zhixingtai-Updater/' + String(o.version || '') }, o.headers || {});
  let url = String(a.url || '');
  if (o.token && a.apiUrl && /^https:\/\/api\.github\.com\//i.test(String(a.apiUrl))) {
    url = String(a.apiUrl);
    headers['Authorization'] = 'Bearer ' + o.token;
    headers['Accept'] = 'application/octet-stream';
  }
  if (!url) throw new Error('安装包没有下载地址');
  const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
  const report = (pct, text) => { if (onProgress) { try { onProgress(Math.max(0, Math.min(100, Math.round(pct))), text || ''); } catch (_) { } } };

  const part = dest + '.part';
  try { fs.mkdirSync(path.dirname(dest), { recursive: true }); } catch (_) { }
  try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch (_) { }
  report(0, '正在连接下载地址…');
  let res;
  try { res = await fetchImpl(url, { headers, redirect: 'follow' }); }
  catch (e) { throw new Error('连不上下载地址：' + String(e && e.message || e)); }
  if (!res || !res.ok) throw new Error('下载安装包失败：HTTP ' + (res ? res.status : '无响应'));
  const total = Number(res.headers && res.headers.get ? res.headers.get('content-length') : 0) || expectedSize;
  const hash = crypto.createHash('sha256');
  let got = 0;
  let fd = null;
  try {
    fd = fs.openSync(part, 'w');
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const step = await reader.read();
        if (step.done) break;
        const buf = Buffer.from(step.value);
        got += buf.length;
        if (expectedSize && got > expectedSize) throw new Error('下载内容超过声明大小');
        hash.update(buf);
        fs.writeSync(fd, buf);
        if (total) report(got / total * 95, '正在下载 ' + (got / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB');
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      got = buf.length;
      if (expectedSize && got > expectedSize) throw new Error('下载内容超过声明大小');
      hash.update(buf);
      fs.writeSync(fd, buf);
      if (total) report(95, '正在下载 ' + (got / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB');
    }
    try { fs.fsyncSync(fd); } catch (_) { }
  } catch (e) {
    try { if (fd != null) fs.closeSync(fd); } catch (_) { }
    fd = null;
    try { fs.unlinkSync(part); } catch (_) { }
    throw e;
  } finally {
    if (fd != null) { try { fs.closeSync(fd); } catch (_) { } }
  }
  const actual = hash.digest('hex');
  if (actual !== expected) {
    try { fs.unlinkSync(part); } catch (_) { }
    throw new Error('安装包 sha256 校验失败，已删除下载文件');
  }
  if (expectedSize && got !== expectedSize) {
    try { fs.unlinkSync(part); } catch (_) { }
    throw new Error('安装包大小不一致（收到 ' + got + ' 字节，应为 ' + expectedSize + ' 字节）');
  }
  try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (_) { }
  try { fs.renameSync(part, dest); }
  catch (e) { try { fs.unlinkSync(part); } catch (_) { } throw new Error('保存安装包失败：' + String(e && e.message || e)); }
  report(100, '校验通过');
  return { path: dest, size: got, sha256: actual };
}

/* Linux AppImage：退出后由 sh 助手等进程彻底结束，再 mv 覆盖、chmod +x、nohup 重启。
 * 重启前在干净的子 shell 里关闭 3..1023 继承 fd，避免把旧实例的调试端口等 socket 带进新实例。 */
function buildAppImageSwapScript() {
  return [
    '#!/bin/sh',
    '# 知行台 AppImage 自动更新助手（ZXT_TARGET / ZXT_NEW / ZXT_PID 由主进程传入）',
    'i=0',
    'while kill -0 "$ZXT_PID" 2>/dev/null && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i+1)); done',
    'mv -f "$ZXT_NEW" "$ZXT_TARGET" || exit 1',
    'chmod +x "$ZXT_TARGET" 2>/dev/null',
    'if command -v bash >/dev/null 2>&1; then',
    '  nohup bash -c \'i=3; while [ "$i" -lt 1024 ]; do eval "exec $i>&-" 2>/dev/null; i=$((i+1)); done; exec "$ZXT_TARGET" "$@"\' zxt "$@" </dev/null >/dev/null 2>&1 &',
    'else',
    '  nohup /bin/sh -c \'i=3; while [ "$i" -lt 10 ]; do eval "exec $i>&-" 2>/dev/null; i=$((i+1)); done; exec "$ZXT_TARGET" "$@"\' zxt "$@" </dev/null >/dev/null 2>&1 &',
    'fi',
    'rm -f "$0"',
    'exit 0',
    ''
  ].join('\n');
}

function spawnAppImageSwap(opts) {
  const o = opts || {};
  const target = path.resolve(String(o.target || ''));
  const newFile = path.resolve(String(o.newFile || ''));
  const pid = Number(o.pid || 0) || 0;
  if (!o.target || !o.newFile) throw new Error('缺少 AppImage 替换路径');
  if (!pid) throw new Error('缺少当前进程号');
  const dir = o.tmpDir || os.tmpdir();
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, 'zxt-appimage-swap-' + process.pid + '-' + Date.now() + '.sh');
  fs.writeFileSync(script, buildAppImageSwapScript(), { mode: 0o700 });
  try { fs.chmodSync(script, 0o700); } catch (_) { }
  const env = Object.assign({}, process.env, { ZXT_TARGET: target, ZXT_NEW: newFile, ZXT_PID: String(pid) });
  const args = Array.isArray(o.args) ? o.args.map(String) : [];
  const spawnImpl = o.spawnImpl || spawn;
  const child = spawnImpl('/bin/sh', [script].concat(args), { detached: true, stdio: 'ignore', env });
  if (child && typeof child.unref === 'function') child.unref();
  return { script, target, newFile, pid, args };
}

function b64(s) { return Buffer.from(String(s == null ? '' : s), 'utf8').toString('base64'); }

/* Windows 助手：等待当前 PID 退出后再动作，避免文件被占用。
 *   kind=portable：把下载的 portable.exe 覆盖到原 exe（重试 80×500ms）后重启；
 *   kind=nsis：静默运行 setup.exe（/S --updated --force-run），装完删除安装包目录。 */
function buildWindowsSwapScript(opts) {
  const o = opts || {};
  const head = [
    "$ErrorActionPreference='SilentlyContinue'",
    "if($env:ZXT_SWAP_READY){ Set-Content -LiteralPath $env:ZXT_SWAP_READY -Value 'ready' -Encoding ASCII -ErrorAction SilentlyContinue }",
    "$target=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(o.target || '') + "'))",
    "$new=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(o.newFile || '') + "'))",
    "$inst=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(o.installer || '') + "'))",
    "$waitPid=" + (Number(o.pid || 0) || 0),
    "try { Wait-Process -Id $waitPid -Timeout 40 -ErrorAction SilentlyContinue } catch { }",
    "Start-Sleep -Milliseconds 500"
  ];
  const tail = [
    "if($env:ZXT_SWAP_READY){ Remove-Item -LiteralPath $env:ZXT_SWAP_READY -Force -ErrorAction SilentlyContinue }",
    "Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue"
  ];
  if (o.kind === 'nsis') {
    return head.concat([
      "Start-Process -FilePath $inst -ArgumentList '/S','--updated','--force-run' -Wait",
      "Remove-Item -LiteralPath (Split-Path -Parent $inst) -Recurse -Force -ErrorAction SilentlyContinue"
    ]).concat(tail).join('\r\n') + '\r\n';
  }
  return head.concat([
    "$ok=$false",
    "for($i=0;$i -lt 80;$i++){",
    "  try { Copy-Item -LiteralPath $new -Destination $target -Force -ErrorAction Stop; $ok=$true; break } catch { Start-Sleep -Milliseconds 500 }",
    "}",
    "if(-not $ok){ exit 1 }",
    "Start-Process -FilePath $target",
    "Remove-Item -LiteralPath $new -Force -ErrorAction SilentlyContinue"
  ]).concat(tail).join('\r\n') + '\r\n';
}

function spawnWindowsSwap(opts) {
  const o = opts || {};
  if (o.kind !== 'nsis' && o.kind !== 'portable') throw new Error('未知的 Windows 更新方式');
  if (!o.pid) throw new Error('缺少当前进程号');
  if (o.kind === 'portable' && (!o.target || !o.newFile)) throw new Error('缺少便携版替换路径');
  if (o.kind === 'nsis' && !o.installer) throw new Error('缺少安装包路径');
  const dir = o.tmpDir || os.tmpdir();
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, 'zxt-win-swap-' + (Number(o.pid) || 0) + '-' + Date.now() + '.ps1');
  const readyFile = script + '.ready';
  const body = buildWindowsSwapScript(o);
  fs.writeFileSync(script, body, 'utf8');
  const spawnImpl = o.spawnImpl || spawn;
  // Windows 真机复现的两条坑：
  // ① libuv 的 detached 子进程带 DETACHED_PROCESS，powershell.exe 会直接 0 退出、不执行脚本；
  // ② 非 detached 的 powershell.exe 在 Node/Electron 退出时会被带走（即使已写出 ready 握手），
  //    所以先用一个瞬间退出的引导 PowerShell 调 Start-Process 启动真正干活的隐藏 PowerShell（脱离父进程），
  //    主进程等助手写出 readyFile（真正脚本开头）后再退出。
  const child = spawnImpl('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command',
    "Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',$env:ZXT_SWAP_SCRIPT) -WindowStyle Hidden"
  ], {
    detached: false,
    stdio: 'ignore',
    windowsHide: true,
    env: Object.assign({}, process.env, { ZXT_SWAP_READY: readyFile, ZXT_SWAP_SCRIPT: script })
  });
  if (child && typeof child.unref === 'function') child.unref();
  return { script, body, readyFile };
}

function waitForHelperReady(helper, timeoutMs) {
  return new Promise((resolve) => {
    if (!helper || !helper.readyFile) return resolve(true);
    const limit = Math.max(50, Number(timeoutMs) || 10000);
    const t0 = Date.now();
    const tick = () => {
      if (fs.existsSync(helper.readyFile)) return resolve(true);
      if (Date.now() - t0 >= limit) return resolve(false);
      setTimeout(tick, 50);
    };
    tick();
  });
}

module.exports = {
  parseVer,
  cmpVer,
  detectUpdateMode,
  normArch,
  assetEligible,
  pickAsset,
  normalizeDigest,
  safeUpdateFilename,
  updateStagingDir,
  appImageUpdatePath,
  downloadUpdateAsset,
  buildAppImageSwapScript,
  spawnAppImageSwap,
  buildWindowsSwapScript,
  spawnWindowsSwap,
  waitForHelperReady
};