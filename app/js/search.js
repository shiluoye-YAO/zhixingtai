/* ============ 全局搜索（Ctrl + F） ============ */
const Search = (() => {
  let mask = null, list = [], active = 0, prevFocus = null;

  const collect = (q) => {
    const kw = String(q || '').trim().toLowerCase();
    const hit = s => String(s || '').toLowerCase().indexOf(kw) >= 0;
    const out = [];
    const iso = U.todayISO();

    if (!kw) {
      /* 空着的时候先给几个常用动作，比一堆列表更省事 */
      [['＋ 新建任务', '写一句要做的事，自动估时排进日历', 'task.new'],
       ['＋ 加一条日程', '带日期时间的那种', 'event.new'],
       ['＋ 记一条注意事项', '怕忘的事先记下来', 'note.new'],
       ['▶ 开始专注', '现在就开始一个番茄钟', 'focus.start'],
       ['📎 投喂资料', '文件、截图、视频丢给它读', 'ingest.open'],
       window.ZXT_PHONE_URL ? ['📱 手机传文件', '扫码把手机里的照片、PDF、视频传进来', 'data.phone'] : null,
       ['💬 问 AI', '带着今天的日程问一句，不用自己找入口', 'chat.open'],
       ['⟳ 重新排一遍', '按最新的任务和空闲时间重排', 'plan.now'],
       window.ZXT_DESKTOP ? ['💾 磁盘备份', '看看每天自动留的那几份，还能回到某一天', 'desk.backups'] : null,
       window.ZXT_DESKTOP ? ['🤝 合并导入', '把另一份备份加进来，不覆盖现在的', 'data.merge'] : null].filter(Boolean).forEach(([title, sub, act]) => out.push({
        group: '常用', icon: '⚡', title, sub, go: { act }
      }));
      DB.eventsOn(iso).slice(0, 4).forEach(x => out.push({
        group: '今天', icon: '日', title: x.ev.title, sub: `${x.ev.start}–${x.ev.end}${x.ev.place ? ' · ' + x.ev.place : ''}`,
        go: { view: 'calendar', date: iso }
      }));
      DB.state.tasks.filter(t => t.status !== 'done').slice(0, 3).forEach(t => out.push({
        group: '待办任务', icon: '任', title: t.title, sub: `${t.course} · 预计 ${U.fmtDur(t.est)}`, go: { view: 'study', id: t.id }
      }));
      DB.state.notes.filter(n => !n.done && n.pinned).slice(0, 3).forEach(n => out.push({
        group: '置顶事项', icon: '记', title: n.title, sub: (n.content || '').slice(0, 40), go: { view: 'notes', id: n.id }
      }));
      DB.countdownList().slice(0, 3).forEach(c => out.push({
        group: '倒数日', icon: c.icon || '⏳', title: c.title, sub: `${c.nextDate} · ${Countdown.text(c)}`,
        go: { view: 'today' }
      }));
      return out;
    }

    if (kw) out.push({
      group: '问问 AI', icon: '知', title: '问 AI：' + q.trim().slice(0, 34),
      sub: '带着今天的日程和任务回答，只给建议，不会自动改日程', go: { ai: q.trim() }
    });

    DB.state.events.filter(e => !e.auto && (hit(e.title) || hit(e.place) || hit(e.note))).slice(0, 6).forEach(e => out.push({
      group: '日程', icon: '日', title: e.title, sub: `${U.fmtShort(e.date)} ${e.start}–${e.end}${e.repeat ? ' · 每周' : ''}`,
      go: { view: 'calendar', date: e.date }
    }));
    DB.state.tasks.filter(t => hit(t.title) || hit(t.course) || hit(t.desc) || (t.steps || []).some(s => hit(s.t)) || (t.links || []).some(hit)).slice(0, 6).forEach(t => out.push({
      group: '任务', icon: '任', title: t.title, sub: `${t.course} · ${U.fmtDur(t.est)}${t.due ? ' · ' + U.fmtShort(t.due) + ' 截止' : ''}${t.status === 'done' ? ' · 已完成' : ''}`,
      go: { view: 'study', id: t.id }
    }));
    DB.state.notes.filter(n => hit(n.title) || hit(n.content) || hit((n.tags || []).join(' '))).slice(0, 6).forEach(n => out.push({
      group: '事项', icon: '记', title: n.title, sub: (n.content || '').slice(0, 44), go: { view: 'notes', id: n.id }
    }));
    DB.state.money.filter(m => hit(m.note) || hit(m.cat) || hit(m.amount)).slice(0, 5).forEach(m => out.push({
      group: '账目', icon: '¥', title: `${m.note || m.cat} ${m.type === 'in' ? '+' : '-'}¥${Number(m.amount).toFixed(2)}`,
      sub: `${U.fmtShort(m.date)} · ${m.cat}`, go: { view: 'money', month: String(m.date || '').slice(0, 7), id: m.id }
    }));
    DB.state.habits.filter(h => hit(h.name)).slice(0, 4).forEach(h => out.push({
      group: '习惯', icon: '✓', title: h.name, sub: `连续 ${DB.habitStreak(h.id)} 天 · 近 30 天 ${DB.habitRate(h.id, 30).hit} 次`, go: { view: 'habit', id: h.id }
    }));
    (DB.state.ingestLog || []).filter(l => hit(l.files) || hit(l.summary)).slice(0, 3).forEach(l => out.push({
      group: '资料', icon: '📎', title: l.files, sub: (l.summary || '').slice(0, 46), go: { view: 'stats' }
    }));
    (DB.state.notices || []).filter(n => hit(n.title) || hit(n.body)).slice(0, 3).forEach(n => out.push({
      group: '提醒', icon: '🔔', title: n.title || '提醒', sub: (n.body || '').slice(0, 46), go: { act: 'data.notices' }
    }));
    (DB.state.focusLog || []).filter(f => hit(f.title)).slice(0, 4).forEach(f => out.push({
      group: '专注', icon: '⏳', title: f.title || '专注记录', sub: `${U.fmtShort(f.date)} · ${U.fmtDur(Number(f.min) || 0)}`, go: { view: 'stats' }
    }));
    (DB.templateList ? DB.templateList('tasks') : []).filter(t => hit(t.name) || hit(t.title) || hit(t.course)).slice(0, 3).forEach(t => out.push({
      group: '模板', icon: '🧩', title: t.name || t.title || '未命名模板', sub: `任务模板 · ${t.course || '通用'} · 约 ${U.fmtDur(t.est || 60)}`, go: { act: 'data.tpl' }
    }));
    (DB.templateList ? DB.templateList('events') : []).filter(t => hit(t.name) || hit(t.title) || hit(t.place)).slice(0, 2).forEach(t => out.push({
      group: '模板', icon: '🧩', title: t.name || t.title || '未命名模板', sub: `日程模板 · ${t.type || '安排'} · ${U.fmtDur(t.min || 60)}`, go: { act: 'data.tpl' }
    }));
    DB.countdownList().filter(c => hit(c.title) || hit(c.note)).slice(0, 4).forEach(c => out.push({
      group: '倒数日', icon: c.icon || '⏳', title: c.title, sub: `${c.nextDate} · ${Countdown.text(c)}${c.note ? ' · ' + c.note.slice(0, 20) : ''}`,
      go: { view: 'today' }
    }));
    /* 一条都没搜到：给个出口，直接把这句话记下来 */
    if (!out.length) out.push({
      group: '新建', icon: '＋', title: '把「' + q.trim() + '」记成一条', sub: '回车打开快速记录，自动识别日期和时长',
      go: { quick: q.trim() }
    });
    return out;
  };

  const paint = () => {
    const box = U.$('#gsList');
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="gs-empty">没找到。<br>可以试试更短的关键词，或者先把它记进事项。</div>`;
      U.$('#gsCount').textContent = '';
      return;
    }
    let last = '';
    let idx = -1;
    box.innerHTML = list.map((r, i) => {
      const head = r.group !== last ? `<div class="gs-group">${last = r.group}</div>` : '';
      idx = i;
      return head + `<button class="gs-item ${i === active ? 'on' : ''}" data-i="${idx}">
        <i class="gs-ico">${U.esc(r.icon)}</i>
        <div class="gs-t"><b>${U.esc(r.title)}</b><span>${U.esc(r.sub || '')}</span></div>
        <em>${r.group}</em>
      </button>`;
    }).join('');
    U.$('#gsCount').textContent = list.length + ' 条结果';
  };

  const go = (item) => {
    close();
    if (!item) return;
    if (item.go.ai) { if (typeof AIChat !== 'undefined') AIChat.ask(item.go.ai); return; }
    if (item.go.quick) { App.quickAdd(item.go.quick); return; }
    if (item.go.act) {
      /* 动作都挂在全局点击委托上，造一个临时按钮点一下就相当于点了它 */
      const b = document.createElement('button');
      b.setAttribute('data-act', item.go.act);
      b.style.display = 'none';
      document.body.appendChild(b);
      b.click();
      b.remove();
      return;
    }
    if (item.go.view === 'calendar' && item.go.date) {
      ViewCalendar._sel = item.go.date;
      const d = U.fromISO(item.go.date);
      ViewCalendar._y = d.getFullYear(); ViewCalendar._m = d.getMonth();
      App.goto('calendar');
    } else if (item.go.view === 'money' && item.go.month) {
      ViewMoney._ym = item.go.month;
      App.goto('money');
    } else App.goto(item.go.view);
    /* 跳过去之后把那条标一下，不然一页十几条还得自己找 */
    if (item.go.id) {
      setTimeout(() => {
        const sel = item.go.view === 'money'
          ? '#view .mn-item[data-id="' + item.go.id + '"]'
          : '#view [data-id="' + item.go.id + '"]';
        const el = document.querySelector(sel);
        if (!el) return;
        el.classList.add('flash-hit');
        if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(() => el.classList.remove('flash-hit'), 1600);
      }, 80);
    }
  };

  const onInput = (v) => { list = collect(v); active = 0; paint(); };

  const move = (d) => {
    if (!list.length) return;
    active = (active + d + list.length) % list.length;
    paint();
    const el = U.$(`.gs-item[data-i="${active}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  };

  const close = () => {
    if (!mask) return;
    mask.remove(); mask = null; list = []; active = 0;
    document.removeEventListener('keydown', onKey, true);
    if (prevFocus && prevFocus.focus && document.body.contains(prevFocus)) { try { prevFocus.focus(); } catch (_) { } }
    prevFocus = null;
  };

  function onKey(e) {
    if (!mask) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); go(list[active]); }
    else if (e.key === 'Tab') {
      const f = [...mask.querySelectorAll('input,button')].filter(x => !x.disabled && (x.offsetWidth || x.offsetHeight));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (!mask.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  const open = () => {
    if (mask) { U.$('#gsInput').focus(); return; }
    prevFocus = document.activeElement;
    mask = document.createElement('div');
    mask.className = 'gs-mask';
    mask.innerHTML = `<div class="gs-box" role="dialog" aria-modal="true" aria-label="全局搜索">
      <div class="gs-in">
        <span class="gs-mag" aria-hidden="true">⌕</span>
        <input id="gsInput" autocomplete="off" aria-label="搜索日程、任务、事项、账目、习惯、倒数日" placeholder="找日程、任务、事项、账目、习惯、倒数日…">
        <button class="gs-x" data-gs-close aria-label="关闭搜索">×</button>
      </div>
      <div class="gs-list" id="gsList"></div>
      <div class="gs-foot"><span>↑ ↓ 选择 · 回车跳过去 · Esc 关掉</span><span id="gsCount"></span></div>
    </div>`;
    document.body.appendChild(mask);
    const inp = U.$('#gsInput');
    inp.oninput = () => onInput(inp.value);
    mask.addEventListener('click', e => {
      if (e.target === mask || e.target.closest('[data-gs-close]')) { close(); return; }
      const it = e.target.closest('.gs-item');
      if (it) go(list[Number(it.dataset.i)]);
    });
    document.addEventListener('keydown', onKey, true);
    onInput('');
    inp.focus();
  };

  const init = () => {
    document.addEventListener('keydown', e => {
      if (!((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f')) return;
      const t = e.target || {};
      /* 正在输入框里编辑时，把 Ctrl+F 让给系统查找，别把整页搜索顶出来 */
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable) return;
      e.preventDefault(); open();
    });
  };

  return { open, close, init };
})();

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => Search.init());
