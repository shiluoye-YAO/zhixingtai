/* 知行台 · 提示音 + 到点提醒
   提醒逻辑：每 20 秒看一次今天剩下的日程，进入「提前 N 分钟」窗口就提醒一次（同一天同一条只提醒一次），
   三条通道：页内提示条（一定会有）、系统通知（浏览器授权后，切到别的窗口也能看到）、提示音。 */
/* 免打扰时段：支持跨午夜，例如 23:30–07:30；起止相同视为不启用 */
const inQuiet = (s, mins) => {
  if (!s || s.quietOn === false) return false;
  const a = U.toMin(s.quietStart || '22:00');
  const b = U.toMin(s.quietEnd || '08:00');
  if (!isFinite(a) || !isFinite(b) || a === b) return false;
  return a < b ? (mins >= a && mins < b) : (mins >= a || mins < b);
};

/* 工作时段：只在设定的日子和起止时间内触发久坐/休息提醒；跨午夜也支持 */
const inWorkHours = (s, d) => {
  if (!s || s.workHoursOn !== true) return true;
  const now = d || new Date();
  const days = Array.isArray(s.workDays) ? s.workDays.map(Number) : [0, 1, 2, 3, 4, 5, 6];
  const a = U.toMin(s.workStart || '08:00');
  const b = U.toMin(s.workEnd || '22:00');
  if (!isFinite(a) || !isFinite(b) || a === b) return true;
  const mins = now.getHours() * 60 + now.getMinutes();
  /* 跨午夜班次：凌晨那一段算前一天的工作日，否则周五 22:00–02:00 到周六 1 点会被误判成周末 */
  let day = now.getDay();
  if (a > b && mins < b) day = (day + 6) % 7;
  if (days.length && days.indexOf(day) < 0) return false;
  return a < b ? (mins >= a && mins < b) : (mins >= a || mins < b);
};

const Sound = (() => {
  let ctx = null;
  const ensure = () => {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (_) { return null; }
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (_) { } }
    return ctx;
  };
  const tone = (c, freq, at, dur, vol) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.start(at); o.stop(at + dur + 0.02);
  };
  const play = (kind = 'remind') => {
    if (typeof DB !== 'undefined' && DB.state && DB.state.settings && DB.state.settings.focusSound === false) return;
    const c = ensure();
    if (!c) return;
    const t = c.currentTime + 0.02;
    if (kind === 'done') {
      tone(c, 784, t, 0.16, 0.16); tone(c, 1046, t + 0.18, 0.22, 0.14);
    } else if (kind === 'tick') {
      tone(c, 560, t, 0.07, 0.08);
    } else {
      tone(c, 880, t, 0.14, 0.16); tone(c, 660, t + 0.17, 0.2, 0.13);
    }
  };
  return { play, ensure };
})();

