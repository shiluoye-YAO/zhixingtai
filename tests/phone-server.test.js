/* 跨平台手机传文件服务（desktop/phone-server.js）测试：node tests/phone-server.test.js */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { createPhoneServer, safeName, pageHtml } = require('../desktop/phone-server');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

function req(port, method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));
    const h = Object.assign({}, headers || {});
    if (data && h['Content-Length'] === undefined) h['Content-Length'] = data.length;
    if (data && h['Content-Type'] === undefined) h['Content-Type'] = 'application/octet-stream';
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-phone-test-'));
  const calls = [];
  const phone = createPhoneServer({ inboxDir: path.join(tmp, 'inbox'), onFile: (saved, name, token) => calls.push({ saved, name, token }) });
  const url = await phone.start(0);
  const port = phone.port;
  const T = phone.token;
  ok(port > 0, '手机传文件监听随机端口');
  ok(T.length === 32 && /^[0-9a-f]+$/.test(T), '令牌为 32 位十六进制');
  ok(phone.inboxDir === path.resolve(tmp, 'inbox'), 'inbox 目录解析正确');
  eq(url, 'http://' + require('../desktop/phone-server').lanIPv4() + ':' + port + '/m?t=' + T);
  ok(fs.existsSync(path.join(tmp, 'inbox')), '启动时创建 inbox');

  let r = await req(port, 'GET', '/ping');
  eq(r.status, 200); eq(r.text, 'ok');
  r = await req(port, 'GET', '/m?t=wrong');
  eq(r.status, 403); ok(r.text.includes('链接已过期'));
  r = await req(port, 'GET', '/m?t=' + T);
  eq(r.status, 200); ok(/text\/html/.test(r.headers['content-type'] || '')); ok(r.text.includes('传到知行台')); ok(r.text.includes('id="f"'));
  r = await req(port, 'OPTIONS', '/up');
  eq(r.status, 204); eq(r.headers['access-control-allow-origin'], '*');

  const content = Buffer.from('hello-phone-image-bytes', 'utf8');
  r = await req(port, 'POST', '/up?t=' + T, content, { 'X-File-Name': encodeURIComponent('../../测试 照片.png'), 'Content-Type': 'image/png' });
  eq(r.status, 200); eq(r.headers['access-control-allow-origin'], '*');
  const up = JSON.parse(r.text);
  eq(up.ok, true); eq(up.name, '测试 照片.png'); eq(up.size, content.length);
  eq(calls.length, 1); eq(calls[0].name, '测试 照片.png'); eq(calls[0].token, T);
  ok(/^\d{6}-[0-9a-f]{6}\.png$/.test(calls[0].saved), '保存文件名带时间与随机数');
  ok(fs.existsSync(path.join(phone.inboxDir, calls[0].saved)), '文件写进 inbox');

  r = await req(port, 'GET', '/inbox?t=' + T + '&name=' + encodeURIComponent(calls[0].saved));
  eq(r.status, 200); eq(r.headers['content-type'], 'image/png');
  ok(r.buf.equals(content), '取回内容一致');
  ok(/inline; filename\*=UTF-8''/.test(r.headers['content-disposition'] || ''), '带下载文件名');
  r = await req(port, 'GET', '/inbox?t=' + T + '&name=../secret.txt');
  eq(r.status, 404);
  r = await req(port, 'GET', '/inbox?t=wrong&name=' + calls[0].saved);
  eq(r.status, 403);
  r = await req(port, 'GET', '/inbox?t=' + T + '&name=');
  eq(r.status, 400);

  r = await req(port, 'POST', '/up?t=wrong', content, { 'X-File-Name': 'a.txt' });
  eq(r.status, 403);
  r = await req(port, 'GET', '/up?t=' + T);
  eq(r.status, 405);
  r = await req(port, 'POST', '/up?t=' + T, null, { 'Content-Length': '0' });
  eq(r.status, 413);
  /* 超大文件：只发请求头声明 120MB+，服务端看 Content-Length 就拒绝 */
  const bigStatus = await new Promise((resolve, reject) => {
    const r2 = http.request({ host: '127.0.0.1', port, path: '/up?t=' + T, method: 'POST', headers: { 'Content-Length': '125829121', 'X-File-Name': 'big.bin' } }, (res) => {
      res.resume(); res.on('end', () => { resolve(res.statusCode); try { r2.destroy(); } catch (_) { } });
    });
    r2.on('error', () => { });
    r2.flushHeaders();
    setTimeout(() => reject(new Error('oversize no response')), 3000);
  });
  eq(bigStatus, 413);
  r = await req(port, 'GET', '/nope');
  eq(r.status, 404);

  eq(safeName('../../etc/passwd'), 'passwd');
  eq(safeName('..\\..\\windows\\win.ini'), 'win.ini');
  eq(safeName('....'), '手机文件');
  eq(safeName(''), '手机文件');
  ok(safeName('a'.repeat(120) + '.pdf').length <= 90 && safeName('a'.repeat(120) + '.pdf').endsWith('.pdf'), '超长文件名截断并保留扩展名');
  ok(pageHtml(T).includes('传到知行台'), '页面 HTML 生成');
  ok(!/undefined|null/.test(pageHtml(T)), 'HTML 不含占位错误');

  await phone.stop();
  ok(!phone.listening, 'stop 后状态为未监听');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { }
  console.log('phone-server tests passed: ' + n + ' assertions');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });