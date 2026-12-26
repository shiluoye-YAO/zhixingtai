/* ============ 今日 ============ */
const ViewToday = {
  render() {
    const s = DB.state.settings;
    const st = DB.stats();
    const iso = U.todayISO();
    const todayBusy = (s.busyDays || []).indexOf(iso) >= 0;
    const lunToday = s.lunarOn === false ? '' : U.lunar(iso, true);
    const festToday = s.lunarOn === false ? '' : U.festival(iso);
    const jqToday = s.lunarOn === false ? '' : U.jieqi(iso);
    const hour = new Date().getHours();
    const hello = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    const who = s.userName ? '，' + s.userName : '';
    const rate = s.dailyStudyMax ? Math.min(100, Math.round(st.studyMin / s.dailyStudyMax * 100)) : 0;
    /* 今日总排 = 手动日程 + 自动排期；本周也按全部日程算，和日历页对得上 */
    const dayMin = st.today.reduce((a, x) => a + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
    let weekMin = 0;
    const monday = U.addDays(iso, -((new Date(iso + 'T00:00:00').getDay() + 6) % 7));
    for (let i = 0; i < 7; i++) DB.eventsOn(U.addDays(monday, i)).forEach(({ ev }) => { weekMin += Math.max(0, U.toMin(ev.end) - U.toMin(ev.start)); });
    const weekGoal = Number(s.weekGoal) || 0;
    const weekMinTxt = U.fmtDur(weekMin);
    const weekGoalTxt = weekGoal
      ? (weekMin / 60 >= weekGoal ? `本周 ${weekGoal}h 目标已达成` : `本周目标 ${weekGoal}h · 还差 ${(weekGoal - weekMin / 60).toFixed(1)}h`)
      : '本周已排';
    const nowMin = hour * 60 + new Date().getMinutes();
    const nextEv = st.today.find(x => U.toMin(x.ev.start) > nowMin);
    const nextLine = nextEv
      ? `<span class="hn-k">下一件事</span> <b>${U.esc(nextEv.ev.start)}</b>「${U.esc(nextEv.ev.title)}」<span class="hn-rest">· 还有 ${U.fmtDur(U.toMin(nextEv.ev.start) - nowMin)}</span>`
      : (st.today.length ? '今天的日程都已经开始了' : '今天还没有安排，随时往底部输入框说一句');

    /* 现在该做什么：此刻在干嘛、接下来空多久、空档里先动哪件 */
    const nowEv = st.today.find(x => U.toMin(x.ev.start) <= nowMin && nowMin < U.toMin(x.ev.end));
    const nxEv = st.today.find(x => U.toMin(x.ev.start) > nowMin);
    /* 地点做成可点链接：填网址直接打开，填地点用高德搜 */
    const placeLink = (p) => {
      const v = String(p || '').trim();
      if (!v) return '';
      const url = /^https?:\/\//i.test(v)
        ? v
        : 'https://uri.amap.com/search?keyword=' + encodeURIComponent(v) + '&city=' + encodeURIComponent(s.city || '福州');
      return ' · <a class="ev-place" href="' + U.esc(url) + '" target="_blank" rel="noopener" title="打开地点">' + U.esc(v) + '</a>';
    };
    const dayEndM = U.toMin(s.dayEnd || '22:30');
    const gapMin = nxEv ? U.toMin(nxEv.ev.start) - nowMin : dayEndM - nowMin;
    const openTasks = DB.state.tasks.filter(t => t.status !== 'done');
    const rank = t => {
      const d = t.due ? U.diffDays(t.due, iso) : 999;
      return [d < 0 ? 0 : 1, d, -(t.priority || 0)];
    };
    openTasks.sort((a, b) => {
      const ra = rank(a), rb = rank(b);
      return (ra[0] - rb[0]) || (ra[1] - rb[1]) || (ra[2] - rb[2]);
    });
    const topTask = openTasks[0];
    const pickT = ev => (ev && ev.auto && ev.auto.taskId) ? DB.state.tasks.find(t => t.id === ev.auto.taskId) : null;
    const focusTask = pickT(nowEv) || topTask;
    const focusLeft = focusTask ? Math.max(10, (Number(focusTask.est) || 25) - (Number(focusTask.spent) || 0)) : 25;
    const focusMin = Math.max(10, Math.min(50, focusLeft));
    const dayStartM = U.toMin(s.dayStart || '08:00');
    const firstAt = nxEv && nxEv.ev.start && nxEv.ev.start !== (s.dayStart || '08:00') ? ' ' + U.esc(nxEv.ev.start) : '';
    let ncTitle, ncSub;
    if (!nowEv && nowMin < dayStartM) {
      ncTitle = '现在还是你的缓冲时间';
      ncSub = nxEv
        ? `今天 ${U.esc(s.dayStart || '08:00')} 开始，第一件是${firstAt}「${U.esc(nxEv.ev.title)}」${placeLink(nxEv.ev.place)}；想提前动就点右边`
        : `今天 ${U.esc(s.dayStart || '08:00')} 才开始安排，先吃个早饭也行`;
    } else if (nowEv) {
      ncTitle = '现在在：' + U.esc(nowEv.ev.title || '未命名');
      ncSub = `${U.esc(nowEv.ev.start)}–${U.esc(nowEv.ev.end)} · 还剩 ${U.fmtDur(U.toMin(nowEv.ev.end) - nowMin)}${placeLink(nowEv.ev.place)}`;
    } else if (nxEv && gapMin >= 20) {
      ncTitle = `接下来 ${U.fmtDur(gapMin)} 是空的`;
      ncSub = topTask
        ? `先做「${U.esc(topTask.title)}」，${focusMin} 分钟，${U.esc(nxEv.ev.start)} 前能收住`
        : `到 ${U.esc(nxEv.ev.start)} 之前没有安排，歇一会儿也行`;
    } else if (topTask) {
      ncTitle = '现在没排期，手上还有 ' + openTasks.length + ' 件没做完';
      ncSub = `最该先动的是「${U.esc(topTask.title)}」${topTask.due ? ' · 截止 ' + U.fmtShort(topTask.due) + (topTask.dueTime ? ' ' + topTask.dueTime : '') : ''}`;
    } else {
      ncTitle = '现在空着';
      ncSub = '没有未完成的任务，歇着也不算偷懒';
    }
    const ncActs = [
      `<button class="btn btn-sm" data-act="today.break" title="5 分钟休息计时，时间到会提醒">☕ 休息 5 分钟</button>`,
      focusTask ? `<button class="btn btn-sm btn-primary" data-act="today.focus" data-id="${focusTask.id}" data-min="${focusMin}">开始 ${focusMin} 分钟</button>` : '',
      (nxEv && gapMin >= 20) ? `<button class="btn btn-sm" data-act="today.use" data-date="${iso}" data-a="${U.toTime(nowMin)}" data-b="${U.esc(nxEv.ev.start)}">把这段用起来</button>` : '',
      topTask ? `<button class="btn btn-sm" data-act="nav.goto" data-view="study">看全部任务</button>` : ''
    ].join('');
    const nowCard = `<div class="now-card">
      <div class="nc-l"><span class="nc-k">此刻</span><b>${ncTitle}</b><span>${ncSub}</span></div>
      <div class="nc-r">${ncActs}</div>
    </div>`;

    const repTag = (ev) => {
      const r = ev.repeat;
      if (!r) return '';
      if (r.daily) return '<span class="tag small">每天</span>';
      if (r.biweekly) return '<span class="tag small">每两周</span>';
      if (r.weekly) return '<span class="tag small">每周</span>';
      if (r.monthly) return '<span class="tag small">每月</span>';
      if (r.weekday) return '<span class="tag small">工作日</span>';
      return '';
    };

    const evHtml = st.today.length ? `<div class="timeline">${st.today.map((x, i) => {
      const nowMin = hour * 60 + new Date().getMinutes();
      const isNow = U.toMin(x.ev.start) <= nowMin && nowMin < U.toMin(x.ev.end);
      const isPast = U.toMin(x.ev.end) <= nowMin;
      const nxt = st.today[i + 1];
      const gap = nxt ? U.toMin(nxt.ev.start) - U.toMin(x.ev.end) : 0;
      const cc = x.ev.auto && x.ev.auto.course ? U.courseColor(x.ev.auto.course) : '';
      const gapRow = gap >= 45 ? `<div class="tl-gap">
          <span>空着 ${U.fmtDur(gap)}</span>
          <button class="btn btn-sm" data-act="today.use" data-date="${iso}" data-a="${x.ev.end}" data-b="${nxt.ev.start}">补一件</button>
        </div>` : '';
      return `<div class="tl-item ${isNow ? 'is-now' : isPast ? 'is-past' : ''}${cc ? ' has-cc' : ''}"${cc ? ` style="--cc:${cc}"` : ''}
        ${x.ev.auto ? `data-act="task.edit" data-id="${(x.ev.auto && x.ev.auto.taskId) || ''}"` : `data-act="event.edit" data-id="${x.ev.id}"`}
        title="${x.ev.auto ? '点一下改这个任务（时长、截止）' : '点一下改这条日程'}">
        <div class="tl-time">${U.esc(x.ev.start)}</div>
        <div class="tl-body">
          <div class="t">${U.esc(x.ev.title || '未命名')} ${x.series ? repTag(x.ev) : ''}</div>
          <div class="m">${U.esc(x.ev.start)}–${U.esc(x.ev.end)}${x.ev.place ? ' · ' + U.esc(x.ev.place) : ''}${x.ev.type ? ' · ' + U.esc(x.ev.type) : ''}</div>
        </div>
        ${x.ev.auto && x.ev.auto.taskId ? `<button class="tl-focus" data-act="today.focus" data-id="${x.ev.auto.taskId}" title="从此刻起开始专注这个任务">专注</button>` : ''}
      </div>${gapRow}`;
    }).join('')}</div>` : `<div class="empty"><b>今天还没有安排</b>在底部输入框说一句，比如「今天下午三点读 40 分钟文献」，它会自己排进来</div>`;

    /* 本周节奏：7 根柱子，看出哪天最满，点一下直接跳到那天 */
    const week = [];
    const wkMonday = U.addDays(iso, -((new Date(iso + 'T00:00:00').getDay() + 6) % 7));
    for (let i = 0; i < 7; i++) {
      const d = U.addDays(wkMonday, i);
      const evMin = DB.eventsOn(d).filter(x => !x.ev.auto).reduce((a, x) => a + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
      const study = DB.autoEvents(d).filter(e => e.date === d).reduce((a, e) => a + Math.max(0, U.toMin(e.end) - U.toMin(e.start)), 0);
      week.push({ d, evMin, study, total: evMin + study });
    }
    const maxTotal = Math.max(240, ...week.map(w => w.total));
    const wkHtml = week.map(w => {
      const h = Math.round(w.total / maxTotal * 100);
      const evPct = w.total ? Math.max(w.evMin > 0 ? 4 : 0, Math.round(w.evMin / w.total * h)) : 0;
      const stPct = Math.max(0, h - evPct);
      return `<button class="wk-col ${w.d === iso ? 'on' : ''}" data-act="nav.goto" data-view="calendar" data-date="${w.d}" title="${U.fmtCN(w.d)}：日程 ${w.evMin} 分钟，自动安排 ${Math.round(w.study)} 分钟">
        <span class="wk-bar"><i class="wk-st" style="height:${stPct}%;bottom:${evPct}%"></i><i class="wk-ev" style="height:${evPct}%"></i></span>
        <b>${U.WD[U.weekday(w.d)].replace('周', '')}</b>
        <em>${w.total ? Math.round(w.total / 60) + 'h' : '—'}</em>
      </button>`;
    }).join('');

    /* 接下来三天：不用切日历，也知道明天后天大概什么强度 */
    const next3 = [1, 2, 3].map((off, i) => {
      const d = U.addDays(iso, off);
      const es = DB.eventsOn(d).sort((a, b) => U.toMin(a.ev.start) - U.toMin(b.ev.start));
      const due = DB.state.tasks.filter(t => t.status !== 'done' && t.due === d);
      const mins = es.reduce((a, x) => a + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
      const label = i === 0 ? '明天' : i === 1 ? '后天' : '大后天';
      const txt = es.length
        ? es.slice(0, 2).map(x => `${x.ev.start} ${x.ev.title || '未命名'}`).join(' · ') + (es.length > 2 ? ` 等 ${es.length} 项` : '')
        : '还没有安排';
      return `<div class="mini-item link" data-act="nav.goto" data-view="calendar" data-date="${d}" title="点一下看 ${U.fmtCN(d)} 的安排">
        <span class="dot ${due.length ? 'hi' : es.length ? 'mid' : 'lo'}"></span>
        <div class="txt"><b>${label} · ${U.fmtShort(d)} ${U.WD[U.weekday(d)]}</b><span>${U.esc(txt)}${due.length ? ' · ' + due.length + ' 个任务截止' : ''}</span></div>
        <span class="tag">${mins ? U.fmtDur(mins) : '空'}</span>
      </div>`;
    }).join('');

    const dueTasks = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due <= iso)
      .sort((a, b) => {
        if (a.due !== b.due) return a.due < b.due ? -1 : 1;
        return String(a.dueTime || '23:59').localeCompare(String(b.dueTime || '23:59'));
      });
    const taskHtml = dueTasks.length ? dueTasks.map(t => `
      <div class="mini-item">
        <span class="dot ${t.priority === 0 ? 'hi' : t.priority === 2 ? 'lo' : 'mid'}"></span>
        <div class="txt"><b>${U.esc(t.title)}</b><span>${U.esc(t.course)} · 预计 ${U.fmtDur(t.est)} · ${t.due < iso ? '已逾期' : '今天到期'}${t.dueTime ? ' ' + t.dueTime : ''}</span></div>
        <button class="icon-btn" data-act="task.done" data-id="${t.id}" title="标记完成" aria-label="标记完成">✓</button>
      </div>`).join('') : `<div class="empty" style="padding:20px">今天没有到期的任务，状态不错</div>`;

    const pinned = DB.state.notes.filter(n => !n.done && (n.pinned || (n.due && n.due <= iso) || (n.remindAt && String(n.remindAt).slice(0, 10) === iso))).slice(0, 4);
    const noteHtml = pinned.length ? pinned.map(n => `
      <div class="mini-item">
        <button type="button" class="chk ${n.done ? 'on' : ''}" data-act="note.toggle" data-id="${n.id}" aria-pressed="${n.done ? 'true' : 'false'}" aria-label="${n.done ? '标记为未完成' : '标记为完成'}">✓</button>
        <div class="txt"><b>${U.esc(n.title)}</b><span>${U.esc((n.content || '').slice(0, 40))}${n.due ? ' · ' + U.fmtShort(n.due) : ''}</span></div>
      </div>`).join('') : `<div class="empty" style="padding:20px">没有置顶的注意事项</div>`;

    return `
    <div class="hero">
      <div class="hero-actions">
        <button class="hero-copy" data-act="today.copy" title="复制成文字，发微信/贴笔记都行">复制速览</button>
        <button class="hero-copy" data-act="today.speak" title="用系统语音把今天的安排读出来，再点一次停止">🔊 朗读</button>
        ${window.ZXT_DESKTOP ? `<button class="hero-copy" data-act="today.mini" title="收成右下角的小窗，随时看此刻做什么；再点一次还原">◱ 小窗</button>` : ''}
      </div>
      <h2>${hello}${U.esc(who)}，${U.fmtCN(iso)}${lunToday ? ` <span class="muted" style="font-size:13px;font-weight:500;white-space:nowrap">农历 ${U.esc(lunToday)}${(festToday || jqToday) ? ' · ' + U.esc(festToday || jqToday) : ''}</span>` : ''}</h2>
      <p>${st.today.length} 项日程 · ${(() => { const od = dueTasks.filter(t => t.due < iso).length; return od ? `${od} 个已逾期 · ` : ''; })()}${dueTasks.filter(t => !(t.due < iso)).length} 个任务今天到期 · ${st.openNotes.length} 条未完成事项 · 自动排期${s.autoPlan ? '运行中' : '已暂停'}</p>
      <div class="hero-next">${nextLine}</div>
      <div class="hero-side">
        ${this.countdownLine()}
        <div class="hero-wx" id="wxChip"></div>
      </div>
      ${nowCard}
      <div class="hero-stats">
        <div class="hs" title="今天所有日程加起来（手动 + 自动）"><b>${U.fmtDur(dayMin)}</b><span>今日日程</span></div>
        <div class="hs" title="自动排期占每天上限的比例"><b>${rate}%</b><span>自动排期占比</span></div>
        <div class="hs"><b>${st.doneTasks}/${st.totalTasks}</b><span>任务完成</span></div>
        <div class="hs"><b>${weekMinTxt}</b><span>${weekGoalTxt}</span></div>
      </div>
    </div>

    ${todayBusy ? `<div class="busy-banner">
      <span class="bb-ico">⏸</span>
      <div><b>今天设成了不排期</b><span>自动安排不会落到今天，手动的日程照常保留；想恢复就点右边。</span></div>
      <button class="btn btn-sm" data-act="today.unbusy">恢复今天排期</button>
    </div>` : ''}

    ${(() => {
        const ot = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due < iso);
        const on = DB.state.notes.filter(n => !n.done && n.due && n.due < iso);
        if (!ot.length && !on.length) return '';
        const names = ot.concat(on).slice(0, 3).map(x => '「' + U.esc((x.title || '').slice(0, 18)) + '」').join('、');
        const more = (ot.length + on.length) > 3 ? ` 等 ${ot.length + on.length} 条` : '';
        return `<div class="late-bar">
          <span class="lb-ico">!</span>
          <div class="lb-txt"><b>有 ${ot.length ? ot.length + ' 个任务' : ''}${ot.length && on.length ? '、' : ''}${on.length ? on.length + ' 条事项' : ''}已经过期了</b>
            <span>${names}${more} —— 拖下去会一直压着你，要么做完，要么把截止往后挪。</span></div>
          <button class="btn btn-sm btn-primary" data-act="today.slideAll" title="把这些过期的截止日改成今天，重新排进日程">顺延到今天</button>
          ${ot.length ? `<button class="btn btn-sm" data-act="today.pushTomorrow" title="今天也排不下的话，把过期任务往后挪一天">挪到明天</button>` : ''}
          <button class="btn btn-sm" data-act="nav.goto" data-view="${ot.length ? 'study' : 'notes'}">${ot.length ? '去处理任务' : '看事项'}</button>
        </div>`;
      })()}

    <div class="card card-pad mt16 wk-card">
      <div class="card-head">
        <h3>这周的节奏 <span class="hint">柱高＝当天总时长，深色是日程，浅色是自动排的</span></h3>
        <button class="btn btn-sm" data-act="nav.goto" data-view="plan">看排期</button>
      </div>
      <div class="wk-strip">${wkHtml}</div>
    </div>

    <div class="card card-pad mt16">
      <div class="card-head">
        <h3>接下来三天 <span class="hint">点一天直接跳到那天的安排</span></h3>
        <button class="btn btn-sm" data-act="nav.goto" data-view="calendar">打开日历</button>
      </div>
      <div class="mini-list">${next3}</div>
    </div>

    <div class="grid g2 mt16 today-grid" style="grid-template-columns:1.35fr 1fr">
      <div class="card card-pad today-timeline">
        <div class="card-head">
          <h3>今日时间线</h3>
          <div class="row" style="gap:6px">
            <button class="btn btn-sm" data-act="today.share" title="预览今天的安排图，可保存或复制后发群">分享图</button>
            <button class="btn btn-sm" data-act="event.new" data-date="${iso}">＋ 加日程</button>
          </div>
        </div>
        ${evHtml}
      </div>

      <div style="display:flex;flex-direction:column;gap:16px">
        ${this.lifeCard(iso)}
        ${this.freeCard(iso)}
        ${(typeof Countdown !== 'undefined') ? Countdown.card() : ''}
        <div class="card card-pad">
          <div class="card-head"><h3>今天要完成 <span class="hint">按优先级排序</span></h3>
            <button class="btn btn-sm" data-act="nav.goto" data-view="study">全部</button></div>
          <div class="mini-list">${taskHtml}</div>
        </div>
        <div class="card card-pad">
          <div class="card-head"><h3>注意事项</h3>
            <button class="btn btn-sm" data-act="note.new">＋ 记录</button></div>
          <div class="mini-list">${noteHtml}</div>
        </div>
      </div>
    </div>

    ${(() => {
      const ns = (DB.state.notices || []).filter(n => U.isoDate(new Date(Number(n.at) || 0)) === iso).slice(0, 3);
      if (!ns.length) return '';
      return `<div class="card card-pad mt16">
        <div class="card-head"><h3>最近提醒 <span class="hint">弹过的都留在这儿，错过能补</span></h3>
          <button class="btn btn-sm" data-act="data.notices">全部</button></div>
        <div class="mini-list">${ns.map(n => {
          const d = new Date(Number(n.at) || 0);
          const hm = U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes());
          return `<div class="mini-item"><span class="dot mid"></span>
            <div class="txt"><b>${U.esc(n.title || '提醒')}</b><span>${hm} · ${U.esc(n.body || '')}</span></div></div>`;
        }).join('')}</div>
      </div>`;
    })()}

    <div class="card card-pad mt16">
      <div class="card-head">
        <h3>今日建议 <span class="hint">由模型生成，优先用免费额度</span></h3>
        <div class="row">
          <button class="btn btn-sm" data-act="today.advice">重新生成</button>
        </div>
      </div>
      <div id="adviceBox" style="font-size:13px;line-height:1.85;color:var(--text-2);white-space:pre-wrap">${U.esc(this._advice || Planner.localAdvice(iso))}</div>
    </div>

    ${this.reviewCard(iso)}
  </div>`;
  },

  /* 收工复盘：今天到底干了什么，一条一条摆出来，顺手就能写成笔记 */
  reviewCard(iso) {
    const doneToday = DB.state.tasks.filter(t => t.status === 'done' && t.doneAt === iso);
    const fc = DB.state.focusLog.filter(f => f.date === iso);
    const focusMin = fc.reduce((a, f) => a + f.min, 0);
    const evs = DB.eventsOn(iso).map(x => x.ev).filter(e => !e.auto);
    const past = evs.filter(e => U.toMin(e.end) <= U.toMin(U.toTime(new Date().getHours() * 60 + new Date().getMinutes())));
    const left = DB.state.tasks.filter(t => t.status !== 'done');
    const late = left.filter(t => t.due && t.due < iso).length;
    const tom = U.addDays(iso, 1);
    const tomEv = DB.eventsOn(tom).map(x => x.ev).filter(e => e.start).sort((a, b) => U.toMin(a.start) - U.toMin(b.start))[0];
    const doneTip = doneToday.length ? doneToday.slice(0, 3).map(t => '「' + U.esc(t.title.slice(0, 14)) + '」').join('、') : '还没打勾的任务';
    return `<div class="card card-pad mt16 rv-card">
      <div class="card-head">
        <h3>收工复盘 <span class="hint">今天的账，一目了然</span></h3>
        <div class="row">
          <button class="btn btn-sm" data-act="today.reviewNote">写成复盘笔记</button>
          ${late ? `<button class="btn btn-sm" data-act="today.pushTomorrow" title="把今天没做完的截止日挪到明天">没做完的挪到明天</button>` : ''}
        </div>
      </div>
      <div class="rv-grid">
        <div class="rv-cell"><b>${doneToday.length}</b><span>今天完成的任务</span><em>${doneTip}</em></div>
        <div class="rv-cell"><b>${U.fmtDur(focusMin)}</b><span>专注时长</span><em>${fc.length ? fc.length + ' 轮 · ' + U.esc((fc[0].title || '未命名').slice(0, 12)) : '还没开始专注'}</em></div>
        <div class="rv-cell"><b>${past.length}/${evs.length}</b><span>日程走完了几项</span><em>${evs.length ? (evs.length - past.length ? '还剩 ' + (evs.length - past.length) + ' 项没到点' : '全部走完') : '今天没排日程'}</em></div>
        <div class="rv-cell"><b>${left.length}</b><span>手上还压着的</span><em>${late ? late + ' 个已经过期' : '没有逾期的'}</em></div>
      </div>
      <div class="rv-next">明天第一件事：${tomEv ? `<b>${U.esc(tomEv.start)} ${U.esc(tomEv.title)}</b>` : '<b>还没排</b>'}　·　${left.length ? `建议明早就动 <b>${U.esc((left.sort((a, b) => (a.due || '9').localeCompare(b.due || '9'))[0].title || '').slice(0, 20))}</b>` : '任务清空了，放心收工'}</div>
    </div>`;
  },

  /* hero 里的一行倒数日：只挑最近的那个，不抢戏 */
  countdownLine() {
    if (typeof DB.countdownList !== 'function') return '';
    const s = DB.state.settings || {};
    if (s.countdownShow === false) return '';
    const list = DB.countdownList().filter(x => x.days >= 0);
    if (!list.length) return '';
    const c = list[0];
    const d = Number(c.days);
    const when = d === 0 ? '就是今天' : `还有 ${d} 天`;
    return `<div class="hero-cd"><span class="hc-ico">${U.esc(c.icon || '⏳')}</span>
      <span class="hc-t">${U.esc(c.title || '重要日子')}</span>
      <b>${when}</b>
      <em>${c.nextDate}${c.yearly ? ' · 每年' : ''}</em>
    </div>`;
  },

  /* 今天的日常：习惯打卡 + 今日花销，一屏能点完 */
  lifeCard(iso) {
    const hs = DB.state.habits || [];
    const hDone = hs.filter(h => DB.isChecked(h.id, iso)).length;
    const today = (DB.state.money || []).filter(m => m.date === iso);
    const spend = today.filter(m => m.type !== 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
    if (!hs.length && !today.length) return '';
    const chips = hs.map(h => {
      const on = DB.isChecked(h.id, iso);
      return `<button class="td-h ${on ? 'on' : ''}" data-act="habit.check" data-id="${h.id}" title="${on ? '取消打卡' : '打卡'}">${U.esc(h.icon || '✅')} ${U.esc(h.name)}${on ? ' ✓' : ''}</button>`;
    }).join('');
    return `<div class="card card-pad td-life">
      <div class="card-head"><h3>今天的日常 <span class="hint">${hs.length ? hDone + '/' + hs.length + ' 已打卡' : '还没建习惯'}</span></h3>
        <div class="row" style="gap:6px">
          <button class="btn btn-sm" data-act="nav.goto" data-view="habit">习惯</button>
          <button class="btn btn-sm" data-act="nav.goto" data-view="money">记一笔</button>
        </div>
      </div>
      ${chips ? `<div class="td-habits">${chips}</div>` : '<p class="small muted" style="margin:0">去「习惯」加两个想坚持的小事，之后点一下就打卡。</p>'}
      <div class="td-money"><span>今天花了</span><b>¥${spend.toFixed(2)}</b><em>${today.length ? today.length + ' 笔' : '还没记'}</em></div>
    </div>`;
  },

  /* 今天还剩哪几段空档：从此刻算到晚上收工，给 30 分钟以上的 */
  freeCard(iso) {
    if (iso !== U.todayISO()) return '';
    const s = DB.state.settings || {};
    const endMin = U.toMin(s.dayEnd || '22:30');
    const now = new Date();
    let cur = Math.max(now.getHours() * 60 + now.getMinutes(), U.toMin(s.dayStart || '08:00'));
    cur = Math.ceil(cur / 10) * 10;
    if (cur >= endMin) return '';
    const busy = DB.eventsOn(iso).map(x => [U.toMin(x.ev.start), U.toMin(x.ev.end)])
      .sort((a, b) => a[0] - b[0]);
    const slots = [];
    busy.forEach(([bs, be]) => {
      if (bs - cur >= 30) slots.push([cur, bs]);
      cur = Math.max(cur, be);
    });
    if (endMin - cur >= 30) slots.push([cur, endMin]);
    if (!slots.length) return '';
    const rows = slots.slice(0, 3).map(([a, b]) => `<div class="fc-row">
        <b>${U.toTime(a)}–${U.toTime(b)}</b>
        <span>${U.fmtDur(b - a)} 空着</span>
        <button class="btn btn-sm" data-act="today.use" data-date="${iso}" data-a="${U.toTime(a)}" data-b="${U.toTime(b)}">排点事</button>
      </div>`).join('');
    return `<div class="card card-pad fc-card">
      <div class="card-head"><h3>现在到收工 <span class="hint">还有 ${slots.length} 段空档</span></h3></div>
      ${rows}
      ${slots.length > 3 ? `<p class="small muted" style="margin:6px 0 0">再往后还有 ${slots.length - 3} 段，去「自动排期」看全貌。</p>` : ''}
    </div>`;
  },

  mount() { if (typeof Weather !== 'undefined') { try { Weather.ensure(); } catch (_) { } } },

  /* 生成一张竖版今日安排图：时间线 + 今天要交，发群或存手机都清楚 */
  shareCanvas() {
    const iso = U.todayISO();
    const evs = DB.eventsOn(iso).map(x => x.ev).sort((a, b) => U.toMin(a.start) - U.toMin(b.start));
    const due = DB.state.tasks.filter(t => t.status !== 'done' && t.due === iso)
      .sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1));
    const openTasks = DB.state.tasks.filter(t => t.status !== 'done')
      .sort((a, b) => String(a.due || '9999-99-99').localeCompare(String(b.due || '9999-99-99'))
        || (a.priority ?? 1) - (b.priority ?? 1));
    const taskList = due.length ? due : openTasks;
    const evRows = Math.min(7, evs.length);
    const taskRows = Math.min(4, taskList.length);
    const timelineH = evs.length ? evRows * 94 + (evs.length > 7 ? 28 : 0) : 96;
    const taskBlockH = taskList.length ? 34 + 18 + taskRows * 62 + 30 + (taskList.length > 4 ? 24 : 0) : 0;
    const W = 1080, pad = 64;
    const H = Math.max(1000, Math.min(1500, 344 + timelineH + 34 + taskBlockH + 78));
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const s = DB.state.settings || {};
    const dark = s.themeMode === 'dark' || (s.themeMode === 'auto' && (() => { try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch (_) { return false; } })());
    const accent = (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#5145e5').trim() || '#5145e5';
    const bg = dark ? '#101119' : '#f5f4ef';
    const card = dark ? '#1a1b25' : '#ffffff';
    const text = dark ? '#f2f1f7' : '#1a1922';
    const muted = dark ? '#8e8ca0' : '#8c8998';
    const line = dark ? 'rgba(255,255,255,.08)' : 'rgba(20,18,40,.08)';
    const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';
    const rr = (x, y, w, h, r) => {
      const k = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + k, y);
      ctx.arcTo(x + w, y, x + w, y + h, k);
      ctx.arcTo(x + w, y + h, x, y + h, k);
      ctx.arcTo(x, y + h, x, y, k);
      ctx.arcTo(x, y, x + w, y, k);
      ctx.closePath();
    };
    const clip = (str, px, maxW) => {
      let v = String(str || '');
      if (ctx.measureText(v).width <= maxW) return v;
      while (v.length && ctx.measureText(v + '…').width > maxW) v = v.slice(0, -1);
      return v + '…';
    };
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = dark ? 0.18 : 0.10;
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(W - 60, -30, 270, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(-90, H - 80, 230, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    const total = evs.reduce((a, e) => a + Math.max(0, U.toMin(e.end) - U.toMin(e.start)), 0);
    const lun = s.lunarOn === false ? '' : (U.lunar(iso, true) || '');
    const fest = s.lunarOn === false ? '' : (U.festival(iso) || U.jieqi(iso) || '');
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = muted; ctx.font = '500 24px ' + FONT;
    ctx.fillText('知 行 台  ·  D A I L Y', pad, 88);
    ctx.fillStyle = text; ctx.font = '700 66px ' + FONT;
    ctx.fillText('今天', pad, 176);
    ctx.fillStyle = muted; ctx.font = '400 26px ' + FONT;
    ctx.fillText(`${U.fmtCN(iso)}  ·  ${evs.length} 项日程  ·  ${U.fmtDur(total)}${due.length ? '  ·  ' + due.length + ' 个任务到期' : ''}`, pad, 222);
    if (lun || fest) {
      ctx.fillStyle = muted; ctx.font = '500 22px ' + FONT;
      ctx.fillText(`${lun}${fest ? (lun ? ' · ' : '') + fest : ''}`, pad, 258);
    }
    ctx.fillStyle = accent; rr(pad, 278, 76, 8, 4); ctx.fill();

    const top = 344, rowH = 94;
    ctx.fillStyle = text; ctx.font = '700 34px ' + FONT;
    ctx.fillText('今日时间线', pad, 320);
    if (!evs.length) {
      ctx.fillStyle = card; rr(pad, top, W - pad * 2, 92, 20); ctx.fill();
      ctx.fillStyle = muted; ctx.font = '400 25px ' + FONT;
      ctx.fillText('今天还没有安排，留白也是一种安排', pad + 28, top + 55);
    } else {
      evs.slice(0, 7).forEach((e, i) => {
        const y = top + i * rowH;
        const raw = String(e.title || '未命名');
        const au = e.auto || {};
        const overdue = au.overdue || raw.includes('（逾期）');
        const seg = (au.total > 1 && au.seg) ? [null, au.seg, au.total] : raw.match(/（第(\d+)\/(\d+)段）/);
        const title = raw.replace(/（逾期）/g, '').replace(/（第\d+\/\d+段）/g, '').trim() || '未命名';
        ctx.fillStyle = card; rr(pad, y, W - pad * 2, rowH - 10, 20); ctx.fill();
        const overdueColor = dark ? '#ff8a8a' : '#d94a4a';
        ctx.fillStyle = overdue ? overdueColor : accent; ctx.beginPath(); ctx.arc(pad + 34, y + 42, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = text; ctx.font = '700 26px ' + FONT;
        ctx.fillText(e.start || '--:--', pad + 58, y + 38);
        ctx.fillStyle = muted; ctx.font = '400 20px ' + FONT;
        ctx.fillText(e.end || '', pad + 58, y + 66);
        if (overdue) {
          ctx.fillStyle = overdueColor; ctx.font = '600 18px ' + FONT;
          ctx.fillText('逾期', pad + 116, y + 66);
        }
        ctx.fillStyle = text; ctx.font = '600 27px ' + FONT;
        ctx.fillText(clip(title, 27, W - pad * 2 - 230), pad + 208, y + 40);
        if (e.place || seg) {
          const sub = [];
          if (e.place) sub.push(e.place);
          if (seg) sub.push(`第 ${seg[1]}/${seg[2]} 段`);
          ctx.fillStyle = muted; ctx.font = '400 21px ' + FONT;
          ctx.fillText(clip(sub.join(' · '), 21, W - pad * 2 - 250), pad + 208, y + 69);
        }
      });
      if (evs.length > 7) {
        ctx.fillStyle = muted; ctx.font = '400 21px ' + FONT;
        ctx.fillText(`+${evs.length - 7} 项没画下，打开知行台看完整时间线`, pad + 8, top + 7 * rowH + 4);
      }
    }

    const dueTop = top + timelineH + 34;
    if (taskList.length) {
      const head = due.length ? '今天要交' : '手上还没做完';
      ctx.fillStyle = text; ctx.font = '700 34px ' + FONT;
      ctx.fillText(head, pad, dueTop);
      const headW = ctx.measureText(head).width;
      ctx.fillStyle = muted; ctx.font = '400 21px ' + FONT;
      ctx.fillText(due.length ? `${due.length} 个任务，做完再收工` : `${taskList.length} 个待办，挑一件先动`, pad + headW + 18, dueTop - 2);
      const boxH = taskRows * 62 + 30;
      ctx.fillStyle = card; rr(pad, dueTop + 18, W - pad * 2, boxH, 20); ctx.fill();
      taskList.slice(0, 4).forEach((t, i) => {
        const ty = dueTop + 40 + i * 62;
        ctx.strokeStyle = accent; ctx.lineWidth = 3;
        rr(pad + 26, ty + 8, 20, 20, 5); ctx.stroke();
        ctx.fillStyle = text; ctx.font = '600 24px ' + FONT;
        ctx.fillText(clip(t.title || '未命名任务', 24, W - pad * 2 - 90), pad + 64, ty + 24);
        ctx.fillStyle = muted; ctx.font = '400 19px ' + FONT;
        ctx.fillText(`${t.course || '通用'} · 预计 ${U.fmtDur(t.est || 0)}${t.due && t.due !== iso ? ' · 截止 ' + U.fmtShort(t.due) : ''}${t.dueTime ? ' ' + t.dueTime : ''}`, pad + 64, ty + 50);
      });
      if (taskList.length > 4) {
        ctx.fillStyle = muted; ctx.font = '400 19px ' + FONT;
        ctx.fillText(`还有 ${taskList.length - 4} 个`, pad + 26, dueTop + 30 + boxH);
      }
    }

    ctx.fillStyle = muted; ctx.font = '400 21px ' + FONT;
    ctx.fillText('本地数据 · 由知行台生成', pad, H - 38);
    ctx.textAlign = 'right';
    ctx.fillText(iso.slice(0, 4), W - pad, H - 38);
    ctx.textAlign = 'left';
    return canvas;
  },

  /* 预览今天的安排图：保存或直接复制，不点下载也能发出去 */
  sharePreview() {
    const c = this.shareCanvas();
    this._shareCanvas = c;
    const url = c.toDataURL('image/png');
    U.modal({
      title: '今天的安排图',
      wide: true,
      body: `<div class="share-prev">
          <img src="${url}" alt="今天的日程和待办安排图">
        </div>
        <p class="muted share-note">图里只有今天的日程和待办，不含 API Key 和正文以外的隐私；图比较长，预览框里可以上下滑动。发群、存手机或贴到聊天窗口都可以。</p>`,
      footer: `<button class="btn" data-modal-close>关掉</button>
        <button class="btn" data-share-copy>复制图片</button>
        <button class="btn btn-primary" data-share-save>保存图片</button>`,
      onMount: (mask, close) => {
        const save = mask.querySelector('[data-share-save]');
        const copy = mask.querySelector('[data-share-copy]');
        if (save) save.onclick = () => { ViewToday.saveShare(c); close(); };
        if (copy) copy.onclick = () => ViewToday.copyShare(c);
      }
    });
  },

  saveShare(c) {
    const canvas = c || this._shareCanvas || this.shareCanvas();
    const name = `今天安排-${U.todayISO()}.png`;
    canvas.toBlob(blob => {
      if (!blob) { U.toast('这张图没生成出来，稍后再试', 'err'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      U.toast('今日安排图已保存，在下载文件夹里', 'ok', 4000);
    }, 'image/png');
  },

  copyShare(c) {
    const canvas = c || this._shareCanvas || this.shareCanvas();
    if (window.ZxtDesk && typeof ZxtDesk.copyImage === 'function') {
      ZxtDesk.copyImage(canvas.toDataURL('image/png'), (ok, err) => {
        if (ok === 'ok') U.toast('图片已复制，直接粘贴到聊天窗口就行', 'ok', 4000);
        else this.copyShareBrowser(canvas);
      });
      return;
    }
    this.copyShareBrowser(canvas);
  },

  copyShareBrowser(canvas) {
    canvas.toBlob(async blob => {
      if (!blob) { U.toast('这张图没生成出来，稍后再试', 'err'); return; }
      try {
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error('no clipboard');
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        U.toast('图片已复制，直接粘贴到聊天窗口就行', 'ok', 4000);
      } catch (_) {
        U.toast('这个环境不让直接复制图片，点「保存图片」也一样', 'warn', 4500);
      }
    }, 'image/png');
  },

  actions: {
    'today.mini': () => { if (window.ZxtDesk && window.ZxtDesk.mini) window.ZxtDesk.mini(); },
    'today.share': () => ViewToday.sharePreview(),
    'today.shareSave': () => ViewToday.saveShare(),
    /* 把今天的账写成一条笔记，自动落到「事项」里 */
    'today.reviewNote': () => {
      const iso = U.todayISO();
      const doneToday = DB.state.tasks.filter(t => t.status === 'done' && t.doneAt === iso);
      const fc = DB.state.focusLog.filter(f => f.date === iso);
      const focusMin = fc.reduce((a, f) => a + f.min, 0);
      const evs = DB.eventsOn(iso).map(x => x.ev).filter(e => !e.auto);
      const left = DB.state.tasks.filter(t => t.status !== 'done');
      const late = left.filter(t => t.due && t.due < iso);
      const lines = [
        `【${U.fmtCN(iso)} 复盘】`,
        `完成 ${doneToday.length} 个任务${doneToday.length ? '：' + doneToday.map(t => t.title).join('、') : ''}`,
        `专注 ${focusMin} 分钟，${fc.length} 轮`,
        `日程 ${evs.length} 项${evs.length ? '：' + evs.map(e => e.start + ' ' + e.title).join('；') : ''}`,
        late.length ? `逾期未处理：${late.map(t => t.title).join('、')}` : '没有逾期',
        `明天接着干：${left.length ? left.slice(0, 3).map(t => t.title).join('、') : '无'}`,
        '明天要注意：'
      ];
      DB.addNote({ title: `复盘 ${U.fmtShort(iso)}`, content: lines.join('\n'), due: '', pinned: false });
      App.render();
      U.toast('已写成笔记，去「事项」能看到，可以继续补', 'ok');
    },
    'today.unbusy': () => {
      const iso = U.todayISO();
      const list = (DB.state.settings.busyDays || []).filter(d => d !== iso);
      DB.state.settings.busyDays = list;
      DB.save();
      if (typeof Engine !== 'undefined') Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast('今天恢复自动排期，任务会重新排进来', 'ok');
    },
    'today.pushTomorrow': () => {
      const iso = U.todayISO();
      const late = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due < iso);
      if (!late.length) { U.toast('没有逾期的任务', 'ok'); return; }
      U.confirmBox('挪到明天', `把 ${late.length} 个过期任务的截止日改成明天，再重新排进日程。`, { okText: '挪' }).then(ok => {
        if (!ok) return;
        const tom = U.addDays(iso, 1);
        late.forEach(t => DB.updateTask(t.id, { due: tom }));
        if (typeof Engine !== 'undefined') Engine.replan({ manual: true, quiet: true });
        App.render();
        U.toast(`已挪到明天：${late.length} 个`, 'ok');
      });
    },
    /* 过期的一把顺延到今天：任务改 due、事项改 due，然后立刻重排 */
    'today.slideAll': () => {
      const iso = U.todayISO();
      const ot = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due < iso);
      const on = DB.state.notes.filter(n => !n.done && n.due && n.due < iso);
      const total = ot.length + on.length;
      if (!total) { U.toast('没有过期的了', 'ok'); return; }
      U.confirmBox('顺延这些过期的？', `把 ${total} 条过期的截止日都改成今天，然后重新排进日程。`, { okText: '顺延' }).then(ok => {
        if (!ok) return;
        ot.forEach(t => DB.updateTask(t.id, { due: iso }));
        on.forEach(n => DB.updateNote(n.id, { due: iso }));
        if (typeof Engine !== 'undefined') Engine.replan({ manual: true });
        App.render();
        U.toast(`顺延了 ${total} 条，已经重新排进去了`, 'ok');
      });
    },
    'today.focus': (el) => {
      const t = DB.state.tasks.find(x => x.id === el.dataset.id);
      if (!t) { U.toast('这个任务已经被删了', 'warn'); return; }
      const want = Number(el.dataset.min) || 0;
      const base = Math.min(50, Math.max(15, Number(DB.state.settings.focusMin) || 25));
      const minutes = want ? Math.max(5, Math.min(90, want)) : Math.max(10, Math.min(base, t.est || base));
      if (typeof Focus !== 'undefined' && Focus.isOn() && Focus._state) {
        const fs = Focus._state();
        if (fs && fs.taskId && fs.taskId !== t.id) { try { Focus.stop(); } catch (_) { } }
        else if (fs && fs.taskId === t.id && fs.running) {
          /* 同一条任务已经在计时，别重置秒表；直接接着这一轮 */
          U.toast('这条已经在计时了，接着这一轮就行', 'ok');
          return;
        }
      }
      Focus.start({ minutes, title: t.title, taskId: t.id });
    },
    'today.break': () => { Focus.startBreak({ minutes: 5 }); },
    'today.use': (el) => {
      const a = el.dataset.a, b = el.dataset.b, day = el.dataset.date || U.todayISO();
      const span = U.toMin(b) - U.toMin(a);
      const opts = [30, 60, 90, 120].filter(m => m < span);
      const m = U.modal({
        title: `${U.fmtShort(day)} ${a}–${b} 里的这一段`,
        body: `<label class="field"><span>这段时间做什么</span>
            <input type="text" id="fuTitle" placeholder="比如：把论文文献综述写完" autofocus></label>
          <label class="field"><span>大概多久</span>
            <select id="fuDur">${opts.map(n => `<option value="${n}"${n === 60 ? ' selected' : ''}>${n < 60 ? n + ' 分钟' : (n / 60) + ' 小时'}</option>`).join('')}<option value="${span}">用完这段（${U.fmtDur(span)}）</option></select></label>
          <p class="small muted" style="margin:0">加进${day === U.todayISO() ? '今天' : U.fmtShort(day)}的日程后，自动排期会绕开它重新安排自动安排。</p>`,
        footer: `<button class="btn" data-modal-close>取消</button>
          <button class="btn btn-primary" data-act="today.useSave" data-date="${day}" data-a="${a}" data-b="${b}">加进日程</button>`
      });
      setTimeout(() => { const i = U.$('#fuTitle', m.el); if (i) i.focus(); }, 60);
    },
    'today.useSave': (el) => {
      const title = (U.$('#fuTitle') || {}).value || '';
      const t = String(title).trim();
      if (!t) { U.toast('先写一句要做什么', 'warn'); return; }
      const a = el.dataset.a, b = el.dataset.b, day = el.dataset.date || U.todayISO();
      const durEl = U.$('#fuDur');
      const dur = Number(durEl ? durEl.value : 60) || 60;
      const end = U.toTime(Math.min(U.toMin(b), U.toMin(a) + dur));
      const ev = DB.addEvent({
        title: t.slice(0, 60), date: day,
        start: a, end: end, type: '其他'
      });
      if (!ev) { U.toast('这段时间没保存成功，检查一下日期', 'err'); return; }
      try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
      App.closeAllModals();
      App.render();
      U.toast(`已排进${day === U.todayISO() ? '今天' : U.fmtShort(day)} ${a}–${end}`, 'ok');
      const cl = DB.clashes(ev);
      if (cl.length) U.toast(`和「${cl[0].title}」重叠了，留意一下`, 'warn', 6000);
    },
    'today.advice': async (el) => {
      const box = U.$('#adviceBox');
      if (!box) return;
      const st = DB.stats();
      const payload = {
        date: U.fmtCN(U.todayISO()),
        profile: {
          身份: (DB.state.profile || {}).role, 目标: (DB.state.profile || {}).goal,
          高效时段: (DB.state.profile || {}).energy, 习惯: (DB.state.profile || {}).habits,
          避开: (DB.state.profile || {}).avoid
        },
        events: DB.eventsOn(U.todayISO()).map(x => `${x.ev.start}-${x.ev.end} ${x.ev.title}（${x.ev.type}）`),
        dueTasks: DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due <= U.todayISO()).map(t => `${t.title}｜预计${t.est}分钟｜${t.course}`),
        openTasks: DB.state.tasks.filter(t => t.status !== 'done').map(t => `${t.title}｜${t.est}分钟｜截止${t.due || '未定'}`).slice(0, 8),
        notes: DB.state.notes.filter(n => !n.done).map(n => n.title).slice(0, 8),
        free: Planner.freeSlots(U.todayISO()).map(([a, b]) => U.toTime(a) + '-' + U.toTime(b))
      };
      el.disabled = true; el.innerHTML = '<span class="spin dark"></span> 思考中';
      try {
        const res = await LLM.call({
          system: '你是一个务实的日程规划助手。根据用户的日程与任务，给出一份今天的具体安排建议。要求：中文；直接给 3-5 条可执行建议；每条包含时间点或时长；不要客套话和总结段；总字数 200 字以内。',
          user: JSON.stringify(payload),
          temperature: 0.5, maxTokens: 600, purpose: '今日建议'
        });
        ViewToday._advice = res.text.trim();
        box.textContent = ViewToday._advice;
        U.toast('已用 ' + res.provider.name + ' 生成', 'ok');
      } catch (e) {
        ViewToday._advice = Planner.localAdvice();
        box.textContent = ViewToday._advice;
        U.toast(e.code === 'NO_PROVIDER' ? '还没配置模型，已用本地规则生成建议' : '模型调用失败，已用本地规则生成', 'warn');
      } finally {
        el.disabled = false; el.textContent = '重新生成';
      }
    }
  }
};
