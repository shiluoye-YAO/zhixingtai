/* 知行台 v5.90 · 页面级插件 API（用户脚本）
 *
 * 用户可以写一小段本地 JS，扩展知行台页面：
 *   Zxt.command(id, 标题, 运行函数, { icon, sub })  → 加进 Ctrl+K 命令面板
 *   Zxt.on(事件, 处理函数)                        → 监听数据事件 / state.change
 *   Zxt.style(css)                                → 注入只属于这个插件的样式
 *   Zxt.call(工具名, 参数)                        → 调 32 个内置数据工具（与 REST / MCP 同一套）
 *   Zxt.toast / Zxt.goto / Zxt.storage / Zxt.log
 * 脚本只保存在本机 state.userPlugins 里，不会上传；保存前会提示只运行可信代码。
 * 任何插件出错都被单独接住，不影响知行台本体和其他插件。
 * v5.91 起有权限声明（rec.perms）：command / hooks / style / notify / nav / storage / api.read / api.write / dom。
 *   新建脚本默认只开前 6 项 + api.read，不含「写数据」和「访问 DOM」；旧脚本没有 perms 字段按全权限兼容。
 *   没勾 dom 时 document / window / localStorage / fetch 等全局对象在脚本里被参数遮蔽成 undefined；
 *   同页面 JS 做不到绝对沙箱，只运行你信任的脚本。
 */
