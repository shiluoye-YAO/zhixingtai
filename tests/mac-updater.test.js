/* v5.96 macOS 自动更新模块测试：node tests/mac-updater.test.js
   覆盖 macOS 运行形态、zip 资产挑选、.app 路径反推、目录可写判断、
   bash 替换助手脚本生成（含单引号路径转义）、spawnMacSwap 启动参数（桩替换 spawn）。
   真实 ditto/替换/回滚在 macOS CI 的 tests/mac-swap-live.js 里跑。 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const U = require('../desktop/updater');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-mac-upd-test-'));

function main() {
  /* 1. 运行形态与路径反推 */
  eq(U.detectUpdateMode('darwin', {}, true), 'macos', 'macOS 打包版识别为 macos');
  eq(U.detectUpdateMode('darwin', { APPIMAGE: '/x' }, true), 'macos', 'macOS 忽略 APPIMAGE 环境变量');
  eq(U.detectUpdateMode('darwin', {}, false), 'unsupported', 'macOS 开发模式不支持');
  eq(U.resolveMacAppBundle('/Applications/Zhixingtai.app/Contents/MacOS/Zhixingtai'), '/Applications/Zhixingtai.app', '反推 /Applications 下的 .app');
  eq(U.resolveMacAppBundle('/Users/me/My Apps/Zhixingtai.app/Contents/MacOS/Zhixingtai'), '/Users/me/My Apps/Zhixingtai.app', '带空格的路径也能反推');
  eq(U.resolveMacAppBundle('C:\\Apps\\Zhixingtai.app\\Contents\\MacOS\\Zhixingtai'), 'C:/Apps/Zhixingtai.app', 'Windows 反斜杠路径转正斜杠后反推');
  eq(U.resolveMacAppBundle('/Users/a.apple/Applications/Zhixingtai.app/Contents/MacOS/Zhixingtai'), '/Users/a.apple/Applications/Zhixingtai.app', '跳过名字里含 .app 的父目录');
  eq(U.resolveMacAppBundle('/Applications/foo.app2/Contents/MacOS/x'), '', '非 .app 目录不误判');
  eq(U.resolveMacAppBundle(''), '', '空路径返回空');
  eq(U.resolveMacAppBundle(null), '', 'null 安全');
  eq(U.isWritableDir(os.tmpdir()), true, '临时目录可写');
  eq(U.isWritableDir(path.join(tmpRoot, 'missing-dir')), false, '不存在的目录不可写');

  /* 2. 资产挑选 */
  const H = 'b'.repeat(64);
  const assets = [
    { name: 'Zhixingtai-5.95.0-mac-arm64.dmg', size: 122, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.95.0-mac-arm64.zip', size: 118, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.95.0-mac-x64.zip', size: 125, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-mac-arm64.zip', size: 119, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-mac-x64.zip', size: 126, digest: 'sha256:' + H },
    { name: 'zhixingtai-5.96-win-x64.zip', size: 5, digest: 'sha256:' + H }
  ];
  const pick = (platform, arch, mode, latest) => U.pickAsset(assets, { platform, arch, mode, latest });
  ok(U.assetEligible('Zhixingtai-5.96.0-mac-arm64.zip', 'darwin', 'arm64', 'macos'), 'macOS arm64 zip 可用');
  ok(U.assetEligible('Zhixingtai-5.96.0-mac-x64.zip', 'darwin', 'x64', 'macos'), 'macOS x64 zip 可用');
  ok(!U.assetEligible('Zhixingtai-5.96.0-mac-arm64.dmg', 'darwin', 'arm64', 'macos'), 'macOS dmg 不用（无法自动替换 .app）');
  ok(!U.assetEligible('Zhixingtai-5.96.0-mac-x64.zip', 'darwin', 'arm64', 'macos'), 'macOS 错架构不选');
  ok(!U.assetEligible('Zhixingtai-5.96.0-mac-arm64.zip', 'darwin', 'arm64', 'unsupported'), '非 macos 模式不选');
  ok(!U.assetEligible('zhixingtai-5.96-win-x64.zip', 'darwin', 'arm64', 'macos'), 'Windows zip 不选');
  ok(!U.assetEligible('../Zhixingtai-5.96.0-mac-arm64.zip', 'darwin', 'arm64', 'macos'), '带路径前缀的资产名不通过');
  ok(!U.assetEligible('Zhixingtai-5.96.0-mac-arm64.zip ', 'darwin', 'arm64', 'macos'), '带尾空格的资产名不通过');
  eq((pick('darwin', 'arm64', 'macos', '5.96') || {}).name, 'Zhixingtai-5.96.0-mac-arm64.zip', 'arm64 选最新版 zip');
  eq((pick('darwin', 'x64', 'macos', '5.96') || {}).name, 'Zhixingtai-5.96.0-mac-x64.zip', 'x64 选最新版 zip');
  eq((pick('darwin', 'arm64', 'macos', '5.95') || {}).name, 'Zhixingtai-5.95.0-mac-arm64.zip', 'latest=5.95 选 5.95 zip');
  eq((pick('darwin', 'arm64', 'macos', '5.94') || {}).name, 'Zhixingtai-5.95.0-mac-arm64.zip', 'latest 无匹配时回退第一个可用资产（既有策略）');
  eq(pick('darwin', 'ia32', 'macos', '5.96'), null, '不支持的 macOS 架构返回 null');
  eq(pick('darwin', 'arm64', 'unsupported', '5.96'), null, 'macOS 非 macos 模式返回 null');

  /* 3. 替换助手脚本内容 */
  const target = "/Users/o'neil/My Apps/Zhixingtai.app";
  const opts = {
    targetApp: target,
    zipFile: '/tmp/z/Zhixingtai-5.96.0-mac-arm64.zip',
    pid: 4321,
    readyFile: '/tmp/z/swap.ready',
    workDir: '/Users/o\'neil/My Apps/.zxt-update-x',
    logFile: '/tmp/z/mac-update.log'
  };
  const s = U.buildMacSwapScript(opts);
  ok(s.startsWith('#!/bin/bash\n'), '脚本带 bash shebang');
  ok(s.includes("TARGET='/Users/o'\\''neil/My Apps/Zhixingtai.app'"), '目标路径单引号正确转义');
  ok(s.includes("BACKUP='/Users/o'\\''neil/My Apps/Zhixingtai.app.zxt-old'"), '备份路径基于目标路径');
  ok(s.includes('WAIT_PID=4321'), '等待 PID 写入脚本');
  ok(s.includes('while kill -0 "$WAIT_PID"'), '等待旧进程退出');
  ok(s.includes('if [ -n "$READY" ]; then : > "$READY"'), '开头写 ready 握手文件');
  ok(s.includes('ditto -x -k "$ZIP" "$WORK"'), '优先 ditto 解压保留签名/权限');
  ok(s.includes('unzip -q "$ZIP" -d "$WORK"'), '无 ditto 时回退 unzip');
  ok(s.includes('/usr/bin/codesign --verify --deep --strict "$NEW"'), '替换前做 codesign 深校验');
  ok(s.includes('mv "$TARGET" "$BACKUP"'), '先把旧 .app 移到备份');
  ok(s.includes('mv "$NEW" "$TARGET"'), '再把新 .app 移入目标位置');
  ok(s.includes('/usr/bin/xattr -dr com.apple.quarantine "$TARGET"'), '替换后去掉隔离属性');
  ok(s.includes('open -n "$1"'), '完成后 open -n 重启新版本');
  ok(s.includes('if [ -d "$BACKUP" ]; then'), '失败时从备份回滚');
  ok(s.includes('if ! kill -0 "$WAIT_PID" 2>/dev/null; then open_target "$TARGET"; fi'), '失败且旧进程已退出时重新打开旧版');
  ok(s.includes('rm -rf "$WORK" "$ZIP" "$BACKUP"'), '成功后清理解压目录、zip 与备份');
  ok(s.includes('VERIFY=1') && s.includes('OPEN_APP=1'), '默认开启签名校验与重启');
  const s2 = U.buildMacSwapScript(Object.assign({}, opts, { verify: false, openApp: false }));
  ok(s2.includes('VERIFY=0') && s2.includes('OPEN_APP=0'), '测试模式可关闭校验与重启');
  ok(!s.includes('ZXT_TARGET='), '路径不依赖可被伪造的环境变量');

  /* 4. spawnMacSwap（桩 spawn） */
  const apps = path.join(tmpRoot, 'Apps');
  fs.mkdirSync(apps, { recursive: true });
  const fakeApp = path.join(apps, 'Zhixingtai.app');
  fs.mkdirSync(path.join(fakeApp, 'Contents', 'MacOS'), { recursive: true });
  const fakeZip = path.join(tmpRoot, 'Zhixingtai-5.96.0-mac-arm64.zip');
  fs.writeFileSync(fakeZip, 'zip');
  let spawned = null;
  const child = { unrefCalled: false, unref() { this.unrefCalled = true; } };
  const spawnImpl = (cmd, args, options) => { spawned = { cmd, args, options }; return child; };
  const helper = U.spawnMacSwap({ targetApp: fakeApp, zipFile: fakeZip, pid: 4242, tmpDir: path.join(tmpRoot, 'helpers'), logFile: path.join(tmpRoot, 'mac.log'), spawnImpl });
  ok(spawned !== null, '调用了 spawn');
  eq(spawned.cmd, '/bin/bash', '用 /bin/bash 执行助手');
  ok(Array.isArray(spawned.args) && spawned.args.length === 1 && spawned.args[0] === helper.script, '参数是脚本绝对路径');
  eq(spawned.options.detached, true, '助手脱离父进程');
  eq(spawned.options.stdio, 'ignore', '不继承标准输入输出');
  ok(child.unrefCalled, '调用 unref 让主进程可退出');
  ok(fs.existsSync(helper.script), '脚本文件已写入');
  ok(path.dirname(helper.workDir) === apps, '解压目录在 .app 同目录（确保同盘 mv 替换）');
  ok(path.basename(helper.workDir).startsWith('.zxt-mac-update-'), '解压目录是隐藏目录');
  eq(path.basename(helper.readyFile), path.basename(helper.script) + '.ready', 'ready 文件与脚本同名');
  ok(helper.body.includes('4242'), '脚本包含当前 PID');
  ok(helper.body.includes(path.basename(fakeApp)), '脚本包含目标 .app 名');
  ok(!fs.existsSync(helper.readyFile), '未执行前不会伪造 ready');
  assert.throws(() => U.spawnMacSwap({ zipFile: fakeZip, pid: 1, tmpDir: tmpRoot, spawnImpl }), /缺少 macOS 应用包路径/);
  n++;
  assert.throws(() => U.spawnMacSwap({ targetApp: fakeApp, pid: 1, tmpDir: tmpRoot, spawnImpl }), /缺少 macOS 更新压缩包路径/);
  n++;
  assert.throws(() => U.spawnMacSwap({ targetApp: fakeApp, zipFile: fakeZip, tmpDir: tmpRoot, spawnImpl }), /缺少当前进程号/);
  n++;
  assert.throws(() => U.spawnMacSwap({ targetApp: path.join(tmpRoot, 'not-an-app'), zipFile: fakeZip, pid: 1, tmpDir: tmpRoot, spawnImpl }), /应用包路径无效/);
  n++;

  /* 5. waitForHelperReady 与 ready 文件在 IIFE 里异步验证 */
}

(async () => {
  main();
  await new Promise(r => setTimeout(r, 220));
  /* waitForHelperReady 超时返回 false（helper2 的脚本没被执行，ready 文件不存在） */
  const helper3 = U.spawnMacSwap({ targetApp: path.join(tmpRoot, 'Apps', 'Zhixingtai.app'), zipFile: path.join(tmpRoot, 'Zhixingtai-5.96.0-mac-arm64.zip'), pid: 4244, tmpDir: path.join(tmpRoot, 'helpers'), logFile: path.join(tmpRoot, 'mac.log'), spawnImpl: () => ({ unref() {} }) });
  const notReady = await U.waitForHelperReady(helper3, 80);
  eq(notReady, false, '助手里程碑超时返回 false');
  fs.writeFileSync(helper3.readyFile, 'ready');
  const ready = await U.waitForHelperReady(helper3, 80);
  eq(ready, true, 'ready 文件出现后返回 true');
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log('PASS ' + n + ' 项（macOS 自动更新模块）');
})().catch((e) => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { } console.error(e && e.stack || e); process.exit(1); });