#!/usr/bin/env node
/* 生成 app/ 网页层完整性清单：
 *   node tools/gen-app-integrity.js                 → 同时写 desktop/app-integrity.json 与 shell/AppIntegrity.g.cs
 *   node tools/gen-app-integrity.js --json <路径>   → 只写 JSON 清单（Electron 打包前）
 *   node tools/gen-app-integrity.js --cs <路径>     → 只写 C# 常量（C# 外壳编译前）
 * 清单排除 app/js/keys.local.js（用户自己的 API Key 文件）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const integrity = require('../desktop/integrity');

const root = path.resolve(__dirname, '..');
const appDir = path.join(root, 'app');
const args = process.argv.slice(2);
let jsonPath = '';
let csPath = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--json' && args[i + 1]) { jsonPath = path.resolve(process.cwd(), args[++i]); }
  else if (args[i] === '--cs' && args[i + 1]) { csPath = path.resolve(process.cwd(), args[++i]); }
}
if (!jsonPath && !csPath) {
  jsonPath = path.join(root, 'desktop', 'app-integrity.json');
  csPath = path.join(root, 'shell', 'AppIntegrity.g.cs');
}

const manifest = integrity.buildManifest(appDir);
if (!manifest.count || manifest.count < 10) {
  console.error('[gen-app-integrity] app 目录文件数异常：' + manifest.count);
  process.exit(1);
}
if (jsonPath) {
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  fs.writeFileSync(jsonPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('[gen-app-integrity] JSON：' + path.relative(root, jsonPath) + '（' + manifest.count + ' 个文件，root ' + manifest.root.slice(0, 12) + '…）');
}
if (csPath) {
  const cs = [
    '// 自动生成，请勿手改：node tools/gen-app-integrity.js --cs',
    'namespace Zhixingtai;',
    '',
    'internal static class AppIntegrityManifest',
    '{',
    '\tpublic const string ExpectedRoot = "' + manifest.root + '";',
    '',
    '\tpublic const int FileCount = ' + manifest.count + ';',
    '}',
    ''
  ].join('\n');
  fs.mkdirSync(path.dirname(csPath), { recursive: true });
  fs.writeFileSync(csPath, cs, 'utf8');
  console.log('[gen-app-integrity] C#：' + path.relative(root, csPath) + '（' + manifest.count + ' 个文件）');
}