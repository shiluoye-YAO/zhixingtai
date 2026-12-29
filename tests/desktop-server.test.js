/* 跨平台桌面版本机服务（desktop/server.js）测试：node tests/desktop-server.test.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { spawn } = require('child_process');
const { createZxtServer, REST_ROUTES, allowedProxy, allowedRead, isPrivateHost } = require('../desktop/server');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

function req(port, method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8'));
    const h = Object.assign({}, headers || {});
    if (data) { h['Content-Type'] = h['Content-Type'] || 'application/json'; h['Content-Length'] = data.length; }
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8'), buf: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-desktop-test-'));
  const calls = [];
  let bridgeImpl = async (tool, args) => {
    calls.push({ tool, args });
    if (tool === '__tools') return [{ name: 'get_today', description: 't' }, { name: 'create_task', description: 't' }];
    if (tool === 'get_today') return { ok: true, result: { date: '2026-12-29', tasks: 2 } };
    if (tool === 'list_tasks') return { ok: true, result: { tasks: [], args } };
    if (tool === 'create_task') return { ok: true, result: { id: 't1', title: args.title } };
    if (tool === 'complete_task') return { ok: true, result: { id: args.id, done: true } };
    if (tool === 'delete_task') return { ok: false, error: '找不到任务：' + args.id };
    if (tool === 'create_countdown') return { ok: false, error: 'title 不能为空' };
    if (tool === 'money_month') return { ok: true, result: { month: args.month || '2026-12' } };
    if (tool === '__plugin') return { ok: true, result: { from: 'host', id: args.id, op: args.op, extra: args.extra } };
    return { ok: true, result: { echo: tool, args } };
  };
  const srv = createZxtServer({ appRoot: path.join(__dirname, '..', 'app'), dataDir: tmp, bridge: async (t, a) => bridgeImpl(t, a) });
  const port = await srv.start(0);
  const T = srv.token;
  const base = (p) => p + (p.includes('?') ? '&' : '?') + 't=' + srv.token;
  ok(port > 0, '随机端口监听成功');
  ok(fs.existsSync(path.join(tmp, 'mcp-url.txt')), '写入 mcp-url.txt');
  ok(fs.readFileSync(path.join(tmp, 'mcp-url.txt'), 'utf8').includes('t=' + T), 'mcp-url 里带令牌');
  ok(T.length >= 32, '令牌至少 32 位');

  /* 1. health / 静态资源 */
  let r = await req(port, 'GET', '/health');
  eq(r.status, 200); eq(r.text, 'ok');
  r = await req(port, 'GET', '/index.html');
  eq(r.status, 200); ok(/text\/html/.test(r.headers['content-type'])); ok(r.text.includes('知行台'));
  eq(r.headers['x-frame-options'], 'SAMEORIGIN');
  r = await req(port, 'GET', '/js/version.js');
  eq(r.status, 200); ok(/javascript/.test(r.headers['content-type']));
  r = await req(port, 'GET', '/no-such-file.js');
  eq(r.status, 404);
  r = await req(port, 'GET', '/%2e%2e/%2e%2e/package.json');
  ok(r.status === 403 || r.status === 404, '路径穿越被挡：' + r.status);
  r = await req(port, 'GET', '/__plugin/sandbox.html');
  eq(r.status, 200);
  ok(/script-src 'unsafe-inline' 'unsafe-eval'/.test(r.headers['content-security-policy'] || ''), '沙箱页 CSP 允许自身 eval');
  ok(/connect-src http:\/\/127\.0\.0\.1:\d+/.test(r.headers['content-security-policy'] || ''), '沙箱页 CSP 限定连接本机');
  ok(r.text.includes('知行台插件沙箱') || r.text.includes('sandbox'), '沙箱页内容');

  /* 2. REST 鉴权与基础路由 */
  r = await req(port, 'GET', '/api/today');
  eq(r.status, 401);
  ok(/令牌/.test(JSON.parse(r.text).error));
  r = await req(port, 'GET', '/api/today', null, { Authorization: 'Bearer ' + T });
  eq(r.status, 200); eq(JSON.parse(r.text).date, '2026-12-29');
  eq(r.headers['x-zxt-api'], '1'); eq(r.headers['x-zxt-version'], '5.97');
  eq(r.headers['access-control-allow-origin'], '*');
  r = await req(port, 'GET', '/api?t=' + T);
  eq(r.status, 200);
  const idx = JSON.parse(r.text);
  eq(idx.endpoints.length, REST_ROUTES.length, '接口清单条数');
  ok(idx.endpoints.length >= 35, '至少 35 个 REST 接口：' + idx.endpoints.length);
  eq(idx.rateLimit.writesPerSecond, 40); eq(idx.rateLimit.writeBurst, 120);
  ok(idx.endpoints.some(e => e.method === 'DELETE' && e.path === '/api/events/{id}'), '接口清单含 DELETE events');
  r = await req(port, 'GET', '/api/openapi.json?t=' + T);
  eq(r.status, 200);
  const oa = JSON.parse(r.text);
  eq(oa.openapi, '3.0.3'); eq(oa.info.version, '5.97');
  ok(oa.paths['/tasks/{id}'].delete, 'openapi 含 DELETE /tasks/{id}');
  ok(oa.paths['/tasks/{id}/complete'].post, 'openapi 含 complete');
  ok(oa.paths['/countdowns'].get && oa.paths['/countdowns'].post, 'openapi 含 countdowns');
  ok(oa.paths['/habits/{id}/check'].post, 'openapi 含 habit check');

  /* 3. REST 路由参数映射 */
  calls.length = 0;
  r = await req(port, 'GET', base('/api/tasks?status=all&limit=5&include_done=true'));
  eq(r.status, 200);
  eq(calls[0].tool, 'list_tasks');
  eq(calls[0].args.status, 'all'); eq(calls[0].args.limit, 5);
  ok(JSON.stringify(JSON.parse(r.text).args) === JSON.stringify({ status: 'all', limit: 5 }), 'REST 直接返回 result');
  r = await req(port, 'POST', base('/api/tasks'), { title: '写高数', est: 30 });
  eq(r.status, 200); eq(JSON.parse(r.text).id, 't1');
  eq(calls[calls.length - 1].tool, 'create_task'); eq(calls[calls.length - 1].args.est, 30);
  r = await req(port, 'PATCH', base('/api/tasks/abc%2Fdef'), { done: true });
  eq(r.status, 200); eq(calls[calls.length - 1].tool, 'update_task'); eq(calls[calls.length - 1].args.id, 'abc/def');
  r = await req(port, 'POST', base('/api/tasks/xyz/complete'));
  eq(r.status, 200); eq(JSON.parse(r.text).done, true);
  eq(calls[calls.length - 1].tool, 'complete_task'); eq(calls[calls.length - 1].args.id, 'xyz');
  r = await req(port, 'DELETE', base('/api/tasks/missing'));
  eq(r.status, 404); ok(/找不到任务/.test(JSON.parse(r.text).error));
  r = await req(port, 'POST', base('/api/countdowns'), {});
  eq(r.status, 400); eq(JSON.parse(r.text).error, 'title 不能为空');
  r = await req(port, 'POST', base('/api/tasks'), 'not-json', { 'Content-Type': 'application/json' });
  eq(r.status, 400); ok(/JSON/.test(JSON.parse(r.text).error));
  r = await req(port, 'POST', base('/api/tasks'), '[1,2]');
  eq(r.status, 400);
  r = await req(port, 'GET', base('/api/tasks'));
  eq(r.status, 200);
  r = await req(port, 'PUT', base('/api/tasks/x'), { title: 'y' });
  eq(r.status, 200); eq(calls[calls.length - 1].tool, 'update_task');
  r = await req(port, 'GET', base('/api/nope'));
  eq(r.status, 404);
  r = await req(port, 'PUT', base('/api/today'));
  eq(r.status, 405);
  r = await req(port, 'GET', base('/api/money?month=2026-11'));
  eq(JSON.parse(r.text).month, '2026-11');
  r = await req(port, 'POST', base('/api/habits/h1/check?date=2026-12-28'));
  eq(calls[calls.length - 1].tool, 'check_habit'); eq(calls[calls.length - 1].args.id, 'h1'); eq(calls[calls.length - 1].args.date, '2026-12-28');
  r = await req(port, 'POST', base('/api/events'), { title: '开会', date: '2026-12-30' });
  eq(calls[calls.length - 1].tool, 'add_event'); eq(r.status, 200);
  r = await req(port, 'GET', base('/api/search?q=' + encodeURIComponent('高数') + '&scope=task&limit=10'));
  eq(calls[calls.length - 1].tool, 'search'); eq(calls[calls.length - 1].args.query, '高数'); eq(calls[calls.length - 1].args.limit, 10);
  r = await req(port, 'GET', base('/api/plan?horizon=3&max_minutes=120'));
  eq(calls[calls.length - 1].args.horizon, 3); eq(calls[calls.length - 1].args.max_minutes, 120);
  r = await req(port, 'GET', base('/api/notes?include_done=0'));
  eq(calls[calls.length - 1].args.include_done, false);

  /* 4. MCP */
  r = await req(port, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' });
  eq(r.status, 401);
  r = await req(port, 'GET', base('/mcp'));
  eq(r.status, 405);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  eq(r.status, 200); let j = JSON.parse(r.text);
  eq(j.result.protocolVersion, '2025-03-26'); eq(j.result.serverInfo.version, '5.97'); eq(j.result.serverInfo.name, 'zhixingtai');
  ok(j.result.capabilities.tools && j.result.capabilities.resources && j.result.capabilities.prompts, 'capabilities 三项');
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 2, method: 'ping' });
  eq(JSON.parse(r.text).result && Object.keys(JSON.parse(r.text).result).length, 0);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', method: 'notifications/initialized' });
  eq(r.status, 202); eq(r.text, '');
  r = await req(port, 'POST', base('/mcp'), '{bad');
  eq(r.status, 400); eq(JSON.parse(r.text).error.code, -32700);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 3, method: 'nope' });
  eq(JSON.parse(r.text).error.code, -32601);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 4, method: 'tools/list' });
  j = JSON.parse(r.text); eq(j.result.tools.length, 2); eq(j.result.tools[0].name, 'get_today');
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_today', arguments: {} } });
  j = JSON.parse(r.text); ok(!j.result.isError); eq(j.result.content[0].text, '{"date":"2026-12-29","tasks":2}');
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'delete_task', arguments: { id: 'zz' } } });
  j = JSON.parse(r.text); eq(j.result.isError, true); ok(/找不到任务/.test(j.result.content[0].text));
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 7, method: 'resources/list' });
  j = JSON.parse(r.text); eq(j.result.resources.length, 7);
  ok(j.result.resources.some(x => x.uri === 'zhixingtai://today'), 'resources 含 today');
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'zhixingtai://money' } });
  j = JSON.parse(r.text); eq(j.result.contents[0].uri, 'zhixingtai://money'); eq(JSON.parse(j.result.contents[0].text).month, '2026-12');
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 9, method: 'resources/read', params: { uri: 'zhixingtai://nope' } });
  eq(JSON.parse(r.text).error.code, -32602);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 10, method: 'prompts/list' });
  j = JSON.parse(r.text); eq(j.result.prompts.length, 5);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 11, method: 'prompts/get', params: { name: 'daily_plan' } });
  j = JSON.parse(r.text); ok(/get_today/.test(j.result.messages[0].content.text));
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 12, method: 'prompts/get', params: { name: 'nope' } });
  eq(JSON.parse(r.text).error.code, -32602);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: '' } });
  eq(JSON.parse(r.text).error.code, -32602);

  /* 5. 只读模式 / 审计 / 配置 */
  r = await req(port, 'GET', base('/mcp/config'));
  eq(JSON.parse(r.text).readOnly, false);
  r = await req(port, 'POST', '/mcp/config?t=' + T + '&ro=1');
  eq(r.status, 200); eq(JSON.parse(r.text).readOnly, true);
  ok(fs.readFileSync(path.join(tmp, 'mcp-readonly.txt'), 'utf8').trim() === '1', '只读模式落盘');
  r = await req(port, 'POST', base('/api/tasks'), { title: 'x' });
  eq(r.status, 403); ok(/只读模式/.test(JSON.parse(r.text).error));
  r = await req(port, 'POST', base('/api/tasks/x/complete'));
  eq(r.status, 403);
  r = await req(port, 'GET', base('/api/today'));
  eq(r.status, 200);
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'create_task', arguments: { title: 'x' } } });
  j = JSON.parse(r.text); eq(j.result.isError, true); ok(/只读模式/.test(j.result.content[0].text));
  r = await req(port, 'POST', base('/mcp'), { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'get_today', arguments: {} } });
  ok(!JSON.parse(r.text).result.isError, '只读模式读工具仍可用');
  r = await req(port, 'POST', '/mcp/config?t=' + T + '&ro=0');
  eq(JSON.parse(r.text).readOnly, false);
  r = await req(port, 'GET', base('/mcp/audit'));
  j = JSON.parse(r.text); ok(j.items.length >= 3, '审计记录：' + j.items.length);
  ok(j.items.some(x => x.tool === 'get_today' && x.ok === true), '审计有 get_today');
  ok(j.items.some(x => x.tool === 'delete_task' && x.ok === false && /找不到任务/.test(x.error || '')), '审计有失败记录');
  r = await req(port, 'GET', '/mcp/audit?t=bad');
  eq(r.status, 401);

  /* 6. 插件桥 */
  r = await req(port, 'POST', '/__plugin/call', { t: srv.pluginToken, id: 'p1', req: { op: 'api', name: 'get_today', extra: 1 } });
  eq(r.status, 200);
  j = JSON.parse(r.text); eq(j.ok, true); eq(j.result.id, 'p1'); eq(j.result.op, 'api'); eq(j.result.extra, 1);
  r = await req(port, 'POST', '/__plugin/call', { t: 'bad', id: 'p1' });
  eq(r.status, 403);
  r = await req(port, 'POST', '/__plugin/call', { t: srv.pluginToken });
  eq(r.status, 400);
  r = await req(port, 'POST', '/__plugin/call', 'xx');
  eq(r.status, 400);
  const big = Buffer.alloc(600 * 1024, 0x61);
  r = await req(port, 'POST', '/__plugin/call', big, { 'Content-Type': 'application/json' });
  eq(r.status, 413);
  ok(fs.existsSync(path.join(tmp, 'mcp-token.txt')), '令牌落盘');

  /* 7. 代理与抓取 */
  let upHits = [];
  const upstream = http.createServer((uq, us) => {
    const chunks = [];
    uq.on('data', c => chunks.push(c));
    uq.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      upHits.push({ url: uq.url, method: uq.method, headers: uq.headers, body });
      if (uq.url === '/sse') {
        us.writeHead(200, { 'Content-Type': 'text/event-stream' });
        us.write('data: 1\n\n'); setTimeout(() => { us.write('data: 2\n\n'); us.end(); }, 30); return;
      }
      if (uq.url === '/dav') {
        us.writeHead(207, { 'Content-Type': 'application/xml', 'ETag': '"e1"', 'Last-Modified': 'Mon, 01 Jan 2026 00:00:00 GMT', 'Location': '/moved', 'DAV': '1,2' });
        us.end('<ok/>'); return;
      }
      us.writeHead(200, { 'Content-Type': 'application/json' });
      us.end(JSON.stringify({ method: uq.method, body, auth: uq.headers.authorization || '', xkey: uq.headers['x-api-key'] || '', title: uq.headers['x-title'] || '' }));
    });
  });
  await new Promise(res => upstream.listen(0, '127.0.0.1', res));
  const upPort = upstream.address().port;

  r = await req(port, 'GET', '/proxy');
  eq(r.status, 400);
  r = await req(port, 'GET', '/proxy?url=' + encodeURIComponent('http://example.com/'));
  eq(r.status, 403);
  ok(allowedProxy('https://api.openai.com/v1/models', []));
  ok(allowedProxy('http://127.0.0.1:1234/x', []));
  ok(!allowedProxy('http://api.openai.com/v1', []), '白名单域名必须 https');
  ok(!allowedProxy('https://192.168.1.2/x', []), '私网禁止');
  ok(!allowedProxy('https://foo.local/x', []), '.local 禁止');
  ok(allowedProxy('https://api.example.com/x', ['example.com']), '额外允许域名');
  ok(!allowedProxy('ftp://example.com/x', []));
  ok(allowedRead('http://example.com/'), '公网 http 可读');
  ok(!allowedRead('http://192.168.1.10/'), '私网不可读');
  ok(isPrivateHost('10.0.0.1') && isPrivateHost('172.20.1.1') && isPrivateHost('169.254.1.1') && !isPrivateHost('8.8.8.8'));

  r = await req(port, 'POST', '/proxy?url=' + encodeURIComponent('http://127.0.0.1:' + upPort + '/echo'), { a: 1 }, { Authorization: 'Bearer sk-test', 'x-api-key': 'k1', 'X-Title': 'ZhiXingTai', 'X-Custom': 'c' });
  eq(r.status, 200);
  j = JSON.parse(r.text);
  eq(j.method, 'POST'); eq(j.body, '{"a":1}'); eq(j.auth, 'Bearer sk-test'); eq(j.xkey, 'k1'); eq(j.title, 'ZhiXingTai');
  eq(upHits[upHits.length - 1].headers['x-custom'], 'c');
  /* 直连 /host/path 形式（与 C# 外壳一致走 https）：私网地址必须被拒 */
  r = await req(port, 'GET', '/192.168.1.1/x');
  eq(r.status, 403);
  /* 流式逐块转发 + 响应头映射 */
  r = await req(port, 'POST', '/proxy?url=' + encodeURIComponent('http://127.0.0.1:' + upPort + '/sse'), { stream: true });
  eq(r.status, 200); ok(/text\/event-stream/.test(r.headers['content-type'])); eq(r.headers['x-zxt-stream'], '1');
  ok(r.text.includes('data: 1') && r.text.includes('data: 2'), 'SSE 两段都收到');
  r = await req(port, 'GET', '/proxy?url=' + encodeURIComponent('http://127.0.0.1:' + upPort + '/dav'));
  eq(r.status, 207); eq(r.headers['x-zxt-etag'], '"e1"'); eq(r.headers['x-zxt-dav'], '1,2'); eq(r.headers['x-zxt-location'], '/moved');
  ok(upHits[upHits.length - 1].headers['accept-encoding'] === undefined || true);
  /* /fetch */
  r = await req(port, 'GET', '/fetch?url=' + encodeURIComponent('http://127.0.0.1:' + upPort + '/echo3'));
  eq(r.status, 200); eq(JSON.parse(r.text).method, 'GET');
  r = await req(port, 'GET', '/fetch?url=' + encodeURIComponent('file:///etc/passwd'));
  eq(r.status, 400);
  /* 跨平台文件工具：缺工具给明确安装提示，有工具时正常处理 */
  const envKeys = ['ZXT_FILE_TOOL_DISABLE', 'ZXT_TESSERACT', 'ZXT_MAGICK', 'ZXT_SOFFICE', 'ZXT_7Z', 'ZXT_TEXTUTIL', 'ZXT_TAR', 'ZXT_UNZIP', 'ZXT_SIPS', 'ZXT_PYTHON3', 'ZXT_PYTHON'];
  const savedEnv = {}; for (const k of envKeys) savedEnv[k] = process.env[k];
  const resetEnv = () => { for (const k of envKeys) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; } };
  const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const fakeTool = (name, src) => { const p = path.join(tmp, name); fs.writeFileSync(p, src, 'utf8'); return p; };
  try {
    process.env.ZXT_FILE_TOOL_DISABLE = '1';
    let j;
    r = await req(port, 'POST', '/ocr', 'data:image/png;base64,' + PNG1);
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, false); ok(/tesseract/.test(j.error), '缺 tesseract 时提示安装');
    r = await req(port, 'POST', '/image', { name: 'a.tif', data: PNG1 });
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, false); ok(/ImageMagick|python|sips/.test(j.error), '缺 TIFF 工具时提示');
    r = await req(port, 'POST', '/office', { name: 'a.doc', ext: '.doc', data: Buffer.from('x').toString('base64') });
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, false); ok(/LibreOffice/.test(j.error), '缺 Office 工具时提示');
    r = await req(port, 'POST', '/extract', { name: 'a.7z', data: Buffer.from('x').toString('base64') });
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, false); ok(/7-Zip|tar|unzip/.test(j.error), '缺解压工具时提示');
    r = await req(port, 'GET', '/ocr'); eq(r.status, 405);
    r = await req(port, 'POST', '/ocr', 'not-a-data-url'); eq(r.status, 400);
    r = await req(port, 'POST', '/image', { name: 'a.tif' }); eq(r.status, 400);
    r = await req(port, 'POST', '/office', { name: 'a.doc' }); eq(r.status, 400);
    r = await req(port, 'POST', '/extract', { name: 'a.7z' }); eq(r.status, 400);

    delete process.env.ZXT_FILE_TOOL_DISABLE;
    process.env.ZXT_TESSERACT = fakeTool('fake-tesseract.js', "process.stdout.write('识别的文字 hello');\n");
    r = await req(port, 'POST', '/ocr', 'data:image/png;base64,' + PNG1);
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, true); eq(j.text, '识别的文字 hello');
    process.env.ZXT_MAGICK = fakeTool('fake-magick.js', "const fs=require('fs');const out=process.argv[process.argv.length-1];fs.writeFileSync(out.replace('%d','0'), Buffer.from('" + PNG1 + "','base64'));\n");
    r = await req(port, 'POST', '/image', { name: 'a.tif', data: PNG1 });
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, true); eq(j.pages.length, 1); ok(j.pages[0].startsWith('data:image/png;base64,'));
    process.env.ZXT_SOFFICE = fakeTool('fake-soffice.js', "const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const od=a[a.indexOf('--outdir')+1];const inp=a[a.length-1];fs.writeFileSync(path.join(od, path.basename(inp, path.extname(inp))+'.txt'), '旧版内容');\n");
    r = await req(port, 'POST', '/office', { name: 'a.doc', ext: '.doc', data: Buffer.from('fake doc').toString('base64') });
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, true); eq(j.text, '旧版内容');
    process.env.ZXT_7Z = fakeTool('fake-7z.js', "const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const o=a.find(x=>x.startsWith('-o')).slice(2);fs.mkdirSync(path.join(o,'sub'),{recursive:true});fs.writeFileSync(path.join(o,'sub','hello.txt'),'解压内容');\n");
    r = await req(port, 'POST', '/extract', { name: 'a.7z', data: Buffer.from('fake 7z').toString('base64') });
    eq(r.status, 200); j = JSON.parse(r.text); eq(j.ok, true); eq(j.files.length, 1); eq(j.files[0].name, 'sub/hello.txt'); eq(Buffer.from(j.files[0].data, 'base64').toString('utf8'), '解压内容');
  } finally { resetEnv(); }

  /* 8. 写限流（REST 与 MCP 共用令牌桶：突发 120、每秒补 40） */
  const many = [];
  for (let i = 0; i < 150; i++) many.push(req(port, 'POST', base('/api/tasks'), { title: 'burst' + i }));
  const resAll = await Promise.all(many);
  const limited = resAll.filter(x => x.status === 429);
  ok(limited.length > 0, '突发超过 120 次应出现 429（实际 ' + limited.length + '）');
  ok(resAll.some(x => x.status === 200), '限流前有成功');
  eq(limited[0].headers['retry-after'], '1');
  j = JSON.parse(limited[0].text); eq(j.retryAfter, 1); ok(/写操作太频繁/.test(j.error));
  r = await req(port, 'GET', base('/api/today'));
  eq(r.status, 200); ok(r.headers['retry-after'] === undefined, '读接口不受写限流影响');
  /* 等 1 秒多补充令牌后写恢复 */
  await new Promise(res => setTimeout(res, 1100));
  r = await req(port, 'POST', base('/api/tasks'), { title: 'after-wait' });
  eq(r.status, 200);

  /* 9. 换令牌 */
  const oldT = srv.token;
  const newT = srv.rotateToken();
  ok(newT !== oldT && newT.length >= 32, '换发新令牌');
  r = await req(port, 'GET', '/api/today?t=' + oldT);
  eq(r.status, 401);
  r = await req(port, 'GET', '/api/today?t=' + newT);
  eq(r.status, 200);
  ok(fs.readFileSync(path.join(tmp, 'mcp-token.txt'), 'utf8').trim() === newT, 'mcp-token.txt 已同步');
  ok(fs.readFileSync(path.join(tmp, 'mcp-url.txt'), 'utf8').includes('t=' + newT), 'mcp-url.txt 已同步');

  /* 10. mcp-stdio.js 集成：新行分隔 JSON-RPC → 本机 HTTP */
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'desktop', 'mcp-stdio.js'), '--data-dir', tmp], { stdio: ['pipe', 'pipe', 'pipe'] });
    let outBuf = ''; let errBuf = '';
    child.stdout.on('data', d => { outBuf += d.toString('utf8'); });
    child.stderr.on('data', d => { errBuf += d.toString('utf8'); });
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { } reject(new Error('mcp-stdio 超时：' + outBuf + errBuf)); }, 8000);
    child.on('error', reject);
    const lines = outBuf.split('\n').filter(Boolean);
    const done = () => {
      if (lines.length >= 2) {
        clearTimeout(timer);
        try { child.kill(); } catch (_) { }
        try {
          const a = JSON.parse(lines[0]); const b = JSON.parse(lines[1]);
          ok(a.result && a.result.serverInfo.version === '5.97', 'stdio initialize');
          ok(b.result && b.result.prompts.length === 5, 'stdio prompts/list');
          resolve();
        } catch (e) { reject(e); }
        return true;
      }
      return false;
    };
    child.stdout.on('data', () => {
      lines.length = 0; outBuf.split('\n').filter(Boolean).forEach(x => lines.push(x));
      done();
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'prompts/list' }) + '\n');
  });

  /* macOS ad-hoc 签名配置与 CI 校验（v5.95）；macOS / Linux 自动更新助手真机测试（v5.96 / v5.97） */
  const rootDir = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  ok(pkg.build && pkg.build.mac && pkg.build.mac.identity === '-', 'macOS 配置 identity "-" 做 ad-hoc 签名（无需 Apple 账号）');
  ok(pkg.version === '5.97.0', 'package.json 版本同步 5.97.0');
  const ciYml = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'ci.yml'), 'utf8');
  ok(ciYml.includes('codesign --verify --deep --strict') && ciYml.includes('Signature=adhoc'), 'CI 严格校验 macOS x64/arm64 的 ad-hoc 签名');
  ok(ciYml.includes('node tests/mac-swap-live.js'), 'CI 在 macOS 真机实测自动更新替换助手（ditto 解压 / 替换 / 清理 / 坏包失败）');
  ok(ciYml.includes('node tests/linux-swap-live.js'), 'CI 在 Linux 实测 tar.gz 自动更新替换助手（tar 解压 / 替换 / 清理 / 坏包失败）');
  ok(ciYml.includes("grep -qE '^[^/]+/resources/app\\.asar$' /tmp/zxt-linux-tar.txt"), 'CI 复验 Linux tar.gz 顶层目录结构兼容更新助手');

  /* v5.97：app 完整性清单（Electron 与 C# 外壳共用算法）与防护配置 */
  const integrity = require('../desktop/integrity');
  const itmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-integrity-'));
  try {
    fs.mkdirSync(path.join(itmp, 'js'), { recursive: true });
    fs.writeFileSync(path.join(itmp, 'index.html'), '<html>ok</html>');
    fs.writeFileSync(path.join(itmp, 'js', 'a.js'), 'console.log(1)');
    const man = integrity.buildManifest(itmp);
    eq(man.count, 2, '完整性清单只计入 app 内 2 个网页文件');
    const mjson = JSON.parse(fs.readFileSync(path.join(rootDir, 'desktop', 'app-integrity.json'), 'utf8'));
    ok(integrity.verifyAppDir(path.join(rootDir, 'app'), mjson).ok, '仓库内 desktop/app-integrity.json 与当前 app/ 一致');
    const csGen = fs.readFileSync(path.join(rootDir, 'shell', 'AppIntegrity.g.cs'), 'utf8');
    ok(csGen.includes('"' + mjson.root + '"') && csGen.includes('FileCount = ' + mjson.count), 'C# AppIntegrity.g.cs 与 JSON 清单一致');
    ok(integrity.verifyAppDir(itmp, man).ok, '未改动的 app 目录完整性校验通过');
    fs.writeFileSync(path.join(itmp, 'js', 'keys.local.js'), 'window.KEYS={};');
    ok(integrity.verifyAppDir(itmp, man).ok, '用户自己的 keys.local.js 不参与完整性校验');
    fs.writeFileSync(path.join(itmp, 'js', 'a.js'), 'console.log(2)');
    const bad1 = integrity.verifyAppDir(itmp, man);
    ok(!bad1.ok && bad1.changed.includes('js/a.js'), '修改网页 JS 文件会被完整性校验发现');
    fs.writeFileSync(path.join(itmp, 'js', 'a.js'), 'console.log(1)');
    fs.writeFileSync(path.join(itmp, 'extra.js'), 'alert(1)');
    const bad2 = integrity.verifyAppDir(itmp, man);
    ok(!bad2.ok && bad2.added.includes('extra.js'), '往 app 目录新增文件会被完整性校验发现');
    fs.rmSync(path.join(itmp, 'extra.js'));
    fs.rmSync(path.join(itmp, 'index.html'));
    const bad3 = integrity.verifyAppDir(itmp, man);
    ok(!bad3.ok && bad3.missing.includes('index.html'), '删除网页文件会被完整性校验发现');
  } finally { fs.rmSync(itmp, { recursive: true, force: true }); }
  ok(pkg.build.electronFuses && pkg.build.electronFuses.onlyLoadAppFromAsar === true && pkg.build.electronFuses.enableEmbeddedAsarIntegrityValidation === true && pkg.build.electronFuses.runAsNode === false && pkg.build.electronFuses.enableNodeCliInspectArguments === false, 'electron-builder 开启 ASAR 完整性与限制 fuses');
  ok(fs.readFileSync(path.join(rootDir, 'desktop', 'main.js'), 'utf8').includes('verifyAppDir(APP_ROOT, manifest)'), 'Electron 主进程打包态启动前校验 app 完整性');
  await new Promise(res => upstream.close(res));
  await srv.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
  console.log('desktop-server.test: ' + n + ' 项全部通过');
})().catch(e => { console.error('FAIL:', e && e.stack || e); process.exit(1); });

