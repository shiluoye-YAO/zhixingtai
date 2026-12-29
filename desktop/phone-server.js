/* 知行台跨平台桌面壳 —— 手机传文件本机服务（纯 Node，可单测）
 *
 * 和 Windows 外壳 shell/PhoneServer.cs 保持同一协议：
 *   GET  /ping                         健康检查
 *   GET  /m?t=令牌                     手机上传页
 *   POST /up?t=令牌  X-File-Name: ...  上传文件（最大 120 MB）
 *   GET  /inbox?t=令牌&name=...        桌面页面取回上传的文件
 *
 * 只监听局域网，所有业务接口都要求随机令牌；文件只保存在本机数据目录的 inbox/ 下。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { URL } = require('url');

const MAX_UPLOAD = 125829120; /* 120 MB */
const PORT_START = 8791;
const PORT_END = 8829;

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.heic': 'image/heic', '.heif': 'image/heif', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8'
};

function safeName(name) {
  let s = String(name == null ? '' : name).replace(/\\/g, '/');
  s = s.split('/').pop() || '';
  s = s.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().replace(/\.+$/, '');
  if (!s) s = '手机文件';
  if (s.length > 90) {
    const ext = path.extname(s);
    s = s.slice(0, 70) + ext;
  }
  return s;
}

/* 选一个最像局域网 Wi-Fi 的 IPv4 地址（与 C# 版评分规则一致） */
function lanIPv4() {
  let best = null; let bestScore = -1;
  try {
    const ifs = os.networkInterfaces();
    for (const [name, list] of Object.entries(ifs || {})) {
      for (const it of (list || [])) {
        const fam = typeof it.family === 'string' ? it.family : (it.family === 4 ? 'IPv4' : '');
        if (fam !== 'IPv4' || it.internal) continue;
        const ip = String(it.address || '');
        if (!ip || ip.startsWith('127.') || ip.startsWith('169.254.')) continue;
        let score = 1;
        if (ip.startsWith('192.168.')) score = 4;
        else if (ip.startsWith('10.')) score = 3;
        else if (ip.startsWith('172.')) score = 2;
        if (/^(wl|wlan|wi-?fi|无线)/i.test(name) || /^en0$/.test(name)) score++;
        if (score > bestScore) { bestScore = score; best = ip; }
      }
    }
  } catch (_) { }
  return best || '127.0.0.1';
}