const UserPlugins = (() => {
  const API_VERSION = 1;
  const MAX_CODE = 60000;
  const MAX_PLUGINS = 40;
  const EVENTS = ['task.created', 'task.done', 'event.created', 'note.created', 'habit.checked', 'focus.done', 'state.change'];
  const EVENT_LABEL = {
    'task.created': '新建任务', 'task.done': '完成任务', 'event.created': '新建日程',
    'note.created': '新建事项', 'habit.checked': '习惯打卡', 'focus.done': '专注结束',
    'state.change': '数据变更', '*': '全部事件'
  };
  /* v5.91 权限模型 */
  const PERMS = ['command', 'hooks', 'style', 'notify', 'nav', 'storage', 'api.read', 'api.write', 'dom'];
  const PERM_LABEL = {
    command: '注册命令（命令面板）', hooks: '监听事件', style: '注入样式', notify: '弹出提示',
    nav: '跳转页面', storage: '独立存储', 'api.read': '读取数据（只读工具）',
    'api.write': '写入数据（增删改工具）', dom: '访问页面 DOM / 全局对象 / 网络'
  };
  const DEFAULT_PERMS = ['command', 'hooks', 'style', 'notify', 'nav', 'storage', 'api.read'];
  const ALL_PERMS = PERMS.slice();
  const WRITE_TOOLS = ['create_task', 'add_event', 'update_task', 'complete_task', 'add_note', 'check_habit', 'add_money',
    'delete_task', 'delete_event', 'update_note', 'delete_note', 'uncheck_habit', 'update_event', 'create_habit',
    'update_habit', 'delete_habit', 'create_countdown', 'update_countdown', 'delete_countdown', 'batch'];
  /* 没授 dom 权限时在 new Function 形参里遮蔽掉的全局名字 */
  const SHADOW_KEYS = ['document', 'window', 'globalThis', 'self', 'top', 'parent', 'frames', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Function'];

  const normPerms = (arr, fallback) => {
    if (arr === undefined || arr === null) return (fallback || DEFAULT_PERMS).slice();
    const src = Array.isArray(arr) ? arr : [];
    const out = [];
    src.forEach(p => { const k = String(p || '').trim(); if (PERMS.indexOf(k) >= 0 && out.indexOf(k) < 0) out.push(k); });
    return out;
  };
  /* 旧版本（v5.90）保存的脚本没有 perms 字段：按「全部权限」兼容，编辑器再保存一次就会写成显式清单 */
  const permsOf = (rec) => (rec && Array.isArray(rec.perms)) ? normPerms(rec.perms) : ALL_PERMS.slice();
  const hasPerm = (rec, perm) => permsOf(rec).indexOf(perm) >= 0;
  const needPerm = (rt, perm) => {
    if (hasPerm(rt.rec, perm)) return;
    throw new Error('缺少权限「' + perm + '」（' + (PERM_LABEL[perm] || perm) + '）：到插件编辑器里勾选这项权限，保存后再运行');
  };
  const realGlobal = (k) => {
    try {
      if (k === 'document') return (typeof document !== 'undefined') ? document : undefined;
      if (k === 'localStorage') return (typeof localStorage !== 'undefined') ? localStorage : undefined;
      if (k === 'window') return (typeof window !== 'undefined') ? window : undefined;
      if (k === 'globalThis') return (typeof globalThis !== 'undefined') ? globalThis : undefined;
      if (k === 'self') return (typeof self !== 'undefined') ? self : undefined;
      if (k === 'Function') return Function;
      if (k === 'fetch') return (typeof fetch !== 'undefined') ? fetch : undefined;
      if (typeof globalThis !== 'undefined' && k in globalThis) return globalThis[k];
    } catch (_) { }
    return undefined;
  };

  const SAMPLE = [
    "// 示例：完成任务时弹一句提示；命令面板输入「今日进度」看今天还剩多少",
    "Zxt.command('progress', '今日进度', () => {",
    "  const today = Zxt.call('get_today');",
    "  Zxt.toast('今天还有 ' + today.counts.openTasks + ' 个任务没完成', 'ok', 4000);",
    "}, { icon: '📊' });",
    "",
    "Zxt.on('task.done', (e) => {",
    "  Zxt.toast('太棒了，又完成一件：' + e.title, 'ok', 3500);",
    "});",
    "",
    "// 也可以给页面加自己的样式，例如：",
    "// Zxt.style('.my-mark { color: #6c5ce7; font-weight: 600; }');"
  ].join('\n');

  let runtime = [];
  let booted = false;
  let stateHooked = false;
  let seq = 0;

  const msgOf = (e) => {
    try { return String(e && e.message ? e.message : e).slice(0, 240); } catch (_) { return '未知错误'; }
  };
  const saveSoonSafe = () => { try { if (typeof DB !== 'undefined' && DB.saveSoon) DB.saveSoon(); } catch (_) { } };
  const toastSafe = (msg, kind, ms) => { try { if (typeof U !== 'undefined' && U.toast) U.toast(msg, kind || '', ms || 0); } catch (_) { } };
  const escSafe = (s) => (typeof U !== 'undefined' && U.esc) ? U.esc(s) : String(s == null ? '' : s);

  const list = () => {
    if (!DB.state.userPlugins || !Array.isArray(DB.state.userPlugins)) DB.state.userPlugins = [];
    return DB.state.userPlugins;
  };
  const find = (id) => list().find(p => p && p.id === id) || null;
  const uid = () => {
    seq++;
    return 'up_' + Date.now().toString(36) + '_' + seq.toString(36) + Math.random().toString(36).slice(2, 6);
  };
  const fmtTime = (t) => {
    if (!t) return '';
    try { return new Date(Number(t)).toLocaleString('zh-CN', { hour12: false }); } catch (_) { return ''; }
  };

  /* ---------- 错误记录（只存本机 localStorage，最多 40 条） ---------- */
  const LOG_KEY = 'zxt_plugin_errors_v1';
  const logError = (rec, msg) => {
    try {
      const arr = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      arr.unshift({ id: rec.id, name: rec.name || '未命名', msg: msg, at: Date.now() });
      localStorage.setItem(LOG_KEY, JSON.stringify(arr.slice(0, 40)));
    } catch (_) { }
  };
  const errorLogs = () => {
    try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) { return []; }
  };

  /* ---------- 运行时：挂载 / 卸载 / 出错 ---------- */
  const fail = (rt, e) => {
    const msg = msgOf(e);
    rt.errors++;
    rt.error = msg;
    const rec = rt.rec;
    if (rec.lastError !== msg) {
      rec.lastError = msg;
      rec.lastErrorAt = Date.now();
      saveSoonSafe();
    }
    logError(rec, msg);
  };

  const removeStyles = (rt) => {
    (rt.styles || []).forEach(el => { try { el.remove(); } catch (_) { } });
    rt.styles = [];
  };

  const cleanup = () => {
    runtime.forEach(rt => { removeStyles(rt); });
    runtime = [];
  };

  const apiFor = (rt) => {
    const rec = rt.rec;
    const id = rec.id;
    const storagePrefix = 'zxt_up_' + id + '_';
    const storage = {
      get(key, def) {
        needPerm(rt, 'storage');
        try {
          const raw = localStorage.getItem(storagePrefix + String(key));
          return raw == null ? def : JSON.parse(raw);
        } catch (_) { return def; }
      },
      set(key, val) {
        needPerm(rt, 'storage');
        try { localStorage.setItem(storagePrefix + String(key), JSON.stringify(val)); return true; } catch (_) { return false; }
      },
      del(key) { needPerm(rt, 'storage'); try { localStorage.removeItem(storagePrefix + String(key)); } catch (_) { } },
      keys() {
        needPerm(rt, 'storage');
        try {
          const out = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.indexOf(storagePrefix) === 0) out.push(k.slice(storagePrefix.length));
          }
          return out;
        } catch (_) { return []; }
      }
    };
    return {
      id: id,
      name: rec.name || '未命名插件',
      version: API_VERSION,
      events: EVENTS.slice(),
      command(cid, title, run, opts) {
        needPerm(rt, 'command');
        if (typeof cid !== 'string' || !cid.trim()) throw new Error('command：第一个参数 id 必须是非空字符串');
        if (typeof title !== 'string' || !title.trim()) throw new Error('command：标题必须是非空字符串');
        if (typeof run !== 'function') throw new Error('command：运行函数必须是 function');
        const o = (opts && typeof opts === 'object') ? opts : {};
        const fullId = 'user.' + id + '.' + cid.trim();
        rt.commands = rt.commands.filter(c => c.id !== fullId);
        rt.commands.push({
          id: fullId,
          title: title.trim(),
          sub: String(o.sub || ('插件 · ' + (rec.name || '未命名插件'))),
          icon: String(o.icon || '🧩'),
          key: '',
          run: () => {
            try { return run(); } catch (e) {
              fail(rt, e);
              toastSafe('插件「' + (rec.name || '未命名') + '」命令出错：' + msgOf(e), 'err', 5000);
            }
          }
        });
      },
      on(event, handler) {
        needPerm(rt, 'hooks');
        const ev = String(event == null ? '' : event).trim();
        if (!ev) throw new Error('on：缺少事件名');
        if (typeof handler !== 'function') throw new Error('on：处理函数必须是 function');
        if (ev === 'state.change') { rt.stateHooks.push(handler); return; }
        if (EVENTS.indexOf(ev) < 0 && ev !== '*') throw new Error('on：未知事件「' + ev + '」，可用：' + EVENTS.join(' / '));
        if (!rt.hooks[ev]) rt.hooks[ev] = [];
        rt.hooks[ev].push(handler);
      },
      style(css) {
        needPerm(rt, 'style');
        const text = String(css == null ? '' : css);
        if (!text) return;
        if (typeof document === 'undefined') return;
        const el = document.createElement('style');
        el.setAttribute('data-zxt-plugin', id);
        el.textContent = text;
        (document.head || document.documentElement).appendChild(el);
        rt.styles.push(el);
      },
      toast(msg, kind, ms) { needPerm(rt, 'notify'); toastSafe(String(msg == null ? '' : msg), kind || '', ms || 0); },
      goto(view) {
        needPerm(rt, 'nav');
        try { if (typeof App !== 'undefined' && App.goto) App.goto(String(view || 'today')); } catch (e) { fail(rt, e); }
      },
      call(name, args) {
        const nm = String(name || '');
        if (WRITE_TOOLS.indexOf(nm) >= 0) needPerm(rt, 'api.write'); else needPerm(rt, 'api.read');
        const api = (typeof ZxtApi !== 'undefined' && ZxtApi) ? ZxtApi : (typeof window !== 'undefined' && window.ZxtApi);
        if (!api || !api.callSync) throw new Error('call：数据接口不可用');
        const r = api.callSync(nm, (args && typeof args === 'object') ? args : {});
        if (!r || !r.ok) throw new Error('call「' + String(name || '') + '」失败：' + ((r && r.error) || '未知错误'));
        return r.result;
      },
      storage: storage,
      log() {
        try { console.log.apply(console, ['[知行台插件 ' + (rec.name || id) + ']'].concat(Array.prototype.slice.call(arguments))); } catch (_) { }
      }
    };
  };

  const mount = (rec) => {
    const rt = { id: rec.id, rec: rec, commands: [], styles: [], hooks: {}, stateHooks: [], error: '', errors: 0 };
    runtime.push(rt);
    try {
      const dom = hasPerm(rec, 'dom');
      const fn = new Function('Zxt', ...SHADOW_KEYS, '"use strict";\n' + String(rec.code || '') + '\n//# sourceURL=zxt-plugin-' + rec.id + '.js');
      const args = [apiFor(rt)];
      SHADOW_KEYS.forEach(k => args.push(dom ? realGlobal(k) : undefined));
      fn.apply(undefined, args);
      if (rec.lastError) { rec.lastError = ''; rec.lastErrorAt = 0; saveSoonSafe(); }
    } catch (e) {
      rt.commands = [];
      rt.hooks = {};
      rt.stateHooks = [];
      removeStyles(rt);
      fail(rt, e);
    }
  };

  const boot = () => {
    if (booted) return;
    booted = true;
    if (!stateHooked && typeof DB !== 'undefined' && DB.onChange) {
      try {
        DB.onChange(() => { dispatchStateChange(); });
        stateHooked = true;
      } catch (_) { }
    }
    reload();
  };

  const reload = () => {
    cleanup();
    list().filter(p => p && p.enabled).forEach(mount);
    emit('app.ready', {});
  };

  const dispatchStateChange = () => {
    runtime.forEach(rt => {
      (rt.stateHooks || []).forEach(fn => {
        try { fn({}); } catch (e) { fail(rt, e); }
      });
    });
  };

  const emit = (name, data) => {
    if (!runtime.length) return;
    const payload = data || {};
    runtime.forEach(rt => {
      /* 通配符 * 只收数据事件；app.ready 这类生命周期事件要显式监听，免得挂 * 的插件一启动就被触发 */
      const hs = (rt.hooks[name] || []).concat(name === 'app.ready' ? [] : (rt.hooks['*'] || []));
      hs.forEach(fn => {
        try { fn(payload); } catch (e) { fail(rt, e); }
      });
    });
  };

  const commands = () => {
    const out = [];
    runtime.forEach(rt => { (rt.commands || []).forEach(c => out.push(c)); });
    return out;
  };

  const hookCount = (rt) => {
    let n = 0;
    Object.keys(rt.hooks || {}).forEach(k => { n += rt.hooks[k].length; });
    return n + (rt.stateHooks || []).length;
  };

  const status = (id) => {
    const rec = find(id);
    if (!rec) return null;
    const rt = runtime.find(r => r.id === id) || null;
    return {
      enabled: !!rec.enabled,
      running: !!rt,
      error: rt ? rt.error : '',
      commands: rt ? rt.commands.length : 0,
      hooks: rt ? hookCount(rt) : 0,
      errors: rt ? rt.errors : 0,
      perms: permsOf(rec)
    };
  };

  /* ---------- 增删改 ---------- */
  const create = (o) => {
    const src = o && typeof o === 'object' ? o : {};
    const now = Date.now();
    const rec = {
      id: uid(),
      name: String(src.name || '未命名脚本').trim().slice(0, 40) || '未命名脚本',
      description: String(src.description || '').trim().slice(0, 120),
      code: String(src.code || '').slice(0, MAX_CODE),
      enabled: src.enabled !== false,
      perms: normPerms(src.perms, DEFAULT_PERMS),
      createdAt: now,
      updatedAt: now,
      lastError: '',
      lastErrorAt: 0
    };
    list().push(rec);
    return rec;
  };

  const update = (id, patch) => {
    const rec = find(id);
    if (!rec) return null;
    const p = patch && typeof patch === 'object' ? patch : {};
    if (p.name !== undefined) rec.name = String(p.name || '未命名脚本').trim().slice(0, 40) || '未命名脚本';
    if (p.description !== undefined) rec.description = String(p.description || '').trim().slice(0, 120);
    if (p.code !== undefined) rec.code = String(p.code || '').slice(0, MAX_CODE);
    if (p.enabled !== undefined) rec.enabled = !!p.enabled;
    if (p.perms !== undefined) rec.perms = normPerms(p.perms, []);
    rec.updatedAt = Date.now();
    return rec;
  };

  const remove = (id) => {
    DB.state.userPlugins = list().filter(p => p && p.id !== id);
  };

  const setEnabled = (id, on) => {
    const rec = find(id);
    if (!rec) return null;
    rec.enabled = !!on;
    rec.updatedAt = Date.now();
    return rec;
  };

  /* ---------- 插件中心里的面板 ---------- */
  const badgeOf = (rec) => {
    const st = status(rec.id);
    if (!rec.enabled) return '<span class="up-state off">已停用</span>';
    if (st && st.error) return '<span class="up-state bad">出错</span>';
    if (st && st.running) return '<span class="up-state ok">运行中</span>';
    return '<span class="up-state off">未运行</span>';
  };

  const cardHtml = (rec) => {
    const st = status(rec.id) || { commands: 0, hooks: 0 };
    const meta = ['命令 ' + st.commands + ' 个', '钩子 ' + st.hooks + ' 个', rec.updatedAt ? '改动于 ' + fmtTime(rec.updatedAt) : ''].filter(Boolean).join(' · ');
    const pl = permsOf(rec);
    const shortLabel = (k) => String(PERM_LABEL[k] || k).replace(/（.*?）/g, '');
    const permTxt = pl.length ? pl.map(shortLabel).join('、') : '无（脚本只能调用 Zxt.log）';
    const risky = pl.indexOf('dom') >= 0 || pl.indexOf('api.write') >= 0;
    return `<div class="up-card" data-id="${escSafe(rec.id)}">
      <div class="up-card-top">
        <b>${escSafe(rec.name || '未命名脚本')}</b>${badgeOf(rec)}
        <span class="spacer"></span>
        <label class="plg-switch"><input type="checkbox" data-up-on ${rec.enabled ? 'checked' : ''}> 启用</label>
        <button class="btn btn-sm" data-up-edit>编辑</button>
        <button class="btn btn-sm btn-danger" data-up-del>删除</button>
      </div>
      ${rec.description ? `<div class="small muted up-desc">${escSafe(rec.description)}</div>` : ''}
      <div class="up-meta small muted">${escSafe(meta)}</div>
      <div class="up-perms small muted">权限：${escSafe(permTxt)}${risky ? ' <span class="up-perm-warn">（含写数据 / DOM，只给信任的脚本）</span>' : ''}</div>
      ${rec.lastError ? `<div class="up-err small">${escSafe(rec.lastError)}</div>` : ''}
    </div>`;
  };

  const panelHtml = () => {
    const arr = list();
    return `<div class="up-wrap" id="upWrap">
      <div class="up-head">
        <div class="up-title"><b>页面插件（用户脚本）</b><span class="small muted">写几行本地 JS，就能给知行台加命令、监听事件、注入样式、调用数据接口；脚本只存在本机、不上传</span></div>
        <div class="up-head-btns">
          <button class="btn btn-sm" data-up-sample title="添加一个可直接运行的示例脚本">＋ 加一个示例</button>
          <button class="btn btn-sm btn-primary" data-up-new>＋ 新建脚本</button>
        </div>
      </div>
      <div class="up-list">${arr.length ? arr.map(cardHtml).join('') : '<div class="empty" style="padding:16px">还没有页面脚本。点「加一个示例」马上看效果，或点「新建脚本」自己写。</div>'}</div>
      <div class="up-api small muted">
        <b>API 速查</b>
        <code>Zxt.command(id, 标题, fn, {icon})</code>
        <code>Zxt.on('task.done' | 'task.created' | 'event.created' | 'note.created' | 'habit.checked' | 'focus.done' | 'state.change' | '*', fn)</code>
        <code>Zxt.call('create_task', {title:'…'})</code>（与 REST / MCP 同一套 32 个数据工具）
        <code>Zxt.style(css)</code> <code>Zxt.toast(msg, 'ok')</code> <code>Zxt.goto('today')</code>
        <code>Zxt.storage.get/set/del/keys</code>（每个插件独立的本机键值空间）
        <div class="up-api-perm small muted">权限按脚本单独授权：<code>api.read</code> 只读、<code>api.write</code> 增删改、<code>dom</code> 才给 document / fetch 等全局对象；没勾的能力调用就报错。同页面 JS 不是绝对沙箱，只运行你信任的脚本。</div>
      </div>
    </div>`;
  };

  const panelBind = (mask, opts) => {
    const o = opts || {};
    const close = o.close || (() => { });
    const reopen = o.reopen || (() => { });
    const findEl = (el) => {
      const cardEl = el.closest('.up-card');
      return cardEl ? find(cardEl.dataset.id) : null;
    };
    const save = () => { try { if (DB.commit) DB.commit(); else DB.save(); } catch (_) { } };
    const root = mask.querySelector('.up-wrap');
    if (!root) return;

    root.querySelectorAll('[data-up-on]').forEach(inp => {
      inp.onchange = () => {
        const rec = findEl(inp);
        if (!rec) return;
        setEnabled(rec.id, inp.checked);
        save();
        reload();
        close(); setTimeout(reopen, 60);
      };
    });
    root.querySelectorAll('[data-up-edit]').forEach(btn => {
      btn.onclick = () => {
        const rec = findEl(btn);
        if (!rec) return;
        close();
        setTimeout(() => editor(rec.id, { reopen: reopen }), 60);
      };
    });
    root.querySelectorAll('[data-up-del]').forEach(btn => {
      btn.onclick = () => {
        const rec = findEl(btn);
        if (!rec) return;
        const ask = (typeof U !== 'undefined' && U.confirmBox)
          ? U.confirmBox('删除页面插件', '确定删除「' + (rec.name || '未命名脚本') + '」吗？脚本本身会删掉，它用 Zxt.storage 存的数据会留着。', { okText: '删除', danger: true })
          : Promise.resolve(true);
        ask.then(ok => {
          if (!ok) return;
          remove(rec.id);
          save();
          reload();
          close(); setTimeout(reopen, 60);
        });
      };
    });

    const newBtn = root.querySelector('[data-up-new]');
    if (newBtn) newBtn.onclick = () => {
      if (list().length >= MAX_PLUGINS) { toastSafe('页面脚本最多 ' + MAX_PLUGINS + ' 个，先删掉不用的', 'warn', 4000); return; }
      close(); setTimeout(() => editor(null, { reopen: reopen }), 60);
    };
    const sampleBtn = root.querySelector('[data-up-sample]');
    if (sampleBtn) sampleBtn.onclick = () => {
      if (list().length >= MAX_PLUGINS) { toastSafe('页面脚本最多 ' + MAX_PLUGINS + ' 个，先删掉不用的', 'warn', 4000); return; }
      create({ name: '示例：完成提示 + 今日进度', description: '完成任务时弹一句提示；命令面板输入「今日进度」看今天还剩多少', code: SAMPLE, enabled: true });
      save();
      reload();
      close(); setTimeout(reopen, 60);
    };
  };

  /* ---------- 编辑器 ---------- */
  const editor = (id, opts) => {
    const o = opts || {};
    const rec = id ? find(id) : null;
    const isNew = !rec;
    const reopen = o.reopen || (() => {
      if (typeof Plugins !== 'undefined' && Plugins.open) Plugins.open();
      else if (typeof App !== 'undefined' && App.goto) App.goto('settings');
    });
    const data = rec || { name: '', description: '', code: SAMPLE, enabled: true, perms: DEFAULT_PERMS.slice() };
    const curPerms = permsOf(data);
    if (typeof U === 'undefined' || !U.modal) return;
    U.modal({
      title: isNew ? '新建页面脚本' : '编辑页面脚本',
      wide: true,
      body: `<div class="up-ed">
        <div class="up-ed-row">
          <label class="field"><span>名称</span><input type="text" data-up-name maxlength="40" value="${escSafe(data.name)}" placeholder="例如：每日完成提示"></label>
          <label class="field"><span>说明（可选）</span><input type="text" data-up-desc maxlength="120" value="${escSafe(data.description || '')}" placeholder="一句话说明这个脚本做什么"></label>
        </div>
        <div class="up-perm-edit">
          <div class="small muted">权限（只勾脚本真正需要的；默认不含「写数据」和「访问 DOM」）</div>
          <div class="up-perm-list">${PERMS.map(k => `<label class="up-perm"><input type="checkbox" data-up-perm value="${k}" ${curPerms.indexOf(k) >= 0 ? 'checked' : ''}> ${escSafe(PERM_LABEL[k])}</label>`).join('')}</div>
        </div>
        <label class="field"><span>脚本代码（JavaScript；默认只能直接用 <code>Zxt</code>，勾了「访问页面 DOM」才会传入 document / fetch 等全局对象）</span>
          <textarea data-up-code class="up-code" rows="16" spellcheck="false" placeholder="// 在这里写你的脚本">${escSafe(data.code)}</textarea></label>
        <div class="up-ed-tip small muted">
          <label class="plg-switch"><input type="checkbox" data-up-enabled ${data.enabled !== false ? 'checked' : ''}> 保存后立即启用</label>
          <span>常用：<code>Zxt.command</code>、<code>Zxt.on</code>、<code>Zxt.style</code>、<code>Zxt.call</code>、<code>Zxt.toast</code>、<code>Zxt.goto</code>、<code>Zxt.storage</code>。写数据要勾「写入数据」，读数据要勾「读取数据」。同页面 JS 不是绝对沙箱，只运行你信任的代码。</span>
        </div>
        <div class="up-ed-err small" data-up-err></div>
      </div>`,
      footer: `<span class="small muted">保存后马上运行，出错会指出来</span><button class="btn" data-modal-close>取消</button><button class="btn btn-primary" data-up-save>保存并运行</button>`,
      onMount: (mask, close) => {
        const nameEl = mask.querySelector('[data-up-name]');
        const descEl = mask.querySelector('[data-up-desc]');
        const codeEl = mask.querySelector('[data-up-code]');
        const onEl = mask.querySelector('[data-up-enabled]');
        const errEl = mask.querySelector('[data-up-err]');
        const permEls = mask.querySelectorAll('[data-up-perm]');
        const showErr = (msg) => { if (errEl) errEl.textContent = msg || ''; };
        mask.querySelector('[data-up-save]').onclick = () => {
          const name = nameEl.value.trim() || '未命名脚本';
          const code = codeEl.value;
          const perms = [];
          permEls.forEach(p => { if (p.checked) perms.push(p.value); });
          if (!code.trim()) { showErr('脚本代码不能为空'); codeEl.focus(); return; }
          if (code.length > MAX_CODE) { showErr('脚本太长了（最多 ' + MAX_CODE + ' 字符）'); return; }
          let target = rec;
          if (isNew) {
            if (list().length >= MAX_PLUGINS) { showErr('页面脚本最多 ' + MAX_PLUGINS + ' 个，先删掉不用的'); return; }
            target = create({ name: name, description: descEl.value, code: code, enabled: onEl.checked, perms: perms });
          } else {
            update(rec.id, { name: name, description: descEl.value, code: code, enabled: onEl.checked, perms: perms });
          }
          try { if (DB.commit) DB.commit(); else DB.save(); } catch (_) { }
          reload();
          const st = status(target.id);
          if (onEl.checked && st && st.error) {
            showErr('已保存，但运行出错：' + st.error);
            toastSafe('脚本已保存，但运行出错，看弹窗里的提示', 'err', 5000);
            return;
          }
          toastSafe(isNew ? '已新建并运行：' + target.name : '已保存：' + target.name, 'ok', 3000);
          close();
          setTimeout(reopen, 60);
        };
      }
    });
  };

  /* ---------- 入口 ---------- */
  const openCenter = () => {
    if (typeof Plugins !== 'undefined' && Plugins.open) {
      Plugins.open();
      setTimeout(() => {
        try { const el = document.querySelector('#upWrap'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (_) { }
      }, 140);
    }
  };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    /* 脚本在 app.js 之后加载，所以这里的 DOMContentLoaded 会在 App.boot 之后执行 */
    document.addEventListener('DOMContentLoaded', () => { try { boot(); } catch (_) { } });
  }

  return {
    API_VERSION, EVENTS, EVENT_LABEL, SAMPLE, MAX_CODE, MAX_PLUGINS,
    PERMS, PERM_LABEL, DEFAULT_PERMS, ALL_PERMS, WRITE_TOOLS, permsOf, hasPerm,
    list, find, create, update, remove, setEnabled,
    boot, reload, emit, commands, status, errorLogs,
    panelHtml, panelBind, editor, openCenter,
    _reset: () => { cleanup(); booted = false; }
  };
})();
