/* ============ 事项 / 注意事项 ============ */
const ViewNotes = {
  _f: 'open',
  _q: '',
  _bulk: false,
  _sel: [],

  render() {
    const all = DB.state.notes.slice().sort((a, b) => (b.pinned - a.pinned) || (b.created - a.created));
    const tags = [...new Set(all.flatMap(n => n.tags || []))];
    const q = this._q.trim().toLowerCase();
    let list = all.filter(n => {
      if (this._f === 'open') return !n.done;
      if (this._f === 'done') return n.done;
      if (this._f === 'pin') return n.pinned && !n.done;
      return true;
    });
    if (q) list = list.filter(n => (n.title + ' ' + n.content + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(q));

    const counts = {
      all: all.length,
      open: all.filter(n => !n.done).length,
      done: all.filter(n => n.done).length,
      pin: all.filter(n => n.pinned && !n.done).length
    };
    const pri = { 0: ['高优先', 'danger'], 1: ['中优先', 'warn'], 2: ['低优先', 'ok'] };
    this._listCache = list.map(n => n.id);

    const cards = list.map(n => {
      const p = pri[n.priority] || pri[1];
      const overdue = n.due && !n.done && n.due < U.todayISO();
      const link = ((n.content || '') + ' ' + (n.title || '')).match(/https?:\/\/[^\s，。；、）)】\]"']+/);
      return `<div class="note-card ${n.done ? 'done' : ''} ${n.pinned ? 'pin' : ''} ${this._bulk ? 'picking' : ''} ${this._sel.indexOf(n.id) >= 0 ? 'picked' : ''}" data-id="${n.id}">
        ${this._bulk ? `<label class="bulk-pick"><input type="checkbox" data-act="note.pick" data-id="${n.id}" ${this._sel.indexOf(n.id) >= 0 ? 'checked' : ''}></label>` : ''}
        <div class="row" style="gap:9px;align-items:flex-start">
          <button type="button" class="chk ${n.done ? 'on' : ''}" data-act="note.toggle" data-id="${n.id}" aria-pressed="${n.done ? 'true' : 'false'}" aria-label="${n.done ? '标记为未完成' : '标记为完成'}">✓</button>
          <div class="nt" style="flex:1" data-act="note.edit" data-id="${n.id}">${U.esc(n.title || '未命名')}</div>
          <button class="icon-btn" data-act="note.pin" data-id="${n.id}" title="${n.pinned ? '取消置顶' : '置顶'}" style="${n.pinned ? 'color:var(--accent)' : ''}" aria-label="${n.pinned ? '取消置顶' : '置顶'}">★</button>
        </div>
        ${n.content ? `<div class="nc">${U.esc(n.content)}</div>` : ''}
        <div class="nf">
          <span class="tag ${p[1]}">${p[0]}</span>
          ${n.due ? `<span class="tag ${overdue ? 'danger' : ''}">${overdue ? '逾期 ' : ''}${U.fmtShort(n.due)}</span>` : ''}
          ${n.remindAt && !n.done ? `<span class="tag warn" title="到点会弹窗提醒">⏰ ${U.fmtShort(String(n.remindAt).slice(0, 10))} ${String(n.remindAt).slice(11, 16)}</span>` : ''}
          ${(n.tags || []).map(t => `<span class="tag accent">${U.esc(t)}</span>`).join('')}
          <div class="spacer"></div>
          ${link ? `<button class="icon-btn" data-act="note.open" data-id="${n.id}" title="用浏览器打开里面的链接" aria-label="用浏览器打开里面的链接">🔗</button>` : ''}
          <button class="icon-btn" data-act="note.copy" data-id="${n.id}" title="复制标题和内容" aria-label="复制标题和内容">⧉</button>
          <button class="icon-btn" data-act="note.toTask" data-id="${n.id}" title="变成任务，自动排进日历" aria-label="变成任务，自动排进日历">⤴</button>
          <button class="icon-btn" data-act="note.toEvent" data-id="${n.id}" title="直接把这条排进日历" aria-label="直接把这条排进日历">📅</button>
          <button class="icon-btn" data-act="note.del" data-id="${n.id}" title="删除" aria-label="删除">✕</button>
        </div>
      </div>`;
    }).join('');

    return `
    <div class="filter-bar">
      <input type="text" id="noteSearch" placeholder="搜索标题、内容、标签…" value="${U.esc(this._q)}" style="max-width:260px">
      ${[['all', '全部', counts.all], ['open', '未完成', counts.open], ['pin', '置顶', counts.pin], ['done', '已完成', counts.done]]
        .map(([k, t, c]) => `<button class="chip ${this._f === k ? 'on' : ''}" data-act="note.filter" data-f="${k}">${t} ${c}</button>`).join('')}
      <div class="spacer"></div>
      <button class="btn ${this._bulk ? 'btn-primary' : ''}" data-act="note.bulkMode">${this._bulk ? '退出批量' : '批量'}</button>
      <button class="btn btn-primary" data-act="note.new">＋ 新建事项</button>
    </div>
    ${this._bulk ? `<div class="bulk-bar">
      <b>已选 ${this._sel.length} 个</b>
      <button class="btn btn-sm" data-act="note.pickAll">全选这批</button>
      <button class="btn btn-sm" data-act="note.bulkDone">标记完成</button>
      <button class="btn btn-sm" data-act="note.bulkPin">置顶/取消</button>
      <button class="btn btn-sm btn-danger" data-act="note.bulkDel">删除</button>
      <button class="btn btn-sm" data-act="note.bulkClear">清空选择</button>
    </div>` : ''}
    ${tags.length ? `<div class="filter-bar" style="margin-top:-4px">
      <span class="small muted">标签：</span>
      ${tags.map(t => `<span class="chip" data-act="note.tag" data-tag="${U.esc(t)}">${U.esc(t)}</span>`).join('')}
    </div>` : ''}
    ${list.length ? `<div class="grid g3">${cards}</div>`
        : `<div class="empty"><b>这里还是空的</b>把论文要求、借阅清单、要提醒自己的事都记进来</div>`}`;
  },

  mount() {
    const inp = U.$('#noteSearch');
    if (inp) {
      inp.oninput = () => { ViewNotes._q = inp.value; App.renderKeepFocus('#noteSearch'); };
      if (ViewNotes._q) inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  },

  openForm(id) {
    const n = id ? DB.state.notes.find(x => x.id === id) : null;
    U.modal({
      title: n ? '编辑事项' : '新建事项',
      body: `
        <label class="field"><span>标题</span>
          <input type="text" id="nTitle" value="${U.esc(n ? n.title : '')}" placeholder="一句话说清要记住什么" autofocus></label>
        <label class="field"><span>详细内容</span>
          <textarea id="nContent" rows="5" placeholder="可以分行写，支持多行">${U.esc(n ? n.content : '')}</textarea></label>
        <div class="field-row">
          <label class="field"><span>重要程度</span>
            <select id="nPri">
              <option value="0" ${n && n.priority === 0 ? 'selected' : ''}>高</option>
              <option value="1" ${!n || n.priority === 1 ? 'selected' : ''}>中</option>
              <option value="2" ${n && n.priority === 2 ? 'selected' : ''}>低</option>
            </select></label>
          <label class="field"><span>截止日期（可选）</span>
            <input type="date" id="nDue" value="${U.esc(n && n.due ? n.due : '')}"></label>
        </div>
        <label class="field"><span>到点提醒（可选）</span>
          <input type="datetime-local" id="nRemind" value="${U.esc(n && n.remindAt ? String(n.remindAt).replace(' ', 'T') : '')}">
          <em class="hint" style="display:block;margin-top:4px;font-style:normal;color:var(--text-3);font-size:11.5px">设了就会像日程一样弹窗提醒，不设就只在首页列出来</em></label>
        <label class="field"><span>标签（用逗号分隔）</span>
          <input type="text" id="nTags" value="${U.esc(n ? (n.tags || []).join('，') : '')}" placeholder="例如：论文，重要"></label>
        <label class="check" style="margin-bottom:6px">
          <input type="checkbox" id="nPin" ${n && n.pinned ? 'checked' : ''}><span>置顶显示在首页</span></label>`,
      footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="nSave">保存</button>`,
      onMount(el, close) {
        U.$('#nSave', el).onclick = () => {
          const title = U.$('#nTitle', el).value.trim();
          if (!title) { U.toast('标题不能为空', 'err'); return; }
          const data = {
            title,
            content: U.$('#nContent', el).value.trim(),
            priority: Number(U.$('#nPri', el).value),
            due: U.$('#nDue', el).value,
            remindAt: (U.$('#nRemind', el).value || '').replace('T', ' ').slice(0, 16),
            tags: U.$('#nTags', el).value.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
            pinned: U.$('#nPin', el).checked
          };
          if (n) DB.updateNote(n.id, data); else DB.addNote(data);
          close(); App.render();
          U.toast(n ? '已保存' : '已记录', 'ok');
        };
      }
    });
  },

  actions: {
    'note.bulkMode': () => { ViewNotes._bulk = !ViewNotes._bulk; ViewNotes._sel = []; App.render(); },
    'note.pick': (el) => {
      const i = ViewNotes._sel.indexOf(el.dataset.id);
      if (i >= 0) ViewNotes._sel.splice(i, 1); else ViewNotes._sel.push(el.dataset.id);
      App.render();
    },
    'note.pickAll': () => { ViewNotes._sel = (ViewNotes._listCache || []).slice(); App.render(); },
    'note.bulkClear': () => { ViewNotes._sel = []; App.render(); },
    'note.bulkDone': () => {
      if (!ViewNotes._sel.length) { U.toast('还没选事项', 'warn'); return; }
      const n = ViewNotes._sel.length;
      ViewNotes._sel.slice().forEach(id => DB.updateNote(id, { done: true }));
      ViewNotes._sel = []; App.render();
      U.toast(`已把 ${n} 条事项标记完成`, 'ok');
    },
    'note.bulkPin': () => {
      if (!ViewNotes._sel.length) { U.toast('还没选事项', 'warn'); return; }
      const sel = ViewNotes._sel.slice();
      const anyOff = sel.some(id => { const n = DB.state.notes.find(x => x.id === id); return n && !n.pinned; });
      sel.forEach(id => DB.updateNote(id, { pinned: anyOff }));
      App.render();
      U.toast(anyOff ? `已置顶 ${sel.length} 条` : `已取消置顶 ${sel.length} 条`, 'ok');
    },
    'note.bulkDel': async () => {
      if (!ViewNotes._sel.length) { U.toast('还没选事项', 'warn'); return; }
      const n = ViewNotes._sel.length;
      if (!await U.confirmBox('批量删除事项', `选中的 ${n} 条会一起删掉，删了会进回收站，可以找回。确定？`, { danger: true, okText: '删除' })) return;
      try { Snapshot.saveNow('批量删除事项前', true); } catch (_) { }
      const before = DB.snapshot();
      ViewNotes._sel.slice().forEach(id => DB.deleteNote(id));
      ViewNotes._sel = []; App.render();
      const msg = `已把 ${n} 条事项放进回收站`;
      if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '事项');
      else U.toast(msg, 'ok');
    },
    'note.new': () => ViewNotes.openForm(null),
    'note.edit': (el) => ViewNotes.openForm(el.dataset.id),
    'note.toggle': (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (n) { DB.updateNote(n.id, { done: !n.done }); App.render(); }
    },
    'note.pin': (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (n) { DB.updateNote(n.id, { pinned: !n.pinned }); App.render(); }
    },
    /* 事项里存了链接：直接甩给系统浏览器打开 */
    'note.copy': async (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (!n) return;
      const txt = [n.title || '', n.content || ''].filter(Boolean).join('\n');
      const ok = await U.copyText(txt);
      U.toast(ok ? '已复制这条事项' : '复制没成功，可以点开手动选', ok ? 'ok' : 'warn');
    },
    'note.open': (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (!n) return;
      const m = ((n.content || '') + ' ' + (n.title || '')).match(/https?:\/\/[^\s，。；、）)】\]"']+/);
      if (!m) { U.toast('这条里没有能打开的链接', 'warn'); return; }
      try { window.open(m[0], '_blank'); } catch (e) { U.toast('打不开：' + m[0], 'warn'); }
    },
    /* 这条事项要占一段时间做：直接开日程表单，标题和备注都带过去 */
    'note.toEvent': (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (!n || typeof ViewCalendar === 'undefined') return;
      const d = (n.due && n.due >= U.todayISO()) ? n.due : U.todayISO();
      const slot = (() => {
        try {
          const now = new Date();
          const startHM = U.toTime(now.getHours() * 60 + now.getMinutes());
          const r = Ingest.freeSlot(d, startHM, 60);
          return r || ['09:00', '10:00'];
        } catch (e) { return ['09:00', '10:00']; }
      })();
      ViewCalendar.openForm(null, d, { title: n.title, note: n.content || '', start: slot[0], end: slot[1] });
    },
    'note.toTask': async (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (!n) return;
      const est = (() => {
        const t = (n.content || '') + n.title;
        const m = t.match(/(\d+)\s*(道|题)/); if (m) return Math.max(30, Number(m[1]) * 8);
        const w = t.match(/(\d+)\s*(字)/); if (w) return Math.max(40, Math.round(Number(w[1]) / 8));
        return 60;
      })();
      DB.addTask({
        course: (n.tags && n.tags[0]) || '通用',
        title: (n.title || '未命名事项').slice(0, 60),
        est,
        due: n.due || '',
        priority: n.priority == null ? 1 : n.priority,
        desc: String(n.content || '').slice(0, 1000),
        steps: [],
        pomodoro: 0
      });
      if (typeof Engine !== 'undefined') Engine.replan({ quiet: true });
      const done = await U.confirmBox('已变成任务', `「${n.title}」已经进了任务列表，预计 ${U.fmtDur(est)}${n.due ? '，' + U.fmtShort(n.due) + ' 截止' : ''}，接下来会自己排进空档。这条事项还要留着吗？`, { okText: '标成已完成', danger: false });
      if (done) DB.updateNote(n.id, { done: true });
      App.render();
      U.toast('去「任务」页能看到，已经被排进日历了', 'ok');
    },
    'note.del': async (el) => {
      const n = DB.state.notes.find(x => x.id === el.dataset.id);
      if (!n) return;
      if (await U.confirmBox('删除事项', `确定删除「${n.title}」吗？删了会进回收站，可以找回。`, { danger: true, okText: '删除' })) {
        const before = DB.snapshot();
        DB.deleteNote(n.id); App.render();
        const msg = `已把「${n.title}」放进回收站`;
        if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '事项');
        else U.toast(msg, 'ok');
      }
    },
    'note.filter': (el) => { ViewNotes._f = el.dataset.f; App.render(); },
    'note.tag': (el) => { ViewNotes._q = el.dataset.tag; ViewNotes._f = 'all'; App.render(); }
  }
};