function pageHtml(token) {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>传到知行台</title>
<style>
:root{color-scheme:light dark;--bg:#f3f1fb;--card:#fff;--ink:#1c1830;--muted:#6f6a86;--line:#e4e0f2;--pri:#6f5be8;--ok:#1f9d63}
@media(prefers-color-scheme:dark){:root{--bg:#14121d;--card:#1e1b2b;--ink:#f4f1ff;--muted:#a8a2be;--line:#322d45;--pri:#a493ff;--ok:#54d39a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding:22px 16px 40px}
.wrap{max-width:520px;margin:0 auto}.brand{display:flex;align-items:center;gap:10px;margin-bottom:18px;font-weight:700;letter-spacing:.02em}
.logo{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#8b7bff,#5a45cf);color:#fff;display:grid;place-items:center;font-size:18px}
h1{font-size:24px;line-height:1.3;margin:0 0 6px}.sub{color:var(--muted);font-size:14px;margin:0 0 18px}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px;box-shadow:0 10px 30px rgba(28,24,48,.06)}
.pick{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0 8px}
button,.btn{appearance:none;border:0;border-radius:12px;padding:14px 12px;font:inherit;font-weight:650;cursor:pointer;text-align:center;display:block;width:100%}
.primary{background:var(--pri);color:#fff}.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
input[type=file]{display:none}
.tip{font-size:13px;color:var(--muted);margin:12px 0 0}.list{margin:16px 0 0;padding:0;list-style:none;display:grid;gap:8px}
.item{display:flex;align-items:center;gap:10px;padding:11px 12px;border:1px solid var(--line);border-radius:12px;font-size:14px;background:color-mix(in srgb,var(--card) 88%,var(--pri) 12%)}
.item .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.item .s{color:var(--muted);font-size:12px;white-space:nowrap}
.bar{height:4px;border-radius:99px;background:var(--line);overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;width:0;background:var(--pri);transition:width .2s}
.ok{color:var(--ok);font-weight:700}.err{color:#d14343}.foot{text-align:center;color:var(--muted);font-size:12px;margin-top:22px}
</style></head><body><div class="wrap">
<div class="brand"><div class="logo">知</div><div>知行台 · 手机传文件</div></div>
<h1>把文件放到电脑上</h1>
<p class="sub">手机和电脑连同一个 Wi-Fi，选完就会自动进入电脑上的「投喂」。</p>
<div class="card">
<div class="pick">
<label class="btn primary" for="f">选文件 / 相册</label>
<label class="btn ghost" for="c">拍照 / 录像</label>
<input id="f" type="file" multiple>
<input id="c" type="file" accept="image/*,video/*" capture="environment">
</div>
<p class="tip">支持图片、视频、PDF、Word、Excel、PPT、压缩包，单个最大 120MB。传完不用停在这个页面。</p>
<ul class="list" id="list"></ul>
</div>
<div class="foot">文件只走当前局域网，不经过云端。</div>
</div>
<script>
const token=new URLSearchParams(location.search).get('t')||'';
const list=document.getElementById('list');
function size(n){if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(0)+' KB';return (n/1048576).toFixed(1)+' MB'}
function esc(s){const d=document.createElement('div');d.textContent=String(s);return d.innerHTML}
function send(file){
 const li=document.createElement('li');li.className='item';
 li.innerHTML='<div class="n">'+esc(file.name)+'<div class="bar"><i></i></div></div><div class="s">等待</div>';
 list.prepend(li);const st=li.querySelector('.s'),bar=li.querySelector('.bar i');
 const xhr=new XMLHttpRequest();xhr.open('POST','/up?t='+encodeURIComponent(token));
 xhr.setRequestHeader('Content-Type',file.type||'application/octet-stream');
 xhr.setRequestHeader('X-File-Name',encodeURIComponent(file.name));
 xhr.upload.onprogress=e=>{if(e.lengthComputable){const p=Math.round(e.loaded/e.total*100);bar.style.width=p+'%';st.textContent=p+'%'}};
 xhr.onload=()=>{let r={};try{r=JSON.parse(xhr.responseText)}catch(_){}
  if(xhr.status===200&&r.ok){bar.style.width='100%';st.className='s ok';st.textContent='已传到电脑 ✓'}else{st.className='s err';st.textContent=r.error||'失败'}};
 xhr.onerror=()=>{st.className='s err';st.textContent='网络断了'};
 xhr.send(file);
}
function bind(id){const el=document.getElementById(id);el.onchange=()=>{const fs=[...el.files];el.value='';fs.forEach(send)}}
bind('f');bind('c');
</script></body></html>`;
  return html.replace('__TOKEN__', token);
}

function send(res, code, type, body, extra) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body == null ? '' : body), 'utf8');
  const headers = Object.assign({ 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' }, extra || {});
  res.writeHead(code, headers);
  res.end(buf);
}

function createPhoneServer(opts) {
  const inboxDir = path.resolve(String((opts && opts.inboxDir) || path.join(os.tmpdir(), 'zxt-inbox')));
  const onFile = (opts && typeof opts.onFile === 'function') ? opts.onFile : () => { };
  fs.mkdirSync(inboxDir, { recursive: true });
  const token = crypto.randomBytes(16).toString('hex');
  let server = null;
  let port = 0;
  let url = '';
  let listening = false;

  const cors = () => ({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-File-Name',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });

  const handle = (req, res) => {
    try {
      req.on('error', () => { });
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const method = String(req.method || 'GET').toUpperCase();
      const p = u.pathname;
      const t = u.searchParams.get('t') || '';
      if (method === 'OPTIONS') return send(res, 204, 'text/plain', '', cors());
      if (p === '/ping') return send(res, 200, 'text/plain; charset=utf-8', 'ok');
      if (p === '/m') {
        if (t !== token) return send(res, 403, 'text/plain; charset=utf-8', '链接已过期');
        return send(res, 200, 'text/html; charset=utf-8', pageHtml(token));
      }
      if (p === '/up') {
        if (t !== token) return send(res, 403, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'token' }), cors());
        if (method !== 'POST') return send(res, 405, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'POST only' }), cors());
        const len = parseInt(String(req.headers['content-length'] || '0'), 10) || 0;
        if (len <= 0 || len > MAX_UPLOAD) {
          try { req.resume(); } catch (_) { }
          return send(res, 413, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: '文件为空或超过 120MB' }), cors());
        }
        let name = String(req.headers['x-file-name'] || '手机文件');
        try { name = decodeURIComponent(name); } catch (_) { }
        const safe = safeName(name);
        const saved = new Date().toTimeString().slice(0, 8).replace(/:/g, '') + '-' + crypto.randomBytes(3).toString('hex') + path.extname(safe);
        const target = path.join(inboxDir, saved);
        const chunks = []; let total = 0; let done = false;
        req.on('data', (c) => {
          if (done) return;
          total += c.length;
          if (total > MAX_UPLOAD) {
            done = true;
            try { req.destroy(); } catch (_) { }
            try { send(res, 413, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: '文件为空或超过 120MB' }), cors()); } catch (_) { }
            return;
          }
          chunks.push(c);
        });
        req.on('end', () => {
          if (done) return;
          done = true;
          const buf = Buffer.concat(chunks);
          if (!buf.length) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'empty body' }), cors());
          try {
            fs.mkdirSync(inboxDir, { recursive: true });
            fs.writeFileSync(target, buf);
          } catch (e) {
            return send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: '保存失败' }), cors());
          }
          try { onFile(saved, safe, token); } catch (_) { }
          send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, name: safe, size: buf.length }), cors());
        });
        req.on('error', () => { done = true; });
        return;
      }
      if (p === '/inbox') {
        if (t !== token) return send(res, 403, 'text/plain; charset=utf-8', 'token', cors());
        const name = path.basename(String(u.searchParams.get('name') || ''));
        if (!name) return send(res, 400, 'text/plain; charset=utf-8', 'name', cors());
        const full = path.resolve(inboxDir, name);
        const root = inboxDir.endsWith(path.sep) ? inboxDir : inboxDir + path.sep;
        if (!full.startsWith(root) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
          return send(res, 404, 'text/plain; charset=utf-8', 'not found', cors());
        }
        const body = fs.readFileSync(full);
        const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
        return send(res, 200, type, body, Object.assign(cors(), {
          'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(name)
        }));
      }
      return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    } catch (e) {
      try { send(res, 500, 'text/plain; charset=utf-8', 'error'); } catch (_) { }
    }
  };

  const listenOn = (p) => new Promise((resolve, reject) => {
    const s = http.createServer(handle);
    const onErr = (e) => { try { s.close(); } catch (_) { } reject(e); };
    s.once('error', onErr);
    s.listen(p, '0.0.0.0', () => { s.removeListener('error', onErr); resolve(s); });
  });

  const api = {
    get port() { return port; },
    get token() { return token; },
    get url() { return url; },
    get inboxDir() { return inboxDir; },
    get listening() { return listening; },
    async start(startPort) {
      if (listening) return url;
      const first = Number.isInteger(startPort) ? startPort : PORT_START;
      if (first === 0) {
        server = await listenOn(0);
        port = server.address().port;
      } else {
        let lastErr = null;
        for (let p = first; p <= Math.max(first, PORT_END); p++) {
          try { server = await listenOn(p); port = p; lastErr = null; break; }
          catch (e) { lastErr = e; if (e && e.code === 'EACCES') break; }
        }
        if (!server) throw lastErr || new Error('8791-8829 都被占用了，手机传文件起不来');
      }
      server.on('error', () => { });
      listening = true;
      url = 'http://' + lanIPv4() + ':' + port + '/m?t=' + token;
      return url;
    },
    async stop() {
      listening = false;
      const s = server; server = null;
      if (!s) return;
      await new Promise((resolve) => { try { s.close(() => resolve()); } catch (_) { resolve(); } });
      try { s.closeAllConnections && s.closeAllConnections(); } catch (_) { }
    }
  };
  return api;
}

module.exports = { createPhoneServer, safeName, lanIPv4, pageHtml, MAX_UPLOAD };