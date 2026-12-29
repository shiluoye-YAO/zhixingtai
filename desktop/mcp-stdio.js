#!/usr/bin/env node
/* 知行台跨平台桌面版 —— MCP stdio 桥
 * 给只支持命令启动的 MCP 客户端（Claude Desktop 等）用：
 *   node desktop/mcp-stdio.js
 * 每行一条 JSON-RPC，转发到桌面版本机服务 http://127.0.0.1:<port>/mcp?t=<token>。
 * 需要知行台桌面版正在运行（主窗口打开），令牌从数据目录 mcp-url.txt 读取。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const readline = require('readline');

function resolveDataDir() {
  const i = process.argv.indexOf('--data-dir');
  if (i > 0 && process.argv[i + 1]) return path.resolve(process.argv[i + 1]);
  if (process.env.ZXT_DATA_DIR) return path.resolve(process.env.ZXT_DATA_DIR);
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Zhixingtai');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Zhixingtai');
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'Zhixingtai');
}

const dataDir = resolveDataDir();

function target() {
  try {
    const u = new URL(fs.readFileSync(path.join(dataDir, 'mcp-url.txt'), 'utf8').trim());
    return { host: u.hostname, port: Number(u.port) || 80, path: u.pathname + u.search };
  } catch (_) { return null; }
}

function post(body) {
  return new Promise((resolve, reject) => {
    const t = target();
    if (!t) { reject(new Error('找不到 mcp-url.txt：先启动一次知行台桌面版（数据目录 ' + dataDir + '）')); return; }
    const req = http.request({ host: t.host, port: t.port, path: t.path, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (e) => reject(new Error('连不上知行台本机服务（' + e.message + '）：先打开知行台桌面版')));
    req.setTimeout(60000, () => { try { req.destroy(new Error('请求超时')); } catch (_) { } });
    req.end(body);
  });
}

function out(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let chain = Promise.resolve();
rl.on('line', (line) => {
  const text = String(line || '').trim();
  if (!text) return;
  chain = chain.then(async () => {
    let msg;
    try { msg = JSON.parse(text); } catch (_) { out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON 解析失败' } }); return; }
    if (!msg || typeof msg !== 'object') { out({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }); return; }
    try {
      const r = await post(text);
      if (r.status === 202) return; /* 通知没有响应 */
      if (r.text && r.text.trim()) {
        try { const j = JSON.parse(r.text); out(j); }
        catch (_) { if (msg.id != null) out({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: '服务返回了非 JSON 内容（HTTP ' + r.status + '）' } }); }
      } else if (msg.id != null) {
        out({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: '服务没有返回内容（HTTP ' + r.status + '）' } });
      }
    } catch (e) {
      if (msg.id != null) out({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(e && e.message || e) } });
    }
  });
});
rl.on('close', () => { chain.then(() => process.exit(0)); });
process.on('SIGINT', () => process.exit(0));