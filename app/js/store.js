/* ============ 数据层 ============ */
const DB = (() => {
  const KEY = 'zhixingtai_state_v1';

  const defaultSettings = () => ({
    userName: '',
    dayStart: '08:00',
    dayEnd: '22:30',
    weekendStart: '09:00',
    weekendEnd: '22:30',
    weekendMax: 300,
    breakMin: 10,
    dailyStudyMax: 240,
    weekGoal: 0,
    weekendStudy: true,
    mealOn: true,
    mealStart: '11:40',
    mealEnd: '12:40',
    dinnerStart: '17:40',
    dinnerEnd: '18:40',
    city: '福州',
    buffer: 1.2,
    maxChunk: 60,
    minChunk: 25,
    planHorizon: 14,
    busyDays: [],
    taskSort: 'due',
    autoPlan: true,
    peakOn: false,
    peakStart: '09:00',
    peakEnd: '11:00',
    theme: 'light',
    viaProxy: true,
    proxyUrl: 'http://127.0.0.1:8787',
    remindOn: true,
    remindLead: 10,
    quietOn: true,
    quietStart: '22:00',
    quietEnd: '08:00',
    voiceAuto: true,
    sitOn: true,
    sitMin: 60,
    workHoursOn: false,
    workStart: '08:00',
    workEnd: '22:00',
    workDays: [0, 1, 2, 3, 4, 5, 6],
    reviewTaskOn: false,
    focusMin: 25,
    focusGoal: 120,
    focusSound: true,
    moneyBudget: 3000,
    fixedCosts: [], fixedPaid: {},
    weekStart: 1,
    /* v1.9 外观与备份 */
    themeMode: 'light',
    fontSize: 'normal',
    density: 'cozy',
    lastBackup: 0,
    backupSnooze: 0,
    countdownShow: true,
    nudgeHour: 21,
    accent: 'violet',
    cloud: { url: '', user: '', folder: 'zhixingtai', autoMin: 0, lastSync: 0, lastRemoteSavedAt: 0, lastLocalChange: 0, lastSyncAt: 0, lastResult: '', deviceId: '', encrypted: true }
  });

  const defaultProfile = () => ({
    name: '',
    role: '',
    goal: '',
    wake: '07:30',
    sleep: '23:30',
    energy: '',
    habits: '',
    avoid: '',
    freeText: '',
    constraints: [],
    aiSummary: '',
    updatedAt: 0
  });

  const blank = () => ({
    version: 5,
    settings: defaultSettings(),
    profile: defaultProfile(),
    events: [],
    notes: [],
    tasks: [],
    plans: [],
    planMeta: null,
    providers: [],
    logs: [],
  notices: [],
    money: [],
    habits: [],
    checks: {},
    focusLog: [],
    ingestLog: [],
    countdowns: [],
    pluginHooks: [],
    pluginLog: [],
    userPlugins: [],
    automations: [],
    automationLog: [],
    autoMarks: {},
    caldavDeleted: [],
    templates: { tasks: [], events: [] },
    trash: [],
    createdAt: Date.now()
  });

  let state = blank();
  /* 数据版本号：每次保存 / 提交通知自增，搜索索引、统计缓存据此判断要不要重算 */
  let rev = 0;
  const listeners = [];
  /* 插件中心：数据层只负责广播事件，网络发送和失败重试交给 Plugins，避免拖慢保存 */
  const emitPlugin = (name, data) => {
    try { if (typeof Automation !== 'undefined' && Automation.fire) Automation.fire(name, data || {}); } catch (_) { }
    try { if (typeof Plugins !== 'undefined' && Plugins.emit) Plugins.emit(name, data || {}); } catch (_) { }
    try { if (typeof UserPlugins !== 'undefined' && UserPlugins.emit) UserPlugins.emit(name, data || {}); } catch (_) { }
  };

  /* API Key 不跟日程一起落盘：桌面版单独交给 Windows 账户级加密文件（keys.dat） */
  let vaultReady = false;
  /* 只有用户真的改了模型 Key 才允许用空内容覆盖加密文件；恢复旧备份时不能把 Key 弄丢 */
  let vaultDirty = false;
  let lastVaultJson = '';
  /* 整库替换期间暂停写加密文件，等 Key 接回去再写，避免中间态把 Key 冲掉 */
  let vaultLock = false;
  const vaultApi = () => (window.ZxtDesk && window.ZxtDesk.saveKeys && window.ZxtDesk.loadKeys) ? window.ZxtDesk : null;
  const vaultBag = () => {
    const srcVoice = (state.settings && state.settings.voice) || {};
    const voice = {
      appid: String(srcVoice.appid || '').trim(),
      key: String(srcVoice.key || '').trim(),
      secret: String(srcVoice.secret || '').trim()
    };
    const hasVoice = !!(voice.appid || voice.key || voice.secret);
    const caldav = (state.settings && state.settings.caldav && state.settings.caldav.pass)
      ? { pass: String(state.settings.caldav.pass) } : null;
    return {
      v: 3,
      providers: (state.providers || []).map(p => ({
        id: p.id, presetId: p.presetId, keys: String(p.keys || ''), keyIdx: Number(p.keyIdx) || 0
      })).filter(x => x.keys),
      voice: hasVoice ? voice : null,
      caldav
    };
  };
  /* 整库替换 / 恢复快照前先把内存里的 Key 抄一份，替换后按 id 或预设接回去 */
  const keyCarry = () => (state.providers || []).filter(p => p && String(p.keys || '').trim()).map(p => ({
    id: p.id, presetId: p.presetId, keys: String(p.keys), keyIdx: Number(p.keyIdx) || 0
  }));
  const reattachKeys = (carry) => {
    if (!carry || !carry.length) return 0;
    const byId = {}, byPreset = {};
    carry.forEach(x => { if (x.id) byId[x.id] = x; if (x.presetId) byPreset[x.presetId] = x; });
    let n = 0;
    (state.providers || []).forEach(p => {
      if (!p || String(p.keys || '').trim()) return;
      const x = byId[p.id] || byPreset[p.presetId];
      if (x && x.keys) { p.keys = x.keys; p.keyIdx = Number(x.keyIdx) || 0; n++; }
    });
    return n;
  };
  const voiceCarry = () => {
    const v = (state.settings && state.settings.voice) || {};
    return (v.appid || v.key || v.secret) ? Object.assign({}, v) : null;
  };
  const reattachVoice = (v) => {
    if (!v) return;
    state.settings = state.settings || defaultSettings();
    state.settings.voice = Object.assign({}, v, state.settings.voice || {});
  };
  const caldavCarry = () => {
    const c = (state.settings && state.settings.caldav) || {};
    return c.pass ? { pass: String(c.pass) } : null;
  };
  const reattachCaldav = (c) => {
    if (!c || !c.pass) return;
    state.settings = state.settings || defaultSettings();
    state.settings.caldav = Object.assign({}, state.settings.caldav || {}, c);
  };

  const BAK = KEY + '_bak';
  /* 旧版本/旧备份里可能还留着明文 Key：统一擦掉，只保留模型名称和配置结构 */
  const scrubSecrets = (o) => {
    if (!o || typeof o !== 'object') return o;
    (o.providers || []).forEach(p => {
      if (!p || typeof p !== 'object') return;
      delete p.keys; delete p.key; delete p.keyIdx;
    });
    if (o.settings && o.settings.voice) delete o.settings.voice;
    if (o.settings && o.settings.caldav) delete o.settings.caldav.pass;
    return o;
  };
  const scrubStorage = () => {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (!k || !/^(zhixingtai_state_v1|zxt_)/.test(k)) continue;
        const v = localStorage.getItem(k) || '';
        if (!/"(?:keys|key|secret)"\s*:\s*"[^"]+/.test(v)) continue;
        try {
          const o = JSON.parse(v);
          if (Array.isArray(o)) o.forEach(x => scrubSecrets(x && x.data ? x.data : x));
          else scrubSecrets(o);
          localStorage.setItem(k, JSON.stringify(o));
        } catch (_) { }
      }
    } catch (_) { }
  };
  const save = () => {
    rev++;
    try {
      const api = vaultApi();
      const bag = vaultBag();
      const vaultJson = JSON.stringify(bag);
      /* 只有「确实有 Key」或「用户在模型页明确改过」才写加密文件；读失败时绝不拿空内容覆盖 */
      if (!vaultLock && api && ((bag.providers.length || bag.voice || bag.caldav) || (vaultReady && (vaultDirty || vaultJson !== lastVaultJson)))) {
        try { api.saveKeys(vaultJson); lastVaultJson = vaultJson; vaultDirty = false; } catch (_) { }
      }
      let out = state;
      if (api) {
        out = JSON.parse(JSON.stringify(state));
        (out.providers || []).forEach(p => { delete p.keys; delete p.keyIdx; });
        /* 讯飞听写凭证也只在加密文件里，不跟日程一起写进 state.json */
        if (out.settings) delete out.settings.voice;
        if (out.settings && out.settings.caldav) delete out.settings.caldav.pass;
      }
      const now = JSON.stringify(out);
      /* 覆盖前先把上一份挪到备份键：中途被杀进程也不会两头都空 */
      const old = localStorage.getItem(KEY);
      if (old && old !== now) {
        try {
          let prev = old;
          try { prev = JSON.stringify(scrubSecrets(JSON.parse(old))); } catch (_) { }
          localStorage.setItem(BAK, prev);
        } catch (_) { }
      }
      localStorage.setItem(KEY, now);
      /* 桌面版额外镜像一份到磁盘，localStorage 被清/满了还有 state.json */
      try { if (window.ZxtDesk && window.ZxtDesk.saveState) window.ZxtDesk.saveState(now); } catch (_) { }
    }
    catch (e) {
      const quota = e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || /quota|storage/i.test(String(e.message || '')));
      U.toast(quota
        ? '本机存储满了，先按 Ctrl+S 导出备份，再清空回收站或旧快照'
        : '本地保存失败，可能是浏览器隐私模式限制', 'err', quota ? 9000 : 4000);
    }
  };
  const saveSoon = U.debounce(save, 260);

  /* 把 js/keys.local.js 里填好的 Key 自动灌进对应模型的空槽 */
  const applyLocalKeys = (s) => {
    const bag = (typeof window !== 'undefined' && window.ZXT_LOCAL_KEYS) || {};
    const filled = [];
    (s.providers || []).forEach(p => {
      const k = bag[p.presetId];
      if (k && !String(p.keys || '').trim()) {
        p.keys = String(k).trim();
        p.lastErr = '';
        p.cooldownUntil = 0;
        filled.push(p.name);
      }
    });
    if (filled.length) s.keyAutoFilled = filled;
    return filled;
  };

  /* 旧版把讯飞听写凭证放在 js/keys.local.js 里；启动时搬进加密文件，页面文件里不再留明文 */
  const applyLocalVoice = (s) => {
    const bag = (typeof window !== 'undefined' && window.ZXT_VOICE) || {};
    if (!s.settings) s.settings = defaultSettings();
    const v = s.settings.voice || (s.settings.voice = {});
    ['appid', 'key', 'secret'].forEach(k => {
      if (bag[k] && !String(v[k] || '').trim()) v[k] = String(bag[k]).trim();
    });
    return v;
  };

  const load = () => {
    try {
      let raw = localStorage.getItem(KEY);
      /* 主键读坏了（上次被杀进程截断）→ 依次退回备份、最近快照 */
      const tryParse = s => { try { return s ? JSON.parse(s) : null; } catch (_) { return null; } };
      let o = tryParse(raw);
      if (!o) {
        const bak = tryParse(localStorage.getItem(BAK));
        const snaps = tryParse(localStorage.getItem('zxt_snapshots_v1')) || [];
        const last = Array.isArray(snaps) && snaps.length ? snaps[snaps.length - 1].data : null;
        o = bak || last || null;
        if (o && typeof U !== 'undefined') setTimeout(() => U.toast('上次没存好，已从备份里找回数据', 'warn'), 900);
      }
      if (o) {
        /* 老数据结构升级前先留一份原始副本，升级出问题还能找回来 */
        const oldVer = Number(o.version || 0);
        if (raw && oldVer && oldVer < 4) {
          try { if (!localStorage.getItem('zxt_premigrate_v1')) localStorage.setItem('zxt_premigrate_v1', raw); } catch (_) { }
        }
        state = Object.assign(blank(), o);
        state.settings = Object.assign(defaultSettings(), o.settings || {});
        applyLocalVoice(state);
        if (!Array.isArray(state.events)) state.events = [];
        if (!Array.isArray(state.notes)) state.notes = [];
        if (!Array.isArray(state.tasks)) state.tasks = [];
        if (!Array.isArray(state.providers)) state.providers = [];
        if (!Array.isArray(state.logs)) state.logs = [];
        /* v1.53：内部类型「自习」改名成中性的「安排」，老数据一起迁过来 */
        state.events.forEach(e => { if (e && e.type === '\u81ea\u4e60') e.type = '安排'; });
        /* 老数据的任务时长 / 截止时间也修一遍，排期不会因为 0 分钟或 24:30 卡住 */
        state.tasks.forEach(t => {
          if (!t) return;
          let est = Number(t.est);
          t.est = (!isFinite(est) || est <= 0) ? 30 : Math.max(5, Math.min(480, Math.round(est)));
          if (t.dueTime) {
            const m = U.toMin(t.dueTime);
            t.dueTime = (m == null || m < 0 || m > 1439) ? '' : U.toTime(m);
          }
        });
        /* 老数据里可能有 24:30 这种越界时间，读进来先修一遍，日历和导出都不会再出现 24 点 */
        state.events.forEach(e => {
          if (!e) return;
          let s = U.toMin(e.start);
          if (s == null || !isFinite(s) || s < 0 || s > 1439) { e.start = '09:00'; s = 540; }
          let en = U.toMin(e.end);
          if (en == null || !isFinite(en) || en <= s) en = Math.min(1439, s + 60);
          if (en > 1439) en = 1439;
          if (en <= s) { s = Math.max(0, 1439 - 30); e.start = U.toTime(s); en = 1439; }
          e.end = U.toTime(en);
        });
        /* 老备份里事项正文叫 body，新版统一成 content，避免导进来显示空白 */
        state.notes.forEach(n => { if (n && !n.content && n.body) n.content = String(n.body); });
        /* v1.8：生活模块（记账 / 习惯 / 专注记录 / 投喂历史） */
        const arr = k => { if (!Array.isArray(state[k])) state[k] = []; };
        arr('money'); arr('habits'); arr('focusLog'); arr('ingestLog');
        arr('pluginHooks'); arr('pluginLog'); arr('userPlugins');
        /* v5.61：自动化工作流、CalDAV 删除墓碑、逾期去重标记 */
        arr('automations'); arr('automationLog'); arr('caldavDeleted');
        if (!state.autoMarks || typeof state.autoMarks !== 'object' || Array.isArray(state.autoMarks)) state.autoMarks = {};
        /* 老日程补一个稳定的 UID 和更新时间，CalDAV 同步靠它认领远程事件 */
        state.events.forEach(e => {
          if (!e) return;
          if (!e.uid) e.uid = String(e.id || U.uid('ev')) + '@zhixingtai';
          if (!e.updatedAt) e.updatedAt = Number(e.created) || Date.now();
        });
        /* v1.9：倒数日 */
        arr('countdowns');
        if (!state.checks || typeof state.checks !== 'object' || Array.isArray(state.checks)) state.checks = {};
        if (!state.templates || typeof state.templates !== 'object') state.templates = { tasks: [], events: [] };
        if (!Array.isArray(state.templates.tasks)) state.templates.tasks = [];
        if (!Array.isArray(state.templates.events)) state.templates.events = [];
        state.version = 5;
        state.profile = Object.assign(defaultProfile(), o.profile || {});
        if (!Array.isArray(state.profile.constraints)) state.profile.constraints = [];
        delete state.deck;
        /* v1.2 迁移：老数据里没有默认模型时，补上 豆包 → 星火 两条待填 Key 的卡 */
        if (!state.migV12 && typeof LLM !== 'undefined' && LLM.defaultProviders) {
          const has = pid => state.providers.some(p => p.presetId === pid);
          ['ark', 'spark'].forEach(pid => {
            if (!has(pid)) {
              const one = LLM.defaultProviders().find(p => p.presetId === pid);
              if (one) state.providers.push(one);
            }
          });
          state.migV12 = true;
          save();
        }
        /* v1.3 迁移：星火那条线路改成 MaaS 的 X2.6（10 亿免费 token 在这），并打开本机转发 */
        if (!state.migV13 && typeof LLM !== 'undefined' && Array.isArray(state.providers)) {
          const pr = LLM.PRESETS.find(x => x.pid === 'spark');
          state.providers.forEach(p => {
            if (p.presetId === 'spark' && /spark-api-open\.xf-yun\.com/.test(p.baseUrl || '') && pr) {
              p.baseUrl = pr.baseUrl; p.model = pr.model; p.name = pr.name; p.note = pr.note; p.site = pr.site;
            }
          });
          if (state.settings.viaProxy === undefined) state.settings.viaProxy = true;
          if (!state.settings.proxyUrl) state.settings.proxyUrl = 'http://127.0.0.1:8787';
          state.migV13 = true;
          save();
        }
        /* v1.4：把本机私钥文件里的 Key 填进模型（只填空着的，不覆盖你手动填的） */
        if (!state.migV14) {
          applyLocalKeys(state);
          state.migV14 = true;
          save();
        }
        /* v1.5：豆包换成现役模型（1.6 已下线），并把新填的 Key 灌进去 */
        if (!state.migV15) {
          const pr = LLM.PRESETS.find(x => x.pid === 'ark');
          state.providers.forEach(p => {
            if (p.presetId === 'ark' && pr && /doubao-seed-1-6/i.test(p.model || '')) {
              p.model = pr.model; p.note = pr.note; p.extraBody = pr.extraBody;
            }
          });
          applyLocalKeys(state);
          state.migV15 = true;
          save();
        }
        /* v1.6：豆包主用 pro（lite 刚开通时偶发 ModelNotOpen），并补上 extraBody */
        if (!state.migV16) {
          const pr = LLM.PRESETS.find(x => x.pid === 'ark');
          state.providers.forEach(p => {
            if (p.presetId === 'ark' && pr && /doubao-seed-2-1-lite/i.test(p.model || '')) {
              p.model = pr.model; p.note = pr.note; p.extraBody = pr.extraBody;
            }
            if (p.presetId === 'ark' && pr && !p.extraBody) p.extraBody = pr.extraBody;
          });
          state.migV16 = true;
          save();
        }
      } else {
        state = seed();
        save();
      }
    } catch (e) {
      console.warn('读取数据失败，使用空数据', e);
      state = blank();
    }
    scrubStorage();
    return state;
  };

  /* 启动时从 Windows 加密文件取回 Key；失败就不覆盖原文件，模型会显示「未填 Key」 */
  const loadKeyVault = (done) => {
    const api = vaultApi();
    if (!api) { vaultReady = true; if (done) done(0); return; }
    api.loadKeys((raw) => {
      if (raw === '!') {
        vaultReady = false;
        try {
          if (!(state.notices || []).some(n => n && n.title === '密钥文件读取失败')) {
            addNotice({
              title: '密钥文件读取失败',
              body: 'keys.dat 和它的备份都打不开，可能是文件损坏或被别的账户加密。模型和语音需要重新填一次；数据本身不受影响。'
            });
          }
        } catch (_) { }
        if (done) done(-1); return;
      }
      let data = null;
      try { data = raw ? JSON.parse(window.atob ? decodeURIComponent(escape(window.atob(raw))) : raw) : null; } catch (_) { data = null; }
      let n = 0;
      if (data && Array.isArray(data.providers)) {
        const byId = {};
        data.providers.forEach(x => { if (x && x.id) byId[x.id] = x; });
        (state.providers || []).forEach(p => {
          let x = byId[p.id];
          if (!x) x = data.providers.find(y => y && y.presetId && y.presetId === p.presetId);
          if (x && x.keys) {
            p.keys = String(x.keys);
            p.keyIdx = Number(x.keyIdx) || 0;
            n++;
          }
        });
      }
      if (data && data.voice) {
        state.settings = state.settings || defaultSettings();
        state.settings.voice = Object.assign({}, state.settings.voice || {}, data.voice);
      }
      if (data && data.caldav && data.caldav.pass) {
        state.settings = state.settings || defaultSettings();
        state.settings.caldav = Object.assign({}, state.settings.caldav || {}, { pass: String(data.caldav.pass) });
      }
      vaultReady = true;
      try { save(); } catch (_) { }
      if (done) done(n);
    });
  };

  /* ---------- 示例数据 ---------- */
  const seed = () => {
    const s = blank();
    const t = U.todayISO(), t1 = U.addDays(t, 1), t2 = U.addDays(t, 2), t3 = U.addDays(t, 3);
    s.events = [
      { id: U.uid('ev'), title: '高等数学 · 第 12 章习题课', date: t, start: '09:00', end: '10:30', place: '教学楼 A302', type: '课程', note: '带上次的作业本', repeat: null },
      { id: U.uid('ev'), title: '和导师讨论选题方向', date: t, start: '15:00', end: '15:40', place: '线上 · 腾讯会议', type: '会议', note: '', repeat: null },
      { id: U.uid('ev'), title: '英语听力精听', date: t1, start: '20:00', end: '21:00', place: '', type: '安排', note: '', repeat: null },
      { id: U.uid('ev'), title: '每周组会', date: t2, start: '14:00', end: '15:30', place: '实验楼 501', type: '会议', note: '准备上周进展', repeat: { weekly: true, until: U.addDays(t, 60) } }
    ];
    s.notes = [
      { id: U.uid('nt'), title: '论文格式要求', content: '正文小四、行距 1.5；参考文献按 GB/T 7714；图表要有编号和标题。', tags: ['论文'], priority: 1, due: U.addDays(t, 6), done: false, pinned: true, created: Date.now() },
      { id: U.uid('nt'), title: '借书清单', content: '《机器学习》西瓜书\n《统计学习方法》', tags: ['学习'], priority: 2, due: '', done: false, pinned: false, created: Date.now() }
    ];
    s.tasks = [
      { id: U.uid('tk'), course: '数据结构', title: '完成二叉树章节习题（1-12 题）', est: 120, due: t2, priority: 1, status: 'todo', steps: [{ t: '前 6 题', done: true }, { t: '后 6 题', done: false }], pomodoro: 1, created: Date.now() },
      { id: U.uid('tk'), course: '英语', title: '背诵 Unit 5 单词 + 做一篇阅读', est: 60, due: t1, priority: 2, status: 'todo', steps: [], pomodoro: 0, created: Date.now() },
      { id: U.uid('tk'), course: '毕业论文', title: '整理文献综述的 10 篇核心文献', est: 180, due: U.addDays(t, 5), priority: 0, status: 'doing', steps: [{ t: '读 5 篇并做笔记', done: false }, { t: '写 800 字综述初稿', done: false }], pomodoro: 2, created: Date.now() }
    ];
    s.profile = Object.assign(defaultProfile(), {
      name: '同学',
      role: '大三在读 · 准备考研',
      goal: '这学期把绩点拉到 3.8，同时开始准备考研数学',
      wake: '07:00', sleep: '23:30',
      energy: '上午 9-11 点最清醒，晚上 8 点后效率下降',
      habits: '喜欢把大任务拆成 45 分钟一段；运动安排在傍晚',
      avoid: '不喜欢连续学习超过 2 小时；周末至少留半天休息',
      freeText: '周三下午有实验课，通常到 17:00。周四晚上有社团例会。周末想留一个下午完全放空。',
      constraints: [
        { id: U.uid('cs'), day: 3, start: '14:00', end: '17:00', label: '实验课' },
        { id: U.uid('cs'), day: 4, start: '19:00', end: '20:30', label: '社团例会' }
      ]
    });
    s.settings.userName = '同学';
    s.providers = (typeof LLM !== 'undefined' && LLM.defaultProviders) ? LLM.defaultProviders() : [];
    s.migV12 = true;
    s.migV13 = true;
    applyLocalKeys(s);
    s.migV14 = true;
    s.migV15 = true;
    return s;
  };

  /* ---------- 通用 ---------- */
  const get = () => state;
  const commit = () => { rev++; saveSoon(); listeners.forEach(fn => fn()); };
  const onChange = fn => listeners.push(fn);

  /* 快照 / 还原：给「撤销」用 */
  const snapshot = () => JSON.stringify(state);
  const restore = (snap) => {
    try {
      const o = typeof snap === 'string' ? JSON.parse(snap) : snap;
      if (!o || typeof o !== 'object') return false;
      const carry = keyCarry();
      const vcarry = voiceCarry();
      const ccarry = caldavCarry();
      Object.keys(state).forEach(k => { delete state[k]; });
      Object.assign(state, o);
      reattachKeys(carry);
      reattachVoice(vcarry);
      reattachCaldav(ccarry);
      save();
      commit();
      return true;
    } catch (e) { return false; }
  };

  /* 整库替换：导入备份、恢复示例、清空，都走这里，确保新字段和迁移都跑到 */
  const replace = (o, opt) => {
    const dropKeys = !!(opt && opt.dropKeys);
    const carry = dropKeys ? [] : keyCarry();
    const vcarry = dropKeys ? null : voiceCarry();
    const ccarry = dropKeys ? null : caldavCarry();
    const prev = JSON.stringify(state || {});
    /* 先存旧库，再写新库；新库写坏时 load() 会自动退回旧库 */
    try { localStorage.setItem(BAK, prev); } catch (_) { }
    try { localStorage.setItem(KEY, JSON.stringify(o || {})); }
    catch (e) { try { localStorage.setItem(KEY, prev); } catch (_) { } throw e; }
    vaultLock = true;
    try { load(); }
    finally { vaultLock = false; }
    if (dropKeys) {
      vaultDirty = true;
      if (state.settings) delete state.settings.voice;
      if (state.settings && state.settings.caldav) delete state.settings.caldav.pass;
      try { const api = vaultApi(); if (api && api.clearKeys) api.clearKeys(); } catch (_) { }
    }
    else { reattachKeys(carry); reattachVoice(vcarry); reattachCaldav(ccarry); }
    save();
    commit();
  };
  const reset = () => replace(blank(), { dropKeys: true });

  /* 合并导入：只把「这边还没有」的条目加进来，不覆盖现有数据，返回新增条数 */
  const MERGE_SIGS = {
    events: e => [e.title, e.date, e.start || '', e.end || ''].join('|'),
    tasks: t => [t.title, t.due || '', t.course || ''].join('|'),
    notes: n => [n.title, String(n.content || n.body || '').slice(0, 40)].join('|'),
    money: m => [m.date, m.amount, m.note || ''].join('|'),
    habits: h => String(h.name || ''),
    countdowns: c => [c.title, c.date || ''].join('|'),
    focusLog: f => [f.id || '', f.date, f.min, f.taskId || '', f.at || ''].join('|')
  };
  const mergeState = (o) => {
    if (!o || typeof o !== 'object') return 0;
    let add = 0;
    Object.keys(MERGE_SIGS).forEach((k) => {
      const src = Array.isArray(o[k]) ? o[k] : [];
      state[k] = Array.isArray(state[k]) ? state[k] : [];
      const have = new Set((state[k] || []).filter(Boolean).map(MERGE_SIGS[k]));
      const ids = new Set((state[k] || []).filter(Boolean).map((x) => x.id));
      src.forEach((it) => {
        if (!it || typeof it !== 'object') return;
        const sg = MERGE_SIGS[k](it);
        if (have.has(sg)) return;
        if (!it.id || ids.has(it.id)) it.id = U.uid(k.slice(0, 2));
        have.add(sg); ids.add(it.id); state[k].push(it); add++;
      });
    });
    const extra = mergeTemplates(o);
    if (add || extra) commit();
    return add + extra;
  };

  /* 模板不是顶层数组，单独合并：按名字去重，只加这边没有的 */
  const mergeTemplates = (o) => {
    if (!o || !o.templates || typeof o.templates !== 'object') return 0;
    if (!state.templates || typeof state.templates !== 'object') state.templates = { tasks: [], events: [] };
    let add = 0;
    ['tasks', 'events'].forEach(type => {
      if (!Array.isArray(state.templates[type])) state.templates[type] = [];
      const src = Array.isArray(o.templates[type]) ? o.templates[type] : [];
      const have = new Set((state.templates[type] || []).filter(Boolean).map(x => String(x.name || '')));
      src.forEach(it => {
        if (!it || typeof it !== 'object' || !it.name || have.has(String(it.name))) return;
        state.templates[type].push(Object.assign({}, it, { id: it.id || U.uid('tp'), created: it.created || Date.now() }));
        have.add(String(it.name)); add++;
      });
    });
    if (add) commit();
    return add;
  };

  /* ---------- 日程 ---------- */
  const eventsOn = (iso) => {
    const wd = U.weekday(iso);
    const out = [];
    for (const ev of state.events) {
      if (ev.date === iso) {
        /* 重复日程的「第一次」也可以被单独跳过；以前这里直接 push，skip 对首日不生效 */
        if ((ev.skip || []).indexOf(iso) < 0) out.push({ ev, iso, series: !!ev.repeat });
        continue;
      }
      const rp = ev.repeat;
      if (!rp || !(rp.weekly || rp.daily || rp.biweekly || rp.weekday || rp.monthly)) continue;
      const start = U.fromISO(ev.date), cur = U.fromISO(iso);
      const until = rp.until ? U.fromISO(rp.until) : null;
      if (cur < start || (until && cur > until)) continue;
      let hit = false;
      if (rp.daily) hit = true;
      else if (rp.weekday) hit = cur.getDay() >= 1 && cur.getDay() <= 5;
      else if (rp.weekly) hit = cur.getDay() === start.getDay();
      else if (rp.biweekly) {
        /* 用 floor 而不是 round：第 13 天不能被四舍五入成“第 2 周” */
        const weeks = Math.floor((cur - start) / 604800000 + 1e-9);
        hit = cur.getDay() === start.getDay() && weeks % 2 === 0;
      } else if (rp.monthly) {
        /* 每月同一天；碰上 31 号这种小月没有的日子，就落在那个月最后一天 */
        const sd = start.getDate();
        const dim = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
        const want = Math.min(sd, dim);
        hit = cur.getDate() === want;
      }
      if (hit && (ev.skip || []).indexOf(iso) < 0) out.push({ ev, iso, series: true });
    }
    return out.sort((a, b) => (a.ev.start || '99').localeCompare(b.ev.start || '99'));
  };

  const eventsBetween = (isoA, isoB) => {
    const out = [];
    let cur = isoA, guard = 0;
    while (cur <= isoB && guard++ < 400) { eventsOn(cur).forEach(x => out.push(x)); cur = U.addDays(cur, 1); }
    return out;
  };

  /* 日程时间必须落在当天 00:00–23:59；新建和编辑共用，避免 23:30 + 60 分钟变成 24:30 */
  const clampEventTimes = (ev) => {
    let s = U.toMin(ev.start);
    if (s == null || !isFinite(s) || s < 0 || s > 1439) { ev.start = '09:00'; s = 540; }
    let e = U.toMin(ev.end);
    if (e == null || !isFinite(e) || e <= s) e = s + 60;
    if (e > 1439) {
      e = 1439;
      if (e <= s) { s = Math.max(0, 1439 - 30); ev.start = U.toTime(s); }
    }
    ev.end = U.toTime(e);
    return ev;
  };

  const addEvent = (o) => {
    const ev = Object.assign({ id: U.uid('ev'), title: '', date: U.todayISO(), start: '09:00', end: '10:00', place: '', type: '其他', note: '', repeat: null }, o);
    if (!ev.uid) ev.uid = String(ev.id) + '@zhixingtai';
    if (!ev.updatedAt) ev.updatedAt = Date.now();
    clampEventTimes(ev);
    state.events.push(ev); commit();
    emitPlugin('event.created', { id: ev.id, title: ev.title, date: ev.date, start: ev.start, end: ev.end, place: ev.place || '' });
    return ev;
  };
  const updateEvent = (id, patch) => {
    const i = state.events.findIndex(e => e.id === id);
    if (i >= 0) {
      const next = Object.assign({}, state.events[i], patch);
      /* 编辑时也可能填出 23:30–24:30，和新建议程走同一套时间校正 */
      if (patch.start != null || patch.end != null) clampEventTimes(next);
      next.updatedAt = Date.now();
      state.events[i] = next;
      commit();
    }
  };
  /* 回收站：误删的日程、任务、事项、账目、习惯、倒数日都能找回来 */
  const trashAdd = (kind, data, extra) => {
    if (!data) return;
    if (!Array.isArray(state.trash)) state.trash = [];
    state.trash.unshift({ id: U.uid('tr'), kind, at: Date.now(), data: JSON.parse(JSON.stringify(data)), extra: extra || null });
    state.trash = state.trash.slice(0, 60);
  };
  const trashList = () => Array.isArray(state.trash) ? state.trash : [];
  const restoreTrash = (id) => {
    const list = trashList();
    const i = list.findIndex(r => r.id === id);
    if (i < 0) return null;
    const row = list[i], d = row.data || {};
    if (row.kind === 'event') {
      if (!state.events.some(x => x.id === d.id)) state.events.push(d);
    } else if (row.kind === 'task') {
      if (!state.tasks.some(x => x.id === d.id)) state.tasks.unshift(d);
    } else if (row.kind === 'note') {
      if (!state.notes.some(x => x.id === d.id)) state.notes.unshift(d);
    } else if (row.kind === 'money') {
      if (!state.money.some(x => x.id === d.id)) state.money.unshift(d);
    } else if (row.kind === 'habit') {
      if (!state.habits.some(x => x.id === d.id)) state.habits.push(d);
      if (row.extra && row.extra.checks) state.checks[d.id] = row.extra.checks;
    } else if (row.kind === 'countdown') {
      if (!state.countdowns.some(x => x.id === d.id)) state.countdowns.push(d);
    } else return null;
    list.splice(i, 1);
    commit();
    return row;
  };
  const clearTrash = () => { state.trash = []; commit(); };
  /* 只彻底删一条：其余回收站内容不动 */
  const delTrash = (id) => {
    const list = trashList();
    const i = list.findIndex(r => r.id === id);
    if (i < 0) return null;
    const row = list[i];
    list.splice(i, 1);
    commit();
    return row;
  };

  const deleteEvent = (id) => {
    const ev = state.events.find(e => e.id === id);
    if (ev) {
      trashAdd('event', ev);
      /* 同步过的日程删掉时留一个墓碑，下一轮把远程那条也删掉；纯本地日程不用留 */
      if (ev.caldav && ev.uid) {
        if (!Array.isArray(state.caldavDeleted)) state.caldavDeleted = [];
        state.caldavDeleted.push({ uid: ev.uid, href: ev.caldav.href || '', etag: ev.caldav.etag || '', at: Date.now() });
        state.caldavDeleted = state.caldavDeleted.slice(-200);
      }
    }
    state.events = state.events.filter(e => e.id !== id); commit();
  };

  /* 时间撞车检查：返回同一天里与自己重叠的日程（不含自动排的自动安排） */
  const clashes = (ev, dateISO) => {
    if (!ev) return [];
    const day = dateISO || ev.date;
    if (!day) return [];
    const s = U.toMin(ev.start), e = U.toMin(ev.end);
    /* 用 eventsOn 把每周/每天重复也算进来，避免「周三加会」和每周三的课撞了却不提示 */
    return eventsOn(day).map(x => x.ev)
      .filter(x => x.id !== ev.id && !x.auto)
      .filter(x => U.overlap(s, e, U.toMin(x.start), U.toMin(x.end)));
  };

  /* ---------- 事项 ---------- */
  const addNote = (o) => {
    const n = Object.assign({ id: U.uid('nt'), title: '', content: '', tags: [], priority: 1, due: '', done: false, pinned: false, created: Date.now() }, o);
    state.notes.unshift(n); commit();
    emitPlugin('note.created', { id: n.id, title: n.title, due: n.due || '', priority: n.priority });
    return n;
  };
  const updateNote = (id, patch) => {
    const i = state.notes.findIndex(n => n.id === id);
    if (i >= 0) { state.notes[i] = Object.assign({}, state.notes[i], patch); commit(); }
  };
  const deleteNote = (id) => {
    const n = state.notes.find(x => x.id === id);
    if (n) trashAdd('note', n);
    state.notes = state.notes.filter(n => n.id !== id); commit();
  };

  /* ---------- 任务 ---------- */
  const addTask = (o) => {
    const t = Object.assign({ id: U.uid('tk'), course: '通用', title: '', est: 60, due: '', dueTime: '', remindBefore: 0, prefer: '', after: '', priority: 1, status: 'todo', steps: [], pomodoro: 0, created: Date.now(), updatedAt: Date.now() }, o);
    if (t.dueTime) { const m = U.toMin(t.dueTime); t.dueTime = (m == null || m < 0 || m > 1439) ? '' : U.toTime(m); }
    let est = Number(t.est); t.est = (!isFinite(est) || est <= 0) ? 30 : Math.max(5, Math.min(480, Math.round(est)));
    state.tasks.unshift(t); commit();
    emitPlugin('task.created', { id: t.id, title: t.title, course: t.course, due: t.due || '', dueTime: t.dueTime || '', est: t.est, priority: t.priority });
    return t;
  };
  const updateTask = (id, patch) => {
    const i = state.tasks.findIndex(t => t.id === id);
    if (i >= 0) {
      const wasDone = state.tasks[i].status === 'done';
      state.tasks[i] = Object.assign({}, state.tasks[i], patch, { updatedAt: Date.now() });
      if (state.tasks[i].dueTime) {
        const m = U.toMin(state.tasks[i].dueTime);
        state.tasks[i].dueTime = (m == null || m < 0 || m > 1439) ? '' : U.toTime(m);
      }
      let est = Number(state.tasks[i].est);
      state.tasks[i].est = (!isFinite(est) || est <= 0) ? 30 : Math.max(5, Math.min(480, Math.round(est)));
      /* 做完 / 取消做完时，把还没发生的自动块一起清掉；下一轮重排会按新状态再生成 */
      if (patch && patch.status === 'done') {
        /* 只清今天及以后的自动块，过去已经发生的排期留作回顾 */
        const today = U.todayISO();
        state.events = state.events.filter(e => !(e.auto && e.auto.taskId === id && String(e.date || '') >= today));
      }
      commit();
      if (patch && patch.status === 'done' && !wasDone) {
        const t = state.tasks[i];
        emitPlugin('task.done', { id: t.id, title: t.title, course: t.course, due: t.due || '', est: t.est });
      }
    }
  };
  const deleteTask = (id) => {
    const t = state.tasks.find(x => x.id === id);
    if (t) trashAdd('task', t);
    state.tasks = state.tasks.filter(t => t.id !== id);
    /* 任务删了，它今天及以后还没发生的自动块也要一起清掉；过去留作回顾 */
    const today = U.todayISO();
    state.events = state.events.filter(e => !(e.auto && e.auto.taskId === id && String(e.date || '') >= today));
    commit();
  };

  /* ---------- 自定义模板：把常用的任务 / 日程存下来，下次一键填 ---------- */
  const templateList = (type) => {
    if (!state.templates || typeof state.templates !== 'object') state.templates = { tasks: [], events: [] };
    if (!Array.isArray(state.templates[type])) state.templates[type] = [];
    return state.templates[type];
  };
  const saveTemplate = (type, o) => {
    const arr = templateList(type);
    const name = String((o && o.name) || (o && o.title) || '未命名').slice(0, 16);
    const item = Object.assign({ id: U.uid('tp'), name, created: Date.now() }, o, { name });
    /* 同名就更新，不越存越多 */
    const i = arr.findIndex(x => x.name === name);
    if (i >= 0) arr[i] = Object.assign({}, arr[i], item, { id: arr[i].id, created: arr[i].created });
    else arr.unshift(item);
    state.templates[type] = arr.slice(0, 24);
    commit();
    return item;
  };
  const deleteTemplate = (type, id) => {
    state.templates[type] = templateList(type).filter(x => x.id !== id);
    commit();
  };

  /* ---------- 规划 ---------- */
  const savePlan = (plan) => { state.plans.unshift(plan); state.plans = state.plans.slice(0, 12); commit(); };

  /* ---------- 模型 ---------- */
  const setProviders = (arr) => { state.providers = arr; vaultDirty = true; commit(); };
  /* 用户改了 CalDAV 密码/语音凭证：标记加密文件需要重写，即使新值为空也要落盘 */
  const credentialsChanged = () => { vaultDirty = true; saveSoon(); };
  const addLog = (entry) => {
    state.logs.unshift(entry);
    state.logs = state.logs.slice(0, 200);
    saveSoon();
  };

  /* 提醒历史：弹过的通知留一份，错过还能翻回来 */
  const addNotice = (o) => {
    if (!Array.isArray(state.notices)) state.notices = [];
    const n = Object.assign({ id: U.uid('ntc'), at: Date.now() }, o);
    state.notices.unshift(n);
    state.notices = state.notices.slice(0, 60);
    saveSoon();
    return n;
  };
  const clearNotices = () => {
    state.notices = [];
    commit();
  };

  /* ---------- 记账 ---------- */
  const addMoney = (o) => {
    const m = Object.assign({ id: U.uid('mn'), type: 'out', amount: 0, cat: '其他', note: '', date: U.todayISO(), created: Date.now() }, o);
    m.amount = Math.round(Number(m.amount) * 100) / 100;
    state.money.unshift(m); commit(); return m;
  };
  const updateMoney = (id, patch) => {
    const i = state.money.findIndex(x => x.id === id);
    if (i >= 0) { state.money[i] = Object.assign({}, state.money[i], patch); commit(); }
  };
  const deleteMoney = (id) => {
    const m = state.money.find(x => x.id === id);
    if (m) trashAdd('money', m);
    state.money = state.money.filter(x => x.id !== id); commit();
  };

  /* 某个月（'YYYY-MM'）的收支汇总 */
  const moneyMonth = (ym) => {
    const list = state.money.filter(m => String(m.date || '').slice(0, 7) === ym);
    const out = list.filter(m => m.type !== 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
    const inn = list.filter(m => m.type === 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
    const byCat = {};
    list.filter(m => m.type !== 'in').forEach(m => { byCat[m.cat || '其他'] = (byCat[m.cat || '其他'] || 0) + Number(m.amount || 0); });
    const cats = Object.keys(byCat).map(k => ({ cat: k, sum: byCat[k] })).sort((a, b) => b.sum - a.sum);
    return { list, out: Math.round(out * 100) / 100, in: Math.round(inn * 100) / 100, cats };
  };

  /* ---------- 习惯 ---------- */
  const addHabit = (o) => {
    const h = Object.assign({ id: U.uid('hb'), name: '', icon: '✅', target: 7, remind: '', created: Date.now() }, o);
    state.habits.push(h); commit(); return h;
  };
  const updateHabit = (id, patch) => {
    const i = state.habits.findIndex(h => h.id === id);
    if (i >= 0) { state.habits[i] = Object.assign({}, state.habits[i], patch); commit(); }
  };
  const deleteHabit = (id) => {
    const h = state.habits.find(x => x.id === id);
    if (h) trashAdd('habit', h, { checks: state.checks[id] || null });
    state.habits = state.habits.filter(h => h.id !== id);
    delete state.checks[id];
    commit();
  };
  const isChecked = (hid, iso) => !!(state.checks[hid] && state.checks[hid][iso]);
  const toggleCheck = (hid, iso) => {
    const d = iso || U.todayISO();
    state.checks[hid] = state.checks[hid] || {};
    if (state.checks[hid][d]) delete state.checks[hid][d]; else state.checks[hid][d] = 1;
    commit();
    const on = !!state.checks[hid][d];
    if (on) {
      const h = state.habits.find(x => x.id === hid);
      emitPlugin('habit.checked', { id: hid, name: h ? h.name : '习惯', date: d });
    }
    return on;
  };
  /* 连续天数：从今天往前数，遇到断点停（今天没打不算断，从昨天起算） */
  const habitStreak = (hid) => {
    const c = state.checks[hid] || {};
    let n = 0, d = U.todayISO();
    if (!c[d]) d = U.addDays(d, -1);
    for (let i = 0; i < 400; i++) {
      if (!c[d]) break;
      n++; d = U.addDays(d, -1);
    }
    return n;
  };
  const habitRate = (hid, days) => {
    const c = state.checks[hid] || {};
    let hit = 0;
    for (let i = 0; i < days; i++) if (c[U.addDays(U.todayISO(), -i)]) hit++;
    return { hit, days, pct: Math.round(hit / days * 100) };
  };

  /* ---------- 专注记录 ---------- */
  const logFocus = (min, title, opts) => {
    const m = Math.max(1, Math.round(Number(min) || 0));
    const o = opts || {};
    const endedAt = Number(o.endedAt) || Date.now();
    const startedAt = Number(o.startedAt) || (endedAt - m * 60000);
    state.focusLog.unshift({
      id: U.uid('fc'),
      date: o.date || U.isoDate(new Date(endedAt)),
      min: m,
      title: String(title || o.title || '').slice(0, 40),
      at: endedAt,
      startedAt,
      endedAt,
      taskId: o.taskId || null,
      course: String(o.course || '').slice(0, 24),
      note: String(o.note || '').slice(0, 120),
      source: o.source || 'focus'
    });
    state.focusLog = state.focusLog.slice(0, 600);
    saveSoon();
    emitPlugin('focus.done', { min: m, title: String(title || '专注') });
  };

  /* ---------- 投喂历史（只存摘要，不存原文件） ---------- */
  const logIngest = (o) => {
    state.ingestLog.unshift(Object.assign({ id: U.uid('il'), at: Date.now(), date: U.todayISO() }, o));
    state.ingestLog = state.ingestLog.slice(0, 120);
    saveSoon();
  };

  /* ---------- 倒数日（考试、答辩、生日、纪念日） ---------- */
  const addCountdown = (o) => {
    const c = Object.assign({ id: U.uid('cd'), title: '', date: U.todayISO(), icon: '📌', yearly: false, note: '', created: Date.now() }, o);
    state.countdowns.push(c);
    state.countdowns.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    commit(); return c;
  };
  const updateCountdown = (id, patch) => {
    const i = state.countdowns.findIndex(x => x.id === id);
    if (i >= 0) { state.countdowns[i] = Object.assign({}, state.countdowns[i], patch); commit(); }
  };
  const deleteCountdown = (id) => {
    const c = state.countdowns.find(x => x.id === id);
    if (c) trashAdd('countdown', c);
    state.countdowns = state.countdowns.filter(x => x.id !== id); commit();
  };

  /* 下一次到来的日期：每年重复的自动滚到今年/明年 */
  const countdownNext = (c) => {
    const t = U.todayISO();
    let d = c.date;
    if (!d) return { date: t, days: 0 };
    /* 农历生日/纪念日：按农历月日找下一次，闰月按同月同日算 */
    if (c.lunarYearly && U.lunarInfo) {
      const base = U.lunarInfo(d);
      if (base) {
        const bm = base.month.replace(/^闰/, '');
        for (let i = 0; i <= 400; i++) {
          const x = U.addDays(t, i);
          const xi = U.lunarInfo(x);
          if (xi && xi.day === base.day && xi.month.replace(/^闰/, '') === bm) return { date: x, days: i };
        }
      }
    }
    if (c.yearly) {
      const md = d.slice(5);
      const y = Number(t.slice(0, 4));
      const leap = (yy) => (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
      const mdOf = (yy) => (md === '02-29' && !leap(yy)) ? '02-28' : md;
      let cand = y + '-' + mdOf(y);
      if (cand < t) cand = (y + 1) + '-' + mdOf(y + 1);
      d = cand;
    }
    return { date: d, days: U.diffDays(d, t) };
  };
  /* 全部倒数日按"还有多少天"排序：未来的在前（近的优先），已过的在后 */
  const countdownList = () => {
    return state.countdowns.map(c => {
      const n = countdownNext(c);
      return Object.assign({}, c, { nextDate: n.date, days: n.days });
    }).sort((a, b) => {
      const av = a.days < 0 ? 1 : 0, bv = b.days < 0 ? 1 : 0;
      if (av !== bv) return av - bv;
      return av ? b.days - a.days : a.days - b.days;
    });
  };

  /* ---------- 统计 ---------- */
  const stats = () => {
    const t = U.todayISO();
    const today = eventsOn(t);
    const dueTasks = state.tasks.filter(x => x.status !== 'done' && x.due && x.due <= t);
    const openNotes = state.notes.filter(n => !n.done);
    const studyMin = today.filter(x => x.ev.type === '安排').reduce((s, x) => s + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
    const doneTasks = state.tasks.filter(x => x.status === 'done').length;
    return { today, dueTasks, openNotes, studyMin, doneTasks, totalTasks: state.tasks.length };
  };

  /* ---------- 自动排期专用（不触发渲染，由引擎统一提交） ---------- */
  const addEventQuiet = (o) => {
    const ev = Object.assign({ id: U.uid('ev'), title: '', date: U.todayISO(), start: '09:00', end: '10:00', place: '', type: '安排', note: '', repeat: null }, o);
    state.events.push(ev);
    return ev;
  };
  const purgeAutoEvents = (fromISO) => {
    const before = state.events.length;
    state.events = state.events.filter(e => !(e.auto && e.date >= fromISO));
    return before - state.events.length;
  };
  const autoEvents = (fromISO) => state.events
    .filter(e => e.auto && e.date >= fromISO)
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

  return { load, save, saveSoon, get, get state() { return state; }, commit, onChange, seed, snapshot, restore, replace, reset, mergeState, loadKeyVault,
    eventsOn, eventsBetween, addEvent, updateEvent, deleteEvent, clashes,
    addEventQuiet, purgeAutoEvents, autoEvents,
    addNote, updateNote, deleteNote, addTask, updateTask, deleteTask,
    templateList, saveTemplate, deleteTemplate,
    addMoney, updateMoney, deleteMoney, moneyMonth,
    addHabit, updateHabit, deleteHabit, isChecked, toggleCheck, habitStreak, habitRate,
    logFocus, logIngest,
    addNotice, clearNotices,
    addCountdown, updateCountdown, deleteCountdown, countdownNext, countdownList,
    savePlan, setProviders, addLog, stats, defaultSettings, defaultProfile, KEY,
    credentialsChanged,
    trashList, restoreTrash, clearTrash, delTrash, rev: () => rev };
})();

