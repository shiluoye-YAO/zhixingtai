/* 知行台桌面版：app/ 网页层完整性清单（纯 Node，可单测）
 * 构建前由 tools/gen-app-integrity.js 生成 desktop/app-integrity.json（随 app.asar 一起打包）；
 * 打包态启动时主进程重新计算并比对，被改动 / 缺失 / 多出文件都拒绝启动。
 * 唯一例外：app/js/keys.local.js 是用户自己的 API Key 文件，永远不参与校验。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALGORITHM = 'sha256';
const VERSION = 1;
const IGNORED = new Set(['js/keys.local.js']);

function sha256(buf) {
  return crypto.createHash(ALGORITHM).update(buf).digest('hex');
}

function isIgnored(rel) {
  return IGNORED.has(String(rel || '').replace(/\\/g, '/').replace(/^\.\//, ''));
}

/** 递归列出 appDir 下所有参与校验的文件（相对路径，正斜杠，按 UTF-16 码元排序，与 C# 侧 Ordinal 排序一致） */
function listAppFiles(appDir) {
  const out = [];
  function walk(dir, relDir) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of ents) {
      const rel = relDir ? relDir + '/' + ent.name : ent.name;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, rel);
      else if (ent.isFile()) { if (!isIgnored(rel)) out.push(rel); }
    }
  }
  walk(appDir, '');
  out.sort();
  return out;
}

/** 统一换行为 LF（CRLF → LF），避免 Windows / Linux 检出差异导致同一份源码摘要不同 */
function normalizeLineEndings(buf) {
  const out = Buffer.allocUnsafe(buf.length);
  let j = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0d && i + 1 < buf.length && buf[i + 1] === 0x0a) continue;
    out[j++] = buf[i];
  }
  return out.subarray(0, j);
}

function hashFile(full) {
  return sha256(normalizeLineEndings(fs.readFileSync(full)));
}

/** 生成清单：root = sha256(按序拼接 "相对路径\0文件sha256\n")；files 为每文件摘要，便于定位被改文件 */
function buildManifest(appDir) {
  const rels = listAppFiles(appDir);
  const files = {};
  let canonical = '';
  for (const rel of rels) {
    const h = hashFile(path.join(appDir, rel));
    files[rel] = h;
    canonical += rel + '\0' + h + '\n';
  }
  return { version: VERSION, algorithm: ALGORITHM, count: rels.length, root: sha256(Buffer.from(canonical, 'utf8')), files };
}

/** 校验 appDir 与清单是否一致；忽略 keys.local.js；返回 { ok, reason, root, changed, missing, added } */
function verifyAppDir(appDir, manifest) {
  const fail = (reason, root) => ({ ok: false, reason: reason || '校验失败', root: root || '' });
  if (!manifest || typeof manifest !== 'object') return fail('缺少完整性清单');
  if (manifest.version !== VERSION || manifest.algorithm !== ALGORITHM) return fail('完整性清单版本或算法不支持');
  if (typeof manifest.root !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.root)) return fail('完整性清单格式错误');
  if (!fs.existsSync(appDir)) return fail('找不到 app 目录');
  let cur;
  try { cur = buildManifest(appDir); } catch (e) { return fail('读取应用文件失败：' + String(e && e.message || e)); }
  if (cur.root === manifest.root) return { ok: true, reason: '', root: cur.root, changed: [], missing: [], added: [] };
  const oldFiles = (manifest.files && typeof manifest.files === 'object') ? manifest.files : {};
  const changed = [], missing = [], added = [];
  for (const rel of Object.keys(cur.files)) {
    if (!Object.prototype.hasOwnProperty.call(oldFiles, rel)) added.push(rel);
    else if (oldFiles[rel] !== cur.files[rel]) changed.push(rel);
  }
  for (const rel of Object.keys(oldFiles)) if (!Object.prototype.hasOwnProperty.call(cur.files, rel)) missing.push(rel);
  const parts = [];
  if (changed.length) parts.push('被修改 ' + changed.length + ' 个');
  if (missing.length) parts.push('缺失 ' + missing.length + ' 个');
  if (added.length) parts.push('多出 ' + added.length + ' 个');
  return { ok: false, reason: '应用文件与发行清单不一致（' + (parts.join('、') || '摘要不符') + '）', root: cur.root, changed, missing, added };
}

module.exports = { ALGORITHM, VERSION, IGNORED, isIgnored, normalizeLineEndings, listAppFiles, buildManifest, verifyAppDir };