/* ============ 日程 ============ */
const ViewCalendar = {
  _y: new Date().getFullYear(),
  _m: new Date().getMonth(),
  _sel: U.todayISO(),
  _mode: 'month',
  _hideAuto: false,

  /* 只看自己手动加的安排；自动排期的块可以一键藏起来 */
  _shown(iso) {
    const arr = DB.eventsOn(iso);
    return this._hideAuto ? arr.filter(x => !x.ev.auto) : arr;
  },

  render() {
    const { _y: y, _m: m, _sel: sel } = this;
    const days = U.monthMatrix(y, m);
    const today = U.todayISO();
    const showLun = (DB.state.settings || {}).lunarOn !== false;
    const monthStart = U.isoDate(new Date(y, m, 1));
    const monthEnd = U.isoDate(new Date(y, m + 1, 0));
    const monthSeen = new Set();
    DB.eventsBetween(monthStart, monthEnd).forEach(x => {
      if (this._hideAuto && x.ev.auto) return;
      monthSeen.add(x.ev.id + '@' + x.iso);
    });
    const monthCount = monthSeen.size;

    /* 未来两周有几处撞车：挨个问 DB.clashes，同一对只算一次 */
    const clashDays = [];
    if (DB.clashes) {
      for (let i = 0; i < 14; i++) {
        const d = U.addDays(today, i);
        const seen = {};
        let n = 0;
        this._shown(d).forEach(({ ev }) => {
          if (seen[ev.id]) return;
          const c = DB.clashes(ev, d);
          if (!c.length) return;
          seen[ev.id] = 1; seen[c[0].id] = 1; n++;
        });
        if (n) clashDays.push({ d, n });
      }
    }
    const clashChip = clashDays.length
      ? `<button class="chip warn-chip" data-act="cal.clash" data-date="${clashDays[0].d}"
           title="${clashDays.map(x => U.fmtShort(x.d) + ' 有 ' + x.n + ' 处').join('，')}">⚠ 两周内 ${clashDays.reduce((a, x) => a + x.n, 0)} 处撞车</button>`
      : '';

    const cells = days.map(iso => {
      const inMonth = U.fromISO(iso).getMonth() === m;
      const evs = this._shown(iso);
      const dueN = (DB.state.tasks || []).filter(t => t.status !== 'done' && t.due === iso).length;
      const dots = evs.slice(0, 4).map(x => {
      const cc = x.ev.auto && x.ev.auto.course ? U.courseColor(x.ev.auto.course) : '';
      return `<i class="${x.ev.type === '安排' ? 'study' : x.ev.type === '其他' ? 'note' : ''}"${cc ? ` style="background:${cc}"` : ''}></i>`;
    }).join('');
      /* 右上角标一下这天排了多少小时，周末太满一眼看见 */
      const dayMin = evs.reduce((a, x) => a + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
      const ld = dayMin >= 60 ? `<em class="ld${dayMin >= 480 ? ' heavy' : ''}" title="这天共 ${U.fmtDur(dayMin)}、${evs.length} 项">${Math.round(dayMin / 6) / 10}h</em>` : '';
      const isBusy = (DB.state.settings.busyDays || []).indexOf(iso) >= 0;
      const fest = showLun ? U.festival(iso) : '';
      const jq = showLun ? U.jieqi(iso) : '';
      const lun = showLun ? (fest || jq || U.lunar(iso)) : '';
      return `<div class="cal-day ${inMonth ? '' : 'out'} ${iso === today ? 'today' : ''} ${iso === sel ? 'sel' : ''}${isBusy ? ' busy' : ''}"
        data-act="cal.select" data-date="${iso}"${isBusy ? ' title="这天设为不排期，自动排期会跳过"' : ''}>
        <span class="n">${U.fromISO(iso).getDate()}${dueN ? `<i class="due-dot" title="这天有 ${dueN} 个任务截止"></i>` : ''}</span>
        ${lun ? `<em class="lun${(fest || jq) ? ' fest' : ''}">${U.esc(lun)}</em>` : ''}
        ${ld}
        <div class="dots">${dots}</div>
        ${evs.length > 4 ? `<span class="cnt">+${evs.length - 4}</span>` : ''}
      </div>`;
    }).join('');

    const dayEvs = this._shown(sel);

    /* 这天的空档：今天从此刻算起，其它日子从设定的一天开始时间算 */
    const dayStartM = U.toMin((DB.state.settings || {}).dayStart || '08:00');
    const dayEndM = U.toMin((DB.state.settings || {}).dayEnd || '22:30');
    let freeCursor = sel === today
      ? Math.max(dayStartM, Math.ceil((new Date().getHours() * 60 + new Date().getMinutes()) / 10) * 10)
      : dayStartM;
    const freeSlots = [];
    if (freeCursor < dayEndM) {
      dayEvs.map(x => [U.toMin(x.ev.start), U.toMin(x.ev.end)]).sort((a, b) => a[0] - b[0]).forEach(([bs, be]) => {
        if (bs - freeCursor >= 45) freeSlots.push([freeCursor, bs]);
        freeCursor = Math.max(freeCursor, be);
      });
      if (dayEndM - freeCursor >= 45) freeSlots.push([freeCursor, dayEndM]);
    }
    const freeHtml = freeSlots.length ? `<div class="cal-free">
        <div class="cf-h"><b>空着 ${freeSlots.length} 段</b><span>点一下就把这段时间用起来</span></div>
        ${freeSlots.slice(0, 3).map(([a, b]) => `<button class="cf-row" data-act="today.use" data-date="${sel}" data-a="${U.toTime(a)}" data-b="${U.toTime(b)}">
            <b>${U.toTime(a)}–${U.toTime(b)}</b><span>${U.fmtDur(b - a)}</span><em>补位</em>
          </button>`).join('')}
      </div>` : '';
    const listHtml = dayEvs.length ? dayEvs.map(({ ev, series }) => `
      <div class="ev-row ${ev.type === '安排' ? 'study' : ev.type === '其他' ? 'other' : ''}${ev.auto && ev.auto.course ? ' has-cc' : ''}"${ev.auto && ev.auto.course ? ` style="--cc:${U.courseColor(ev.auto.course)}"` : ''}>
        <div class="bar"></div>
        <div class="b">
          <b>${U.esc(ev.title || '未命名')}</b>
          <span>${U.esc(ev.start)}–${U.esc(ev.end)}${ev.place ? ' · <a class="ev-place" href="https://uri.amap.com/search?keyword=' + encodeURIComponent(ev.place) + '&city=' + encodeURIComponent((DB.state.settings || {}).city || '福州') + '" target="_blank" rel="noopener" title="在高德地图里找这个地方">' + U.esc(ev.place) + '</a>' : ''}</span>
          <div class="row" style="gap:5px;margin-top:5px;flex-wrap:wrap">
            <span class="tag">${U.esc(ev.type || '其他')}</span>
            ${series ? `<span class="tag accent">${ev.repeat && ev.repeat.monthly ? '每月重复' : ev.repeat && ev.repeat.daily ? '每天重复' : ev.repeat && ev.repeat.biweekly ? '每两周重复' : ev.repeat && ev.repeat.weekday ? '工作日重复' : '每周重复'}</span>` : ''}
            ${ev.auto ? '<span class="tag accent">自动排期</span>' : ''}
            ${(ev.lead === 0 || ev.lead) ? `<span class="tag">🔔 ${Number(ev.lead) === 0 ? '到点提醒' : '提前 ' + ev.lead + ' 分钟'}</span>` : ''}
            ${ev.note ? `<span class="tag">${U.esc(ev.note.slice(0, 16))}</span>` : ''}
          </div>
        </div>
        <div class="acts">
          ${series ? `<button class="icon-btn" data-act="event.skip" data-id="${ev.id}" data-date="${sel}" title="只跳过这一次，其他周照常" aria-label="只跳过这一次，其他周照常">⊘</button>` : ''}
          <button class="icon-btn" data-act="event.edit" data-id="${ev.id}" title="编辑" aria-label="编辑">✎</button>
          <button class="icon-btn" data-act="event.del" data-id="${ev.id}" title="删除" aria-label="删除">✕</button>
        </div>
      </div>`).join('') : `<div class="empty" style="padding:22px"><b>这天是空的</b>可以休息，也可以加个安排</div>`;

    const weekStat = dayEvs.reduce((a, x) => a + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
    const busy = (DB.state.settings.busyDays || []).indexOf(sel) >= 0;
    const dayTasks = DB.state.tasks.filter(t => t.status !== 'done' && (t.due === sel || (sel === U.todayISO() && t.due && t.due < sel)))
      .sort((a, b) => (a.due === sel ? 0 : 1) - (b.due === sel ? 0 : 1) || (a.priority ?? 1) - (b.priority ?? 1));
    const dayLate = dayTasks.filter(t => t.due < sel).length;
    const dayNotes = DB.state.notes.filter(n => !n.done && n.due === sel);
    const dayTaskHtml = dayTasks.length ? `<div class="day-tasks">
      <div class="day-tasks-h"><span>这天要交 <b>${dayTasks.length}</b> 个任务${dayLate ? (dayLate === dayTasks.length ? `，<b>${dayLate}</b> 个都已逾期` : `，其中 <b>${dayLate}</b> 个已逾期`) : ''}</span>
        ${dayLate && sel === U.todayISO() ? `<button class="btn btn-sm" data-act="today.slideAll" title="把这些过期的截止日改成今天，重新排进日程">都顺延到今天</button>` : ''}
      </div>
      ${dayTasks.map(t => `<div class="mini-item">
        <button type="button" class="chk" data-act="task.done" data-id="${t.id}" aria-pressed="false" aria-label="标记任务完成" title="标记完成">✓</button>
        <div class="txt"><b>${U.esc(t.title)}</b><span>${t.due < sel ? '已逾期 · ' : ''}${U.esc(t.course || '通用')} · 预计 ${U.fmtDur(t.est)}${t.dueTime ? ' · ' + U.esc(t.dueTime) + ' 前' : ''}</span></div>
        <div class="acts" style="gap:2px">
          <button class="icon-btn" data-act="today.focus" data-id="${t.id}" title="现在开始专注这个任务" aria-label="现在开始专注这个任务">▶</button>
          <button class="icon-btn" data-act="task.edit" data-id="${t.id}" title="编辑任务" aria-label="编辑任务">✎</button>
        </div>
      </div>`).join('')}
    </div>` : '';
    const dayNoteHtml = dayNotes.length ? `<div class="day-tasks day-notes">
      <div class="day-tasks-h">这天有 <b>${dayNotes.length}</b> 条注意事项</div>
      ${dayNotes.map(n => `<div class="mini-item">
        <button type="button" class="chk" data-act="note.toggle" data-id="${n.id}" aria-pressed="false" aria-label="标记事项处理完" title="标记处理完">✓</button>
        <div class="txt"><b>${U.esc(n.title)}</b><span>${U.esc(String(n.content || '').replace(/\s+/g, ' ').slice(0, 46)) || '注意事项'}</span></div>
        <div class="acts" style="gap:2px">
          <button class="icon-btn" data-act="note.edit" data-id="${n.id}" title="编辑这条注意事项" aria-label="编辑这条注意事项">✎</button>
        </div>
      </div>`).join('')}
    </div>` : '';

    return `
    <div class="cal-wrap">
      <div class="card card-pad">
        <div class="cal-head">
          <button class="btn btn-sm" data-act="cal.prev">‹</button>
          <div class="m">${this._mode === 'week' ? this.weekTitle() : `${y} 年 ${m + 1} 月`}</div>
          <button class="btn btn-sm" data-act="cal.next">›</button>
          <button class="btn btn-sm" data-act="cal.today">回到今天</button>
          <input type="date" id="calJump" class="cal-jump" value="${sel}" title="跳到某一天，跨月也直接跳" aria-label="跳到某一天">
          <div class="seg" style="margin-left:6px">
            <button class="chip ${this._mode !== 'week' ? 'on' : ''}" data-act="cal.mode" data-m="month">月</button>
            <button class="chip ${this._mode === 'week' ? 'on' : ''}" data-act="cal.mode" data-m="week">周</button>
          </div>
          <div class="spacer"></div>
          ${this._mode === 'week' ? '' : `<span class="small muted">本月 ${monthCount} 项日程</span>`}
          <button class="chip ${this._hideAuto ? 'on' : ''}" data-act="cal.toggleAuto" title="${this._hideAuto ? '把自动排期的块显示回来' : '只留自己手动加的安排，日历更清爽'}">${this._hideAuto ? '显示自动' : '只看手动'}</button>
          ${clashChip}
          <button class="btn btn-sm" data-act="data.ics" title="导出成 .ics，双击就能加进手机或电脑自带日历">导出到手机日历</button>
          <button class="btn btn-sm" data-act="cal.importIcs" title="把手机、Outlook、Google 日历导出的 .ics 读进来，先预览再入库，重复的自动跳过">导入日历</button>
          <button class="btn btn-sm" data-act="cal.copyWeek" title="把上周同一星期的安排抄到本周，重复的自动跳过">抄上周</button>
          ${this._mode === 'week' ? `<button class="btn btn-sm" data-act="cal.exportWeek" title="把这一周导成 Markdown，打印或发群都行">导出本周</button>` : ''}
          ${this._mode === 'week' ? `<button class="btn btn-sm" data-act="cal.shareWeek" title="生成一张竖版周安排图，发群或存手机都清楚">分享图</button>` : `<button class="btn btn-sm" data-act="cal.exportMonth" title="把整个月导成 Markdown，打印或发群都行">导出本月</button><button class="btn btn-sm" data-act="cal.shareMonth" title="生成一张整月安排图，发群或打印贴墙都清楚">月分享图</button>`}
          <button class="btn btn-sm btn-primary" data-act="event.new" data-date="${sel}">＋ 新建</button>
        </div>
        ${this._mode === 'week' ? this.weekDueHtml() + this.weekHtml() : this.monthDueHtml() + `<div class="cal-grid">
          ${['一', '二', '三', '四', '五', '六', '日'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
          ${cells}
        </div>`}
      </div>

      <div class="card card-pad day-panel">
        <div class="card-head" style="margin-bottom:12px">
          <h3>${U.fmtCN(sel)}</h3>
          <span class="tag">${dayEvs.length} 项 · ${U.fmtDur(weekStat)}</span>
          ${dayTasks.length ? `<span class="tag ${dayLate ? 'danger' : 'accent'}">${dayTasks.length} 个任务${dayLate ? ' · ' + dayLate + ' 逾期' : ''}</span>` : ''}
          ${dayNotes.length ? `<span class="tag">${dayNotes.length} 条注意</span>` : ''}
          <button class="btn btn-sm ${busy ? 'btn-primary' : ''}" data-act="cal.busy" data-date="${sel}" title="${busy ? '恢复自动排期，会重新把任务排进这天' : '把整天设为不排期，自动排期跳过这天；手动加的安排不受影响'}">${busy ? '恢复排期' : '这天不排'}</button>
        </div>
        ${busy ? `<div class="small muted" style="margin:-4px 0 10px">这天已设为不排期：自动安排不会落到这天，手动的日程照常保留。</div>` : ''}
        ${(() => {
        const arr = dayEvs.map(x => ({ s: U.toMin(x.ev.start), e: U.toMin(x.ev.end), t: x.ev.title || '未命名' }));
        const pairs = [];
        for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
          if (U.overlap(arr[i].s, arr[i].e, arr[j].s, arr[j].e)) pairs.push(arr[i].t + ' × ' + arr[j].t);
        }
        if (!pairs.length) return '';
        return `<div class="cal-clash"><b>有 ${pairs.length} 处时间重叠</b><span>${pairs.slice(0, 2).map(U.esc).join('；')}${pairs.length > 2 ? ' 等' : ''} —— 点日程块可以直接改时间</span></div>`;
      })()}
        ${listHtml}
        ${dayTaskHtml}
      ${dayNoteHtml}
        ${freeHtml}
        <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn" style="flex:1;min-width:140px" data-act="event.new" data-date="${sel}">＋ 给这天加日程</button>
          <button class="btn" style="flex:1;min-width:120px" data-act="cal.newTask" data-date="${sel}">＋ 加任务</button>
          <button class="btn" style="flex:1;min-width:120px" data-act="cal.copyDay" data-date="${sel}" title="把这天非自动、非重复的日程整份抄到第二天">复制到明天</button>
        </div>
      </div>
    </div>`;
  },

  /* 月视图：把某一天的日程整把拖到另一天 */
  mountMonth() {
    const grid = document.querySelector('.cal-grid');
    if (!grid) return;
    const old = this._mm;
    if (old) {
      window.removeEventListener('pointermove', old.move);
      window.removeEventListener('pointerup', old.up);
    }
    let src = null, sx = 0, sy = 0, active = false, badge = null, target = null;

    const dropBadge = () => { if (badge) { badge.remove(); badge = null; } };
    const clearOver = () => document.querySelectorAll('.cal-day.over').forEach(x => x.classList.remove('over'));

    const down = e => {
      const cell = e.target.closest && e.target.closest('.cal-day');
      if (!cell || e.button !== 0) return;
      src = cell; sx = e.clientX; sy = e.clientY; active = false; target = null;
    };
    const move = e => {
      if (!src) return;
      if (!active) {
        if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) < 8) return;
        active = true; src.classList.add('dragging');
        if (window.getSelection) window.getSelection().removeAllRanges();
      }
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const cell = hit && hit.closest ? hit.closest('.cal-day') : null;
      target = cell && cell !== src ? cell : null;
      document.querySelectorAll('.cal-day.over').forEach(x => { if (x !== target) x.classList.remove('over'); });
      if (target) target.classList.add('over');
      const n = DB.eventsOn(src.dataset.date).filter(x => !x.ev.auto).length;
      if (!badge) { badge = document.createElement('div'); badge.className = 'cal-drag-tip'; document.body.appendChild(badge); }
      badge.textContent = target
        ? `${src.dataset.date.slice(5)} → ${target.dataset.date.slice(5)}　挪 ${n} 项`
        : (n ? `${src.dataset.date.slice(5)} 这 ${n} 项　拖到别的日子` : '这天没有能挪的日程');
      badge.style.left = (e.clientX + 14) + 'px';
      badge.style.top = (e.clientY + 16) + 'px';
      badge.classList.toggle('off', !target || !n);
    };
    const up = e => {
      if (!src) return;
      const s = src, was = active;
      /* 松手时按真实指针位置再算一次落点，避免上一次 move 的落点残留 */
      let t2 = null;
      if (e && typeof e.clientX === 'number') {
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        const cell = hit && hit.closest ? hit.closest('.cal-day') : null;
        if (cell && cell !== s) t2 = cell;
      }
      const t = t2;
      s.classList.remove('dragging');
      dropBadge(); clearOver();
      src = null; active = false; target = null;
      if (!was || !t) return;
      const evs = DB.eventsOn(s.dataset.date).filter(x => !x.ev.auto);
      if (!evs.length) { U.toast('这天没有可挪的日程（自动排期的块跟着任务走）'); return; }
      const prev = evs.map(x => ({ id: x.ev.id, date: x.ev.date }));
      evs.forEach(x => DB.updateEvent(x.ev.id, { date: t.dataset.date }));
      ViewCalendar._sel = t.dataset.date;
      App.render();
      ViewCalendar.actToast(`已把 ${evs.length} 项日程挪到 ${t.dataset.date.slice(5).replace('-', '/')}`, () => {
        prev.forEach(p => DB.updateEvent(p.id, { date: p.date }));
        ViewCalendar._sel = s.dataset.date;
        App.render(); U.toast('已撤回');
      });
    };

    grid.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    this._mm = { move, up };
  },

  /* 带「撤销」的短提示 */
  actToast(text, undo) {
    const old = document.querySelector('.act-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'act-toast';
    el.innerHTML = `<span>${U.esc(text)}</span><button>撤销</button>`;
    el.querySelector('button').onclick = () => { undo(); el.remove(); };
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 260); }, 6000);
  },

  /* 在这天找一个能放下 dur 分钟的空档：先往后找，实在没有就从头找 */
  findSlot(date, start, dur, skipId) {
    const dayA = 7 * 60, dayB = 23 * 60;
    const busy = DB.eventsOn(date)
      /* 自动排期的块同样占着时间，挪日程时要一起避开，否则会把自动安排压在下面 */
      .filter(x => x.ev.id !== skipId)
      .map(x => [U.toMin(x.ev.start), U.toMin(x.ev.end)])
      .sort((a, b) => a[0] - b[0]);
    const free = s => !busy.some(([a, b]) => s < b && s + dur > a);
    const s0 = U.toMin(start);
    for (let s = s0; s + dur <= dayB; s += 15) if (free(s)) return [U.toTime(s), U.toTime(s + dur)];
    for (let s = dayA; s < s0; s += 15) if (free(s)) return [U.toTime(s), U.toTime(s + dur)];
    return null;
  },

  /* 右键菜单：常用的事一次点到 */
  blockMenu(ev, x, y, occDate) {
    this.closeMenu();
    const occ = occDate || ev.date;
    const dur = Math.max(5, U.toMin(ev.end) - U.toMin(ev.start));
    const clash = DB.clashes ? DB.clashes(Object.assign({}, ev, { date: occ })) : [];
    const items = [];
    if (!ev.auto) items.push({ k: 'edit', t: '✎　改时间 / 内容' });
    if (clash.length && !ev.auto) items.push({ k: 'shift', t: '⤵　避开冲突，挪到最近空档' });
    items.push({ k: 'focus', t: '▶　开始专注 ' + U.fmtDur(dur) });
    if (!ev.auto) items.push({ k: 'copy', t: '📋　复制到明天同一时间' });
    if (!ev.auto) items.push({ k: 'tomorrow', t: '→　这条挪到明天' });
    if (ev.auto) items.push({ k: 'task', t: '🔗　看它是哪个任务的' });
    items.push({ k: 'del', t: ev.repeat ? '🗑　删掉整个系列' : '🗑　删掉这条', danger: true });

    const m = document.createElement('div');
    m.className = 'ctx-menu';
    m.innerHTML = items.map(i => `<button data-k="${i.k}" class="${i.danger ? 'danger' : ''}">${i.t}</button>`).join('');
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(6, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(6, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
    this._menu = m;

    m.addEventListener('click', e2 => {
      const b = e2.target.closest('button');
      if (!b) return;
      const k = b.dataset.k;
      this.closeMenu();
      if (k === 'edit') this.openForm(ev.id);
      else if (k === 'shift') {
        const slot = this.findSlot(occ, ev.start, dur, ev.id);
        if (!slot) { U.toast('这天 07:00–23:00 找不到能放下它的空档', 'warn'); return; }
        if (ev.repeat) {
          const skip = (ev.skip || []).slice();
          if (skip.indexOf(occ) < 0) skip.push(occ);
          DB.updateEvent(ev.id, { skip });
          DB.addEvent({ title: ev.title, date: occ, start: slot[0], end: slot[1], type: ev.type, place: ev.place || '', note: ev.note || '', lead: ev.lead == null ? null : ev.lead });
        } else {
          DB.updateEvent(ev.id, { start: slot[0], end: slot[1] });
        }
        App.render();
        U.toast('挪到 ' + slot[0] + '–' + slot[1] + ' 了' + (ev.repeat ? '（整串不变）' : ''), 'ok');
      }
      else if (k === 'focus') {
        if (typeof Focus !== 'undefined') { Focus.start({ minutes: dur, title: ev.title }); U.toast('专注开始了，浮窗在右下角', 'ok'); }
        else U.toast('专注模块没加载', 'err');
      } else if (k === 'copy') {
        const d = U.addDays(occ, 1);
        DB.addEvent({
          title: ev.title, date: d, start: ev.start, end: ev.end, type: ev.type,
          place: ev.place || '', note: ev.note || '', lead: ev.lead == null ? null : ev.lead
        });
        App.render(); U.toast('复制到 ' + U.fmtShort(d) + ' 了', 'ok');
      } else if (k === 'tomorrow') {
        const d = U.addDays(occ, 1);
        if (ev.repeat) {
          const skip = (ev.skip || []).slice();
          if (skip.indexOf(occ) < 0) skip.push(occ);
          DB.updateEvent(ev.id, { skip });
          DB.addEvent({ title: ev.title, date: d, start: ev.start, end: ev.end, type: ev.type, place: ev.place || '', note: ev.note || '', lead: ev.lead == null ? null : ev.lead });
        } else {
          DB.updateEvent(ev.id, { date: d });
        }
        App.render(); U.toast('挪到 ' + U.fmtShort(d) + (ev.repeat ? '（整串不变）' : ''), 'ok');
      } else if (k === 'task') {
        App.goto('study');
      } else if (k === 'del') {
        const snap = { title: ev.title, date: ev.date, start: ev.start, end: ev.end, type: ev.type, place: ev.place || '', note: ev.note || '', lead: ev.lead == null ? null : ev.lead, repeat: ev.repeat || null, skip: (ev.skip || []).slice(), auto: ev.auto ? Object.assign({}, ev.auto) : null };
        DB.deleteEvent(ev.id); App.render();
        this.actToast('已删掉「' + String(ev.title || '').slice(0, 12) + '」', () => {
          DB.addEvent(snap); App.render();
        });
      }
    });
    this._menuAway = e3 => { if (!m.contains(e3.target)) this.closeMenu(); };
    this._menuEsc = e4 => { if (e4.key === 'Escape') this.closeMenu(); };
    setTimeout(() => { window.addEventListener('pointerdown', this._menuAway); }, 0);
    document.addEventListener('keydown', this._menuEsc);
  },

  closeMenu() {
    if (this._menu) { this._menu.remove(); this._menu = null; }
    if (this._menuEsc) { document.removeEventListener('keydown', this._menuEsc); this._menuEsc = null; }
    if (this._menuAway) { window.removeEventListener('pointerdown', this._menuAway); this._menuAway = null; }
  },

  mount() {
    const jump = U.$('#calJump');
    if (jump) jump.onchange = () => {
      const d = jump.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      this._sel = d;
      this._y = U.fromISO(d).getFullYear();
      this._m = U.fromISO(d).getMonth();
      App.render();
    };
    if (this._mode !== 'week') { this.mountMonth(); return; }
    const s = DB.state.settings || {};
    const base = U.toMin(s.dayStart || '08:00');
    const end = U.toMin(s.dayEnd || '22:30');
    const span = Math.max(120, end - base);

    /* 拖动时跟着走的时刻提示 */
    let tip = null;
    const showTip = (parent, pct, text, warn) => {
      if (!parent) return;
      if (!tip || tip.parentElement !== parent) {
        if (tip) tip.remove();
        tip = document.createElement('div');
        tip.className = 'wv-tip';
        parent.appendChild(tip);
      }
      tip.style.top = Math.max(0, Math.min(96, pct)) + '%';
      tip.textContent = text;
      tip.classList.toggle('warn', !!warn);
    };
    const hideTip = () => { if (tip) { tip.remove(); tip = null; } };

    /* 当前时刻那条线，每分钟自己走 */
    if (window.__wvNowTimer) clearInterval(window.__wvNowTimer);
    window.__wvNowTimer = setInterval(() => {
      const line = document.querySelector('[data-now]');
      if (!line) return;
      const nm = new Date().getHours() * 60 + new Date().getMinutes();
      if (nm < base || nm > end) { line.style.display = 'none'; return; }
      line.style.display = '';
      line.style.top = ((nm - base) / span * 100).toFixed(2) + '%';
    }, 60000);

    /* 重复日程被单独拖动/拉伸时，只改「这一次」：把原日期加进 skip，再补一条一次性日程。
       否则拖一下整串每周课程都会跟着改日期，用户根本反应不过来。 */
    const applyOccurrence = (ev0, occISO, date, start, end) => {
      if (!ev0.repeat) {
        DB.updateEvent(ev0.id, { date, start, end });
        return false;
      }
      const skip = (ev0.skip || []).slice();
      if (skip.indexOf(occISO) < 0) skip.push(occISO);
      DB.updateEvent(ev0.id, { skip });
      DB.addEvent({
        title: ev0.title, date, start, end, type: ev0.type || '其他',
        place: ev0.place || '', note: ev0.note || '', lead: ev0.lead == null ? null : ev0.lead
      });
      return true;
    };

    document.querySelectorAll('.wv-blk').forEach(el => {
      const ev0 = DB.state.events.find(x => x.id === el.dataset.id);
      if (!ev0 || ev0.auto) return;   /* 自动块跟着任务走，不让直接拖，避免和排期打架 */
      const occISO = el.dataset.date || ev0.date;
      el.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        const bodyH = el.closest('.wv-body').getBoundingClientRect().height || 1;
        const y0 = e.clientY;
        const dur = Math.max(15, U.toMin(ev0.end) - U.toMin(ev0.start));
        let ns = U.toMin(ev0.start);
        let moved = false;
        el.classList.add('dragging');
        try { el.setPointerCapture(e.pointerId); } catch (_) { }

        const onMove = (mv) => {
          const dm = Math.round(((mv.clientY - y0) / bodyH * span) / 15) * 15;
          if (Math.abs(mv.clientY - y0) > 3) moved = true;
          ns = Math.max(base, Math.min(end - dur, U.toMin(ev0.start) + dm));
          el.style.top = ((ns - base) / span * 100).toFixed(2) + '%';
          el.querySelector('i').textContent = U.toTime(ns);
          const cols = [...document.querySelectorAll('.wv-col')];
          const target = cols.find(c => {
            const r = c.getBoundingClientRect();
            return mv.clientX >= r.left && mv.clientX <= r.right;
          });
          if (target && el.parentElement !== target.querySelector('.wv-body')) {
            target.querySelector('.wv-body').appendChild(el);
          }
          const colNow = el.closest('.wv-col');
          const dayNow = (colNow && colNow.dataset.date) || ev0.date;
          const cc = DB.clashes ? DB.clashes({ id: ev0.id, date: dayNow, start: U.toTime(ns), end: U.toTime(ns + dur) }) : [];
          el.classList.toggle('conflict', cc.length > 0);
          el.title = U.toTime(ns) + '–' + U.toTime(ns + dur) + (cc.length ? '　⚠ 和「' + cc[0].title + '」重叠' : '');
          const msg = U.toTime(ns) + '–' + U.toTime(ns + dur);
          showTip(el.parentElement, (ns - base) / span * 100,
            cc.length ? msg + '　⚠ 撞上「' + String(cc[0].title || '').slice(0, 8) + '」' : msg, cc.length > 0);
        };
        const onUp = () => {
          el.classList.remove('dragging');
          hideTip();
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', onUp);
          el.removeEventListener('pointercancel', onCancel);
          if (!moved) return;
          const col = el.closest('.wv-col');
          const date = (col && col.dataset.date) || ev0.date;
          const start = U.toTime(ns), en = U.toTime(ns + dur);
          const split = applyOccurrence(ev0, occISO, date, start, en);
          ViewCalendar._skipClick = Date.now();
          App.render();
          U.toast(split ? `这一次挪到 ${U.fmtShort(date)} ${start}–${en}（整串不变）` : `挪到 ${U.fmtShort(date)} ${start}–${en}`, 'ok');
        };
        const onCancel = () => {
          el.classList.remove('dragging');
          hideTip();
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', onUp);
          el.removeEventListener('pointercancel', onCancel);
          if (moved) App.render();
        };
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onCancel);
      });
    });

    /* 拉伸改时长 */
    document.querySelectorAll('.wv-grip').forEach(grip => {
      const el = grip.closest('.wv-blk');
      const ev0 = DB.state.events.find(x => x.id === el.dataset.id);
      if (!ev0) return;
      const occISO = el.dataset.date || ev0.date;
      grip.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        const bodyH = el.closest('.wv-body').getBoundingClientRect().height || 1;
        const y0 = e.clientY;
        const s0 = U.toMin(ev0.start);
        let ne = U.toMin(ev0.end);
        el.classList.add('resizing');
        try { grip.setPointerCapture(e.pointerId); } catch (_) { }
        const mv = m2 => {
          const dm = Math.round(((m2.clientY - y0) / bodyH * span) / 15) * 15;
          ne = Math.max(s0 + 15, Math.min(end, U.toMin(ev0.end) + dm));
          el.style.height = Math.max(3.2, (ne - s0) / span * 100).toFixed(2) + '%';
          el.querySelector('i').textContent = U.toTime(s0) + '–' + U.toTime(ne);
          const cc = DB.clashes ? DB.clashes({ id: ev0.id, date: occISO, start: U.toTime(s0), end: U.toTime(ne) }) : [];
          el.classList.toggle('conflict', cc.length > 0);
          const msg2 = U.toTime(s0) + '–' + U.toTime(ne);
          showTip(el.parentElement, (s0 - base) / span * 100,
            cc.length ? msg2 + '　⚠ 撞上「' + String(cc[0].title || '').slice(0, 8) + '」' : msg2, cc.length > 0);
        };
        const up = () => {
          el.classList.remove('resizing');
          hideTip();
          grip.removeEventListener('pointermove', mv);
          grip.removeEventListener('pointerup', up);
          grip.removeEventListener('pointercancel', cancel);
          if (ne === U.toMin(ev0.end)) return;
          const split = applyOccurrence(ev0, occISO, occISO, ev0.start, U.toTime(ne));
          ViewCalendar._skipClick = Date.now();
          App.render();
          U.toast(split ? `这一次改成 ${ev0.start}–${U.toTime(ne)}（整串不变）` : `「${ev0.title}」改成 ${ev0.start}–${U.toTime(ne)}`, 'ok');
        };
        const cancel = () => {
          el.classList.remove('resizing');
          hideTip();
          grip.removeEventListener('pointermove', mv);
          grip.removeEventListener('pointerup', up);
          grip.removeEventListener('pointercancel', cancel);
          if (ne !== U.toMin(ev0.end)) App.render();
        };
        grip.addEventListener('pointermove', mv);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', cancel);
      });
    });

    /* 双击块 = 快速改个名字，不开整张表单 */
    document.querySelectorAll('.wv-blk').forEach(el => {
      el.addEventListener('dblclick', e => {
        e.stopPropagation();
        if (ViewCalendar._skipClick && Date.now() - ViewCalendar._skipClick < 400) return;
        const ev0 = DB.state.events.find(x => x.id === el.dataset.id);
        if (!ev0) return;
        U.modal({
          title: '改个名字',
          body: `<label class="field"><span>标题</span>
            <input type="text" id="qTitle" value="${U.esc(ev0.title || '')}" autofocus></label>
            <p class="small muted" style="margin:0">${U.esc(ev0.start)}–${U.esc(ev0.end)}　${U.fmtShort(ev0.date)}　改成两个字也行，回车直接存</p>`,
          footer: `<button class="btn" data-modal-close>取消</button>
            <button class="btn btn-primary" id="qSave">保存</button>`,
          onMount(mask, close) {
            const inp = U.$('#qTitle', mask);
            const save = () => {
              const v = inp.value.trim();
              if (!v) { U.toast('标题不能空着', 'warn'); return; }
              DB.updateEvent(ev0.id, { title: v.slice(0, 60) });
              close(); App.render(); U.toast('改好了', 'ok');
            };
            U.$('#qSave', mask).onclick = save;
            inp.onkeydown = e2 => { if (e2.isComposing || e2.keyCode === 229) return; if (e2.key === 'Enter') { e2.preventDefault(); save(); } };
            setTimeout(() => { inp.focus(); inp.select(); }, 30);
          }
        });
      });
    });

    /* 右键块：不改时间也能干点事 */
    document.querySelectorAll('.wv-blk').forEach(el => {
      el.addEventListener('contextmenu', e => {
        e.preventDefault();
        const ev0 = DB.state.events.find(x => x.id === el.dataset.id);
        if (!ev0) return;
        ViewCalendar.blockMenu(ev0, e.clientX, e.clientY, el.dataset.date);
      });
    });

    /* 空白处按住往下拉：直接拉出一段新日程 */
    document.querySelectorAll('.wv-body').forEach(body => {
      body.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('.wv-blk') || e.target.closest('.wv-grip')) return;
        const r = body.getBoundingClientRect();
        const col = body.closest('.wv-col');
        const date = col.dataset.date;
        const yToMin = y => base + Math.round(((y - r.top) / r.height * span) / 15) * 15;
        const s0 = Math.max(base, Math.min(end - 15, yToMin(e.clientY)));
        const ghost = document.createElement('div');
        ghost.className = 'wv-ghost';
        ghost.style.top = ((s0 - base) / span * 100).toFixed(2) + '%';
        ghost.style.height = ((15) / span * 100).toFixed(2) + '%';
        body.appendChild(ghost);
        let s = s0, en = s0 + 30;
        try { body.setPointerCapture(e.pointerId); } catch (_) { }
        const mv = m2 => {
          const cur = Math.max(base + 15, Math.min(end, yToMin(m2.clientY)));
          s = Math.min(s0, cur); en = Math.max(s0, cur);
          if (en - s < 15) en = s + 15;
          ghost.style.top = ((s - base) / span * 100).toFixed(2) + '%';
          ghost.style.height = ((en - s) / span * 100).toFixed(2) + '%';
          ghost.textContent = U.toTime(s) + '–' + U.toTime(en);
        };
        const up = () => {
          body.removeEventListener('pointermove', mv);
          body.removeEventListener('pointerup', up);
          body.removeEventListener('pointercancel', cancel);
          ghost.remove();
          ViewCalendar._skipClick = Date.now();
          ViewCalendar.openForm(null, date, { start: U.toTime(s), end: U.toTime(en) });
        };
        const cancel = () => {
          body.removeEventListener('pointermove', mv);
          body.removeEventListener('pointerup', up);
          body.removeEventListener('pointercancel', cancel);
          ghost.remove();
        };
        body.addEventListener('pointermove', mv);
        body.addEventListener('pointerup', up);
        body.addEventListener('pointercancel', cancel);
      });
    });
  },

  /* ---------- 周视图：一周 7 列，纵向时间轴 ---------- */
  weekStart() {
    const sel = this._sel || U.todayISO();
    const dow = (U.fromISO(sel).getDay() + 6) % 7;
    return U.addDays(sel, -dow);
  },

  weekTitle() {
    const a = this.weekStart(), b = U.addDays(a, 6);
    const base0 = `${a.slice(5).replace('-', '/')} – ${b.slice(5).replace('-', '/')}`;
    /* 本周合计：一周排了多少小时，顺手带在标题后面 */
    let total = 0;
    for (let i = 0; i < 7; i++) {
      total += DB.eventsOn(U.addDays(a, i)).reduce((x, { ev }) => x + Math.max(0, U.toMin(ev.end) - U.toMin(ev.start)), 0);
    }
    if (!total) return base0;
    const h = Math.round(total / 6) / 10;
    return `${base0} · 共 ${h}h`;
  },

  weekHtml() {
    const s = DB.state.settings || {};
    const startISO = this.weekStart();
    const base = U.toMin(s.dayStart || '08:00');
    const end = U.toMin(s.dayEnd || '22:30');
    const span = Math.max(120, end - base);
    const today = U.todayISO();
    const cols = [], heads = [];
    for (let i = 0; i < 7; i++) {
      const iso = U.addDays(startISO, i);
      const shown = this._shown(iso);
      const blocks = shown.map(({ ev }) => {
        const a = Math.max(base, U.toMin(ev.start));
        const b = Math.min(end, U.toMin(ev.end));
        if (!(b > a)) return '';
        const top = ((a - base) / span * 100).toFixed(2);
        const h = Math.max(3.2, (b - a) / span * 100);
        const cls = ev.auto ? 'auto' : ev.type === '安排' ? 'study' : ev.type === '其他' ? 'other' : '';
        const cc = ev.auto && ev.auto.course ? U.courseColor(ev.auto.course) : '';
        return `<div class="wv-blk ${cls}${cc ? ' has-cc' : ''}" style="top:${top}%;height:${h.toFixed(2)}%${cc ? ';--cc:' + cc : ''}"
          data-act="cal.wkOpen" data-id="${ev.id}" data-date="${iso}"
          title="${U.esc(ev.start + '–' + ev.end + '　' + (ev.title || ''))}">
          <b>${U.esc((ev.title || '').slice(0, 12))}</b><i>${U.esc(ev.start)}</i>
          ${ev.auto ? '' : `<span class="wv-grip" title="按住下拉改时长"></span>`}</div>`;
      }).join('');
      const isToday = iso === today;
      const isBusy = (s.busyDays || []).indexOf(iso) >= 0;
      /* 列头小负荷：这一天排了多少小时，一眼看出哪几天太满 */
      const dayMin = shown.reduce((a, { ev }) => a + Math.max(0, U.toMin(ev.end) - U.toMin(ev.start)), 0);
      const dueN = DB.state.tasks.filter(t => t.status !== 'done' && t.due === iso).length;
      const loadTxt = isBusy ? '不排' : dayMin >= 30 ? (Math.round(dayMin / 6) / 10) + 'h' : '';
      const loadCls = isBusy ? 'off' : dayMin >= 480 ? 'heavy' : dayMin >= 240 ? 'mid' : '';
      let nowLine = '';
      if (isToday) {
        const nm = new Date().getHours() * 60 + new Date().getMinutes();
        if (nm >= base && nm <= end) {
          nowLine = `<div class="wv-now" data-now style="top:${((nm - base) / span * 100).toFixed(2)}%"><i></i></div>`;
        }
      }
      heads.push(`<button class="wv-h ${isToday ? 'today' : ''} ${iso === this._sel ? 'sel' : ''}${isBusy ? ' busy' : ''}" data-act="cal.select" data-date="${iso}"${isBusy ? ' title="这天设为不排期"' : ''}>
        <span>${U.WD[U.weekday(iso)]}</span><b>${U.fromISO(iso).getDate()}</b>
        <em class="wv-load ${loadCls}" title="${isBusy ? '这天不排期' : U.fmtDur(dayMin) + '、' + shown.length + ' 项'}">${loadTxt}</em>${dueN ? `<i class="wv-due-dot" title="${dueN} 个任务这天截止"></i>` : ''}</button>`);
      cols.push(`<div class="wv-col ${isToday ? 'today' : ''}${isBusy ? ' busy' : ''}" data-date="${iso}"><div class="wv-body">${blocks}${nowLine}</div></div>`);
    }
    const marks = [];
    for (let m = Math.ceil(base / 60) * 60; m < end; m += 60) {
      marks.push(`<div class="wv-line" style="top:${((m - base) / span * 100).toFixed(2)}%"><span>${U.toTime(m)}</span></div>`);
    }
    return `<div class="wv-head"><span class="wv-gut-h"></span><div class="wv-heads">${heads.join('')}</div></div>
      <div class="wv">
      <div class="wv-gut">${marks.join('')}</div>
      <div class="wv-days">${cols.join('')}</div>
    </div>`;
  },

  /* 一周里要交的任务：不用一天一天点，周视图下面直接排出来 */
  weekDueHtml() {
    const ws = this.weekStart(), we = U.addDays(ws, 6), today = U.todayISO();
    const all = (DB.state.tasks || []).filter(t => t && t.status !== 'done' && t.due && t.due <= we && t.due >= U.addDays(ws, -30));
    const late = all.filter(t => t.due < today).sort((a, b) => a.due.localeCompare(b.due));
    const due = all.filter(t => t.due >= today).sort((a, b) => a.due.localeCompare(b.due) || String(a.title || '').localeCompare(String(b.title || ''), 'zh'));
    const rows = late.concat(due).slice(0, 8);
    const total = all.length;
    if (!total) {
      return `<div class="wk-due wk-due-empty">
        <div class="wk-due-h"><b>本周要交</b><span class="muted">这周没有要交的任务</span></div>
      </div>`;
    }
    return `<details class="wk-due">
      <summary><b>本周要交</b><span class="muted">${total} 个未完成${late.length ? ' · ' + late.length + ' 个已逾期' : ''}</span>
        <span class="wk-due-more"><span class="when-closed">展开</span><span class="when-open">收起</span></span></summary>
      <div class="wk-due-body">
      ${rows.map(t => `<button type="button" class="wk-due-row" data-act="task.edit" data-id="${t.id}" title="点一下改这个任务">
        <span class="wk-due-date ${t.due < today ? 'late' : ''}">${t.due < today ? '逾期 ' : ''}${U.WD[U.weekday(t.due)]} ${t.due.slice(5).replace('-', '/')}</span>
        <span class="wk-due-title">${U.esc(t.title || '未命名')}</span>
        <span class="wk-due-meta">${U.esc(t.course || '通用')}${t.dueTime ? ' · ' + U.esc(t.dueTime) : ''}</span>
      </button>`).join('')}
      ${total > rows.length ? `<p class="small muted" style="margin:6px 0 0">还有 ${total - rows.length} 个，去任务页看全部。</p>` : ''}
      <p class="small muted" style="margin:6px 0 0"><button class="btn btn-sm" data-act="cal.gotoTasks">去任务页</button></p>
      </div>
    </details>`;
  },

  monthDueHtml() {
    const ms = U.isoDate(new Date(this._y, this._m, 1));
    const me = U.isoDate(new Date(this._y, this._m + 1, 0));
    const today = U.todayISO();
    const all = (DB.state.tasks || []).filter(t => t && t.status !== 'done' && t.due && t.due <= me && t.due >= U.addDays(ms, -30));
    const late = all.filter(t => t.due < today).sort((a, b) => a.due.localeCompare(b.due));
    const due = all.filter(t => t.due >= today).sort((a, b) => a.due.localeCompare(b.due) || String(a.title || '').localeCompare(String(b.title || ''), 'zh'));
    const rows = late.concat(due).slice(0, 8);
    const total = all.length;
    if (!total) {
      return `<div class="wk-due mo-due wk-due-empty">
        <div class="wk-due-h"><b>本月要交</b><span class="muted">这个月没有要交的任务</span></div>
      </div>`;
    }
    return `<details class="wk-due mo-due">
      <summary><b>本月要交</b><span class="muted">${total} 个未完成${late.length ? ' · ' + late.length + ' 个已逾期' : ''}</span>
        <span class="wk-due-more"><span class="when-closed">展开</span><span class="when-open">收起</span></span></summary>
      <div class="wk-due-body">
      ${rows.map(t => `<button type="button" class="wk-due-row" data-act="task.edit" data-id="${t.id}" title="点一下改这个任务">
        <span class="wk-due-date ${t.due < today ? 'late' : ''}">${t.due < today ? '逾期 ' : ''}${U.WD[U.weekday(t.due)]} ${t.due.slice(5).replace('-', '/')}</span>
        <span class="wk-due-title">${U.esc(t.title || '未命名')}</span>
        <span class="wk-due-meta">${U.esc(t.course || '通用')}${t.dueTime ? ' · ' + U.esc(t.dueTime) : ''}</span>
      </button>`).join('')}
      ${total > rows.length ? `<p class="small muted" style="margin:6px 0 0">还有 ${total - rows.length} 个，去任务页看全部。</p>` : ''}
      <p class="small muted" style="margin:6px 0 0"><button class="btn btn-sm" data-act="cal.gotoTasks">去任务页</button></p>
      </div>
    </details>`;
  },

  openForm(id, presetDate, preset) {
    const ev = id ? DB.state.events.find(e => e.id === id) : null;
    const d = ev ? ev.date : (presetDate || U.todayISO());
    const p = preset || {};
    const ctpl = DB.templateList ? DB.templateList('events') : [];
    const body = `
      ${ev && ev.auto ? `<div class="small" style="background:var(--accent-soft);color:var(--accent);padding:9px 12px;border-radius:9px;margin-bottom:12px;line-height:1.7">
        这是自动排期生成的自动安排。改动它会在下次重排时被重新计算；想固定下来，可以在「自动排期」页暂停自动跟随。
      </div>` : ''}
      ${!ev ? `<div class="tpl-row">
        <span class="small muted">常用：</span>
        ${[['上课', 90, '课程', ''], ['开会', 60, '会议', ''], ['实验', 120, '课程', '实验室'], ['考试', 120, '考试', ''], ['线上会', 45, '会议', '线上']]
          .map(([n, m, t, pl]) => `<button type="button" class="chip" data-etpl="${n}" data-min="${m}" data-type="${t}" data-place="${pl}">${n}</button>`).join('')}
      </div>` : ''}
      ${!ev && ctpl.length ? `<div class="tpl-row">
        <span class="small muted">我的模板：</span>
        ${ctpl.map(x => `<button type="button" class="chip" data-ectpl="${x.id}" title="点一下填入：${U.esc(x.title || x.name)}">${U.esc(x.name)}</button>`).join('')}
      </div>` : ''}
      <label class="field"><span>标题</span>
        <input type="text" id="fTitle" value="${U.esc(ev ? ev.title : (p.title || ''))}" placeholder="例如：高等数学作业 / 和导师讨论" autofocus></label>
      <div class="field-row">
        <label class="field"><span>日期</span><input type="date" id="fDate" value="${d}"></label>
        <label class="field"><span>类型</span>
          <select id="fType">
            ${['课程', '会议', '安排', '考试', '其他'].map(t => `<option ${(ev && ev.type === t) || (!ev && p.type === t) ? 'selected' : ''}>${t}</option>`).join('')}
          </select></label>
      </div>
      <div class="field-row">
        <label class="field"><span>开始</span><input type="time" id="fStart" value="${U.esc(ev ? ev.start : (p.start || '09:00'))}"></label>
        <label class="field"><span>结束</span><input type="time" id="fEnd" value="${U.esc(ev ? ev.end : (p.end || '10:00'))}"></label>
      </div>
      <div class="tpl-row" style="margin-top:-5px">
        <span class="small muted">时长：</span>
        ${[30, 60, 90, 120].map(m => `<button type="button" class="chip" data-dur="${m}">${m < 60 ? m + ' 分钟' : (m / 60) + ' 小时'}</button>`).join('')}
      </div>
      <div id="fClash" class="small" style="display:none;margin:-2px 0 9px;color:var(--warn);line-height:1.7"></div>
      <label class="field"><span>地点（可选）</span><div class="row" style="gap:6px;align-items:center"><input type="text" id="fPlace" value="${U.esc(ev && ev.place ? ev.place : (p.place || ''))}" placeholder="教室 / 线上会议链接" style="flex:1"><button type="button" class="btn btn-sm" data-act="event.maplink" title="地点是网址就直接打开，不是网址就用高德地图搜索">打开</button></div></label>
      <label class="field"><span>备注（可选）</span><textarea id="fNote" rows="2" placeholder="需要准备什么">${U.esc(ev && ev.note ? ev.note : (p.note || ''))}</textarea></label>
      <label class="field"><span>提前提醒</span>
        <select id="fLead">
          <option value=""${!ev || ev.lead == null ? ' selected' : ''}>跟随设置（默认 ${Number((DB.state.settings || {}).remindLead) || 0} 分钟）</option>
          ${[0, 5, 10, 15, 30, 60, 120].map(m => `<option value="${m}"${ev && Number(ev.lead) === m ? ' selected' : ''}>${m === 0 ? '到点才提醒' : '提前 ' + m + ' 分钟'}</option>`).join('')}
        </select></label>
      <div class="field-row">
        <label class="field"><span>重复</span>
          <select id="fRep">
            <option value="">不重复</option>
            <option value="daily"${ev && ev.repeat && ev.repeat.daily ? ' selected' : ''}>每天</option>
            <option value="weekly"${ev && ev.repeat && ev.repeat.weekly && !ev.repeat.biweekly ? ' selected' : ''}>每周同一天</option>
            <option value="biweekly"${ev && ev.repeat && ev.repeat.biweekly ? ' selected' : ''}>每两周</option>
            <option value="weekday"${ev && ev.repeat && ev.repeat.weekday ? ' selected' : ''}>工作日（周一到周五）</option>
            <option value="monthly"${ev && ev.repeat && ev.repeat.monthly ? ' selected' : ''}>每月同一天（房租、还款这类）</option>
          </select></label>
        <label class="field" id="fUntilWrap" style="display:${ev && ev.repeat ? 'block' : 'none'}">
          <span>重复到哪天</span>
          <input type="date" id="fUntil" value="${U.esc(ev && ev.repeat && ev.repeat.until ? ev.repeat.until : U.addDays(d, 60))}"></label>
      </div>`;

    U.modal({
      title: ev ? '编辑日程' : '新建日程',
      body,
      footer: `${ev ? '<button class="btn btn-danger" id="fDel">删除</button>' : ''}
               ${ev && !ev.repeat ? '<button class="btn" id="fDup" title="按这条的内容再排一次，默认放到下周同一天">再排一次</button>' : ''}
               ${!ev || !ev.auto ? '<button class="btn" id="fTpl" title="把当前填写的内容存成常用模板，下次新建点一下就能填">存成模板</button>' : ''}
               <div class="spacer"></div>
               <button class="btn" data-modal-close>取消</button>
               <button class="btn btn-primary" id="fSave">保存</button>`,
      onMount(el, close) {
        const rep = U.$('#fRep', el), wrap = U.$('#fUntilWrap', el);
        rep.onchange = () => { wrap.style.display = rep.value ? 'block' : 'none'; };
        /* 时间冲突提示 + 最近空档 */
        const clashBox = U.$('#fClash', el);
        const findFree = () => {
          const date = U.$('#fDate', el).value || U.todayISO();
          const dur = Math.max(15, (U.toMin(U.$('#fEnd', el).value || '10:00') - U.toMin(U.$('#fStart', el).value || '09:00')) || 60);
          const pref = U.toMin(U.$('#fStart', el).value || '09:00');
          const dayS = U.toMin((DB.state.settings || {}).dayStart || '08:00');
          const dayE = U.toMin((DB.state.settings || {}).dayEnd || '22:30');
          const busy = DB.eventsOn(date)
            .filter(x => (!ev || x.ev.id !== ev.id) && x.ev.start && x.ev.end)
            .map(x => [Math.max(dayS, U.toMin(x.ev.start)), Math.min(dayE, U.toMin(x.ev.end))])
            .filter(x => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
          const gaps = [];
          let cur = dayS;
          busy.forEach(([s, e]) => {
            if (s - cur >= dur) gaps.push([cur, s]);
            cur = Math.max(cur, e);
          });
          if (dayE - cur >= dur) gaps.push([cur, dayE]);
          let best = null;
          gaps.forEach(([s, e]) => {
            const cand = Math.min(Math.max(pref, s), e - dur);
            if (!best || Math.abs(cand - pref) < Math.abs(best - pref) || (Math.abs(cand - pref) === Math.abs(best - pref) && cand > best)) best = cand;
          });
          return best == null ? null : { start: U.toTime(best), end: U.toTime(best + dur) };
        };
        const checkClash = () => {
          if (!clashBox) return;
          const date = U.$('#fDate', el).value || U.todayISO();
          const st = U.$('#fStart', el).value, en = U.$('#fEnd', el).value;
          if (!st || !en || U.toMin(en) <= U.toMin(st)) { clashBox.style.display = 'none'; return; }
          const hit = DB.eventsOn(date).filter(x => (!ev || x.ev.id !== ev.id) && x.ev.start && x.ev.end
            && U.toMin(x.ev.start) < U.toMin(en) && U.toMin(x.ev.end) > U.toMin(st));
          if (!hit.length) { clashBox.style.display = 'none'; return; }
          const free = findFree();
          const names = hit.slice(0, 2).map(x => '「' + U.esc(x.ev.title || '未命名') + '」' + U.esc(x.ev.start + '–' + x.ev.end)).join('、');
          clashBox.innerHTML = `⚠ 和 ${names} 重叠${hit.length > 2 ? ' 等 ' + hit.length + ' 个安排' : ''}。`
            + (free ? ` <button type="button" class="btn btn-sm" id="fFree" style="margin-left:4px">挪到 ${free.start}–${free.end}</button>` : ' 今天没有能塞下的空档了。');
          clashBox.style.display = 'block';
          const fb = U.$('#fFree', el);
          if (fb) fb.onclick = () => {
            U.$('#fStart', el).value = free.start;
            U.$('#fEnd', el).value = free.end;
            checkClash();
            U.toast('挪到 ' + free.start + '–' + free.end + ' 了', 'ok');
          };
        };
        ['#fDate', '#fStart', '#fEnd'].forEach(s => { const n = U.$(s, el); if (n) n.onchange = checkClash; });
        el.querySelectorAll('[data-dur]').forEach(b => {
          b.onclick = () => {
            const st = U.$('#fStart', el).value || '09:00';
            U.$('#fEnd', el).value = U.toTime(Math.min(23 * 60 + 59, U.toMin(st) + Number(b.dataset.dur)));
            checkClash();
          };
        });
        const stEl = U.$('#fStart', el), enEl = U.$('#fEnd', el);
        if (stEl && enEl) {
          stEl.addEventListener('focus', () => { stEl.dataset.prev = stEl.value; });
          stEl.addEventListener('change', () => {
            const prev = stEl.dataset.prev || stEl.value;
            let dur = U.toMin(enEl.value || '00:00') - U.toMin(prev || '00:00');
            if (!(dur > 0)) dur = 60;
            enEl.value = U.toTime(Math.min(23 * 60 + 59, U.toMin(stEl.value) + dur));
            stEl.dataset.prev = stEl.value;
            checkClash();
          });
        }
        setTimeout(checkClash, 30);
        el.querySelectorAll('[data-etpl]').forEach(b => {
          b.onclick = () => {
            const ti = U.$('#fTitle', el);
            ti.value = b.dataset.etpl + '：';
            U.$('#fType', el).value = b.dataset.type;
            const st = U.$('#fStart', el).value || '09:00';
            U.$('#fEnd', el).value = U.toTime(Math.min(23 * 60 + 59, U.toMin(st) + Number(b.dataset.min || 60)));
            const pl = U.$('#fPlace', el);
            if (pl && !pl.value.trim() && b.dataset.place) pl.value = b.dataset.place;
            checkClash();
            ti.focus();
            ti.setSelectionRange(ti.value.length, ti.value.length);
          };
        });
        el.querySelectorAll('[data-ectpl]').forEach(b => {
          b.onclick = () => {
            const tp = DB.templateList('events').find(x => x.id === b.dataset.ectpl);
            if (!tp) return;
            U.$('#fTitle', el).value = tp.title || tp.name || '';
            U.$('#fType', el).value = tp.type || '安排';
            const st = U.$('#fStart', el).value || tp.start || '09:00';
            U.$('#fStart', el).value = st;
            U.$('#fEnd', el).value = U.toTime(Math.min(23 * 60 + 59, U.toMin(st) + Number(tp.min || 60)));
            if (tp.place) U.$('#fPlace', el).value = tp.place;
            if (tp.note) U.$('#fNote', el).value = tp.note;
            checkClash();
            U.toast('已填入模板「' + tp.name + '」，改完就能存', 'ok');
          };
        });
        const tplBtn = U.$('#fTpl', el);
        if (tplBtn) tplBtn.onclick = () => {
          const title = U.$('#fTitle', el).value.trim();
          if (!title) { U.toast('先写标题，再存模板', 'warn'); return; }
          const st = U.$('#fStart', el).value || '09:00';
          const en = U.$('#fEnd', el).value || '10:00';
          const min = Math.max(15, U.toMin(en) - U.toMin(st) || 60);
          DB.saveTemplate('events', {
            name: title.slice(0, 16), title, type: U.$('#fType', el).value,
            min, place: U.$('#fPlace', el).value.trim(), note: U.$('#fNote', el).value.trim()
          });
          U.toast('已存成「我的模板」，下次新建点一下就能填', 'ok');
        };
        U.$('#fSave', el).onclick = () => {
          const title = U.$('#fTitle', el).value.trim();
          if (!title) { U.toast('标题不能为空', 'err'); return; }
          const start = U.$('#fStart', el).value || '09:00';
          let end = U.$('#fEnd', el).value || '10:00';
          if (U.toMin(end) <= U.toMin(start)) end = U.toTime(U.toMin(start) + 60);
          const data = {
            title, date: U.$('#fDate', el).value || U.todayISO(), start, end,
            type: U.$('#fType', el).value, place: U.$('#fPlace', el).value.trim(),
            note: U.$('#fNote', el).value.trim(),
            repeat: (() => {
              const kind = rep.value;
              if (!kind) return null;
              return { [kind]: true, until: U.$('#fUntil', el).value || U.addDays(U.$('#fDate', el).value || U.todayISO(), 60) };
            })(),
            lead: (() => { const v = U.$('#fLead', el).value; return v === '' ? null : Number(v); })()
          };
          let saved = null;
          if (ev) { DB.updateEvent(ev.id, data); saved = ev; }
          else saved = DB.addEvent(data);
          close(); App.render();
          U.toast(ev ? '已更新' : '已加入日程', 'ok');
          /* 冲突检查要把刚保存的这条本身排除掉，否则新加一条会「和自己重叠」；
             时间以数据库里校正后的值为准，避免拿 24:30 这种还没落库的时间去比 */
          const fresh = saved && DB.state.events.find(x => x.id === saved.id);
          const probe = Object.assign({}, data, fresh || saved || {}, { id: saved && saved.id });
          const cl = DB.clashes ? DB.clashes(probe) : [];
          if (cl.length) U.toast(`这段时间和「${cl[0].title}」重叠了，要不要改一下？`, 'warn', 7000);
        };
        const del = U.$('#fDel', el);
        if (del) del.onclick = async () => {
          close();
          if (await U.confirmBox('删除日程', `确定删除「${ev.title}」吗？`, { danger: true, okText: '删除' })) {
            const before = DB.snapshot();
            DB.deleteEvent(ev.id); App.render();
            const msg = `已把「${ev.title}」放进回收站`;
            if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '日程');
            else U.toast(msg, 'ok');
          }
        };
        const dup = U.$('#fDup', el);
        if (dup) dup.onclick = () => {
          const pre = {
            title: ev.title, start: ev.start, end: ev.end,
            type: ev.type, place: ev.place, note: ev.note
          };
          const next = U.addDays(ev.date, 7);
          close();
          setTimeout(() => ViewCalendar.openForm(null, next, pre), 40);
        };
      }
    });
  },

  /* 生成一张竖版周安排图：发群、存手机、打印都清楚 */
  weekShareCanvas() {
    const ws = this.weekStart(), we = U.addDays(ws, 6), today = U.todayISO();
    const W = 1080, pad = 64;

    let total = 0, count = 0;
    const days = [];
    for (let i = 0; i < 7; i++) {
      const iso = U.addDays(ws, i);
      const evs = DB.eventsOn(iso).slice().sort((a, b) => (a.ev.start || '').localeCompare(b.ev.start || ''));
      evs.forEach(({ ev }) => {
        const a = U.toMin(ev.start), b = U.toMin(ev.end);
        total += Math.max(0, b - a); count++;
      });
      days.push({ iso, evs });
    }

    /* 空白天不再占一整行，图会按这一周的真实内容变高变矮；内容多时仍不超过 1800 */
    const rowHs = days.map(d => !d.evs.length ? 104 : d.evs.length === 1 ? 124 : d.evs.length === 2 ? 138 : 158);
    const top = 292;
    const weekTasks = (DB.state.tasks || []).filter(t => t && t.status !== 'done' && t.due && t.due <= we && t.due >= U.addDays(ws, -30));
    const lateTasks = weekTasks.filter(t => t.due < today).sort((a, b) => a.due.localeCompare(b.due));
    const dueTasks = weekTasks.filter(t => t.due >= today).sort((a, b) => a.due.localeCompare(b.due));
    const orderedTasks = lateTasks.concat(dueTasks);
    const taskRows = orderedTasks.slice(0, 4);
    const taskH = orderedTasks.length ? 54 + taskRows.length * 38 + (orderedTasks.length > 4 ? 24 : 0) + 22 : 0;
    const H = Math.max(980, top + rowHs.reduce((a, b) => a + b, 0) + taskH + 84);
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

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = muted; ctx.font = '500 24px ' + FONT;
    ctx.fillText('知 行 台  ·  W E E K L Y', pad, 88);
    ctx.fillStyle = text; ctx.font = '700 66px ' + FONT;
    ctx.fillText('这一周', pad, 176);
    ctx.fillStyle = muted; ctx.font = '400 26px ' + FONT;
    ctx.fillText(`${ws.slice(5).replace('-', '/')} – ${we.slice(5).replace('-', '/')}   ·   ${count} 项   ·   ${U.fmtDur(total)}`, pad, 222);
    ctx.fillStyle = accent; rr(pad, 248, 76, 8, 4); ctx.fill();

    let y = top;
    days.forEach((d, i) => {
      const rowH = rowHs[i];
      ctx.fillStyle = card; rr(pad, y, W - pad * 2, rowH - 12, 22); ctx.fill();
      if (d.iso === U.todayISO()) { ctx.fillStyle = accent; rr(pad, y + 20, 6, rowH - 52, 3); ctx.fill(); }
      ctx.fillStyle = i >= 5 ? accent : text; ctx.font = '700 30px ' + FONT;
      ctx.fillText(U.WD[U.weekday(d.iso)], pad + 30, y + 48);
      ctx.fillStyle = muted; ctx.font = '500 23px ' + FONT;
      ctx.fillText(d.iso.slice(5).replace('-', '/'), pad + 30, y + 84);
      ctx.strokeStyle = line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad + 152, y + 24); ctx.lineTo(pad + 152, y + rowH - 38); ctx.stroke();
      const x = pad + 184;
      if (!d.evs.length) {
        ctx.fillStyle = muted; ctx.font = '400 25px ' + FONT;
        ctx.fillText('空着', x, y + 58);
        y += rowH;
        return;
      }
      d.evs.slice(0, 3).forEach(({ ev }, j) => {
        const ey = y + 48 + j * 36;
        const raw = String(ev.title || '未命名');
        const au = ev.auto || {};
        const overdue = au.overdue || raw.indexOf('（逾期）') >= 0;
        const seg = (au.total > 1 && au.seg) ? [null, au.seg, au.total] : raw.match(/（第(\d+)\/(\d+)段）/);
        const clean = raw.replace(/（逾期）/g, '').replace(/（第\d+\/\d+段）/g, '').trim() || '未命名';
        const extra = [ev.place || '', seg ? `第${seg[1]}/${seg[2]}段` : ''].filter(Boolean).join(' · ');
        ctx.fillStyle = overdue ? (dark ? '#ff8a8a' : '#c43a3a') : accent;
        ctx.font = '600 21px ' + FONT;
        ctx.fillText(ev.start || '', x, ey);
        ctx.fillStyle = text; ctx.font = '500 24px ' + FONT;
        ctx.fillText(clip(clean + (extra ? ' · ' + extra : ''), 24, W - pad - x - 120), x + 92, ey);
      });
      if (d.evs.length > 3) {
        ctx.fillStyle = muted; ctx.font = '400 20px ' + FONT;
        ctx.fillText('+' + (d.evs.length - 3) + ' 项', x, y + rowH - 34);
      }
      y += rowH;
    });

    if (orderedTasks.length) {
      const ty = y + 16;
      ctx.fillStyle = accent; rr(pad, ty, 76, 8, 4); ctx.fill();
      ctx.fillStyle = text; ctx.font = '700 32px ' + FONT;
      ctx.fillText('本周要交', pad, ty + 46);
      ctx.fillStyle = muted; ctx.font = '500 22px ' + FONT;
      ctx.fillText(`${orderedTasks.length} 个未完成${lateTasks.length ? ' · ' + lateTasks.length + ' 个已逾期' : ''}`, pad + 190, ty + 46);
      taskRows.forEach((t, i) => {
        const ry = ty + 84 + i * 38;
        const late = t.due < today;
        ctx.fillStyle = late ? (dark ? '#ff8a8a' : '#c43a3a') : muted;
        ctx.font = '500 21px ' + FONT;
        ctx.fillText(`${late ? '逾期 ' : ''}${U.WD[U.weekday(t.due)]} ${t.due.slice(5).replace('-', '/')}`, pad, ry);
        ctx.fillStyle = text; ctx.font = '500 23px ' + FONT;
        const right = t.course || '';
        ctx.fillText(clip((t.title || '未命名') + (t.dueTime ? ' · ' + t.dueTime : ''), 23, W - pad - 220 - 130), pad + 220, ry);
        if (right) {
          ctx.fillStyle = muted; ctx.font = '400 19px ' + FONT; ctx.textAlign = 'right';
          ctx.fillText(clip(right, 19, 150), W - pad, ry); ctx.textAlign = 'left';
        }
      });
      if (orderedTasks.length > taskRows.length) {
        ctx.fillStyle = muted; ctx.font = '400 20px ' + FONT;
        ctx.fillText(`还有 ${orderedTasks.length - taskRows.length} 个，去任务页看全部`, pad, ty + 84 + taskRows.length * 38);
      }
    }

    ctx.fillStyle = muted; ctx.font = '400 21px ' + FONT;
    ctx.fillText('本地数据 · 由知行台生成', pad, H - 38);
    ctx.textAlign = 'right';
    ctx.fillText(ws.slice(0, 4), W - pad, H - 38);
    ctx.textAlign = 'left';
    return canvas;
  },

  /* 生成一张竖版月安排图：一眼看完整月，适合发群或打印贴墙 */
  monthShareCanvas() {
    const W = 1080, pad = 64;
    const y = this._y, m = this._m;
    let days = U.monthMatrix(y, m);
    let lastIn = 0;
    days.forEach((iso, i) => { if (U.fromISO(iso).getMonth() === m) lastIn = i; });
    days = days.slice(0, (Math.floor(lastIn / 7) + 1) * 7);
    const rows = days.length / 7;
    const cellW = (W - pad * 2) / 7;
    const gridTop = 330, rowH = 126;
    const ms = U.isoDate(new Date(y, m, 1));
    const me = U.isoDate(new Date(y, m + 1, 0));
    const today = U.todayISO();
    const tasks = DB.state.tasks || [];
    const monthAll = tasks.filter(t => t && t.status !== 'done' && t.due && t.due <= me && t.due >= U.addDays(ms, -30));
    const monthLate = monthAll.filter(t => t.due < today).sort((a, b) => a.due.localeCompare(b.due));
    const monthDue = monthAll.filter(t => t.due >= today).sort((a, b) => a.due.localeCompare(b.due));
    const monthOrdered = monthLate.concat(monthDue);
    const monthRows = monthOrdered.slice(0, 3);
    const taskH = monthOrdered.length ? 58 + monthRows.length * 34 + (monthOrdered.length > 3 ? 22 : 0) + 20 : 0;
    const H = gridTop + rows * rowH + taskH + 82;
    const byDay = {};
    const seen = {};
    let count = 0, total = 0;
    days.forEach(iso => {
      const evs = this._shown(iso);
      byDay[iso] = evs;
      if (U.fromISO(iso).getMonth() !== m) return;
      evs.forEach(({ ev }) => {
        const key = ev.id + '@' + iso;
        if (seen[key]) return;
        seen[key] = 1;
        count++;
        total += Math.max(0, U.toMin(ev.end) - U.toMin(ev.start));
      });
    });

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
    const red = dark ? '#ff8a8a' : '#c43a3a';
    const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';
    const rr = (x, yy, w, h, r) => {
      const k = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + k, yy);
      ctx.arcTo(x + w, yy, x + w, yy + h, k);
      ctx.arcTo(x + w, yy + h, x, yy + h, k);
      ctx.arcTo(x, yy + h, x, yy, k);
      ctx.arcTo(x, yy, x + w, yy, k);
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

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = muted; ctx.font = '500 24px ' + FONT;
    ctx.fillText('知 行 台  ·  M O N T H L Y', pad, 88);
    ctx.fillStyle = text; ctx.font = '700 66px ' + FONT;
    ctx.fillText(`${y} 年 ${m + 1} 月`, pad, 176);
    ctx.fillStyle = muted; ctx.font = '400 26px ' + FONT;
    ctx.fillText(`${count} 项 · ${U.fmtDur(total)}${monthOrdered.length ? ' · ' + monthOrdered.length + ' 个任务待办' : ''}`, pad, 222);
    ctx.fillStyle = accent; rr(pad, 248, 76, 8, 4); ctx.fill();

    const wd = ['一', '二', '三', '四', '五', '六', '日'];
    ctx.textAlign = 'center';
    wd.forEach((d, i) => {
      ctx.fillStyle = i >= 5 ? accent : muted;
      ctx.font = '600 20px ' + FONT;
      ctx.fillText(d, pad + cellW * i + cellW / 2, 300);
    });
    ctx.textAlign = 'left';
    ctx.strokeStyle = line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, 316); ctx.lineTo(W - pad, 316); ctx.stroke();

    days.forEach((iso, i) => {
      const col = i % 7, row = Math.floor(i / 7);
      const x = pad + col * cellW, yy = gridTop + row * rowH;
      const inMonth = U.fromISO(iso).getMonth() === m;
      const isToday = iso === U.todayISO();
      if (inMonth) {
        ctx.fillStyle = isToday ? (dark ? 'rgba(81,69,229,.28)' : 'rgba(81,69,229,.09)') : card;
        rr(x + 3, yy + 3, cellW - 6, rowH - 10, 14); ctx.fill();
      }
      if (isToday) {
        ctx.strokeStyle = accent; ctx.lineWidth = 1.5;
        rr(x + 3, yy + 3, cellW - 6, rowH - 10, 14); ctx.stroke();
      }
      const dayN = U.fromISO(iso).getDate();
      if (isToday) {
        ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x + 30, yy + 30, 20, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff';
      } else {
        ctx.fillStyle = inMonth ? (col >= 5 ? accent : text) : muted;
      }
      ctx.font = '700 25px ' + FONT;
      ctx.fillText(String(dayN), x + 16, yy + 39);
      if (!inMonth) return;
      const dueN = tasks.filter(t => t.status !== 'done' && t.due === iso).length;
      if (dueN) {
        ctx.fillStyle = red; ctx.beginPath(); ctx.arc(x + cellW - 19, yy + 22, 5, 0, Math.PI * 2); ctx.fill();
      }
      const evs = byDay[iso] || [];
      if (!evs.length) return;
      evs.slice(0, 2).forEach(({ ev }, j) => {
        const ey = yy + 67 + j * 22;
        const cc = ev.auto && ev.auto.course ? U.courseColor(ev.auto.course) : '';
        ctx.fillStyle = cc || (ev.type === '安排' ? accent : muted);
        ctx.beginPath(); ctx.arc(x + 19, ey - 5, 4, 0, Math.PI * 2); ctx.fill();
        const raw = String(ev.title || '未命名').replace(/（逾期）/g, '').replace(/（第\d+\/\d+段）/g, '').trim() || '未命名';
        ctx.fillStyle = inMonth ? text : muted; ctx.font = '400 17px ' + FONT;
        ctx.fillText(clip(raw, 17, cellW - 40), x + 28, ey);
      });
      if (evs.length > 2) {
        ctx.fillStyle = muted; ctx.font = '400 15px ' + FONT;
        ctx.fillText(`+${evs.length - 2}`, x + 28, yy + 113);
      }
    });

    if (monthOrdered.length) {
      const ty = gridTop + rows * rowH + 18;
      ctx.fillStyle = accent; rr(pad, ty, 76, 8, 4); ctx.fill();
      ctx.fillStyle = text; ctx.font = '700 30px ' + FONT;
      ctx.fillText('本月要交', pad, ty + 42);
      ctx.fillStyle = muted; ctx.font = '500 21px ' + FONT;
      ctx.fillText(`${monthOrdered.length} 个未完成${monthLate.length ? ' · ' + monthLate.length + ' 个已逾期' : ''}`, pad + 190, ty + 42);
      monthRows.forEach((t, i) => {
        const ry = ty + 76 + i * 34;
        const late = t.due < today;
        ctx.fillStyle = late ? red : muted; ctx.font = '500 19px ' + FONT;
        ctx.fillText(`${late ? '逾期 ' : ''}${U.WD[U.weekday(t.due)]} ${t.due.slice(5).replace('-', '/')}`, pad, ry);
        ctx.fillStyle = text; ctx.font = '500 21px ' + FONT;
        const right = t.course || '';
        ctx.fillText(clip((t.title || '未命名') + (t.dueTime ? ' · ' + t.dueTime : ''), 21, W - pad - 220 - 130), pad + 220, ry);
        if (right) {
          ctx.fillStyle = muted; ctx.font = '400 18px ' + FONT; ctx.textAlign = 'right';
          ctx.fillText(clip(right, 18, 150), W - pad, ry); ctx.textAlign = 'left';
        }
      });
      if (monthOrdered.length > monthRows.length) {
        ctx.fillStyle = muted; ctx.font = '400 19px ' + FONT;
        ctx.fillText(`还有 ${monthOrdered.length - monthRows.length} 个，去任务页看全部`, pad, ty + 76 + monthRows.length * 34);
      }
    }

    ctx.fillStyle = muted; ctx.font = '400 21px ' + FONT;
    ctx.fillText('本地数据 · 由知行台生成', pad, H - 38);
    ctx.textAlign = 'right';
    ctx.fillText(`${y}/${String(m + 1).padStart(2, '0')}`, W - pad, H - 38);
    ctx.textAlign = 'left';
    return canvas;
  },

  /* 把整月安排导成 Markdown：按天分段，末尾附上逾期和本月到期的事 */
  monthExportText() {
    const y = this._y, m = this._m;
    const ms = U.isoDate(new Date(y, m, 1));
    const me = U.isoDate(new Date(y, m + 1, 0));
    const today = U.todayISO();
    const L = [`# ${y} 年 ${m + 1} 月安排`, ''];
    let total = 0, items = 0;
    const dim = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= dim; d++) {
      const iso = U.isoDate(new Date(y, m, d));
      const evs = DB.eventsOn(iso).slice().sort((a, b) => (a.ev.start || '').localeCompare(b.ev.start || ''));
      if (!evs.length) continue;
      L.push(`## ${U.fmtCN(iso)}`);
      evs.forEach(({ ev }) => {
        total += Math.max(0, U.toMin(ev.end) - U.toMin(ev.start));
        items++;
        L.push(`- ${ev.start}–${ev.end}　${ev.title || '未命名'}${ev.place ? '　@' + ev.place : ''}${ev.auto ? '（自动排期）' : ''}`);
      });
      L.push('');
    }
    const tasks = DB.state.tasks || [];
    const due = tasks.filter(t => t.status !== 'done' && t.due && t.due >= ms && t.due <= me)
      .sort((a, b) => a.due.localeCompare(b.due));
    const late = tasks.filter(t => t.status !== 'done' && t.due && t.due < ms && t.due >= U.addDays(ms, -30))
      .sort((a, b) => a.due.localeCompare(b.due));
    if (late.length) {
      L.push('## 之前拖到现在的事');
      late.forEach(t => L.push(`- 逾期 ${U.fmtShort(t.due)}　${t.title}${t.course ? '（' + t.course + '）' : ''}`));
      L.push('');
    }
    if (due.length) {
      L.push('## 这个月到期的事');
      due.forEach(t => L.push(`- ${t.due < today ? '逾期 ' : ''}${U.fmtShort(t.due)}　${t.title}${t.course ? '（' + t.course + '）' : ''}`));
      L.push('');
    }
    L.push(`共 ${items} 项安排，合计 ${U.fmtDur(total)}。`);
    return L.join('\n');
  },

  sharePreview(opts) {
    const isMonth = !!(opts && opts.mode === 'month');
    const c = isMonth ? this.monthShareCanvas() : this.weekShareCanvas();
    const url = c.toDataURL('image/png');
    U.modal({
      title: isMonth ? '这个月的安排图' : '这一周的安排图',
      wide: true,
      body: `<div class="share-prev">
          <img src="${url}" alt="${isMonth ? '这个月的日程安排图' : '这一周的日程安排图'}">
        </div>
        <p class="muted share-note">${isMonth
          ? '图里是这个月每天的主要安排，红点表示有任务截止，不含 API Key；预览框里可以上下滑动。发群、存手机或贴到聊天窗口都可以。'
          : '图里是这一周每天的安排、空档和本周要交的任务，不含 API Key；图比较长，预览框里可以上下滑动。发群、存手机或贴到聊天窗口都可以。'}</p>`,
      footer: `<button class="btn" data-modal-close>关掉</button>
        <button class="btn" data-share-copy>复制图片</button>
        <button class="btn btn-primary" data-share-save>保存图片</button>`,
      onMount: (mask, close) => {
        const save = mask.querySelector('[data-share-save]');
        const copy = mask.querySelector('[data-share-copy]');
        if (save) save.onclick = () => { ViewCalendar.saveShare(c, isMonth ? 'month' : 'week'); close(); };
        if (copy) copy.onclick = () => {
          if (typeof ViewToday !== 'undefined' && ViewToday.copyShare) ViewToday.copyShare(c);
        };
      }
    });
  },

  saveShare(c, mode) {
    const canvas = c || this.weekShareCanvas();
    const month = mode === 'month';
    const name = month
      ? `月安排-${this._y}-${String(this._m + 1).padStart(2, '0')}.png`
      : `一周安排-${this.weekStart()}.png`;
    canvas.toBlob(blob => {
      if (!blob) { U.toast('这张图没生成出来，换个时间再试', 'err'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      U.toast(month ? '月安排图已保存，在下载文件夹里' : '周安排图已保存，在下载文件夹里', 'ok', 4000);
    }, 'image/png');
  },

  actions: {
    'cal.importIcs': () => {
      if (typeof Ingest !== 'undefined' && Ingest.pickIcs) Ingest.pickIcs();
      else U.toast('导入模块还没准备好，刷新一下再试', 'warn');
    },
    'cal.prev': () => {
      const v = ViewCalendar;
      if (v._mode === 'week') {
        const d = U.addDays(v._sel || U.todayISO(), -7);
        v._sel = d; const dt = U.fromISO(d); v._y = dt.getFullYear(); v._m = dt.getMonth();
      } else {
        const keep = U.fromISO(v._sel || U.todayISO()).getDate();
        v._m--; if (v._m < 0) { v._m = 11; v._y--; }
        const dim = new Date(v._y, v._m + 1, 0).getDate();
        v._sel = `${v._y}-${String(v._m + 1).padStart(2, '0')}-${String(Math.min(keep, dim)).padStart(2, '0')}`;
      }
      App.render();
    },
    'cal.next': () => {
      const v = ViewCalendar;
      if (v._mode === 'week') {
        const d = U.addDays(v._sel || U.todayISO(), 7);
        v._sel = d; const dt = U.fromISO(d); v._y = dt.getFullYear(); v._m = dt.getMonth();
      } else {
        const keep = U.fromISO(v._sel || U.todayISO()).getDate();
        v._m++; if (v._m > 11) { v._m = 0; v._y++; }
        const dim = new Date(v._y, v._m + 1, 0).getDate();
        v._sel = `${v._y}-${String(v._m + 1).padStart(2, '0')}-${String(Math.min(keep, dim)).padStart(2, '0')}`;
      }
      App.render();
    },
    /* 把一整天的手动日程抄到第二天：临时改成同一套作息时很省事 */
    'cal.newTask': (el) => {
      if (typeof ViewStudy !== 'undefined' && ViewStudy.openForm) ViewStudy.openForm(null, { due: el.dataset.date || U.todayISO() });
    },
    'cal.copyDay': (el) => {
      const from = (el && el.dataset.date) || ViewCalendar._sel || U.todayISO();
      const to = U.addDays(from, 1);
      const list = DB.state.events.filter(e => !e.auto && !e.repeat && e.date === from);
      if (!list.length) { U.toast('这天没有可复制的手动日程（自动排期的块跟着任务走）', 'warn'); return; }
      let n = 0, skip = 0;
      list.forEach(e => {
        const dup = DB.state.events.some(x => !x.auto && x.date === to && x.start === e.start && x.title === e.title);
        if (dup) { skip++; return; }
        const made = DB.addEvent({
          title: e.title, date: to, start: e.start, end: e.end, type: e.type,
          place: e.place || '', note: e.note || '', lead: e.lead == null ? null : e.lead
        });
        if (!made) { skip++; return; }
        n++;
      });
      if (n && typeof Engine !== 'undefined') { try { Engine.replan({ quiet: true }); } catch (_) { } }
      App.render();
      U.toast(n ? `已把 ${n} 项抄到 ${U.fmtShort(to)}${skip ? `，${skip} 项那边已经有了` : ''}` : '第二天已经有同样的安排了，没有重复抄', n ? 'ok' : 'warn');
    },
    /* 课表、周会这种一周一轮的：把上周同一星期几的安排抄过来，同标题同时段的不重复抄 */
    'cal.copyWeek': async () => {
      const ws = ViewCalendar.weekStart();
      const prev = U.addDays(ws, -7);
      const list = [];
      for (let i = 0; i < 7; i++) {
        const from = U.addDays(prev, i), to = U.addDays(ws, i);
        DB.state.events.filter(e => !e.auto && !e.repeat && e.date === from).forEach(e => {
          const dup = DB.state.events.some(x => !x.auto && x.date === to && x.start === e.start && x.title === e.title);
          if (dup) return;
          list.push({ e, to });
        });
      }
      if (!list.length) {
        U.toast('上周这几天没有可抄的安排（或者本周已经都有了）', 'warn');
        return;
      }
      const ok = await U.confirmBox('抄上周的安排', `上周（${U.fmtShort(prev)}–${U.fmtShort(U.addDays(prev, 6))}）有 ${list.length} 条能抄到本周，比如「${list[0].e.title}」${U.fmtShort(list[0].to)} ${list[0].e.start}。重复的会自动跳过。`, { okText: '抄过来' });
      if (!ok) return;
      let n = 0;
      list.forEach(({ e, to }) => {
        DB.addEvent({
          title: e.title, date: to, start: e.start, end: e.end,
          type: e.type || '课程', place: e.place || '', note: e.note || '',
          lead: e.lead == null ? undefined : e.lead
        });
        n++;
      });
      if (typeof Engine !== 'undefined') Engine.replan({ quiet: true });
      App.render();
      U.toast(`抄过来 ${n} 条，冲突的可以在日历上直接拖开`, 'ok');
    },
    'cal.mode': (el) => { ViewCalendar._mode = el.dataset.m; App.render(); },
    /* 把这一周导成一份 Markdown：打印、发群里、贴进笔记都能用 */
    'cal.exportWeek': async () => {
      const ws = ViewCalendar.weekStart();
      const we = U.addDays(ws, 6);
      const L = [`# 一周安排 ${ws.slice(5).replace('-', '/')} – ${we.slice(5).replace('-', '/')}`, ''];
      let total = 0, items = 0;
      for (let i = 0; i < 7; i++) {
        const iso = U.addDays(ws, i);
        const evs = DB.eventsOn(iso).slice().sort((a, b) => (a.ev.start || '').localeCompare(b.ev.start || ''));
        if (!evs.length) continue;
        L.push(`## ${U.fmtCN(iso)}`);
        evs.forEach(({ ev }) => {
          const a = U.toMin(ev.start), b = U.toMin(ev.end);
          total += Math.max(0, b - a);
          items++;
          L.push(`- ${ev.start}–${ev.end}　${ev.title || '未命名'}${ev.place ? '　@' + ev.place : ''}${ev.auto ? '（自动排期）' : ''}`);
        });
        L.push('');
      }
      const dueTasks = (DB.state.tasks || []).filter(t => t.status !== 'done' && t.due && t.due >= ws && t.due <= we);
      if (dueTasks.length) {
        L.push('## 这周到期的事');
        dueTasks.sort((a, b) => (a.due || '').localeCompare(b.due || '')).forEach(t => {
          L.push(`- ${U.fmtShort(t.due)}　${t.title}${t.course ? '（' + t.course + '）' : ''}`);
        });
        L.push('');
      }
      L.push(`共 ${items} 项安排，合计 ${U.fmtDur(total)}。`);
      const name = `一周安排-${ws}.md`;
      if (!items && !dueTasks.length) { U.toast('这一周还是空的，先加点安排再导', 'warn'); return; }
      if (window.ZxtDesk && ZxtDesk.saveText) { ZxtDesk.saveText(name, L.join('\n')); }
      else U.download(name, L.join('\n'));
    },
    'cal.shareWeek': () => ViewCalendar.sharePreview(),
    'cal.exportMonth': () => {
      const txt = ViewCalendar.monthExportText();
      if (txt.indexOf('共 0 项安排') >= 0 && txt.indexOf('## ') < 0) { U.toast('这个月还是空的，先加点安排再导', 'warn'); return; }
      const name = `月安排-${ViewCalendar._y}-${String(ViewCalendar._m + 1).padStart(2, '0')}.md`;
      if (window.ZxtDesk && ZxtDesk.saveText) { ZxtDesk.saveText(name, txt); }
      else U.download(name, txt);
    },
    'cal.shareMonth': () => ViewCalendar.sharePreview({ mode: 'month' }),
    'cal.gotoTasks': () => App.goto('study'),
    'cal.wkOpen': (el) => {
      if (ViewCalendar._skipClick && Date.now() - ViewCalendar._skipClick < 400) return;
      ViewCalendar._sel = el.dataset.date; App.render(); ViewCalendar.openForm(el.dataset.id, el.dataset.date);
    },
    'cal.today': () => { const n = new Date(); ViewCalendar._y = n.getFullYear(); ViewCalendar._m = n.getMonth(); ViewCalendar._sel = U.todayISO(); App.render(); },
    /* 整天设为不排期：旅行、考试、回家这类日子，自动安排不要往里塞 */
    'cal.busy': (el) => {
      const d = el.dataset.date;
      const list = Array.isArray(DB.state.settings.busyDays) ? DB.state.settings.busyDays.slice() : [];
      const i = list.indexOf(d);
      if (i >= 0) list.splice(i, 1); else list.push(d);
      DB.state.settings.busyDays = list;
      DB.commit();
      try { Engine.replan({ manual: true, quiet: true }); } catch (_) { }
      App.render();
      U.toast(i >= 0 ? `${U.fmtShort(d)} 恢复自动排期` : `${U.fmtShort(d)} 已设为不排期，自动安排会绕开这天`, 'ok');
    },
    'cal.select': (el) => {
      ViewCalendar._sel = el.dataset.date;
      const d = U.fromISO(ViewCalendar._sel);
      ViewCalendar._y = d.getFullYear(); ViewCalendar._m = d.getMonth();
      App.render();
      /* 窄窗口时右侧日面板会折到月历下面，点完日子自动带过去，不用自己往下找 */
      if (window.innerWidth < 1200) setTimeout(() => {
        const p = document.querySelector('.day-panel');
        if (p) p.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }, 60);
    },
    /* 撞车角标：跳到最近那个撞车的日子，并把第一条撞车的日程高亮出来 */
    'cal.clash': (el) => {
      const d = el.dataset.date;
      ViewCalendar._sel = d;
      const dd = U.fromISO(d);
      ViewCalendar._y = dd.getFullYear(); ViewCalendar._m = dd.getMonth();
      App.render();
      U.toast(U.fmtShort(d) + ' 有安排撞在一起了，左下角能看到详情', 'warn');
    },
    'cal.toggleAuto': () => {
      ViewCalendar._hideAuto = !ViewCalendar._hideAuto;
      App.render();
      U.toast(ViewCalendar._hideAuto ? '已藏起自动排期，只看手动安排' : '自动排期显示回来了', 'ok');
    },
    'event.new': (el) => ViewCalendar.openForm(null, el.dataset.date),
    'event.edit': (el) => ViewCalendar.openForm(el.dataset.id),
    'event.maplink': () => {
      const box = U.$('#fPlace');
      const v = box ? String(box.value || '').trim() : '';
      if (!v) { U.toast('先在左边填个地点，或粘贴会议链接', 'warn'); if (box) box.focus(); return; }
      const url = /^https?:\/\//i.test(v)
        ? v
        : 'https://uri.amap.com/search?keyword=' + encodeURIComponent(v) + '&city=' + encodeURIComponent((DB.state.settings || {}).city || '福州');
      try { window.open(url, '_blank', 'noopener'); }
      catch (_) { U.copyText(url); U.toast('浏览器没打开，链接已复制', 'warn'); }
    },
    'event.skip': (el) => {
      const ev = DB.state.events.find(e => e.id === el.dataset.id);
      const d = el.dataset.date;
      if (!ev || !d) return;
      const skip = (ev.skip || []).slice();
      if (skip.indexOf(d) < 0) skip.push(d);
      DB.updateEvent(ev.id, { skip });
      Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast('这一次已跳过，其他日子照常', 'ok');
    },
    'event.del': async (el) => {
      const ev = DB.state.events.find(e => e.id === el.dataset.id);
      if (!ev) return;
      const msg = ev.repeat
        ? `「${ev.title}」是重复日程。确定删除整个系列吗？只想去掉某一天，请用旁边带斜杠的「跳过这一次」。`
        : `确定删除「${ev.title}」吗？`;
      if (await U.confirmBox('删除日程', msg, { danger: true, okText: ev.repeat ? '删除整个系列' : '删除' })) {
        const before = DB.snapshot();
        DB.deleteEvent(ev.id); App.render();
        const done = `已把「${ev.title}」放进回收站`;
        if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, done, '日程');
        else U.toast(done, 'ok');
      }
    }
  }
};



