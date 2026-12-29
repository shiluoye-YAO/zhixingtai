/* ============ 任务 ============ */

/* 紧急度打分：思路来自 Taskwarrior 的 urgency（逾期越久分越高，越临近截止越急，
   优先级高的加分，被前置任务卡住的减分）。纯本地算，不调 AI，改权重只改这个函数。 */
function taskUrgency(t, iso) {
  if (!t || t.status === 'done') return -1e9;
  let s = 0;
  const pri = Number(t.priority ?? 1);
  s += pri === 0 ? 20 : pri === 2 ? 0 : 8;
  if (t.due) {
    const d = U.diffDays(t.due, iso); /* 正数=还有几天，0=今天，负数=已逾期 */
    if (d < 0) s += Math.min(60, 8 * -d) + 12;
    else if (d === 0) s += 30;
    else if (d === 1) s += 20;
    else if (d === 2) s += 14;
    else if (d <= 7) s += 6;
    else s += 2;
    if (t.dueTime && d === 0) s += 4;
  }
  if (t.status === 'doing') s += 5;
  if (t.after) {
    const pre = DB.state.tasks.find(x => x.id === t.after);
    if (pre && pre.status !== 'done') s -= 15;
  }
  return s;
}

const ViewStudy = {
  _f: 'open',
  _layout: 'list',
  _bulk: false,
  _sel: [],
  _q: '',
  _course: '',
  _pri: '',

  render() {
    const all = DB.state.tasks;
    const iso = U.todayISO();
    const open = all.filter(t => t.status !== 'done');
    const doing = all.filter(t => t.status === 'doing');
    const done = all.filter(t => t.status === 'done');
    const cut30 = U.addDays(iso, -30);
    const staleDone = done.filter(t => (t.doneAt || t.createdAt || t.due || '') < cut30).length;
    const totalEst = open.reduce((s, t) => s + Number(t.est || 0), 0);
    const pomo = all.reduce((s, t) => s + (t.pomodoro || 0), 0);
    const overdue = open.filter(t => t.due && t.due < iso).length;
    const todayDue = open.filter(t => t.due === iso).length;
    const weekEnd = U.addDays(iso, (7 - U.weekday(iso)) % 7);
    const weekDue = open.filter(t => t.due && t.due >= iso && t.due <= weekEnd).length;
    const nodue = open.filter(t => !t.due).length;

    if (this._f === 'overdue' && !overdue) this._f = 'open';
    if (this._f === 'today' && !todayDue) this._f = 'open';
    if (this._f === 'week' && !weekDue) this._f = 'open';
    if (this._f === 'nodue' && !nodue) this._f = 'open';
    if (this._f === 'review' && DB.state.settings.reviewTaskOn !== true) this._f = 'open';
    if (!this._sort) this._sort = DB.state.settings.taskSort || 'due';
    let list = all.slice();
    if (this._f === 'open') list = open;
    else if (this._f === 'doing') list = doing;
    else if (this._f === 'overdue') list = open.filter(t => t.due && t.due < iso);
    else if (this._f === 'today') list = open.filter(t => t.due === iso);
    else if (this._f === 'week') list = open.filter(t => t.due && t.due >= iso && t.due <= weekEnd);
    else if (this._f === 'nodue') list = open.filter(t => !t.due);
    else if (this._f === 'done') list = done;
    else if (this._f === 'review') list = open.filter(t => t.reviewLevel);
    const pri = { 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] };
    const q = (this._q || '').trim().toLowerCase();
    if (q) list = list.filter(t => (t.title || '').toLowerCase().includes(q) || (t.course || '').toLowerCase().includes(q) || (t.desc || '').toLowerCase().includes(q) || (t.steps || []).some(s => String(s.t || '').toLowerCase().includes(q)) || (t.links || []).some(u => String(u).toLowerCase().includes(q)));
    if (this._course) list = list.filter(t => (t.course || '通用') === this._course);
    if (this._pri !== '') list = list.filter(t => String(t.priority ?? 1) === this._pri);
    const courses = [...new Set(all.map(t => t.course || '通用'))].filter(Boolean);
    /* 每条任务排到日历的哪个块：只取最近一次，方便一眼看到「什么时候做」 */
    const nextBlock = {};
    DB.autoEvents(iso).forEach(e => {
      const tid = e.auto && e.auto.taskId;
      if (!tid) return;
      const cur = nextBlock[tid];
      if (!cur || (e.date + e.start) < (cur.date + cur.start)) nextBlock[tid] = { date: e.date, start: e.start, end: e.end };
    });
    this._listCache = list.slice();
    list.sort((a, b) => {
      if ((a.status === 'done') !== (b.status === 'done')) return a.status === 'done' ? 1 : -1;
      if (this._manual) {
        const oa = a.order == null ? 1e9 : a.order, ob = b.order == null ? 1e9 : b.order;
        if (oa !== ob) return oa - ob;
        return (a.created || 0) - (b.created || 0);
      }
      const da = (a.due || '9999-12-31') + ' ' + (a.dueTime || '23:59');
      const db = (b.due || '9999-12-31') + ' ' + (b.dueTime || '23:59');
      const rem = x => Math.max(0, (Number(x.est) || 0) - (Number(x.spent) || 0));
      if (this._sort === 'urgent') {
        const sa = taskUrgency(a, iso), sb = taskUrgency(b, iso);
        if (sa !== sb) return sb - sa;
        return da < db ? -1 : da > db ? 1 : 0;
      }
      if (this._sort === 'short' || this._sort === 'long') {
        const ra = rem(a), rb = rem(b);
        if (ra !== rb) return this._sort === 'short' ? ra - rb : rb - ra;
        return da < db ? -1 : da > db ? 1 : 0;
      }
      if (this._sort === 'pri') {
        const pa = a.priority ?? 1, pb = b.priority ?? 1;
        if (pa !== pb) return pa - pb;
        return da < db ? -1 : da > db ? 1 : 0;
      }
      if (da !== db) return da < db ? -1 : 1;
      return (a.priority ?? 1) - (b.priority ?? 1);
    });

    const shown = list.slice(0, Math.max(40, Number(this._limit) || this.pageSize(list.length)));
    const ctx = { pri, iso, nextBlock };
    this._cardCtx = ctx;
    const cards = shown.map(t => this.cardHtml(t, ctx)).join('');

    // 课程维度统计
    const byCourse = {};
    all.forEach(t => {
      const c = t.course || '通用';
      byCourse[c] = byCourse[c] || { est: 0, done: 0, total: 0 };
      byCourse[c].total++;
      if (t.status === 'done') byCourse[c].done++;
      else byCourse[c].est += Number(t.est || 0);
    });
    const courseRows = Object.entries(byCourse).sort((a, b) => b[1].est - a[1].est).map(([c, v]) => {
      const pct = v.total ? Math.round(v.done / v.total * 100) : 0;
      return `<div class="course-bar"><span class="nm" title="${U.esc(c)}">${U.esc(c)}</span>
        <span class="progress"><i style="width:${pct}%"></i></span>
        <span class="vl">${v.done}/${v.total} · ${U.fmtDur(v.est)}</span></div>`;
    }).join('');

    return `
    <div class="grid g4 mb12 task-kpis">
      <div class="card card-pad"><div class="small muted">未完成任务</div><div style="font-size:24px;font-weight:700">${open.length}</div></div>
      <div class="card card-pad"><div class="small muted">预计总投入</div><div style="font-size:24px;font-weight:700">${U.fmtDur(totalEst)}</div></div>
      <div class="card card-pad" data-act="task.filter" data-f="overdue" style="cursor:pointer" title="点一下只看逾期任务"><div class="small muted">已逾期</div><div style="font-size:24px;font-weight:700;color:${overdue ? 'var(--danger)' : 'inherit'}">${overdue}</div></div>
      <div class="card card-pad"><div class="small muted">累计番茄</div><div style="font-size:24px;font-weight:700">${pomo}</div></div>
    </div>

    <div class="grid g2" style="grid-template-columns:1fr 300px;align-items:start">
      <div>
        <div class="filter-bar">
          ${[['open', '未完成'], ['doing', '进行中']]
            .concat(overdue ? [['overdue', '逾期 ' + overdue]] : [])
            .concat(todayDue ? [['today', '今天截止 ' + todayDue]] : [])
            .concat(weekDue ? [['week', '本周 ' + weekDue]] : [])
            .concat(nodue ? [['nodue', '没定日子 ' + nodue]] : [])
            .concat(DB.state.settings.reviewTaskOn === true ? [['review', '待回顾']] : [])
            .concat([['done', '已完成'], ['all', '全部']])
            .map(([k, t]) => `<button class="chip ${this._f === k ? 'on' : ''}" data-act="task.filter" data-f="${k}">${t}</button>`).join('')}
          <div class="spacer"></div>
          <input class="task-q" id="taskQ" type="search" placeholder="搜任务 / 课程" value="${U.esc(this._q || '')}">
          <select class="task-course" id="taskCourse" aria-label="按课程筛选">
            <option value="">全部课程</option>
            ${courses.map(c => `<option value="${U.esc(c)}"${this._course === c ? ' selected' : ''}>${U.esc(c)}</option>`).join('')}
          </select>
          <select class="task-course" id="taskPri" title="按优先级筛" aria-label="按优先级筛选">
            <option value="">全部优先级</option>
            <option value="0"${this._pri === '0' ? ' selected' : ''}>高优先</option>
            <option value="1"${this._pri === '1' ? ' selected' : ''}>中优先</option>
            <option value="2"${this._pri === '2' ? ' selected' : ''}>低优先</option>
          </select>
          <button class="btn ${this._layout !== 'list' ? 'btn-primary' : ''}" data-act="task.layout" title="${this._layout === 'list' ? '切到看板：按待做 / 进行中 / 已完成分栏' : this._layout === 'board' ? '切到四象限：按重要 × 紧急自动分格' : '切回清单视图'}">${this._layout === 'list' ? '▦ 看板' : this._layout === 'board' ? '⊞ 四象限' : '☰ 清单'}</button>
          <button class="btn" data-act="task.sortMode" title="按截止 / 剩余时长 / 优先级 / 紧急度切换排序">排序：${({ short: '时长短→长', long: '时长长→短', pri: '优先级', urgent: '紧急度' })[this._sort] || '截止优先'}</button>
          <div class="tb-more-menu" role="group" aria-label="更多任务操作">
            <button class="btn ${this._manual ? 'btn-primary' : ''}" data-act="task.manual" title="手动排序：直接拖卡片调整先后">${this._manual ? '手动排序中' : '手动排序'}</button>
            ${staleDone ? `<button class="btn" data-act="task.tidy" title="把 30 天前完成的任务从列表里清掉">清理旧完成 ${staleDone}</button>` : ''}
            <button class="btn" data-act="task.expo" title="把还没做的任务导成清单，方便打印或发给别人">导出清单</button>
            <button class="btn ${this._bulk ? 'btn-primary' : ''}" data-act="task.bulkMode">${this._bulk ? '退出批量' : '批量'}</button>
            <button class="btn" data-act="task.paste" title="一次粘一堆，一行一条，自动拆成多个任务">批量粘贴</button>
          </div>
          <button class="tb-more-bd" data-act="task.moreMenuClose" aria-label="收起更多操作" tabindex="-1"></button>
          <button class="btn tb-more-toggle ${this._manual || this._bulk ? 'btn-primary' : ''}" data-act="task.moreMenu" aria-expanded="false" aria-haspopup="true" aria-label="${this._manual || this._bulk ? '更多操作，' + (this._manual ? '手动排序已开启' : '批量已开启') : '更多操作'}" title="${this._manual || this._bulk ? '更多操作（' + (this._manual ? '手动排序中' : '批量中') + '）' : '更多操作：手动排序、导出清单、批量、批量粘贴'}">⋯</button>
          <button class="btn btn-primary" data-act="task.new">＋ 新建任务</button>
        </div>
        ${this._f === 'overdue' && list.length ? `<div class="card card-pad" style="margin-bottom:12px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;border-color:color-mix(in srgb,var(--danger) 26%,transparent)">
          <div style="flex:1;min-width:180px"><b>有 ${list.length} 个任务已经过了截止日</b><div class="small muted" style="margin-top:2px">都堆着会一直提醒；顺延到今天，排期会按现在的空档重来。</div></div>
          <button class="btn btn-primary btn-sm" data-act="task.pushOverdue">全部顺延到今天</button>
        </div>` : ''}
        ${this._bulk ? `<div class="bulk-bar">
          <b>已选 ${this._sel.length} 个</b>
          <button class="btn btn-sm" data-act="task.pickAll">全选这批</button>
          <div class="row" style="gap:6px;align-items:center">
            <input type="date" id="bulkDue" title="改截止日期">
            <button class="btn btn-sm" data-act="task.bulkDue">改到期日</button>
          </div>
          <div class="row" style="gap:6px;align-items:center">
            <input type="date" id="bulkStart" title="最早开始日期：这几天先不排它">
            <button class="btn btn-sm" data-act="task.bulkStart">改开始日</button>
          </div>
          <div class="row" style="gap:6px;align-items:center">
            <input type="text" id="bulkCourse" placeholder="课程名" style="width:110px" title="把选中的任务都归到这门课">
            <button class="btn btn-sm" data-act="task.bulkCourse">改课程</button>
          </div>
          <div class="row" style="gap:6px;align-items:center">
            <select id="bulkPri" title="改优先级">
              <option value="">优先级</option>
              <option value="0">高</option>
              <option value="1">中</option>
              <option value="2">低</option>
            </select>
            <button class="btn btn-sm" data-act="task.bulkPri">改优先级</button>
          </div>
          <div class="row" style="gap:6px;align-items:center" title="按比例调整选中任务的预计时长，自动排期会跟着重算">
            <span class="small muted">估时</span>
            <button class="btn btn-sm" data-act="task.bulkEst" data-k="0.8">×0.8</button>
            <button class="btn btn-sm" data-act="task.bulkEst" data-k="1.2">×1.2</button>
            <button class="btn btn-sm" data-act="task.bulkEst" data-k="1.5">×1.5</button>
          </div>
          <div class="row" style="gap:6px;margin-left:auto">
            <button class="btn btn-sm" data-act="task.bulkDone">标记完成</button>
            <button class="btn btn-sm btn-danger" data-act="task.bulkDel">删除</button>
            <button class="btn btn-sm" data-act="task.bulkClear">清空选择</button>
          </div>
        </div>` : ''}
        ${this._layout === 'board' ? this.boardHtml(pri, iso) : this._layout === 'matrix' ? this.matrixHtml(list, iso) : (list.length ? `<div class="grid task-grid" style="gap:11px;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));align-items:start">${cards}</div>
          ${list.length > shown.length ? `<div class="task-more" id="taskMore"><span class="small muted">已显示 ${shown.length} / ${list.length} 条</span><button class="btn" data-act="task.more">继续显示（还有 ${list.length - shown.length} 条）</button></div>` : ''}`
          : `<div class="empty"><b>没有任务</b>把作业、论文、要交的东西拆成 25–60 分钟的小块，系统才好帮你排期</div>`)}
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>各课程进度</h3></div>
        ${courseRows || '<div class="empty" style="padding:16px">还没有数据</div>'}
        <div class="mt16 small muted" style="line-height:1.8">
          进度按任务条数计算；右侧是剩余预计时长。<br>
          添加任务后，系统会自动把它排进日历的空档。
        </div>
      </div>
    </div>`;
  },

  /* v5.89：任务多时分段画 —— 超过 300 条时每段 60 张（先少画、滚到底自动续），少的时候仍一次 120 张 */
  pageSize(total) { return total > 300 ? 60 : 120; },

  /* 单张任务卡片（从 render() 里拆出来：续载时只拼新卡片，不整页重绘） */
  cardHtml(t, ctx) {
    const c = ctx || this._cardCtx || {};
    const pri = c.pri || { 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] };
    const iso = c.iso || U.todayISO();
    const nextBlock = c.nextBlock || {};
    const p = pri[t.priority] || pri[1];
    const od = t.due && t.status !== 'done' && t.due < iso;
    const dd = t.due ? U.diffDays(t.due, iso) : null;
    const dueCls = !t.due || t.status === 'done' ? '' : od ? 'danger' : dd === 0 ? 'warn' : dd === 1 ? 'accent' : '';
    const dueTxt = !t.due ? '' : od ? `逾期 ${-dd} 天` : dd === 0 ? '今天' : dd === 1 ? '明天' : U.fmtShort(t.due);
    const dueLabel = !t.due ? '' : od
      ? `${dueTxt}${t.dueTime ? ' · 原定 ' + t.dueTime : ''}`
      : `${dueTxt}${t.dueTime ? ' ' + t.dueTime + ' 截止' : '截止'}`;
    const dueTip = t.due ? `截止 ${t.due}${t.dueTime ? ' ' + t.dueTime : ''}` : '';
    const stepDone = (t.steps || []).filter(s => s.done).length;
    const pre = t.after ? DB.state.tasks.find(x => x.id === t.after) : null;
    const blocked = pre && pre.status !== 'done' && t.status !== 'done';
    const nb = nextBlock[t.id];
    return `<div class="task-card ${t.status === 'done' ? 'done' : ''} ${this._sel.indexOf(t.id) >= 0 ? 'picked' : ''} ${this._bulk ? 'picking' : ''} ${this._manual ? 'drag-on' : ''}"
      data-id="${t.id}" ${this._manual ? 'draggable="true"' : ''}>
      ${this._bulk ? `<label class="bulk-pick"><input type="checkbox" data-act="task.pick" data-id="${t.id}" ${this._sel.indexOf(t.id) >= 0 ? 'checked' : ''}></label>` : ''}
      <div class="tt">
        <button type="button" class="chk ${t.status === 'done' ? 'on' : ''}" data-act="task.done" data-id="${t.id}" aria-pressed="${t.status === 'done' ? 'true' : 'false'}" aria-label="${t.status === 'done' ? '标记任务为未完成' : '标记任务完成'}">✓</button>
        <b class="task-title" data-act="task.edit" data-id="${t.id}" title="点一下改这条任务">${U.esc(t.title)}</b>
        <button class="icon-btn" data-act="task.focus" data-id="${t.id}" title="就做这一件，开一个专注" aria-label="就做这一件，开一个专注">▶</button>
        <button class="icon-btn" data-act="task.edit" data-id="${t.id}" title="编辑" aria-label="编辑">✎</button>
      </div>
      <div class="meta">
        <span class="tag course-tag" data-act="task.courseFilter" data-course="${U.esc(t.course || '通用')}" title="点一下只看这门课" style="--cc:${U.courseColor(t.course || '通用')}">${U.esc(t.course || '通用')}</span>
        ${t.repeat ? `<span class="tag" title="完成这条后自动生成下一条；点「跳过一次」可顺延一个周期">🔁 ${t.repeat === 'daily' ? '每天' : t.repeat === 'weekdays' ? '工作日' : t.repeat === 'weekly' ? '每周' : t.repeat === 'biweekly' ? '每两周' : '每月'}${t.repeatUntil ? ' · 到 ' + U.fmtShort(t.repeatUntil) : ''}</span>` : ''}
        ${t.start && t.start > U.todayISO() && t.status !== 'done' ? `<span class="tag" title="还没到开始日，不会排进日历">⏳ ${U.fmtShort(t.start)} 起</span>` : ''}
        ${blocked ? `<span class="tag warn" data-act="task.edit" data-id="${pre.id}" title="点一下打开前置任务">🔗 等「${U.esc(pre.title)}」</span>` : ''}
        ${t.desc ? `<span class="tag" data-act="task.desc" data-id="${t.id}" title="点开看老师的具体要求">📄 要求</span>` : ''}
        ${(t.links || []).length ? `<span class="tag" data-act="task.links" data-id="${t.id}" title="点开相关链接">🔗 ${t.links.length} 个链接</span>` : ''}
        ${(t.attachments || []).length ? `<span class="tag" data-act="task.files" data-id="${t.id}" title="点开附件：课件、数据、模板都在这儿">📎 ${t.attachments.length} 个附件</span>` : ''}
        ${t.reviewLevel ? `<span class="tag ok" title="间隔回顾第 ${t.reviewLevel} 轮：完成后自动排下一轮">🔁 回顾 ${t.reviewLevel}</span>` : ''}
        <span class="tag ${p[1]} prio-chip" data-act="task.prio" data-id="${t.id}" title="点一下换优先级：高 → 中 → 低">${p[0]}优先</span>
        <span>预计 ${U.fmtDur(t.est)}</span>
        ${Number(t.spent) > 0 ? `<span class="tag ${t.spent >= t.est ? 'ok' : 'accent'}">已专注 ${U.fmtDur(t.spent)}</span>` : ''}
        ${t.status !== 'done' && Number(t.est) > 0 && Number(t.spent) > Number(t.est) + 5 ? `<span class="tag warn" data-act="task.calibrate" data-id="${t.id}" title="点一下把预计改成实际已用，自动排期会按新的时长重算">超预估 ${U.fmtDur(Number(t.spent) - Number(t.est))}，点这里改估时</span>` : ''}
        ${t.due ? `<span class="tag ${dueCls}" title="${dueTip}">${dueLabel}</span>` : '<span class="muted">未设截止</span>'}
        ${t.remindBefore && t.dueTime && t.status !== 'done' ? `<span class="tag" title="截止前会弹一次提醒">⏰ 提前 ${U.fmtDur(t.remindBefore)}</span>` : ''}
        ${t.prefer && t.status !== 'done' ? `<span class="tag" title="自动排期会先挑这段时间">${t.prefer === 'morning' ? '上午' : t.prefer === 'afternoon' ? '下午' : '晚上'}优先</span>` : ''}
        ${nb && t.status !== 'done' ? `<span class="tag next-slot" data-act="task.jump" data-date="${nb.date}" title="点一下去日历看这个时段">📅 ${U.fmtShort(nb.date)} ${nb.start}</span>` : ''}
        ${t.status === 'doing' ? '<span class="tag ok">进行中</span>' : ''}
        ${t.pomodoro ? `<span class="tag">🍅 ${t.pomodoro}</span>` : ''}
        ${t.remindAt && t.status !== 'done' ? `<span class="tag warn" data-act="task.edit" data-id="${t.id}" title="点一下改提醒时间">⏰ ${U.fmtShort(String(t.remindAt).slice(0, 10))} ${String(t.remindAt).slice(11, 16)}</span>` : ''}
      </div>
      ${Number(t.spent) > 0 ? `<div class="task-pg" title="已专注 ${U.fmtDur(t.spent)} / 预计 ${U.fmtDur(t.est)}"><i class="${t.spent >= t.est ? 'over' : ''}" style="width:${Math.min(100, Math.round(t.spent / (t.est || 60) * 100))}%"></i></div>` : ''}
      ${(t.steps || []).length ? `<div class="step-pg" title="${stepDone}/${t.steps.length} 步完成"><i style="width:${Math.round(stepDone / t.steps.length * 100)}%"></i></div>
      <div class="steps">
        ${t.steps.map((s, i) => `<div class="step ${s.done ? 'done' : ''}">
          <button type="button" class="bx ${s.done ? 'on' : ''}" data-act="task.step" data-id="${t.id}" data-i="${i}" aria-pressed="${s.done ? 'true' : 'false'}" aria-label="${s.done ? '把这一步改回未完成' : '完成这一步'}：${U.esc(s.t)}">✓</button>
          <span>${U.esc(s.t)}</span></div>`).join('')}
        <div class="small muted" style="padding-left:21px">${stepDone}/${t.steps.length} 步完成</div>
      </div>` : ''}
      <div class="row" style="gap:7px;margin-top:2px">
        ${t.status === 'done' ? `<button class="btn btn-sm" data-act="task.again" data-id="${t.id}" title="按这条再建一个，截止日顺延一周">🔁 再来一次</button>` : ''}
        ${t.status !== 'done' ? `<button class="btn btn-sm" data-act="task.pomo" data-id="${t.id}">＋1 番茄</button>` : ''}
        ${t.status !== 'done' ? `<button class="btn btn-sm" data-act="task.snooze" data-id="${t.id}" title="截止日和安排整体往后挪一天">⏭ 推一天</button>` : ''}
        ${t.repeat && t.status !== 'done' ? `<button class="btn btn-sm" data-act="task.skipRepeat" data-id="${t.id}" title="这次不做了，直接跳到下一个周期，其他设置不变">⤼ 跳过一次</button>` : ''}
        ${t.status !== 'done' ? `<button class="btn btn-sm" data-act="task.estimate" data-id="${t.id}" title="让模型看一眼，估要多久、拆成几步">⏱ 估时/拆步</button>` : ''}
        ${t.status === 'todo' ? `<button class="btn btn-sm" data-act="task.start" data-id="${t.id}">开始</button>` : ''}
        ${t.status === 'doing' ? `<button class="btn btn-sm" data-act="task.pause" data-id="${t.id}">暂停</button>` : ''}
        <div class="spacer"></div>
        <button class="icon-btn" data-act="task.del" data-id="${t.id}" title="删除任务" aria-label="删除任务">✕</button>
      </div>
    </div>`;
  },

  /* v5.89：只把下一段卡片插到网格末尾，不重绘整页（滚动位置、展开状态都不丢） */
  loadMore() {
    const list = this._listCache || [];
    const grid = document.querySelector('.task-grid');
    if (!grid) { App.render(); return; }
    const cur = grid.querySelectorAll('.task-card').length;
    const step = this.pageSize(list.length);
    const next = list.slice(cur, cur + step);
    if (!next.length) return;
    grid.insertAdjacentHTML('beforeend', next.map(t => this.cardHtml(t)).join(''));
    this._limit = cur + next.length;
    const box = document.querySelector('#taskMore');
    if (box) {
      if (this._limit >= list.length) box.remove();
      else box.innerHTML = `<span class="small muted">已显示 ${this._limit} / ${list.length} 条</span><button class="btn" data-act="task.more">继续显示（还有 ${list.length - this._limit} 条）</button>`;
    }
    if (this._manual) this.bindManualDrag();
  },

  /* 手动排序的拖拽绑定：后加的卡片也能拖（重复调用不会重复绑） */
  bindManualDrag() {
    const cards = [...document.querySelectorAll('.task-card')];
    let dragId = null;
    const clearMarks = () => document.querySelectorAll('.task-card.over-top,.task-card.over-bot')
      .forEach(x => x.classList.remove('over-top', 'over-bot'));
    cards.forEach(c => {
      if (c.dataset.dragBound === '1') return;
      c.dataset.dragBound = '1';
      c.addEventListener('dragstart', e => {
        dragId = c.dataset.id;
        c.classList.add('dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); } catch (_) { }
      });
      c.addEventListener('dragend', () => { c.classList.remove('dragging'); clearMarks(); dragId = null; });
      c.addEventListener('dragover', e => {
        if (!dragId || c.dataset.id === dragId) return;
        e.preventDefault();
        const r = c.getBoundingClientRect();
        const below = e.clientY > r.top + r.height / 2;
        c.classList.toggle('over-bot', below);
        c.classList.toggle('over-top', !below);
      });
      c.addEventListener('dragleave', () => c.classList.remove('over-top', 'over-bot'));
      c.addEventListener('drop', e => {
        e.preventDefault();
        if (!dragId || dragId === c.dataset.id) { clearMarks(); return; }
        const r = c.getBoundingClientRect();
        const below = e.clientY > r.top + r.height / 2;
        const ids = [...document.querySelectorAll('.task-card')].map(x => x.dataset.id);
        ids.splice(ids.indexOf(dragId), 1);
        ids.splice(ids.indexOf(c.dataset.id) + (below ? 1 : 0), 0, dragId);
        ids.forEach((id, i) => {
          const t = DB.state.tasks.find(x => x.id === id);
          if (t) t.order = (i + 1) * 10;
        });
        DB.commit();
        clearMarks();
        dragId = null;
        App.render();
        U.toast('顺序已记住', 'ok');
      });
    });
  },

  /* 四象限：按「重要（优先级高）× 紧急（逾期或 2 天内）」自动落位。
     只看没做完的；每格最多列 30 条，点一条直接改。 */
  matrixHtml(list, iso) {
    const buckets = { iu: [], in: [], nu: [], nn: [] };
    const isUrgent = t => !!t.due && U.diffDays(t.due, iso) <= 2;
    list.filter(t => t.status !== 'done').forEach(t => {
      const imp = Number(t.priority ?? 1) === 0;
      const urg = isUrgent(t);
      (imp ? (urg ? buckets.iu : buckets.in) : (urg ? buckets.nu : buckets.nn)).push(t);
    });
    const cell = (key, title, sub, cls) => `<div class="quad ${cls}">
        <div class="quad-h"><b>${title}</b><span>${sub}</span><em>${buckets[key].length}</em></div>
        <div class="quad-b">${buckets[key].slice(0, 30).map(t => {
      const dd = t.due ? U.diffDays(t.due, iso) : null;
      return `<button type="button" class="quad-i" data-act="task.edit" data-id="${t.id}" title="${U.esc(t.title)}">
            <span class="quad-t">${U.esc(t.title)}</span>
            ${dd === null ? '' : `<span class="quad-d ${dd < 0 ? 'od' : ''}">${dd < 0 ? '逾期 ' + (-dd) + ' 天' : U.fmtShort(t.due)}</span>`}
          </button>`;
    }).join('') || '<div class="small muted" style="padding:6px 2px">空的</div>'}</div>
      </div>`;
    return `<div class="quad-grid">
      ${cell('iu', '重要 · 紧急', '马上做', 'q1')}
      ${cell('in', '重要 · 不紧急', '排进日程', 'q2')}
      ${cell('nu', '紧急 · 不重要', '能推就推', 'q3')}
      ${cell('nn', '不紧急 · 不重要', '有空再看', 'q4')}
    </div>
    <div class="small muted" style="margin-top:8px">判定规则：「重要」= 优先级高，「紧急」= 已逾期或 2 天内到期。改优先级或截止日，卡片会自动挪格。</div>`;
  },

  /* 看板：把「待做 / 进行中 / 已完成」摊开，拖一张卡就改状态。
     只按搜索、课程、优先级筛；状态由列决定，避免筛选把某一列整列抽空。 */
  boardHtml(pri, iso) {
    const q = (this._q || '').trim().toLowerCase();
    let all = DB.state.tasks.slice();
    if (q) all = all.filter(t => (t.title || '').toLowerCase().includes(q) || (t.course || '').toLowerCase().includes(q) || (t.desc || '').toLowerCase().includes(q) || (t.steps || []).some(s => String(s.t || '').toLowerCase().includes(q)));
    if (this._course) all = all.filter(t => (t.course || '通用') === this._course);
    if (this._pri !== '') all = all.filter(t => String(t.priority ?? 1) === this._pri);
    const rank = (a, b) => {
      if ((a.status === 'done') !== (b.status === 'done')) return a.status === 'done' ? 1 : -1;
      const da = (a.due || '9999-12-31') + ' ' + (a.dueTime || '23:59');
      const db = (b.due || '9999-12-31') + ' ' + (b.dueTime || '23:59');
      if (da !== db) return da < db ? -1 : 1;
      return (a.priority ?? 1) - (b.priority ?? 1);
    };
    all.sort(rank);
    const groups = { todo: [], doing: [], done: [] };
    all.forEach(t => { (groups[t.status === 'done' ? 'done' : t.status === 'doing' ? 'doing' : 'todo'] || groups.todo).push(t); });
    const left = groups.todo.concat(groups.doing).reduce((n, t) => n + Math.max(0, (Number(t.est) || 0) - (Number(t.spent) || 0)), 0);
    const card = (t) => {
      const p = pri[t.priority] || pri[1];
      const od = t.due && t.status !== 'done' && t.due < iso;
      const dd = t.due ? U.diffDays(t.due, iso) : null;
      const dueTxt = !t.due ? '未设截止' : od ? `逾期 ${-dd} 天` : dd === 0 ? '今天截止' : dd === 1 ? '明天截止' : U.fmtShort(t.due) + ' 截止';
      const dueCls = !t.due || t.status === 'done' ? '' : od ? 'danger' : dd === 0 ? 'warn' : dd === 1 ? 'accent' : '';
      const stepN = (t.steps || []).length, stepDone = (t.steps || []).filter(s => s.done).length;
      const doing = t.status === 'doing';
      return `<div class="kb-card ${t.status === 'done' ? 'is-done' : ''}" data-id="${t.id}" draggable="true" title="拖到别的列改状态；点标题改任务">
        <div class="kb-card-top">
          <button type="button" class="chk ${t.status === 'done' ? 'on' : ''}" data-act="task.done" data-id="${t.id}" aria-label="${t.status === 'done' ? '标记任务为未完成' : '标记任务完成'}">✓</button>
          <b data-act="task.edit" data-id="${t.id}">${U.esc(t.title)}</b>
          <button class="icon-btn" data-act="task.focus" data-id="${t.id}" title="专注这一件" aria-label="专注这一件">▶</button>
        </div>
        <div class="kb-meta">
          <span class="tag course-tag" style="--cc:${U.courseColor(t.course || '通用')}">${U.esc(t.course || '通用')}</span>
          <span class="tag ${p[1]}">${p[0]}优先</span>
          <span class="tag ${dueCls}">${dueTxt}</span>
          <span class="tag">${U.fmtDur(t.est)}</span>
          ${Number(t.spent) > 0 ? `<span class="tag accent">已用 ${U.fmtDur(t.spent)}</span>` : ''}
          ${stepN ? `<span class="tag">${stepDone}/${stepN} 步</span>` : ''}
        </div>
        ${t.status !== 'done' ? `<div class="kb-card-foot">
          ${doing ? `<button class="btn btn-sm" data-act="task.pause" data-id="${t.id}">暂停</button>` : `<button class="btn btn-sm btn-primary" data-act="task.start" data-id="${t.id}">开始</button>`}
          <span class="small muted">${doing ? '进行中' : '待做'}</span>
          <span class="spacer"></span>
          <button class="icon-btn" data-act="task.edit" data-id="${t.id}" title="编辑" aria-label="编辑">✎</button>
        </div>` : `<div class="kb-card-foot"><span class="small muted">已完成 ${t.doneAt ? U.fmtShort(t.doneAt) : ''}</span><span class="spacer"></span><button class="btn btn-sm" data-act="task.again" data-id="${t.id}">再来一次</button></div>`}
      </div>`;
    };
    const col = (key, label, hint) => {
      const arr = groups[key];
      /* v5.89：看板列也限量 —— 待做 / 进行中最多 60 张，免得几百条任务时一屏塞满 DOM */
      const shown = key === 'done' ? arr.slice(0, 12) : arr.slice(0, 60);
      return `<section class="kb-col" data-kb-status="${key}">
        <div class="kb-col-head"><div><b>${label}</b><span>${hint}</span></div><em>${arr.length}</em></div>
        <div class="kb-drop">${shown.length ? shown.map(card).join('') : `<div class="kb-empty">${key === 'done' ? '还没有完成的任务' : key === 'doing' ? '把一张卡拖进来，或点「开始」' : '<button class="btn btn-sm" data-act="task.new">＋ 新建一个任务</button>'}</div>`}</div>
        ${key === 'done' && arr.length > shown.length ? `<div class="small muted kb-more">还有 ${arr.length - shown.length} 个已完成，切回清单看全部</div>` : ''}
        ${key !== 'done' && arr.length > shown.length ? `<div class="small muted kb-more">还有 ${arr.length - shown.length} 个没画出来（看板每列最多 60 张）<button class="btn btn-sm" data-act="task.toList" style="margin-left:6px">去清单看全部</button></div>` : ''}
      </section>`;
    };
    return `<div class="kb-wrap">
      <div class="kb-sum"><span>剩 ${U.fmtDur(left)} 没做</span><span>·</span><span>${groups.todo.length} 待做 · ${groups.doing.length} 进行中 · ${groups.done.length} 已完成</span><span class="spacer"></span><span class="small muted">拖卡片改状态，顺序会记住</span></div>
      <div class="kb-board">${col('todo', '待做', '拖到进行中就开始')}${col('doing', '进行中', '一次只做一件')}${col('done', '已完成', '最近的 12 个')}</div>
    </div>`;
  },

  mount() {
    if (this._layout === 'board') this.mountBoard();
    const q = U.$('#taskQ');
    if (q) {
      q.oninput = () => {
        clearTimeout(this._qt);
        this._qt = setTimeout(() => {
          this._q = q.value;
          this._limit = 0;
          App.renderSoft();
          const again = U.$('#taskQ');
          if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
        }, 220);
      };
      q.onkeydown = e => { if (e.key === 'Escape') { q.value = ''; this._q = ''; this._limit = 0; App.renderSoft(); } };
    }
    const cs = U.$('#taskCourse');
    if (cs) cs.onchange = () => { this._course = cs.value; this._limit = 0; App.renderSoft(); };
    const ps = U.$('#taskPri');
    if (ps) ps.onchange = () => { this._pri = ps.value; this._limit = 0; App.renderSoft(); };
    /* v5.89：大列表滚到底自动续载（还有「继续显示」按钮兜底；手动排序时不自动加卡） */
    if (this._layout === 'list' && !this._manual) {
      const more = U.$('#taskMore');
      if (more && typeof IntersectionObserver !== 'undefined') {
        if (this._moreObs) { try { this._moreObs.disconnect(); } catch (_) { } }
        this._moreObs = new IntersectionObserver((ents) => {
          if ((ents || []).some(e => e.isIntersecting)) ViewStudy.actions['task.more']();
        }, { rootMargin: '320px 0px', threshold: 0 });
        this._moreObs.observe(more);
      }
    }

    /* 手动排序：拖卡片换位置，顺序直接写进数据 */
    if (this._manual) this.bindManualDrag();
  },

  mountBoard() {
    let dragId = '';
    const clear = () => U.$$('.kb-col.over,.kb-card.dragging').forEach(x => x.classList.remove('over', 'dragging'));
    U.$$('.kb-card').forEach(card => {
      card.addEventListener('dragstart', e => {
        dragId = card.dataset.id;
        card.classList.add('dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); } catch (_) { }
      });
      card.addEventListener('dragend', () => { clear(); dragId = ''; });
    });
    U.$$('.kb-col').forEach(col => {
      col.addEventListener('dragover', e => { if (dragId) { e.preventDefault(); col.classList.add('over'); } });
      col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', e => {
        e.preventDefault();
        const status = col.dataset.kbStatus;
        const t = DB.state.tasks.find(x => x.id === dragId);
        clear();
        if (!t || !status || t.status === status) return;
        if (status === 'done') {
          /* 走原来的完成动作：重复任务、回顾任务、自动块清理都不会漏 */
          ViewStudy.actions['task.done']({ dataset: { id: t.id } });
          return;
        }
        DB.updateTask(t.id, { status: status, doneAt: '' });
        DB.commit();
        App.render();
        U.toast(status === 'doing' ? `「${t.title}」开始做` : `「${t.title}」放回待做`, 'ok');
      });
    });
  },

  openForm(id, pre) {
    const t = id ? DB.state.tasks.find(x => x.id === id) : null;
    const pri = t ? (t.priority ?? 1) : (pre && pre.priority != null ? Number(pre.priority) : 1);
    const pref = t ? (t.prefer || '') : (pre && pre.prefer ? pre.prefer : '');
    const rep = t ? (t.repeat || '') : (pre && pre.repeat ? pre.repeat : '');
    const dtime = t ? (t.dueTime || '') : (pre && pre.dueTime ? pre.dueTime : '');
    const remind = t ? Number(t.remindBefore || 0) : (pre && pre.remindBefore != null ? Number(pre.remindBefore) : 0);
    const courses = [...new Set(DB.state.tasks.map(x => x.course).filter(Boolean))];
    const ctpl = DB.templateList ? DB.templateList('tasks') : [];
    const wouldCycle = (selfId, targetId) => {
      let cur = targetId, n = 0;
      while (cur && n++ < 50) {
        if (cur === selfId) return true;
        const x = DB.state.tasks.find(y => y.id === cur);
        cur = x ? x.after : '';
      }
      return false;
    };
    const afterCand = DB.state.tasks.filter(x => x.status !== 'done' && (!t || (x.id !== t.id && x.after !== t.id)));
    if (t && t.after) {
      const cur = DB.state.tasks.find(x => x.id === t.after);
      if (cur && afterCand.indexOf(cur) < 0) afterCand.push(cur);
    }
    /* 同类任务历史用时：完成得越多，估时参考越准 */
    const estRef = (course) => {
      const done = DB.state.tasks.filter(x => x.status === 'done' && (!t || x.id !== t.id));
      const same = course ? done.filter(x => (x.course || '通用') === course) : [];
      const use = same.length >= 2 ? same : done;
      const vals = use.map(x => Number(x.spent) > 0 ? Number(x.spent) : Number(x.est)).filter(v => v > 0);
      if (vals.length < 2) return null;
      return { avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length), n: vals.length, course: same.length >= 2 ? course : '全部' };
    };
    U.modal({
      title: t ? '编辑任务' : '新建任务',
      body: `
        ${!t ? `<div class="tpl-row">
          <span class="small muted">常用模板：</span>
          ${[['写论文', 180, '定框架\n写初稿\n通读改一遍'], ['做作业', 60, '读题\n做完\n核对答案'], ['读文献', 90, '粗读摘要\n精读方法\n记 3 条笔记'], ['实验报告', 120, '整理数据\n画图\n写讨论'], ['准备汇报', 90, '列提纲\n做 5 页\n试讲一遍']]
            .map(([n, m, s]) => `<button type="button" class="chip" data-tpl="${n}" data-min="${m}" data-steps="${U.esc(s)}">${n}</button>`).join('')}
        </div>` : ''}
        ${ctpl.length ? `<div class="tpl-row">
          <span class="small muted">我的模板：</span>
          ${ctpl.map(x => `<button type="button" class="chip" data-ctpl="${x.id}" title="点一下填入：${U.esc(x.title || x.name)}">${U.esc(x.name)}</button>`).join('')}
        </div>` : ''}
        <label class="field"><span>任务内容</span>
          <input type="text" id="tTitle" value="${U.esc(t ? t.title : (pre && pre.title ? pre.title : ''))}" placeholder="例如：完成第 3 章课后习题 1–12" autofocus></label>
        <div class="field-row">
          <label class="field"><span>课程 / 科目</span>
            <input type="text" id="tCourse" value="${U.esc(t ? t.course : (pre && pre.course ? pre.course : ''))}" list="courseList" placeholder="例如：数据结构">
            <datalist id="courseList">${courses.map(c => `<option value="${U.esc(c)}">`).join('')}</datalist></label>
          <label class="field"><span>预计时长（分钟）</span>
            <input type="number" id="tEst" min="10" step="5" value="${U.esc(t ? t.est : (pre && pre.est ? pre.est : 60))}">
            <em class="small muted" id="estHint" style="display:block;margin-top:4px;font-style:normal"></em></label>
        </div>
        <div class="field-row">
          <label class="field"><span>截止日期（可选）</span>
            <input type="date" id="tDue" value="${U.esc(pre && pre.due ? pre.due : (t && t.due ? t.due : ''))}"></label>
          <label class="field"><span>优先级</span>
            <select id="tPri">
              <option value="0" ${pri === 0 ? 'selected' : ''}>高</option>
              <option value="1" ${pri === 1 ? 'selected' : ''}>中</option>
              <option value="2" ${pri === 2 ? 'selected' : ''}>低</option>
            </select></label>
        </div>
        <label class="field"><span>截止时间（可选）</span>
          <input type="time" id="tDueTime" value="${U.esc(dtime)}">
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">只填日期就算当天结束前；要卡到 23:59、下午 5 点这种具体时刻，就在这里补上。排期和清单会一起带上。</em></label>
        <label class="field"><span>截止前提醒（可选）</span>
          <select id="tDueRemind">
            <option value="0" ${remind === 0 ? 'selected' : ''}>不提醒</option>
            <option value="10" ${remind === 10 ? 'selected' : ''}>提前 10 分钟</option>
            <option value="15" ${remind === 15 ? 'selected' : ''}>提前 15 分钟</option>
            <option value="30" ${remind === 30 ? 'selected' : ''}>提前 30 分钟</option>
            <option value="60" ${remind === 60 ? 'selected' : ''}>提前 1 小时</option>
            <option value="120" ${remind === 120 ? 'selected' : ''}>提前 2 小时</option>
            <option value="1440" ${remind === 1440 ? 'selected' : ''}>提前 1 天</option>
          </select>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">要先把「截止时间」填上才会响；到点弹窗 + 提示音，和日程提醒分开算。</em></label>
        <label class="field"><span>相关链接（可选）</span>
          <textarea id="tLinks" rows="2" placeholder="一行一个网址，例如课程平台、资料下载、群公告">${U.esc(t && t.links && t.links.length ? t.links.join('\n') : '')}</textarea>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">只存网址，不占空间；卡片上显示成 🔗，点一下用浏览器打开。最多 6 条。</em></label>
        <label class="field" id="tFilesField"><span>附件（可选）</span>
          <input type="file" id="tFiles" multiple>
          <div id="tFilesSum" class="t-files-sum" role="status" aria-live="polite"></div>
          <div id="tFilesList" class="t-files"></div>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">课件、实验数据、老师发的模板都能挂上来，单个不超过 20 MB；也可以直接把文件拖到这张弹窗里。文件存在本机浏览器存储里，不上传、也不进导出的备份 json；换电脑前请自己把原文件拷走。</em></label>
        <label class="field"><span>最早开始（可选）</span>
          <input type="date" id="tStart" value="${U.esc(t && t.start ? t.start : (pre && pre.start ? pre.start : ''))}">
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">没到这一天，自动排期不会把它排进日历。比如下周才发资料的作业，可以先填下周一开始。</em></label>
        <label class="field"><span>尽量安排在（可选）</span>
          <select id="tPrefer">
            <option value="" ${!pref ? 'selected' : ''}>哪段都行</option>
            <option value="morning" ${pref === 'morning' ? 'selected' : ''}>上午（先排上午的空档）</option>
            <option value="afternoon" ${pref === 'afternoon' ? 'selected' : ''}>下午（先排下午的空档）</option>
            <option value="evening" ${pref === 'evening' ? 'selected' : ''}>晚上（先排晚上的空档）</option>
          </select>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">只是「优先挑这段时间」，不是硬限制；这段时间排不下时，仍会退到别的空档，不会因为偏好把任务卡死。</em></label>
        <label class="field"><span>前置任务（可选）</span>
          <select id="tAfter">
            <option value="">不设置，自己独立排</option>
            ${afterCand.map(x => `<option value="${x.id}" ${t && t.after === x.id ? 'selected' : ''}>${U.esc(x.title)}${x.status === 'done' ? '（已完成）' : ''}</option>`).join('')}
          </select>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">选一条前置任务：它没打勾之前，这条不会被自动排进日历，避免顺序做反。前置任务完成后会自动接上。</em></label>
        <label class="field"><span>重复（可选）</span>
          <select id="tRepeat">
            <option value="">不重复</option>
            <option value="daily" ${rep === 'daily' ? 'selected' : ''}>每天一次（背单词、练习）</option>
            <option value="weekdays" ${rep === 'weekdays' ? 'selected' : ''}>每个工作日（周一到周五）</option>
            <option value="weekly" ${rep === 'weekly' ? 'selected' : ''}>每周一次（交作业、周报）</option>
            <option value="biweekly" ${rep === 'biweekly' ? 'selected' : ''}>每两周一次</option>
            <option value="monthly" ${rep === 'monthly' ? 'selected' : ''}>每月一次（月报、房租）</option>
          </select>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">完成这条后，会自动生成下一条，截止日按周期往后推；不想继续了就把这里改回「不重复」。</em></label>
        <label class="field"><span>重复到哪天（可选）</span>
          <input type="date" id="tRepeatUntil" value="${U.esc(t && t.repeatUntil ? t.repeatUntil : '')}">
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">比如「交作业到 1 月 10 日」。到这天为止，最后一次做完就不再生成下一条；不填就一直重复。</em></label>
        <label class="field"><span>单独提醒我（可选）</span>
          <input type="datetime-local" id="tRemind" value="${U.esc(t && t.remindAt ? String(t.remindAt).replace(' ', 'T') : '')}">
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">到点会弹提醒 + 响一声，和日程提醒各管各的；留空就是不提醒。</em></label>
        <label class="field"><span>拆成小步骤（每行一步，可选）</span>
          <textarea id="tSteps" rows="4" placeholder="读 1-3 题&#10;写完实验报告&#10;核对答案">${U.esc(t ? (t.steps || []).map(s => s.t).join('\n') : (pre && pre.steps ? pre.steps.join('\n') : ''))}</textarea></label>
        <label class="field"><span>任务要求 / 备注（可选）</span>
          <textarea id="tDesc" rows="3" placeholder="把老师的要求、提交格式、参考链接粘在这里，做的时候点「📄 要求」就能看">${U.esc(t ? (t.desc || '') : (pre && pre.desc ? pre.desc : ''))}</textarea></label>`,
      footer: `<button class="btn" id="tTpl" title="把当前填写的内容存成常用模板，下次新建点一下就能填">存成模板</button><button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="tSave">保存</button>`,
      onMount(el, close) {
        const hint = U.$('#estHint', el);
        const refreshEst = () => {
          if (!hint) return;
          const course = U.$('#tCourse', el).value.trim();
          const r = estRef(course);
          if (!r) {
            hint.textContent = '完成几条同类任务后，这里会按你的实际用时给参考';
            return;
          }
          hint.innerHTML = `参考：${U.esc(r.course === '全部' ? '已完成任务' : r.course + '课')} ${r.n} 条，平均 ${U.fmtDur(r.avg)}　`;
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'chip'; b.style.cssText = 'padding:1px 8px;font-size:11.5px';
          b.textContent = '用 ' + r.avg + ' 分钟';
          b.onclick = () => { U.$('#tEst', el).value = r.avg; U.toast('已按历史平均填成 ' + U.fmtDur(r.avg), 'ok'); };
          hint.appendChild(b);
        };
        if (U.$('#tCourse', el)) U.$('#tCourse', el).addEventListener('input', refreshEst);
        refreshEst();
        /* 附件：已有的先渲染成可删的标签；新选/新拖的文件等点「保存」才真正落库 */
        let keptMeta = (t && Array.isArray(t.attachments)) ? t.attachments.slice() : [];
        let pickedFiles = [];
        const filesList = U.$('#tFilesList', el);
        const filesSum = U.$('#tFilesSum', el);
        const filesField = U.$('#tFilesField', el);
        const fileInput = U.$('#tFiles', el);
        const renderAttached = () => {
          if (!filesList) return;
          const chips = keptMeta.map(a => `<span class="t-file" title="${U.esc(a.name || '')}">${Attach.icon(a.name)} <b>${U.esc(a.name || '未命名')}</b> <em>${Attach.human(a.size)}</em><button type="button" class="icon-btn" data-file-del="${U.esc(a.id)}" title="移除这个附件" aria-label="移除这个附件">✕</button></span>`);
          pickedFiles.forEach((f, i) => {
            chips.push(`<span class="t-file pending" title="${U.esc(f.name)}（还没保存）">${Attach.icon(f.name)} <b>${U.esc(f.name)}</b> <em>${Attach.human(f.size)}</em><button type="button" class="icon-btn" data-file-drop="${i}" title="不挂这个文件了" aria-label="不挂这个文件了">✕</button></span>`);
          });
          filesList.innerHTML = chips.join('');
          filesList.querySelectorAll('[data-file-del]').forEach(b => {
            b.onclick = () => { keptMeta = keptMeta.filter(x => x.id !== b.dataset.fileDel); renderAttached(); };
          });
          filesList.querySelectorAll('[data-file-drop]').forEach(b => {
            b.onclick = () => { pickedFiles.splice(Number(b.dataset.fileDrop), 1); renderAttached(); };
          });
          if (filesSum) {
            const n = keptMeta.length + pickedFiles.length;
            filesSum.textContent = n
              ? `共 ${n} 个 · ${Attach.human(Attach.sumSize(keptMeta) + Attach.sumSize(pickedFiles))}${pickedFiles.length ? '，新选的还没保存' : ''}`
              : '还没挂文件';
          }
        };
        const addPicked = (list) => {
          const incoming = Array.from(list || []);
          if (!incoming.length) return;
          const big = incoming.filter(f => Number(f.size) > Attach.MAX_FILE);
          if (big.length) U.toast(`「${big[0].name}」超过 ${Attach.human(Attach.MAX_FILE)}，存不进来`, 'err', 5000);
          const before = pickedFiles.length;
          pickedFiles = Attach.merge(pickedFiles.filter(f => Number(f.size) <= Attach.MAX_FILE), incoming.filter(f => Number(f.size) <= Attach.MAX_FILE));
          renderAttached();
          const added = pickedFiles.length - before;
          if (added > 0) U.toast(`加进来 ${added} 个文件，点「保存」才会真正存进来`, 'ok');
          else if (!big.length) U.toast('这些文件已经加过了', 'ok');
        };
        renderAttached();
        if (fileInput) {
          fileInput.onchange = () => {
            addPicked(fileInput.files);
            try { fileInput.value = ''; } catch (_) { }
          };
        }
        /* 直接拖文件到弹窗里也能加（省掉系统对话框） */
        if (filesField) {
          const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
          ['dragenter', 'dragover'].forEach(ev => filesField.addEventListener(ev, e => {
            stop(e); filesField.classList.add('drop-on');
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
          }));
          ['dragleave', 'dragend'].forEach(ev => filesField.addEventListener(ev, e => {
            stop(e); filesField.classList.remove('drop-on');
          }));
          filesField.addEventListener('drop', e => {
            stop(e); filesField.classList.remove('drop-on');
            const dt = e.dataTransfer;
            if (dt && dt.files && dt.files.length) addPicked(dt.files);
            else U.toast('拖进来的是文字，不是文件', 'warn');
          });
        }
        el.querySelectorAll('[data-tpl]').forEach(b => {
          b.onclick = () => {
            U.$('#tTitle', el).value = b.dataset.tpl + '：';
            U.$('#tEst', el).value = b.dataset.min;
            const ta = U.$('#tSteps', el);
            if (ta && !ta.value.trim()) ta.value = b.dataset.steps || '';
            U.$('#tTitle', el).focus();
            const ti = U.$('#tTitle', el);
            ti.setSelectionRange(ti.value.length, ti.value.length);
          };
        });
        el.querySelectorAll('[data-ctpl]').forEach(b => {
          b.onclick = () => {
            const tp = DB.templateList('tasks').find(x => x.id === b.dataset.ctpl);
            if (!tp) return;
            U.$('#tTitle', el).value = tp.title || tp.name || '';
            U.$('#tCourse', el).value = tp.course || '';
            U.$('#tEst', el).value = tp.est || 60;
            U.$('#tSteps', el).value = Array.isArray(tp.steps) ? tp.steps.map(s => typeof s === 'string' ? s : s.t).join('\n') : '';
            U.$('#tDesc', el).value = tp.desc || '';
            U.$('#tRepeat', el).value = tp.repeat || '';
            if (U.$('#tRepeatUntil', el)) U.$('#tRepeatUntil', el).value = tp.repeatUntil || '';
            refreshEst();
            U.toast('已填入模板「' + tp.name + '」，改完就能存', 'ok');
          };
        });
        U.$('#tTpl', el).onclick = () => {
          const title = U.$('#tTitle', el).value.trim();
          if (!title) { U.toast('先写任务内容，再存模板', 'warn'); return; }
          const steps = U.$('#tSteps', el).value.split('\n').map(s => s.trim()).filter(Boolean);
          DB.saveTemplate('tasks', {
            name: title.slice(0, 16), title,
            course: U.$('#tCourse', el).value.trim() || '通用',
            est: Math.max(10, Number(U.$('#tEst', el).value) || 60),
            steps, desc: String(U.$('#tDesc', el).value || '').trim().slice(0, 2000),
            repeat: U.$('#tRepeat', el).value || '',
            repeatUntil: U.$('#tRepeat', el).value ? (U.$('#tRepeatUntil', el).value || '') : ''
          });
          U.toast('已存成「我的模板」，下次新建点一下就能填', 'ok');
        };
        U.$('#tSave', el).onclick = async () => {
          const title = U.$('#tTitle', el).value.trim();
          if (!title) { U.toast('任务内容不能为空', 'err'); return; }
          const afterId = U.$('#tAfter', el).value || '';
          if (t && afterId && wouldCycle(t.id, afterId)) {
            U.toast('这两条会互相等待，换个前置任务吧', 'warn', 5000);
            return;
          }
          const stepsRaw = U.$('#tSteps', el).value.split('\n').map(s => s.trim()).filter(Boolean);
          const old = (t && t.steps) || [];
          const steps = stepsRaw.map(s => {
            const f = old.find(o => o.t === s);
            return { t: s, done: f ? f.done : false };
          });
          /* 先把新附件真正存进本机存储，存失败了就不动任务，免得出现「有 meta 没文件」 */
          let attached = keptMeta.slice();
          const picked = pickedFiles.slice();
          if (picked.length) {
            try {
              const st = await Attach.stats();
              let used = st.bytes;
              for (const f of picked) {
                const chk = Attach.checkFile(f, used);
                if (!chk.ok) { U.toast(chk.msg, 'err', 6000); return; }
                used += Number(f.size) || 0;
                attached.push(await Attach.put(f));
              }
            } catch (e) {
              U.toast('附件没存上：' + (e && e.message ? e.message : '浏览器存储不可用'), 'err', 6000);
              return;
            }
          }
          const data = {
            title,
            course: U.$('#tCourse', el).value.trim() || '通用',
            est: Math.max(10, Number(U.$('#tEst', el).value) || 60),
            due: U.$('#tDue', el).value,
            dueTime: U.$('#tDue', el).value ? (U.$('#tDueTime', el).value || '') : '',
            remindBefore: U.$('#tDue', el).value && U.$('#tDueTime', el).value ? (Number(U.$('#tDueRemind', el).value) || 0) : 0,
            prefer: U.$('#tPrefer', el).value || '',
            start: U.$('#tStart', el).value || '',
            after: afterId,
            priority: Number(U.$('#tPri', el).value),
            repeat: U.$('#tRepeat', el).value || '',
            repeatUntil: U.$('#tRepeat', el).value ? (U.$('#tRepeatUntil', el).value || '') : '',
            remindAt: (U.$('#tRemind', el).value || '').replace('T', ' '),
            desc: String(U.$('#tDesc', el).value || '').trim().slice(0, 2000),
            links: U.$('#tLinks', el).value.split('\n').map(s => s.trim()).filter(s => /^https?:\/\//i.test(s)).slice(0, 6),
            attachments: attached,
            steps
          };
          if (t) DB.updateTask(t.id, data); else DB.addTask(data);
          close(); App.render();
          U.toast(t ? '已保存' : '任务已创建', 'ok');
        };
      }
    });
  },

  actions: {
    'task.layout': () => {
      const order = ['list', 'board', 'matrix'];
      const i = order.indexOf(ViewStudy._layout);
      ViewStudy._layout = order[(i + 1) % order.length];
      App.render();
      const nm = { list: '清单', board: '看板', matrix: '四象限' }[ViewStudy._layout];
      if (nm) U.toast('换成「' + nm + '」视图', 'ok');
    },
    'task.new': () => ViewStudy.openForm(null),
    'task.paste': () => {
      U.modal({
        title: '批量粘贴任务',
        wide: true,
        body: `<p class="small muted" style="line-height:1.8">一行一条，序号和项目符号会自动去掉；写「约 90 分钟」「1.5 小时」就按这个估时，没写就先用 60 分钟，之后再单个调。</p>
          <p class="small muted" style="line-height:1.8;margin:-4px 0 6px">写「12月15日」「明天」「下周一」会自动设截止日；写「每周」「每两周」「每月」会自动标成重复任务，「每周五交周报」还会把截止日对到最近的周五；开头写「【数据结构】」会归到那门课；带「重要 / 急」标高优先，「不急」标低优先。</p>
          <textarea id="tpText" rows="9" style="width:100%;margin-top:8px;border:1px solid var(--line);border-radius:12px;padding:12px 14px;line-height:1.9;background:var(--panel-2);resize:vertical" placeholder="写文献综述 约 90 分钟&#10;背 Unit 5 单词&#10;看线性代数第 3 章"></textarea>`,
        footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="tpGo">加进任务表</button>`,
        onMount(el, close) {
          const ta = U.$('#tpText', el);
          ta.focus();
          const go = () => {
            const raw = String(ta.value || '').split(/\r?\n/);
            const today = U.todayISO();
            const pad = x => String(x).padStart(2, '0');
            const isoOf = (y, m, d) => {
              const dt = new Date(y, m - 1, d);
              if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
              return y + '-' + pad(m) + '-' + pad(d);
            };
            /* 从一句话里抠出重复周期：每两周 / 每月 / 每周五 */
            const takeRepeat = (str) => {
              let m = str.match(/每\s*个?\s*工作日|工作日\s*每天/);
              if (m) return { repeat: 'weekdays', text: (str.slice(0, m.index) + ' ' + str.slice(m.index + m[0].length)).trim(), due: '' };
              m = str.match(/每\s*天|每日/);
              if (m) return { repeat: 'daily', text: (str.slice(0, m.index) + ' ' + str.slice(m.index + m[0].length)).trim(), due: '' };
              m = str.match(/每\s*(?:两|2)\s*(?:周|星期)\s*(?:一次|都|重复)?/);
              if (m) return { repeat: 'biweekly', text: (str.slice(0, m.index) + ' ' + str.slice(m.index + m[0].length)).trim(), due: '' };
              m = str.match(/每\s*个?\s*月\s*(?:一次|都|重复)?/);
              if (m) return { repeat: 'monthly', text: (str.slice(0, m.index) + ' ' + str.slice(m.index + m[0].length)).trim(), due: '' };
              m = str.match(/每\s*(?:周|星期)\s*(?:一次|都|重复)?\s*([一二三四五六日天])?/);
              if (m) {
                let due = '';
                if (m[1]) {
                  const target = '一二三四五六日'.indexOf(m[1] === '天' ? '日' : m[1]);
                  const cur = (U.fromISO(today).getDay() + 6) % 7;
                  const delta = (target - cur + 7) % 7;
                  due = U.addDays(today, delta);
                }
                return { repeat: 'weekly', text: (str.slice(0, m.index) + ' ' + str.slice(m.index + m[0].length)).trim(), due };
              }
              return { repeat: '', text: str, due: '' };
            };
            /* 从一句话里抠出截止日：2026-12-15 / 12月15日 / 12/15 / 明天 / 周五 / 下周一 */
            const takeDue = (str) => {
              let m = str.match(/(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/);
              let due = '';
              if (m) {
                due = isoOf(Number(m[1]), Number(m[2]), Number(m[3]));
              } else {
                m = str.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
                if (m) {
                  const y = Number(today.slice(0, 4));
                  due = isoOf(y, Number(m[1]), Number(m[2]));
                  if (!due) due = isoOf(y + 1, Number(m[1]), Number(m[2]));
                  if (due && due < today) due = isoOf(y + 1, Number(m[1]), Number(m[2]));
                } else {
                  m = str.match(/(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/);
                  if (m) {
                    const y = Number(today.slice(0, 4));
                    due = isoOf(y, Number(m[1]), Number(m[2])) || isoOf(y + 1, Number(m[1]), Number(m[2]));
                    if (due && due < today) due = isoOf(y + 1, Number(m[1]), Number(m[2]));
                  }
                }
              }
              if (!due) {
                m = str.match(/(大后天|后天|明天|今天)/);
                if (m) due = U.addDays(today, { '今天': 0, '明天': 1, '后天': 2, '大后天': 3 }[m[1]]);
              }
              if (!due) {
                m = str.match(/(下)?\s*(?:周|星期)([一二三四五六日天])/);
                if (m) {
                  const target = '一二三四五六日'.indexOf(m[2] === '天' ? '日' : m[2]);
                  const cur = (U.fromISO(today).getDay() + 6) % 7;
                  let delta = (target - cur + 7) % 7;
                  if (m[1]) delta += 7;
                  due = U.addDays(today, delta);
                }
              }
              if (!m) return { due: '', text: str };
              let end = m.index + m[0].length;
              const tail = str.slice(end);
              const mt = tail.match(/^(截止|之前|以前|前)/);
              if (mt) end += mt[0].length;
              return { due, text: (str.slice(0, m.index) + ' ' + str.slice(end)).trim() };
            };
            let n = 0, nDue = 0;
            raw.forEach(line => {
              let s = line.replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, '').trim();
              if (!s || s.length < 2) return;
              let course = '未分类';
              const cm = s.match(/^[【\[]\s*([^】\]]{1,12})\s*[】\]]\s*/);
              if (cm) { course = cm[1].trim(); s = s.slice(cm[0].length).trim(); }
              let est = 60;
              const mh = s.match(/(\d+(?:\.\d+)?)\s*(?:个?小时|hr|h)(?![a-z])/i);
              const mm = s.match(/(\d+(?:\.\d+)?)\s*(?:分钟|min|m)(?![a-z])/i);
              if (mh) est = Math.round(Number(mh[1]) * 60);
              else if (mm) est = Math.round(Number(mm[1]));
              const hit = mh || mm;
              if (hit) s = s.replace(hit[0], '').replace(/约\s*$/, '').replace(/[（(]\s*[)）]/g, '').trim();
              const rt = takeRepeat(s);
              s = rt.text;
              const dt = takeDue(s);
              s = dt.text.replace(/\s*约\s*$/g, '').trim();
              const due = dt.due || rt.due || '';
              if (dt.due) nDue++;
              let priority = 1;
              if (/(重要|急|尽快|优先|ddl|deadline)/i.test(s)) priority = 0;
              else if (/(不急|有空|闲时|低优先)/.test(s)) priority = 2;
              if (priority === 0) s = s.replace(/^(重要|紧急|急)\s*[：:]\s*/, '');
              s = s.replace(/[，,、；;：:\s]+$/g, '').replace(/^[，,、；;：:\s]+/g, '').trim();
              if (s.length < 2) return;
              DB.addTask({ title: s.slice(0, 60), est: Math.max(5, Math.min(600, est)), course, priority, due, repeat: rt.repeat || '' });
              n++;
            });
            if (!n) { U.toast('没认出任务，检查一下是不是一行一条', 'warn'); return; }
            try { Engine.replan({ quiet: true }); } catch (_) { }
            close();
            App.render();
            U.toast('加进 ' + n + ' 条任务' + (nDue ? '，认出 ' + nDue + ' 个截止日' : '') + '，已经按空闲时间重排', 'ok');
          };
          U.$('#tpGo', el).onclick = go;
          ta.addEventListener('keydown', e => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } });
        }
      });
    },
    'task.expo': () => {
      const open = DB.state.tasks.filter(t => t.status !== 'done');
      if (!open.length) { U.toast('没有未完成任务，清空了', 'ok'); return; }
      const by = {};
      open.forEach(t => { const c = t.course || '未分类'; (by[c] = by[c] || []).push(t); });
      const lines = ['# 待办清单 · ' + U.todayISO(), '', '共 ' + open.length + ' 件，预计 ' + U.fmtDur(open.reduce((s, t) => s + Number(t.est || 0), 0)), ''];
      Object.keys(by).forEach(c => {
        lines.push('## ' + c);
        by[c].forEach(t => {
          const pre = t.after ? DB.state.tasks.find(x => x.id === t.after) : null;
          const meta = [
            pre && pre.status !== 'done' ? '等「' + pre.title + '」' : '',
            t.start ? t.start + ' 起' : '',
            t.due ? t.due + (t.dueTime ? ' ' + t.dueTime : '') + ' 截止' : '',
            t.remindBefore && t.dueTime ? '提前 ' + U.fmtDur(t.remindBefore) + '提醒' : '',
            t.repeat ? (t.repeat === 'daily' ? '每天重复' : t.repeat === 'weekdays' ? '工作日重复' : t.repeat === 'weekly' ? '每周重复' : t.repeat === 'biweekly' ? '每两周重复' : '每月重复') : '',
            t.est ? '约 ' + U.fmtDur(t.est) : '',
            (t.steps || []).length ? (t.steps.filter(x => x.done).length + '/' + t.steps.length + ' 步') : ''
          ].filter(Boolean).join(' · ');
          lines.push('- [ ] ' + t.title + (meta ? '（' + meta + '）' : ''));
          if (t.desc) lines.push('  - 要求：' + t.desc.replace(/\s*\n\s*/g, ' / '));
        });
        lines.push('');
      });
      const txt = lines.join('\n');
      const name = '待办清单-' + U.todayISO() + '.md';
      if (window.ZxtDesk && window.ZxtDesk.saveText) {
        window.ZxtDesk.saveText(name, txt, (st, p) => {
          if (st === 'ok') U.toast('清单已存到数据目录的 exports 文件夹', 'ok');
          else U.toast('没存成：' + (p || '未知原因'), 'warn');
        });
      } else {
        U.download(name, txt, 'text/markdown');
        U.toast('清单已下载', 'ok');
      }
    },
    'task.tidy': async () => {
      const cut = U.addDays(U.todayISO(), -30);
      const olds = DB.state.tasks.filter(t => t.status === 'done' && (t.doneAt || t.createdAt || t.due || '') < cut);
      if (!olds.length) { U.toast('没有 30 天前完成的任务', 'ok'); return; }
      const ok = await U.confirmBox('清理旧任务', '把 ' + olds.length + ' 个 30 天前完成的任务从列表里删掉？专注记录和统计不会受影响。', { okText: '删掉', danger: true });
      if (!ok) return;
      olds.forEach(t => DB.deleteTask(t.id));
      U.toast('清掉了 ' + olds.length + ' 个旧任务', 'ok');
      App.render();
    },
    'task.bulkMode': () => { ViewStudy._bulk = !ViewStudy._bulk; ViewStudy._sel = []; App.render(); },
    'task.moreMenu': () => {
      const bar = document.querySelector('.filter-bar'); if (!bar) return;
      const open = bar.classList.toggle('more-open');
      const b = bar.querySelector('.tb-more-toggle');
      if (b) { b.setAttribute('aria-expanded', open ? 'true' : 'false'); b.classList.toggle('btn-primary', open || !!bar.querySelector('.tb-more-menu .btn-primary')); }
      const menu = bar.querySelector('.tb-more-menu');
      if (open && menu) {
        if (!menu.dataset.keys) {
          menu.dataset.keys = '1';
          menu.addEventListener('keydown', (e) => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
            const items = [...menu.querySelectorAll('.btn')];
            if (!items.length) return;
            e.preventDefault();
            const at = items.indexOf(document.activeElement);
            let next = 0;
            if (e.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % items.length;
            else if (e.key === 'ArrowUp') next = at <= 0 ? items.length - 1 : at - 1;
            else if (e.key === 'End') next = items.length - 1;
            items[next].focus({ preventScroll: true });
          });
          menu.addEventListener('click', (e) => {
            if (!e.target.closest('.btn')) return;
            setTimeout(() => {
              if (!document.contains(menu) || !bar.classList.contains('more-open')) return;
              const close = ViewStudy.actions && ViewStudy.actions['task.moreMenuClose'];
              if (close) close();
            }, 0);
          });
        }
        requestAnimationFrame(() => { const first = menu.querySelector('.btn'); if (first && document.contains(first)) first.focus({ preventScroll: true }); });
      }
    },
    'task.moreMenuClose': () => {
      const bar = document.querySelector('.filter-bar'); if (!bar) return;
      const hadFocus = bar.contains(document.activeElement);
      bar.classList.remove('more-open');
      const b = bar.querySelector('.tb-more-toggle');
      if (b) { b.setAttribute('aria-expanded', 'false'); b.classList.toggle('btn-primary', !!bar.querySelector('.tb-more-menu .btn-primary')); }
      if (hadFocus && b && document.contains(b)) b.focus({ preventScroll: true });
    },
    'task.pick': (el) => {
      const id = el.dataset.id;
      const i = ViewStudy._sel.indexOf(id);
      if (i >= 0) ViewStudy._sel.splice(i, 1); else ViewStudy._sel.push(id);
      App.render();
    },
    'task.pickAll': () => {
      ViewStudy._sel = (ViewStudy._listCache || []).map(t => t.id);
      App.render();
    },
    'task.bulkClear': () => { ViewStudy._sel = []; App.render(); },
    'task.bulkDone': () => {
      if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
      const n = ViewStudy._sel.length;
      const today = U.todayISO();
      ViewStudy._sel.slice().forEach(id => {
        const t = DB.state.tasks.find(x => x.id === id);
        if (!t || t.status === 'done') return;
        DB.updateTask(id, { status: 'done', doneAt: today });
        DB.state.events = DB.state.events.filter(e => !(e.auto && e.auto.taskId === id && e.date >= today));
      });
      DB.commit();
      try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
      ViewStudy._sel = [];
      App.render();
      U.toast(`已把 ${n} 个任务标记完成`, 'ok');
    },
    'task.bulkDel': async () => {
      if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
      const n = ViewStudy._sel.length;
      if (!await U.confirmBox('批量删除', `选中的 ${n} 个任务会一起删掉，删了会进回收站，可以找回。确定？`, { danger: true, okText: '删除' })) return;
      try { Snapshot.saveNow('批量删除前', true); } catch (_) { }
      const before = DB.snapshot();
      ViewStudy._sel.slice().forEach(id => DB.deleteTask(id));
      ViewStudy._sel = [];
      App.render();
      const msg = `已把 ${n} 个任务放进回收站`;
      if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '任务');
      else U.toast(msg, 'ok');
    },
    'task.bulkDue': () => {
      if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
      const inp = U.$('#bulkDue');
      const due = inp ? inp.value : '';
      if (!due) { U.toast('先选个日期', 'warn'); return; }
      ViewStudy._sel.slice().forEach(id => DB.updateTask(id, { due }));
      try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
      App.render();
      U.toast(`已把 ${ViewStudy._sel.length} 个任务的截止改成 ${due}`, 'ok');
    },
    'task.bulkStart': () => {
      if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
      const inp = U.$('#bulkStart');
      const start = inp ? inp.value : '';
      if (!start) { U.toast('先选个开始日期', 'warn'); return; }
      let movedDue = 0;
      ViewStudy._sel.slice().forEach(id => {
        const t = DB.state.tasks.find(x => x.id === id);
        if (!t) return;
        const patch = { start };
        if (t.due && t.due < start) { patch.due = start; movedDue++; }
        DB.updateTask(id, patch);
      });
      try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
      App.render();
      U.toast(`已把 ${ViewStudy._sel.length} 个任务改成 ${U.fmtShort(start)} 起` + (movedDue ? `，其中 ${movedDue} 个截止日也顺到同一天` : ''), 'ok');
    },
    'task.bulkEst': (el) => {
      if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
      const k = Number(el.dataset.k) || 1;
      if (k === 1) return;
      let changed = 0;
      ViewStudy._sel.slice().forEach(id => {
        const t = DB.state.tasks.find(x => x.id === id);
        if (!t) return;
        const cur = Math.max(0, Number(t.est) || 0);
        if (!cur) return;
        const next = Math.min(1200, Math.max(5, Math.round(cur * k / 5) * 5));
        if (next !== cur) { DB.updateTask(id, { est: next }); changed++; }
      });
      try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
      App.render();
      U.toast(changed ? `已把 ${changed} 个任务的预计时长 ×${k}，排期按新时长重算` : '这些任务没有可调整的预计时长', changed ? 'ok' : 'warn');
    },
    'task.bulkCourse': () => {
    if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
    const inp = U.$('#bulkCourse');
    const course = inp ? inp.value.trim() : '';
    if (!course) { U.toast('先填个课程名，留空选不了', 'warn'); return; }
    ViewStudy._sel.slice().forEach(id => DB.updateTask(id, { course }));
    try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
    App.render();
    U.toast(`已把 ${ViewStudy._sel.length} 个任务归到「${course}」`, 'ok');
  },
  'task.bulkPri': () => {
    if (!ViewStudy._sel.length) { U.toast('还没选任务', 'warn'); return; }
    const sel = U.$('#bulkPri');
    if (!sel || sel.value === '') { U.toast('先选一个优先级', 'warn'); return; }
    const pri = Number(sel.value);
    ViewStudy._sel.slice().forEach(id => DB.updateTask(id, { priority: pri }));
    try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
    App.render();
    U.toast(`已把 ${ViewStudy._sel.length} 个任务的优先级改成「${['高', '中', '低'][pri]}」`, 'ok');
  },
  'task.edit': (el) => ViewStudy.openForm(el.dataset.id),
    'task.links': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t || !(t.links || []).length) return;
      if (t.links.length === 1) { window.open(t.links[0], '_blank', 'noopener'); return; }
      U.modal({
        title: '相关链接（' + t.links.length + '）',
        body: `<div style="display:flex;flex-direction:column;gap:10px">${t.links.map(u => `<a href="${U.esc(u)}" target="_blank" rel="noopener" style="word-break:break-all">${U.esc(u)}</a>`).join('')}</div>`,
        footer: '<button class="btn" data-modal-close>关闭</button>'
      });
    },
    'task.files': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t || !(t.attachments || []).length) return;
      const day = (ms) => { try { return new Date(ms).toLocaleDateString('zh-CN'); } catch (_) { return ''; } };
      const rows = t.attachments.map(a => `<div class="t-file-row">
        <span class="t-file-ico">${Attach.icon(a.name)}</span>
        <span class="t-file-name">${U.esc(a.name || '未命名')}<em>${Attach.human(a.size)}${a.at ? ' · ' + day(a.at) : ''}</em></span>
        <button class="btn btn-sm" data-file-open="${U.esc(a.id)}">打开</button>
        <button class="btn btn-sm" data-file-save="${U.esc(a.id)}">下载</button>
        <button class="btn btn-sm" data-file-drop="${U.esc(a.id)}">删掉</button>
      </div>`).join('');
      U.modal({
        title: '附件（' + t.attachments.length + '）',
        wide: true,
        body: `<div class="small muted" style="margin:-4px 0 10px">${U.esc(t.title)} · 共 ${t.attachments.length} 个 · ${Attach.human(Attach.sumSize(t.attachments))}</div>
          <div class="t-file-list">${rows}</div>
          <p class="small muted" style="margin-top:10px;line-height:1.7">文件存在这台电脑的浏览器存储里，换电脑不会跟着走；要带走就点「下载」存到本地。</p>`,
        footer: '<button class="btn" data-modal-close>关闭</button>',
        onMount(el2) {
          el2.querySelectorAll('[data-file-open]').forEach(b => {
            b.onclick = async () => {
              try { await Attach.open(b.dataset.fileOpen); } catch (e) { U.toast(e.message || '打不开', 'err', 5000); }
            };
          });
          el2.querySelectorAll('[data-file-save]').forEach(b => {
            b.onclick = async () => {
              try { await Attach.download(b.dataset.fileSave); } catch (e) { U.toast(e.message || '下载失败', 'err', 5000); }
            };
          });
          el2.querySelectorAll('[data-file-drop]').forEach(b => {
            b.onclick = async () => {
              const fid = b.dataset.fileDrop;
              try {
                const yes = await U.confirmBox('删掉这个附件', '文件会从本机存储里删掉，任务本身不受影响。', { danger: true, okText: '删掉' });
                if (!yes) return;
                await Attach.del(fid);
                DB.updateTask(t.id, { attachments: (t.attachments || []).filter(a => a.id !== fid) });
                App.render();
                U.toast('附件已删掉', 'ok');
              } catch (e) { U.toast(e.message || '删除失败', 'err', 5000); }
            };
          });
        }
      });
    },
    'task.desc': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      U.modal({
        title: '任务要求',
        wide: true,
        body: `<div class="small muted" style="margin:-4px 0 10px">${U.esc(t.title)}${t.src ? ' · 来自 ' + U.esc(t.src) : ''}</div>
          <div style="white-space:pre-wrap;line-height:1.85;font-size:14px;max-height:52vh;overflow:auto;background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:14px 16px">${U.esc(t.desc || '没写要求')}</div>`,
        footer: `<button class="btn" data-modal-close>关掉</button>
          <button class="btn" id="descEdit">改一下</button>
          <button class="btn btn-primary" id="descCopy">复制全文</button>`,
        onMount(el2, close) {
          U.$('#descCopy', el2).onclick = async () => {
            const ok = await U.copyText(t.desc || '');
            U.toast(ok ? '要求已复制' : '复制没成功，可以手动选中', ok ? 'ok' : 'warn');
          };
          U.$('#descEdit', el2).onclick = () => { close(); ViewStudy.openForm(t.id); };
        }
      });
    },
    'task.prio': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const next = ((Number(t.priority) || 0) + 1) % 3; // 高(0) → 中(1) → 低(2)
      DB.updateTask(t.id, { priority: next });
      App.render();
      U.toast('优先级改成「' + ['高', '中', '低'][next] + '」，排期已经跟着重算', 'ok');
    },
    'task.done': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const before = DB.snapshot();
      const toDone = t.status !== 'done';
      const unlocked = toDone ? DB.state.tasks.filter(x => x.after === t.id && x.status !== 'done') : [];
      DB.updateTask(t.id, { status: toDone ? 'done' : 'todo', doneAt: toDone ? U.todayISO() : '' });
      /* 关掉自动排期时不会重算，完成的任务若还留着未来自动块，日历上会像没做完 */
      if (toDone) {
        const today = U.todayISO();
        const keep = DB.state.events.filter(e => !(e.auto && e.auto.taskId === t.id && e.date >= today));
        if (keep.length !== DB.state.events.length) { DB.state.events = keep; DB.commit(); }
      }
      let reviewTip = '';
      if (toDone && DB.state.settings.reviewTaskOn === true) {
        const gap = [1, 3, 7][Number(t.reviewLevel) || 0];
        if (gap) {
          const due = U.addDays(U.todayISO(), gap);
          const already = DB.state.tasks.some(x => x.fromId === t.id && x.status !== 'done' && x.due === due);
          if (!already) {
            DB.addTask({
              title: '回顾：' + t.title.replace(/^(复习|回顾)：/, ''),
              course: t.course || '通用',
              est: Math.min(30, Math.max(10, Math.round((t.est || 30) / 3))),
              due, priority: t.priority ?? 1, reviewLevel: (Number(t.reviewLevel) || 0) + 1, fromId: t.id
            });
          }
          reviewTip = `；${gap} 天后回顾一次`;
        }
      }
      /* 重复任务：完成这条后，按周期自动生成下一条（只生成一次） */
      let repeatTip = '';
      if (toDone && t.repeat) {
        const adv = (iso) => {
          if (t.repeat === 'daily') return U.addDays(iso, 1);
          if (t.repeat === 'weekdays') {
            let d = U.addDays(iso, 1), guard = 0;
            while ((U.weekday(d) === 0 || U.weekday(d) === 6) && guard++ < 7) d = U.addDays(d, 1);
            return d;
          }
          if (t.repeat === 'weekly') return U.addDays(iso, 7);
          if (t.repeat === 'biweekly') return U.addDays(iso, 14);
          const d = U.fromISO(iso);
          const day = d.getDate();
          d.setDate(1); d.setMonth(d.getMonth() + 1);
          const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
          d.setDate(Math.min(day, dim));
          return U.isoDate(d);
        };
        let nextDue = adv(t.due || U.todayISO());
        let guard = 0;
        while (nextDue <= U.todayISO() && guard++ < 24) nextDue = adv(nextDue);
        if (t.repeatUntil && nextDue > t.repeatUntil) {
          repeatTip = `；已到重复截止日 ${U.fmtShort(t.repeatUntil)}，不再生成下一条`;
        } else if (!DB.state.tasks.some(x => x.repeatFrom === t.id)) {
          const shift = t.due ? U.diffDays(nextDue, t.due) : 0;
          DB.addTask({
            title: t.title, course: t.course || '通用', est: t.est || 60,
            due: nextDue, dueTime: t.dueTime || '', remindBefore: t.remindBefore || 0, prefer: t.prefer || '', start: nextDue, priority: t.priority ?? 1, desc: t.desc || '',
            steps: (t.steps || []).map(s => ({ t: s.t, done: false })),
            repeat: t.repeat, repeatUntil: t.repeatUntil || '', repeatFrom: t.id, after: t.after || '',
            remindAt: t.remindAt && t.due ? U.addDays(String(t.remindAt).slice(0, 10), shift) + String(t.remindAt).slice(10) : ''
          });
          repeatTip = `；下一条 ${U.fmtShort(nextDue)} 已排好`;
        }
      }
      try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
      App.render();
      const msg = toDone
        ? '完成 +1，继续保持' + reviewTip + repeatTip + (unlocked.length ? `；已解锁 ${unlocked.length} 条后续任务` : '')
        : `已把「${t.title}」恢复成待办`;
      if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '任务');
      else U.toast(msg, 'ok');
    },
    /* 估时 + 拆步：让模型看一眼这条任务要花多久、分成哪几步，确认后才写进去 */
    'task.estimate': async (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const old = el.innerHTML;
      el.disabled = true; el.innerHTML = '<span class="spin dark"></span>';
      const prof = DB.state.profile || {};
      let data = null;
      try {
        const r = await LLM.call({
          system: '你是任务估算助手。根据任务标题、课程、已有步骤、用户习惯和同类任务的历史用时，估一个靠谱的总耗时，并拆成 2-5 个能一口气做完的小步。历史里「实际」是用 Focus 记下的真实投入，优先参考它；没有实际就参考历史估时。只输出 JSON：{"est":分钟整数,"steps":["第一步","第二步"],"why":"一句理由（25字内）"}。不要多余文字。',
          user: JSON.stringify({
            任务: t.title, 课程: t.course, 现有步骤: (t.steps || []).map(s => s.t), 身份: prof.role, 作息: prof.wake + '-' + prof.sleep,
            参考历史: DB.state.tasks.filter(x => x.id !== t.id && x.status === 'done' && (x.course || '通用') === (t.course || '通用'))
              .slice(-6).map(x => ({ 任务: String(x.title || '').slice(0, 30), 估时: x.est, 实际: Number(x.spent) > 0 ? x.spent : null }))
          }),
          temperature: 0.4, maxTokens: 400, json: true, purpose: '估时拆步'
        });
        data = r.json && r.json.est ? r.json : JSON.parse((r.text || '').replace(/```json|```/g, '').trim());
      } catch (e) {
        data = null;
      }
      el.disabled = false; el.innerHTML = old;
      if (!data || !data.est) {
        // 模型不可用时的本地兜底：按标题里的题量/字数/页数粗估
        const guess = (() => {
          const title = t.title || '';
          let m = title.match(/(\d+)\s*(道|题)/); if (m) return Math.max(30, Number(m[1]) * 8);
          m = title.match(/(\d+)\s*(字|词)/); if (m) return Math.max(40, Math.round(Number(m[1]) / 8));
          m = title.match(/(\d+)\s*(页|篇|章)/); if (m) return Math.max(40, Number(m[1]) * 30);
          return Number(t.est) || 60;
        })();
        DB.updateTask(t.id, { est: guess });
        if (typeof Engine !== 'undefined') Engine.replan({ quiet: true });
        App.render();
        U.toast(`模型暂时不可用，按体量粗估 ${U.fmtDur(guess)}（可以手动改）`, 'warn');
        return;
      }
      const est = Math.max(10, Math.min(1440, Math.round(Number(data.est) || 60)));
      const steps = (Array.isArray(data.steps) ? data.steps : []).filter(x => x && String(x).trim()).slice(0, 6).map(x => ({ t: String(x).trim().slice(0, 40), done: false }));
      U.modal({
        title: '这条要花多久',
        body: `<div class="est-box">
            <div class="est-big">${U.fmtDur(est)}<em>（原来填的是 ${U.fmtDur(t.est)}）</em></div>
            ${data.why ? `<p class="small muted" style="margin:2px 0 8px">${U.esc(data.why)}</p>` : ''}
            ${steps.length ? `<b class="small">拆成 ${steps.length} 步：</b>
              <ol class="est-steps">${steps.map(s => `<li>${U.esc(s.t)}</li>`).join('')}</ol>` : '<p class="small muted">没给拆分步骤</p>'}
            <p class="small muted" style="margin:8px 0 0">应用后会按新时长重排日程。</p>
          </div>`,
        footer: `<button class="btn" data-modal-close>算了</button>
          <button class="btn btn-primary" id="estOk">就这么定</button>`,
        onMount(el2, close) {
          U.$('#estOk', el2).onclick = () => {
            DB.updateTask(t.id, steps.length ? { est, steps } : { est });
            if (typeof Engine !== 'undefined') Engine.replan({ quiet: true });
            close(); App.render();
            U.toast(`已改成 ${U.fmtDur(est)}${steps.length ? '，拆了 ' + steps.length + ' 步' : ''}`, 'ok');
          };
        }
      });
    },
    'task.jump': (el) => {
      const d = el.dataset.date;
      if (typeof ViewCalendar !== 'undefined') { ViewCalendar._sel = d; ViewCalendar._mode = 'week'; }
      App.goto('calendar');
    },
    'task.start': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) { U.toast('这条任务已经不在了', 'warn'); return; }
      DB.updateTask(el.dataset.id, { status: 'doing' });
      App.render();
      if (typeof Focus !== 'undefined') {
        const fs = Focus.isOn() && Focus._state ? Focus._state() : null;
        if (fs && fs.taskId === t.id) {
          /* 已经在计时（可能是暂停状态）：接着这一轮，不重新从头开 */
          if (!fs.running) Focus.toggle();
        } else {
          /* 换了一条任务：先把上一轮的专注结算掉，再从这条重新开始，避免两边同时计时 */
          if (fs) { try { Focus.stop(); } catch (_) { } }
          const base = Math.min(50, Math.max(15, Number(DB.state.settings.focusMin) || 25));
          Focus.start({ minutes: Math.max(10, Math.min(base, t.est || base)), title: t.title, taskId: t.id });
        }
      }
    },
    'task.pause': (el) => {
      const id = el.dataset.id;
      /* 暂停任务时把正在跑的专注也一起暂停，不然计时还在走、人已经走了 */
      try {
        if (typeof Focus !== 'undefined' && Focus.isOn()) {
          const fs = Focus._state ? Focus._state() : null;
          if (fs && fs.taskId === id && fs.running) Focus.toggle();
        }
      } catch (_) { }
      DB.updateTask(id, { status: 'todo' });
      App.render();
    },
    'task.pomo': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (t) {
        const min = Math.max(5, Number(DB.state.settings.focusMin) || 25);
        DB.updateTask(t.id, {
          pomodoro: (t.pomodoro || 0) + 1,
          status: t.status === 'todo' ? 'doing' : t.status,
          spent: Math.round(((Number(t.spent) || 0) + min) * 10) / 10
        });
        const now = Date.now();
        DB.logFocus(min, t.title, { startedAt: now - min * 60000, endedAt: now, taskId: t.id, course: t.course || '', source: 'manual' });
        DB.commit();
        try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
        App.render();
      }
    },
    'task.calibrate': async (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const spent = Math.max(5, Math.round((Number(t.spent) || 0) / 5) * 5);
      const ok = await U.confirmBox('按实际用时改预计',
        `「${t.title}」原本预计 ${U.fmtDur(t.est)}，实际已经专注 ${U.fmtDur(t.spent)}。把预计算改成 ${U.fmtDur(spent)}？之后的自动排期按新时长算。`,
        { okText: '改成实际' });
      if (!ok) return;
      DB.updateTask(t.id, { est: spent });
      DB.commit();
      try { Engine.replan({ manual: true, quiet: true }); } catch (_) { }
      App.render();
      U.toast('估时已按实际用时校准，日程重排了', 'ok');
    },
    'task.snooze': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const due = t.due ? U.addDays(t.due, 1) : U.addDays(U.todayISO(), 1);
      const start = t.start && t.start > due ? due : t.start;
      DB.updateTask(t.id, { due, start: start || '' });
      Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast('往后挪到 ' + U.fmtShort(due) + '，日程已重排', 'ok');
    },
    'task.pushOverdue': async () => {
      const iso = U.todayISO();
      const list = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due < iso);
      if (!list.length) { U.toast('没有逾期任务了', 'ok'); return; }
      if (!await U.confirmBox('顺延逾期任务', `有 ${list.length} 个任务已经过了截止日。全部改到今天（${U.fmtShort(iso)}），再按现在的空档重新排？`, { okText: '全部顺延' })) return;
      list.forEach(t => {
        const start = t.start && t.start > iso ? iso : t.start;
        DB.updateTask(t.id, { due: iso, start: start || '' });
      });
      Engine.replan({ manual: true, quiet: true });
      ViewStudy._f = 'open';
      App.render();
      U.toast(`已把 ${list.length} 个逾期任务顺延到今天，日程已重排`, 'ok');
    },
    'task.skipRepeat': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t || !t.repeat) return;
      const adv = (iso) => {
        if (t.repeat === 'daily') return U.addDays(iso, 1);
        if (t.repeat === 'weekdays') {
          let d = U.addDays(iso, 1), guard = 0;
          while ((U.weekday(d) === 0 || U.weekday(d) === 6) && guard++ < 7) d = U.addDays(d, 1);
          return d;
        }
        if (t.repeat === 'weekly') return U.addDays(iso, 7);
        if (t.repeat === 'biweekly') return U.addDays(iso, 14);
        const d = U.fromISO(iso);
        const day = d.getDate();
        d.setDate(1); d.setMonth(d.getMonth() + 1);
        const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        d.setDate(Math.min(day, dim));
        return U.isoDate(d);
      };
      const base = t.due || U.todayISO();
      let next = adv(base);
      let guard = 0;
      while (next <= U.todayISO() && guard++ < 24) next = adv(next);
      if (t.repeatUntil && next > t.repeatUntil) {
        U.toast(`这条已经到重复截止日 ${U.fmtShort(t.repeatUntil)}，没有下一次了`, 'warn');
        return;
      }
      const shift = U.diffDays(next, base);
      DB.updateTask(t.id, {
        due: next, start: next,
        steps: (t.steps || []).map(s => ({ t: s.t, done: false })),
        spent: 0,
        remindAt: t.remindAt ? U.addDays(String(t.remindAt).slice(0, 10), shift) + String(t.remindAt).slice(10) : ''
      });
      Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast(`这次跳过，下一次 ${U.fmtShort(next)}，日程已重排`, 'ok');
    },
    'task.step': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const i = Number(el.dataset.i);
      const steps = (t.steps || []).map((s, k) => k === i ? { t: s.t, done: !s.done } : s);
      const allDone = steps.length && steps.every(s => s.done);
      if (allDone && t.status !== 'done') {
        DB.updateTask(t.id, { steps });
        ViewStudy.actions['task.done']({ dataset: { id: t.id } });
        return;
      }
      const reopen = !allDone && t.status === 'done';
      DB.updateTask(t.id, {
        steps,
        status: allDone ? 'done' : (reopen ? 'doing' : t.status),
        doneAt: reopen ? '' : t.doneAt
      });
      if (reopen) {
        try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
        U.toast('取消了一步，任务已重新打开', 'ok');
      }
      App.render();
    },
    'task.again': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      const base = t.due && t.due >= U.todayISO() ? t.due : U.todayISO();
      const due = U.addDays(base, 7);
      DB.addTask({
        title: t.title, course: t.course || '通用', est: Number(t.est) || 60, due, dueTime: t.dueTime || '', remindBefore: t.remindBefore || 0, prefer: t.prefer || '',
        priority: t.priority ?? 1, desc: t.desc || '', after: t.after || '',
        steps: (t.steps || []).map(s => ({ t: s.t, done: false }))
      });
      try { Engine.replan({ quiet: true }); } catch (_) { }
      App.render();
      U.toast('又建了一条，截止日排到 ' + U.fmtShort(due), 'ok');
    },
    'task.del': async (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      if (await U.confirmBox('删除任务', `确定删除「${t.title}」吗？`, { danger: true, okText: '删除' })) {
        const before = DB.snapshot();
        DB.deleteTask(t.id); App.render();
        const msg = `已把「${t.title}」放进回收站`;
        if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '任务');
        else U.toast(msg, 'ok');
      }
    },
    'task.filter': (el) => { ViewStudy._f = el.dataset.f; ViewStudy._limit = 0; App.render(); },
    /* v5.89：增量续载（不再整页重绘）；滚到底时 mount 里的 IntersectionObserver 也会调它 */
    'task.more': () => { ViewStudy.loadMore(); },
    'task.toList': () => { ViewStudy._layout = 'list'; App.render(); },
    'task.courseFilter': (el) => {
      ViewStudy._course = el.dataset.course || '';
      ViewStudy._f = 'open';
      ViewStudy._limit = 0;
      App.render();
      U.toast(ViewStudy._course ? `只看「${ViewStudy._course}」的任务` : '显示全部课程', 'ok');
    },
    'task.sortMode': () => {
      const order = ['due', 'urgent', 'short', 'long', 'pri'];
      const cur = order.indexOf(ViewStudy._sort) >= 0 ? ViewStudy._sort : 'due';
      ViewStudy._sort = order[(order.indexOf(cur) + 1) % order.length];
      DB.state.settings.taskSort = ViewStudy._sort;
      DB.save();
      ViewStudy._manual = false;
      App.render();
      const label = { due: '截止优先', urgent: '紧急度从高到低（逾期和临近截止的排前面）', short: '剩余时长从短到长', long: '剩余时长从长到短', pri: '优先级从高到低' }[ViewStudy._sort];
      U.toast('排序改成：' + label, 'ok');
    },
    'task.manual': () => {
      ViewStudy._manual = !ViewStudy._manual;
      App.render();
      U.toast(ViewStudy._manual ? '手动排序：直接拖卡片，松手就记住' : '回到按「' + ({ urgent: '紧急度', short: '剩余时长从短到长', long: '剩余时长从长到短', pri: '优先级从高到低' }[ViewStudy._sort] || '截止优先') + '」排序', 'ok');
    },
    /* 一键就做这一件：开一个专注，任务自动标成进行中 */
    'task.focus': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) return;
      if (t.status === 'todo') DB.updateTask(t.id, { status: 'doing' });
      App.render();
      if (typeof Focus !== 'undefined' && Focus.isOn() && Focus._state) {
        const fs = Focus._state();
        if (fs && fs.taskId === t.id) {
          if (!fs.running) Focus.toggle();
          else U.toast('这条已经在计时了，接着这一轮就行', 'ok');
          return;
        }
        if (fs && fs.taskId !== t.id) { try { Focus.stop(); } catch (_) { } }
      }
      Focus.start({ title: t.title, taskId: t.id, minutes: DB.state.settings.focusMin || 25 });
    }
  }
};

