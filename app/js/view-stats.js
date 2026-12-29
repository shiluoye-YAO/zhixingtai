/* ============ 统计 · 回顾 ============ */
const ViewStats = {
  _range: 14,
  _rev: -1,
  _studyRev: -1,
  _studyMap: {},
  _coreCache: null,
  _coreBuilds: 0,

  _dataRev() { return (typeof DB !== 'undefined' && typeof DB.rev === 'function') ? DB.rev() : 0; },

  /* 统计页的核心中间结果（专注、任务、估时校准、按月汇总）按 DB.rev 缓存：
     数据没变就切 14/30 天、翻月对比、来回切页面都不重算 */
  _core() {
    const r = this._dataRev();
    if (this._coreCache && this._rev === r) return this._coreCache;
    const S = DB.state || {};
    const iso = U.todayISO();
    const focusAll = (S.focusLog || []).filter(f => f && Number(f.min) > 0);
    const focusByDate = {}, focusByMonth = {};
    const focusHours = new Array(24).fill(0);
    let focusHourSrc = 0;
    for (const f of focusAll) {
      const m = Number(f.min) || 0;
      const d = String(f.date || '');
      if (d) {
        focusByDate[d] = (focusByDate[d] || 0) + m;
        const k = d.slice(0, 7);
        focusByMonth[k] = (focusByMonth[k] || 0) + m;
      }
      if (f.at) {
        const dt = new Date(Number(f.at));
        if (!isNaN(dt.getTime())) { focusHours[dt.getHours()] += Math.max(1, m); focusHourSrc++; }
      }
    }
    const focusSorted = focusAll.slice().sort((a, b) => Number(b.at || b.endedAt || 0) - Number(a.at || a.endedAt || 0));
    const tasksAll = S.tasks || [];
    let tasksDone = 0, calN = 0, calEst = 0, calSpent = 0;
    const doneByMonth = {};
    const taskById = new Map();
    for (const t of tasksAll) {
      if (!t) continue;
      if (t.id) taskById.set(t.id, t);
      if (t.status !== 'done') continue;
      tasksDone++;
      const k = String(t.doneAt || '').slice(0, 7);
      if (k) doneByMonth[k] = (doneByMonth[k] || 0) + 1;
      if (Number(t.spent) >= 5 && Number(t.est) >= 10) {
        calN++; calEst += Number(t.est); calSpent += Number(t.spent);
      }
    }
    this._coreBuilds++;
    this._rev = r;
    this._coreCache = { iso, focusAll, focusByDate, focusByMonth, focusHours, focusHourSrc, focusSorted, tasksAll, tasksDone, calN, calEst, calSpent, doneByMonth, taskById, moneyMonth: {} };
    return this._coreCache;
  },

  _moneyOf(k) {
    const core = this._core();
    if (!core.moneyMonth[k]) core.moneyMonth[k] = (DB.moneyMonth ? DB.moneyMonth(k) : { out: 0, in: 0 });
    return core.moneyMonth[k];
  },

  _cacheInfo() {
    const core = this._core();
    return { coreBuilds: this._coreBuilds, rev: this._rev, studies: Object.keys(this._studyMap).length, focus: core.focusAll.length, tasks: core.tasksAll.length };
  },

  dayStudy(iso) {
    const r = this._dataRev();
    if (this._studyRev !== r) { this._studyRev = r; this._studyMap = {}; }
    if (Object.prototype.hasOwnProperty.call(this._studyMap, iso)) return this._studyMap[iso];
    const mins = DB.eventsOn(iso).reduce((s, x) => {
      if (!(x.ev.auto || x.ev.type === '安排')) return s;
      return s + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start));
    }, 0);
    this._studyMap[iso] = mins;
    return mins;
  },

  /* 时间台账：每一次专注/补记都留开始和结束，能回看、能删、能按任务归集 */
  timeCard(iso) {
    const s = DB.state.settings || {};
    const goal = Math.max(15, Number(s.focusGoal) || 120);
    const core = this._core();
    const all = core.focusAll;
    const today = (core.focusByDate[iso] || 0);
    const weekFrom = U.addDays(iso, -6);
    let week = 0;
    for (const f of all) { const d = f.date || ''; if (d >= weekFrom && d <= iso) week += Number(f.min || 0); }
    const list = core.focusSorted.slice(0, 8);
    const rows = list.map(f => {
      const task = f.taskId ? core.taskById.get(f.taskId) : null;
      const at = Number(f.at || f.endedAt || f.startedAt || 0);
      const d = at ? new Date(at) : null;
      const when = d && !isNaN(d.getTime()) ? `${U.pad2(d.getHours())}:${U.pad2(d.getMinutes())}` : '—';
      const day = (f.date || '') === iso ? '今天' : (f.date || '').slice(5).replace('-', '/');
      const title = f.title || (task && task.title) || '专注';
      const tag = f.source === 'manual' ? '补记' : (task ? '任务' : '专注');
      return `<div class="tl-row">
        <div class="tl-when"><b>${when}</b><span>${day}</span></div>
        <div class="tl-main"><b>${U.esc(title)}</b><span>${U.esc(f.course || (task && task.course) || tag)}${f.note ? ' · ' + U.esc(f.note) : ''}</span></div>
        <div class="tl-min">${U.fmtDur(Number(f.min) || 0)}</div>
        ${f.id ? `<button class="icon-btn tl-del" data-act="time.del" data-id="${U.esc(f.id)}" title="删掉这条记录" aria-label="删掉这条记录">×</button>` : ''}
      </div>`;
    }).join('');
    const pct = Math.min(100, Math.round(today / goal * 100));
    return `<div class="card card-pad mt16 tl-card">
      <div class="card-head"><h3>时间台账 <span class="hint">每次专注和补记都留痕，按任务回看</span></h3>
        <div class="row" style="gap:8px">
          <span class="small muted">今天 ${U.fmtDur(today)} / ${U.fmtDur(goal)}</span>
          <button class="btn btn-sm" data-act="time.add">补记</button>
        </div>
      </div>
      <div class="tl-stats">
        <div><span>今天</span><b>${U.fmtDur(today)}</b><em>目标 ${U.fmtDur(goal)}</em></div>
        <div><span>近 7 天</span><b>${U.fmtDur(week)}</b><em>日均 ${U.fmtDur(Math.round(week / 7))}</em></div>
        <div><span>记录</span><b>${all.length}<i>条</i></b><em>最近 ${list.length ? U.fmtShort(list[0].date || iso) : '还没有'}</em></div>
      </div>
      <div class="st-pbar tl-goal"><i style="width:${pct}%"></i></div>
      <div class="tl-list">${rows || `<div class="small muted" style="padding:14px 2px">还没有时间记录。点「补记」加一条，或在任务上点「▶ 专注」。</div>`}</div>
    </div>`;
  },

  render() {
    const iso = U.todayISO();
    const n = this._range;
    const days = [];
    for (let i = n - 1; i >= 0; i--) days.push(U.addDays(iso, -i));
    const mins = days.map(d => this.dayStudy(d));
    const total = mins.reduce((a, b) => a + b, 0);
    const maxMin = Math.max(60, ...mins);
    const avg = Math.round(total / n);

    /* 连续有学习记录的天数 */
    let streak = 0;
    for (let i = 0; i < 60; i++) {
      const d = U.addDays(iso, -i);
      if (this.dayStudy(d) > 0) streak++;
      else if (i > 0) break;
    }

    const focus7 = core.focusAll.filter(f => f.date >= U.addDays(iso, -6));
    const focusMin = focus7.reduce((s, f) => s + f.min, 0);
    const tasksAll = core.tasksAll;
    const tasksDone = core.tasksDone;
    const doneRate = tasksAll.length ? Math.round(tasksDone / tasksAll.length * 100) : 0;
    const money = this._moneyOf(iso.slice(0, 7));
    const budget = Number(DB.state.settings.moneyBudget) || 0;
    const hs = DB.state.habits;
    const hDone = hs.filter(h => DB.isChecked(h.id, iso)).length;

    /* 估时校准：只拿「完成 + 真计过时」的任务，避免拿没动过的任务瞎平均 */
    const calN = core.calN;
    const calEst = core.calEst;
    const calSpent = core.calSpent;
    const calRatio = calEst ? calSpent / calEst : 0;
    const calCard = `<div class="card card-pad" style="margin-top:14px">
      <div class="card-head"><h3>估时准不准 <span class="hint">拿计时过的已完成任务对比，帮你下次估得更稳</span></h3></div>
      ${calN >= 2 ? `<div class="row" style="gap:26px;flex-wrap:wrap;align-items:flex-end">
        <div><span class="small muted">样本</span><div><b style="font-size:22px">${calN}</b> <span class="small muted">个任务</span></div></div>
        <div><span class="small muted">平均估时</span><div><b style="font-size:22px">${U.fmtDur(Math.round(calEst / calN))}</b></div></div>
        <div><span class="small muted">平均实际</span><div><b style="font-size:22px;color:${calRatio > 1.1 ? 'var(--danger)' : calRatio < 0.9 ? 'var(--ok)' : 'var(--text)'}">${U.fmtDur(Math.round(calSpent / calN))}</b></div></div>
      </div>
      <p class="small" style="margin:9px 0 0;color:var(--text-2)">${calRatio > 1.1
        ? `你通常要多花 <b>${Math.round((calRatio - 1) * 100)}%</b> 的时间；下次估时按 <b>×${calRatio.toFixed(1)}</b> 算，排期会更接近真实。`
        : calRatio < 0.9
          ? `你通常比估的快 <b>${Math.round((1 - calRatio) * 100)}%</b>；可以稍微收紧估时，把空出来的时间留给别的任务。`
          : '估得挺准，按现在的估时排就行。'}</p>
      ${calEst > 0 && Math.abs(calRatio - 1) >= 0.1 ? `<div class="row mt8" style="gap:10px;flex-wrap:wrap;align-items:center">
        <button class="btn btn-sm" data-act="stats.applyRatio" data-r="${calRatio.toFixed(2)}">按 ×${Math.min(2, Math.max(0.8, calRatio)).toFixed(1)} 调整排期</button>
        <span class="small muted">当前系数 ×${(Number(DB.state.settings.buffer) || 1).toFixed(1)}，改完会立刻重排</span>
      </div>` : ''}`
        : `<p class="small muted" style="margin:0">再完成 ${Math.max(0, 2 - calN)} 个任务、并用「▶ 专注」计过时，这里就会显示你估得偏紧还是偏松。</p>`}
    </div>`;

    const kpis = `<div class="grid g4">
      <div class="card card-pad st-kpi"><span>近 ${n} 天投入</span><b>${(total / 60).toFixed(1)}<i>h</i></b><em>日均 ${(avg / 60).toFixed(1)} h</em></div>
      <div class="card card-pad st-kpi"><span>专注轮次</span><b>${focus7.length}<i>次</i></b><em>共 ${U.fmtDur(focusMin)}</em></div>
      <div class="card card-pad st-kpi"><span>任务完成</span><b>${doneRate}<i>%</i></b><em>${tasksDone}/${tasksAll.length} 个</em></div>
      <div class="card card-pad st-kpi"><span>本月支出</span><b>¥${money.out.toFixed(0)}</b><em>${budget ? '预算 ' + Math.round(money.out / budget * 100) + '%' : '未设预算'}</em></div>
    </div>`;

    const bars = days.map((d, i) => {
      const zero = !mins[i];
      const h = Math.max(4, Math.round(mins[i] / maxMin * 100));
      const isToday = d === iso;
      const label = i === 0 || i === days.length - 1 || i % 2 === 0;
      return `<div class="st-col ${isToday ? 'on' : ''} ${zero ? 'zero' : ''}" title="${U.fmtCN(d)}：${U.fmtDur(mins[i])}">
        ${zero ? '' : `<span class="st-bar" style="height:${h}%"></span>`}
        <b>${label ? U.WD[U.weekday(d)].replace('周', '') : ''}</b>
      </div>`;
    }).join('');

    const chart = `<div class="card card-pad">
      <div class="card-head">
        <h3>投入强度 <span class="hint">柱子越高，那天排的事越多</span></h3>
        <div class="row" style="gap:6px">
          <button class="chip ${n === 14 ? 'on' : ''}" data-act="stats.range" data-n="14">14 天</button>
          <button class="chip ${n === 30 ? 'on' : ''}" data-act="stats.range" data-n="30">30 天</button>
        </div>
      </div>
      <div class="st-chart">${bars}</div>
      <div class="st-foot"><span>连续 ${streak} 天有安排</span><span>总计 ${(total / 60).toFixed(1)} 小时</span></div>
    </div>`;

    const courseCard = this.courseCard(days);

    const progress = `<div class="card card-pad">
      <div class="card-head"><h3>今天完成度</h3></div>
      <div class="st-line"><span>习惯打卡</span><b>${hs.length ? hDone + '/' + hs.length : '还没建习惯'}</b></div>
      <div class="st-pbar"><i style="width:${hs.length ? Math.round(hDone / hs.length * 100) : 0}%"></i></div>
      <div class="st-line mt12"><span>任务完成率</span><b>${doneRate}%</b></div>
      <div class="st-pbar"><i style="width:${doneRate}%"></i></div>
      <div class="st-line mt12"><span>今天已排</span><b>${U.fmtDur(this.dayStudy(iso))}${DB.state.settings.dailyStudyMax ? ' / ' + U.fmtDur(DB.state.settings.dailyStudyMax) : ''}</b></div>
      <div class="st-pbar"><i style="width:${DB.state.settings.dailyStudyMax ? Math.min(100, Math.round(this.dayStudy(iso) / DB.state.settings.dailyStudyMax * 100)) : 0}%"></i></div>
    </div>`;

    const logs = (DB.state.ingestLog || []).slice(0, 6);
    const ingests = `<div class="card card-pad mt16">
      <div class="card-head"><h3>最近读过的资料 <span class="hint">确认入库的都记在这儿</span></h3>
        <button class="btn btn-sm" data-act="ingest.open">再丢一个</button></div>
      ${logs.length ? `<div class="ing-list">${logs.map(l => `<div class="ing-row">
          <i class="ing-ico">${/\.(png|jpe?g|webp|bmp)$/i.test(l.files || '') ? '🖼' : /\.(xlsx?|xlsm|csv|tsv)$/i.test(l.files || '') ? '📊' : /\.pdf$/i.test(l.files || '') ? '📕' : /\.(docx?|docm)$/i.test(l.files || '') ? '📄' : /\.(pptx?|pptm)$/i.test(l.files || '') ? '📽' : '📎'}</i>
          <div class="ing-t"><b>${U.esc(l.files || '资料')}</b><span>${U.esc((l.summary || '').slice(0, 70))}</span></div>
          <span class="ing-m">${U.fmtShort(l.date)} · 日程 ${l.ev || 0} / 任务 ${l.tk || 0}</span>
        </div>`).join('')}</div>`
          : `<div class="empty" style="padding:16px">还没有投喂记录。把课表、通知、截图拖进窗口试试。</div>`}
    </div>`;

    const weekReport = `<div class="card card-pad mt16">
      <div class="card-head"><h3>这周小结 <span class="hint">自动整理，可复制或让模型润色</span></h3>
        <div class="row" style="gap:6px">
          <button class="btn btn-sm" data-act="stats.copy">复制小结</button>
          <button class="btn btn-sm" data-act="stats.report">生成回顾</button>
        </div>
      </div>
      <p class="small muted">点「生成回顾」，会把这周的投入时长、完成的活、花的钱、习惯坚持情况整理成一段话，适合发给自己或者发给导师。</p>
    </div>`;

    return `${kpis}
      ${this.timeCard(iso)}
      ${calCard}
      ${this.monthCard(iso)}
      ${courseCard}
      <div class="grid g2 mt16" style="grid-template-columns:1.6fr 1fr">${chart}${progress}</div>
      ${this.reviewCard(iso)}
      ${this.peakCard(iso)}
      ${ingests}${weekReport}`;
  },

  /* 这段时间的时间花在哪：按自动安排里的课程归类，一眼看出偏科 */
  courseCard(days) {
    const map = {};
    (days || []).forEach(d => {
      DB.eventsOn(d).forEach(({ ev }) => {
        if (!(ev.auto || ev.type === '安排')) return;
        const c = String((ev.auto && ev.auto.course) || '其他').trim() || '其他';
        const mins = Math.max(0, U.toMin(ev.end) - U.toMin(ev.start));
        if (mins > 0) map[c] = (map[c] || 0) + mins;
      });
    });
    const list = Object.keys(map).map(k => [k, map[k]]).sort((a, b) => b[1] - a[1]);
    if (!list.length) return '';
    const total = list.reduce((a, x) => a + x[1], 0);
    const shown = list.slice(0, 6);
    const rows = shown.map(([name, mins]) => {
      const pct = Math.max(2, Math.round(mins / total * 100));
      return `<div class="course-row">
        <b title="${U.esc(name)}">${U.esc(name)}</b>
        <div class="st-pbar"><i style="width:${pct}%;background:${U.courseColor(name)}"></i></div>
        <span>${U.fmtDur(mins)} · ${pct}%</span>
      </div>`;
    }).join('');
    return `<div class="card card-pad mt16">
      <div class="card-head"><h3>时间花在哪 <span class="hint">按课程统计已排安排，看看哪科占得最多</span></h3>
        <span class="small muted">共 ${U.fmtDur(total)}</span></div>
      <div class="course-list">${rows}${list.length > shown.length ? `<div class="small muted">还有 ${list.length - shown.length} 个分类没显示</div>` : ''}</div>
    </div>`;
  },

  /* 复习队列：完成过的任务会在 1/3/7 天后回来找你 */
  reviewCard(iso) {
    /* 用户明确不要复习模式：默认整张卡都不出现，别拿历史 review 任务来打扰 */
    if (DB.state.settings.reviewTaskOn !== true) return '';
    const list = DB.state.tasks.filter(t => t.reviewLevel && t.status !== 'done')
      .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    if (!list.length) return '';
    const rows = list.slice(0, 5).map(t => {
      const late = t.due && t.due < iso;
      const today = t.due === iso;
      return `<div class="mini-item">
        <span class="dot ${late ? 'hi' : today ? 'mid' : 'lo'}"></span>
        <div class="txt"><b>${U.esc(t.title)}</b><span>🔁 第 ${t.reviewLevel} 轮 · ${t.due ? (late ? '该回顾了（' + U.fmtShort(t.due) + '）' : today ? '今天回顾' : U.fmtShort(t.due) + ' 回顾') : '未排日期'} · ${U.fmtDur(t.est)}</span></div>
        <button class="icon-btn" data-act="task.done" data-id="${t.id}" title="这次回顾过了" aria-label="这次回顾过了">✓</button>
      </div>`;
    }).join('');
    return `<div class="card card-pad mt16">
      <div class="card-head"><h3>待回顾 <span class="hint">打勾过的任务会在 1 / 3 / 7 天后自动回来</span></h3>
        <span class="small muted">${list.length ? list.length + ' 项待回顾' : ''}</span></div>
      ${list.length ? rows + (list.length > 5 ? `<div class="small muted" style="margin-top:6px">还有 ${list.length - 5} 项，去任务页看全部</div>` : '')
        : `<div class="empty" style="padding:14px">暂时没有要回顾的。需要的话可以在设置里打开间隔回顾。</div>`}
    </div>`;
  },

  /* 什么时候最清醒：拿专注记录和安排块反推 24 小时分布 */
  peakData(iso) {
    const core = this._core();
    const h = core.focusHours.slice();
    const src = core.focusHourSrc;
    if (!src) {
      /* 没有专注记录：用日历里安排块的时间段摊到小时上 */
      for (let i = 0; i < 28; i++) {
        const d2 = U.addDays(iso, -i);
        (DB.autoEvents ? DB.autoEvents(d2) : []).forEach(ev => {
          let a = Math.max(0, U.toMin(ev.start)), b = Math.min(1440, U.toMin(ev.end));
          if (!(b > a)) return;
          while (a < b) {
            const hh = Math.floor(a / 60);
            const seg = Math.min(b, (hh + 1) * 60) - a;
            if (hh >= 0 && hh < 24) h[hh] += seg;
            a += seg;
          }
        });
      }
    }
    let best = 0, bestSum = -1;
    for (let s = 0; s <= 21; s++) {
      const sum = h[s] + h[s + 1] + h[s + 2];
      if (sum > bestSum) { bestSum = sum; best = s; }
    }
    const total = h.reduce((a, b) => a + b, 0);
    return { h, best, bestSum, total, fromFocus: src > 0 };
  },

  peakCard(iso) {
    const s = DB.state.settings;
    const d = this.peakData(iso);
    if (!d.total) {
      return `<div class="card card-pad mt16">
        <div class="card-head"><h3>什么时候最清醒 <span class="hint">攒够几次专注和安排就能看出来</span></h3></div>
        <p class="small muted" style="margin:0">现在还没有足够记录。用「▶ 专注」跑几轮、或者在日历里排几天安排，这里就会画出你一天里精力最集中的那几个小时。</p>
      </div>`;
    }
    const maxH = Math.max(1, ...d.h);
    const bars = d.h.map((v, i) => `<div class="pk-col ${i >= d.best && i < d.best + 3 ? 'on' : ''}" title="${U.pad2(i)}:00 前后 ${U.fmtDur(Math.round(v))}">
        <span style="height:${Math.max(2, Math.round(v / maxH * 100))}%"></span>
      </div>`).join('');
    const a = U.toTime(d.best * 60), b = U.toTime((d.best + 3) * 60);
    const on = !!s.peakOn;
    return `<div class="card card-pad mt16">
      <div class="card-head"><h3>什么时候最清醒 <span class="hint">${d.fromFocus ? '按你的专注记录算的' : '先按日历里的安排块估算'}</span></h3>
        ${on ? `<span class="tag ok">排期已在用 ${U.esc(s.peakStart)}–${U.esc(s.peakEnd)}</span>` : ''}
      </div>
      <div class="pk-chart">${bars}</div>
      <div class="pk-axis"><span>0 点</span><span>6 点</span><span>12 点</span><span>18 点</span><span>24 点</span></div>
      <p class="small" style="margin:10px 0 0">你这段时间最在状态：<b>${a}–${b}</b>，最近四周在这三个小时里累计 ${U.fmtDur(Math.round(d.bestSum))}。难的、长的任务排到这里，效率一般能高一截。</p>
      <div class="set-btns" style="margin-top:10px">
        ${on
        ? `<button class="btn btn-sm" data-act="stats.peakOff">这个时段先不用了</button>`
        : `<button class="btn btn-sm btn-primary" data-act="stats.peakUse" data-s="${d.best}">排期优先用 ${a}–${b}</button>`}
        ${on ? '' : `<button class="btn btn-sm" data-act="stats.peakEdit">自己指定</button>`}
      </div>
    </div>`;
  },

  /* 这个月 vs 上个月：不用来回数，直接看涨没涨 */
  monthCard(iso) {
    const key = iso.slice(0, 7);
    const prevKey = U.addDays(key + '-01', -1).slice(0, 7);
    const core = this._core();
    const studyOf = (k) => {
      const [y, m] = k.split('-').map(Number);
      const dim = new Date(y, m, 0).getDate();
      let sum = 0;
      for (let d = 1; d <= dim; d++) {
        const ds = k + '-' + U.pad2(d);
        if (ds > iso) break;
        sum += this.dayStudy(ds);
      }
      return sum;
    };
    const focusOf = (k) => Number(core.focusByMonth[k]) || 0;
    const moneyOf = (k) => this._moneyOf(k);
    const doneOf = (k) => Number(core.doneByMonth[k]) || 0;
    const habitOf = (k) => {
      const hs = DB.state.habits || [];
      if (!hs.length) return 0;
      let hit = 0, all = 0;
      const [y, m] = k.split('-').map(Number);
      const dim = new Date(y, m, 0).getDate();
      for (let d = 1; d <= dim; d++) {
        const ds = k + '-' + U.pad2(d);
        if (ds > iso) break;
        hs.forEach(h => { all++; if (DB.isChecked(h.id, ds)) hit++; });
      }
      return all ? Math.round(hit / all * 100) : 0;
    };
    const rows = [
      ['投入时长', studyOf(key), studyOf(prevKey), v => U.fmtDur(Math.round(v))],
      ['专注时长', focusOf(key), focusOf(prevKey), v => U.fmtDur(Math.round(v))],
      ['完成任务', doneOf(key), doneOf(prevKey), v => Math.round(v) + ' 个'],
      ['支出', moneyOf(key).out, moneyOf(prevKey).out, v => '¥' + Math.round(v)],
      ['习惯完成率', habitOf(key), habitOf(prevKey), v => Math.round(v) + '%']
    ].map(([name, cur, prev, fmt]) => {
      const diff = (Number(cur) || 0) - (Number(prev) || 0);
      const up = diff > 0;
      const good = name === '支出' ? !up : up;
      const arrow = diff === 0 ? '—' : (up ? '↑' : '↓');
      return `<div class="mc-row">
        <span class="mc-n">${name}</span>
        <b>${fmt(cur)}</b>
        <em class="${diff === 0 ? '' : (good ? 'good' : 'bad')}">${arrow} ${diff === 0 ? '和上月持平' : '上月 ' + fmt(prev)}</em>
      </div>`;
    }).join('');
    return `<div class="card card-pad mt16">
      <div class="card-head"><h3>${key.replace('-', ' 年 ')} 月 vs 上月 <span class="hint">只比已经过去的部分</span></h3>
        <span class="small muted">${key} 截至 ${U.fmtShort(iso)}</span></div>
      <div class="mc-grid">${rows}</div>
    </div>`;
  },

  reportText() {
    const iso = U.todayISO();
    const n = 7;
    const days = [];
    for (let i = n - 1; i >= 0; i--) days.push(U.addDays(iso, -i));
    const mins = days.reduce((s, d) => s + this.dayStudy(d), 0);
    const core = this._core();
    const from = U.addDays(iso, -6);
    const focus = core.focusAll.filter(f => f.date >= from);
    const money = this._moneyOf(iso.slice(0, 7));
    const hs = DB.state.habits;
    const habitBits = hs.map(h => `${h.name} : ${DB.habitRate(h.id, 7).hit}/7 天`).join('；') || '还没建习惯';
    const openTasks = core.tasksAll.filter(t => t.status !== 'done');
    const doneTasks = core.tasksDone;
    const lines = [
      `这周（${U.fmtShort(days[0])}–${U.fmtShort(days[6])}）小结`,
      `· 投入 ${(mins / 60).toFixed(1)} 小时，日均 ${(mins / 60 / 7).toFixed(1)} 小时`,
      `· 专注 ${focus.length} 轮，共 ${U.fmtDur(focus.reduce((s, f) => s + f.min, 0))}`,
      `· 任务：完成 ${doneTasks} 个，还有 ${openTasks.length} 个在做${openTasks.length ? '（' + openTasks.slice(0, 3).map(t => t.title).join('、') + '）' : ''}`,
      `· 习惯：${habitBits}`,
      `· 本月花销 ¥${money.out.toFixed(2)}${Number(DB.state.settings.moneyBudget) ? '，预算 ¥' + DB.state.settings.moneyBudget : ''}`,
      `· 下周重点：（在这里补一句你自己的想法）`
    ];
    return lines.join('\n');
  },

  actions: {
    'time.add': () => {
      const now = new Date();
      const date = U.todayISO();
      const time = U.pad2(now.getHours()) + ':' + U.pad2(now.getMinutes());
      const tasks = DB.state.tasks.filter(t => t.status !== 'done').slice(0, 60);
      U.modal({
        title: '补记一段时间',
        body: `<div class="grid g2" style="gap:10px">
            <label class="field"><span>日期</span><input type="date" id="taDate" value="${date}"></label>
            <label class="field"><span>开始时间</span><input type="time" id="taTime" value="${time}"></label>
          </div>
          <div class="grid g2" style="gap:10px">
            <label class="field"><span>时长（分钟）</span><input type="number" id="taMin" min="1" max="720" step="5" value="25"></label>
            <label class="field"><span>关联任务（可选）</span><select id="taTask"><option value="">不关联</option>${tasks.map(t => `<option value="${t.id}">${U.esc(t.title)}</option>`).join('')}</select></label>
          </div>
          <label class="field"><span>做了什么</span><input id="taTitle" maxlength="40" placeholder="例如：复习数据结构第 3 章"></label>
          <label class="field"><span>备注（可选）</span><input id="taNote" maxlength="120" placeholder="卡在哪、下次从哪继续"></label>
          <p class="small muted" style="margin:2px 0 0">补记会进入时间台账；关联任务时，任务的已用时长也会同步增加。</p>`,
        footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="taSave">记下</button>`,
        onMount(el, close) {
          U.$('#taSave', el).onclick = () => {
            const d = U.$('#taDate', el).value;
            const tm = U.$('#taTime', el).value;
            const min = Number(U.$('#taMin', el).value);
            const taskId = U.$('#taTask', el).value;
            const title = U.$('#taTitle', el).value.trim();
            if (!d || !tm || !isFinite(min) || min < 1 || min > 720) { U.toast('日期、时间和时长要填对', 'warn'); return; }
            const start = new Date(d + 'T' + tm + ':00');
            if (isNaN(start.getTime())) { U.toast('开始时间不对', 'warn'); return; }
            const task = taskId ? DB.state.tasks.find(t => t.id === taskId) : null;
            DB.logFocus(min, title || (task && task.title) || '补记一段', {
              date: d, startedAt: start.getTime(), endedAt: start.getTime() + min * 60000,
              taskId: taskId || null, course: task ? task.course : '', source: 'manual',
              note: U.$('#taNote', el).value.trim()
            });
            if (task) DB.updateTask(task.id, { spent: Math.round(((Number(task.spent) || 0) + min) * 10) / 10 });
            DB.commit();
            close(); App.render();
            U.toast(`已补记 ${U.fmtDur(min)}`, 'ok');
          };
        }
      });
    },
    'time.del': async (el) => {
      const f = (DB.state.focusLog || []).find(x => x && x.id === el.dataset.id);
      if (!f) return;
      const ok = await U.confirmBox('删掉这条时间记录？', `${f.title || '专注'} · ${U.fmtDur(f.min)}。如果关联了任务，任务的已用时长也会减回去。`, { okText: '删掉' });
      if (!ok) return;
      if (f.taskId) {
        const t = DB.state.tasks.find(x => x.id === f.taskId);
        if (t) DB.updateTask(t.id, { spent: Math.max(0, (Number(t.spent) || 0) - (Number(f.min) || 0)) });
      }
      DB.state.focusLog = DB.state.focusLog.filter(x => x !== f);
      DB.commit();
      App.render();
      U.toast('记录已删掉', 'ok');
    },
    'stats.range': (el) => { ViewStats._range = Number(el.dataset.n) || 14; App.render(); },
    'stats.applyRatio': (el) => {
      const r = Math.min(2, Math.max(0.8, Number(el.dataset.r) || 1));
      DB.state.settings.buffer = Math.round(r * 10) / 10;
      DB.commit();
      Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast(`已按历史把时长系数改成 ×${DB.state.settings.buffer.toFixed(1)}，并重新排期`, 'ok');
    },
    'stats.copy': async () => {
      const ok = await U.copyText(ViewStats.reportText());
      U.toast(ok ? '这周小结已复制到剪贴板' : '复制失败，点「生成回顾」里也能复制', ok ? 'ok' : 'warn');
    },
    'stats.report': () => {
      const text = ViewStats.reportText();
      U.modal({
        title: '这周小结',
        wide: true,
        body: `<textarea id="rpText" rows="9" style="width:100%;border:1px solid var(--line);border-radius:12px;padding:12px 14px;line-height:1.9;background:var(--panel-2);resize:vertical">${U.esc(text)}</textarea>
          <p class="small muted mt12">可以直接改，改完点复制。想让它更像说话，点下面的「让模型润色」。</p>`,
        footer: `<button class="btn" data-modal-close>关掉</button>
          ${window.ZXT_DESKTOP ? `<button class="btn" id="rpSave">存成文件</button>` : ''}
          <button class="btn" id="rpPolish">让模型润色</button>
          <button class="btn btn-primary" id="rpCopy">复制</button>`,
        onMount(el, close) {
          const ta = U.$('#rpText', el);
          const saveBtn = U.$('#rpSave', el);
          if (saveBtn) saveBtn.onclick = () => {
            if (!window.ZxtDesk || !window.ZxtDesk.saveText) { U.toast('桌面版才能存到本机', 'warn'); return; }
            window.ZxtDesk.saveText('这周小结-' + U.todayISO() + '.md', ta.value, (st, p) => {
              if (st === 'ok') U.toast('已存到数据目录的 exports 文件夹', 'ok');
              else U.toast('没存成：' + (p || '未知原因'), 'warn');
            });
          };
          U.$('#rpCopy', el).onclick = () => {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(ta.value).then(() => U.toast('已复制', 'ok'), () => { ta.select(); document.execCommand('copy'); U.toast('已复制', 'ok'); });
            } else { ta.select(); document.execCommand('copy'); U.toast('已复制', 'ok'); }
          };
          U.$('#rpPolish', el).onclick = async () => {
            const btn = U.$('#rpPolish', el);
            btn.disabled = true; btn.textContent = '润色中…';
            try {
              const r = await LLM.call({
                system: '把用户这周的小结整理成一段自然、克制的中文回顾，200 字以内。保留所有数字，不要编造，不要客套和鼓励式套话，最后一句给一个具体可执行的建议。',
                user: ta.value, temperature: 0.6, maxTokens: 500, purpose: '周报润色'
              });
              ta.value = r.text.trim();
              U.toast('已用 ' + r.provider.name + ' 润色', 'ok');
            } catch (e) {
              U.toast('模型用不了，保留本地版本', 'warn');
            } finally { btn.disabled = false; btn.textContent = '让模型润色'; }
          };
        }
      });
    },
    'stats.peakUse': (el) => {
      const s = DB.state.settings;
      const st = Math.min(21, Math.max(0, Number(el.dataset.s) || 9));
      s.peakStart = U.toTime(st * 60);
      s.peakEnd = U.toTime((st + 3) * 60);
      s.peakOn = true;
      DB.commit();
      if (typeof Engine !== 'undefined') Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast(`以后的排期会优先占 ${s.peakStart}–${s.peakEnd}`, 'ok');
    },
    'stats.peakOff': () => {
      DB.state.settings.peakOn = false;
      DB.commit();
      if (typeof Engine !== 'undefined') Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast('已改成全天平均分配', 'ok');
    },
    'stats.peakEdit': () => {
      const s = DB.state.settings;
      U.modal({
        title: '自己指定高效时段',
        body: `<div class="row" style="gap:10px">
            <label class="field" style="flex:1"><span>从</span><input type="time" id="pkA" value="${U.esc(s.peakStart || '09:00')}"></label>
            <label class="field" style="flex:1"><span>到</span><input type="time" id="pkB" value="${U.esc(s.peakEnd || '11:00')}"></label>
          </div>
          <p class="small muted" style="margin:0">这段时间会先用来排最紧、最长的任务；其余时间照样排，只是排在后面。</p>`,
        footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="pkSave">就这段</button>`,
        onMount(el, close) {
          U.$('#pkSave', el).onclick = () => {
            const a = U.$('#pkA', el).value, b = U.$('#pkB', el).value;
            if (!a || !b || U.toMin(b) <= U.toMin(a)) { U.toast('结束时间要晚于开始', 'warn'); return; }
            s.peakStart = a; s.peakEnd = b; s.peakOn = true;
            DB.commit();
            if (typeof Engine !== 'undefined') Engine.replan({ manual: true, quiet: true });
            close(); App.render();
            U.toast(`已设为 ${a}–${b}`, 'ok');
          };
        }
      });
    }
  }
};