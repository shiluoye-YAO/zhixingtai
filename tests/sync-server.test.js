/* 自建同步服务（tools/zxt-sync-server.ps1）集成测试：node tests/sync-server.test.js
   仅 Windows 运行（起真实 PowerShell 进程，用 fetch 走 HTTP 验最小 WebDAV 协议）。
   检查：OPTIONS / Basic 认证 / MKCOL 状态码 / PUT 新建 201 与更新 204 / ETag / If-Match 412 /
   HEAD / 404 / 路径穿越 / PROPFIND / DELETE / 中文路径 / CORS 头。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const { spawn } = require('child_process');

if (process.platform !== 'win32') {
  console.log('自建同步服务测试跳过（仅 Windows 运行 PowerShell 服务端）');
  process.exit(0);
}

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function main() {
  const script = path.join(__dirname, '..', 'tools', 'zxt-sync-server.ps1');
  ok(fs.existsSync(script), '服务端脚本存在');
  const src = fs.readFileSync(script, 'utf8');
  ok(src.indexOf('MKCOL') >= 0 && src.indexOf('If-Match') >= 0, '脚本包含 MKCOL 与 If-Match 处理');
  const bytes = fs.readFileSync(script);
  ok(bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF, '脚本带 UTF-8 BOM（Windows PowerShell 5.1 中文不乱码）');

  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zxt-dav-'));
  const base = `http://127.0.0.1:${port}`;
  const auth = 'Basic ' + Buffer.from('tester:secret123').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Port', String(port), '-User', 'tester', '-Pass', 'secret123', '-DataDir', dataDir, '-MaxMB', '1', '-Quiet'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => { out += String(d); });
  child.stderr.on('data', d => { out += String(d); });

  try {
    /* 等服务起来 */
    let up = false;
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(base + '/', { method: 'OPTIONS' });
        if (r.status === 204) { up = true; break; }
      } catch (_) { }
      if (child.exitCode !== null) break;
      await sleep(250);
    }
    ok(up, '服务已启动并响应 OPTIONS：' + out.slice(0, 300));

    /* 1. OPTIONS 无需认证，带 DAV 与 CORS */
    const opt = await fetch(base + '/', { method: 'OPTIONS' });
    eq(opt.status, 204, 'OPTIONS 返回 204');
    eq(opt.headers.get('dav'), '1', 'OPTIONS 带 DAV: 1');
    ok((opt.headers.get('allow') || '').indexOf('MKCOL') >= 0 && (opt.headers.get('allow') || '').indexOf('PUT') >= 0, 'Allow 列出 MKCOL/PUT');
    ok((opt.headers.get('access-control-allow-methods') || '').indexOf('PROPFIND') >= 0, 'CORS 允许方法含 PROPFIND');
    ok((opt.headers.get('access-control-allow-headers') || '').toLowerCase().indexOf('if-match') >= 0, 'CORS 允许 If-Match 头');

    /* 2. 未认证 / 错密码 → 401 */
    const noAuth = await fetch(base + '/zhixingtai/zxt-sync.json');
    eq(noAuth.status, 401, '未认证 GET 返回 401');
    ok((noAuth.headers.get('www-authenticate') || '').indexOf('Basic') >= 0, '401 带 WWW-Authenticate: Basic');
    const badAuth = await fetch(base + '/zhixingtai/zxt-sync.json', { headers: { Authorization: 'Basic ' + Buffer.from('tester:wrong').toString('base64') } });
    eq(badAuth.status, 401, '错密码返回 401');
    const badMk = await fetch(base + '/zhixingtai/', { method: 'MKCOL' });
    eq(badMk.status, 401, '未认证 MKCOL 返回 401');

    /* 3. MKCOL：创建 / 重复 405 / 父目录不存在 409 */
    const mk = await fetch(base + '/zhixingtai/', { method: 'MKCOL', headers: { Authorization: auth } });
    eq(mk.status, 201, 'MKCOL 新文件夹 201');
    const mk2 = await fetch(base + '/zhixingtai/', { method: 'MKCOL', headers: { Authorization: auth } });
    eq(mk2.status, 405, 'MKCOL 已存在 405');
    const mkBad = await fetch(base + '/a/b/c/', { method: 'MKCOL', headers: { Authorization: auth } });
    eq(mkBad.status, 409, 'MKCOL 父目录不存在 409');
    ok(fs.existsSync(path.join(dataDir, 'zhixingtai')), '文件夹真的建在数据目录里');

    /* 4. PUT 新建 201 + ETag；GET 原文与 ETag；HEAD 无正文 */
    const file = base + '/zhixingtai/zxt-sync.json';
    const env1 = JSON.stringify({ v: 0, payload: { schema: 1, savedAt: 1000, note: '第一版' } });
    const put1 = await fetch(file, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: env1 });
    eq(put1.status, 201, 'PUT 新建返回 201');
    const etag1 = put1.headers.get('etag');
    ok(etag1 && etag1.startsWith('"') && etag1.endsWith('"'), 'ETag 是带引号的字符串');
    eq(put1.headers.get('x-zxt-etag'), etag1, 'X-Zxt-ETag 与 ETag 一致');
    const get1 = await fetch(file, { headers: { Authorization: auth } });
    eq(get1.status, 200, 'GET 返回 200');
    eq(await get1.text(), env1, 'GET 读回原文');
    eq(get1.headers.get('etag'), etag1, 'GET 返回同一 ETag');
    eq(get1.headers.get('access-control-allow-origin'), '*', 'GET 带 CORS 头');
    const head1 = await fetch(file, { method: 'HEAD', headers: { Authorization: auth } });
    eq(head1.status, 200, 'HEAD 返回 200');
    eq(await head1.text(), '', 'HEAD 无正文');
    eq(head1.headers.get('etag'), etag1, 'HEAD 带 ETag');
    eq(Number(head1.headers.get('content-length')), Buffer.byteLength(env1), 'HEAD Content-Length 正确');

    /* 5. If-Match 乐观锁：错的 412；对的更新 204；旧 ETag 再写 412 */
    const env2 = JSON.stringify({ v: 0, payload: { schema: 1, savedAt: 2000, note: '第二版' } });
    const putWrong = await fetch(file, { method: 'PUT', headers: { Authorization: auth, 'If-Match': '"not-the-etag"' }, body: env2 });
    eq(putWrong.status, 412, 'If-Match 不匹配返回 412');
    eq(await (await fetch(file, { headers: { Authorization: auth } })).text(), env1, '412 后文件未被覆盖');
    const put2 = await fetch(file, { method: 'PUT', headers: { Authorization: auth, 'If-Match': etag1 }, body: env2 });
    eq(put2.status, 204, 'If-Match 匹配时更新返回 204');
    const etag2 = put2.headers.get('etag');
    ok(etag2 && etag2 !== etag1, '内容变了 ETag 也变');
    const putOld = await fetch(file, { method: 'PUT', headers: { Authorization: auth, 'If-Match': etag1 }, body: env1 });
    eq(putOld.status, 412, '用过期的 ETag 再写返回 412');
    const get2 = await fetch(file, { headers: { Authorization: auth } });
    eq(await get2.text(), env2, '最终文件是第二版');
    eq(get2.headers.get('etag'), etag2, '最终 ETag 是第二版');

    /* 6. 覆盖不带 If-Match 直接 PUT 也允许 */
    const put3 = await fetch(file, { method: 'PUT', headers: { Authorization: auth }, body: env1 });
    eq(put3.status, 204, '不带 If-Match 覆盖返回 204');

    /* 7. 404 / 缺父目录 409 / 路径穿越 400 */
    eq((await fetch(base + '/zhixingtai/nope.json', { headers: { Authorization: auth } })).status, 404, '不存在文件 GET 404');
    eq((await fetch(base + '/zhixingtai/nope.json', { method: 'HEAD', headers: { Authorization: auth } })).status, 404, '不存在文件 HEAD 404');
    eq((await fetch(base + '/missing/x.json', { method: 'PUT', headers: { Authorization: auth }, body: 'x' })).status, 409, 'PUT 到不存在的文件夹 409');
    const trav = await fetch(base + '/zhixingtai/..%2f..%2fevil.txt', { method: 'PUT', headers: { Authorization: auth }, body: 'evil' });
    eq(trav.status, 400, '编码的 ../ 路径穿越被拦 400');
    ok(!fs.existsSync(path.join(dataDir, '..', 'evil.txt')) && !fs.existsSync(path.join(dataDir, 'evil.txt')), '数据目录外没有写出文件');
    eq((await fetch(base + '/..%2f..%2fevil.txt', { headers: { Authorization: auth } })).status, 400, 'GET 路径穿越 400');

    /* 8. 中文文件名（URL 编码）往返 */
    const cnPath = base + '/zhixingtai/' + encodeURIComponent('同步测试.json');
    const putCn = await fetch(cnPath, { method: 'PUT', headers: { Authorization: auth }, body: '{"a":1}' });
    eq(putCn.status, 201, '中文文件名 PUT 201');
    eq(await (await fetch(cnPath, { headers: { Authorization: auth } })).text(), '{"a":1}', '中文文件名 GET 往返');

    /* 9. PROPFIND 207：列目录与文件属性 */
    const prop = await fetch(base + '/zhixingtai/', { method: 'PROPFIND', headers: { Authorization: auth, Depth: '1' } });
    eq(prop.status, 207, 'PROPFIND 目录返回 207');
    ok((prop.headers.get('content-type') || '').indexOf('xml') >= 0, 'PROPFIND 返回 XML');
    const xml = await prop.text();
    ok(xml.indexOf('<D:multistatus') >= 0 && xml.indexOf('zxt-sync.json') >= 0, 'PROPFIND 列出 zxt-sync.json');
    ok(xml.indexOf('同步测试.json') >= 0 || xml.indexOf(encodeURIComponent('同步测试.json')) >= 0, 'PROPFIND 列出中文文件');
    ok(xml.indexOf('<D:collection/>') >= 0, 'PROPFIND 标出目录类型');
    const propFile = await fetch(file, { method: 'PROPFIND', headers: { Authorization: auth } });
    eq(propFile.status, 207, 'PROPFIND 单文件 207');
    ok((await propFile.text()).indexOf('getcontentlength') >= 0, 'PROPFIND 文件带大小');
    eq((await fetch(base + '/zhixingtai/zzz.json', { method: 'PROPFIND', headers: { Authorization: auth } })).status, 404, 'PROPFIND 不存在 404');
    eq((await fetch(base + '/zhixingtai/', { method: 'PROPFIND' })).status, 401, 'PROPFIND 未认证 401');

    /* 10. DELETE 与未知方法 */
    eq((await fetch(cnPath, { method: 'DELETE', headers: { Authorization: auth } })).status, 204, 'DELETE 文件 204');
    eq((await fetch(cnPath, { method: 'DELETE', headers: { Authorization: auth } })).status, 404, 'DELETE 不存在 404');
    eq((await fetch(base + '/zhixingtai/', { method: 'DELETE', headers: { Authorization: auth } })).status, 409, 'DELETE 非空目录 409');
    eq((await fetch(file, { method: 'PATCH', headers: { Authorization: auth } })).status, 405, '未知方法 405');

    /* 11. 真实文件落盘 */
    const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'zhixingtai', 'zxt-sync.json'), 'utf8'));
    eq(onDisk.payload.note, '第一版', '磁盘上的同步文件内容正确');

    console.log(`自建同步服务测试全部通过（${n} 项断言）`);
  } finally {
    try { child.kill(); } catch (_) { }
    await sleep(400);
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) { }
  }
}

main().catch(e => { console.error(e); process.exit(1); });