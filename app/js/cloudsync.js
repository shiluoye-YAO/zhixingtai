/* ============ 跨设备同步 · WebDAV + 端到端加密 ============
   任务、日程、事项、习惯、专注记录和倒数日打包成一份快照，加密后放进用户自己的 WebDAV。
   不经过知行台服务器；桌面版沿用 CalDAV 的本机代理，密码和口令只留在本机。 */
const CloudSync = (() => {
  const PASS_KEY = 'zxt_cloud_pass_v1';
  const PHRASE_KEY = 'zxt_cloud_phrase_v1';
  const TIMEOUT = 30000;
  let timer = null, syncing = false, onlineBound = false;

  const cfg = () => {
    if (!DB.state.settings.cloud || typeof DB.state.settings.cloud !== 'object') DB.state.settings.cloud = {};
    const c = DB.state.settings.cloud;
    const d = { url: '', user: '', folder: 'zhixingtai', autoMin: 0, lastSync: 0, lastRemoteSavedAt: 0, lastLocalChange: 0, lastSyncAt: 0, lastResult: '', lastSyncResult: '', lastOk: null, lastLevel: '', lastError: '', lastTestAt: 0, lastTestResult: '', lastTestOk: null, history: [], deviceId: '', encrypted: true };
    Object.keys(d).forEach(k => { if (c[k] === undefined) c[k] = d[k]; });
    if (!Array.isArray(c.history)) c.history = [];
    if (!c.deviceId) c.deviceId = U.uid('dev');
    return c;
  };
  const pass = () => { try { return localStorage.getItem(PASS_KEY) || ''; } catch (_) { return ''; } };
  const phrase = () => { try { return localStorage.getItem(PHRASE_KEY) || ''; } catch (_) { return ''; } };
  const setPass = v => { try { v ? localStorage.setItem(PASS_KEY, v) : localStorage.removeItem(PASS_KEY); } catch (_) { } };
  const setPhrase = v => { try { v ? localStorage.setItem(PHRASE_KEY, v) : localStorage.removeItem(PHRASE_KEY); } catch (_) { } };

  const record = (text, ok, detail, level) => {
    const c = cfg();
    c.lastResult = text;
    c.lastSyncResult = text;
    c.lastOk = !!ok;
    c.lastLevel = level || (ok ? 'ok' : 'bad');
    c.lastError = ok ? '' : String(detail || text || '');
    c.history = [{ at: Date.now(), text, ok: !!ok, level: c.lastLevel, kind: 'sync' }].concat(Array.isArray(c.history) ? c.history : []).slice(0, 6);
    DB.commit();
  };

  const recordTest = (text, ok) => {
    const c = cfg();
    c.lastTestAt = Date.now();
    c.lastTestResult = text;
    c.lastTestOk = !!ok;
    c.history = [{ at: Date.now(), text: '连接测试：' + text, ok: !!ok, level: ok ? 'ok' : 'bad', test: true, kind: 'test' }].concat(Array.isArray(c.history) ? c.history : []).slice(0, 6);
    DB.commit();
  };

  const proxyBase = () => {
    const s = DB.state.settings || {};
    return String(s.proxyUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  };
  const request = async (url, method, body, headers, retry = 0) => {
    let target = url;
    const s = DB.state.settings || {};
    const u = new URL(url);
    const loop = /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname);
    if (s.viaProxy !== false) target = proxyBase() + '/proxy?url=' + encodeURIComponent(url);
    else if (!loop) target = url;
    let lastErr;
    for (let attempt = 0; attempt <= retry; attempt++) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const tid = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT) : null;
      try {
        const res = await fetch(target, { method, headers: Object.assign({}, headers || {}), body: body == null ? undefined : body, signal: ctrl ? ctrl.signal : undefined });
        const text = await res.text();
        if (tid) clearTimeout(tid);
        return { status: res.status, ok: res.ok, text, etag: res.headers.get('X-Zxt-ETag') || res.headers.get('ETag') || '' };
      } catch (e) {
        if (tid) clearTimeout(tid);
        lastErr = e;
        if (attempt < retry) await new Promise(r => setTimeout(r, 700));
      }
    }
    if (lastErr && lastErr.name === 'AbortError') throw new Error('连接超时（30 秒），检查网络或代理');
    throw new Error('连不上 WebDAV，检查地址、网络或本机代理');
  };
  const b64 = (text) => {
    const bytes = new TextEncoder().encode(String(text || '')); let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  };
  const bytesB64 = (buf) => {
    const b = new Uint8Array(buf); let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const b64Bytes = (s) => Uint8Array.from(atob(String(s || '')), c => c.charCodeAt(0));
  const folder = () => String(cfg().folder || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const baseUrl = () => {
    let u = String(cfg().url || '').trim();
    if (!u) throw new Error('先填 WebDAV 地址');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/+$/, '');
  };
  const fileUrl = () => baseUrl() + (folder() ? '/' + folder() : '') + '/zxt-sync.json';
  const folderUrl = () => baseUrl() + (folder() ? '/' + folder() : '');
  const auth = () => 'Basic ' + b64(String(cfg().user || '') + ':' + pass());

  async function deriveKey(salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(phrase()), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(obj) {
    if (!phrase()) return { v: 0, payload: obj };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
    return { v: 1, alg: 'AES-GCM', salt: bytesB64(salt), iv: bytesB64(iv), data: bytesB64(ct) };
  }
  async function decrypt(env) {
    if (!env || env.v === 0) return env ? env.payload : null;
    if (!phrase()) throw new Error('云端是加密的，先填同步口令');
    const key = await deriveKey(b64Bytes(env.salt));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64Bytes(env.iv) }, key, b64Bytes(env.data));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  const snapshot = () => ({
    schema: 1, savedAt: Date.now(), deviceId: cfg().deviceId, version: (window.ZXT_VERSION || '5.68'),
    state: {
      events: DB.state.events || [], tasks: DB.state.tasks || [], notes: DB.state.notes || [],
      habits: DB.state.habits || [], checks: DB.state.checks || {}, focusLog: DB.state.focusLog || [],
      countdowns: DB.state.countdowns || [], money: DB.state.money || [], profile: DB.state.profile || {},
      caldavDeleted: DB.state.caldavDeleted || []
    }
  });
  const stamp = (x, kind) => Number(x && (x.updatedAt || (kind === 'focus' ? x.at : 0) || x.completedAt || x.created || x.createdAt)) || 0;
  function mergeList(local, remote, kind) {
    const out = Array.isArray(local) ? local.slice() : [];
    const map = {};
    out.forEach(x => { if (x && x.id) map[x.id] = x; });
    (Array.isArray(remote) ? remote : []).forEach(r => {
      if (!r || !r.id) return;
      const l = map[r.id];
      if (!l) { out.push(r); map[r.id] = r; return; }
      if (stamp(r, kind) > stamp(l, kind)) Object.assign(l, r);
    });
    return out;
  }
  function mergeStates(local, remote) {
    return {
      events: mergeList(local.events, remote.events, 'event'),
      tasks: mergeList(local.tasks, remote.tasks, 'task'),
      notes: mergeList(local.notes, remote.notes, 'note'),
      habits: mergeList(local.habits, remote.habits, 'habit'),
      focusLog: mergeList(local.focusLog, remote.focusLog, 'focus'),
      countdowns: mergeList(local.countdowns, remote.countdowns, 'countdown'),
      money: mergeList(local.money, remote.money, 'money'),
      profile: (() => {
        const lp = local.profile || {}, rp = remote.profile || {};
        return Number(rp.updatedAt || 0) > Number(lp.updatedAt || 0) ? Object.assign({}, lp, rp) : Object.assign({}, rp, lp);
      })(),
      checks: Object.assign({}, remote.checks || {}, local.checks || {}),
      caldavDeleted: (() => {
        const m = {};
        (local.caldavDeleted || []).concat(remote.caldavDeleted || []).forEach(x => {
          if (x && x.uid && (!m[x.uid] || Number(x.at) > Number(m[x.uid].at))) m[x.uid] = x;
        });
        return Object.keys(m).map(k => m[k]);
      })()
    };
  }
  function applyMerged(m) {
    Object.assign(DB.state, m);
    DB.commit();
  }

  const httpError = (what, res) => {
    if (res.status === 401 || res.status === 403) return new Error('WebDAV 账号或密码不对');
    if (res.status === 404) return new Error(what + '：路径不存在，检查目录和同步文件夹');
    if (res.status === 409) return new Error(what + '：文件夹冲突，换一个同步文件夹名');
    if (res.status === 412) return new Error('云端刚被其他设备改过，请再同步一次');
    if (res.status === 423) return new Error('云端文件被锁定，稍后再试');
    if (res.status === 429) return new Error('请求太频繁，等服务商限流结束后再试');
    if (res.status === 507) return new Error('WebDAV 空间不足，清理网盘后重试');
    if (res.status >= 500) return new Error(what + '：服务端错误 ' + res.status + '，稍后再试');
    return new Error(what + '：HTTP ' + res.status);
  };

  async function ensureFolder() {
    if (!String(cfg().folder || '').trim()) return;
    const res = await request(folderUrl() + '/', 'MKCOL', null, { Authorization: auth() });
    if ([200, 201, 204, 301, 405, 409].includes(res.status)) return;
    throw httpError('创建同步文件夹失败', res);
  }
  async function readRemote() {
    const res = await request(fileUrl(), 'GET', null, { Authorization: auth(), Accept: 'application/json' }, 1);
    if (res.status === 404) return null;
    if (!res.ok) throw httpError('读取云端失败', res);
    let env;
    try { env = JSON.parse(res.text); } catch (_) { throw new Error('云端文件格式异常，可能被其他程序覆盖'); }
    let data;
    try { data = await decrypt(env); }
    catch (e) { throw new Error('解密失败：口令和另一台设备不一致，或云端文件损坏'); }
    return { data, etag: res.etag || '', savedAt: Number(data && data.savedAt) || 0 };
  }
  async function writeRemote(data, etag) {
    const env = await encrypt(data);
    const headers = { Authorization: auth(), 'Content-Type': 'application/json' };
    if (etag) headers['If-Match'] = etag;
    const res = await request(fileUrl(), 'PUT', JSON.stringify(env), headers);
    if (!res.ok) throw httpError('写入云端失败', res);
  }

  async function sync(mode = 'auto') {
    if (syncing) throw new Error('正在同步，稍等一下');
    const c = cfg();
    if (!c.url) throw new Error('先填 WebDAV 地址');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('当前没有网络');
    syncing = true;
    try {
      await ensureFolder();
      const remote = await readRemote();
      if (!remote) {
        if (mode === 'download') throw new Error('云端还没有同步文件');
        const data = snapshot();
        await writeRemote(data, '');
        c.lastRemoteSavedAt = data.savedAt;
        c.lastSync = c.lastSyncAt = Date.now();
        c.lastLocalChange = 0;
        record('首次上传完成', true);
        if (mode !== 'auto') U.toast('首次上传完成', 'ok');
        return { uploaded: true };
      }
      const localChanged = Number(c.lastLocalChange || 0) > Number(c.lastSyncAt || 0);
      const remoteChanged = remote.savedAt > Number(c.lastRemoteSavedAt || 0) + 500;
      const everSynced = Number(c.lastSyncAt || 0) > 0;
      if (mode === 'auto' && everSynced && remoteChanged && localChanged) {
        record('云端和本地都有改动，打开「跨设备同步」手动合并', false, 'conflict', 'warn');
        return { conflict: true };
      }
      if (mode === 'upload') {
        const data = snapshot();
        await writeRemote(data, remote.etag);
        c.lastRemoteSavedAt = data.savedAt;
        c.lastSync = c.lastSyncAt = Date.now();
        c.lastLocalChange = 0;
        record('已上传本地版本', true);
        if (mode !== 'auto') U.toast('已上传本地版本', 'ok');
        return { uploaded: true };
      }
      const merged = mergeStates(DB.state, remote.data.state || {});
      const changed = JSON.stringify(merged) !== JSON.stringify(remote.data.state || {});
      if (mode === 'download' || !changed) {
        applyMerged(merged);
        c.lastRemoteSavedAt = remote.savedAt;
        c.lastSync = c.lastSyncAt = Date.now();
        c.lastLocalChange = 0;
        record(mode === 'download' ? '已用云端版本合并到本地' : '已是最新', true);
        if (mode !== 'auto') U.toast(c.lastResult, 'ok');
        return { downloaded: true };
      }
      applyMerged(merged);
      const data = snapshot();
      data.savedAt = Math.max(Date.now(), remote.savedAt + 1);
      await writeRemote(data, remote.etag);
      c.lastRemoteSavedAt = data.savedAt;
      c.lastSync = c.lastSyncAt = Date.now();
      c.lastLocalChange = 0;
      record('双向合并完成', true);
      if (mode !== 'auto') U.toast('双向合并完成', 'ok');
      return { merged: true };
    } catch (e) {
      record('失败：' + (e && e.message ? e.message : e), false, e && e.message);
      throw e;
    } finally { syncing = false; }
  }

  async function test() {
    if (syncing) throw new Error('正在同步，稍等一下');
    try {
      const c = cfg();
      if (!c.url) throw new Error('先填 WebDAV 地址');
      await ensureFolder();
      const remote = await readRemote();
      const text = remote ? '连接正常，云端已有同步文件' : '连接正常，云端还没有同步文件';
      recordTest(text, true);
      return { ok: true, exists: !!remote, encrypted: !!phrase() };
    } catch (e) {
      recordTest('失败：' + (e && e.message ? e.message : e), false);
      throw e;
    }
  }

  const stats = () => {
    const S = DB.state;
    const n = k => (S[k] || []).length;
    return {
      tasks: n('tasks'), events: n('events'), notes: n('notes'), habits: n('habits'),
      focus: n('focusLog'), countdowns: n('countdowns'),
      total: n('tasks') + n('events') + n('notes') + n('habits') + n('focusLog') + n('countdowns')
    };
  };

  const boot = () => {
    if (timer) return;
    if (!onlineBound && typeof window !== 'undefined') {
      onlineBound = true;
      window.addEventListener('online', () => { const c = cfg(); if (c.autoMin && c.url) setTimeout(() => sync('auto').catch(() => { }), 2500); });
    }
    timer = setInterval(() => {
      const c = cfg();
      if (!c.autoMin || !c.url) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (Date.now() - Number(c.lastSync || 0) < Number(c.autoMin) * 60000) return;
      sync('auto').catch(() => { });
    }, 60000);
    const c = cfg();
    if (c.autoMin && c.url && Date.now() - Number(c.lastSync || 0) >= Number(c.autoMin) * 60000) {
      setTimeout(() => sync('auto').catch(() => { }), 4000);
    }
  };

  const open = () => {
    const c = cfg();
    const status = c.lastSync ? `上次同步：${new Date(c.lastSync).toLocaleString('zh-CN', { hour12: false })} · ${c.lastSyncResult || c.lastResult || ''}` : '还没有同步过';
    const histView = () => {
      const rows = (c.history || []).slice(0, 5).map(h => {
        const isTest = h.test === true || h.kind === 'test' || /^连接测试/.test(String(h.text || ''));
        return `<div class="sync-history-row ${h.level || (h.ok ? 'ok' : 'bad')}"><i></i><em class="sync-kind ${isTest ? 'test' : 'sync'}">${isTest ? '测试' : '同步'}</em><span>${U.esc(h.text)}</span><time>${new Date(h.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></div>`;
      }).join('');
      return rows || '<div class="sync-history-empty">同步记录会出现在这里，最多保留 6 条。</div>';
    };
    const hist = histView();
    const m = U.modal({
      title: '跨设备同步 · WebDAV', wide: true,
      body: `<div class="set-desc">把任务、日程、事项、习惯、专注记录和倒数日放进你自己的 WebDAV。内容在本机加密后再上传，服务商看不到明文。手机端在「设置 → 跨设备同步」里填同一个地址、账号和口令即可合并。</div>
        <div class="caldav-form" style="margin-top:12px">
          <label class="au-f au-f-wide"><span>WebDAV 目录</span><input id="csUrl" value="${U.esc(c.url)}" placeholder="https://dav.jianguoyun.com/dav/"></label>
          <label class="au-f"><span>同步文件夹</span><input id="csFolder" value="${U.esc(c.folder)}" placeholder="zhixingtai"></label>
          <label class="au-f"><span>用户名</span><input id="csUser" value="${U.esc(c.user)}" autocomplete="username"></label>
          <label class="au-f"><span>密码</span><input id="csPass" type="password" autocomplete="current-password" placeholder="${pass() ? '已保存，留空不改' : 'WebDAV 密码'}"></label>
          <label class="au-f au-f-wide"><span>端到端加密口令</span><input id="csPhrase" type="password" autocomplete="new-password" placeholder="${phrase() ? '已保存，留空不改' : '建议设置，手机端要填同一个'}"></label>
          <label class="au-f"><span>自动同步</span><select id="csAuto">
            <option value="0" ${!c.autoMin ? 'selected' : ''}>关闭</option>
            <option value="10" ${Number(c.autoMin) === 10 ? 'selected' : ''}>每 10 分钟</option>
            <option value="30" ${Number(c.autoMin) === 30 ? 'selected' : ''}>每 30 分钟</option>
            <option value="60" ${Number(c.autoMin) === 60 ? 'selected' : ''}>每小时</option>
          </select></label>
        </div>
        <label class="sync-check"><input type="checkbox" id="csShow"> 显示密码与口令</label>
        <div class="sync-status ${c.lastLevel === 'warn' ? 'warn' : (c.lastOk === false ? 'bad' : (c.lastSync ? 'ok' : ''))}" id="csStatus" role="status" aria-live="polite"><i></i><span>${U.esc(status)}</span></div>
        <p class="caldav-tip">坚果云填 https://dav.jianguoyun.com/dav/；Nextcloud 填 https://你的域名/remote.php/dav/files/用户名/。也可以完全自建：运行仓库里的 tools\zxt-sync-server.ps1，地址填 http://127.0.0.1:8788/（局域网给手机用加 -Bind 0.0.0.0 并设强密码）。加密口令丢失无法恢复云端数据，请自己留一份。</p>
        <div class="sync-history" id="csHist">${hist}</div>
        <div class="set-btns" style="margin-top:12px">
          <button class="btn btn-primary" id="csSync">双向同步</button>
          <button class="btn" id="csTest">测试连接</button>
          <button class="btn" id="csSave">只保存</button>
          <button class="btn" id="csUp">仅上传本地</button>
          <button class="btn" id="csDown">仅合并云端</button>
        </div>`,
      footer: '<button class="btn" data-modal-close>关闭</button>'
    });
    const body = m.body;
    const read = () => {
      c.url = body.querySelector('#csUrl').value.trim();
      c.folder = body.querySelector('#csFolder').value.trim() || 'zhixingtai';
      c.user = body.querySelector('#csUser').value.trim();
      c.autoMin = Number(body.querySelector('#csAuto').value) || 0;
      const p = body.querySelector('#csPass').value; if (p) setPass(p);
      const ph = body.querySelector('#csPhrase').value; if (ph) setPhrase(ph);
      c.encrypted = !!phrase();
      DB.commit();
    };
    const show = () => {
      const s = body.querySelector('#csStatus');
      if (s) { s.className = 'sync-status ' + (c.lastLevel === 'warn' ? 'warn' : (c.lastOk === false ? 'bad' : (c.lastSync ? 'ok' : ''))); const t = s.querySelector('span'); if (t) t.textContent = c.lastSync ? `上次同步：${new Date(c.lastSync).toLocaleString('zh-CN', { hour12: false })} · ${c.lastSyncResult || c.lastResult || ''}` : (c.lastResult || '还没有同步过'); }
    };
    const showTest = () => {
      const s = body.querySelector('#csStatus');
      if (!s) return;
      s.className = 'sync-status ' + (c.lastTestOk ? 'ok' : 'bad');
      const t = s.querySelector('span');
      if (t) t.textContent = `连接测试：${c.lastTestResult || ''} · ${new Date(c.lastTestAt).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })}`;
    };
    const showHist = () => { const el = body.querySelector('#csHist'); if (el) el.innerHTML = histView(); };
    const showBox = body.querySelector('#csShow');
    if (showBox) showBox.onchange = () => {
      const ty = showBox.checked ? 'text' : 'password';
      body.querySelector('#csPass').type = ty;
      body.querySelector('#csPhrase').type = ty;
    };
    body.querySelector('#csSave').onclick = () => { read(); U.toast('跨设备同步设置已保存', 'ok'); };
    body.querySelector('#csTest').onclick = async () => {
      read(); const b = body.querySelector('#csTest'); b.disabled = true; b.textContent = '测试中…';
      try { await test(); showTest(); showHist(); U.toast(c.lastTestResult, 'ok'); }
      catch (e) { showTest(); showHist(); U.toast(c.lastTestResult, 'err'); }
      finally { b.disabled = false; b.textContent = '测试连接'; }
    };
    body.querySelector('#csSync').onclick = async () => {
      read(); const b = body.querySelector('#csSync'); b.disabled = true; b.textContent = '同步中…';
      try { await sync('auto'); show(); showHist(); }
      catch (e) { show(); showHist(); U.toast(c.lastResult, 'err'); }
      finally { b.disabled = false; b.textContent = '双向同步'; }
    };
    body.querySelector('#csUp').onclick = async () => {
      read();
      const ok = await U.confirmBox('用本地覆盖云端？', '云端较新的版本会被这次上传覆盖。另一台设备如果还有未同步的改动，建议先做「双向同步」。', { okText: '上传', danger: true });
      if (!ok) return;
      try { await sync('upload'); show(); showHist(); } catch (e) { show(); showHist(); U.toast(c.lastResult, 'err'); }
    };
    body.querySelector('#csDown').onclick = async () => {
      read();
      const ok = await U.confirmBox('用云端合并本地？', '会以较新的记录为准合并，不会删除本机独有的条目。', { okText: '合并' });
      if (!ok) return;
      try { await sync('download'); show(); showHist(); } catch (e) { show(); showHist(); U.toast(c.lastResult, 'err'); }
    };
  };

  return { open, sync, test, stats, cfg, boot, pass, setPass, phrase, setPhrase, busy: () => syncing, _merge: mergeStates };
})();

