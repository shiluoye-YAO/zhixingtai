/* v5.94 跨平台桌面自动更新模块测试：node tests/updater-desktop.test.js
   覆盖版本比较、运行形态识别、Release 资产挑选、sha256/大小校验下载、
   AppImage / Windows（NSIS、便携版）助手脚本生成与启动参数（桩替换 spawn）。 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const U = require('../desktop/updater');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-upd-test-'));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  /* 1. 版本号 */
  eq(U.parseVer('v5.94'), '5.94', 'parseVer 去 v');
  eq(U.parseVer('V5.94.1-beta'), '5.94.1', 'parseVer 取前三段');
  eq(U.parseVer('release-5.94'), '', 'parseVer 非版本开头返回空');
  eq(U.parseVer(null), '', 'parseVer null 安全');
  eq(U.cmpVer('5.94', '5.93'), 1, '5.94 > 5.93');
  eq(U.cmpVer('5.93', '5.93.0'), 0, '5.93 == 5.93.0');
  eq(U.cmpVer('5.93.1', '5.94'), -1, '5.93.1 < 5.94');
  eq(U.cmpVer('5.94.0.1', '5.94'), 1, '第四段参与比较');
  eq(U.cmpVer('v5.100', '5.99'), 1, '按数值不是字典序');

  /* 2. 运行形态识别 */
  eq(U.detectUpdateMode('linux', { APPIMAGE: '/opt/Zhixingtai.AppImage' }, true), 'appimage', 'Linux AppImage 可自动更新');
  eq(U.detectUpdateMode('linux', {}, true), 'linuxdir', 'Linux 解压/tar 形态走 linuxdir 自动更新');
  eq(U.detectUpdateMode('linux', { APPIMAGE: '/opt/a.AppImage' }, false), 'unsupported', '开发模式不自动更新');
  eq(U.detectUpdateMode('win32', {}, true), 'nsis', 'Windows 安装版');
  eq(U.detectUpdateMode('win32', { PORTABLE_EXECUTABLE_DIR: 'C:\\x' }, true), 'portable', 'Windows 便携版（目录环境变量）');
  eq(U.detectUpdateMode('win32', { PORTABLE_EXECUTABLE_FILE: 'C:\\x\\a.exe' }, true), 'portable', 'Windows 便携版（文件环境变量）');
  eq(U.detectUpdateMode('darwin', {}, true), 'macos', 'macOS 打包版可自动更新 .app');
  eq(U.detectUpdateMode('darwin', {}, false), 'unsupported', 'macOS 开发模式不自动更新');

  /* 3. 资产挑选 */
  const H = 'a'.repeat(64);
  const assets = [
    { name: 'zhixingtai-5.94-win-x64.zip', size: 530, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-win-x64-portable.exe', size: 112, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-win-x64-setup.exe', size: 123, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-linux-x86_64.AppImage', size: 128, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-linux-aarch64.AppImage', size: 129, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-linux-x64.tar.gz', size: 122, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-mac-arm64.dmg', size: 124, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-mac-arm64.zip', size: 119, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.94.0-mac-x64.zip', size: 121, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.93.0-win-x64-setup.exe', size: 120, digest: 'sha256:' + H }
  ];
  const pick = (platform, arch, mode, latest) => U.pickAsset(assets, { platform, arch, mode, latest });
  eq((pick('win32', 'x64', 'nsis', '5.94') || {}).name, 'Zhixingtai-5.94.0-win-x64-setup.exe', 'Windows 安装版选 setup 且优先匹配最新版本');
  eq((pick('win32', 'x64', 'nsis', '5.93') || {}).name, 'Zhixingtai-5.93.0-win-x64-setup.exe', 'latest=5.93 时选 5.93 setup');
  eq((pick('win32', 'x64', 'portable', '5.94') || {}).name, 'Zhixingtai-5.94.0-win-x64-portable.exe', 'Windows 便携版选 portable');
  eq((pick('linux', 'x64', 'appimage', '5.94') || {}).name, 'Zhixingtai-5.94.0-linux-x86_64.AppImage', 'Linux x64 选 AppImage');
  eq((pick('linux', 'arm64', 'appimage', '5.94') || {}).name, 'Zhixingtai-5.94.0-linux-aarch64.AppImage', 'Linux arm64 选 aarch64 AppImage');
  eq((pick('linux', 'x64', 'linuxdir', '5.94') || {}).name, 'Zhixingtai-5.94.0-linux-x64.tar.gz', 'Linux x64 解压版选 tar.gz');
  eq(pick('linux', 'x64', 'unsupported', '5.94'), null, 'Linux 非 AppImage/linuxdir 不选任何包');
  eq((pick('darwin', 'arm64', 'macos', '5.94') || {}).name, 'Zhixingtai-5.94.0-mac-arm64.zip', 'macOS arm64 选 zip 不选 dmg');
  eq((pick('darwin', 'x64', 'macos', '5.94') || {}).name, 'Zhixingtai-5.94.0-mac-x64.zip', 'macOS x64 选 zip');
  eq(pick('darwin', 'arm64', 'unsupported', '5.94'), null, 'macOS 非 macos 模式不选包');
  eq(pick('win32', 'arm64', 'nsis', '5.94'), null, 'Windows arm64 无可用包');
  eq(pick('win32', 'x64', 'nsis', '') !== null, true, 'latest 为空时回退第一个可用资产');
  ok(!U.assetEligible('../Zhixingtai-5.94.0-win-x64-setup.exe', 'win32', 'x64', 'nsis'), '带路径前缀的资产名不通过');
  ok(!U.assetEligible('Zhixingtai-5.94.0-win-x64-setup.exe ', 'win32', 'x64', 'nsis'), '带尾空格的资产名不通过');
  eq(U.normArch('AMD64'), 'x64', 'normArch amd64');
  eq(U.normArch('aarch64'), 'arm64', 'normArch aarch64');

  /* 4. 摘要与文件名安全 */
  eq(U.normalizeDigest('sha256:' + 'AB'.repeat(32)), 'ab'.repeat(32), '摘要转小写');
  eq(U.normalizeDigest('sha1:' + 'ab'.repeat(20)), '', '非 sha256 拒绝');
  eq(U.normalizeDigest(H), '', '缺 sha256: 前缀拒绝');
  eq(U.normalizeDigest('sha256:1234'), '', '长度不足拒绝');
  eq(U.normalizeDigest(null), '', 'null 摘要拒绝');
  const fn = U.safeUpdateFilename('..\\..\\a/b:c*d?.exe');
  ok(fn.indexOf('/') < 0 && fn.indexOf('\\') < 0 && fn.indexOf(':') < 0 && fn.indexOf('*') < 0 && fn.indexOf('?') < 0 && fn.indexOf('..') < 0, '文件名去掉路径分隔符与危险字符');
  eq(U.safeUpdateFilename(''), 'update.bin', '空文件名兜底');
  ok(U.safeUpdateFilename('x'.repeat(500)).length <= 160, '文件名截断上限');
  eq(U.updateStagingDir('/tmp', '5.94'), path.join('/tmp', 'zxt-desktop-update', '5.94'), '暂存目录');
  ok(U.appImageUpdatePath('/opt/Zhixingtai.AppImage').endsWith('Zhixingtai.AppImage.update'), 'AppImage 同目录 .update 路径');

  /* 5. 下载与校验 */
  const BUF = Buffer.from('zxt-update-payload-'.repeat(4000));
  const server = http.createServer((req, res) => {
    if (req.url === '/ok' || req.url === '/short' || req.url === '/big') {
      res.writeHead(200, { 'Content-Length': String(BUF.length) });
      res.end(BUF);
    } else if (req.url === '/half') {
      const half = BUF.subarray(0, BUF.length >> 1);
      res.writeHead(200, { 'Content-Length': String(BUF.length) });
      res.end(half);
    } else { res.writeHead(404); res.end('nope'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;

  /* 5a. 成功下载 */
  const prog = [];
  const dest1 = path.join(tmpRoot, 'ok', 'setup.exe');
  fs.mkdirSync(path.dirname(dest1), { recursive: true });
  fs.writeFileSync(dest1, 'old-stale');
  const r1 = await U.downloadUpdateAsset({ name: 'a.exe', url: base + '/ok', size: BUF.length, digest: 'sha256:' + sha(BUF) }, {
    dest: dest1, version: '5.94', onProgress: (p, t) => prog.push({ p, t })
  });
  eq(r1.path, path.resolve(dest1), '返回目标路径');
  eq(r1.size, BUF.length, '返回大小');
  eq(r1.sha256, sha(BUF), '返回 sha256');
  ok(fs.readFileSync(dest1).equals(BUF), '内容落盘且覆盖旧文件');
  ok(!fs.existsSync(dest1 + '.part'), '.part 已清理');
  eq(prog[0].p, 0, '进度从 0 开始');
  eq(prog[prog.length - 1].p, 100, '进度到 100');
  ok(prog.some(x => x.p > 0 && x.p <= 95 && x.t.indexOf('正在下载') >= 0), '中间有下载进度与 MB 文案');
  eq(prog[prog.length - 1].t, '校验通过', '最后文案为校验通过');

  /* 5b. sha256 不符 */
  const dest2 = path.join(tmpRoot, 'badsha', 'setup.exe');
  await assert.rejects(() => U.downloadUpdateAsset({ url: base + '/ok', size: BUF.length, digest: 'sha256:' + '0'.repeat(64) }, { dest: dest2 }), /sha256 校验失败/);
  ok(!fs.existsSync(dest2) && !fs.existsSync(dest2 + '.part'), '摘要不符时清理干净');

  /* 5c. 声明大小不符 */
  const dest3 = path.join(tmpRoot, 'badsize', 'setup.exe');
  await assert.rejects(() => U.downloadUpdateAsset({ url: base + '/short', size: BUF.length + 7, digest: 'sha256:' + sha(BUF) }, { dest: dest3 }), /大小不一致/);
  ok(!fs.existsSync(dest3) && !fs.existsSync(dest3 + '.part'), '大小不符时清理干净');

  /* 5d. 超出声明大小（边下边拦） */
  const dest4 = path.join(tmpRoot, 'big', 'setup.exe');
  await assert.rejects(() => U.downloadUpdateAsset({ url: base + '/big', size: BUF.length - 10, digest: 'sha256:' + sha(BUF) }, { dest: dest4 }), /超过声明大小/);
  ok(!fs.existsSync(dest4) && !fs.existsSync(dest4 + '.part'), '超出大小时清理干净');

  /* 5e. 缺摘要直接拒绝，不发请求 */
  let fetched = 0;
  const dest5 = path.join(tmpRoot, 'nodigest', 'a.exe');
  await assert.rejects(() => U.downloadUpdateAsset({ url: base + '/ok', size: BUF.length }, { dest: dest5, fetchImpl: async () => { fetched++; return new Response(BUF); } }), /缺少 sha256 校验值/);
  eq(fetched, 0, '缺摘要不发起下载');
  ok(!fs.existsSync(dest5), '缺摘要不落盘');

  /* 5f. HTTP 404 / 连接失败 / 无地址 */
  await assert.rejects(() => U.downloadUpdateAsset({ url: base + '/404', size: 1, digest: 'sha256:' + sha(BUF) }, { dest: path.join(tmpRoot, '404', 'a.exe') }), /HTTP 404/);
  await assert.rejects(() => U.downloadUpdateAsset({ url: base + '/ok', size: BUF.length, digest: 'sha256:' + sha(BUF) }, { dest: path.join(tmpRoot, 'conn', 'a.exe'), fetchImpl: async () => { throw new Error('boom'); } }), /连不上下载地址：boom/);
  await assert.rejects(() => U.downloadUpdateAsset({ url: '', size: 1, digest: 'sha256:' + sha(BUF) }, { dest: path.join(tmpRoot, 'nourl', 'a.exe') }), /没有下载地址/);

  /* 5g. 私有仓库：api.github.com 资产地址 + Bearer / octet-stream */
  let seen = null;
  const dest6 = path.join(tmpRoot, 'api', 'a.exe');
  await U.downloadUpdateAsset({
    name: 'a.exe', url: 'https://github.com/x/releases/download/v/a.exe', apiUrl: 'https://api.github.com/repos/x/releases/assets/9', size: BUF.length, digest: 'sha256:' + sha(BUF)
  }, {
    dest: dest6, token: 'tok123', version: '5.94',
    fetchImpl: async (url, opts) => { seen = { url, opts }; return new Response(BUF, { status: 200, headers: { 'content-length': String(BUF.length) } }); }
  });
  eq(seen.url, 'https://api.github.com/repos/x/releases/assets/9', '私有仓库走资产 API 地址');
  eq(seen.opts.headers['Authorization'], 'Bearer tok123', '带 Bearer 令牌');
  eq(seen.opts.headers['Accept'], 'application/octet-stream', 'Accept octet-stream');
  ok((seen.opts.headers['User-Agent'] || '').indexOf('Zhixingtai-Updater/5.94') === 0, '带 User-Agent');
  eq(fs.readFileSync(dest6).length, BUF.length, 'API 下载成功');

  /* 5h. 非 api.github.com 的 apiUrl 不附带令牌，仍用原下载地址 */
  let seen2 = null;
  await U.downloadUpdateAsset({
    url: 'https://example.com/a.exe', apiUrl: 'https://evil.example.com/x', size: BUF.length, digest: 'sha256:' + sha(BUF)
  }, {
    dest: path.join(tmpRoot, 'noleak', 'a.exe'), token: 'secret',
    fetchImpl: async (url, opts) => { seen2 = { url, opts }; return new Response(BUF, { status: 200 }); }
  });
  eq(seen2.url, 'https://example.com/a.exe', '不向第三方 apiUrl 发请求');
  eq(seen2.opts.headers['Authorization'], undefined, '不向第三方地址泄露令牌');

  /* 5i. 进度回调抛错不影响下载 */
  const dest7 = path.join(tmpRoot, 'progerr', 'a.exe');
  const r7 = await U.downloadUpdateAsset({ url: base + '/ok', size: BUF.length, digest: 'sha256:' + sha(BUF) }, { dest: dest7, onProgress: () => { throw new Error('cb'); } });
  eq(r7.size, BUF.length, '进度回调异常被吞掉，下载继续成功');

  await new Promise(r => server.close(r));

  /* 6. AppImage 助手脚本与启动 */
  const sh = U.buildAppImageSwapScript();
  ok(sh.indexOf('#!/bin/sh') === 0, 'sh 脚本有 shebang');
  ok(sh.indexOf('kill -0 "$ZXT_PID"') >= 0, '等待旧进程退出');
  ok(sh.indexOf('mv -f "$ZXT_NEW" "$ZXT_TARGET"') >= 0, '原子覆盖目标 AppImage');
  ok(sh.indexOf('chmod +x "$ZXT_TARGET"') >= 0, '恢复可执行权限');
  ok(sh.indexOf('nohup bash -c') >= 0 && sh.indexOf('exec "$ZXT_TARGET" "$@"') >= 0, '脱离终端重启并保留参数');
  ok(sh.indexOf('"$i" -lt 1024') >= 0 && sh.indexOf('"$i" -lt 10') >= 0, 'bash 关闭 3..1023 继承 fd；无 bash 时回落 sh 关 3..9');
  ok(sh.indexOf('exec $i>&-') >= 0, '重启前关闭继承 fd（避免泄漏旧实例端口）');
  ok(sh.indexOf('rm -f "$0"') >= 0, '自清理脚本');
  const shTmp = path.join(tmpRoot, 'sh');
  const aimg = path.join(tmpRoot, 'My Apps', 'Zhixingtai.AppImage');
  const anew = U.appImageUpdatePath(aimg);
  let spawned = null, unrefed = false;
  const sp = U.spawnAppImageSwap({
    target: aimg, newFile: anew, pid: 4321, tmpDir: shTmp, args: ['--hidden'],
    spawnImpl: (cmd, args, opts) => { spawned = { cmd, args, opts }; return { unref() { unrefed = true; } }; }
  });
  eq(spawned.cmd, '/bin/sh', '用 /bin/sh 启动助手');
  eq(spawned.args[1], '--hidden', '原始启动参数透传给新实例');
  eq(spawned.opts.env.ZXT_TARGET, aimg, '目标路径经环境变量传递（含空格安全）');
  eq(spawned.opts.env.ZXT_NEW, anew, '新文件经环境变量传递');
  eq(spawned.opts.env.ZXT_PID, '4321', 'PID 经环境变量传递');
  eq(spawned.opts.detached, true, 'detached 脱离父进程');
  eq(spawned.opts.stdio, 'ignore', 'stdio ignore');
  eq(unrefed, true, 'unref 调用');
  ok(fs.existsSync(sp.script) && fs.readFileSync(sp.script, 'utf8').indexOf('ZXT_NEW') >= 0, '助手脚本落盘');
  ok(spawned.args[0] === sp.script, '执行的是刚落盘的脚本');
  for (const [name, o, re] of [
    ['缺 target', { newFile: '/x.update', pid: 1, tmpDir: shTmp }, /缺少 AppImage 替换路径/],
    ['缺 newFile', { target: '/x.AppImage', pid: 1, tmpDir: shTmp }, /缺少 AppImage 替换路径/],
    ['缺 pid', { target: '/x.AppImage', newFile: '/x.update', tmpDir: shTmp }, /缺少当前进程号/]
  ]) {
    let threw = false; try { U.spawnAppImageSwap(o); } catch (e) { threw = re.test(e.message); }
    ok(threw, 'spawnAppImageSwap ' + name + ' 抛错');
  }

  /* 7. Windows 助手脚本：只嵌入 base64，不拼原始路径（避免引号注入） */
  const winTarget = 'C:\\Users\\张三\\AppData\\Local\\Programs\\Zhixingtai\\知行台.exe';
  const winNew = 'C:\\Users\\张三\\AppData\\Local\\Temp\\zxt-desktop-update\\5.94\\Zhixingtai-5.94.0-win-x64-portable.exe';
  const winInst = 'C:\\Users\\张三\\AppData\\Local\\Temp\\zxt-desktop-update\\5.94\\Zhixingtai-5.94.0-win-x64-setup.exe\'"; calc';
  const psP = U.buildWindowsSwapScript({ kind: 'portable', target: winTarget, newFile: winNew, pid: 99 });
  const psN = U.buildWindowsSwapScript({ kind: 'nsis', installer: winInst, pid: 99 });
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  ok(psP.indexOf(b64(winTarget)) >= 0 && psP.indexOf(b64(winNew)) >= 0, '便携版脚本嵌入 base64 路径');
  ok(psP.indexOf(winTarget) < 0 && psP.indexOf(winNew) < 0, '便携版脚本不出现原始路径');
  ok(psP.indexOf('Wait-Process -Id $waitPid -Timeout 40') >= 0, '等待旧进程退出');
  ok(psP.indexOf("Set-Content -LiteralPath $env:ZXT_SWAP_READY -Value 'ready'") >= 0 && psP.indexOf('Remove-Item -LiteralPath $env:ZXT_SWAP_READY') >= 0, '脚本开头写 ready、结尾清理握手文件');
  ok(psP.indexOf('Copy-Item -LiteralPath $new -Destination $target -Force') >= 0, '覆盖原 exe');
  ok(psP.indexOf('$i -lt 80') >= 0 && psP.indexOf('Start-Sleep -Milliseconds 500') >= 0, '文件占用重试');
  ok(psP.indexOf('Start-Process -FilePath $target') >= 0, '替换后重启');
  ok(psP.indexOf('Remove-Item -LiteralPath $new') >= 0 && psP.indexOf('Remove-Item -LiteralPath $PSCommandPath') >= 0, '清理下载文件与脚本');
  ok(psP.indexOf('--updated') < 0 && psP.indexOf('Copy-Item') >= 0 && psP.indexOf('installer') < 0, '便携版脚本不混入安装版逻辑');
  ok(psN.indexOf(b64(winInst)) >= 0 && psN.indexOf(winInst) < 0, '安装版脚本嵌入 base64 且不拼原路径（含引号也安全）');
  ok(psN.indexOf("'/S','--updated','--force-run'") >= 0, '安装版静默升级参数');
  ok(psN.indexOf('Start-Process -FilePath $inst') >= 0 && psN.indexOf('-Wait') >= 0, '等待安装器结束');
  ok(psN.indexOf('Remove-Item -LiteralPath (Split-Path -Parent $inst) -Recurse -Force') >= 0, '安装后清理暂存目录');
  ok(psN.indexOf('Copy-Item') < 0, '安装版脚本不含便携版复制逻辑');

  let wspawn = null, wunref = false;
  const pdir = path.join(tmpRoot, 'win');
  const w1 = U.spawnWindowsSwap({
    kind: 'portable', target: winTarget, newFile: winNew, pid: 99, tmpDir: pdir,
    spawnImpl: (cmd, args, opts) => { wspawn = { cmd, args, opts }; return { unref() { wunref = true; } }; }
  });
  eq(wspawn.cmd, 'powershell.exe', '用 powershell.exe 引导助手');
  ok(wspawn.args.indexOf('-NoProfile') >= 0 && wspawn.args.indexOf('-WindowStyle') >= 0 && wspawn.args.indexOf('Hidden') >= 0, '引导 PowerShell 无配置且隐藏窗口');
  eq(wspawn.args[wspawn.args.length - 2], '-Command', '引导器用 -Command 启动独立进程');
  const bootCmd = String(wspawn.args[wspawn.args.length - 1] || '');
  ok(bootCmd.indexOf('Start-Process') >= 0 && bootCmd.indexOf('$env:ZXT_SWAP_SCRIPT') >= 0 && bootCmd.indexOf("'-File'") >= 0, 'Start-Process 启动独立隐藏 PowerShell 执行脚本');
  eq(wspawn.opts.detached, false, '引导器不能 detached（detached 会让 powershell.exe 不执行脚本）');
  eq(wspawn.opts.windowsHide, true, 'windowsHide');
  eq(wunref, true, 'Windows 助手 unref');
  ok(fs.existsSync(w1.script) && fs.readFileSync(w1.script, 'utf8').indexOf(b64(winTarget)) >= 0, 'ps1 落盘且内容正确');
  eq(w1.readyFile, w1.script + '.ready', 'ready 握手文件跟随脚本路径');
  eq(wspawn.opts.env.ZXT_SWAP_SCRIPT, w1.script, '环境变量传实际脚本路径（避免路径拼进命令行）');
  eq(wspawn.opts.env.ZXT_SWAP_READY, w1.readyFile, '环境变量传 ready 握手文件路径');

  let nspawn = null;
  U.spawnWindowsSwap({ kind: 'nsis', installer: winInst, pid: 77, tmpDir: pdir, spawnImpl: (cmd, args, opts) => { nspawn = { args, opts }; return { unref() { } }; } });
  ok(path.basename(nspawn.opts.env.ZXT_SWAP_SCRIPT).indexOf('zxt-win-swap-77-') === 0, 'NSIS 助手脚本命名带 PID');

  for (const [name, o, re] of [
    ['未知类型', { kind: 'x', pid: 1, tmpDir: pdir }, /未知的 Windows 更新方式/],
    ['缺 pid', { kind: 'nsis', installer: winInst, tmpDir: pdir }, /缺少当前进程号/],
    ['便携缺 target', { kind: 'portable', newFile: winNew, pid: 1, tmpDir: pdir }, /缺少便携版替换路径/],
    ['NSIS 缺安装包', { kind: 'nsis', pid: 1, tmpDir: pdir }, /缺少安装包路径/]
  ]) {
    let threw = false; try { U.spawnWindowsSwap(o); } catch (e) { threw = re.test(e.message); }
    ok(threw, 'spawnWindowsSwap ' + name + ' 抛错');
  }

  /* 8. 助手就绪握手：父进程必须等 readyFile 出现才能退出 */
  const noReady = await U.waitForHelperReady({ readyFile: path.join(pdir, 'never.ready') }, 120);
  ok(noReady === false, 'readyFile 一直不出现时超时返回 false');
  const yesReadyFile = path.join(pdir, 'yes.ready');
  fs.writeFileSync(yesReadyFile, 'ready');
  const yesReady = await U.waitForHelperReady({ readyFile: yesReadyFile }, 500);
  ok(yesReady === true, 'readyFile 出现后返回 true');
  const noNeed = await U.waitForHelperReady({ script: w1.script }, 100);
  ok(noNeed === true, '没有 readyFile 的助手直接视为就绪');

  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { }
  console.log(`桌面端自动更新模块测试全部通过（${n} 项断言）`);
}

main().catch(e => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { } console.error(e && e.stack || e); process.exit(1); });