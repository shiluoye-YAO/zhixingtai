/* 知行台跨平台桌面壳（Linux / macOS / 也可在 Windows 跑）——本机服务
 *
 * 纯 Node 实现，不依赖 Electron，可单测：
 *   - 静态资源 app/（含 v5.92 插件沙箱页 /__plugin/sandbox.html 与同步桥 /__plugin/call）
 *   - /proxy（普通请求 + SSE 流式逐块转发）、/fetch（抓网页）
 *   - /health
 *   - /api/*（35 个 REST 接口，经注入的 bridge 调页面里的 window.ZxtApi.callSync）
 *   - /mcp（JSON-RPC：tools/list、tools/call、resources/*、prompts/*）、/mcp/audit、/mcp/config
 *   - 写接口令牌桶限流（40/s，突发 120）、只读模式、审计日志、本地令牌文件
 *
 * 和 Windows C# 外壳的 LocalServer.cs 保持同协议；OCR / TIFF / 旧版 Office / 解压
 * 在跨平台版里调用系统命令行工具（tesseract / ImageMagick / Python Pillow / sips /
 * textutil / LibreOffice / 7-Zip / tar / unzip），没装工具时返回明确 JSON 提示，
 * 页面会走降级路径或把安装建议直接显示出来。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const os = require('os');
const { spawnSync } = require('child_process');
const { URL, pathToFileURL } = require('url');

const API_VERSION = '5.94';
const MAX_API_BODY = 4194304;
const MAX_PLUGIN_BODY = 524288;
const WRITE_BURST = 120;
const WRITE_PER_SEC = 40;

const ALLOWED_HOSTS = [
  'ark.cn-beijing.volces.com', 'maas-api.cn-huabei-1.xf-yun.com', 'spark-api-open.xf-yun.com', 'open.bigmodel.cn',
  'api.siliconflow.cn', 'api.deepseek.com', 'api.moonshot.cn', 'dashscope.aliyuncs.com', 'api.openai.com',
  'api.anthropic.com', 'generativelanguage.googleapis.com', 'api.mistral.ai', 'openrouter.ai', 'caldav.icloud.com',
  'caldav.google.com', 'apidata.googleusercontent.com', 'dav.jianguoyun.com', 'dav.mail.qq.com', 'caldav.feishu.cn',
  '127.0.0.1', 'localhost'
];

const WRITE_TOOLS = new Set([
  'create_task', 'add_event', 'update_task', 'complete_task', 'add_note', 'check_habit', 'add_money', 'delete_task',
  'delete_event', 'update_note', 'delete_note', 'uncheck_habit', 'update_event', 'create_habit', 'update_habit',
  'delete_habit', 'create_countdown', 'update_countdown', 'delete_countdown', 'batch'
]);

const REST_ROUTES = [
  ['GET', '/api/today', 'get_today', '读取今天的日程、未完成任务、未完成事项、习惯打卡和今天记账'],
  ['GET', '/api/week', 'week_overview', '汇总从今天起 7 天的日程、截止任务和每天投入'],
  ['GET', '/api/stats', 'get_stats', '最近 N 天（days=7–365，默认 30）的完成率、逾期、专注分钟、课程分布、习惯和收支'],
  ['GET', '/api/plan', 'plan_day', '排期建议（horizon 排几天 1–30，max_minutes 每天可用分钟），只计算不写入'],
  ['GET', '/api/tasks', 'list_tasks', '列任务：status=todo|doing|done|all（默认 todo）、course、due_before=YYYY-MM-DD、limit=1–200'],
  ['POST', '/api/tasks', 'create_task', '新建任务（JSON：title 必填，est、due、dueTime、course、priority、prefer、after、repeat、repeatUntil、steps）'],
  ['GET', '/api/tasks/{id}', 'get_task', '按 id 读取一条任务（含步骤、描述、番茄数、创建与完成时间）'],
  ['PATCH', '/api/tasks/{id}', 'update_task', '修改任务，只改传进来的字段（title、due、dueTime、est、priority、course、status、repeat、repeatUntil、desc、links、steps）'],
  ['PUT', '/api/tasks/{id}', 'update_task', '同 PATCH：修改任务，只改传进来的字段'],
  ['POST', '/api/tasks/{id}/complete', 'complete_task', '把任务标记完成；重复任务自动生成下一条并清掉今天及以后的自动排期'],
  ['DELETE', '/api/tasks/{id}', 'delete_task', '删除任务（移进回收站，可恢复）'],
  ['GET', '/api/events', 'list_events', '按日期段列日程：from、to（YYYY-MM-DD，默认今天起 7 天，最多 61 天），重复日程逐日展开'],
  ['POST', '/api/events', 'add_event', '新建日程（JSON：title 必填，date 默认今天，start/end HH:MM，place、type、note）'],
  ['DELETE', '/api/events/{id}', 'delete_event', '删除日程（移进回收站，可恢复）'],
  ['GET', '/api/notes', 'list_notes', '列事项：include_done=true 带上已完成、limit=1–200'],
  ['POST', '/api/notes', 'add_note', '记一条事项（JSON：title 必填，content、due、priority）'],
  ['PATCH', '/api/notes/{id}', 'update_note', '修改事项，只改传进来的字段（title、content、due、priority、pinned、done、tags）'],
  ['DELETE', '/api/notes/{id}', 'delete_note', '删除事项（移进回收站，可恢复）'],
  ['GET', '/api/habits', 'list_habits', '列习惯、今天是否打卡和连续天数'],
  ['POST', '/api/habits/{id}/check', 'check_habit', '给习惯打卡（JSON 可选：date=YYYY-MM-DD，默认今天）'],
  ['POST', '/api/habits/{id}/uncheck', 'uncheck_habit', '取消某个习惯某天的打卡（默认今天）'],
  ['GET', '/api/money', 'money_month', '某月收支：month=YYYY-MM（默认本月），返回合计、分类汇总和明细'],
  ['POST', '/api/money', 'add_money', '记一笔收支（JSON：amount 必填且大于 0，type=out|in，category、note、date）'],
  ['GET', '/api/countdowns', 'list_countdowns', '列倒数日（含下一次日期与剩余天数）'],
  ['GET', '/api/search', 'search', '按关键词搜索：q（或 query）必填，scope=all|task|note|event，limit=1–100'],
  ['PATCH', '/api/events/{id}', 'update_event', '修改日程，只改传进来的字段（title、date、start、end、place、type、note）'],
  ['POST', '/api/habits', 'create_habit', '新建习惯（JSON：name 必填，icon、target=1–7、remind=HH:MM）'],
  ['PATCH', '/api/habits/{id}', 'update_habit', '修改习惯，只改传进来的字段（name、icon、target、remind）'],
  ['DELETE', '/api/habits/{id}', 'delete_habit', '删除习惯（打卡记录一起进回收站，可恢复）'],
  ['POST', '/api/countdowns', 'create_countdown', '新建倒数日（JSON：title 必填，date=YYYY-MM-DD 默认今天，icon、note、yearly、lunarYearly）'],
  ['PATCH', '/api/countdowns/{id}', 'update_countdown', '修改倒数日，只改传进来的字段（title、date、icon、note、yearly、lunarYearly）'],
  ['DELETE', '/api/countdowns/{id}', 'delete_countdown', '删除倒数日（移进回收站，可恢复）'],
  ['POST', '/api/batch', 'batch', '批量操作（JSON：resource=tasks|events|notes|habits|countdowns，op=complete|delete|update，ids=[…最多 100]，update 带 patch）；逐条返回结果'],
  ['GET', '/api', 'index', '接口清单（就是本文件）'],
  ['GET', '/api/openapi.json', 'openapi', 'OpenAPI 3.0 描述，可导入 Postman / Apifox']
];

const MCP_RESOURCES = [
  ['zhixingtai://today', '今天的日程与任务', '今天的日程、到期任务、习惯和未完成事项'],
  ['zhixingtai://tasks', '未完成任务', '全部未完成任务，含截止时间、预计时长和优先级'],
  ['zhixingtai://week', '本周概览', '未来 7 天的日程、截止任务和空档汇总'],
  ['zhixingtai://stats', '统计概览', '最近 30 天完成率、逾期、专注分钟、课程分布、习惯和收支'],
  ['zhixingtai://countdowns', '倒数日', '考试、答辩、生日等倒数日：下一次日期、剩余天数、是否每年 / 农历每年'],
  ['zhixingtai://habits', '习惯打卡', '习惯列表、今天是否打卡与连续天数'],
  ['zhixingtai://money', '本月收支', '本月收支合计、净额、预算、分类汇总与最近明细']
];
const RESOURCE_TOOL = {
  'zhixingtai://stats': 'get_stats', 'zhixingtai://week': 'week_overview', 'zhixingtai://tasks': 'list_tasks',
  'zhixingtai://today': 'get_today', 'zhixingtai://countdowns': 'list_countdowns', 'zhixingtai://habits': 'list_habits',
  'zhixingtai://money': 'money_month'
};
const MCP_PROMPTS = [
  ['daily_plan', '今天怎么安排', '读取今天的数据，给出接下来两小时的可执行安排', '请先调用 get_today 读取今天的日程和未完成任务，再给我接下来 2 小时的安排：先做什么、每段多久、什么时候休息。只给可执行建议，不要改我的数据。'],
  ['weekly_review', '本周复盘', '汇总本周完成、逾期和空档，给出下周重点', '请先调用 week_overview 读取本周数据，再帮我复盘：完成了什么、哪里拖住了、下周最重要的三件事。不要改我的数据。'],
  ['monthly_review', '月度盘点', '读取统计资源，找出完成率、逾期和课程投入的变化', '请先调用 get_stats，参数 days=30，读取最近 30 天的完成率、逾期、专注分钟、课程分布、习惯和收支，再帮我做月度盘点：哪类任务最拖、时间花在哪、下个月只保留哪三件重点。不要改我的数据。'],
  ['weekly_plan', '下周计划', '读今天、本周、未完成任务和倒数日，排下周重点与每天安排', '请先调用 get_today、week_overview 和 list_tasks 读取今天、本周的数据与未完成任务，再调用 list_countdowns 看有没有临近的考试或截止日，帮我排下周计划：下周最重要的三件事、每天各做什么、哪里留缓冲。只给建议，不要改我的数据。'],
  ['exam_sprint', '考前倒计时冲刺', '读最近的考试 / 答辩倒数日与期间的任务日程，给出到那天为止的冲刺安排', '请先调用 list_countdowns 找到最近的考试或答辩倒计时，再用 week_overview 和 list_tasks 看这期间有哪些任务和日程，帮我做一份到那天为止的冲刺安排：每天重点、要提前完成的任务、必须推掉的事。只给建议，不要改我的数据。']
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.webp': 'image/webp', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm', '.map': 'application/json'
};
const ASSET_EXT = new Set(['.html', '.htm', '.js', '.css', '.json', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.woff2', '.woff', '.md']);

function newToken() { return crypto.randomBytes(24).toString('hex'); }
function isLoopbackHost(h) {
  const s = String(h || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (s === 'localhost' || s === '127.0.0.1' || s === '::1') return true;
  if (net.isIPv4(s)) return s.startsWith('127.');
  if (net.isIPv6(s)) return s === '::1' || s === '0:0:0:0:0:0:0:1';
  return false;
}
function isPrivateHost(h) {
  const s = String(h || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (s.endsWith('.local') || s.endsWith('.internal') || s === 'localhost') return true;
  if (net.isIPv4(s)) {
    const p = s.split('.').map(Number);
    return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] === 0;
  }
  if (net.isIPv6(s)) return s === '::1' || s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('::ffff:');
  return false;
}
function allowedProxy(url, extraHosts) {
  let u; try { u = new URL(url); } catch (_) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(h)) return true;
  for (const d of ALLOWED_HOSTS.concat(extraHosts || [])) {
    if (h === d || h.endsWith('.' + d)) return u.protocol === 'https:';
  }
  return u.protocol === 'https:' && !isPrivateHost(h);
}
function allowedRead(url) {
  let u; try { u = new URL(url); } catch (_) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(h)) return true;
  return !isPrivateHost(h);
}

function readExtraHosts(dataDir) {
  try {
    const p = path.join(dataDir, 'allowed-hosts.txt');
    if (!fs.existsSync(p)) return [];
    return fs.readFileSync(p, 'utf8').split(/\r?\n/).map(x => x.trim().toLowerCase())
      .filter(x => x && x.length <= 253 && /^[a-z0-9.-]+$/.test(x) && x !== 'localhost' && !x.endsWith('.local') && !net.isIP(x));
  } catch (_) { return []; }
}

function loadToken(dataDir) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const p = path.join(dataDir, 'mcp-token.txt');
    if (fs.existsSync(p)) {
      const t = fs.readFileSync(p, 'utf8').trim();
      if (t.length >= 32) return t;
    }
    const t = newToken();
    fs.writeFileSync(p, t, 'utf8');
    return t;
  } catch (_) { return newToken() + newToken(); }
}

function loadReadOnly(dataDir) {
  try { return fs.readFileSync(path.join(dataDir, 'mcp-readonly.txt'), 'utf8').trim() === '1'; } catch (_) { return false; }
}

function qval(query, key) {
  if (!query) return null;
  for (const part of query.split('&')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === key) {
      try { return decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' ')); } catch (_) { return part.slice(i + 1); }
    }
  }
  return null;
}

function restQ(args, query, qKey, aKey, kind) {
  const v = qval(query, qKey);
  if (v == null || v === '') return;
  if (kind === 1) { const n = parseInt(v, 10); if (!Number.isNaN(n)) args[aKey] = n; return; }
  if (kind === 2) { const l = v.trim().toLowerCase(); args[aKey] = l === '1' || l === 'true' || l === 'yes' || l === 'on'; return; }
  args[aKey] = v;
}

function pathMatch(pattern, p) {
  const a = pattern.split('/'); const b = p.replace(/\/+$/, '').split('/');
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('{') && a[i].endsWith('}')) continue;
    if (a[i].toLowerCase() !== b[i].toLowerCase()) return false;
  }
  return true;
}

function createZxtServer(options) {
  const opts = Object.assign({}, options || {});
  const appRoot = path.resolve(opts.appRoot || path.join(__dirname, '..', 'app'));
  const dataDir = path.resolve(opts.dataDir || path.join(__dirname, '.data'));
  fs.mkdirSync(dataDir, { recursive: true });
  const version = opts.version || API_VERSION;
  const bridge = typeof opts.bridge === 'function' ? opts.bridge : async () => ({ ok: false, error: '页面桥未就绪' });
  const log = typeof opts.log === 'function' ? opts.log : () => {};

  const state = {
    port: 0,
    token: loadToken(dataDir),
    readOnly: loadReadOnly(dataDir),
    pluginToken: newToken(),
    writeTokens: WRITE_BURST,
    writeRateAt: Date.now(),
    server: null,
    sockets: new Set()
  };

  const auditFile = path.join(dataDir, 'mcp-audit.jsonl');
  const urlFile = path.join(dataDir, 'mcp-url.txt');
  const audit = (tool, ok, ms, err) => {
    try {
      const rec = { t: Date.now(), tool, ok: !!ok, ms: Math.max(0, Math.round(ms || 0)) };
      if (err) rec.error = String(err).slice(0, 500);
      fs.appendFileSync(auditFile, JSON.stringify(rec) + '\n', 'utf8');
      try { if (fs.statSync(auditFile).size > 262144) { const lines = fs.readFileSync(auditFile, 'utf8').split(/\r?\n/).filter(Boolean).slice(-200); fs.writeFileSync(auditFile, lines.join('\n') + '\n', 'utf8'); } } catch (_) { }
    } catch (_) { }
  };
  const allowWrite = () => {
    const now = Date.now();
    const add = (now - state.writeRateAt) / 1000 * WRITE_PER_SEC;
    if (add > 0) { state.writeTokens = Math.min(WRITE_BURST, state.writeTokens + add); state.writeRateAt = now; }
    if (state.writeTokens >= 1) { state.writeTokens -= 1; return true; }
    return false;
  };
  const writeLimitText = () => `写操作太频繁：写接口每秒最多 ${WRITE_PER_SEC} 次（短时可连发 ${WRITE_BURST} 次），稍后再试`;
  const mcpUrl = () => `http://127.0.0.1:${state.port}/mcp?t=${state.token}`;
  const mcpAuditUrl = () => `http://127.0.0.1:${state.port}/mcp/audit?t=${state.token}`;
  const mcpConfigUrl = () => `http://127.0.0.1:${state.port}/mcp/config?t=${state.token}`;
  const pluginBridgeUrl = () => `http://127.0.0.1:${state.port}/__plugin`;

  const send = (res, status, ctype, body, extra) => {
    const headers = Object.assign({
      'Content-Type': ctype || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Expose-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'SAMEORIGIN'
    }, extra || {});
    if (headers['X-Frame-Options'] === 'OMIT') delete headers['X-Frame-Options'];
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body == null ? '' : body), 'utf8');
    headers['Content-Length'] = buf.length;
    res.writeHead(status, headers);
    res.end(res.req && res.req.method === 'HEAD' ? undefined : buf);
  };
  const json = (res, status, obj, extra) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj), extra);
  const restRaw = (res, status, obj) => json(res, status, obj, { 'X-Zxt-Api': '1', 'X-Zxt-Version': API_VERSION });
  const restError = (res, status, msg) => restRaw(res, status, { ok: false, error: String(msg || '') });

  const readBody = (req, limit) => new Promise((resolve, reject) => {
    const chunks = []; let n = 0; let over = false;
    req.on('data', (c) => {
      if (over) return;
      n += c.length;
      if (n > limit) { over = true; reject(Object.assign(new Error('too large'), { tooLarge: true })); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', (e) => { if (!over) reject(e); });
  });

  const callPage = async (tool, argsObj) => {
    try {
      const r = await bridge(tool, argsObj || {});
      if (r == null) return { ok: false, error: '知行台页面还没准备好：先把主窗口打开再试', empty: true };
      if (typeof r === 'string') { try { return JSON.parse(r); } catch (_) { return { ok: false, error: '页面返回内容不是合法 JSON' }; } }
      return r;
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  };

  /* ---------- 静态资源 ---------- */
  const serveFile = (req, res, pathname) => {
    let rel = pathname === '/' ? '/index.html' : pathname;
    try { rel = decodeURIComponent(rel); } catch (_) { return send(res, 400, 'text/plain; charset=utf-8', 'bad path'); }
    if (rel.indexOf('\0') >= 0) return send(res, 400, 'text/plain; charset=utf-8', 'bad path');
    const full = path.resolve(appRoot, '.' + rel);
    if (full !== appRoot && !full.startsWith(appRoot + path.sep)) return send(res, 403, 'text/plain; charset=utf-8', 'forbidden');
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
      const ext = path.extname(full).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const extra = { 'Content-Type': type };
      if (ext === '.html') { extra['Cache-Control'] = 'no-cache'; extra['X-Frame-Options'] = 'SAMEORIGIN'; }
      else extra['Cache-Control'] = 'no-cache';
      const buf = fs.readFileSync(full);
      extra['Content-Length'] = buf.length;
      res.writeHead(200, extra);
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  };

  /* ---------- 插件沙箱页 + 同步桥 ---------- */
  const pluginSandbox = (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');
    const p = path.join(appRoot, 'sandbox.html');
    let html = '<!doctype html><meta charset="utf-8"><body>sandbox.html 不存在</body>';
    try { if (fs.existsSync(p)) html = fs.readFileSync(p, 'utf8'); } catch (_) { }
    const csp = `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src http://127.0.0.1:${state.port}; base-uri 'none'; form-action 'none'`;
    send(res, 200, 'text/html; charset=utf-8', html, { 'Content-Security-Policy': csp, 'X-Frame-Options': 'OMIT' });
  };
  const pluginCall = async (req, res, raw) => {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: '只支持 POST' });
    let body;
    try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (_) { return json(res, 400, { ok: false, error: '请求体不是合法 JSON' }); }
    if (!body || typeof body !== 'object') return json(res, 400, { ok: false, error: '请求体不是合法 JSON 对象' });
    if (String(body.t || '') !== state.pluginToken) return json(res, 403, { ok: false, error: '插件桥令牌不对' });
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id || id.length > 80) return json(res, 400, { ok: false, error: '缺少插件 id 或 id 太长' });
    const payload = Object.assign({}, (body.req && typeof body.req === 'object') ? body.req : {}, { id });
    try {
      const out = await bridge('__plugin', payload);
      return json(res, 200, out == null ? { ok: false, error: '插件沙箱未加载' } : out);
    } catch (e) {
      return json(res, 200, { ok: false, error: '插件桥异常：' + String(e && e.message || e) });
    }
  };

  /* ---------- 代理 ---------- */
  const proxyUrl = async (req, res, targetUrl, headers, body) => {
    if (!targetUrl) return json(res, 400, { error: 'missing url' });
    const extraHosts = readExtraHosts(dataDir);
    if (!allowedProxy(targetUrl, extraHosts)) return json(res, 403, { error: 'host not allowed' });
    const method = (req.method || 'GET').toUpperCase();
    const wantStream = (targetUrl.indexOf('alt=sse') >= 0 || targetUrl.indexOf(':streamGenerateContent') >= 0 ||
      (body && body.length > 0 && body.length < 2000000 && /"stream"\s*:\s*true/.test(body.toString('utf8'))));
    const fwd = {
      'user-agent': 'ZhixingtaiDesktop/1.0', 'accept': headers['accept'] || '*/*'
    };
    for (const [k, v] of Object.entries(headers)) {
      const lk = k.toLowerCase();
      if (['authorization', 'content-type', 'accept', 'x-api-key', 'api-key', 'x-goog-api-key', 'anthropic-version', 'anthropic-beta',
        'anthropic-dangerous-direct-browser-access', 'openai-organization', 'http-referer', 'x-title', 'depth', 'if-match', 'if-none-match'].includes(lk) || lk.startsWith('x-')) {
        if (v != null) fwd[lk] = v;
      }
    }
    if (wantStream) { fwd['accept-encoding'] = 'identity'; }
    const init = { method, headers: fwd, redirect: 'manual' };
    if (!['GET', 'HEAD'].includes(method) && body && body.length) init.body = body;
    const ctl = new AbortController();
    init.signal = ctl.signal;
    const timer = setTimeout(() => ctl.abort(), wantStream ? 300000 : 120000);
    try {
      const up = await fetch(targetUrl, init);
      const ctype = up.headers.get('content-type') || 'application/json; charset=utf-8';
      const outHeaders = {
        'Content-Type': ctype,
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS,PROPFIND,REPORT',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'SAMEORIGIN'
      };
      const map = { etag: 'X-Zxt-ETag', 'last-modified': 'X-Zxt-Last-Modified', location: 'X-Zxt-Location', 'content-location': 'X-Zxt-Content-Location', dav: 'X-Zxt-DAV' };
      for (const [a, b] of Object.entries(map)) { const v = up.headers.get(a); if (v) outHeaders[b] = v; }
      const isStream = wantStream || ctype.toLowerCase().indexOf('text/event-stream') >= 0;
      if (isStream) {
        outHeaders['X-Zxt-Stream'] = '1';
        outHeaders['Transfer-Encoding'] = 'chunked';
        res.writeHead(up.status, outHeaders);
        if (!up.body) return res.end();
        const reader = up.body.getReader();
        const pump = async () => {
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.length) res.write(Buffer.from(value));
            }
          } catch (_) { try { res.destroy(); } catch (_) { } } finally { clearTimeout(timer); try { res.end(); } catch (_) { } }
        };
        pump();
        return;
      }
      const buf = Buffer.from(await up.arrayBuffer());
      clearTimeout(timer);
      const lenHeaders = Object.assign({}, outHeaders, { 'Content-Length': buf.length });
      delete lenHeaders['Transfer-Encoding'];
      res.writeHead(up.status, lenHeaders);
      res.end(method === 'HEAD' ? undefined : buf);
    } catch (e) {
      clearTimeout(timer);
      if (!res.headersSent) json(res, 502, { error: String(e && e.message || e) });
      else { try { res.destroy(); } catch (_) { } }
    }
  };

  const fetchPage = async (res, targetUrl) => {
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return send(res, 400, 'text/plain; charset=utf-8', 'need a http(s) url');
    let text = targetUrl;
    for (let i = 0; i < 6; i++) {
      if (!allowedRead(text)) return send(res, 403, 'text/plain; charset=utf-8', '这个地址不允许读取');
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
      try {
        const up = await fetch(text, { redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Zhixingtai/1.0', 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
        clearTimeout(timer);
        if (up.status >= 300 && up.status < 400 && up.headers.get('location')) {
          const loc = up.headers.get('location'); text = new URL(loc, text).toString(); continue;
        }
        const ab = await up.arrayBuffer();
        const buf = Buffer.from(ab.slice(0, 4194304));
        send(res, 200, up.headers.get('content-type') || 'text/html; charset=utf-8', buf);
        return;
      } catch (e) { clearTimeout(timer); return send(res, 502, 'text/plain; charset=utf-8', '抓取失败：' + String(e && e.message || e)); }
    }
    send(res, 508, 'text/plain; charset=utf-8', '跳转次数过多');
  };

  /* ---------- 本地 REST ---------- */
  const apiIndex = () => ({
    name: 'zhixingtai-rest', version: API_VERSION,
    auth: '令牌和 MCP 共用：?t=<令牌>，或请求头 Authorization: Bearer <令牌>，或 X-Zxt-Token: <令牌>；设置 → AI 工具接入 可「换一个令牌」',
    readOnly: state.readOnly, rateLimit: { writesPerSecond: WRITE_PER_SEC, writeBurst: WRITE_BURST, scope: '只限写接口（POST/PATCH/PUT/DELETE 和 MCP 写工具）；读接口不限；超了返回 429 + Retry-After: 1' },
    docs: { openapi: '/api/openapi.json' },
    note: '成功直接返回数据 JSON；失败返回 HTTP 4xx/5xx + {"ok":false,"error":"原因"}。只监听 127.0.0.1。',
    endpoints: REST_ROUTES.map(r => ({ method: r[0], path: r[1], tool: r[2], desc: r[3] }))
  });
  const apiOpenApi = () => {
    const paths = {};
    for (const [method, p, tool, desc] of REST_ROUTES) {
      if (tool === 'index' || tool === 'openapi') continue;
      const key = p.slice(4);
      paths[key] = paths[key] || {};
      const responses = { '200': { description: '成功，直接返回数据 JSON' }, '400': { description: '参数不对或处理失败：{"ok":false,"error":"…"}' } };
      if (method !== 'GET') responses['429'] = { description: '写操作太频繁（每秒最多 40 次、短时可连发 120 次）：{"ok":false,"error":"…","retryAfter":1}，带 Retry-After: 1' };
      paths[key][method.toLowerCase()] = { operationId: tool + '_' + method.toLowerCase(), summary: desc, responses };
    }
    return {
      openapi: '3.0.3', info: { title: '知行台本地 REST API', version: API_VERSION, description: '知行台桌面版内置的本地接口，只监听 127.0.0.1。令牌与 MCP 相同。写接口限流：每秒最多 40 次、短时可连发 120 次，超了返回 429 + Retry-After: 1；读接口不限。' },
      servers: [{ url: `http://127.0.0.1:${state.port}/api` }],
      components: { securitySchemes: { tokenQuery: { type: 'apiKey', in: 'query', name: 't' }, bearer: { type: 'http', scheme: 'bearer' } } },
      security: [{ tokenQuery: [] }, { bearer: [] }], paths
    };
  };

  const restApi = async (req, res, method, pathname, query, headers, raw) => {
    let token = qval(query, 't');
    if (!token && headers.authorization && /^Bearer\s+/i.test(headers.authorization)) token = headers.authorization.slice(7).trim();
    if (!token && headers['x-zxt-token']) token = String(headers['x-zxt-token']).trim();
    if (!token || token !== state.token) return restError(res, 401, '令牌不对：地址后加 ?t=<令牌>，或加请求头 Authorization: Bearer <令牌>。令牌在「设置 → AI 工具接入」的本地服务地址里');
    const sub = pathname.length > 4 ? pathname.slice(4).replace(/^\/+|\/+$/g, '') : '';
    const seg = sub ? sub.split('/').map(x => { try { return decodeURIComponent(x); } catch (_) { return x; } }) : [];
    const head = seg[0] || ''; const id = seg[1] || '';
    const isGet = method === 'GET';
    if (!isGet && state.readOnly) return restError(res, 403, '只读模式已开启，这次没有改数据。要允许 AI 改数据，在设置里关掉「只读模式」');
    if (!isGet && !allowWrite()) return json(res, 429, { ok: false, error: writeLimitText(), retryAfter: 1 }, { 'X-Zxt-Api': '1', 'X-Zxt-Version': API_VERSION, 'Retry-After': '1' });
    if (!head) {
      if (!isGet) return restError(res, 405, '只支持 GET');
      return restRaw(res, 200, apiIndex());
    }
    if (head === 'openapi.json' && seg.length === 1) {
      if (!isGet) return restError(res, 405, '只支持 GET');
      return restRaw(res, 200, apiOpenApi());
    }
    let input = null;
    if (raw && raw.length) {
      try { input = JSON.parse(raw.toString('utf8')); if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('bad'); }
      catch (_) { return restError(res, 400, '请求体不是合法的 JSON 对象（要 {"title":"…"} 这种）'); }
    }
    if (!input) input = {};
    let tool = null; let args = null;
    const A = () => ({}); const q = (obj, qk, ak, kind) => restQ(obj, query, qk, ak, kind);
    if (head === 'today' && seg.length === 1 && isGet) { tool = 'get_today'; args = A(); }
    else if (head === 'week' && seg.length === 1 && isGet) { tool = 'week_overview'; args = A(); }
    else if (head === 'stats' && seg.length === 1 && isGet) { tool = 'get_stats'; args = A(); q(args, 'days', 'days', 1); }
    else if (head === 'plan' && seg.length === 1 && isGet) { tool = 'plan_day'; args = A(); q(args, 'horizon', 'horizon', 1); q(args, 'max_minutes', 'max_minutes', 1); }
    else if (head === 'search' && seg.length === 1 && isGet) { tool = 'search'; args = A(); q(args, 'q', 'query', 0); q(args, 'query', 'query', 0); q(args, 'scope', 'scope', 0); q(args, 'limit', 'limit', 1); }
    else if (head === 'tasks') {
      if (seg.length === 1 && isGet) { tool = 'list_tasks'; args = A(); q(args, 'status', 'status', 0); q(args, 'course', 'course', 0); q(args, 'due_before', 'due_before', 0); q(args, 'limit', 'limit', 1); }
      else if (seg.length === 1 && method === 'POST') { tool = 'create_task'; args = input; }
      else if (seg.length === 2 && id && isGet) { tool = 'get_task'; args = { id }; }
      else if (seg.length === 2 && id && (method === 'PATCH' || method === 'PUT')) { tool = 'update_task'; args = Object.assign({}, input, { id }); }
      else if (seg.length === 3 && id && seg[2] === 'complete' && method === 'POST') { tool = 'complete_task'; args = { id }; }
      else if (seg.length === 2 && id && method === 'DELETE') { tool = 'delete_task'; args = { id }; }
    } else if (head === 'events') {
      if (seg.length === 1 && isGet) { tool = 'list_events'; args = A(); q(args, 'from', 'from', 0); q(args, 'to', 'to', 0); }
      else if (seg.length === 1 && method === 'POST') { tool = 'add_event'; args = input; }
      else if (seg.length === 2 && id && method === 'PATCH') { tool = 'update_event'; args = Object.assign({}, input, { id }); }
      else if (seg.length === 2 && id && method === 'DELETE') { tool = 'delete_event'; args = { id }; }
    } else if (head === 'notes') {
      if (seg.length === 1 && isGet) { tool = 'list_notes'; args = A(); q(args, 'include_done', 'include_done', 2); q(args, 'limit', 'limit', 1); }
      else if (seg.length === 1 && method === 'POST') { tool = 'add_note'; args = input; }
      else if (seg.length === 2 && id && method === 'PATCH') { tool = 'update_note'; args = Object.assign({}, input, { id }); }
      else if (seg.length === 2 && id && method === 'DELETE') { tool = 'delete_note'; args = { id }; }
    } else if (head === 'habits') {
      if (seg.length === 1 && isGet) { tool = 'list_habits'; args = A(); }
      else if (seg.length === 1 && method === 'POST') { tool = 'create_habit'; args = input; }
      else if (seg.length === 2 && id && method === 'PATCH') { tool = 'update_habit'; args = Object.assign({}, input, { id }); }
      else if (seg.length === 2 && id && method === 'DELETE') { tool = 'delete_habit'; args = { id }; }
      else if (seg.length === 3 && id && seg[2] === 'check' && method === 'POST') { tool = 'check_habit'; args = Object.assign({}, input, { id }); q(args, 'date', 'date', 0); }
      else if (seg.length === 3 && id && seg[2] === 'uncheck' && method === 'POST') { tool = 'uncheck_habit'; args = Object.assign({}, input, { id }); q(args, 'date', 'date', 0); }
    } else if (head === 'money') {
      if (seg.length === 1 && isGet) { tool = 'money_month'; args = A(); q(args, 'month', 'month', 0); }
      else if (seg.length === 1 && method === 'POST') { tool = 'add_money'; args = input; }
    } else if (head === 'countdowns') {
      if (seg.length === 1 && isGet) { tool = 'list_countdowns'; args = A(); }
      else if (seg.length === 1 && method === 'POST') { tool = 'create_countdown'; args = input; }
      else if (seg.length === 2 && id && method === 'PATCH') { tool = 'update_countdown'; args = Object.assign({}, input, { id }); }
      else if (seg.length === 2 && id && method === 'DELETE') { tool = 'delete_countdown'; args = { id }; }
    } else if (head === 'batch' && seg.length === 1 && method === 'POST') { tool = 'batch'; args = input; }
    if (!tool) {
      const known = REST_ROUTES.some(r => pathMatch(r[1], pathname));
      return restError(res, known ? 405 : 404, known ? `这个接口不支持 ${method}：${pathname}。GET /api 看每个接口用什么方法` : `没有这个接口：${method} ${pathname}。GET /api 看全部接口`);
    }
    const t0 = Date.now();
    const out = await callPage(tool, args);
    const ms = Date.now() - t0;
    if (out.empty) { audit('rest.' + tool, false, ms, '页面没有返回结果'); return restError(res, 503, '知行台页面还没准备好：先把主窗口打开再试'); }
    const ok = !!(out && out.ok);
    audit('rest.' + tool, ok, ms, ok ? null : (out && out.error) || '调用失败');
    if (!ok) {
      const err = String(out && out.error || '调用失败');
      return restError(res, err.startsWith('找不到') ? 404 : 400, err);
    }
    return restRaw(res, 200, out.result === undefined ? null : out.result);
  };

  /* ---------- MCP ---------- */
  const mcp = async (req, res, query, raw) => {
    if (req.method !== 'POST') return json(res, 405, { error: 'MCP 只接受 POST' });
    if (!qval(query, 't') || qval(query, 't') !== state.token) return json(res, 401, { error: '令牌不对' });
    let msg; try { msg = JSON.parse(raw.toString('utf8') || 'null'); } catch (_) { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON 解析失败' } });
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id != null;
    if (!hasId) { res.writeHead(202, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': 0 }); return res.end(); }
    const id = msg.id; const method = String(msg.method || '');
    const ok = (result) => json(res, 200, { jsonrpc: '2.0', id, result });
    const err = (code, message) => json(res, 200, { jsonrpc: '2.0', id, error: { code, message } });
    const params = (msg.params && typeof msg.params === 'object') ? msg.params : {};
    try {
      if (method === 'initialize') {
        const pv = params.protocolVersion ? String(params.protocolVersion) : '2024-11-05';
        return ok({ protocolVersion: pv, capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 'zhixingtai', version } });
      }
      if (method === 'ping') return ok({});
      if (method === 'tools/list') {
        const tools = await bridge('__tools', {});
        if (Array.isArray(tools)) return ok({ tools });
        return err(-32603, '知行台页面还没准备好，先把主窗口打开再试');
      }
      if (method === 'resources/list') {
        return ok({ resources: MCP_RESOURCES.map(r => ({ uri: r[0], name: r[1], description: r[2], mimeType: 'application/json' })) });
      }
      if (method === 'resources/read') {
        const uri = String(params.uri || ''); const tool = RESOURCE_TOOL[uri];
        if (!tool) return err(-32602, '不认识的资源：' + uri);
        const out = await callPage(tool, {});
        if (out.empty) return err(-32603, '知行台没有返回结果，先把主窗口打开再试');
        return ok({ contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(out && out.ok ? out.result : out) }] });
      }
      if (method === 'prompts/list') {
        return ok({ prompts: MCP_PROMPTS.map(p => ({ name: p[0], title: p[1], description: p[2], arguments: [] })) });
      }
      if (method === 'prompts/get') {
        const p = MCP_PROMPTS.find(x => x[0] === String(params.name || ''));
        if (!p) return err(-32602, '不认识的提示词：' + String(params.name || ''));
        return ok({ description: p[1], messages: [{ role: 'user', content: { type: 'text', text: p[3] } }] });
      }
      if (method === 'tools/call') {
        const name = String(params.name || '');
        if (!name) return err(-32602, '缺少工具名');
        if (state.readOnly && WRITE_TOOLS.has(name)) {
          const t = '只读模式已开启，这次没有改数据。要允许 AI 改数据，在设置里关掉「只读模式」。';
          audit(name, false, 0, t);
          return ok({ content: [{ type: 'text', text: t }], isError: true });
        }
        if (WRITE_TOOLS.has(name) && !allowWrite()) {
          const t = writeLimitText() + '。';
          audit(name, false, 0, t);
          return ok({ content: [{ type: 'text', text: t }], isError: true });
        }
        const t0 = Date.now();
        const out = await callPage(name, (params.arguments && typeof params.arguments === 'object') ? params.arguments : {});
        const ms = Date.now() - t0;
        if (out.empty) { audit(name, false, ms, '页面没有返回结果'); return err(-32603, '知行台没有返回结果，先把主窗口打开再试'); }
        let isErr = false; let text;
        if (out && typeof out === 'object' && Object.prototype.hasOwnProperty.call(out, 'ok')) {
          if (out.ok) text = JSON.stringify(out.result === undefined ? null : out.result);
          else { isErr = true; text = String(out.error || '调用失败'); }
        } else text = JSON.stringify(out);
        audit(name, !isErr, ms, isErr ? text : null);
        return ok({ content: [{ type: 'text', text }], isError: isErr });
      }
      return err(-32601, '不支持的方法：' + method);
    } catch (e) {
      return err(-32603, String(e && e.message || e));
    }
  };

  const mcpConfig = (req, res, query) => {
    if (qval(query, 't') !== state.token) return json(res, 401, { error: '令牌不对' });
    if (req.method === 'GET') return json(res, 200, { readOnly: state.readOnly });
    if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'GET/POST only');
    const ro = qval(query, 'ro'); state.readOnly = ro === '1' || String(ro).toLowerCase() === 'true';
    try { fs.writeFileSync(path.join(dataDir, 'mcp-readonly.txt'), state.readOnly ? '1' : '0', 'utf8'); } catch (_) { }
    return json(res, 200, { ok: true, readOnly: state.readOnly });
  };
  const mcpAudit = (req, res, query) => {
    if (req.method !== 'GET') return send(res, 405, 'text/plain; charset=utf-8', 'GET only');
    if (qval(query, 't') !== state.token) return json(res, 401, { error: '令牌不对' });
    let items = [];
    try {
      if (fs.existsSync(auditFile)) items = fs.readFileSync(auditFile, 'utf8').split(/\r?\n/).map(x => x.trim()).filter(x => x.startsWith('{') && x.endsWith('}')).slice(-30).map(x => JSON.parse(x));
    } catch (_) { }
    return json(res, 200, { items });
  };

  /* ---------- 跨平台本机文件工具（OCR / TIFF / 旧版 Office / 压缩包） ----------
   * Windows 外壳用系统 OCR / GDI+ / Office COM / 7-Zip；跨平台版改为调用系统里
   * 现成的命令行工具（tesseract / ImageMagick / Python Pillow / sips / textutil /
   * LibreOffice / 7-Zip / tar / unzip），没有装就返回 200 + 明确安装提示，页面会
   * 走降级路径（视觉模型）或把提示直接显示出来。全部参数数组调用，不拼 shell。 */
  const TOOL_ENV = {
    tesseract: 'ZXT_TESSERACT', soffice: 'ZXT_SOFFICE', libreoffice: 'ZXT_LIBREOFFICE', magick: 'ZXT_MAGICK',
    convert: 'ZXT_CONVERT', sips: 'ZXT_SIPS', textutil: 'ZXT_TEXTUTIL', python3: 'ZXT_PYTHON3', python: 'ZXT_PYTHON',
    '7z': 'ZXT_7Z', '7zz': 'ZXT_7ZZ', '7za': 'ZXT_7ZA', tar: 'ZXT_TAR', unzip: 'ZXT_UNZIP', pdftotext: 'ZXT_PDFTOTEXT'
  };
  const FILE_BODY_MAX = { '/ocr': 32 * 1024 * 1024, '/image': 84 * 1024 * 1024, '/office': 92 * 1024 * 1024, '/extract': 130 * 1024 * 1024 };
  const ARCHIVE_EXT_RE = /^\.(txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|log|srt|vtt|ics|eml|mhtml?|mht|epub|ofd|xmind|rtf|docx?|docm|xlsx?|xlsb|xlsm|pptx?|pptm|odt|ods|odp|ott|ots|otp|pdf|pages|numbers|key|png|jpe?g|jfif|webp|avif|svg|bmp|gif|heic|heif|tif|tiff|mp4|mov|m4v|webm|avi|mkv|mp3|wav|m4a|m4b|aac|flac|ogg|opus|wma|wps|et|dps)$/i;

  function findInPath(name) {
    const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const names = [name];
    if (process.platform === 'win32' && !path.extname(name)) {
      for (const e of String(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')) if (e) names.push(name + e.toLowerCase());
    }
    for (const d of dirs) {
      for (const n of names) {
        const p = path.join(d, n);
        try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch (_) { }
      }
    }
    return null;
  }
  function makeTool(p) {
    const s = String(p || '');
    /* 测试或特殊部署可直接指向 .js 脚本：用当前 Node 执行，省得给每个工具造一个可执行壳 */
    if (/\.js$/i.test(s)) return { cmd: process.execPath, prefix: [s], label: path.basename(s) };
    return { cmd: s, prefix: [], label: path.basename(s) };
  }
  function resolveTool(names, primaryEnv) {
    if (process.env.ZXT_FILE_TOOL_DISABLE === '1') return null;
    const pick = (envName) => {
      if (envName && process.env[envName] !== undefined) {
        const p = String(process.env[envName] || '').trim();
        return p && fs.existsSync(p) ? makeTool(p) : null;
      }
      return undefined;
    };
    if (primaryEnv) { const hit = pick(primaryEnv); if (hit !== undefined) return hit; }
    for (const n of names) {
      const ek = TOOL_ENV[n];
      if (ek) { const hit = pick(ek); if (hit !== undefined) return hit; }
      const p = findInPath(n);
      if (p) return makeTool(p);
    }
    return null;
  }
  function briefErr(s) {
    return String(s || '').trim().split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(-2).join(' ').slice(0, 260);
  }
  function runTool(tool, args, opts) {
    const o = opts || {};
    try {
      const r = spawnSync(tool.cmd, tool.prefix.concat(args), {
        timeout: o.timeout || 30000, maxBuffer: o.maxBuffer || 32 * 1024 * 1024,
        encoding: 'utf8', windowsHide: true, cwd: o.cwd
      });
      if (r.error) return { ok: false, out: '', err: String(r.error.message || r.error), code: -1 };
      return {
        ok: r.status === 0, status: r.status,
        out: typeof r.stdout === 'string' ? r.stdout : '',
        err: typeof r.stderr === 'string' ? r.stderr : ''
      };
    } catch (e) { return { ok: false, out: '', err: String(e && e.message || e), code: -1 }; }
  }
  function makeTempDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
  function rmTempDir(dir) { try { if (dir) fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { } }
  function parseJsonBody(raw) { try { const j = JSON.parse(raw.toString('utf8')); return (j && typeof j === 'object') ? j : null; } catch (_) { return null; } }
  function parseImageDataUrl(text) {
    const s = String(text || '');
    const i = s.toLowerCase().indexOf('base64,');
    if (i < 0) return null;
    const head = s.slice(0, i).toLowerCase();
    if (!/^data:image\//.test(head)) return null;
    let ext = 'png';
    if (head.includes('jpeg') || head.includes('jpg')) ext = 'jpg';
    else if (head.includes('webp')) ext = 'webp';
    else if (head.includes('gif')) ext = 'gif';
    else if (head.includes('bmp')) ext = 'bmp';
    const buf = Buffer.from(s.slice(i + 7), 'base64');
    if (!buf.length) return null;
    return { ext, buf };
  }
  /* 兼容旧行为：页面对 /image、/office、/extract 的非 2xx 只提示“服务没响应”，
     所以缺工具时用 200 + ok:false 把具体安装提示带回去。 */
  function fileErr(res, status, error) { return json(res, status, { ok: false, error }); }

  function handleOcrTool(res, method, raw) {
    if (method !== 'POST') return fileErr(res, 405, 'POST only');
    if (!raw || !raw.length) return fileErr(res, 400, 'empty body');
    if (raw.length > 33554432) return fileErr(res, 413, 'image too large');
    const img = parseImageDataUrl(raw.toString('utf8'));
    if (!img) return fileErr(res, 400, 'need data url');
    if (img.buf.length > 24 * 1024 * 1024) return fileErr(res, 413, 'image too large');
    const tool = resolveTool(['tesseract'], 'ZXT_TESSERACT');
    if (!tool) return fileErr(res, 200, '本机没有找到 tesseract，已改走视觉模型识别；想用本机 OCR：Linux 安装 tesseract-ocr 和 tesseract-ocr-chi-sim，macOS 执行 brew install tesseract tesseract-lang');
    const dir = makeTempDir('zxtocr_');
    try {
      const input = path.join(dir, 'input.' + img.ext);
      fs.writeFileSync(input, img.buf);
      let r = runTool(tool, [input, 'stdout', '-l', 'chi_sim+eng'], { timeout: 60000 });
      if (!r.ok && /chi_sim|traineddata|Failed loading language|Error opening data file/i.test(r.err || '')) {
        r = runTool(tool, [input, 'stdout', '-l', 'eng'], { timeout: 60000 });
      }
      if (!r.ok) return fileErr(res, 200, 'OCR 识别失败：' + (briefErr(r.err) || ('退出码 ' + r.status)));
      return json(res, 200, { ok: true, text: String(r.out || '').trim() });
    } finally { rmTempDir(dir); }
  }

  function collectPagePngs(outDir) {
    let files = [];
    try { files = fs.readdirSync(outDir).filter(f => /^page-\d+\.png$/i.test(f)); } catch (_) { }
    const num = (f) => parseInt((f.match(/\d+/) || ['0'])[0], 10) || 0;
    files.sort((a, b) => num(a) - num(b));
    const pages = [];
    for (const f of files.slice(0, 8)) {
      try { pages.push('data:image/png;base64,' + fs.readFileSync(path.join(outDir, f)).toString('base64')); } catch (_) { }
    }
    return pages;
  }
  const PIL_SCRIPT = [
    'import sys',
    'from PIL import Image, ImageSequence',
    'im = Image.open(sys.argv[1])',
    'out = sys.argv[2]',
    'n = 0',
    'for i, fr in enumerate(ImageSequence.Iterator(im)):',
    '    if i >= 8: break',
    '    f = fr.convert("RGB")',
    '    w, h = f.size',
    '    if w > 1600:',
    '        h = max(1, round(h * 1600 / w)); w = 1600',
    '        f = f.resize((w, h))',
    '    f.save(out + "/page-%d.png" % i, "PNG")',
    '    n += 1',
    'if n == 0: sys.exit(1)'
  ].join('\n');

  function handleImageTool(res, method, raw) {
    if (method !== 'POST') return fileErr(res, 405, 'POST only');
    if (!raw || !raw.length) return fileErr(res, 400, 'empty body');
    const j = parseJsonBody(raw);
    if (!j || !j.data) return fileErr(res, 400, 'need data');
    const buf = Buffer.from(String(j.data), 'base64');
    if (!buf.length) return fileErr(res, 400, 'need data');
    if (buf.length > 64 * 1024 * 1024) return fileErr(res, 413, 'image too large');
    const chain = [];
    const magickNames = process.platform === 'win32' ? ['magick'] : ['magick', 'convert'];
    const magick = resolveTool(magickNames, 'ZXT_MAGICK'); if (magick) chain.push({ kind: 'magick', tool: magick });
    const py = resolveTool(['python3', 'python'], 'ZXT_PYTHON'); if (py) chain.push({ kind: 'python', tool: py });
    if (process.platform === 'darwin') { const sips = resolveTool(['sips'], 'ZXT_SIPS'); if (sips) chain.push({ kind: 'sips', tool: sips }); }
    if (!chain.length) return fileErr(res, 200, '本机没有找到 TIFF 转图工具；Linux 安装 ImageMagick 或 python3-pil，macOS 可用系统自带 sips，也可以先把扫描件另存为 JPG/PNG 再丢');
    const dir = makeTempDir('zxtimg_');
    const errs = [];
    try {
      const input = path.join(dir, 'input.tif');
      fs.writeFileSync(input, buf);
      for (const it of chain) {
        const outDir = path.join(dir, 'out-' + it.kind);
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (_) { }
        try { rmTempDir(outDir); fs.mkdirSync(outDir, { recursive: true }); } catch (_) { }
        let r;
        if (it.kind === 'magick') r = runTool(it.tool, [input, '-resize', '1600x>', path.join(outDir, 'page-%d.png')], { timeout: 45000 });
        else if (it.kind === 'python') r = runTool(it.tool, ['-c', PIL_SCRIPT, input, outDir], { timeout: 45000 });
        else r = runTool(it.tool, ['-s', 'format', 'png', input, '--out', path.join(outDir, 'page-0.png')], { timeout: 45000 });
        if (!r.ok) { errs.push(it.kind + '：' + (briefErr(r.err) || ('退出码 ' + r.status))); continue; }
        const pages = collectPagePngs(outDir);
        if (pages.length) return json(res, 200, { ok: true, pages });
        errs.push(it.kind + '：没有生成可读页面');
      }
      return fileErr(res, 200, 'TIFF 转图失败：' + (briefErr(errs.join('；')) || '这个文件里没有可读的页面'));
    } finally { rmTempDir(dir); }
  }

  function handleOfficeTool(res, method, raw) {
    if (method !== 'POST') return fileErr(res, 405, 'POST only');
    if (!raw || !raw.length) return fileErr(res, 400, 'empty body');
    const j = parseJsonBody(raw);
    if (!j || !j.data) return fileErr(res, 400, 'need data');
    let ext = String(j.ext || path.extname(String(j.name || '')) || '').toLowerCase().replace(/^\./, '');
    if (!/^[a-z0-9]{1,8}$/.test(ext)) ext = 'doc';
    const buf = Buffer.from(String(j.data), 'base64');
    if (!buf.length) return fileErr(res, 400, 'need data');
    if (buf.length > 64 * 1024 * 1024) return fileErr(res, 413, 'file too large');
    const textutil = process.platform === 'darwin' ? resolveTool(['textutil'], 'ZXT_TEXTUTIL') : null;
    const soffice = resolveTool(['soffice', 'libreoffice'], 'ZXT_SOFFICE');
    if (!textutil && !soffice) return fileErr(res, 200, '本机没有找到 LibreOffice（soffice），旧版 Office/WPS 读不了；Linux 安装 libreoffice，macOS 安装 LibreOffice，或把文件另存为 docx/xlsx/PDF 再导入');
    const dir = makeTempDir('zxtoff_');
    const errs = [];
    try {
      const input = path.join(dir, 'input.' + ext);
      fs.writeFileSync(input, buf);
      if (textutil && /^(doc|docx|rtf|odt|wps)$/.test(ext)) {
        const r = runTool(textutil, ['-convert', 'txt', '-stdout', input], { timeout: 45000 });
        if (r.ok && String(r.out || '').trim()) return json(res, 200, { ok: true, text: String(r.out).trim() });
        if (!r.ok) errs.push('textutil：' + (briefErr(r.err) || ('退出码 ' + r.status)));
      }
      if (soffice) {
        const outDir = path.join(dir, 'out'); fs.mkdirSync(outDir, { recursive: true });
        const profile = path.join(dir, 'profile');
        const docs = /^(doc|docx|docm|rtf|odt|wps)$/.test(ext);
        const sheets = /^(xls|xlsx|xlsb|xlsm|et|ods|csv)$/.test(ext);
        const slides = /^(ppt|pptx|pptm|dps|odp)$/.test(ext);
        const filter = docs ? 'txt:Text' : (sheets ? 'csv' : (slides ? 'pdf' : 'txt:Text'));
        const r = runTool(soffice, ['-env:UserInstallation=' + pathToFileURL(profile).href, '--headless', '--norestore', '--convert-to', filter, '--outdir', outDir, input], { timeout: 90000 });
        if (!r.ok) errs.push('LibreOffice：' + (briefErr(r.err || r.out) || ('退出码 ' + r.status)));
        let outFiles = []; try { outFiles = fs.readdirSync(outDir); } catch (_) { }
        const wantExt = docs ? '.txt' : (sheets ? '.csv' : (slides ? '.pdf' : '.txt'));
        const outName = outFiles.find(f => f.toLowerCase().endsWith(wantExt)) || '';
        if (outName) {
          const outPath = path.join(outDir, outName);
          if (slides) {
            const pdftotext = resolveTool(['pdftotext'], 'ZXT_PDFTOTEXT');
            if (!pdftotext) errs.push('演示文稿已转成 PDF，但本机没有 pdftotext；Linux 安装 poppler-utils，macOS 执行 brew install poppler');
            else {
              const p = runTool(pdftotext, ['-layout', outPath, '-'], { timeout: 45000 });
              if (p.ok) return json(res, 200, { ok: true, text: String(p.out || '').trim() });
              errs.push('pdftotext：' + (briefErr(p.err) || ('退出码 ' + p.status)));
            }
          } else {
            return json(res, 200, { ok: true, text: fs.readFileSync(outPath, 'utf8').trim() });
          }
        } else if (r.ok) errs.push('LibreOffice 没有产出可读文本');
      }
      return fileErr(res, 200, '旧版 Office 读取失败：' + (briefErr(errs.join('；')) || '格式不受支持') + '。可以先另存为 docx/xlsx/PDF 再导入');
    } finally { rmTempDir(dir); }
  }

  function walkExtractFiles(dir, base, out) {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch (_) { return; }
    for (const it of items) {
      if (out.length >= 60) return;
      const full = path.join(dir, it.name);
      const rel = base ? base + '/' + it.name : it.name;
      if (it.isDirectory()) walkExtractFiles(full, rel, out);
      else if (it.isFile() && !/(^|\/)__MACOSX(\/|$)/.test(rel) && !/^\._/.test(it.name)) out.push({ full, rel });
    }
  }
  function collectExtractFiles(outDir) {
    const all = []; walkExtractFiles(outDir, '', all);
    const files = []; let total = 0;
    for (const it of all) {
      if (files.length >= 24) break;
      if (!ARCHIVE_EXT_RE.test(path.extname(it.rel).toLowerCase())) continue;
      let size = 0; try { size = fs.statSync(it.full).size; } catch (_) { continue; }
      if (size <= 0 || size > 64 * 1024 * 1024) continue;
      if (total + size > 96 * 1024 * 1024) break;
      try {
        files.push({ name: it.rel, data: fs.readFileSync(it.full).toString('base64') });
        total += size;
      } catch (_) { }
    }
    return files;
  }

  function handleExtractTool(res, method, raw) {
    if (method !== 'POST') return fileErr(res, 405, 'POST only');
    if (!raw || !raw.length) return fileErr(res, 400, 'empty body');
    const j = parseJsonBody(raw);
    if (!j || !j.data) return fileErr(res, 400, 'need data');
    const buf = Buffer.from(String(j.data), 'base64');
    if (!buf.length) return fileErr(res, 400, 'need data');
    if (buf.length > 96 * 1024 * 1024) return fileErr(res, 413, 'archive too large');
    const name = String(j.name || '').toLowerCase();
    let ext = path.extname(name) || '.bin';
    if (name.endsWith('.tar.gz')) ext = '.tar.gz';
    else if (name.endsWith('.tar.bz2')) ext = '.tar.bz2';
    else if (name.endsWith('.tar.xz')) ext = '.tar.xz';
    const isTar = /^\.(tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz)$/.test(ext);
    const seven = resolveTool(['7z', '7zz', '7za'], 'ZXT_7Z');
    const tar = resolveTool(['tar'], 'ZXT_TAR');
    const unzip = resolveTool(['unzip'], 'ZXT_UNZIP');
    if (!seven && !tar && !unzip) return fileErr(res, 200, '这台电脑没找到 7-Zip、tar 或 unzip，先把压缩包解成 zip 再丢（Linux 安装 p7zip-full 或 unzip，macOS 用系统自带 tar/unzip）');
    const dir = makeTempDir('zxtarc_');
    const outDir = path.join(dir, 'out');
    try {
      const input = path.join(dir, 'input' + ext);
      fs.writeFileSync(input, buf);
      const chain = [];
      const add7 = () => { if (seven) chain.push({ kind: '7z', tool: seven, args: ['x', '-y', '-bd', '-bso0', '-bsp0', '-p', '-o' + outDir, input] }); };
      const addTar = () => { if (tar) chain.push({ kind: 'tar', tool: tar, args: ['-xf', input, '-C', outDir] }); };
      const addUnzip = () => { if (unzip) chain.push({ kind: 'unzip', tool: unzip, args: ['-o', input, '-d', outDir] }); };
      if (isTar) { addTar(); add7(); }
      else { add7(); addUnzip(); addTar(); }
      if (!chain.length) return fileErr(res, 200, '这台电脑没找到能解这种压缩包的工具，先解成 zip 或 tar 再丢');
      const errs = [];
      for (const it of chain) {
        rmTempDir(outDir); fs.mkdirSync(outDir, { recursive: true });
        const r = runTool(it.tool, it.args, { timeout: 60000 });
        if (!r.ok) { errs.push(it.kind + '：' + (briefErr(r.err || r.out) || ('退出码 ' + r.status))); continue; }
        const files = collectExtractFiles(outDir);
        if (files.length) return json(res, 200, { ok: true, files });
        errs.push(it.kind + '：压缩包里没有能读的文件');
      }
      return fileErr(res, 200, '解压失败：' + (briefErr(errs.join('；')) || '压缩包里没有能读的文件'));
    } finally { rmTempDir(dir); }
  }

  /* ---------- 路由 ---------- */
  const handle = async (req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const pathname = u.pathname; const query = u.search ? u.search.slice(1) : '';
      const method = (req.method || 'GET').toUpperCase();
      const headers = {}; for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;

      if (pathname === '/__plugin/sandbox.html') return pluginSandbox(req, res);

      const capPath = pathname;
      const needMax = (capPath === '/api' || capPath.startsWith('/api/') || capPath === '/mcp') ? MAX_API_BODY : (capPath === '/__plugin/call' ? MAX_PLUGIN_BODY : 0);
      const fileMax = FILE_BODY_MAX[capPath] || 0;
      if (needMax && Number(headers['content-length'] || 0) > needMax) {
        const msg = capPath === '/mcp' ? { jsonrpc: '2.0', id: null, error: { code: -32600, message: '请求体太大（上限 4 MB）' } } : (capPath === '/__plugin/call' ? { ok: false, error: '插件桥请求体太大（上限 512 KB）' } : { ok: false, error: '请求体太大（上限 4 MB）' });
        return json(res, 413, msg);
      }
      if (fileMax && Number(headers['content-length'] || 0) > fileMax) return json(res, 413, { ok: false, error: '文件太大' });
      /* 读请求体（普通接口按 32 MB 上限兜底；文件接口按各自的实际上限；流式代理不提前整块读，后面直接流给上游） */
      let raw = Buffer.alloc(0);
      const isProxyPath = pathname === '/proxy' || (/^\/[^/]+\.[^/]+/.test(pathname) && !ASSET_EXT.has(path.extname(pathname).toLowerCase()));
      if (!isProxyPath && !(pathname === '/api' || pathname.startsWith('/api/') || pathname === '/mcp' || pathname === '/__plugin/call') && method !== 'GET' && method !== 'HEAD') {
        try { raw = await readBody(req, fileMax || 32 * 1024 * 1024); } catch (e) { if (e.tooLarge) return json(res, 413, { ok: false, error: fileMax ? '文件太大' : '请求体太大' }); return; }
      } else if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/mcp' || pathname === '/__plugin/call') {
        try { raw = await readBody(req, needMax); } catch (e) { if (e.tooLarge) return json(res, 413, { ok: false, error: '请求体太大' }); return; }
      }

      if (pathname === '/__plugin/call') return pluginCall(req, res, raw);
      if (pathname === '/health') return send(res, 200, 'text/plain; charset=utf-8', 'ok');
      if (pathname === '/mcp/config') return mcpConfig(req, res, query);
      if (pathname === '/mcp/audit') return mcpAudit(req, res, query);
      if (pathname === '/mcp') return mcp(req, res, query, raw);
      if (method === 'OPTIONS') return send(res, 204, 'text/plain', '');
      if (pathname === '/api' || pathname.startsWith('/api/')) return restApi(req, res, method, pathname, query, headers, raw);
      if (pathname === '/ocr') return handleOcrTool(res, method, raw);
      if (pathname === '/image') return handleImageTool(res, method, raw);
      if (pathname === '/office') return handleOfficeTool(res, method, raw);
      if (pathname === '/extract') return handleExtractTool(res, method, raw);
      if (pathname === '/fetch') {
        let target = qval(query, 'url'); if (!target) { const m = /[?&]url=([^&]+)/.exec(query); if (m) { try { target = decodeURIComponent(m[1]); } catch (_) { } } }
        return fetchPage(res, target);
      }
      if (pathname === '/proxy') {
        let target = qval(query, 'url'); if (!target) { const m = /[?&]url=([^&]+)/.exec(query); if (m) { try { target = decodeURIComponent(m[1]); } catch (_) { } } }
        if (!target) return json(res, 400, { error: 'missing url' });
        let body = Buffer.alloc(0);
        if (method !== 'GET' && method !== 'HEAD') {
          try { body = await readBody(req, 64 * 1024 * 1024); } catch (e) { if (e.tooLarge) return json(res, 413, { error: '请求体太大（上限 64 MB）' }); return; }
        }
        return proxyUrl(req, res, target, headers, body);
      }
      const first = pathname.replace(/^\/+/, '').split('/')[0];
      if (first.indexOf('.') > 0 && !ASSET_EXT.has(path.extname(pathname).toLowerCase())) {
        let body = Buffer.alloc(0);
        if (method !== 'GET' && method !== 'HEAD') {
          try { body = await readBody(req, 64 * 1024 * 1024); } catch (e) { if (e.tooLarge) return json(res, 413, { error: '请求体太大（上限 64 MB）' }); return; }
        }
        const target = 'https://' + pathname.replace(/^\/+/, '') + (query ? '?' + query : '');
        return proxyUrl(req, res, target, headers, body);
      }
      if (method !== 'GET' && method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');
      return serveFile(req, res, pathname);
    } catch (e) {
      log('server error: ' + (e && e.stack || e));
      if (!res.headersSent) { try { json(res, 500, { ok: false, error: '内部错误：' + String(e && e.message || e) }); } catch (_) { } }
      else { try { res.destroy(); } catch (_) { } }
    }
  };

  const server = http.createServer((req, res) => { handle(req, res); });
  state.server = server;
  server.on('connection', (sock) => { state.sockets.add(sock); sock.on('close', () => state.sockets.delete(sock)); });

  const tryListen = (port) => new Promise((resolve, reject) => {
    const onErr = (e) => { server.removeListener('listening', onOk); reject(e); };
    const onOk = () => { server.removeListener('error', onErr); resolve(); };
    server.once('error', onErr); server.once('listening', onOk);
    server.listen(port, '127.0.0.1');
  });

  const api = {
    server,
    get port() { return state.port; },
    get token() { return state.token; },
    get pluginToken() { return state.pluginToken; },
    get readOnly() { return state.readOnly; },
    pluginBridgeUrl,
    get mcpUrl() { return mcpUrl(); },
    get mcpAuditUrl() { return mcpAuditUrl(); },
    get mcpConfigUrl() { return mcpConfigUrl(); },
    dataDir,
    async start(preferredPort) {
      if (Number(preferredPort) === 0) {
        await tryListen(0); state.port = server.address().port;
        try { fs.writeFileSync(urlFile, mcpUrl(), 'utf8'); } catch (_) { }
        return state.port;
      }
      const startPort = Number(preferredPort) || 8787;
      let lastErr = null;
      for (let p = startPort; p < startPort + 33; p++) {
        try { await tryListen(p); state.port = p; lastErr = null; break; } catch (e) { lastErr = e; if (e && e.code !== 'EADDRINUSE' && e.code !== 'EACCES') break; }
      }
      if (lastErr) {
        for (let i = 0; i < 3; i++) {
          try { await tryListen(0); state.port = server.address().port; lastErr = null; break; } catch (e) { lastErr = e; }
        }
      }
      if (lastErr) throw lastErr;
      try { fs.writeFileSync(urlFile, mcpUrl(), 'utf8'); } catch (_) { }
      return state.port;
    },
    rotateToken() {
      state.token = newToken();
      try { fs.writeFileSync(path.join(dataDir, 'mcp-token.txt'), state.token, 'utf8'); } catch (_) { }
      try { fs.writeFileSync(urlFile, mcpUrl(), 'utf8'); } catch (_) { }
      return state.token;
    },
    async close() {
      for (const s of state.sockets) { try { s.destroy(); } catch (_) { } }
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
  return api;
}

module.exports = { createZxtServer, API_VERSION, REST_ROUTES, ALLOWED_HOSTS, WRITE_TOOLS, allowedProxy, allowedRead, isPrivateHost };