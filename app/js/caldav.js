/* ============ CalDAV 双向日历同步 ============
   不经过知行台服务器：请求走本机代理，账号密码只存在本机加密文件里。
   支持 iCloud、Google、Nextcloud、坚果云和自建 Radicale 等标准 CalDAV。
   首次同步会把本地日程推上去；之后按 ETag 判断哪边改过，冲突时用更新时间较新的一边。 */
const CalDAV = (() => {
  const WINDOW_BACK = 60;
  const WINDOW_FORWARD = 365;
  let syncing = false;
  let autoTimer = null;

  const cfg = () => {
    if (!DB.state.settings.caldav || typeof DB.state.settings.caldav !== 'object') {
      DB.state.settings.caldav = {
        enabled: false, url: '', calendar: '', user: '', pass: '',
        pullOnly: false,
        autoMin: 0, lastSync: 0, lastResult: '', map: {}, log: []
      };
    }
    const c = DB.state.settings.caldav;
    if (!c.map || typeof c.map !== 'object' || Array.isArray(c.map)) c.map = {};
    if (!Array.isArray(c.log)) c.log = [];
    return c;
  };

  const proxyBase = () => {
    if (window.ZXT_DESKTOP) {
      const m = /[?&]px=([^&]+)/.exec(location.search);
      if (m) { try { return decodeURIComponent(m[1]).replace(/\/+$/, ''); } catch (_) { } }
      return 'http://127.0.0.1:8787';
    }
    const s = DB.state.settings || {};
    return String(s.proxyUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  };

  const b64 = (text) => {
    const bytes = new TextEncoder().encode(text);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  };

  const auth = (c) => 'Basic ' + b64(String(c.user || '') + ':' + String(c.pass || ''));

  const request = async (url, method, body, headers) => {
    let target = url;
    const s = DB.state.settings || {};
    const u = new URL(url);
    const loop = /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname);
    if (s.viaProxy !== false) {
      target = proxyBase() + '/proxy?url=' + encodeURIComponent(url);
    } else if (loop) {
      target = url;
    }
    const res = await fetch(target, {
      method,
      headers: Object.assign({}, headers || {}),
      body: body == null ? undefined : body
    });
    const text = await res.text();
    return {
      status: res.status,
      ok: res.ok,
      text,
      etag: res.headers.get('X-Zxt-ETag') || '',
      location: res.headers.get('X-Zxt-Location') || '',
      lastModified: res.headers.get('X-Zxt-Last-Modified') || ''
    };
  };

  const calUrl = (c) => {
    let u = String(c.calendar || c.url || '').trim();
    if (!u) throw new Error('先填服务器地址或日历地址');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    if (!/\/$/.test(u)) u += '/';
    return u;
  };

  const utcStamp = (d) => {
    const p = n => String(n).padStart(2, '0');
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + 'T' +
      p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  };
  const localStamp = (date, time) => String(date || '').replace(/-/g, '') + 'T' + String(time || '09:00').replace(':', '') + '00';

  const parseDate = (v) => {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(String(v || '').trim());
    if (!m) return null;
    const y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
    const h = Number(m[4] || 0), mi = Number(m[5] || 0), se = Number(m[6] || 0);
    let dt;
    if (m[7] === 'Z') dt = new Date(Date.UTC(y, mo, d, h, mi, se));
    else dt = new Date(y, mo, d, h, mi, se);
    return {
      date: U.isoDate(dt),
      time: String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0'),
      allDay: !m[4],
      ms: dt.getTime()
    };
  };

  const unfold = (s) => String(s || '').replace(/\r?\n[ \t]/g, '');
  const unescape = (s) => String(s || '')
    .replace(/\\n/gi, '\n').replace(/\\N/g, '\n')
    .replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');

  const prop = (block, key) => {
    const re = new RegExp('^' + key + '(?:;[^:\\r\\n]*)?:(.*)$', 'im');
    const m = re.exec(block);
    return m ? m[1].trim() : '';
  };

  const parseICS = (ics) => {
    const text = unfold(ics);
    const start = text.indexOf('BEGIN:VEVENT');
    const end = text.indexOf('END:VEVENT');
    if (start < 0 || end < 0) return null;
    const block = text.slice(start, end);
    const uid = prop(block, 'UID');
    const st = parseDate(prop(block, 'DTSTART'));
    if (!uid || !st) return null;
    const en = parseDate(prop(block, 'DTEND')) || { time: U.toTime(Math.min(1439, (U.toMin(st.time) || 540) + 60)), ms: 0 };
    const upd = parseDate(prop(block, 'LAST-MODIFIED')) || parseDate(prop(block, 'DTSTAMP')) || { ms: 0 };
    const status = prop(block, 'STATUS').toUpperCase();
    return {
      uid,
      title: unescape(prop(block, 'SUMMARY')) || '未命名日程',
      date: st.date,
      start: st.time,
      end: en.time && U.toMin(en.time) > U.toMin(st.time) ? en.time : U.toTime(Math.min(1439, (U.toMin(st.time) || 540) + 60)),
      place: unescape(prop(block, 'LOCATION')),
      note: unescape(prop(block, 'DESCRIPTION')),
      updated: Number(upd.ms) || 0,
      allDay: st.allDay,
      recurring: /^RRULE:/im.test(block),
      cancelled: status === 'CANCELLED'
    };
  };

  const xmlDoc = (text) => {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('服务器返回的不是有效 XML，检查日历地址');
    return doc;
  };

  const childrenByLocal = (root, name) => {
    const out = [];
    const all = root.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) if (all[i].localName === name) out.push(all[i]);
    return out;
  };

  const hrefOf = (node) => {
    const hs = childrenByLocal(node, 'href');
    return hs.length ? hs[0].textContent.trim() : '';
  };

  const fetchRemote = async (c) => {
    const base = calUrl(c);
    const start = new Date(); start.setDate(start.getDate() - WINDOW_BACK); start.setHours(0, 0, 0, 0);
    const end = new Date(); end.setDate(end.getDate() + WINDOW_FORWARD); end.setHours(23, 59, 59, 0);
    const body = `<?xml version="1.0" encoding="utf-8" ?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data/></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
    <c:time-range start="${utcStamp(start)}" end="${utcStamp(end)}"/>
  </c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`;
    const res = await request(base, 'REPORT', body, {
      Authorization: auth(c),
      Depth: '1',
      'Content-Type': 'application/xml; charset=utf-8'
    });
    if (res.status === 401 || res.status === 403) throw new Error('账号或应用密码不对，服务器拒绝了请求');
    if (res.status === 404) throw new Error('日历地址不存在，检查最后一段是不是日历名');
    if (res.status !== 207 && res.status !== 200) throw new Error('服务器返回 HTTP ' + res.status + (res.text ? '：' + res.text.slice(0, 120) : ''));
    const doc = xmlDoc(res.text);
    const rows = [];
    childrenByLocal(doc, 'response').forEach(r => {
      const href = hrefOf(r);
      const etagNode = childrenByLocal(r, 'getetag')[0];
      const dataNode = childrenByLocal(r, 'calendar-data')[0];
      if (!href || !dataNode) return;
      const parsed = parseICS(dataNode.textContent || '');
      if (!parsed) return;
      parsed.href = new URL(href, base).toString();
      parsed.etag = etagNode ? etagNode.textContent.trim() : '';
      rows.push(parsed);
    });
    /* 同一个 UID 偶尔会返回多条（重复日历），保留更新时间最新的一条 */
    const byUid = {};
    rows.forEach(r => { if (!byUid[r.uid] || r.updated > byUid[r.uid].updated) byUid[r.uid] = r; });
    return Object.keys(byUid).map(k => byUid[k]);
  };

  const icsEscape = (s) => String(s == null ? '' : s)
    .replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '')
    .replace(/;/g, '\\;').replace(/,/g, '\\,');

  const buildICS = (ev) => {
    const uid = ev.uid || (String(ev.id) + '@zhixingtai');
    const now = utcStamp(new Date());
    const start = localStamp(ev.date, ev.start || '09:00');
    const end = localStamp(ev.date, ev.end || '10:00');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Zhixingtai//CalDAV//CN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:' + uid,
      'DTSTAMP:' + now,
      'LAST-MODIFIED:' + now,
      'DTSTART:' + start,
      'DTEND:' + end,
      'SUMMARY:' + icsEscape(ev.title || '未命名日程'),
      'LOCATION:' + icsEscape(ev.place || ''),
      'DESCRIPTION:' + icsEscape(ev.note || ''),
      'END:VEVENT',
      'END:VCALENDAR'
    ];
    return lines.join('\r\n') + '\r\n';
  };

  const saveLog = (c, line) => {
    c.log.unshift(new Date().toLocaleString('zh-CN', { hour12: false }) + ' · ' + line);
    c.log = c.log.slice(0, 30);
  };

  const applyRemote = (r, old) => {
    const fields = {
      title: r.title || '未命名日程',
      date: r.date,
      start: r.start,
      end: r.end,
      place: r.place || '',
      note: r.note || '',
      type: old ? (old.type || '其他') : '其他',
      repeat: null,
      uid: r.uid,
      caldav: { uid: r.uid, href: r.href, etag: r.etag || '' },
      /* 有些服务器 LAST-MODIFIED 会比本机时钟快，夹到现在，避免刚拉下来就被当成「本地改过」 */
      updatedAt: Math.min(r.updated || Date.now(), Date.now())
    };
    if (old) {
      Object.assign(old, fields);
    } else {
      DB.addEvent(Object.assign({ id: U.uid('ev') }, fields));
    }
  };

  const pushOne = async (c, ev) => {
    const uid = ev.uid || (String(ev.id) + '@zhixingtai');
    const href = ev.caldav && ev.caldav.href ? ev.caldav.href : new URL(encodeURIComponent(uid) + '.ics', calUrl(c)).toString();
    const res = await request(href, 'PUT', buildICS(Object.assign({}, ev, { uid })), {
      Authorization: auth(c),
      'Content-Type': 'text/calendar; charset=utf-8'
    });
    if (res.status === 401 || res.status === 403) throw new Error('账号或应用密码不对');
    if (!res.ok) throw new Error('写入 HTTP ' + res.status);
    const etag = res.etag || '';
    ev.uid = uid;
    ev.caldav = { uid, href, etag };
    if (!ev.updatedAt) ev.updatedAt = Date.now();
    return { href, etag };
  };

  const inWindow = (ev) => {
    if (!ev || !ev.date) return false;
    const t = U.todayISO();
    return ev.date >= U.addDays(t, -WINDOW_BACK) && ev.date <= U.addDays(t, WINDOW_FORWARD);
  };

  const sync = async (manual) => {
    if (syncing) return { busy: true };
    const c = cfg();
    if (!c.url && !c.calendar) throw new Error('先填服务器地址或日历地址');
    syncing = true;
    const result = { pulled: 0, pushed: 0, deleted: 0, skipped: 0, failed: 0 };
    try {
      const remote = await fetchRemote(c);
      const map = c.map;
      const seen = {};
      const deletedUids = {};
      (DB.state.caldavDeleted || []).forEach(x => { if (x && x.uid) deletedUids[x.uid] = x; });
      const oldLast = Number(c.lastSync) || 0;

      for (const r of remote) {
        if (r.cancelled) {
          /* 远程已取消：本地对应日程一起移除，别留一个只在本地存在的幽灵 */
          const m0 = map[r.uid] || null;
          const local0 = m0 && m0.localId ? (DB.state.events || []).find(e => e.id === m0.localId) : (DB.state.events || []).find(e => e.uid === r.uid && !e.auto);
          if (local0) {
            DB.state.events = DB.state.events.filter(e => e.id !== local0.id);
            result.deleted++;
          }
          delete map[r.uid];
          result.skipped++;
          continue;
        }
        if (r.recurring) { result.skipped++; continue; }
        if (deletedUids[r.uid]) { seen[r.uid] = 1; continue; }
        seen[r.uid] = 1;
        const m = map[r.uid] || null;
        let local = m && m.localId ? (DB.state.events || []).find(e => e.id === m.localId) : null;
        if (!local) local = (DB.state.events || []).find(e => e.uid === r.uid && !e.auto) || null;

        if (!local) {
          applyRemote(r, null);
          const ev = (DB.state.events || []).find(e => e.uid === r.uid);
          map[r.uid] = { uid: r.uid, href: r.href, etag: r.etag || '', localId: ev ? ev.id : '', at: Date.now() };
          result.pulled++;
          continue;
        }

        /* 本地没有 caldav 标记（从旧备份恢复）时先认领，不重复建 */
        if (!local.caldav) local.caldav = { uid: r.uid, href: r.href, etag: r.etag || '' };
        /* ETag 变了但内容完全一样（有些服务器 PUT 不返回 ETag）：只更新标记，不算一次拉取 */
        const same = String(local.title || '') === String(r.title || '') &&
          String(local.date || '') === String(r.date || '') &&
          String(local.start || '') === String(r.start || '') &&
          String(local.end || '') === String(r.end || '') &&
          String(local.place || '') === String(r.place || '') &&
          String(local.note || '') === String(r.note || '');
        if (same) {
          local.caldav = { uid: r.uid, href: r.href, etag: r.etag || '' };
          map[r.uid] = { uid: r.uid, href: r.href, etag: r.etag || '', localId: local.id, at: Date.now() };
          continue;
        }
        const localChanged = Number(local.updatedAt || 0) > oldLast;
        const remoteChanged = String(m && m.etag || '') !== String(r.etag || '');
        if (remoteChanged) {
          if (localChanged && Number(local.updatedAt || 0) > Number(r.updated || 0)) {
            await pushOne(c, local);
            result.pushed++;
          } else {
            applyRemote(r, local);
            result.pulled++;
          }
        } else if (localChanged) {
          await pushOne(c, local);
          result.pushed++;
        }
        map[r.uid] = { uid: r.uid, href: r.href, etag: r.etag || '', localId: local.id, at: Date.now() };
      }

      /* 远程删了：上一次同步存在、这次没返回的条目，按本地有没有改过决定删本地还是补回远程 */
      for (const uid of Object.keys(map)) {
        if (seen[uid]) continue;
        const m = map[uid];
        const local = m && m.localId ? (DB.state.events || []).find(e => e.id === m.localId) : null;
        if (!local) { delete map[uid]; continue; }
        if (oldLast && Number(local.updatedAt || 0) > oldLast) {
          /* 本地改过，远程却没了：按本地版本补回去 */
          try { await pushOne(c, local); result.pushed++; }
          catch (_) { result.failed++; }
        } else if (oldLast) {
          DB.state.events = DB.state.events.filter(e => e.id !== local.id);
          result.deleted++;
          delete map[uid];
        }
      }

      /* 本地新建、还没同步过的日程：推上去。首次最多 80 条，避免一口气把几年的历史全灌进去；
         开了「首次只拉取」就先不推，等下一轮再双向 */
      let budget = oldLast ? 200 : (c.pullOnly ? 0 : 80);
      for (const ev of (DB.state.events || [])) {
        if (!ev || ev.auto || ev.caldav || !inWindow(ev) || ev.repeat) { if (ev && ev.repeat) result.skipped++; continue; }
        if (budget <= 0) { result.skipped++; continue; }
        try {
          if (!ev.uid) ev.uid = String(ev.id) + '@zhixingtai';
          const one = await pushOne(c, ev);
          map[ev.uid] = { uid: ev.uid, href: one.href, etag: one.etag, localId: ev.id, at: Date.now() };
          result.pushed++;
          budget--;
        } catch (e) { result.failed++; }
      }

      /* 本地删除的墓碑：把远程对应事件删掉；失败的下次继续试，不要悄悄丢掉 */
      const tombstones = Array.isArray(DB.state.caldavDeleted) ? DB.state.caldavDeleted.slice() : [];
      const remainTombstones = [];
      for (const t of tombstones) {
        if (!t || !t.uid) continue;
        const href = t.href || (map[t.uid] && map[t.uid].href) || new URL(encodeURIComponent(t.uid) + '.ics', calUrl(c)).toString();
        try {
          const res = await request(href, 'DELETE', null, {
            Authorization: auth(c),
            ...(t.etag ? { 'If-Match': t.etag } : {})
          });
          if (res.ok || res.status === 404) { result.deleted++; delete map[t.uid]; }
          else { result.failed++; remainTombstones.push(t); }
        } catch (_) { result.failed++; remainTombstones.push(t); }
      }
      DB.state.caldavDeleted = remainTombstones;

      c.lastSync = Date.now();
      c.lastResult = `拉取 ${result.pulled} · 推送 ${result.pushed} · 删除 ${result.deleted}${result.skipped ? ' · 跳过 ' + result.skipped : ''}${result.failed ? ' · 失败 ' + result.failed : ''}`;
      saveLog(c, c.lastResult);
      DB.commit();
      if (manual) U.toast('日历同步完成：' + c.lastResult, result.failed ? 'warn' : 'ok', 7000);
      return result;
    } catch (e) {
      c.lastResult = '失败：' + (e.message || e);
      saveLog(c, c.lastResult);
      DB.commit();
      if (manual) U.toast(c.lastResult, 'err', 9000);
      throw e;
    } finally {
      syncing = false;
    }
  };

  const autoBoot = () => {
    if (autoTimer) return;
    autoTimer = setInterval(() => {
      const c = cfg();
      if (!c.enabled || !c.autoMin || !c.url && !c.calendar) return;
      if (Date.now() - (Number(c.lastSync) || 0) < Number(c.autoMin) * 60000) return;
      sync(false).catch(() => { });
    }, 60000);
  };

  const open = () => {
    const c = cfg();
    const status = c.lastSync ? `上次同步：${new Date(c.lastSync).toLocaleString('zh-CN', { hour12: false })} · ${c.lastResult || ''}` : '还没有同步过';
    const m = U.modal({
      title: '日历同步 · CalDAV',
      wide: true,
      body: `<div class="caldav-wrap">
        <p class="set-desc">把知行台的日程和手机、Mac、Nextcloud、坚果云、iCloud 自带的日历双向同步。密码只保存在本机 Windows 加密文件里，不经过知行台服务器。服务器需要支持标准 CalDAV。</p>
        <div class="caldav-form">
          <label class="au-f au-f-wide"><span>服务器地址</span><input id="cdUrl" value="${U.esc(c.url)}" placeholder="https://dav.jianguoyun.com/dav/ 或 https://你的服务器/remote.php/dav/"></label>
          <label class="au-f au-f-wide"><span>日历地址（填到具体日历那一层）</span><input id="cdCal" value="${U.esc(c.calendar)}" placeholder="https://dav.jianguoyun.com/dav/calendars/用户名/日历名/"></label>
          <label class="au-f"><span>用户名 / 邮箱</span><input id="cdUser" value="${U.esc(c.user)}" autocomplete="username" placeholder="iCloud 填 Apple ID"></label>
          <label class="au-f"><span>应用专用密码</span><input id="cdPass" type="password" value="${U.esc(c.pass)}" autocomplete="current-password" placeholder="iCloud / Google 需要应用专用密码"></label>
          <label class="au-f"><span>首次同步</span><select id="cdPull">
            <option value="0" ${!c.pullOnly ? 'selected' : ''}>双向：本地日程也推上去</option>
            <option value="1" ${c.pullOnly ? 'selected' : ''}>只拉取：先看远程日历</option>
          </select></label>
          <label class="au-f"><span>自动同步</span><select id="cdAuto">
            <option value="0" ${!c.autoMin ? 'selected' : ''}>关闭（只手动）</option>
            <option value="15" ${Number(c.autoMin) === 15 ? 'selected' : ''}>每 15 分钟</option>
            <option value="30" ${Number(c.autoMin) === 30 ? 'selected' : ''}>每 30 分钟</option>
            <option value="60" ${Number(c.autoMin) === 60 ? 'selected' : ''}>每小时</option>
          </select></label>
        </div>
        <div class="caldav-status" id="cdStatus">${U.esc(status)}</div>
        <div class="caldav-tip">iCloud：用「App 专用密码」；Google：用「应用专用密码」；坚果云：在账户安全里添加应用密码。第一次连别人的日历时建议选「只拉取」，确认没有混排后再改回双向；重复日程暂时跳过，避免两边规则打架。</div>
        <div class="set-btns" style="margin-top:12px">
          <button class="btn btn-primary" id="cdSync">保存并同步</button>
          <button class="btn" id="cdSave">只保存</button>
          <button class="btn" id="cdClear">清空同步记录</button>
        </div>
        <div class="caldav-log" id="cdLog">${(c.log || []).slice(0, 10).map(x => `<div>${U.esc(x)}</div>`).join('') || '<div class="empty">同步日志会显示在这里</div>'}</div>
      </div>`,
      footer: '<button class="btn" data-modal-close>关闭</button>'
    });
    const body = m.body;
    const read = () => {
      c.url = body.querySelector('#cdUrl').value.trim();
      c.calendar = body.querySelector('#cdCal').value.trim();
      c.user = body.querySelector('#cdUser').value.trim();
      c.pass = body.querySelector('#cdPass').value;
      c.pullOnly = body.querySelector('#cdPull').value === '1';
      c.autoMin = Number(body.querySelector('#cdAuto').value) || 0;
      c.enabled = c.autoMin > 0;
      if (DB.credentialsChanged) DB.credentialsChanged();
      DB.commit();
    };
    body.querySelector('#cdSave').onclick = () => { read(); U.toast('日历同步设置已保存', 'ok'); };
    body.querySelector('#cdSync').onclick = async () => {
      read();
      const btn = body.querySelector('#cdSync');
      btn.disabled = true; btn.textContent = '同步中…';
      try {
        const r = await sync(true);
        body.querySelector('#cdStatus').textContent = '上次同步：' + new Date().toLocaleString('zh-CN', { hour12: false }) + ' · ' + c.lastResult;
        body.querySelector('#cdLog').innerHTML = (c.log || []).slice(0, 10).map(x => `<div>${U.esc(x)}</div>`).join('') || '<div class="empty">同步日志会显示在这里</div>';
        if (r && r.busy) U.toast('正在同步，稍等一下', 'warn');
      } catch (_) {
        body.querySelector('#cdStatus').textContent = c.lastResult;
      } finally { btn.disabled = false; btn.textContent = '保存并同步'; }
    };
    body.querySelector('#cdClear').onclick = async () => {
      const ok = await U.confirmBox('清空同步记录', '只清掉「哪条日程同步到了哪里」的记录，日程本身不会删。下次同步会重新认领，可能出现重复，请谨慎。', { okText: '清空', danger: true });
      if (!ok) return;
      c.map = {}; c.lastSync = 0; c.lastResult = '';
      DB.commit();
      body.querySelector('#cdStatus').textContent = '同步记录已清空';
      U.toast('同步记录已清空', 'ok');
    };
  };

  return { open, sync, cfg, boot: autoBoot, get syncing() { return syncing; }, _parseICS: parseICS, _buildICS: buildICS, _parseDate: parseDate };
})();