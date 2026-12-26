/* ============ 自动化工作流 ============
   把「发生了什么」和「接着做什么」连起来：任务完成自动建复盘、日程结束自动建准备任务、
   逾期自动顺延、每天固定时间生成清单，或者直接推到 Webhook。
   只调用知行台自己的数据层，不执行用户脚本；规则全部存在本机。 */
const Automation = (() => {
  const TRIGGERS = [
    { id: 'task.created', name: '新建任务', ctx: 'task' },
    { id: 'task.done', name: '完成任务', ctx: 'task' },
    { id: 'task.overdue', name: '任务逾期', ctx: 'task' },
    { id: 'event.created', name: '新建日程', ctx: 'event' },
    { id: 'note.created', name: '新建事项', ctx: 'note' },
    { id: 'habit.checked', name: '习惯打卡', ctx: 'habit' },
    { id: 'focus.done', name: '专注结束', ctx: 'focus' },
    { id: 'clock.daily', name: '每天定时', ctx: 'clock' }
  ];
  const ACTIONS = [
    { id: 'task.create', name: '新建任务' },
    { id: 'task.update', name: '修改当前任务' },
    { id: 'task.done', name: '完成当前任务' },
    { id: 'event.create', name: '新建日程' },
    { id: 'note.create', name: '新建事项' },
    { id: 'notify', name: '弹一条提醒' },
    { id: 'webhook', name: '发送到 Webhook' }
  ];
  const OPS = [
    { id: 'contains', name: '包含' },
    { id: 'equals', name: '等于' },
    { id: 'not', name: '不包含' },
    { id: 'gt', name: '大于' },
    { id: 'lt', name: '小于' }
  ];
  const FIELDS = [
    { id: 'title', name: '标题' },
    { id: 'course', name: '课程 / 分类' },
    { id: 'priority', name: '优先级' },
    { id: 'place', name: '地点' },
    { id: 'type', name: '类型' },
    { id: 'text', name: '内容' }
  ];

  let marks = {};
  let timer = null;
  let running = 0;
  let lastClock = '';

  const rules = () => {
    if (!Array.isArray(DB.state.automations)) DB.state.automations = [];
    return DB.state.automations;
  };
  const logs = () => {
    if (!Array.isArray(DB.state.automationLog)) DB.state.automationLog = [];
    return DB.state.automationLog;
  };
  const autoMarks = () => {
    if (!DB.state.autoMarks || typeof DB.state.autoMarks !== 'object' || Array.isArray(DB.state.autoMarks)) DB.state.autoMarks = {};
    return DB.state.autoMarks;
  };
  const triggerName = id => (TRIGGERS.find(x => x.id === id) || {}).name || id;
  const actionName = id => (ACTIONS.find(x => x.id === id) || {}).name || id;

  const blankRule = () => ({
    id: U.uid('au'),
    name: '新规则',
    on: 'task.done',
    enabled: true,
    at: '21:00',
    cond: { field: '', op: 'contains', value: '' },
    actions: [{ type: 'task.create', title: '复盘：{{title}}', est: 20, dueOffset: 0, priority: 1 }],
    created: Date.now(),
    lastRun: 0,
    runs: 0
  });

  const text = (v) => String(v == null ? '' : v);
  const fill = (tpl, ctx) => text(tpl).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => {
    if (k === 'today') return U.todayISO();
    if (k === 'tomorrow') return U.addDays(U.todayISO(), 1);
    const v = ctx[k];
    if (v == null) return '';
    if (k === 'priority') return v === 0 ? '高' : v === 2 ? '低' : '中';
    return String(v);
  });

  const match = (rule, ctx) => {
    const c = rule.cond || {};
    if (!c.field || !c.value) return true;
    const left = text(ctx[c.field]);
    const right = text(c.value);
    if (c.op === 'equals') return left === right;
    if (c.op === 'not') return left.indexOf(right) < 0;
    if (c.op === 'gt') return Number(left) > Number(right);
    if (c.op === 'lt') return Number(left) < Number(right);
    return left.indexOf(right) >= 0;
  };

  const dateByOffset = (base, off) => {
    const n = Number(off);
    if (!isFinite(n)) return base || '';
    return U.addDays(base || U.todayISO(), n);
  };

  const logOne = (rule, trigger, ok, msg) => {
    const row = { at: Date.now(), rule: rule.id, name: rule.name, trigger, ok: !!ok, msg: text(msg).slice(0, 200) };
    rule.lastRun = row.at;
    rule.runs = (Number(rule.runs) || 0) + 1;
    logs().unshift(row);
    DB.state.automationLog = logs().slice(0, 120);
    try { DB.saveSoon(); } catch (_) { }
  };

  const sendWebhook = async (url, body) => {
    if (!/^https?:\/\//i.test(text(url))) throw new Error('Webhook 地址不是 http(s)');
    let target = text(url);
    const s = DB.state.settings || {};
    try {
      const u = new URL(target);
      if (s.viaProxy !== false && !/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) {
        let base = 'http://127.0.0.1:8787';
        if (window.ZXT_DESKTOP) {
          const m = /[?&]px=([^&]+)/.exec(location.search);
          if (m) { try { base = decodeURIComponent(m[1]).replace(/\/+$/, ''); } catch (_) { } }
        } else if (s.proxyUrl) base = String(s.proxyUrl).replace(/\/+$/, '');
        target = base + '/proxy?url=' + encodeURIComponent(target);
      }
    } catch (_) { }
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
  };

  const runAction = async (rule, act, ctx) => {
    const a = act || {};
    const r = String(a.type || '');
    if (r === 'task.create') {
      const title = fill(a.title || '新任务', ctx).trim();
      if (!title) return '跳过：标题为空';
      DB.addTask({
        title,
        est: Number(a.est) || 30,
        due: dateByOffset(ctx.date || U.todayISO(), a.dueOffset),
        dueTime: a.dueTime || '',
        course: fill(a.course || ctx.course || '自动化', ctx),
        priority: Number(a.priority) === 0 ? 0 : Number(a.priority) === 2 ? 2 : 1,
        prefer: a.prefer || '',
        steps: []
      });
      return '已新建任务：' + title;
    }
    if (r === 'task.update') {
      const id = ctx.id && DB.state.tasks.some(t => t.id === ctx.id) ? ctx.id : '';
      if (!id) return '跳过：当前不是任务';
      const patch = {};
      if (a.status) patch.status = a.status;
      if (a.priority !== '' && a.priority != null) patch.priority = Number(a.priority);
      if (a.dueOffset !== '' && a.dueOffset != null) patch.due = dateByOffset(ctx.date || U.todayISO(), a.dueOffset);
      if (!Object.keys(patch).length) return '跳过：没有要改的字段';
      DB.updateTask(id, patch);
      return '已修改任务';
    }
    if (r === 'task.done') {
      if (ctx.id && DB.state.tasks.some(t => t.id === ctx.id)) { DB.updateTask(ctx.id, { status: 'done' }); return '已标记完成'; }
      return '跳过：当前不是任务';
    }
    if (r === 'event.create') {
      const title = fill(a.title || '新日程', ctx).trim();
      if (!title) return '跳过：标题为空';
      const start = a.start || '09:00';
      const dur = Math.max(5, Math.min(480, Number(a.duration) || 60));
      const sm = U.toMin(start) == null ? 540 : U.toMin(start);
      DB.addEvent({
        title,
        date: dateByOffset(ctx.date || U.todayISO(), a.dateOffset),
        start: U.toTime(sm),
        end: U.toTime(Math.min(1439, sm + dur)),
        place: fill(a.place || ctx.place || '', ctx),
        type: a.eventType || '安排',
        note: fill(a.note || '由自动化规则「' + rule.name + '」创建', ctx),
        repeat: null
      });
      return '已新建日程：' + title;
    }
    if (r === 'note.create') {
      const title = fill(a.title || '新事项', ctx).trim();
      if (!title) return '跳过：标题为空';
      DB.addNote({
        title,
        content: fill(a.content || '', ctx),
        due: a.dueOffset === '' || a.dueOffset == null ? '' : dateByOffset(ctx.date || U.todayISO(), a.dueOffset),
        priority: Number(a.priority) === 0 ? 0 : 1
      });
      return '已新建事项：' + title;
    }
    if (r === 'notify') {
      const msg = fill(a.text || '{{title}}', ctx).trim() || rule.name;
      U.toast('⚡ ' + msg, 'ok', 6000);
      return '已提醒：' + msg;
    }
    if (r === 'webhook') {
      const body = {
        text: fill(a.text || '{{title}}', ctx),
        rule: rule.name,
        trigger: rule.on,
        time: new Date().toISOString(),
        data: ctx
      };
      await sendWebhook(a.url, body);
      return 'Webhook 已发送';
    }
    return '未知动作：' + r;
  };

  const runActions = async (rule, ctx) => {
    const out = [];
    let ok = true;
    for (const act of (rule.actions || [])) {
      try { out.push(await runAction(rule, act, ctx)); }
      catch (e) { ok = false; out.push('失败：' + (e.message || e)); }
    }
    logOne(rule, rule.on, ok, out.join('；'));
  };

  const fire = (name, data) => {
    if (!Array.isArray(DB.state.automations) || !DB.state.automations.length) return 0;
    /* 自动化动作本身也会写入数据并再次广播，这里只允许最外层触发，避免规则互相点火 */
    if (running > 0) return 0;
    const ctx = Object.assign({}, data || {});
    const jobs = [];
    let n = 0;
    running++;
    try {
      rules().forEach(rule => {
        if (!rule || !rule.enabled || rule.on !== name) return;
        if (name === 'clock.daily') {
          /* 定时规则按「到点之后当天只跑一次」判断，电脑睡醒/晚开也能补上 */
          if (!rule.at || String(ctx.clock || '') < String(rule.at)) return;
          if (rule.lastDay === U.todayISO()) return;
          rule.lastDay = U.todayISO();
        }
        if (!match(rule, ctx)) return;
        n++;
        jobs.push(Promise.resolve(runActions(rule, ctx)).catch(() => { }));
      });
    } finally {
      if (!jobs.length) running--;
    }
    if (jobs.length) Promise.all(jobs).finally(() => { running--; });
    /* 定时规则的「今天已经跑过」要落盘，否则重启后同一分钟会再跑一次 */
    if (name === 'clock.daily') { try { DB.commit(); } catch (_) { } }
    return n;
  };

  const overdueScan = () => {
    const today = U.todayISO();
    const marks = autoMarks();
    let n = 0;
    (DB.state.tasks || []).forEach(t => {
      if (!t || t.status === 'done' || !t.due || t.due >= today) return;
      const key = 'od:' + t.id + ':' + today;
      if (marks[key]) return;
      const hit = fire('task.overdue', {
        id: t.id, title: t.title, course: t.course, due: t.due, est: t.est, priority: t.priority, date: t.due
      });
      if (hit) { marks[key] = 1; n += hit; }
    });
    if (Object.keys(marks).length > 800) {
      const keep = Object.keys(marks).slice(-400);
      DB.state.autoMarks = {};
      keep.forEach(k => { DB.state.autoMarks[k] = 1; });
      try { DB.saveSoon(); } catch (_) { }
    }
    return n;
  };

  const clockScan = () => {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const day = U.todayISO() + ' ' + hh;
    if (day === lastClock) return;
    lastClock = day;
    fire('clock.daily', { date: U.todayISO(), clock: hh, title: '每日自动化' });
  };

  const boot = () => {
    if (timer) return;
    setTimeout(() => { try { overdueScan(); } catch (_) { } }, 5000);
    timer = setInterval(() => {
      try { clockScan(); } catch (_) { }
    }, 30000);
    setInterval(() => { try { overdueScan(); } catch (_) { } }, 6 * 60 * 60 * 1000);
  };

  const summary = (rule) => {
    const acts = (rule.actions || []).map(a => actionName(a.type)).filter(Boolean);
    const cond = rule.cond && rule.cond.field && rule.cond.value
      ? ` · 当${(FIELDS.find(f => f.id === rule.cond.field) || {}).name || rule.cond.field}${(OPS.find(o => o.id === rule.cond.op) || {}).name || ''}「${rule.cond.value}」`
      : '';
    return `${triggerName(rule.on)}${rule.on === 'clock.daily' ? ' ' + (rule.at || '21:00') : ''}${cond} → ${acts.join('、') || '没有动作'}`;
  };

  const saveRule = (rule) => {
    if (!rule.name || !String(rule.name).trim()) { U.toast('规则名称不能为空', 'warn'); return false; }
    const list = rules();
    const i = list.findIndex(x => x.id === rule.id);
    if (i >= 0) list[i] = rule; else list.unshift(rule);
    DB.saveSoon();
    return true;
  };

  const editor = (modal, rule, done) => {
    const isNew = !rules().some(x => x.id === rule.id);
    const body = modal.body;
    /* 编辑器自己带保存/取消，隐藏列表页底部按钮，避免两个「新建规则」打架 */
    const foot = modal.el.querySelector('.modal-f');
    const head = modal.el.querySelector('.modal-h h3');
    const oldTitle = head ? head.textContent : '';
    if (foot) foot.style.display = 'none';
    if (head) head.textContent = isNew ? '新建自动化规则' : '编辑自动化规则';
    const back = () => {
      if (foot) foot.style.display = '';
      if (head) head.textContent = oldTitle;
      done();
    };
    const actionHtml = (a, i) => {
      const opt = ACTIONS.map(x => `<option value="${x.id}" ${a.type === x.id ? 'selected' : ''}>${x.name}</option>`).join('');
      const common = (label, key, val, type = 'text', ph = '') => `<label class="au-f"><span>${label}</span><input data-au-a="${i}" data-k="${key}" type="${type}" value="${U.esc(val == null ? '' : val)}" placeholder="${U.esc(ph)}"></label>`;
      let fields = '';
      if (a.type === 'task.create') {
        fields = common('标题', 'title', a.title, 'text', '可以用 {{title}}') +
          common('预计分钟', 'est', a.est, 'number') +
          common('几天后截止', 'dueOffset', a.dueOffset, 'number', '0 = 今天') +
          common('课程', 'course', a.course, 'text', '留空沿用原任务') +
          `<label class="au-f"><span>优先级</span><select data-au-a="${i}" data-k="priority"><option value="0" ${Number(a.priority) === 0 ? 'selected' : ''}>高</option><option value="1" ${Number(a.priority) !== 0 && Number(a.priority) !== 2 ? 'selected' : ''}>中</option><option value="2" ${Number(a.priority) === 2 ? 'selected' : ''}>低</option></select></label>`;
      } else if (a.type === 'task.update') {
        fields = `<label class="au-f"><span>改成状态</span><select data-au-a="${i}" data-k="status"><option value="">不改</option><option value="todo" ${a.status === 'todo' ? 'selected' : ''}>待做</option><option value="doing" ${a.status === 'doing' ? 'selected' : ''}>进行中</option><option value="done" ${a.status === 'done' ? 'selected' : ''}>完成</option></select></label>` +
          common('截止偏移（天）', 'dueOffset', a.dueOffset, 'number', '留空不改') +
          `<label class="au-f"><span>优先级</span><select data-au-a="${i}" data-k="priority"><option value="" ${a.priority === '' || a.priority == null ? 'selected' : ''}>不改</option><option value="0" ${Number(a.priority) === 0 && a.priority !== '' ? 'selected' : ''}>高</option><option value="1" ${Number(a.priority) === 1 ? 'selected' : ''}>中</option><option value="2" ${Number(a.priority) === 2 ? 'selected' : ''}>低</option></select></label>`;
      } else if (a.type === 'event.create') {
        fields = common('标题', 'title', a.title, 'text', '可以用 {{title}}') +
          common('几天后', 'dateOffset', a.dateOffset, 'number', '0 = 今天') +
          common('开始时间', 'start', a.start || '09:00', 'time') +
          common('时长（分钟）', 'duration', a.duration || 60, 'number') +
          common('地点', 'place', a.place, 'text', '留空沿用');
      } else if (a.type === 'note.create') {
        fields = common('标题', 'title', a.title, 'text', '可以用 {{title}}') +
          `<label class="au-f au-f-wide"><span>内容</span><textarea data-au-a="${i}" data-k="content" rows="2" placeholder="可以写 {{content}}">${U.esc(a.content || '')}</textarea></label>` +
          common('几天后截止', 'dueOffset', a.dueOffset, 'number', '留空不设');
      } else if (a.type === 'notify' || a.type === 'webhook') {
        fields = common(a.type === 'webhook' ? 'Webhook 地址' : '提醒文字', a.type === 'webhook' ? 'url' : 'text', a.type === 'webhook' ? a.url : a.text, a.type === 'webhook' ? 'url' : 'text', a.type === 'webhook' ? 'https://…' : '可以用 {{title}}') +
          (a.type === 'webhook' ? common('发送内容', 'text', a.text, 'text', '可以用 {{title}}') : '');
      }
      return `<div class="au-act" data-au-act="${i}">
        <div class="au-act-h"><b>动作 ${i + 1}</b><select data-au-a="${i}" data-k="type" class="au-type">${opt}</select>
        <button class="btn btn-sm btn-ghost" data-au-del="${i}" title="删掉这个动作">删除</button></div>
        <div class="au-act-b">${fields}</div>
      </div>`;
    };
    const html = `
      <div class="au-edit">
        <div class="au-row2">
          <label class="au-f"><span>规则名称</span><input id="auName" value="${U.esc(rule.name)}" maxlength="24" placeholder="例如：做完作业自动建复盘"></label>
          <label class="au-f"><span>什么时候触发</span><select id="auOn">${TRIGGERS.map(t => `<option value="${t.id}" ${rule.on === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}</select></label>
          <label class="au-f" id="auAtWrap" style="${rule.on === 'clock.daily' ? '' : 'display:none'}"><span>每天几点</span><input id="auAt" type="time" value="${U.esc(rule.at || '21:00')}"></label>
        </div>
        <div class="au-cond">
          <b>只在满足条件时执行</b>
          <span class="hint">留空表示每次都执行</span>
          <div class="au-row2">
            <label class="au-f"><span>字段</span><select id="auField"><option value="">不限制</option>${FIELDS.map(f => `<option value="${f.id}" ${rule.cond && rule.cond.field === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}</select></label>
            <label class="au-f"><span>关系</span><select id="auOp">${OPS.map(o => `<option value="${o.id}" ${rule.cond && rule.cond.op === o.id ? 'selected' : ''}>${o.name}</option>`).join('')}</select></label>
            <label class="au-f"><span>值</span><input id="auVal" value="${U.esc(rule.cond && rule.cond.value || '')}" placeholder="例如：数学"></label>
          </div>
        </div>
        <div class="au-acts-h"><b>接下来做什么</b><span class="hint">可以加多条，按顺序执行</span></div>
        <div class="au-acts" id="auActs">${(rule.actions || []).map(actionHtml).join('')}</div>
        <button class="btn btn-sm" id="auAdd">＋ 再加一个动作</button>
        <div class="au-preview" id="auPreview"></div>
        <div class="set-btns" style="margin-top:14px">
          <button class="btn btn-primary" id="auSave">保存规则</button>
          <button class="btn" id="auCancel">取消</button>
          ${isNew ? '' : '<button class="btn btn-danger" id="auDelete">删除规则</button>'}
        </div>
      </div>`;
    body.innerHTML = html;

    let draft = JSON.parse(JSON.stringify(rule));
    const syncDraft = () => {
      draft.name = body.querySelector('#auName').value;
      draft.on = body.querySelector('#auOn').value;
      draft.at = body.querySelector('#auAt').value || '21:00';
      draft.cond = {
        field: body.querySelector('#auField').value,
        op: body.querySelector('#auOp').value,
        value: body.querySelector('#auVal').value
      };
      draft.actions = draft.actions.map((a, i) => {
        const one = Object.assign({}, a);
        body.querySelectorAll(`[data-au-a="${i}"]`).forEach(el => {
          const k = el.getAttribute('data-k');
          one[k] = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
        });
        return one;
      });
      const prev = body.querySelector('#auPreview');
      if (prev) prev.innerHTML = `<b>效果预览</b><span>${U.esc(summary(draft))}</span>`;
    };
    const rerender = () => {
      syncDraft();
      body.querySelector('#auActs').innerHTML = draft.actions.map(actionHtml).join('');
      bind();
    };
    const bind = () => {
      const add = body.querySelector('#auAdd');
      if (add) add.onclick = () => {
        syncDraft();
        draft.actions.push({ type: 'notify', text: '完成了 {{title}}' });
        rerender();
      };
      body.querySelectorAll('[data-au-del]').forEach(b => b.onclick = () => {
        syncDraft();
        const i = Number(b.getAttribute('data-au-del'));
        if (draft.actions.length <= 1) { U.toast('至少留一个动作', 'warn'); return; }
        draft.actions.splice(i, 1);
        rerender();
      });
      body.querySelectorAll('.au-type').forEach(s => s.onchange = () => {
        syncDraft();
        const i = Number(s.getAttribute('data-au-a'));
        draft.actions[i] = { type: s.value };
        rerender();
      });
      const on = body.querySelector('#auOn');
      if (on) on.onchange = () => {
        const w = body.querySelector('#auAtWrap');
        if (w) w.style.display = on.value === 'clock.daily' ? '' : 'none';
        syncDraft();
      };
    };
    bind();
    syncDraft();
    body.querySelector('#auSave').onclick = () => {
      syncDraft();
      if (saveRule(JSON.parse(JSON.stringify(draft)))) { U.toast('规则已保存', 'ok'); back(); }
    };
    body.querySelector('#auCancel').onclick = back;
    const del = body.querySelector('#auDelete');
    if (del) del.onclick = async () => {
      const ok = await U.confirmBox('删除规则', '删掉「' + draft.name + '」？以后不会再自动执行。', { okText: '删除', danger: true });
      if (!ok) return;
      DB.state.automations = rules().filter(x => x.id !== draft.id);
      DB.saveSoon();
      U.toast('规则已删除', 'ok');
      back();
    };
  };

  const open = () => {
    const m = U.modal({
      title: '自动化工作流',
      wide: true,
      body: '<div id="auList"></div>',
      footer: '<button class="btn" data-modal-close>关闭</button><button class="btn btn-primary" id="auNew">新建规则</button>'
    });
    const body = m.body;
    const listView = () => {
      const list = rules();
      const rows = list.map(r => `<div class="au-card ${r.enabled ? '' : 'off'}" data-au-open="${r.id}">
        <div class="au-card-h"><b>${U.esc(r.name)}</b><span class="tag">${r.enabled ? '运行中' : '已暂停'}</span><span class="spacer"></span><span class="hint">${r.runs ? '已运行 ' + r.runs + ' 次' : '还没运行过'}</span></div>
        <div class="au-card-s">${U.esc(summary(r))}</div>
        <div class="au-card-f"><button class="btn btn-sm" data-au-run="${r.id}">试跑</button><button class="btn btn-sm" data-au-toggle="${r.id}">${r.enabled ? '暂停' : '启用'}</button><button class="btn btn-sm" data-au-edit="${r.id}">编辑</button></div>
      </div>`).join('');
      const logRows = logs().slice(0, 12).map(l => `<div class="au-log ${l.ok ? '' : 'bad'}"><span>${new Date(l.at).toLocaleString('zh-CN', { hour12: false })}</span><b>${U.esc(l.name)}</b><em>${U.esc(l.msg)}</em></div>`).join('');
      body.innerHTML = `<p class="set-desc">把重复动作交给规则：完成任务后自动建复盘、逾期自动顺延、每天固定时间提醒，或者推到 Webhook。规则只在本机执行，不会上传数据。</p>
        <div class="au-list">${rows || '<div class="empty">还没有规则。先建一条「完成任务 → 建一条复盘任务」，试试自动化。</div>'}</div>
        <div class="au-log-h"><b>最近执行</b><span class="hint">最多保留 120 条</span></div>
        <div class="au-logs">${logRows || '<div class="empty">还没有执行记录</div>'}</div>`;
      body.querySelectorAll('[data-au-open]').forEach(el => el.onclick = (e) => {
        if (e.target.closest('button')) return;
        const r = rules().find(x => x.id === el.getAttribute('data-au-open'));
        if (r) editor(m, JSON.parse(JSON.stringify(r)), listView);
      });
      body.querySelectorAll('[data-au-edit]').forEach(b => b.onclick = () => {
        const r = rules().find(x => x.id === b.getAttribute('data-au-edit'));
        if (r) editor(m, JSON.parse(JSON.stringify(r)), listView);
      });
      body.querySelectorAll('[data-au-toggle]').forEach(b => b.onclick = () => {
        const r = rules().find(x => x.id === b.getAttribute('data-au-toggle'));
        if (!r) return;
        r.enabled = !r.enabled; DB.saveSoon(); listView();
      });
      body.querySelectorAll('[data-au-run]').forEach(b => b.onclick = async () => {
        const r = rules().find(x => x.id === b.getAttribute('data-au-run'));
        if (!r) return;
        const sample = r.on.indexOf('task') === 0
          ? { id: '', title: '示例任务', course: '示例课程', due: U.todayISO(), est: 30, priority: 1, date: U.todayISO(), clock: r.at }
          : { id: '', title: '示例', name: '示例', date: U.todayISO(), start: '09:00', end: '10:00', place: '', type: '安排', clock: r.at };
        const ok = await U.confirmBox('试跑规则', '会真的执行一次「' + r.name + '」，可能新建任务或发消息。继续？', { okText: '试跑' });
        if (!ok) return;
        await runActions(r, sample);
        U.toast('试跑完成，结果已写进最近执行', 'ok');
        listView();
      });
    };
    listView();
    const nw = document.getElementById('auNew');
    if (nw) nw.onclick = () => editor(m, blankRule(), listView);
  };

  const bootCheck = () => boot();

  return { TRIGGERS, ACTIONS, OPS, FIELDS, rules, logs, fire, overdueScan, clockScan, boot: bootCheck, open, blankRule, summary, runActions };
})();
