/* ============================================================
   desktop.js —— 桌面外壳适配层
   只在「知行台.exe」里生效；用浏览器直接打开 index.html 时完全惰性，
   不会画标题栏、不会改任何布局。
   职责：
     1. 自绘无边框标题栏（拖动 / 双击最大化 / 最小化 / 关到托盘）
     2. 系统通知桥：页内提醒 → Windows 托盘气泡（比浏览器通知更稳）
     3. 托盘菜单「开始专注」→ 页面起专注计时
     4. 拖入 json 备份文件 → 直接恢复数据
     5. 顶部实时时钟，让窗口看起来是个应用而不是网页
   ============================================================ */
(function () {
  /* 跨平台桌面版（Electron）可能没有 window.chrome.webview，用 preload 暴露的 zxtNative 兜底 */
  const nativeBridge = window.zxtNative || null;
  const bridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : nativeBridge;
  const isDesktop = !!bridge;
  window.ZXT_DESKTOP = isDesktop;
  if (!isDesktop) return;

  /* 跨平台版（Electron preload）把外壳配置放在只读的 zxtInit 里；拷成可写全局，
     这样换令牌后 window.ZXT_MCP_URL 等还能被 desktop.js 更新（C# 外壳原本就是可写全局）。 */
  if (window.zxtInit && !window.zxtNativeApplied) {
    try {
      const zi = window.zxtInit;
      window.ZXT_VERSION = String(zi.version || window.ZXT_VERSION || '');
      window.ZXT_MCP_URL = String(zi.mcpUrl || '');
      window.ZXT_MCP_AUDIT = String(zi.mcpAudit || '');
      window.ZXT_MCP_CONFIG = String(zi.mcpConfig || '');
      window.ZXT_MCP_STDIO = String(zi.mcpStdio || '');
      window.ZXT_PLUGIN_BRIDGE = String(zi.pluginBridge || '');
      window.ZXT_PLUGIN_TOKEN = String(zi.pluginToken || '');
      window.ZXT_PHONE_URL = String(zi.phoneUrl || '');
      window.ZXT_PLATFORM = String(zi.platform || '');
      window.zxtNativeApplied = true;
    } catch (_) { }
  }

  const send = (s) => { try { bridge.postMessage(s); } catch (_) { } };

  /* 跨平台版用 Electron 的原生拖拽区（-webkit-app-region），双击最大化交给系统处理 */
  const isNativeShell = !!nativeBridge && !(window.chrome && window.chrome.webview && window.chrome.webview !== nativeBridge);
  if (isNativeShell) {
    try {
      const st = document.createElement('style');
      st.id = 'zxtNativeDragCss';
      st.textContent = '.winbar{-webkit-app-region:drag;user-select:none}.winbar button,.winbar .wb-btn{-webkit-app-region:no-drag}';
      (document.head || document.documentElement).appendChild(st);
    } catch (_) { }
  }

  const where = document.getElementById('verWhere');
  if (where) where.textContent = '桌面版';
  const verNum = document.getElementById('verNum');
  /* 以网页层版本为准：外壳里的 ZXT_VERSION 是编译时写死的，改它要重编 exe；
     两个号不一致时把鼠标停在版本号上能看到外壳那一个，免得对不上账 */
  const webVer = window.ZXT_WEB_VERSION ? String(window.ZXT_WEB_VERSION) : '';
  const shellVer = window.ZXT_VERSION ? String(window.ZXT_VERSION) : '';
  const shownVer = webVer || shellVer;
  if (verNum && shownVer) verNum.textContent = 'v' + shownVer.replace(/\.0$/, '');
  if (verNum && webVer && shellVer && webVer !== shellVer) {
    verNum.title = `网页层 v${webVer} · 外壳 v${shellVer}`;
  }

  /* ---------- 1. 标题栏 ---------- */
  const SVG_MIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const SVG_MAX = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.2" y="3.2" width="9.6" height="9.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  const SVG_REST = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="5.4" width="7.6" height="7.6" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.6 5.4V4.2a1.2 1.2 0 0 1 1.2-1.2h5a1.2 1.2 0 0 1 1.2 1.2v5a1.2 1.2 0 0 1-1.2 1.2h-1.2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
  const SVG_CLOSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 4.4l7.2 7.2M11.6 4.4l-7.2 7.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

  const bar = document.createElement('div');
  bar.className = 'winbar';
  bar.innerHTML =
    '<div class="wb-left">' +
      '<span class="wb-logo">知</span>' +
      '<span class="wb-name">知行台</span>' +
      '<span class="wb-tag">桌面版</span>' +
    '</div>' +
    '<div class="wb-mid"><span id="wbClock">--:--</span><span class="wb-dot">·</span><span id="wbDay"></span></div>' +
    '<div class="wb-btns">' +
      '<button class="wb-btn" data-wb="min" title="最小化" aria-label="最小化">' + SVG_MIN + '</button>' +
      '<button class="wb-btn" data-wb="max" id="wbMax" title="最大化" aria-label="最大化">' + SVG_MAX + '</button>' +
      '<button class="wb-btn wb-close" data-wb="close" title="关闭到托盘（提醒继续生效）" aria-label="关闭到托盘">' + SVG_CLOSE + '</button>' +
    '</div>';
  document.body.insertBefore(bar, document.body.firstChild);
  document.body.classList.add('has-winbar');

  const dragArea = bar.querySelector('.wb-left');
  const midArea = bar.querySelector('.wb-mid');

  const startDrag = (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.wb-btn')) return;
    if (isNativeShell) return; /* 拖拽交给 Electron 原生拖拽区 */
    send('drag');
  };
  bar.addEventListener('mousedown', startDrag);
  bar.addEventListener('dblclick', (e) => {
    if (e.target.closest('.wb-btn')) return;
    if (isNativeShell) return; /* Electron 的拖拽区双击由系统最大化/还原 */
    send('max');
  });

  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wb]');
    if (!b) return;
    send(b.dataset.wb);
  });

  /* 顶部时钟 */
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  const tickClock = () => {
    const d = new Date();
    const c = document.getElementById('wbClock');
    const w = document.getElementById('wbDay');
    if (c) c.textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (w) {
      const left = 24 * 60 - (d.getHours() * 60 + d.getMinutes());
      w.textContent = WD[d.getDay()] + (left > 0 ? ' · 今天还剩 ' + Math.floor(left / 60) + ' 小时 ' + (left % 60) + ' 分' : ' · 该收工了');
    }
  };
  tickClock();
  setInterval(tickClock, 20000);

  /* 外壳 → 页面 */
  bridge.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (typeof msg !== 'string') return;
    if (msg === 'state|max') {
      const b = document.getElementById('wbMax');
      if (b) { b.innerHTML = SVG_REST; b.title = '还原'; }
      document.body.classList.add('is-maxed');
    } else if (msg === 'state|normal') {
      const b = document.getElementById('wbMax');
      if (b) { b.innerHTML = SVG_MAX; b.title = '最大化'; }
      document.body.classList.remove('is-maxed');
    } else if (msg.indexOf('pin|') === 0) {
      window.ZXT_TOPMOST = msg.split('|')[1] === '1';
      try { if (typeof App !== 'undefined' && App.current === 'settings') App.renderSoft(); } catch (_) { }
    } else if (msg === 'mini|1') {
      document.body.classList.add('mini-mode');
      window.ZXT_MINI = true;
      try { if (typeof App !== 'undefined') App.goto('today'); } catch (_) { }
    } else if (msg === 'mini|0') {
      document.body.classList.remove('mini-mode');
      window.ZXT_MINI = false;
    } else if (msg === 'speakdone') {
      window.__zxtSpeakOn = false;
      window.__zxtSpeakPaused = false;
    } else if (msg === 'focus' || msg.indexOf('focus|') === 0) {
      const raw = msg.indexOf('|') >= 0 ? String(msg.split('|')[1] || '') : '';
      const min = raw ? (parseInt(raw, 10) || 25) : ((DB.state.settings || {}).focusMin || 25);
      if (typeof Focus !== 'undefined' && Focus.start) Focus.start({ minutes: min, title: '托盘发起的专注' });
    } else if (msg.indexOf('rest|') === 0) {
      const min = parseInt(msg.split('|')[1], 10) || 5;
      if (typeof Focus !== 'undefined' && Focus.startBreak) Focus.startBreak({ minutes: min });
    } else if (msg.indexOf('autostart|') === 0) {
      window.ZXT_AUTOSTART = msg.split('|')[1] === '1';
      try { if (typeof App !== 'undefined' && App.current === 'settings') App.renderSoft(); } catch (_) { }
    } else if (msg.indexOf('syncfolder|') === 0) {
      const raw = msg.slice(11);
      const bad = raw.charAt(0) === '!';
      if (!bad) window.ZXT_SYNC_DIR = raw;
      if (pending.sync) { const cb = pending.sync; pending.sync = null; try { cb(bad ? raw.slice(1) : raw); } catch (_) { } }
      if (bad && typeof U !== 'undefined') U.toast(raw.slice(1), 'warn');
      try { if (typeof App !== 'undefined' && App.current === 'settings') App.renderSoft(); } catch (_) { }
    } else if (msg.indexOf('statejson|') === 0) {
      const raw = msg.slice(10);
      if (pending.state) { const cb = pending.state; pending.state = null; try { cb(raw || null); } catch (_) { } }
    } else if (msg.indexOf('mcprotated|') === 0) {
      /* v5.89：外壳换完令牌，把新的 MCP / 审计 / 配置地址一起带回来 */
      const p = msg.split('|');
      const first = p[1] || '';
      const bad = first.charAt(0) === '!';
      if (!bad && first) {
        window.ZXT_MCP_URL = first;
        window.ZXT_MCP_AUDIT = p[2] || '';
        window.ZXT_MCP_CONFIG = p[3] || '';
      }
      if (pending.rotate) { const cb = pending.rotate; pending.rotate = null; try { cb(bad ? { ok: false, error: first.slice(1) } : { ok: true }); } catch (_) { } }
    } else if (msg.indexOf('update-status|') === 0) {
      /* v5.90：检查更新 / 一键升级的状态与错误（update-result|json 单独回） */
      const raw = msg.slice(14);
      const bad = raw.charAt(0) === '!';
      const text = bad ? raw.slice(1) : raw;
      window.ZXT_UPDATE_STATUS = text;
      if (bad) {
        const err = { ok: false, error: text };
        if (pending.updateCheck) { const cb = pending.updateCheck; pending.updateCheck = null; try { cb(err); } catch (_) { } }
        if (pending.updateApply) { const cb = pending.updateApply; pending.updateApply = null; try { cb(err); } catch (_) { } }
      }
      if (pending.updateStatus) { const cb = pending.updateStatus; pending.updateStatus = null; try { cb({ ok: !bad, text: text }); } catch (_) { } }
    } else if (msg.indexOf('update-result|') === 0) {
      let data = null;
      try { data = JSON.parse(msg.slice(14)); } catch (_) { data = { ok: false, error: '外壳返回的更新信息格式不对' }; }
      window.ZXT_UPDATE = data;
      if (pending.updateCheck) { const cb = pending.updateCheck; pending.updateCheck = null; try { cb(data); } catch (_) { } }
    } else if (msg.indexOf('update-progress|') === 0) {
      const p = msg.split('|');
      const pct = parseInt(p[1], 10) || 0;
      const text = p.slice(2).join('|');
      window.ZXT_UPDATE_PROGRESS = { pct: pct, text: text };
      if (pending.updateProgress) { try { pending.updateProgress(pct, text); } catch (_) { } }
    } else if (msg.indexOf('update-applying|') === 0) {
      const ver = msg.slice(16);
      window.ZXT_UPDATE_APPLYING = ver;
      if (pending.updateApply) { const cb = pending.updateApply; pending.updateApply = null; try { cb({ ok: true, version: ver }); } catch (_) { } }
    } else if (msg.indexOf('update-unsupported|') === 0) {
      /* v5.94：当前平台 / 版本形态不支持自动覆盖（如 Linux tar.gz、开发模式、macOS 应用目录不可写），外壳已打开发布页 */
      window.ZXT_UPDATE_UNSUPPORTED = msg.slice(19);
      if (pending.updateApply) { const cb = pending.updateApply; pending.updateApply = null; try { cb({ ok: false, unsupported: true }); } catch (_) { } }
    } else if (msg.indexOf('keyvault|') === 0) {
      const raw = msg.slice(9);
      if (pending.keys) { const cb = pending.keys; pending.keys = null; try { cb(raw); } catch (_) { } }
    } else if (msg === 'toast-check') {
      if (typeof U !== 'undefined' && U.toast) U.toast('窗口正常', 'ok', 1500);
    } else if (msg.indexOf('phonefile|') === 0) {
      const p = msg.split('|');
      const name = p[1] || '手机文件', saved = p[2] || '', token = p[3] || '';
      const base = window.ZXT_PHONE_URL || '';
      if (!base) return;
      try {
        const u = new URL(base);
        const url = 'http://127.0.0.1:' + u.port + '/inbox?t=' + encodeURIComponent(token) + '&name=' + encodeURIComponent(saved);
        fetch(url).then(r => { if (!r.ok) throw new Error('读取失败'); return r.blob(); }).then(b => {
          const f = new File([b], name, { type: b.type || '' });
          try { if (typeof App !== 'undefined' && App.closeAllModals) App.closeAllModals(); } catch (_) { }
          if (typeof Ingest !== 'undefined' && Ingest.handleFiles) Ingest.handleFiles([f]);
          if (typeof U !== 'undefined') U.toast('手机传来：' + name, 'ok');
        }).catch(() => { if (typeof U !== 'undefined') U.toast('手机文件读取失败，可以在数据目录 inbox 里找到', 'warn'); });
      } catch (_) { }
    } else if (msg === 'newtask') {
      if (typeof ViewStudy !== 'undefined' && ViewStudy.openForm) ViewStudy.openForm(null);
    } else if (msg === 'ingest') {
      try { if (typeof App !== 'undefined' && App.closeAllModals) App.closeAllModals(); } catch (_) { }
      try { if (typeof Ingest !== 'undefined' && Ingest.open) Ingest.open(); } catch (_) { }
    } else if (msg === 'shot') {
      try { if (typeof App !== 'undefined' && App.closeAllModals) App.closeAllModals(); } catch (_) { }
      try { if (typeof Ingest !== 'undefined' && Ingest.shot) Ingest.shot(); } catch (_) { }
    } else if (msg === 'clip') {
      try { if (typeof App !== 'undefined' && App.closeAllModals) App.closeAllModals(); } catch (_) { }
      try { if (typeof Ingest !== 'undefined' && Ingest.clip) Ingest.clip(); } catch (_) { }
    } else if (msg === 'newnote') {
      if (typeof ViewNotes !== 'undefined' && ViewNotes.openForm) ViewNotes.openForm(null);
    } else if (msg === 'backupnow') {
      try { localStorage.removeItem('zxt_backup_day'); } catch (_) { }
      autoBackup();
    } else if (msg === 'wake') {
      const inp = document.getElementById('dockInput');
      if (inp) { try { inp.focus(); } catch (_) { } }
    } else if (msg === 'voice') {
      try { if (typeof App !== 'undefined' && App.closeAllModals) App.closeAllModals(); } catch (_) { }
      const mic = document.getElementById('dockMic');
      if (mic) { try { mic.click(); } catch (_) { } }
    } else if (msg === 'summary') {
      summary();
    } else if (msg === 'speaktoday') {
      try { if (typeof App !== 'undefined' && App.speakDay) App.speakDay(0); } catch (_) { }
    } else if (msg === 'speakweek') {
      try { if (typeof App !== 'undefined' && App.speakWeek) App.speakWeek(); } catch (_) { }
    } else if (msg.indexOf('mute|') === 0) {
      const n = parseInt(msg.split('|')[1], 10);
      mute(isNaN(n) ? 60 : n);
    } else if (msg.indexOf('backup|') === 0) {
      const p = msg.split('|');
      if (p[1] === 'ok') {
        window.ZXT_LAST_BACKUP = p[2] || '1';
        try { if (typeof App !== 'undefined' && App.current === 'settings') App.renderSoft(); } catch (_) { }
      } else if (typeof U !== 'undefined' && U.toast) {
        U.toast('磁盘备份没写成：' + (p[2] || '未知原因'), 'warn');
      }
    } else if (msg.indexOf('backuplist|') === 0) {
      const raw = msg.slice(11);
      const rows = raw ? raw.split('\n').filter(Boolean).map((l) => {
        const a = l.split('|');
        return { name: a[0], kb: Number(a[1] || 0), at: a[2] || '' };
      }) : [];
      if (pending.list) { const cb = pending.list; pending.list = null; try { cb(rows); } catch (_) { } }
    } else if (msg.indexOf('backupdata|') === 0) {
      const rest = msg.slice(11);
      const i = rest.indexOf('|');
      const name = i < 0 ? '' : rest.slice(0, i);
      const body = i < 0 ? '' : rest.slice(i + 1);
      if (pending.read) { const cb = pending.read; pending.read = null; try { cb(body, name); } catch (_) { } }
    } else if (msg.indexOf('clip|') === 0) {
      const body = msg.slice(5);
      if (pending.clip) { const cb = pending.clip; pending.clip = null; try { cb({ kind: 'text', text: body }); } catch (_) { } }
    } else if (msg.indexOf('clipimg|') === 0) {
      const body = msg.slice(8);
      if (pending.clip) { const cb = pending.clip; pending.clip = null; try { cb({ kind: 'image', b64: body }); } catch (_) { } }
    } else if (msg.indexOf('clipfile|') === 0) {
      const rest = msg.slice(9);
      const i = rest.indexOf('|');
      const name = i < 0 ? '剪贴板文件' : rest.slice(0, i);
      const b64 = i < 0 ? '' : rest.slice(i + 1);
      if (clipBatch) {
        clipBatch.push({ name: name, b64: b64 });
        if (clipBatch.length >= clipNeed) {
          const rows = clipBatch; clipBatch = null; clipNeed = 0;
          if (pending.clip) { const cb = pending.clip; pending.clip = null; try { cb({ kind: 'files', files: rows }); } catch (_) { } }
        }
      } else if (pending.clip) {
        const cb = pending.clip; pending.clip = null; try { cb({ kind: 'file', name: name, b64: b64 }); } catch (_) { }
      }
    } else if (msg.indexOf('clipbegin|') === 0) {
      clipBatch = [];
      clipNeed = Math.max(1, parseInt(msg.slice(10), 10) || 1);
    } else if (msg === 'clipend') {
      if (clipBatch && pending.clip) {
        const rows = clipBatch; clipBatch = null; clipNeed = 0;
        const cb = pending.clip; pending.clip = null; try { cb({ kind: 'files', files: rows }); } catch (_) { }
      }
      clipBatch = null; clipNeed = 0;
    } else if (msg === 'clipfolder') {
      clipBatch = null; clipNeed = 0;
      if (pending.clip) { const cb = pending.clip; pending.clip = null; try { cb({ kind: 'folder' }); } catch (_) { } }
    } else if (msg === 'shotcancelled') {
      if (pending.shot) pending.shot = null;
      if (typeof U !== 'undefined' && U.toast) U.toast('已取消截屏', 'warn', 1800);
    } else if (msg.indexOf('shot|') === 0) {
      const rest = msg.slice(5);
      const i = rest.indexOf('|');
      const b64 = i < 0 ? rest : rest.slice(0, i);
      const err = i < 0 ? '' : rest.slice(i + 1);
      if (pending.shot) { const cb = pending.shot; pending.shot = null; try { cb(b64, err); } catch (_) { } }
    } else if (msg.indexOf('clipset|') === 0) {
      const p = msg.split('|');
      if (pending.clipimg) { const cb = pending.clipimg; pending.clipimg = null; try { cb(p[1], p[2] || ''); } catch (_) { } }
    } else if (msg.indexOf('savetext|') === 0) {
      const p = msg.split('|');
      if (pending.save) { const cb = pending.save; pending.save = null; try { cb(p[1], p[2] || ''); } catch (_) { } }
      else if (typeof U !== 'undefined' && U.toast) {
        if (p[1] === 'ok') U.toast('已存到 exports 文件夹', 'ok');
        else U.toast('没存成：' + (p[2] || '未知原因'), 'warn');
      }
    }
  });

  /* 时间小工具要放在最前面：下面首次 trayHint() 会用到，const 在声明前是取不到的 */
  const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
  const localISO = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

  /* 托盘问“今天还剩什么” */
  const summary = () => {
    try {
      const now = new Date();
      const hm = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
      const today = localISO(now);
      let list = [];
      if (typeof DB !== 'undefined' && DB.eventsOn) list = (DB.eventsOn(today) || []).map(x => x.ev);
      const rest = list.filter((e) => (e.start || '99:99') >= hm).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
      const tasks = (typeof DB !== 'undefined' && DB.state && DB.state.tasks ? DB.state.tasks : [])
        .filter((t) => t.status !== 'done' && (!t.due || t.due <= today));
      if (!rest.length && !tasks.length) { send('notify|今天已经清空了|没有待办日程，也没有到期的任务。'); return; }
      const head = rest.length ? ('接下来 ' + rest[0].start + ' ' + rest[0].title) : '今天没有更多日程了';
      const detail = rest.slice(0, 3).map((e) => e.start + ' ' + e.title).join('；');
      send('notify|' + head + '|' + (detail || '') + (tasks.length ? (detail ? '。' : '') + '还有 ' + tasks.length + ' 个到期任务：' + tasks.slice(0, 2).map((t) => t.title).join('、') : ''));
    } catch (_) { }
  };

  /* 鼠标停在托盘图标上就能看到“下一件”，每分钟刷新 */
  const trayHint = () => {
    try {
      if (typeof DB === 'undefined' || !DB.eventsOn) return;
      const now = new Date();
      const hm = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
      const today = localISO(now);
      const list = (DB.eventsOn(today) || []).map(x => x.ev).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
      const next = list.find((e) => (e.start || '99:99') >= hm);
      const rest = list.filter((e) => (e.end || '00:00') >= hm).length;
      let text;
      if (next) text = '下一件 ' + next.start + ' ' + next.title + (rest > 1 ? '（今天还有 ' + rest + ' 项）' : '');
      else if (list.length) text = '今天的安排都过完了 · 共 ' + list.length + ' 项';
      else {
        const due = (DB.state.tasks || []).filter((t) => t.status !== 'done' && t.due && t.due <= today);
        text = due.length ? '今天没日程，有 ' + due.length + ' 个任务到期：' + due[0].title : '今天没安排，随便记一条？';
      }
      send('tray|' + text);
    } catch (_) { }
  };
  trayHint();
  setInterval(trayHint, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) trayHint(); });

  /* 托盘“暂停提醒”：只保留一个计时器，重复点、提前恢复都不会打架 */
  const unmute = (silent) => {
    try {
      if (window.__zxtMuteTimer) { clearTimeout(window.__zxtMuteTimer); window.__zxtMuteTimer = null; }
      localStorage.removeItem('zxt_mute_until');
      if (typeof DB !== 'undefined') {
        DB.state.settings.remindOn = true;
        DB.saveSoon ? DB.saveSoon() : DB.save();
      }
      if (typeof Remind !== 'undefined' && Remind.renderBtn) Remind.renderBtn();
      if (!silent && typeof U !== 'undefined') U.toast('提醒已恢复', 'ok');
    } catch (_) { }
  };
  const mute = (min) => {
    try {
      if (!(min > 0)) { unmute(false); return; }
      if (typeof DB === 'undefined') return;
      DB.state.settings.remindOn = false;
      DB.saveSoon ? DB.saveSoon() : DB.save();
      if (typeof Remind !== 'undefined' && Remind.renderBtn) Remind.renderBtn();
      const until = Date.now() + min * 60000;
      localStorage.setItem('zxt_mute_until', String(until));
      if (window.__zxtMuteTimer) { clearTimeout(window.__zxtMuteTimer); window.__zxtMuteTimer = null; }
      const tick = () => {
        const left = until - Date.now();
        if (left <= 1000) {
          unmute(true);
          if (typeof U !== 'undefined') U.toast('提醒已恢复', 'ok');
          return;
        }
        window.__zxtMuteTimer = setTimeout(tick, Math.min(left, 60000));
      };
      window.__zxtMuteTimer = setTimeout(tick, Math.min(min * 60000, 60000));
    } catch (_) { }
  };

  /* 上次暂停还没到期就继续暂停 */
  try {
    const until = parseInt(localStorage.getItem('zxt_mute_until') || '0', 10);
    if (until && Date.now() < until) mute(Math.round((until - Date.now()) / 60000) || 1);
    else if (until) {
      /* 上次暂停提醒到点了，但软件是关着的：开机后要把提醒恢复回来 */
      if (typeof DB !== 'undefined') {
        DB.state.settings.remindOn = true;
        DB.saveSoon ? DB.saveSoon() : DB.save();
      }
      localStorage.removeItem('zxt_mute_until');
      if (typeof Remind !== 'undefined' && Remind.renderBtn) Remind.renderBtn();
    }
  } catch (_) { }

  /* 窗口标题 / 任务栏跟着页面走（专注计时、当前页） */
  const titleEl = document.querySelector('title');
  if (titleEl && window.MutationObserver) {
    let last = '';
    new MutationObserver(() => {
      const t = document.title;
      if (t && t !== last) { last = t; send('title|' + t); }
    }).observe(titleEl, { childList: true, subtree: true, characterData: true });
  }

  /* 托盘悬停文字：显示今天下一件事，鼠标扫到托盘就知道还有什么 */
  const syncTray = () => { trayHint(); };
  setTimeout(syncTray, 1500);
  setInterval(syncTray, 60000);

  /* ---------- 2. 系统通知桥 ---------- */
  window.__zxtNotify = (title, body) => {
    send('notify|' + String(title || '知行台').replace(/\|/g, ' ') + '|' + String(body || '').replace(/\|/g, ' '));
    return true;
  };

  /* ---------- 3. 拖入 .json 备份即恢复（其它文件交给 Ingest 解析） ---------- */
  window.__zxtRestoreJSON = (f) => {
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const snap = JSON.parse(String(rd.result));
        if (typeof DB === 'undefined' || !DB.restore) throw new Error('读不到数据层');
        if (!confirm('用「' + f.name + '」覆盖当前数据？（当前数据会被替换）')) return;
        /* 和「导入备份」保持一致：新备份不含 Key，先按 id / 地址接回本机 Key；覆盖前留快照 */
        try {
          const oldProv = (DB.state.providers || []).slice();
          (snap.providers || []).forEach(p => {
            if (!p || !p.__keysHidden) return;
            const old = oldProv.find(x => x && (x.id === p.id || (x.baseUrl === p.baseUrl && x.model === p.model)));
            if (old && old.keys) p.keys = old.keys;
            delete p.__keysHidden;
          });
        } catch (_) { }
        try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('拖入备份前', true); } catch (_) { }
        if (!DB.restore(snap)) throw new Error('备份格式不对');
        location.reload();
      } catch (err) {
        if (typeof U !== 'undefined') U.toast('导入失败：' + err.message, 'err');
      }
    };
    rd.readAsText(f);
  };

  /* ---------- 4. 桌面端小细节 ---------- */
  // 网页里 Ctrl+P/Ctrl+F 之类会弹浏览器 UI，桌面端直接拦掉无意义的键
  window.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (!ctrl) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'p' || k === 'f' || k === 's' || k === 'o' || k === 'u') {
      e.preventDefault();
    }
  }, true);

  // 去掉网页默认右键拖选，让窗口更像原生
  document.documentElement.style.setProperty('--winbar-h', '38px');

  /* ---------- 5. 侧栏「桌面版小贴士」，关掉就不再显示 ---------- */
  const mountTip = () => {
    let hidden = '';
    try { hidden = localStorage.getItem('zxt_desk_tip_hidden') || ''; } catch (_) { }
    if (hidden) return;
    const nav = document.querySelector('.sidebar nav');
    if (!nav) return;
    const tip = document.createElement('div');
    tip.className = 'desk-tip';
    tip.innerHTML =
      '<div class="dt-h"><span>桌面版小贴士</span><button class="dt-x" title="不再显示" aria-label="不再显示">×</button></div>' +
      '<p><b>Ctrl+Alt+Z</b> 叫回 · <b>N</b> 随手记</p>' +
      '<p><b>F</b> 投喂 · <b>X</b> 截屏 · <b>C</b> 剪贴板</p>' +
      '<p><b>V</b> 语音 · <b>R</b> 休息（字母都配 Ctrl+Alt）</p>';
    nav.insertAdjacentElement('afterend', tip);
    tip.querySelector('.dt-x').addEventListener('click', () => {
      try { localStorage.setItem('zxt_desk_tip_hidden', '1'); } catch (_) { }
      tip.remove();
    });
    /* 老用户看了很多天了：一周后自动收起，不再占地方 */
    try {
      const first = Number(localStorage.getItem('zxt_desk_tip_at') || 0);
      if (!first) localStorage.setItem('zxt_desk_tip_at', String(Date.now()));
      else if (Date.now() - first > 7 * 86400000) { localStorage.setItem('zxt_desk_tip_hidden', '1'); tip.remove(); }
    } catch (_) { }
  };
  mountTip();

  /* ---------- 6. 给页面用的小工具：打开文件夹 / 开机自启 / 磁盘备份 ---------- */
  const pending = {};
  let clipBatch = null, clipNeed = 0;
  let stateTimer = null, lastStateJson = '';
  window.ZxtDesk = {
    openData: function () { send('opendata'); },
    openBackups: function () { send('openbackups'); },
    openApp: function () { send('openapp'); },
    openSetup: function () { send('opensetup'); },
    openLogs: function () { send('openlogs'); },
    setAutoStart: function (on) { window.ZXT_AUTOSTART = !!on; send('autostart|' + (on ? '1' : '0')); },
    queryAutoStart: function () { send('autostart?'); },
    querySyncFolder: function (cb) { pending.sync = cb || null; send('syncfolder?'); },
    pickSyncFolder: function (cb) { pending.sync = cb || null; send('syncpick'); },
    setSyncFolder: function (path) { send('syncfolderset|' + String(path || '').replace(/\|/g, '/')); },
    /* 每次改动后把整库镜像到磁盘，浏览器数据被清也能从 state.json 找回 */
    saveState: function (json) {
      const s = String(json || '');
      if (!s || s === lastStateJson) return;
      lastStateJson = s;
      try { clearTimeout(stateTimer); } catch (_) { }
      stateTimer = setTimeout(() => { try { send('statejson|' + s); } catch (_) { } }, 700);
    },
    loadState: function (cb) { pending.state = cb || null; send('statejson?'); },
    /* API Key 只在 Windows 账户级加密文件里，state.json / localStorage / 备份都不放明文 */
    saveKeys: function (json) {
      let b64 = '';
      try { b64 = btoa(unescape(encodeURIComponent(String(json || '')))); } catch (_) { b64 = ''; }
      send('keyvault|' + b64);
    },
    loadKeys: function (cb) { pending.keys = cb || null; send('keyvault?'); },
    /* 清空数据时把主文件和备份一起删掉，避免旧 Key 被下一份坏文件“救”回来 */
    clearKeys: function () { send('keyvaultclear'); },
    dictate: function () { send('winh'); },
    /* 系统朗读：交给外壳，定时早报/复盘不用等用户点一下 */
    speak: function (text, rate, voice, volume) {
      send('speak|' + (Number(rate) || 1) + '|' + String(voice || '').replace(/\|/g, ' ') + '|' + (Number(volume) || 80) + '|' + String(text || ''));
    },
    speakPause: function () { send('speakpause'); },
    speakResume: function () { send('speakresume'); },
    speakStop: function () { send('speakstop'); },
    /* 窗口置顶：托盘里也有，这里给底部一句话和设置页共用 */
    toggleTopMost: function () { send('pin'); },
    queryTopMost: function () { send('pin?'); },
    /* 换一个本地接口令牌（v5.89）：外壳换完把新地址回传，window.ZXT_MCP_* 跟着更新 */
    rotateMcpToken: function (cb) { pending.rotate = cb || null; send('mcprotate'); },
    /* v5.90：检查更新 / 一键升级（外壳 Updater.cs：GitHub Releases → 下载校验 → 备份 → 退出后脚本覆盖并重启） */
    checkUpdate: function (cb) { pending.updateCheck = cb || null; send('updatecheck'); },
    downloadUpdate: function (cb) { pending.updateApply = cb || null; send('updatedownload'); },
    onUpdateProgress: function (cb) { pending.updateProgress = cb || null; },
    /* 今日小窗：缩到屏幕右下角，只留此刻和今天时间线 */
    mini: function () { send('mini'); },
    /* 磁盘上的自动备份 */
    listBackups: function (cb) { pending.list = cb; send('backuplist'); },
    readBackup: function (name, cb) { pending.read = cb; send('backupread|' + name); },
    /* 读系统剪贴板：复制了课表/通知，点一下就能直接投喂 */
    readClipboard: function (cb) { pending.clip = cb || null; send('clipread'); },
    /* 把生成的分享图直接放进系统剪贴板，聊天窗口里 Ctrl+V 就能发 */
    copyImage: function (dataUrl, cb) { pending.clipimg = cb || null; send('clipset|' + String(dataUrl || '')); },
    /* 截一张当前屏幕，交给资料解析（课表、通知、PPT 画面都可以） */
    captureScreen: function (cb) { pending.shot = cb || null; send('shot'); },
    /* 把文本存成文件（周报、清单、导出这类） */
    saveText: function (name, text, cb) {
      pending.save = cb || null;
      send('savetext|' + String(name || '导出.txt').replace(/\|/g, '-') + '|' + String(text || ''));
    }
  };

  /* 出错就落到本机日志里：以后真出问题，打开 logs 文件夹就能看到当时发生了什么 */
  const logLine = (txt) => { try { send('log|' + String(txt || '').slice(0, 800)); } catch (_) { } };
  window.ZxtLog = logLine;
  window.addEventListener('error', (e) => {
    try {
      const where = (e.filename || '').split('/').pop();
      logLine('[error] ' + (e.message || 'unknown') + ' @' + where + ':' + (e.lineno || 0));
    } catch (_) { }
  });
  window.addEventListener('unhandledrejection', (e) => {
    try {
      const r = e.reason || {};
      logLine('[promise] ' + (r.message || String(r || '')).slice(0, 300));
    } catch (_) { }
  });
  logLine('启动 · ' + (((document.querySelector('.ver') || {}).textContent || '').trim() || '知行台'));

  /* 每天自动在数据目录里留一份 JSON 备份（保留最近 14 份），免得浏览器数据被清掉就全没了 */
  const autoBackup = () => {
    try {
      const today = localISO(new Date());
      if (localStorage.getItem('zxt_backup_day') === today) return;
      if (typeof DB === 'undefined' || !DB.state) return;
      const s = DB.snapshot ? DB.snapshot() : JSON.stringify(DB.state);
      if (!s || s.length < 20) return;
      /* 磁盘备份可能被同步到网盘，先剔掉 API Key；恢复后重新填一下即可 */
      let safe = s;
      try {
        const o = JSON.parse(s);
        let n = 0;
        (o.providers || []).forEach(p => {
          if (p && p.keys) { p.keys = ''; p.keyIdx = 0; p.__keysHidden = true; n++; }
        });
        if (o.settings) delete o.settings.voice;
        if (n) safe = JSON.stringify(o);
      } catch (_) { safe = s.indexOf('"keys"') >= 0 ? '' : s; }
      if (!safe) return;
      send('backup|' + safe);
      localStorage.setItem('zxt_backup_day', today);
    } catch (_) { }
  };
  setTimeout(autoBackup, 4000);
  setInterval(autoBackup, 60 * 60 * 1000);

  /* 关窗/刷新前把还没落盘的改动立刻写掉，避免 260ms 节流窗口里丢数据 */
  const flushState = () => {
    try { if (typeof DB !== 'undefined' && DB.state && typeof DB.save === 'function') DB.save(); } catch (_) { }
  };
  window.addEventListener('beforeunload', flushState);
  window.addEventListener('pagehide', flushState);

  send('ready');
  send('autostart?');
  send('syncfolder?');
})();