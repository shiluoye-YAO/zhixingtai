/* v5.97 Linux tar.gz 解压版自动更新模块测试：node tests/linux-updater.test.js
   覆盖 Linux 解压版形态识别、tar.gz 资产挑选、应用目录反推、bash 替换助手脚本生成（含单引号路径转义）、
   spawnLinuxDirSwap 启动参数（桩替换 spawn）。真实 tar 解压/替换/回滚在 Linux CI 的 tests/linux-swap-live.js 里跑。 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const U = require('../desktop/updater');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-linux-upd-test-'));

function main() {
  /* 1. 运行形态与路径反推 */
  eq(U.detectUpdateMode('linux', { APPIMAGE: '/opt/Zhixingtai.AppImage' }, true), 'appimage', 'Linux AppImage 仍识别为 appimage');
  eq(U.detectUpdateMode('linux', {}, true), 'linuxdir', 'Linux 打包版无 APPIMAGE 识别为 linuxdir');
  eq(U.detectUpdateMode('linux', {}, false), 'unsupported', 'Linux 开发模式不支持');
  eq(U.resolveLinuxDir('/home/me/Zhixingtai/zhixingtai'), '/home/me/Zhixingtai', '反推常见 Linux 解压目录');
  eq(U.resolveLinuxDir('/home/me/My Apps/zhixingtai'), '/home/me/My Apps', '带空格的路径也能反推');
  eq(U.resolveLinuxDir('C:\\Apps\\Zhixingtai\\zhixingtai'), 'C:/Apps/Zhixingtai', '反斜杠路径转正斜杠后反推');
  eq(U.resolveLinuxDir('/zhixingtai'), '', '根目录下的裸可执行文件返回空');
  eq(U.resolveLinuxDir(''), '', '空路径返回空');
  eq(U.resolveLinuxDir(null), '', 'null 安全');
  eq(U.isWritableDir(os.tmpdir()), true, '临时目录可写');
  eq(U.isWritableDir(path.join(tmpRoot, 'missing-dir')), false, '不存在的目录不可写');

  /* 2. 资产挑选 */
  const H = 'c'.repeat(64);
  const assets = [
    { name: 'Zhixingtai-5.95.0-linux-x64.tar.gz', size: 121, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-linux-x64.tar.gz', size: 122, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-linux-arm64.tar.gz', size: 123, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-linux-x86_64.AppImage', size: 128, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-linux-aarch64.AppImage', size: 129, digest: 'sha256:' + H },
    { name: 'Zhixingtai-5.96.0-mac-arm64.zip', size: 119, digest: 'sha256:' + H },
    { name: 'zhixingtai-5.96-win-x64.zip', size: 5, digest: 'sha256:' + H }
  ];
  const pick = (platform, arch, mode, latest) => U.pickAsset(assets, { platform, arch, mode, latest });
  ok(U.assetEligible('Zhixingtai-5.96.0-linux-x64.tar.gz', 'linux', 'x64', 'linuxdir'), 'Linux x64 tar.gz 可用于 linuxdir');
  ok(U.assetEligible('Zhixingtai-5.96.0-linux-arm64.tar.gz', 'linux', 'arm64', 'linuxdir'), 'Linux arm64 tar.gz 可用（为未来架构留匹配）');
  ok(!U.assetEligible('Zhixingtai-5.96.0-linux-x86_64.AppImage', 'linux', 'x64', 'linuxdir'), 'AppImage 不用于 linuxdir');
  ok(!U.assetEligible('Zhixingtai-5.96.0-linux-x64.tar.gz', 'linux', 'arm64', 'linuxdir'), 'linuxdir 错架构不选');
  ok(!U.assetEligible('Zhixingtai-5.96.0-linux-x64.tar.gz', 'linux', 'x64', 'unsupported'), '非 linuxdir 模式不选 tar.gz');
  ok(!U.assetEligible('Zhixingtai-5.96.0-mac-arm64.zip', 'linux', 'x64', 'linuxdir'), 'macOS 包不选');
  ok(!U.assetEligible('zhixingtai-5.96-win-x64.zip', 'linux', 'x64', 'linuxdir'), 'Windows zip 不选');
  ok(!U.assetEligible('../Zhixingtai-5.96.0-linux-x64.tar.gz', 'linux', 'x64', 'linuxdir'), '带路径前缀的资产名不通过');
  ok(!U.assetEligible('Zhixingtai-5.96.0-linux-x64.tar.gz ', 'linux', 'x64', 'linuxdir'), '带尾空格的资产名不通过');
  eq((pick('linux', 'x64', 'linuxdir', '5.96') || {}).name, 'Zhixingtai-5.96.0-linux-x64.tar.gz', 'x64 选最新版本 tar.gz');
  eq((pick('linux', 'x64', 'linuxdir', '5.95') || {}).name, 'Zhixingtai-5.95.0-linux-x64.tar.gz', 'latest=5.95 选 5.95 tar.gz');
  eq((pick('linux', 'arm64', 'linuxdir', '5.96') || {}).name, 'Zhixingtai-5.96.0-linux-arm64.tar.gz', 'arm64 选 arm64 tar.gz');
  eq(pick('linux', 'ia32', 'linuxdir', '5.96'), null, '不支持的 Linux 架构返回 null');
  eq(pick('linux', 'x64', 'unsupported', '5.96'), null, 'linuxdir 非 linuxdir 模式返回 null');
  eq((pick('linux', 'x64', 'appimage', '5.96') || {}).name, 'Zhixingtai-5.96.0-linux-x86_64.AppImage', 'appimage 仍选 AppImage');

  /* 3. 替换助手脚本内容 */
  const target = "/home/o'neil/My Apps/Zhixingtai";
  const opts = {
    targetDir: target,
    tarFile: '/tmp/z/Zhixingtai-5.96.0-linux-x64.tar.gz',
    pid: 4321,
    readyFile: '/tmp/z/swap.ready',
    workDir: "/home/o'neil/My Apps/.zxt-linux-update-x",
    logFile: '/tmp/z/linux-update.log'
  };
  const s = U.buildLinuxDirSwapScript(opts);
  ok(s.startsWith('#!/bin/bash\n'), '脚本带 bash shebang');
  ok(s.includes("TARGET='/home/o'\\''neil/My Apps/Zhixingtai'"), '目标路径单引号正确转义');
  ok(s.includes("BACKUP='/home/o'\\''neil/My Apps/Zhixingtai.zxt-old'"), '备份路径基于目标目录');
  ok(s.includes('WAIT_PID=4321'), '等待 PID 写入脚本');
  ok(s.includes('while kill -0 "$WAIT_PID"'), '等待旧进程退出');
  ok(s.includes('if [ -n "$READY" ]; then : > "$READY"'), '开头写 ready 握手文件');
  ok(s.includes('ARGS=("$@")'), '保存原始启动参数');
  ok(s.includes('tar -xzf "$TAR" -C "$WORK"'), 'tar -xzf 解压到工作目录');
  ok(s.includes('NEW="$WORK"') && s.includes('"$d/zhixingtai"') && s.includes('"$d/resources/app.asar"'), '兼容根目录直出与压缩包顶层目录两种布局');
  ok(s.includes('if [ ! -x "$NEW/zhixingtai" ] || [ ! -f "$NEW/resources/app.asar" ]'), '解压后校验可执行文件与 app.asar');
  ok(s.includes('mv "$TARGET" "$BACKUP"'), '先把旧目录移到备份');
  ok(s.includes('mv "$NEW" "$TARGET"'), '再把识别出的新版本目录原子移到目标位置');
  ok(s.includes('if [ -d "$BACKUP" ]; then'), '失败时从备份回滚');
  ok(s.includes('if ! kill -0 "$WAIT_PID" 2>/dev/null; then open_target; fi'), '失败且旧进程已退出时重新打开旧版');
  ok(s.includes('exec "$1" "${@:2}"'), '重启前关闭 3..1023 继承 fd 再 exec 新版本');
  ok(s.includes('rm -rf "$BACKUP" "$WORK" "$TAR"'), '成功后清理备份、工作目录与 tar 包');
  ok(s.includes('OPEN_APP=1'), '默认开启重启');
  const s2 = U.buildLinuxDirSwapScript(Object.assign({}, opts, { openApp: false }));
  ok(s2.includes('OPEN_APP=0'), '测试模式可关闭重启');
  ok(!s.includes('ZXT_TARGET='), '路径不依赖可被伪造的环境变量');

  /* 4. spawnLinuxDirSwap（桩 spawn） */
  const apps = path.join(tmpRoot, 'Apps');
  const fakeApp = path.join(apps, 'Zhixingtai');
  fs.mkdirSync(path.join(fakeApp, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(fakeApp, 'zhixingtai'), '#!/bin/sh\necho OLD\n', { mode: 0o755 });
  fs.writeFileSync(path.join(fakeApp, 'resources', 'app.asar'), 'asar');
  const fakeTar = path.join(tmpRoot, 'Zhixingtai-5.96.0-linux-x64.tar.gz');
  fs.writeFileSync(fakeTar, 'tar');
  let spawned = null;
  const child = { unrefCalled: false, unref() { this.unrefCalled = true; } };
  const spawnImpl = (cmd, args, options) => { spawned = { cmd, args, options }; return child; };
  const helper = U.spawnLinuxDirSwap({
    targetDir: fakeApp, tarFile: fakeTar, pid: 4242,
    args: ['--no-sandbox', 'a b'],
    tmpDir: path.join(tmpRoot, 'helpers'), logFile: path.join(tmpRoot, 'linux.log'), spawnImpl
  });
  ok(spawned !== null, '调用了 spawn');
  eq(spawned.cmd, '/bin/bash', '用 /bin/bash 执行助手');
  eq(spawned.args[0], helper.script, '第一个参数是脚本绝对路径');
  eq(spawned.args[1], '--no-sandbox', '原始参数按顺序传给助手');
  eq(spawned.args[2], 'a b', '带空格的参数保持为一个参数');
  eq(spawned.options.detached, true, '助手脱离父进程');
  eq(spawned.options.stdio, 'ignore', '不继承标准输入输出');
  ok(child.unrefCalled, '调用 unref 让主进程可退出');
  ok(fs.existsSync(helper.script), '脚本文件已写入');
  ok(path.dirname(helper.workDir) === apps, '解压工作目录与目标目录同父目录（确保同盘 mv）');
  ok(path.basename(helper.workDir).startsWith('.zxt-linux-update-'), '解压工作目录是隐藏目录');
  eq(path.basename(helper.readyFile), path.basename(helper.script) + '.ready', 'ready 文件与脚本同名');
  ok(helper.body.includes('4242'), '脚本包含当前 PID');
  ok(helper.body.includes(path.basename(fakeApp)), '脚本包含目标目录名');
  eq(helper.args.length, 2, '返回的 args 与传入一致');
  ok(!fs.existsSync(helper.readyFile), '未执行前不会伪造 ready');
  assert.throws(() => U.spawnLinuxDirSwap({ tarFile: fakeTar, pid: 1, tmpDir: tmpRoot, spawnImpl }), /缺少 Linux 应用目录路径/);
  n++;
  assert.throws(() => U.spawnLinuxDirSwap({ targetDir: fakeApp, pid: 1, tmpDir: tmpRoot, spawnImpl }), /缺少 Linux 更新压缩包路径/);
  n++;
  assert.throws(() => U.spawnLinuxDirSwap({ targetDir: fakeApp, tarFile: fakeTar, tmpDir: tmpRoot, spawnImpl }), /缺少当前进程号/);
  n++;
  assert.throws(() => U.spawnLinuxDirSwap({ targetDir: path.join(tmpRoot, 'no-such-app'), tarFile: fakeTar, pid: 1, tmpDir: tmpRoot, spawnImpl }), /Linux 应用目录不存在/);
  n++;
  assert.throws(() => U.spawnLinuxDirSwap({ targetDir: path.parse(tmpRoot).root, tarFile: fakeTar, pid: 1, tmpDir: tmpRoot, spawnImpl }), /Linux 应用目录路径无效/);
  n++;
}

(async () => {
  main();
  await new Promise(r => setTimeout(r, 220));
  /* waitForHelperReady 超时返回 false（桩 spawn 没执行脚本，ready 文件不存在） */
  const apps = path.join(tmpRoot, 'Apps');
  const helper3 = U.spawnLinuxDirSwap({
    targetDir: path.join(apps, 'Zhixingtai'),
    tarFile: path.join(tmpRoot, 'Zhixingtai-5.96.0-linux-x64.tar.gz'),
    pid: 4244, tmpDir: path.join(tmpRoot, 'helpers'),
    spawnImpl: () => ({ unref() { } })
  });
  const notReady = await U.waitForHelperReady(helper3, 80);
  eq(notReady, false, '助手里程碑超时返回 false');
  fs.writeFileSync(helper3.readyFile, 'ready');
  const ready = await U.waitForHelperReady(helper3, 80);
  eq(ready, true, 'ready 文件出现后返回 true');
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log('PASS ' + n + ' 项（Linux 解压版自动更新模块）');
})().catch((e) => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { } console.error(e && e.stack || e); process.exit(1); });