const Remind = (() => {
  const KEY = 'zhixingtai_fired_v1';
  let timer = null;
  let nudged = false;

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { return {}; } };

  /* 稍后提醒：把一个 key 压到 N 分钟后，期间不再重复弹 */
  const SNOOZE = 'zxt_snooze_v1';
  const loadSn = () => { try { return JSON.parse(localStorage.getItem(SNOOZE) || '{}') || {}; } catch (_) { return {}; } };
  const saveSn = o => { try { localStorage.setItem(SNOOZE, JSON.stringify(o)); } catch (_) { } };

  /* 页内的提醒条：比 toast 更耐看，带「10 分钟后再提醒」和「知道了」 */
  const bar = (title, body, key, goView, link) => {
    const old = document.getElementById('rmBar');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'rmBar';
    el.className = 'rm-bar';
    el.innerHTML = `<div class="rm-ico">🔔</div>
      <div class="rm-txt"><b>${U.esc(title)}</b>${body ? `<span>${U.esc(body)}</span>` : ''}</div>
      <div class="rm-act">
        ${link ? `<button class="btn btn-sm" data-rm="link">${U.esc(link.label || '地图')}</button>` : ''}
        ${goView ? `<button class="btn btn-sm" data-rm="go">${goView === 'calendar' ? '看日程' : goView === 'study' ? '看任务' : '去看一眼'}</button>` : ''}
        ${key ? '<button class="btn btn-sm" data-rm="snooze">10 分钟后</button>' : ''}
        <button class="btn btn-sm btn-primary" data-rm="ok">知道了</button>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-rm]');
      if (!b) return;
      if (b.dataset.rm === 'go' && goView) {
        try { App.goto(goView); } catch (_) { }
        el.remove();
        return;
      }
      if (b.dataset.rm === 'link' && link) {
        try { window.open(link.url, '_blank', 'noopener'); }
        catch (_) { try { U.copyText(link.url); U.toast('链接已复制', 'ok'); } catch (_) { } }
        return;
      }
      if (b.dataset.rm === 'snooze' && key) {
        const sn = loadSn();
        sn[key] = Date.now() + 10 * 60 * 1000;
        saveSn(sn);
        /* 把「已提醒」标记撤掉，不然十分钟后会被当成已响过而跳过 */
        const f = load();
        delete f[key];
        save(f);
        U.toast('好，10 分钟后再叫你', 'ok');
      }
      el.remove();
    });
    setTimeout(() => { if (el.isConnected) el.remove(); }, 60000);
  };
  const save = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (_) { } };

  const perm = () => ('Notification' in window) ? Notification.permission : 'unsupported';

  const push = (title, body) => {
    try { if (typeof DB !== 'undefined' && DB.addNotice) DB.addNotice({ title: String(title || ''), body: String(body || '') }); } catch (_) { }
    /* 桌面版：直接走 Windows 托盘气泡，不需要用户授权，关窗后也能弹 */
    if (typeof window.__zxtNotify === 'function') { try { window.__zxtNotify(title, body); return true; } catch (_) { } }
    if (perm() !== 'granted') return false;
    try {
      const n = new Notification(title, { body, tag: 'zhixingtai', icon: 'assets/icon-256.png', silent: false });
      n.onclick = () => { try { window.focus(); } catch (_) { } n.close(); };
      setTimeout(() => { try { n.close(); } catch (_) { } }, 20000);
      return true;
    } catch (_) { return false; }
  };

  const ask = () => {
    if (!('Notification' in window)) { U.toast('这个浏览器不支持系统通知，页内提示仍然有效', 'warn'); return; }
    if (Notification.permission === 'granted') { U.toast('系统通知已经开着', 'ok'); return; }
    if (Notification.permission === 'denied') { U.toast('系统通知被浏览器拦了，可以在地址栏左侧的图标里重新允许', 'warn'); return; }
    Notification.requestPermission().then(p => {
      U.toast(p === 'granted' ? '提醒已开启：到点会弹系统通知 + 响声' : '没给系统通知权限，就只在页面里提示', p === 'granted' ? 'ok' : 'warn');
      renderBtn();
    });
  };

  /* 每天两句话：早上简报、晚上复盘。跟日程提醒分开，各自有开关 */
  const dailyNudges = (s) => {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const today = U.todayISO();
    const fired = load();
    let changed = false;
    const within = (at) => {
      const m = U.toMin(at || '');
      return isFinite(m) && nowMin >= m && nowMin < m + 30;
    };

    /* 倒数日临近（3 天内）：每天白天提一次，别等错过了才想起来 */
    if (!fired['cd|' + today] && !inQuiet(s, nowMin) && DB.countdownList) {
      const soon = DB.countdownList().filter((c) => {
        const d = U.diffDays(c.nextDate, today);
        return d >= 0 && d <= 3;
      });
      if (soon.length) {
        const txt = soon.slice(0, 2).map((c) => {
          const d = U.diffDays(c.nextDate, today);
          return c.title + (d === 0 ? '（就是今天）' : '（还有 ' + d + ' 天）');
        }).join('、');
        U.toast('快到了：' + txt, 'ok', 9000);
        push('日子快到了', txt + (soon.length > 2 ? ' 等 ' + soon.length + ' 个' : ''));
        fired['cd|' + today] = Date.now(); changed = true;
      }
    }

    if (!fired['fixed|' + today] && !inQuiet(s, nowMin)) {
      const fixed = (DB.state.settings.fixedCosts || []).filter(f => Number(f.amount) > 0);
      const ymNow = today.slice(0, 7);
      const paidMap = (DB.state.settings && DB.state.settings.fixedPaid) || {};
      const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const dueNow = fixed.filter(f => Math.min(Math.max(1, Number(f.day) || 1), dim) === now.getDate() && !paidMap[(f.id || f.name) + '|' + ymNow]);
      if (dueNow.length) {
        const sum = dueNow.reduce((a, f) => a + Number(f.amount || 0), 0);
        const names = dueNow.slice(0, 3).map(f => `${f.name} ¥${Number(f.amount).toFixed(2)}`).join('、');
        const more = dueNow.length > 3 ? ` 等 ${dueNow.length} 笔` : '';
        const msg = `今天有 ${dueNow.length} 笔固定支出：${names}${more}，合计 ¥${sum.toFixed(2)}。交完顺手记一笔，月底对账不会漏。`;
        U.toast('今天要交固定支出', msg, 12000);
        push('今天要交固定支出', msg);
        Sound.play('remind');
        fired['fixed|' + today] = Date.now();
        changed = true;
      }
    }

    if (s.briefOn !== false && within(s.briefAt || '07:30') && !fired['brief|' + today]) {
      const evs = DB.eventsOn(today).map(x => x.ev).filter(e => e.start)
        .sort((a, b) => a.start.localeCompare(b.start));
      const next = evs.find(e => U.toMin(e.start) >= nowMin) || evs[0];
      const due = DB.state.tasks.filter(t => t.status !== 'done' && t.due === today).length;
      const over = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due < today).length;
      const nDue = DB.state.notes.filter(n => !n.done && n.due && n.due <= today);
      const parts = [`今天 ${evs.length} 项日程`];
      if (next) parts.push(`第一件 ${next.start}「${next.title}」`);
      if (due) parts.push(`${due} 个任务今天到期`);
      if (over) parts.push(`${over} 个任务已经逾期，先处理它们`);
      if (nDue.length) parts.push(`${nDue.length} 条事项要处理（${nDue[0].title.slice(0, 12)}）`);
      /* 顺手把天气带上：冷、热、下雨这三件事最影响出门 */
      try {
        const w = JSON.parse(localStorage.getItem('zxt_weather_v1') || 'null');
        if (w && w.at && Date.now() - w.at < 6 * 3600 * 1000) {
          parts.push(w.rain >= 40
            ? `外面 ${w.city} ${w.temp}°，降水 ${w.rain}%，记得带伞`
            : `外面 ${w.city} ${w.temp}°${w.rain >= 20 ? '，可能有雨' : ''}`);
        }
      } catch (_) { }
      if (!evs.length) parts.push('日历是空的，先挑一件最想完成的事');
      const msg = '早上好　' + parts.join('，');
      U.toast(msg, 'ok', 12000);
      push('今天的安排', msg);
      Sound.play('remind');
      if (s.briefSpeak === true && typeof App !== 'undefined' && App.ACTIONS && App.ACTIONS['today.speak']) {
        setTimeout(() => { try { App.ACTIONS['today.speak'](); } catch (_) { } }, 700);
      }
      fired['brief|' + today] = Date.now(); changed = true;
    }

    if (s.reviewOn !== false && within(s.reviewAt || '21:30') && !fired['review|' + today]) {
      const done = DB.state.tasks.filter(t => t.status === 'done' && t.doneAt === today).length;
      const fc = DB.state.focusLog.filter(f => f.date === today).reduce((a, f) => a + f.min, 0);
      const left = DB.state.tasks.filter(t => t.status !== 'done').length;
      const tmr = U.addDays(today, 1);
      const evsT = DB.eventsOn(tmr).map(x => x.ev).filter(e => e.start).sort((a, b) => a.start.localeCompare(b.start));
      const tmrTxt = evsT.length ? `明天第一件 ${evsT[0].start}「${evsT[0].title.slice(0, 14)}」` : '明天暂时没排事';
      const msg = `今天完成 ${done} 个任务、专注 ${U.fmtDur(fc)}${left ? `，手上还剩 ${left} 件` : '，任务清空了'}。${tmrTxt}，花两分钟看一眼「收工复盘」，顺手写成笔记。`;
      U.toast(msg, '', 14000);
      push('该收工了', msg);
      if (s.reviewSpeak === true && typeof App !== 'undefined' && App.speakRaw) {
        setTimeout(() => { try { App.speakRaw(msg); } catch (_) { } }, 700);
      }
      fired['review|' + today] = Date.now(); changed = true;
    }

    if (changed) save(fired);
  };

  /* 单条任务的「几点几刻提醒我」：和日程提醒分开算，哪怕当天没排日程也能响 */
  const taskAlarms = (s) => {
    const list = (DB.state.tasks || []).filter(t => t.status !== 'done' && t.remindAt);
    if (!list.length) return;
    const now = Date.now();
    const fired = load();
    let changed = false;
    list.forEach(t => {
      const at = new Date(String(t.remindAt).replace(' ', 'T'));
      if (isNaN(at.getTime())) return;
      const diff = now - at.getTime();
      if (diff < 0 || diff > 12 * 3600 * 1000) return;  // 没到点，或者过了 12 小时就别再炸了
      const key = 'task|' + t.id + '|' + t.remindAt;
      const sn = loadSn();
      if (sn[key]) { if (sn[key] > now) return; delete sn[key]; saveSn(sn); }
      if (fired[key]) return;
      const hh = at.getHours();
      const quiet = inQuiet(s, hh * 60 + at.getMinutes());
      fired[key] = now; changed = true;
      if (quiet) return;
      const late = diff > 90 * 1000 ? '（本来 ' + U.toTime(hh * 60 + at.getMinutes()) + ' 该提醒）' : '';
      const title = '该做这件事了：' + t.title;
      const body = `${t.course || '任务'} · 预计 ${U.fmtDur(t.est)}${t.due ? ' · ' + U.fmtShort(t.due) + (t.dueTime ? ' ' + t.dueTime : '') + ' 截止' : ''}${late}`;
      U.toast(title, 'ok', 9000);
      bar(title, body, key, 'study');
      push(title, body);
      Sound.play('remind');
    });
    if (changed) {
      const cut = Date.now() - 3 * 86400000;
      Object.keys(fired).forEach(k => { if (fired[k] < cut) delete fired[k]; });
      save(fired);
    }
  };

  /* 截止前提醒：任务填了截止时刻，又选了提前多久，就在那个时间点响一次 */
  const dueAlarms = (s) => {
    const list = (DB.state.tasks || []).filter(t => t.status !== 'done' && t.due && t.dueTime && Number(t.remindBefore) > 0);
    if (!list.length) return;
    const now = Date.now();
    const fired = load();
    let changed = false;
    list.forEach(t => {
      const dueAt = new Date(`${t.due}T${t.dueTime}`);
      if (isNaN(dueAt.getTime())) return;
      const before = Math.max(1, Number(t.remindBefore) || 0);
      const at = new Date(dueAt.getTime() - before * 60000);
      const diff = now - at.getTime();
      if (diff < 0 || diff > 12 * 3600 * 1000) return;
      const key = 'taskdue|' + t.id + '|' + t.due + '|' + t.dueTime + '|' + before;
      const sn = loadSn();
      if (sn[key]) { if (sn[key] > now) return; delete sn[key]; saveSn(sn); }
      if (fired[key]) return;
      const hh = at.getHours();
      fired[key] = now; changed = true;
      if (inQuiet(s, hh * 60 + at.getMinutes())) return;
      const late = diff > 90 * 1000 ? '（本来 ' + U.toTime(hh * 60 + at.getMinutes()) + ' 该提醒）' : '';
      const title = `还有 ${U.fmtDur(before)}到截止：${t.title}`;
      const body = `${t.course || '任务'} · ${U.fmtShort(t.due)} ${t.dueTime} 截止${late}`;
      U.toast(title, 'warn', 10000);
      bar(title, body, key, 'study');
      push(title, body);
      Sound.play('remind');
    });
    if (changed) {
      const cut = Date.now() - 3 * 86400000;
      Object.keys(fired).forEach(k => { if (fired[k] < cut) delete fired[k]; });
      save(fired);
    }
  };

  /* 事项的「到点提醒」：和任务、日程分开算，设了时间就一定会响 */
  const noteAlarms = (s) => {
    const list = (DB.state.notes || []).filter(n => !n.done && n.remindAt);
    if (!list.length) return;
    const now = Date.now();
    const fired = load();
    let changed = false;
    list.forEach(n => {
      const at = new Date(String(n.remindAt).replace(' ', 'T'));
      if (isNaN(at.getTime())) return;
      const diff = now - at.getTime();
      if (diff < 0 || diff > 12 * 3600 * 1000) return;
      const key = 'note|' + n.id + '|' + n.remindAt;
      const sn = loadSn();
      if (sn[key]) { if (sn[key] > now) return; delete sn[key]; saveSn(sn); }
      if (fired[key]) return;
      const hh = at.getHours();
      fired[key] = now; changed = true;
      if (inQuiet(s, hh * 60 + at.getMinutes())) return;
      const title = '别忘这件事：' + n.title;
      const body = (n.content || '').slice(0, 60) + (n.due ? ' · ' + U.fmtShort(n.due) + ' 截止' : '');
      U.toast(title, 'ok', 9000);
      bar(title, body, key, 'notes');
      push(title, body);
      Sound.play('remind');
    });
    if (changed) {
      const cut = Date.now() - 3 * 86400000;
      Object.keys(fired).forEach(k => { if (fired[k] < cut) delete fired[k]; });
      save(fired);
    }
  };

  /* 久坐提醒：只在真的在电脑前（最近 5 分钟有鼠标键盘）才算坐着的时长 */
  const SIT = 'zxt_sit_v1';
  let lastAct = Date.now();
  ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach((t) => {
    document.addEventListener(t, () => { lastAct = Date.now(); }, { passive: true });
  });
  const standup = (s) => {
    if (s.sitOn === false) return;
    const gapMin = Math.max(20, Number(s.sitMin) || 60);
    const gap = gapMin * 60000;
    const now = Date.now();
    let rec = {};
    try { rec = JSON.parse(localStorage.getItem(SIT) || '{}') || {}; } catch (_) { rec = {}; }
    const reset = (why) => { rec.since = now; try { localStorage.setItem(SIT, JSON.stringify(rec)); } catch (_) { } };
    if (!rec.since) { reset(); return; }
    if (document.hidden) { reset(); return; }
    if (now - lastAct > 5 * 60000) { reset(); return; }
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    if (inQuiet(s, nowMin)) { reset(); return; }
    if (!inWorkHours(s)) { reset(); return; }
    if (now - rec.since < gap) return;
    rec.since = now; rec.at = now; rec.n = (rec.n || 0) + 1;
    try { localStorage.setItem(SIT, JSON.stringify(rec)); } catch (_) { }
    const t1 = '坐了 ' + gapMin + ' 分钟了，起来走两分钟';
    U.toast(t1, 'ok', 6000);
    bar(t1, '接杯水、看远处 20 秒，回来接着干更清醒', '');
    push(t1, '接杯水、看远处 20 秒，回来接着干更清醒');
    try { Sound.play('tick'); } catch (_) { }
  };

  /* 习惯的每日提醒：到点还没打卡才响，打过了就不吵 */
  const habitAlarms = (s) => {
    const list = (DB.state.habits || []).filter(h => h.remind);
    if (!list.length) return;
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const today = U.todayISO();
    const fired = load();
    let changed = false;
    list.forEach(h => {
      if (DB.isChecked(h.id, today)) return;
      const parts = String(h.remind).split(':');
      const hh = Number(parts[0]), mm = Number(parts[1]);
      if (!isFinite(hh) || !isFinite(mm)) return;
      const at = hh * 60 + mm;
      if (nowMin < at || nowMin > at + 30) return;
      const key = 'habit|' + h.id + '|' + today;
      const sn = loadSn();
      if (sn[key]) { if (sn[key] > Date.now()) return; delete sn[key]; saveSn(sn); }
      if (fired[key]) return;
      fired[key] = Date.now(); changed = true;
      const title = '今天还没打卡：' + h.name;
      const body = '点开勾一下，连续天数就接上了';
      U.toast(title, 'ok', 8000);
      bar(title, body, key, 'habit');
      push(title, body);
      Sound.play('remind');
    });
    if (changed) {
      const cut = Date.now() - 3 * 86400000;
      Object.keys(fired).forEach(k => { if (fired[k] < cut) delete fired[k]; });
      save(fired);
    }
  };

  const tick = () => {
    const s = (DB.state.settings || {});
    dailyNudges(s);
    standup(s);
    taskAlarms(s);
    try { dueAlarms(s); } catch (_) { }
    try { noteAlarms(s); } catch (_) { }
    try { habitAlarms(s); } catch (_) { }
    if (!s.remindOn) return;
    const defaultLead = Math.max(0, Number(s.remindLead) || 0);
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const today = U.todayISO();
    const fired = load();
    let changed = false;
    const missed = [];
    DB.eventsOn(today).forEach(({ ev }) => {
      if (!ev.start) return;
      const st = U.toMin(ev.start);
      const diff = st - nowMin;
      const lead = (ev.lead === 0 || ev.lead) ? Math.max(0, Number(ev.lead)) : defaultLead;
      /* 夜间免打扰：按设置里的时段静默入账，不在半夜炸醒你 */
      const quiet = inQuiet(s, nowMin);
      if (quiet && diff > -1) { fired[(ev.auto ? 'a|' + ev.title : ev.id) + '|' + today + '|' + ev.start] = Date.now(); changed = true; return; }
      /* 电脑睡过、窗口关过：3 小时内开场、还没结束的，补一句“已经开始” */
      if (diff < -1) {
        if (diff < -180) return;
        const en = U.toMin(ev.end || '');
        if (isFinite(en) && nowMin >= en) return;
        const mk = 'miss|' + (ev.auto ? 'a|' + ev.title : ev.id) + '|' + today + '|' + ev.start;
        if (fired[mk] || fired[(ev.auto ? 'a|' + ev.title : ev.id) + '|' + today + '|' + ev.start]) return;
        fired[mk] = Date.now(); changed = true;
        missed.push(ev);
        return;
      }
      if (diff > lead) return;
      const key = (ev.auto ? 'a|' + ev.title : ev.id) + '|' + today + '|' + ev.start;
      /* 稍后提醒还在冷却里：先当已提醒，时间到了再放出来 */
      const sn = loadSn();
      if (sn[key]) {
        if (sn[key] > Date.now()) return;
        delete sn[key]; saveSn(sn);
      }
      if (fired[key]) return;
      fired[key] = Date.now(); changed = true;
      const head = diff <= 0 ? '现在开始' : (diff + ' 分钟后开始');
      const title = head + '：' + ev.title;
      const body = [ev.start, ev.end].filter(Boolean).join('–') + (ev.place ? ' · ' + ev.place : '');
      const place = String(ev.place || '').trim();
      const link = place
        ? (/^https?:\/\//i.test(place)
          ? { url: place, label: '打开链接' }
          : { url: 'https://uri.amap.com/search?keyword=' + encodeURIComponent(place) + '&city=' + encodeURIComponent((DB.state.settings || {}).city || '福州'), label: '地图' })
        : null;
      U.toast(title + (body ? '　' + body : ''), 'ok', 9000);
      bar(title, body, key, 'calendar', link);
      push(title, body);
      Sound.play('remind');
      if (s.remindSpeak === true && typeof App !== 'undefined' && App.speakRaw) {
        setTimeout(() => { try { App.speakRaw(title + (body ? '，' + body : '')); } catch (_) { } }, 500);
      }
      if (!nudged && perm() === 'default') {
        nudged = true;
        setTimeout(() => U.toast('想让它在后台也提醒你？点左下角「提醒」授权系统通知', 'warn', 7000), 1600);
      }
    });
    if (missed.length) {
      const first = missed[0];
      const txt = missed.length === 1
        ? `「${first.title}」已经开始了（${first.start}–${first.end || ''}）`
        : `有 ${missed.length} 件事已经开始了：「${first.title}」等`;
      U.toast(txt, 'warn', 9000);
      push('刚才错过的提醒', txt);
    }
    if (changed) {
      const cut = Date.now() - 3 * 86400000;
      Object.keys(fired).forEach(k => { if (fired[k] < cut) delete fired[k]; });
      save(fired);
    }
  };

  const start = () => {
    if (timer) return;
    tick();
    timer = setInterval(tick, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  };

  const test = () => {
    const ok = push('知行台提醒测试', '能看到这条系统通知，就说明到点提醒通了');
    U.toast(ok ? '发出了测试通知，看屏幕右上角' : '页内提示正常；系统通知还没开权限，点「开启通知」', ok ? 'ok' : 'warn');
    Sound.play('remind');
    return ok;
  };

  const renderBtn = () => {
    const b = document.getElementById('remindBtn');
    if (!b) return;
    const on = !!(DB.state.settings || {}).remindOn;
    const p = perm();
    const bell = b.querySelector('svg');
    const label = document.getElementById('remindLabel');
    if (label) label.textContent = on ? '提醒' : '提醒·关';
    if (bell) bell.classList.toggle('off', !on);
    b.title = on
      ? `到点提醒已开（提前 ${DB.state.settings.remindLead} 分钟，系统通知${p === 'granted' ? '已授权' : '未授权'}）· 点一下关闭`
      : '到点提醒已关 · 点一下开启';
    b.classList.toggle('off', !on);
  };

  const toggle = () => {
    const s = DB.state.settings;
    s.remindOn = !s.remindOn;
    DB.commit();
    renderBtn();
    if (s.remindOn) {
      U.toast(`提醒已开启，日程开始前 ${s.remindLead} 分钟提示你`, 'ok');
      if (perm() === 'default') ask();
      Sound.play('tick');
      tick();
    } else {
      U.toast('提醒已关闭', 'warn');
    }
  };

  return { start, tick, test, ask, toggle, renderBtn, push };
})();
