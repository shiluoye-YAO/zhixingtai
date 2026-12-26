/* ============ 习惯打卡 ============ */
const HABIT_ICONS = ['✅', '📖', '🏃', '💧', '🧘', '🛏️', '🥗', '✍️', '🎧', '🧹', '💊', '🌙'];

const ViewHabit = {
  render() {
    const iso = U.todayISO();
    const hs = DB.state.habits;
    const doneToday = hs.filter(h => DB.isChecked(h.id, iso)).length;
    const pct = hs.length ? Math.round(doneToday / hs.length * 100) : 0;

    const head = `<div class="card card-pad hb-head">
      <div class="hb-head-l">
        <div class="hb-ring" style="--p:${pct}">
          <b>${doneToday}/${hs.length}</b>
          <span>今天</span>
        </div>
        <div>
          <h3 style="font-size:15px">${hs.length ? (doneToday === hs.length ? '今天全部打完，稳' : '今天还有 ' + (hs.length - doneToday) + ' 个没打卡') : '还没有习惯'}</h3>
          <p class="small muted">${hs.length ? '点一下就打卡；长按/右键的 × 可以删。连续天数会自己算。' : '先加几个想坚持的小事，比如喝 8 杯水、读书 20 分钟、晚上 12 点前睡。'}</p>
        </div>
      </div>
      <button class="btn btn-primary" data-act="habit.new">＋ 新建习惯</button>
    </div>`;

    const tiles = hs.length ? `<div class="hb-tiles">${hs.map(h => {
      const on = DB.isChecked(h.id, iso);
      const streak = DB.habitStreak(h.id);
      const rate = DB.habitRate(h.id, 30);
      return `<div class="hb-tile ${on ? 'on' : ''}">
        <button class="hb-btn" data-act="habit.check" data-id="${h.id}" title="${on ? '取消今天的打卡' : '打卡'}">
          <span class="hb-ico">${U.esc(h.icon || '✅')}</span>
          <b>${U.esc(h.name)}</b>
          <em>${streak ? '连续 ' + streak + ' 天' : '还没开始'}${h.remind ? ' · ⏰ ' + h.remind : ''}</em>
        </button>
        <div class="hb-tile-foot">
          <span class="small muted">近 30 天 ${rate.hit}/${rate.days}</span>
          <span class="spacer"></span>
          <button class="icon-btn" data-act="habit.edit" data-id="${h.id}" title="改名字、换图标、调每周目标" aria-label="改名字、换图标、调每周目标">✎</button>
          <button class="icon-btn" data-act="habit.del" data-id="${h.id}" title="删除" aria-label="删除">✕</button>
        </div>
      </div>`;
    }).join('')}</div>` : '';

    /* 近 14 天格子 */
    const days = [];
    for (let i = 13; i >= 0; i--) days.push(U.addDays(iso, -i));
    const table = hs.length ? `<div class="hb-grid">
      <div class="hb-row hb-row-head">
        <span class="hb-name">习惯</span>
        ${days.map(d => `<span class="hb-cell-h ${d === iso ? 'today' : ''}">${U.WD[U.weekday(d)].replace('周', '')}</span>`).join('')}
        <span class="hb-sum">完成率</span>
      </div>
      ${hs.map(h => {
        const rate = DB.habitRate(h.id, 14);
        return `<div class="hb-row">
          <span class="hb-name">${U.esc(h.icon || '✅')} ${U.esc(h.name)}</span>
          ${days.map(d => {
            const on = DB.isChecked(h.id, d);
            const future = d > iso;
            return `<button class="hb-cell ${on ? 'on' : ''} ${d === iso ? 'today' : ''}" ${future ? 'disabled' : ''}
              data-act="habit.check" data-id="${h.id}" data-d="${d}" title="${U.fmtCN(d)}${on ? ' 已打卡' : ' 点一下补打卡'}">${on ? '✓' : ''}</button>`;
          }).join('')}
          <span class="hb-sum">${rate.pct}%</span>
        </div>`;
      }).join('')}
    </div>` : '';

    return `${head}
      ${hs.length ? '' : `<div class="card card-pad mt16">
        <div class="card-head"><h3>没想好加什么？先点一个试试 <span class="hint">点一下就建好，之后随时能改名</span></h3></div>
        <div class="hb-presets">
          ${[['💧', '喝够 8 杯水', 7], ['📖', '读 20 分钟书', 5], ['🛏️', '12 点前睡', 7], ['🏃', '运动 30 分钟', 4], ['✍️', '背单词', 5]]
        .map(([ico, name, t]) => `<button class="chip hb-preset" data-act="habit.preset" data-ico="${ico}" data-name="${name}" data-t="${t}">${ico} ${name}</button>`).join('')}
        </div>
      </div>`}
      <div class="mt16">${tiles}</div>
      ${hs.length ? `<div class="card card-pad mt16">
        <div class="card-head"><h3>近两周 <span class="hint">昨天忘了打也能补，点格子就行</span></h3></div>
        ${table}
      </div>` : ''}
      ${hs.length ? `<div class="card card-pad mt16">
        <div class="card-head"><h3>本周目标 <span class="hint">近 7 天打了几次，和你想做的差多少</span></h3></div>
        <div class="hb-weeks">${hs.map(h => {
          const r = DB.habitRate(h.id, 7);
          const tgt = Number(h.target) || 7;
          const pct = Math.min(100, Math.round(r.hit / tgt * 100));
          return `<div class="hb-week">
            <span class="hb-week-n">${U.esc(h.icon || '✅')} ${U.esc(h.name)}</span>
            <span class="hb-wbar"><i class="${pct >= 100 ? 'full' : ''}" style="width:${pct}%"></i></span>
            <span class="hb-week-v">${r.hit}/${tgt} 天</span>
          </div>`;
        }).join('')}</div>
      </div>` : ''}`;
  },

  form(id) {
    const h = id ? DB.state.habits.find(x => x.id === id) : null;
    const icons = HABIT_ICONS.map(i => `<button type="button" class="chip hb-ico-pick ${(!h && i === '✅') || (h && h.icon === i) ? 'on' : ''}" data-ico="${i}">${i}</button>`).join('');
    U.modal({
      title: h ? '改习惯' : '新建习惯',
      body: `<label class="field"><span>想坚持什么</span>
          <input type="text" id="hbName" value="${U.esc(h ? h.name : '')}" placeholder="例如：读 20 分钟书、喝够 8 杯水" autofocus></label>
        <div class="field"><span>挑个图标</span><div class="hb-ico-row" id="hbIcons">${icons}</div></div>
        <label class="field"><span>每周目标（天）</span>
          <select id="hbTarget">${[1, 2, 3, 4, 5, 6, 7].map(n => `<option value="${n}"${(h ? (Number(h.target) || 7) : 7) === n ? ' selected' : ''}>${n} 天</option>`).join('')}</select></label>
        <label class="field"><span>每天提醒（可选）</span>
          <input type="time" id="hbRemind" value="${h && h.remind ? h.remind : ''}">
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">到了这个点还没打卡，就弹一条提醒；已经打过就不会吵你。</em></label>`,
      footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="hbSave">保存</button>`,
      onMount(el, close) {
        let ico = h ? h.icon : '✅';
        el.addEventListener('click', e => {
          const b = e.target.closest('[data-ico]');
          if (!b) return;
          ico = b.dataset.ico;
          U.$$('.hb-ico-pick', el).forEach(x => x.classList.toggle('on', x.dataset.ico === ico));
        });
        U.$('#hbSave', el).onclick = () => {
          const name = U.$('#hbName', el).value.trim();
          if (!name) { U.toast('给它起个名字', 'warn'); return; }
          const data = { name: name.slice(0, 20), icon: ico, target: Number(U.$('#hbTarget', el).value), remind: U.$('#hbRemind', el).value || '' };
          if (h) DB.updateHabit(h.id, data); else DB.addHabit(data);
          close(); App.render();
          U.toast(h ? '已更新' : '已加进来，今天就能打卡', 'ok');
        };
      }
    });
  },

  actions: {
    'habit.new': () => ViewHabit.form(null),
    'habit.preset': (el) => {
      const d = el.dataset;
      if (DB.state.habits.some(h => h.name === d.name)) { U.toast('这个已经有了，直接打卡就行', 'warn'); return; }
      DB.addHabit({ name: d.name, icon: d.ico || '✅', target: Number(d.t) || 7 });
      App.render();
      U.toast('「' + d.name + '」加进来了，今天就能打卡', 'ok');
    },
    'habit.edit': (el) => ViewHabit.form(el.dataset.id),
    'habit.check': (el) => {
      const on = DB.toggleCheck(el.dataset.id, el.dataset.d || U.todayISO());
      App.render();
      const h = DB.state.habits.find(x => x.id === el.dataset.id);
      if (on && h) {
        const s = DB.habitStreak(h.id);
        if (s > 1) U.toast(`「${h.name}」连续 ${s} 天`, 'ok');
      }
    },
    'habit.del': async (el) => {
      const h = DB.state.habits.find(x => x.id === el.dataset.id);
      if (!h) return;
      if (await U.confirmBox('删除习惯', `「${h.name}」的打卡记录会一起删掉；删了会进回收站，可以找回。`, { danger: true, okText: '删除' })) {
        const before = DB.snapshot();
        DB.deleteHabit(h.id); App.render();
        const msg = `已把「${h.name}」放进回收站`;
        if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '习惯');
        else U.toast(msg, 'ok');
      }
    }
  }
};