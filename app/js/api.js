/* ============ 知行台本地 API（给 MCP 客户端用） ============
   只在桌面版里生效：C# 外壳把 MCP 请求转成 window.ZxtApi.callSync(name, args)。
   所有读写都走页面里的 DB，和按钮操作是同一条路径；不绕过加密、不读 Key。 */
(function () {
  'use strict';

  const str = (v, def) => (v == null ? (def == null ? '' : def) : String(v));
  const num = (v, def) => { const n = Number(v); return isFinite(n) ? n : def; };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const isoDate = (v) => {
    const s = str(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : U.todayISO();
  };
  const time = (v, def) => {
    const m = U.toMin(v);
    return (m == null || !isFinite(m) || m < 0 || m > 1439) ? def : U.toTime(m);
  };
  const priority = (v) => { const n = num(v, 1); return n <= 0 ? 0 : n >= 2 ? 2 : 1; };
  const boolOf = (v, def) => {
    if (v == null) return def;
    if (typeof v === 'boolean') return v;
    const s = String(v).trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
    if (s === '0' || s === 'false' || s === 'no' || s === 'off' || s === '') return false;
    return !!v;
  };
  const REPEATS = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly'];
  const repeatOf = (v) => { const s = str(v); return REPEATS.indexOf(s) >= 0 ? s : ''; };
  const dateOf = (v) => {
    if (v == null || v === '') return '';
    if (typeof v === 'number' || /^\d{12,13}$/.test(String(v))) {
      const d = new Date(Number(v));
      return isNaN(d.getTime()) ? '' : U.isoDate(d);
    }
    const s = String(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const addRepeat = (iso, kind) => {
    if (kind === 'daily') return U.addDays(iso, 1);
    if (kind === 'weekdays') {
      let d = U.addDays(iso, 1), guard = 0;
      while ((U.weekday(d) === 0 || U.weekday(d) === 6) && guard++ < 7) d = U.addDays(d, 1);
      return d;
    }
    if (kind === 'weekly') return U.addDays(iso, 7);
    if (kind === 'biweekly') return U.addDays(iso, 14);
    const d = U.fromISO(iso), day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + 1);
    const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, dim));
    return U.isoDate(d);
  };
  const nextRepeatDue = (t) => {
    if (!t || !t.repeat) return '';
    let next = addRepeat(dateOf(t.due) || U.todayISO(), t.repeat);
    let guard = 0;
    while (next <= U.todayISO() && guard++ < 36) next = addRepeat(next, t.repeat);
    return next;
  };
  /* 步骤：接受 ["a","b"] 或 [{title|t, done}] 或换行分隔的字符串。
     字符串（或对象没给 done）的同名步骤保留原来的完成状态（和界面里保存的逻辑一致）；对象显式给了 done 就以它为准 */
  const normSteps = (v, oldSteps) => {
    let raw = [];
    if (Array.isArray(v)) raw = v;
    else if (typeof v === 'string') raw = v.split('\n');
    else return [];
    const old = oldSteps || [];
    const out = [];
    raw.forEach(s => {
      let text = '', done = false, explicit = false;
      if (s && typeof s === 'object') {
        text = str(s.title != null ? s.title : s.t).trim();
        if (s.done != null) { explicit = true; done = !!s.done; }
      } else text = str(s).trim();
      if (!text) return;
      const f = old.find(o => o && (o.t || o.title) === text);
      if (!explicit) done = (f ? !!f.done : false);
      out.push({ t: text, title: text, done: done });
    });
    return out.slice(0, 50);
  };
  /* 相关链接：数组或换行/分号分隔的字符串，只留 http(s)，去重，最多 6 条（和界面一致） */
  const normLinks = (v) => {
    let arr = [];
    if (Array.isArray(v)) arr = v;
    else if (typeof v === 'string') arr = v.split(/[\n;；]+/);
    else return [];
    const out = [];
    arr.forEach(u => { const s = str(u).trim(); if (/^https?:\/\//i.test(s) && out.indexOf(s) < 0 && out.length < 6) out.push(s); });
    return out;
  };

  const taskView = (t) => ({
    id: t.id,
    title: t.title,
    course: t.course || '通用',
    status: t.status || 'todo',
    due: t.due || '',
    dueTime: t.dueTime || '',
    est: num(t.est, 0),
    spent: num(t.spent, 0),
    priority: t.priority == null ? 1 : t.priority,
    prefer: t.prefer || '',
    after: t.after || '',
    repeat: t.repeat || '',
    repeatUntil: t.repeatUntil || '',
    repeatFrom: t.repeatFrom || '',
    links: t.links || [],
    steps: (t.steps || []).map(s => ({ title: s.title || s.t || '', done: !!s.done })),
    doneSteps: (t.steps || []).filter(s => s.done).length,
    totalSteps: (t.steps || []).length
  });

  const eventView = (e) => ({
    id: e.id, title: e.title, date: e.date, start: e.start, end: e.end,
    place: e.place || '', type: e.type || '其他', note: e.note || '',
    auto: !!e.auto, repeat: e.repeat || null
  });

  const noteView = (n) => ({
    id: n.id, title: n.title, content: n.content || '', due: n.due || '',
    priority: n.priority == null ? 1 : n.priority, done: !!n.done,
    pinned: !!n.pinned, tags: n.tags || []
  });

  const habitView = (h, iso) => ({
    id: h.id, name: h.name, icon: h.icon || '✅', target: num(h.target, 7),
    remind: h.remind || '', checked: DB.isChecked(h.id, iso || U.todayISO()),
    streak: (() => { try { return DB.habitStreak(h.id); } catch (_) { return 0; } })()
  });

  const afterWrite = () => {
    /* MCP 返回先走，界面稍后刷新；写操作和手动点按钮落的是同一份数据 */
    setTimeout(() => {
      try { if (window.Engine && Engine.replan) Engine.replan({ quiet: true }); } catch (_) { }
      try { if (window.App && App.render) App.render(); } catch (_) { }
    }, 30);
  };

  const tools = [
    { name: 'get_today', description: '读取今天的日程、未完成任务、未完成事项、习惯打卡和今天记账。', inputSchema: { type: 'object', properties: {} } },
    { name: 'list_tasks', description: '列出任务，可按状态、课程、截止日期过滤。默认只返回未完成。', inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['todo', 'doing', 'done', 'all'] }, course: { type: 'string' }, due_before: { type: 'string', description: 'YYYY-MM-DD' }, limit: { type: 'number' } } } },
    { name: 'create_task', description: '新建一个任务；会立刻写进知行台，并触发自动排期。', inputSchema: { type: 'object', properties: { title: { type: 'string' }, est: { type: 'number', description: '预计分钟，5–480' }, due: { type: 'string', description: 'YYYY-MM-DD' }, dueTime: { type: 'string', description: 'HH:MM' }, course: { type: 'string' }, priority: { type: 'number', enum: [0, 1, 2] }, prefer: { type: 'string' }, after: { type: 'string', description: '前置任务 id' }, repeat: { type: 'string', enum: ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly'], description: '重复规则；普通任务不填' }, repeatUntil: { type: 'string', description: '重复截止日 YYYY-MM-DD' }, steps: { type: 'array', items: { type: 'string' }, description: '步骤（字符串数组，或 {title, done}）' }, desc: { type: 'string', description: '任务要求 / 备注，最多 2000 字' }, links: { type: 'array', items: { type: 'string' }, description: '相关链接（http/https，最多 6 条）' } }, required: ['title'] } },
    { name: 'add_event', description: '新建一条日程；会立刻写进知行台。', inputSchema: { type: 'object', properties: { title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD，默认今天' }, start: { type: 'string', description: 'HH:MM' }, end: { type: 'string', description: 'HH:MM' }, place: { type: 'string' }, type: { type: 'string' }, note: { type: 'string' } }, required: ['title'] } },
    { name: 'plan_day', description: '按当前任务和空档生成一份排期建议；只计算不写入。', inputSchema: { type: 'object', properties: { horizon: { type: 'number', description: '排几天，1–30' }, max_minutes: { type: 'number' } } } },
    { name: 'update_task', description: '修改已有任务；只改传进来的字段。steps 给了就整组替换（同名的保留完成状态），desc / links 也能改。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, due: { type: 'string' }, dueTime: { type: 'string' }, est: { type: 'number' }, priority: { type: 'number', enum: [0, 1, 2] }, course: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'done'] }, repeat: { type: 'string', enum: ['', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] }, repeatUntil: { type: 'string' }, desc: { type: 'string' }, links: { type: 'array', items: { type: 'string' } }, steps: { type: 'array', items: { type: 'string' } } }, required: ['id'] } },
    { name: 'complete_task', description: '把任务标记完成；如果是重复任务，会按周期自动生成下一条，并清掉今天及以后的自动排期块。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'add_note', description: '记一条事项；会立刻写进知行台。', inputSchema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, due: { type: 'string' }, priority: { type: 'number', enum: [0, 1, 2] } }, required: ['title'] } },
    { name: 'list_notes', description: '列出事项，默认只返回未完成。', inputSchema: { type: 'object', properties: { include_done: { type: 'boolean' }, limit: { type: 'number' } } } },
    { name: 'list_habits', description: '读取习惯、今天是否打卡和连续天数。', inputSchema: { type: 'object', properties: {} } },
    { name: 'check_habit', description: '给某个习惯打卡（默认今天）；已经打过就保持已打。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, date: { type: 'string' } }, required: ['id'] } },
    { name: 'add_money', description: '记一笔收支；会立刻写进知行台。', inputSchema: { type: 'object', properties: { amount: { type: 'number' }, type: { type: 'string', enum: ['out', 'in'] }, category: { type: 'string' }, note: { type: 'string' }, date: { type: 'string' } }, required: ['amount', 'type'] } },
    { name: 'week_overview', description: '汇总从今天起 7 天的日程、截止任务和每天投入。', inputSchema: { type: 'object', properties: {} } },
    { name: 'get_stats', description: '读取最近一段时间的完成情况、逾期、专注分钟、课程分布、习惯和收支汇总。只读。', inputSchema: { type: 'object', properties: { days: { type: 'number', description: '统计天数 7–365，默认 30' } } } },
    { name: 'search', description: '在任务、事项和日程里按关键词搜索。只读。', inputSchema: { type: 'object', properties: { query: { type: 'string', description: '要搜的词' }, scope: { type: 'string', enum: ['all', 'task', 'note', 'event'] }, limit: { type: 'number', description: '最多返回 1–100 条，默认 30' } }, required: ['query'] } },
    /* ---- v5.87：以下 17 个原来只在 REST 里用的处理，也注册成 MCP 工具（AI 客户端可以直接调） ---- */
    { name: 'get_task', description: '读取一条任务的完整详情（步骤进度、描述、链接、番茄数、创建/完成时间）。只读。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'list_events', description: '按日期段列出日程；重复日程逐日展开，最多 61 天。只读。', inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM-DD，默认今天' }, to: { type: 'string', description: 'YYYY-MM-DD，默认 from 起 7 天' } } } },
    { name: 'delete_task', description: '删除一条任务（进回收站，可在知行台恢复）。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'delete_event', description: '删除一条日程（进回收站）。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'update_note', description: '修改一条事项，只改传进来的字段。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD' }, priority: { type: 'number', enum: [0, 1, 2] }, done: { type: 'boolean' }, pinned: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' }, description: '最多 12 个' } }, required: ['id'] } },
    { name: 'delete_note', description: '删除一条事项（进回收站）。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'list_countdowns', description: '列出倒数日（考试、答辩、生日等）：下一次日期、剩余天数、是否每年 / 农历每年。只读。', inputSchema: { type: 'object', properties: {} } },
    { name: 'money_month', description: '读取某个月的收支汇总：合计、净额、预算、分类汇总、最近 100 笔明细。只读。', inputSchema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM，默认本月' } } } },
    { name: 'uncheck_habit', description: '取消某个习惯某天的打卡（默认今天）。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD，默认今天' } }, required: ['id'] } },
    { name: 'update_event', description: '修改一条日程，只改传进来的字段；自动排期生成的日程不能直接改。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, start: { type: 'string', description: 'HH:MM' }, end: { type: 'string', description: 'HH:MM' }, place: { type: 'string' }, type: { type: 'string' }, note: { type: 'string' } }, required: ['id'] } },
    { name: 'create_habit', description: '新建一个习惯；会立刻写进知行台。', inputSchema: { type: 'object', properties: { name: { type: 'string' }, icon: { type: 'string' }, target: { type: 'number', description: '每周目标天数 1–7，默认 7' }, remind: { type: 'string', description: 'HH:MM，可空' } }, required: ['name'] } },
    { name: 'update_habit', description: '修改一个习惯，只改传进来的字段（name / icon / target / remind）。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, icon: { type: 'string' }, target: { type: 'number', description: '1–7' }, remind: { type: 'string', description: 'HH:MM，传空清掉提醒' } }, required: ['id'] } },
    { name: 'delete_habit', description: '删除一个习惯（连同打卡记录进回收站）。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'create_countdown', description: '新建一个倒数日；会立刻写进知行台。', inputSchema: { type: 'object', properties: { title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD，默认今天' }, icon: { type: 'string' }, note: { type: 'string' }, yearly: { type: 'boolean', description: '每年重复（生日、纪念日）' }, lunarYearly: { type: 'boolean', description: '农历每年重复' } }, required: ['title'] } },
    { name: 'update_countdown', description: '修改一个倒数日，只改传进来的字段（title / date / icon / note / yearly / lunarYearly）。', inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, icon: { type: 'string' }, note: { type: 'string' }, yearly: { type: 'boolean' }, lunarYearly: { type: 'boolean' } }, required: ['id'] } },
    { name: 'delete_countdown', description: '删除一个倒数日（进回收站）。', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'batch', description: '批量操作：一条请求完成 / 删除 / 改多条（1–100 条），单条失败不影响其它条，逐条返回结果与失败原因。', inputSchema: { type: 'object', properties: { resource: { type: 'string', enum: ['tasks', 'events', 'notes', 'habits', 'countdowns'] }, op: { type: 'string', enum: ['complete', 'delete', 'update'], description: 'complete 只支持 tasks' }, ids: { type: 'array', items: { type: 'string' }, description: '1–100 个 id' }, patch: { type: 'object', description: 'op=update 时必填，要改的字段' } }, required: ['resource', 'op', 'ids'] } }
  ];

  const toolMap = {};
  tools.forEach(t => { toolMap[t.name] = t; });

  function getToday() {
    const iso = U.todayISO();
    const evs = DB.eventsOn(iso).map(x => eventView(x.ev)).sort((a, b) => String(a.start).localeCompare(String(b.start)));
    const tasks = DB.state.tasks.filter(t => t.status !== 'done').map(taskView);
    const notes = DB.state.notes.filter(n => !n.done).slice(0, 30).map(noteView);
    const habits = (DB.state.habits || []).map(h => habitView(h, iso));
    const money = (DB.state.money || []).filter(m => String(m.date || '').slice(0, 10) === iso);
    const spent = money.filter(m => m.type === 'out').reduce((s, m) => s + num(m.amount, 0), 0);
    const income = money.filter(m => m.type === 'in').reduce((s, m) => s + num(m.amount, 0), 0);
    return {
      date: iso, weekday: U.fmtCN(iso),
      events: evs,
      tasks: tasks,
      notes: notes,
      habits: habits,
      money: { count: money.length, out: Math.round(spent * 100) / 100, in: Math.round(income * 100) / 100 },
      counts: { events: evs.length, openTasks: tasks.length, notes: notes.length, habits: habits.length }
    };
  }

  function listTasks(a) {
    const status = str(a.status, 'todo');
    const course = str(a.course).trim();
    const dueBefore = str(a.due_before).slice(0, 10);
    const limit = clamp(num(a.limit, 50), 1, 200);
    let rows = DB.state.tasks.filter(t => status === 'all' ? true : (t.status || 'todo') === status);
    if (course) rows = rows.filter(t => String(t.course || '通用') === course);
    if (dueBefore) rows = rows.filter(t => t.due && t.due <= dueBefore);
    rows = rows.slice().sort((x, y) => String(x.due || '9999').localeCompare(String(y.due || '9999')) || (x.priority - y.priority));
    return { total: rows.length, tasks: rows.slice(0, limit).map(taskView) };
  }

  function createTask(a) {
    const title = str(a.title).trim();
    if (!title) throw new Error('title 不能为空');
    const steps = normSteps(a.steps, []);
    const repeat = repeatOf(a.repeat);
    const t = DB.addTask({
      title: title,
      est: clamp(num(a.est, 30), 5, 480),
      due: str(a.due).slice(0, 10),
      dueTime: time(a.dueTime, ''),
      course: str(a.course, '通用').trim() || '通用',
      priority: priority(a.priority),
      prefer: str(a.prefer),
      after: str(a.after),
      repeat: repeat,
      repeatUntil: repeat ? dateOf(a.repeatUntil) : '',
      desc: str(a.desc).trim().slice(0, 2000),
      links: normLinks(a.links),
      steps: steps
    });
    afterWrite();
    return taskView(t);
  }

  function addEvent(a) {
    const title = str(a.title).trim();
    if (!title) throw new Error('title 不能为空');
    const date = isoDate(a.date);
    const start = time(a.start, '09:00');
    let end = time(a.end, '');
    if (!end) { const m = U.toMin(start) + 60; end = U.toTime(Math.min(1439, m)); }
    const ev = DB.addEvent({
      title: title, date: date, start: start, end: end,
      place: str(a.place), type: str(a.type, '其他') || '其他', note: str(a.note)
    });
    afterWrite();
    return eventView(ev);
  }

  function planDay(a) {
    const horizon = clamp(num(a.horizon, 1), 1, 30);
    const opts = { horizon: horizon, settings: DB.state.settings };
    if (a.max_minutes) opts.settings = Object.assign({}, DB.state.settings, { dayEnd: U.toTime(Math.min(1439, U.toMin(DB.state.settings.dayStart || '08:00') + clamp(num(a.max_minutes, 480), 30, 960))) });
    const plan = Planner.generatePlan(opts);
    return {
      from: plan.from, horizon: plan.horizon, totalMin: plan.totalMin,
      items: (plan.items || []).map(e => ({ date: e.date, start: e.start, end: e.end, title: e.title, taskId: e.taskId, minutes: e.minutes, course: e.course || '' })),
      unscheduled: (plan.unscheduled || []).map(x => ({ title: x.title, id: x.id, minutes: x.minutes })),
      conflicts: (plan.conflicts || []).map(x => ({ date: x.date, title: x.title, with: x.with }))
    };
  }

  function updateTask(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const t = DB.state.tasks.find(x => x.id === id);
    if (!t) throw new Error('找不到任务：' + id);
    const patch = {};
    if (a.title != null) { const s = str(a.title).trim(); if (!s) throw new Error('title 不能为空'); patch.title = s; }
    ['due', 'course', 'status', 'prefer', 'after'].forEach(k => { if (a[k] != null) patch[k] = str(a[k]); });
    if (a.dueTime != null) patch.dueTime = time(a.dueTime, '');
    if (a.est != null) patch.est = clamp(num(a.est, t.est), 5, 480);
    if (a.priority != null) patch.priority = priority(a.priority);
    if (a.repeat != null) patch.repeat = repeatOf(a.repeat);
    if (a.repeatUntil != null || patch.repeat === '') patch.repeatUntil = patch.repeat === '' ? '' : dateOf(a.repeatUntil);
    if (a.desc != null) patch.desc = str(a.desc).trim().slice(0, 2000);
    if (a.links != null) patch.links = normLinks(a.links);
    if (a.steps != null) patch.steps = normSteps(a.steps, t.steps || []);
    DB.updateTask(id, patch);
    afterWrite();
    const now = DB.state.tasks.find(x => x.id === id);
    const view = taskView(now);
    view.desc = now.desc || '';
    return view;
  }

  function completeTask(a) {
    const id = str(a.id).trim();
    const t = DB.state.tasks.find(x => x.id === id);
    if (!t) throw new Error('找不到任务：' + id);
    DB.updateTask(id, { status: 'done', doneAt: Date.now() });
    let next = null, repeatStopped = '';
    if (t.repeat) {
      const nextDue = nextRepeatDue(t);
      if (t.repeatUntil && nextDue > t.repeatUntil) {
        repeatStopped = '已到重复截止日 ' + t.repeatUntil + '，不再生成下一条';
      } else {
        next = DB.state.tasks.find(x => x.repeatFrom === t.id) || null;
        if (!next) {
          const shift = t.due ? U.diffDays(nextDue, dateOf(t.due)) : 0;
          next = DB.addTask({
            title: t.title, course: t.course || '通用', est: t.est || 60,
            due: nextDue, dueTime: t.dueTime || '', remindBefore: t.remindBefore || 0,
            prefer: t.prefer || '', start: nextDue, priority: t.priority == null ? 1 : t.priority,
            desc: t.desc || '', repeat: t.repeat, repeatUntil: t.repeatUntil || '', repeatFrom: t.id,
            after: t.after || '', steps: (t.steps || []).map(s => ({ t: s.t || s.title || '', title: s.title || s.t || '', done: false })),
            remindAt: t.remindAt && t.due ? U.addDays(String(t.remindAt).slice(0, 10), shift) + String(t.remindAt).slice(10) : ''
          });
        }
      }
    }
    afterWrite();
    return { id: id, title: t.title, status: 'done', next: next ? taskView(next) : null, repeatStopped: repeatStopped };
  }

  function addNote(a) {
    const title = str(a.title).trim();
    if (!title) throw new Error('title 不能为空');
    const n = DB.addNote({ title: title, content: str(a.content), due: str(a.due).slice(0, 10), priority: priority(a.priority) });
    afterWrite();
    return noteView(n);
  }

  function listNotes(a) {
    const limit = clamp(num(a.limit, 50), 1, 200);
    const rows = DB.state.notes.filter(n => a.include_done ? true : !n.done);
    return { total: rows.length, notes: rows.slice(0, limit).map(noteView) };
  }

  function listHabits() {
    const iso = U.todayISO();
    return { date: iso, habits: (DB.state.habits || []).map(h => habitView(h, iso)) };
  }

  function checkHabit(a) {
    const id = str(a.id).trim();
    const h = (DB.state.habits || []).find(x => x.id === id);
    if (!h) throw new Error('找不到习惯：' + id);
    const iso = isoDate(a.date);
    if (!DB.isChecked(id, iso)) DB.toggleCheck(id, iso);
    afterWrite();
    return habitView(h, iso);
  }

  function addMoney(a) {
    const amount = Math.round(num(a.amount, 0) * 100) / 100;
    if (!(amount > 0)) throw new Error('amount 必须大于 0');
    const m = DB.addMoney({
      amount: amount,
      type: str(a.type, 'out') === 'in' ? 'in' : 'out',
      cat: str(a.category, '其他') || '其他',
      category: str(a.category, '其他') || '其他',
      note: str(a.note),
      date: isoDate(a.date)
    });
    afterWrite();
    return { id: m.id, amount: m.amount, type: m.type, category: m.cat || m.category, note: m.note, date: m.date };
  }

  function weekOverview() {
    const start = U.todayISO();
    const end = U.addDays(start, 6);
    const days = [];
    for (let d = start; d <= end; d = U.addDays(d, 1)) {
      const evs = DB.eventsOn(d).map(x => eventView(x.ev)).sort((a, b) => String(a.start).localeCompare(String(b.start)));
      const min = evs.reduce((s, e) => s + Math.max(0, U.toMin(e.end) - U.toMin(e.start)), 0);
      days.push({
        date: d, weekday: U.fmtCN(d), minutes: min,
        events: evs,
        dueTasks: DB.state.tasks.filter(t => t.status !== 'done' && t.due === d).map(taskView)
      });
    }
    return {
      from: start, to: end, days: days,
      openTasks: DB.state.tasks.filter(t => t.status !== 'done').length,
      totalMinutes: days.reduce((s, x) => s + x.minutes, 0)
    };
  }

  function getStats(a) {
    const days = clamp(Math.round(num(a.days, 30)), 7, 365);
    const today = U.todayISO();
    const from = U.addDays(today, -(days - 1));
    const tasks = DB.state.tasks || [];
    const done = tasks.filter(t => t.status === 'done' && dateOf(t.doneAt) >= from);
    const open = tasks.filter(t => t.status !== 'done');
    const overdue = open.filter(t => t.due && dateOf(t.due) < today);
    const dueInRange = tasks.filter(t => t.due && dateOf(t.due) >= from && dateOf(t.due) <= today);
    const dueDone = dueInRange.filter(t => t.status === 'done');
    const byCourse = {};
    tasks.forEach(t => {
      const c = t.course || '通用';
      if (!byCourse[c]) byCourse[c] = { count: 0, open: 0, minutes: 0 };
      byCourse[c].count++;
      if (t.status !== 'done') byCourse[c].open++;
      byCourse[c].minutes += num(t.est, 0);
    });
    const daily = [];
    for (let i = 0; i < Math.min(days, 31); i++) {
      const d = U.addDays(from, i);
      const evs = DB.eventsOn(d);
      daily.push({
        date: d,
        done: done.filter(t => dateOf(t.doneAt) === d).length,
        due: tasks.filter(t => t.status !== 'done' && dateOf(t.due) === d).length,
        eventMinutes: evs.reduce((s, x) => s + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0)
      });
    }
    const habits = (DB.state.habits || []).map(h => ({
      name: h.name, checked: DB.isChecked(h.id, today),
      streak: (() => { try { return DB.habitStreak(h.id); } catch (_) { return 0; } })()
    }));
    const month = today.slice(0, 7);
    const money = (DB.state.money || []).filter(m => String(m.date || '').slice(0, 7) === month);
    const moneyOut = money.filter(m => m.type === 'out').reduce((s, m) => s + num(m.amount, 0), 0);
    const moneyIn = money.filter(m => m.type === 'in').reduce((s, m) => s + num(m.amount, 0), 0);
    return {
      from: from, to: today, days: days,
      tasks: {
        total: tasks.length, open: open.length, doneInRange: done.length,
        overdue: overdue.length,
        todayDue: open.filter(t => dateOf(t.due) === today).length,
        completionRate: dueInRange.length ? Math.round(dueDone.length / dueInRange.length * 100) : null,
        focusMinutes: done.reduce((s, t) => s + num(t.spent, 0), 0)
      },
      daily: daily,
      byCourse: Object.keys(byCourse).map(k => ({ course: k, count: byCourse[k].count, open: byCourse[k].open, estMinutes: byCourse[k].minutes })).sort((x, y) => y.count - x.count).slice(0, 8),
      habits: { total: habits.length, checkedToday: habits.filter(h => h.checked).length, bestStreak: habits.reduce((m, h) => Math.max(m, h.streak), 0), list: habits },
      money: { month: month, count: money.length, out: Math.round(moneyOut * 100) / 100, in: Math.round(moneyIn * 100) / 100 }
    };
  }

  function search(a) {
    const q = str(a.query).trim();
    if (!q) throw new Error('query 不能为空');
    const scope = ['all', 'task', 'note', 'event'].indexOf(str(a.scope, 'all')) >= 0 ? str(a.scope, 'all') : 'all';
    const limit = clamp(num(a.limit, 30), 1, 100);
    const needle = q.toLowerCase();
    const hit = (s) => String(s == null ? '' : s).toLowerCase().indexOf(needle) >= 0;
    const results = [];
    if (scope === 'all' || scope === 'task') {
      DB.state.tasks.forEach(t => {
        const body = [t.title, t.course, t.desc, (t.steps || []).map(s => s.t || s.title).join(' ')].join(' ');
        if (hit(body)) results.push({ type: 'task', id: t.id, title: t.title, status: t.status || 'todo', date: t.due || '', snippet: String(body).slice(0, 100) });
      });
    }
    if (scope === 'all' || scope === 'note') {
      DB.state.notes.forEach(n => {
        const body = [n.title, n.content, (n.tags || []).join(' ')].join(' ');
        if (hit(body)) results.push({ type: 'note', id: n.id, title: n.title, status: n.done ? 'done' : 'todo', date: n.due || '', snippet: String(body).slice(0, 100) });
      });
    }
    if (scope === 'all' || scope === 'event') {
      DB.state.events.forEach(e => {
        const body = [e.title, e.place, e.note, e.type].join(' ');
        if (hit(body)) results.push({ type: 'event', id: e.id, title: e.title, status: e.auto ? 'auto' : 'event', date: e.date || '', snippet: String(body).slice(0, 100) });
      });
    }
    const counts = { task: 0, note: 0, event: 0 };
    results.forEach(r => { counts[r.type]++; });
    return { query: q, scope: scope, total: results.length, counts: counts, results: results.slice(0, limit) };
  }

  /* REST 专用（v5.84，不在 MCP 工具清单里）：按 id 取单条任务、按日期段列日程 */
  function getTask(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const t = DB.state.tasks.find(x => x.id === id);
    if (!t) throw new Error('找不到任务：' + id);
    const v = taskView(t);
    v.desc = t.desc || '';
    v.created = t.created || null;
    v.updatedAt = t.updatedAt || null;
    v.doneAt = t.doneAt || null;
    v.pomodoro = num(t.pomodoro, 0);
    return v;
  }

  function listEvents(a) {
    const from = isoDate(a.from);
    let to = a.to ? dateOf(a.to) : '';
    if (!to) to = U.addDays(from, 6);
    if (to < from) to = from;
    const span = Math.round((U.fromISO(to) - U.fromISO(from)) / 86400000);
    const end = span > 60 ? U.addDays(from, 60) : to;
    const events = [];
    for (let d = from; d <= end; d = U.addDays(d, 1)) {
      DB.eventsOn(d).forEach(x => { events.push(Object.assign(eventView(x.ev), { date: d, series: !!x.series })); });
    }
    events.sort((x, y) => String(x.date).localeCompare(String(y.date)) || String(x.start).localeCompare(String(y.start)));
    return { from: from, to: end, total: events.length, events: events };
  }

  /* REST 专用（v5.85，不在 MCP 工具清单里）：删除任务/日程/事项、改事项、倒数日、月度收支、撤销打卡 */
  function deleteTask(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const t = DB.state.tasks.find(x => x.id === id);
    if (!t) throw new Error('找不到任务：' + id);
    DB.deleteTask(id);
    afterWrite();
    return { id: id, title: t.title, deleted: true };
  }

  function deleteEvent(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const ev = DB.state.events.find(x => x.id === id);
    if (!ev) throw new Error('找不到日程：' + id);
    DB.deleteEvent(id);
    afterWrite();
    return { id: id, title: ev.title, deleted: true };
  }

  function updateNote(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const n = DB.state.notes.find(x => x.id === id);
    if (!n) throw new Error('找不到事项：' + id);
    const patch = {};
    if (a.title != null) { const t = str(a.title).trim(); if (!t) throw new Error('title 不能为空'); patch.title = t; }
    if (a.content != null) patch.content = str(a.content);
    if (a.due != null) patch.due = dateOf(a.due);
    if (a.priority != null) patch.priority = priority(a.priority);
    if (a.done != null) patch.done = boolOf(a.done, false);
    if (a.pinned != null) patch.pinned = boolOf(a.pinned, false);
    if (a.tags != null) patch.tags = (Array.isArray(a.tags) ? a.tags.map(s => str(s).trim()) : str(a.tags).split(/[,，\s]+/)).filter(Boolean).slice(0, 12);
    DB.updateNote(id, patch);
    afterWrite();
    return noteView(DB.state.notes.find(x => x.id === id));
  }

  function deleteNote(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const n = DB.state.notes.find(x => x.id === id);
    if (!n) throw new Error('找不到事项：' + id);
    DB.deleteNote(id);
    afterWrite();
    return { id: id, title: n.title, deleted: true };
  }

  function listCountdowns() {
    const rows = (typeof DB.countdownList === 'function') ? DB.countdownList() : [];
    const list = (rows || []).map(c => ({
      id: c.id, title: c.title, date: c.date || '', nextDate: c.nextDate || c.date || '',
      days: c.days == null ? null : c.days, yearly: !!c.yearly, lunarYearly: !!c.lunarYearly,
      icon: c.icon || '📌', note: c.note || ''
    }));
    return { date: U.todayISO(), total: list.length, countdowns: list };
  }

  function moneyMonth(a) {
    let ym = str(a.month).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) ym = U.todayISO().slice(0, 7);
    const r = (typeof DB.moneyMonth === 'function') ? DB.moneyMonth(ym) : { list: [], out: 0, in: 0, cats: [] };
    const budget = num(DB.state.settings && DB.state.settings.moneyBudget, 0);
    const list = r.list || [];
    return {
      month: ym, out: Math.round(num(r.out, 0) * 100) / 100, in: Math.round(num(r.in, 0) * 100) / 100,
      net: Math.round((num(r.in, 0) - num(r.out, 0)) * 100) / 100,
      budget: budget, count: list.length,
      cats: (r.cats || []).map(c => ({ cat: c.cat, sum: Math.round(num(c.sum, 0) * 100) / 100 })),
      items: list.slice(0, 100).map(m => ({ id: m.id, date: m.date || '', type: m.type === 'in' ? 'in' : 'out', amount: num(m.amount, 0), category: m.cat || m.category || '其他', note: m.note || '' }))
    };
  }

  function uncheckHabit(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const h = (DB.state.habits || []).find(x => x.id === id);
    if (!h) throw new Error('找不到习惯：' + id);
    const iso = isoDate(a.date);
    if (DB.isChecked(id, iso)) DB.toggleCheck(id, iso);
    afterWrite();
    return habitView(h, iso);
  }

  /* REST 专用（v5.86，不在 MCP 工具清单里）：改日程、习惯增删改、倒数日增删改、批量操作 */
  function updateEvent(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const ev = DB.state.events.find(x => x.id === id);
    if (!ev) throw new Error('找不到日程：' + id);
    if (ev.auto) throw new Error('这是自动排期生成的日程，不能在接口里直接改；改任务或先关掉自动排期');
    const patch = {};
    if (a.title != null) { const s = str(a.title).trim(); if (!s) throw new Error('title 不能为空'); patch.title = s; }
    if (a.date != null) { const d = dateOf(a.date); if (!d) throw new Error('date 格式要 YYYY-MM-DD'); patch.date = d; }
    if (a.start != null) { const s = time(a.start, ''); if (!s) throw new Error('start 格式要 HH:MM'); patch.start = s; }
    if (a.end != null) { const e = time(a.end, ''); if (!e) throw new Error('end 格式要 HH:MM'); patch.end = e; }
    if (a.place != null) patch.place = str(a.place);
    if (a.type != null) { const ty = str(a.type).trim(); patch.type = ty || '其他'; }
    if (a.note != null) patch.note = str(a.note);
    if (!Object.keys(patch).length) throw new Error('没有要改的字段（title、date、start、end、place、type、note 至少给一个）');
    DB.updateEvent(id, patch);
    afterWrite();
    return eventView(DB.state.events.find(x => x.id === id));
  }

  function createHabit(a) {
    const name = str(a.name).trim().slice(0, 20);
    if (!name) throw new Error('name 不能为空');
    const h = DB.addHabit({
      name: name,
      icon: str(a.icon).trim() || '✅',
      target: clamp(Math.round(num(a.target, 7)), 1, 7),
      remind: time(a.remind, '')
    });
    afterWrite();
    return habitView(h, U.todayISO());
  }

  function updateHabit(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const h = (DB.state.habits || []).find(x => x.id === id);
    if (!h) throw new Error('找不到习惯：' + id);
    const patch = {};
    if (a.name != null) { const s = str(a.name).trim().slice(0, 20); if (!s) throw new Error('name 不能为空'); patch.name = s; }
    if (a.icon != null) patch.icon = str(a.icon).trim() || '✅';
    if (a.target != null) patch.target = clamp(Math.round(num(a.target, Number(h.target) || 7)), 1, 7);
    if (a.remind != null) patch.remind = time(a.remind, '');
    if (!Object.keys(patch).length) throw new Error('没有要改的字段（name、icon、target、remind 至少给一个）');
    DB.updateHabit(id, patch);
    afterWrite();
    return habitView(DB.state.habits.find(x => x.id === id), U.todayISO());
  }

  function deleteHabit(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const h = (DB.state.habits || []).find(x => x.id === id);
    if (!h) throw new Error('找不到习惯：' + id);
    DB.deleteHabit(id);
    afterWrite();
    return { id: id, name: h.name, deleted: true };
  }

  function countdownView(c) {
    const n = (typeof DB.countdownNext === 'function') ? DB.countdownNext(c) : { date: c.date || '', days: null };
    return {
      id: c.id, title: c.title, date: c.date || '', nextDate: (n && n.date) || c.date || '',
      days: (n && n.days != null) ? n.days : null, yearly: !!c.yearly, lunarYearly: !!c.lunarYearly,
      icon: c.icon || '📌', note: c.note || ''
    };
  }

  function createCountdown(a) {
    const title = str(a.title).trim();
    if (!title) throw new Error('title 不能为空');
    let date = U.todayISO();
    if (a.date != null && str(a.date).trim() !== '') {
      const d = dateOf(a.date);
      if (!d) throw new Error('date 格式要 YYYY-MM-DD');
      date = d;
    }
    const c = DB.addCountdown({
      title: title.slice(0, 40), date: date, icon: str(a.icon).trim() || '📌',
      note: str(a.note).slice(0, 200), yearly: boolOf(a.yearly, false), lunarYearly: boolOf(a.lunarYearly, false)
    });
    afterWrite();
    return countdownView(c);
  }

  function updateCountdown(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const c = (DB.state.countdowns || []).find(x => x.id === id);
    if (!c) throw new Error('找不到倒数日：' + id);
    const patch = {};
    if (a.title != null) { const s = str(a.title).trim(); if (!s) throw new Error('title 不能为空'); patch.title = s.slice(0, 40); }
    if (a.date != null) { const d = dateOf(a.date); if (!d) throw new Error('date 格式要 YYYY-MM-DD'); patch.date = d; }
    if (a.icon != null) patch.icon = str(a.icon).trim() || '📌';
    if (a.note != null) patch.note = str(a.note).slice(0, 200);
    if (a.yearly != null) patch.yearly = boolOf(a.yearly, false);
    if (a.lunarYearly != null) patch.lunarYearly = boolOf(a.lunarYearly, false);
    if (!Object.keys(patch).length) throw new Error('没有要改的字段（title、date、icon、note、yearly、lunarYearly 至少给一个）');
    DB.updateCountdown(id, patch);
    afterWrite();
    return countdownView(DB.state.countdowns.find(x => x.id === id));
  }

  function deleteCountdown(a) {
    const id = str(a.id).trim();
    if (!id) throw new Error('id 不能为空');
    const c = (DB.state.countdowns || []).find(x => x.id === id);
    if (!c) throw new Error('找不到倒数日：' + id);
    DB.deleteCountdown(id);
    afterWrite();
    return { id: id, title: c.title, deleted: true };
  }

  /* 批量：一条请求里完成 / 删除 / 改多条；单条失败不影响其它条，逐条返回结果和失败原因 */
  function batch(a) {
    const resource = str(a.resource).trim().toLowerCase();
    const op = str(a.op).trim().toLowerCase();
    if (resource !== 'tasks' && resource !== 'events' && resource !== 'notes' && resource !== 'habits' && resource !== 'countdowns') {
      throw new Error('resource 只能是 tasks / events / notes / habits / countdowns');
    }
    if (op !== 'complete' && op !== 'delete' && op !== 'update') throw new Error('op 只能是 complete / delete / update');
    if (op === 'complete' && resource !== 'tasks') throw new Error('complete 只支持 tasks；其它资源用 update 改字段');
    const ids = Array.isArray(a.ids) ? a.ids.map(x => str(x).trim()).filter(Boolean) : [];
    if (!ids.length) throw new Error('ids 不能为空（最多 100 个）');
    if (ids.length > 100) throw new Error('一次最多 100 个 id');
    const patch = (a.patch && typeof a.patch === 'object' && !Array.isArray(a.patch)) ? a.patch : null;
    if (op === 'update' && (!patch || !Object.keys(patch).length)) throw new Error('update 要带 patch（要改的字段）');
    const items = [], failed = [];
    ids.forEach(id => {
      try {
        const args = Object.assign({}, patch || {}, { id: id });
        let r;
        if (resource === 'tasks') r = op === 'complete' ? completeTask({ id: id }) : op === 'delete' ? deleteTask({ id: id }) : updateTask(args);
        else if (resource === 'events') r = op === 'delete' ? deleteEvent({ id: id }) : updateEvent(args);
        else if (resource === 'notes') r = op === 'delete' ? deleteNote({ id: id }) : updateNote(args);
        else if (resource === 'habits') r = op === 'delete' ? deleteHabit({ id: id }) : updateHabit(args);
        else r = op === 'delete' ? deleteCountdown({ id: id }) : updateCountdown(args);
        items.push(r);
      } catch (e) {
        failed.push({ id: id, error: String(e && e.message ? e.message : e) });
      }
    });
    return { resource: resource, op: op, total: ids.length, succeeded: items.length, failed: failed, items: items };
  }

  const handlers = {
    get_today: getToday,
    list_tasks: listTasks,
    create_task: createTask,
    add_event: addEvent,
    plan_day: planDay,
    update_task: updateTask,
    complete_task: completeTask,
    add_note: addNote,
    list_notes: listNotes,
    list_habits: listHabits,
    check_habit: checkHabit,
    add_money: addMoney,
    week_overview: weekOverview,
    get_stats: getStats,
    search: search,
    get_task: getTask,
    list_events: listEvents,
    delete_task: deleteTask,
    delete_event: deleteEvent,
    update_note: updateNote,
    delete_note: deleteNote,
    list_countdowns: listCountdowns,
    money_month: moneyMonth,
    uncheck_habit: uncheckHabit,
    update_event: updateEvent,
    create_habit: createHabit,
    update_habit: updateHabit,
    delete_habit: deleteHabit,
    create_countdown: createCountdown,
    update_countdown: updateCountdown,
    delete_countdown: deleteCountdown,
    batch: batch
  };

  function callSync(name, args) {
    try {
      if (name === '__tools') return { ok: true, result: tools };
      const fn = handlers[name];
      if (!fn) return { ok: false, error: '未知工具：' + name };
      const a = (args && typeof args === 'object') ? args : {};
      const result = fn(a);
      return { ok: true, result: result };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  window.ZxtApi = {
    callSync: callSync,
    tools: tools.slice(),
    toolNames: tools.map(t => t.name)
  };
})();