/* v5.96 macOS 更新替换助手真机测试（只在 macOS 上跑；由 CI 的 macOS job 执行）：
   node tests/mac-swap-live.js
   用假 .app + 真 ditto 压缩包调用 buildMacSwapScript，验证：
   1) 成功路径：等待 PID → ditto 解压 → 替换 .app → 去隔离(允许失败) → 清理 zip/work/备份/脚本/ready；
   2) 失败路径：坏 zip 不改动旧 .app、清理 work/zip/脚本/ready、写 FAILED 日志。 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const U = require('../desktop/updater');

if (process.platform !== 'darwin') {
  console.log('SKIP 仅 macOS 运行（当前 ' + process.platform + '）');
  process.exit(0);
}

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-mac-swap-live-'));
const appParent = path.join(root, "My Apps'o");
const targetApp = path.join(appParent, 'Zhixingtai.app');

function makeApp(dir, marker) {
  fs.mkdirSync(path.join(dir, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Contents', 'MacOS', 'Zhixingtai'), '#!/bin/sh\necho ' + marker + '\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'), '<plist><string>' + marker + '</string></plist>');
  fs.writeFileSync(path.join(dir, 'marker.txt'), marker);
}
function runHelper(script, logFile, readyFile) {
  const r = spawnSync('/bin/bash', [script], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), log: fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '' };
}

try {
  fs.mkdirSync(appParent, { recursive: true });
  makeApp(targetApp, 'OLD');

  /* --- 1. 成功路径 --- */
  const stage = path.join(root, 'stage');
  const newApp = path.join(stage, 'Zhixingtai.app');
  makeApp(newApp, 'NEW');
  const zipPath = path.join(root, 'Zhixingtai-5.96.0-mac-arm64.zip');
  const dz = spawnSync('ditto', ['-c', '-k', '--keepParent', newApp, zipPath], { cwd: stage, encoding: 'utf8' });
  eq(dz.status, 0, 'ditto 打测试 zip 成功');
  const readyFile = path.join(root, 'swap.ready');
  const logFile = path.join(root, 'mac-update.log');
  const workDir = path.join(appParent, '.zxt-update-live-success');
  const script = path.join(root, 'swap-success.sh');
  fs.writeFileSync(script, U.buildMacSwapScript({ targetApp, zipFile: zipPath, pid: 999999, readyFile, workDir, logFile, verify: false, openApp: false }), { mode: 0o700 });
  const r1 = runHelper(script, logFile, readyFile);
  eq(r1.code, 0, '成功路径助手退出码 0：' + r1.out);
  eq(fs.readFileSync(path.join(targetApp, 'marker.txt'), 'utf8'), 'NEW', '目标 .app 已替换为新内容');
  ok(!fs.existsSync(path.join(targetApp, 'Contents', 'MacOS', 'Zhixingtai')) || fs.readFileSync(path.join(targetApp, 'Contents', 'MacOS', 'Zhixingtai'), 'utf8').includes('NEW'), '可执行文件来自新版');
  ok(!fs.existsSync(targetApp + '.zxt-old'), '成功后删除旧版备份');
  ok(!fs.existsSync(zipPath), '成功后删除 zip');
  ok(!fs.existsSync(workDir), '成功后删除解压目录');
  ok(!fs.existsSync(script), '成功后助手删除自身脚本');
  ok(!fs.existsSync(readyFile), '成功后删除 ready 握手文件');
  ok(r1.log.includes('updated'), '日志记录 updated');

  /* --- 2. 失败路径：坏 zip 不改动旧 .app --- */
  fs.rmSync(targetApp, { recursive: true, force: true });
  makeApp(targetApp, 'OLD2');
  const badZip = path.join(root, 'Zhixingtai-5.97.0-mac-arm64.zip');
  fs.writeFileSync(badZip, 'this is not a zip');
  const ready2 = path.join(root, 'swap2.ready');
  const log2 = path.join(root, 'mac-update-2.log');
  const work2 = path.join(appParent, '.zxt-update-live-fail');
  const script2 = path.join(root, 'swap-fail.sh');
  fs.writeFileSync(script2, U.buildMacSwapScript({ targetApp, zipFile: badZip, pid: 999999, readyFile: ready2, workDir: work2, logFile: log2, verify: false, openApp: false }), { mode: 0o700 });
  const r2 = runHelper(script2, log2, ready2);
  ok(r2.code !== 0, '坏 zip 失败路径返回非 0');
  eq(fs.readFileSync(path.join(targetApp, 'marker.txt'), 'utf8'), 'OLD2', '失败后旧 .app 保持原样');
  ok(!fs.existsSync(targetApp + '.zxt-old'), '失败后不留下备份');
  ok(!fs.existsSync(badZip), '失败后清理坏 zip');
  ok(!fs.existsSync(work2), '失败后清理解压目录');
  ok(!fs.existsSync(script2), '失败后助手删除自身脚本');
  ok(!fs.existsSync(ready2), '失败后删除 ready 握手文件');
  ok(r2.log.includes('FAILED'), '日志记录 FAILED');

  /* --- 3. 助手脚本语法检查（bash -n） --- */
  const chk = path.join(root, 'syntax.sh');
  fs.writeFileSync(chk, U.buildMacSwapScript({ targetApp, zipFile: badZip, pid: 1, readyFile: 'r', workDir: 'w', logFile: 'l' }));
  const syn = spawnSync('/bin/bash', ['-n', chk], { encoding: 'utf8' });
  eq(syn.status, 0, 'bash -n 语法通过：' + syn.stderr);

  console.log('PASS ' + n + ' 项（macOS 更新替换助手真机测试）');
} catch (e) {
  console.error(e && e.stack || e);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { }
}