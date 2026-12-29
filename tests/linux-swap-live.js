/* v5.97 Linux tar.gz 自动更新替换助手真机测试（只在 Linux 上跑；由 CI 的 Linux job 与本地 Linux 验证执行）：
   node tests/linux-swap-live.js
   用假应用目录 + 真 tar.gz 调用 buildLinuxDirSwapScript，验证：
   1) 成功路径：等待 PID → tar 解压 → 备份旧目录 → 原子替换 → 清理 tar/工作目录/备份/脚本/ready；
   2) 坏 tar：不改动旧目录、清理临时文件、写 FAILED 日志；
   3) 缺关键文件的 tar：不改动旧目录、失败回滚；
   4) 助手脚本 bash -n 语法检查。 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const U = require('../desktop/updater');

if (process.platform !== 'linux') {
  console.log('SKIP 仅 Linux 运行（当前 ' + process.platform + '）');
  process.exit(0);
}

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-linux-swap-live-'));
const appParent = path.join(root, "My Apps'o");
const targetDir = path.join(appParent, 'Zhixingtai');

function makeApp(dir, marker) {
  fs.mkdirSync(path.join(dir, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'zhixingtai'), '#!/bin/sh\necho ' + marker + '\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'resources', 'app.asar'), 'asar-' + marker);
  fs.writeFileSync(path.join(dir, 'marker.txt'), marker);
}
function makeTar(contentsDir, tarPath, entries) {
  const r = spawnSync('tar', ['-czf', tarPath, '-C', contentsDir].concat(entries), { encoding: 'utf8' });
  eq(r.status, 0, 'tar 打测试包成功：' + (r.stderr || ''));
}
function runHelper(script, logFile) {
  const r = spawnSync('/bin/bash', [script], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), log: fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '' };
}

try {
  fs.mkdirSync(appParent, { recursive: true });
  makeApp(targetDir, 'OLD');

  /* --- 1. 成功路径：压缩包带顶层目录（electron-builder 真实布局） --- */
  const stage = path.join(root, 'stage');
  const bundleName = 'Zhixingtai-5.97.0-linux-x64';
  const newApp = path.join(stage, bundleName);
  makeApp(newApp, 'NEW');
  const tarPath = path.join(root, bundleName + '.tar.gz');
  makeTar(stage, tarPath, [bundleName]);
  const readyFile = path.join(root, 'swap.ready');
  const logFile = path.join(root, 'linux-update.log');
  const workDir = path.join(appParent, '.zxt-linux-update-live-success');
  const script = path.join(root, 'swap-success.sh');
  fs.writeFileSync(script, U.buildLinuxDirSwapScript({ targetDir, tarFile: tarPath, pid: 999999, readyFile, workDir, logFile, openApp: false }), { mode: 0o700 });
  const r1 = runHelper(script, logFile);
  eq(r1.code, 0, '成功路径助手退出码 0：' + r1.out);
  eq(fs.readFileSync(path.join(targetDir, 'marker.txt'), 'utf8'), 'NEW', '目标目录已替换为新内容');
  eq(fs.readFileSync(path.join(targetDir, 'resources', 'app.asar'), 'utf8'), 'asar-NEW', 'resources/app.asar 来自新版');
  ok((fs.statSync(path.join(targetDir, 'zhixingtai')).mode & 0o111) !== 0, '可执行权限保留');
  ok(!fs.existsSync(targetDir + '.zxt-old'), '成功后删除旧版备份');
  ok(!fs.existsSync(tarPath), '成功后删除 tar.gz');
  ok(!fs.existsSync(workDir), '成功后删除工作目录');
  ok(!fs.existsSync(script), '成功后助手删除自身脚本');
  ok(!fs.existsSync(readyFile), '成功后删除 ready 握手文件');
  ok(r1.log.includes('updated'), '日志记录 updated');

  /* --- 2. 失败路径：坏 tar 不改动旧目录 --- */
  fs.rmSync(targetDir, { recursive: true, force: true });
  makeApp(targetDir, 'OLD2');
  const badTar = path.join(root, 'Zhixingtai-5.98.0-linux-x64.tar.gz');
  fs.writeFileSync(badTar, 'this is not a tar.gz');
  const ready2 = path.join(root, 'swap2.ready');
  const log2 = path.join(root, 'linux-update-2.log');
  const work2 = path.join(appParent, '.zxt-linux-update-live-fail');
  const script2 = path.join(root, 'swap-fail.sh');
  fs.writeFileSync(script2, U.buildLinuxDirSwapScript({ targetDir, tarFile: badTar, pid: 999999, readyFile: ready2, workDir: work2, logFile: log2, openApp: false }), { mode: 0o700 });
  const r2 = runHelper(script2, log2);
  ok(r2.code !== 0, '坏 tar 失败路径返回非 0');
  eq(fs.readFileSync(path.join(targetDir, 'marker.txt'), 'utf8'), 'OLD2', '失败后旧目录保持原样');
  ok(!fs.existsSync(targetDir + '.zxt-old'), '失败后不留下备份');
  ok(!fs.existsSync(badTar), '失败后清理坏 tar');
  ok(!fs.existsSync(work2), '失败后清理工作目录');
  ok(!fs.existsSync(script2), '失败后助手删除自身脚本');
  ok(!fs.existsSync(ready2), '失败后删除 ready 握手文件');
  ok(r2.log.includes('FAILED'), '日志记录 FAILED');

  /* --- 3. 缺少 resources/app.asar 的 tar：校验失败并保持旧目录 --- */
  fs.rmSync(targetDir, { recursive: true, force: true });
  makeApp(targetDir, 'OLD3');
  const partialStage = path.join(stage, 'partial');
  const partialBundle = path.join(partialStage, 'Zhixingtai-5.98.0-linux-x64');
  fs.mkdirSync(partialBundle, { recursive: true });
  fs.writeFileSync(path.join(partialBundle, 'zhixingtai'), '#!/bin/sh\necho BAD\n', { mode: 0o755 });
  const partialTar = path.join(root, 'partial.tar.gz');
  makeTar(partialStage, partialTar, ['Zhixingtai-5.98.0-linux-x64']);
  const ready3 = path.join(root, 'swap3.ready');
  const log3 = path.join(root, 'linux-update-3.log');
  const work3 = path.join(appParent, '.zxt-linux-update-live-partial');
  const script3 = path.join(root, 'swap-partial.sh');
  fs.writeFileSync(script3, U.buildLinuxDirSwapScript({ targetDir, tarFile: partialTar, pid: 999999, readyFile: ready3, workDir: work3, logFile: log3, openApp: false }), { mode: 0o700 });
  const r3 = runHelper(script3, log3);
  ok(r3.code !== 0, '缺关键文件的 tar 返回非 0');
  eq(fs.readFileSync(path.join(targetDir, 'marker.txt'), 'utf8'), 'OLD3', '校验失败后旧目录保持原样');
  ok(!fs.existsSync(targetDir + '.zxt-old'), '校验失败后不留下备份');
  ok(!fs.existsSync(partialTar), '校验失败后清理 tar');
  ok(!fs.existsSync(work3), '校验失败后清理工作目录');
  ok(r3.log.includes('缺少'), '日志记录缺少关键文件');

  /* --- 4. 助手脚本语法检查（bash -n） --- */
  const chk = path.join(root, 'syntax.sh');
  fs.writeFileSync(chk, U.buildLinuxDirSwapScript({ targetDir, tarFile: partialTar, pid: 1, readyFile: 'r', workDir: 'w', logFile: 'l' }));
  const syn = spawnSync('/bin/bash', ['-n', chk], { encoding: 'utf8' });
  eq(syn.status, 0, 'bash -n 语法通过：' + syn.stderr);

  console.log('PASS ' + n + ' 项（Linux tar.gz 更新替换助手真机测试）');
} catch (e) {
  console.error(e && e.stack || e);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { }
}