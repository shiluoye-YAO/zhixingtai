/* ============ 记账 ============ */
const MONEY_CATS = {
  out: [['餐饮', '🍚'], ['交通', '🚌'], ['学习', '📚'], ['购物', '🛍'], ['娱乐', '🎮'], ['医疗', '💊'], ['居住', '🏠'], ['其他', '🧾']],
  in: [['生活费', '💰'], ['工资', '💼'], ['报销', '🧾'], ['其他', '✨']]
};

const ViewMoney = {
  _ym: '',
  _type: 'out',
  _cat: '餐饮',
  _draft: { amt: '', note: '', date: '' },

  ym() { return this._ym || U.todayISO().slice(0, 7); },

  grab() {
    const a = U.$('#mnAmt'), n = U.$('#mnNote'), d = U.$('#mnDate');
    if (a) this._draft.amt = a.value;
    if (n) this._draft.note = n.value;
    if (d) this._draft.date = d.value;
  },

  iconOf(cat) {
    const all = MONEY_CATS.out.concat(MONEY_CATS.in);
    const hit = all.find(x => x[0] === cat);
    return hit ? hit[1] : '🧾';
  },

  render() {
    const ym = this.ym();
    const m = DB.moneyMonth(ym);
    const budget = Number(DB.state.settings.moneyBudget) || 0;
    const pct = budget ? Math.round(m.out / budget * 100) : 0;
    const barPct = Math.min(100, pct);
    const iso = U.todayISO();
    const [y, mo] = ym.split('-');
    const fixed = (DB.state.settings.fixedCosts || []).slice().sort((a, b) => Number(a.day) - Number(b.day));
    const fixedSum = fixed.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const ymNow = iso.slice(0, 7);
    const paidMap = DB.state.settings.fixedPaid || {};
    const isPaid = x => ym === ymNow && !!paidMap[(x.id || x.name) + '|' + ymNow];
    const unpaid = fixed.filter(x => !isPaid(x));
    const unpaidSum = ym === ymNow ? unpaid.reduce((s, x) => s + (Number(x.amount) || 0), 0) : 0;

    const nav = `<div class="filter-bar">
      <button class="icon-btn mn-nav" data-act="money.month" data-d="-1" title="上个月">‹</button>
      <b class="mn-ym">${y} 年 ${Number(mo)} 月</b>
      <button class="icon-btn mn-nav" data-act="money.month" data-d="1" title="下个月">›</button>
      ${ym !== iso.slice(0, 7) ? '<button class="chip" data-act="money.month" data-d="0">回到本月</button>' : ''}
      <div class="spacer"></div>
      <button class="btn btn-sm" data-act="money.copy" title="把本月明细复制成文字，方便粘到别处">复制明细</button>
      <button class="btn btn-sm" data-act="money.csv" title="导出 CSV，Excel 能直接打开">导出</button>
      <button class="btn btn-sm" data-act="money.budget">预算</button>
    </div>`;

    const kpi = `<div class="grid g3 mn-kpis">
      <div class="card card-pad mn-kpi">
        <span>本月支出</span><b class="out">¥${m.out.toFixed(2)}</b>
        <em>${m.list.filter(x => x.type !== 'in').length} 笔</em>
      </div>
      <div class="card card-pad mn-kpi">
        <span>本月收入</span><b class="in">¥${m.in.toFixed(2)}</b>
        <em>${m.list.filter(x => x.type === 'in').length} 笔</em>
      </div>
      <div class="card card-pad mn-kpi">
        <span>结余</span><b class="${m.in - m.out >= 0 ? 'in' : 'out'}">¥${(m.in - m.out).toFixed(2)}</b>
        <em>${budget ? (pct >= 100 ? '已超预算' : '预算剩余 ¥' + (budget - m.out).toFixed(0)) : '还没设预算'}</em>
      </div>
    </div>`;

    const budgetBar = budget ? `<div class="mn-budget mt16">
      <div class="mn-bd-top"><span>月预算 ¥${budget}</span><span>${pct}%</span></div>
      <div class="mn-bd-bar"><i class="${pct >= 100 ? 'over' : ''}" style="width:${barPct}%"></i></div>
      ${unpaidSum ? `<div class="mn-bd-note">还没交的固定支出 ¥${unpaidSum.toFixed(0)} 还没算进去；全交完预计占预算 ${Math.min(999, Math.round((m.out + unpaidSum) / budget * 100))}%</div>` : ''}
    </div>` : '';

    const cats = m.cats.length ? m.cats.slice(0, 6).map(c => {
      const w = Math.max(3, Math.round(c.sum / (m.cats[0].sum || 1) * 100));
      return `<div class="mn-cat-row">
        <span class="mn-cn">${this.iconOf(c.cat)} ${U.esc(c.cat)}</span>
        <span class="mn-cbar"><i style="width:${w}%"></i></span>
        <span class="mn-cv">¥${c.sum.toFixed(0)}</span>
      </div>`;
    }).join('') : `<div class="empty" style="padding:16px">这个月还没有记账</div>`;

    /* 本月还剩几天、每天还能花多少 */
    const lastDay = new Date(Number(mo) === 12 ? Number(y) + 1 : Number(y), Number(mo) % 12, 0).getDate();
    const todayD = Number(iso.slice(8, 10));
    const cmp = ym === ymNow ? 0 : (ym < ymNow ? -1 : 1);
    const leftDays = cmp === 0 ? Math.max(1, lastDay - todayD + 1) : (cmp < 0 ? 0 : lastDay);
    const spendable = budget ? budget - m.out - unpaidSum : 0;
    const perDay = budget && leftDays ? Math.max(0, spendable / leftDays) : 0;
    const tailMsg = !budget ? '设个月预算，就能算出每天还能花多少'
      : cmp < 0 ? (m.out > budget ? `超预算 ¥${(m.out - budget).toFixed(0)}` : `预算还剩 ¥${(budget - m.out).toFixed(0)}`)
        : cmp > 0 ? `按 ${lastDay} 天算，每天约 ¥${(budget / lastDay).toFixed(0)}`
          : (spendable < 0 ? `算上还没交的固定支出，已经超预算 ¥${Math.abs(spendable).toFixed(0)}`
            : `${unpaidSum ? `扣掉还没交的固定 ¥${unpaidSum.toFixed(0)}，` : ''}每天还能花 <b>¥${perDay.toFixed(0)}</b>`);
    const tail = `<div class="mn-tail">
      <span>${cmp === 0 ? `本月还剩 <b>${leftDays}</b> 天` : (cmp < 0 ? '这个月已经结束' : '下个月还没开始')}</span>
      <span>${tailMsg}</span>
    </div>`;

    const catChips = MONEY_CATS[this._type].map(([c, ic]) =>
      `<button class="chip ${this._cat === c ? 'on' : ''}" data-act="money.cat" data-c="${c}">${ic} ${c}</button>`).join('');
    const recent = (DB.state.money || []).filter(x => x.note).slice(0, 3);
    const fixedCard = `<div class="mn-fixed">
      <div class="mn-fixed-h"><b>每月固定</b><button class="icon-btn" data-act="money.fixedAdd" title="添加房租、话费、会员订阅" aria-label="添加房租、话费、会员订阅">＋</button></div>
      ${fixed.length ? fixed.map(x => `<div class="mn-fixed-row ${isPaid(x) ? 'is-paid' : ''}">
        <span class="mn-fixed-n">${this.iconOf(x.cat)} ${U.esc(x.name)}</span>
        <span class="small muted">每月 ${Number(x.day) || 1} 号</span>
        <b>¥${(Number(x.amount) || 0).toFixed(2)}</b>
        <button class="fx-paid ${isPaid(x) ? 'on' : ''}" data-act="money.fixedPaid" data-id="${x.id}" title="${isPaid(x) ? '本月已交，点一下撤销' : '这个月交过了就点一下'}"${ym === ymNow ? '' : ' style="display:none"'}>${isPaid(x) ? '✓' : '○'}</button>
        <button class="icon-btn" data-act="money.fixedDel" data-id="${x.id}" title="删掉这一项" aria-label="删掉这一项">✕</button>
      </div>`).join('') : `<div class="small muted" style="margin:6px 0 8px">房租、话费、会员订阅，记在这里每月心里有数</div>`}
      ${fixed.length ? `<div class="mn-fixed-sum">合计 <b>¥${fixedSum.toFixed(2)}</b> / 月${ym === ymNow ? (unpaid.length ? ` · 本月待交 <b class="warn-txt">¥${unpaidSum.toFixed(2)}</b>` : ' · 本月都交齐了') : ''}</div>` : ''}
    </div>`;

    const form = `<div class="card card-pad">
      <div class="card-head"><h3>记一笔 <span class="hint">金额、备注都能先填，换分类不会丢</span></h3>
        <div class="mn-seg">
          <button class="chip ${this._type === 'out' ? 'on' : ''}" data-act="money.type" data-t="out">支出</button>
          <button class="chip ${this._type === 'in' ? 'on' : ''}" data-act="money.type" data-t="in">收入</button>
        </div>
      </div>
      <div class="row mn-amt-row">
        <span class="mn-yen">¥</span>
        <input id="mnAmt" class="mn-amt" type="number" inputmode="decimal" step="0.01" min="0"
               placeholder="0.00" value="${U.esc(this._draft.amt)}">
        <input id="mnNote" type="text" class="mn-note" placeholder="备注：食堂午饭、打车去实验室…" value="${U.esc(this._draft.note)}">
      </div>
      <div class="mn-cats">${catChips}</div>
      ${recent.length ? `<div class="mn-recent"><span class="small muted">最近记过</span>${recent.map(x => `<button class="chip" data-act="money.again" data-id="${x.id}" title="填进上面的表单，改完点「记下」">${this.iconOf(x.cat)} ${U.esc(x.note)} ¥${Number(x.amount).toFixed(2)}</button>`).join('')}</div>` : ''}
      <div class="row mt12" style="gap:8px">
        <span class="small muted">日期</span>
        <input type="date" id="mnDate" value="${U.esc(this._draft.date || U.todayISO())}" aria-label="记账日期">
        <div class="spacer"></div>
        <button class="btn btn-primary" data-act="money.save">记下</button>
      </div>
    </div>`;

    const byDay = {};
    m.list.forEach(x => { (byDay[x.date] = byDay[x.date] || []).push(x); });
    const dayKeys = Object.keys(byDay).sort().reverse();
    const detail = dayKeys.length ? dayKeys.map(d => {
      const items = byDay[d].slice().sort((a, b) => b.created - a.created);
      const outSum = items.filter(x => x.type !== 'in').reduce((s, x) => s + Number(x.amount || 0), 0);
      return `<div class="mn-day">
        <div class="mn-day-head"><b>${U.fmtShort(d)} ${U.WD[U.weekday(d)]}</b>
          <span>${outSum ? '支出 ¥' + outSum.toFixed(2) : ''}</span></div>
        ${items.map(x => `<div class="mn-item ${x.type === 'in' ? 'in' : ''}" data-id="${x.id}">
          <i class="mn-ic">${this.iconOf(x.cat)}</i>
          <div class="mn-t"><b>${U.esc(x.note || x.cat)}</b><span>${U.esc(x.cat)}</span></div>
          <div class="mn-v">${x.type === 'in' ? '+' : '-'}¥${Number(x.amount).toFixed(2)}</div>
          <button class="icon-btn" data-act="money.del" data-id="${x.id}" title="删除" aria-label="删除">✕</button>
        </div>`).join('')}
      </div>`;
    }).join('') : `<div class="empty"><b>${Number(mo)} 月还没有记录</b>上面填个金额点「记下」，或者在底部说一句「午饭 25 块」</div>`;

    return `${nav}${kpi}${budgetBar}
      <div class="grid g2 mt16" style="grid-template-columns:1.15fr 1fr">
        ${form}
        <div class="card card-pad mn-side">
          <div class="card-head"><h3>钱花在哪了 <span class="hint">本月分类占比</span></h3></div>
          <div class="mn-cats-list">${cats}</div>
          ${fixedCard}
          ${tail}
        </div>
      </div>
      <div class="card card-pad mt16">
        <div class="card-head"><h3>明细 <span class="hint">按日期倒序</span></h3>
          <span class="small muted">共 ${m.list.length} 笔</span></div>
        <div class="mn-detail">${detail}</div>
      </div>`;
  },

  mount() {
    const a = U.$('#mnAmt');
    if (a) a.focus();
    ['#mnAmt', '#mnNote', '#mnDate'].forEach(sel => {
      const el = U.$(sel);
      if (el) el.addEventListener('input', () => ViewMoney.grab());
    });
    const amt = U.$('#mnAmt');
    if (amt) amt.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); U.$('[data-act="money.save"]').click(); }
    });
  },

  save() {
    this.grab();
    const amt = Number(this._draft.amt);
    if (!isFinite(amt) || amt <= 0) { U.toast('先填个金额', 'warn'); return; }
    const date = this._draft.date || U.todayISO();
    const prevOut = DB.moneyMonth(date.slice(0, 7)).out;
    DB.addMoney({
      type: this._type, amount: amt, cat: this._cat,
      note: String(this._draft.note || '').trim().slice(0, 40), date
    });
    ViewMoney.warnBudget(prevOut, date);
    this._draft = { amt: '', note: '', date };
    this._ym = date.slice(0, 7);
    App.render();
    U.toast(`已记下 ${this._type === 'in' ? '收入' : '支出'} ¥${amt.toFixed(2)}`, 'ok');
  },

  edit(id) {
    const x = DB.state.money.find(i => i.id === id);
    if (!x) return;
    const catOpts = (t) => MONEY_CATS[t].map(([c]) => `<option value="${c}"${x.cat === c ? ' selected' : ''}>${c}</option>`).join('');
    U.modal({
      title: '改这一笔',
      body: `<div class="field-row">
          <label class="field"><span>类型</span><select id="meType">
            <option value="out"${x.type !== 'in' ? ' selected' : ''}>支出</option>
            <option value="in"${x.type === 'in' ? ' selected' : ''}>收入</option></select></label>
          <label class="field"><span>金额</span><input type="number" id="meAmt" step="0.01" min="0" value="${U.esc(x.amount)}"></label>
        </div>
        <label class="field"><span>分类</span><select id="meCat">${catOpts(x.type === 'in' ? 'in' : 'out')}</select></label>
        <label class="field"><span>备注</span><input type="text" id="meNote" value="${U.esc(x.note || '')}"></label>
        <label class="field"><span>日期</span><input type="date" id="meDate" value="${U.esc(x.date)}"></label>`,
      footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="meSave">保存</button>`,
      onMount(el, close) {
        const ty = U.$('#meType', el), ct = U.$('#meCat', el);
        ty.onchange = () => { ct.innerHTML = catOpts(ty.value); };
        U.$('#meSave', el).onclick = () => {
          const amt = Number(U.$('#meAmt', el).value);
          if (!isFinite(amt) || amt <= 0) { U.toast('金额不对', 'warn'); return; }
          DB.updateMoney(id, {
            type: ty.value, amount: amt, cat: ct.value,
            note: U.$('#meNote', el).value.trim().slice(0, 40),
            date: U.$('#meDate', el).value || U.todayISO()
          });
          close(); App.render(); U.toast('已保存', 'ok');
        };
      }
    });
  },

  /* 花到预算 80% / 花超了，随口提醒一句（只在跨过线的那一笔提醒） */
  warnBudget(prevOut, dateISO) {
    const budget = Number(DB.state.settings.moneyBudget) || 0;
    if (!budget) return;
    const ym = (dateISO || U.todayISO()).slice(0, 7);
    const now = DB.moneyMonth(ym).out;
    if (now >= budget && prevOut < budget) {
      const last = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
      const todayD = ym === U.todayISO().slice(0, 7) ? Number(U.todayISO().slice(8, 10)) : last;
      U.toast(`这个月已经花到预算 ¥${budget} 了，剩下 ${Math.max(0, last - todayD + 1)} 天悠着点`, 'warn', 7000);
    } else if (now >= budget * 0.8 && prevOut < budget * 0.8) {
      U.toast(`本月已花 ¥${now.toFixed(0)}，到预算的 ${Math.round(now / budget * 100)}%`, 'warn', 5000);
    }
  },

  actions: {
    'money.type': (el) => { ViewMoney.grab(); ViewMoney._type = el.dataset.t; ViewMoney._cat = MONEY_CATS[el.dataset.t][0][0]; App.render(); },
    'money.cat': (el) => { ViewMoney.grab(); ViewMoney._cat = el.dataset.c; App.render(); },
    'money.save': () => ViewMoney.save(),
    'money.again': (el) => {
      const x = (DB.state.money || []).find(y => y.id === el.dataset.id);
      if (!x) return;
      ViewMoney._type = x.type || 'out';
      ViewMoney._cat = x.cat || '其他';
      ViewMoney._draft = { amt: String(x.amount || ''), note: x.note || '', date: U.todayISO() };
      App.render();
      const a = U.$('#mnAmt');
      if (a) { a.focus(); a.select(); }
      U.toast('已填好，改完金额点「记下」', 'ok');
    },
    'money.month': (el) => {
      const d = Number(el.dataset.d);
      const cur = ViewMoney.ym();
      if (!d) { ViewMoney._ym = U.todayISO().slice(0, 7); App.render(); return; }
      const dt = new Date(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)) - 1 + d, 1);
      ViewMoney._ym = dt.getFullYear() + '-' + U.pad2(dt.getMonth() + 1);
      App.render();
    },
    'money.del': async (el) => {
      const x = DB.state.money.find(i => i.id === el.dataset.id);
      if (!x) return;
      if (await U.confirmBox('删除这一笔', `¥${Number(x.amount).toFixed(2)} ${x.note || x.cat}，删了会进回收站，可以找回。`, { danger: true, okText: '删除' })) {
        const before = DB.snapshot();
        if (x.fixedKey && DB.state.settings.fixedPaid) {
          delete DB.state.settings.fixedPaid[x.fixedKey];
          DB.save();
        }
        DB.deleteMoney(x.id); App.render();
        const msg = x.fixedKey ? '已放进回收站，这条固定支出也恢复成「待交」' : '已放进回收站';
        if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '账目');
        else U.toast(msg, 'ok');
      }
    },
    'money.edit': (el) => ViewMoney.edit(el.dataset.id),
    'money.budget': () => {
      U.modal({
        title: '月预算',
        body: `<label class="field"><span>每个月打算花多少（填 0 表示不设预算）</span>
          <input type="number" id="mbVal" min="0" step="100" value="${Number(DB.state.settings.moneyBudget) || 0}"></label>
          <p class="small muted">超预算时，首页和这一页都会提醒你；只是提示，不会拦你花钱。</p>`,
        footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="mbSave">保存</button>`,
        onMount(el, close) {
          U.$('#mbSave', el).onclick = () => {
            DB.state.settings.moneyBudget = Math.max(0, Math.round(Number(U.$('#mbVal', el).value) || 0));
            DB.commit(); close(); App.render(); U.toast('预算已更新', 'ok');
          };
        }
      });
    },
    'money.fixedAdd': () => {
      U.modal({
        title: '每月固定支出',
        body: `<label class="field"><span>名称</span><input id="fxName" maxlength="20" placeholder="房租 / 话费 / 视频会员"></label>
          <div class="row" style="gap:10px">
            <label class="field" style="flex:1"><span>每月几号</span><input type="number" id="fxDay" min="1" max="31" value="1"></label>
            <label class="field" style="flex:1"><span>金额（元）</span><input type="number" id="fxAmt" min="0" step="0.01" placeholder="0.00"></label>
          </div>
          <label class="field"><span>分类</span><select id="fxCat">${MONEY_CATS.out.map(([c, ic]) => `<option value="${c}">${ic} ${c}</option>`).join('')}</select></label>
          <p class="small muted">这里只是记一笔「每月固定要花多少」。到日子会提醒你；点圆圈标记「已交」时会自动记一笔支出，再点一下撤销会把那笔一起删掉。</p>`,
        footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="fxSave">保存</button>`,
        onMount(el, close) {
          U.$('#fxSave', el).onclick = () => {
            const name = U.$('#fxName', el).value.trim();
            const amt = Number(U.$('#fxAmt', el).value) || 0;
            if (!name) { U.toast('先写个名称', 'warn'); return; }
            if (amt <= 0) { U.toast('金额要大于 0', 'warn'); return; }
            const arr = DB.state.settings.fixedCosts || (DB.state.settings.fixedCosts = []);
            arr.push({ id: U.uid('fx'), name: name.slice(0, 20), amount: Math.round(amt * 100) / 100, day: Math.min(31, Math.max(1, Number(U.$('#fxDay', el).value) || 1)), cat: U.$('#fxCat', el).value || '其他' });
            DB.commit(); close(); App.render();
            U.toast('已加到每月固定', 'ok');
          };
        }
      });
    },
    'money.fixedPaid': (el) => {
      const arr = DB.state.settings.fixedCosts || [];
      const x = arr.find(i => i.id === el.dataset.id);
      if (!x) return;
      const ym = ViewMoney.ym() || U.todayISO().slice(0, 7);
      const key = (x.id || x.name) + '|' + ym;
      const map = DB.state.settings.fixedPaid || (DB.state.settings.fixedPaid = {});
      const dim = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
      const todayISO = U.todayISO();
      const payDate = ym + '-' + U.pad2(ym === todayISO.slice(0, 7)
        ? Math.min(Number(todayISO.slice(8, 10)), dim)
        : Math.min(Number(x.day) || 1, dim));
      let msg = '';
      if (map[key]) {
        delete map[key];
        const before = (DB.state.money || []).length;
        DB.state.money = (DB.state.money || []).filter(m => m.fixedKey !== key);
        msg = `已改回未交${(DB.state.money || []).length < before ? '，顺手删掉了自动记的那笔' : ''}`;
      } else {
        map[key] = Date.now();
        if (!(DB.state.money || []).some(m => m.fixedKey === key)) {
          DB.addMoney({ type: 'out', amount: x.amount, cat: x.cat || '其他', note: ('固定支出·' + x.name).slice(0, 40), date: payDate, fixedKey: key });
          msg = `已标记已交，并记了一笔 ¥${Number(x.amount).toFixed(2)} 支出`;
        } else {
          msg = '已标记已交';
        }
      }
      DB.commit(); App.render();
      U.toast(`${x.name} ${msg}`, 'ok');
    },
    'money.fixedDel': async (el) => {
      const arr = DB.state.settings.fixedCosts || [];
      const x = arr.find(i => i.id === el.dataset.id);
      if (!x) return;
      if (await U.confirmBox('删掉这项固定支出', `${x.name} ¥${Number(x.amount).toFixed(2)}，只是从清单里删掉，不影响已经记过的账。`, { danger: true, okText: '删掉' })) {
        DB.state.settings.fixedCosts = arr.filter(i => i.id !== x.id);
        DB.commit(); App.render(); U.toast('已删除', 'ok');
      }
    },
    'money.copy': () => {
      const m = DB.moneyMonth(ViewMoney.ym());
      const lines = [`${ViewMoney.ym()} 记账明细`];
      m.list.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).forEach(x => {
        lines.push(`${x.date} ${x.type === 'in' ? '收入' : '支出'} ${Number(x.amount).toFixed(2)} ${x.cat}${x.note ? ' ' + x.note : ''}`);
      });
      lines.push(`合计：支出 ¥${m.out.toFixed(2)}，收入 ¥${m.in.toFixed(2)}，结余 ¥${(m.in - m.out).toFixed(2)}`);
      const text = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => U.toast('明细已复制', 'ok'), () => U.toast('复制失败，可以截图或手动记录', 'warn'));
      } else U.toast('这个环境不支持剪贴板', 'warn');
    },
    'money.csv': () => {
      const m = DB.moneyMonth(ViewMoney.ym());
      const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
      const rows = [['日期', '类型', '金额', '分类', '备注'].map(q).join(',')];
      m.list.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).forEach(x => {
        rows.push([x.date, x.type === 'in' ? '收入' : '支出', Number(x.amount).toFixed(2), x.cat, x.note || ''].map(q).join(','));
      });
      rows.push([ '', '合计支出', m.out.toFixed(2), '', '' ].map(q).join(','));
      rows.push([ '', '合计收入', m.in.toFixed(2), '', '' ].map(q).join(','));
      /* 加 BOM，Excel 打开中文不乱码 */
      const csv = '\ufeff' + rows.join('\r\n');
      U.download(`记账-${ViewMoney.ym()}.csv`, csv, 'text/csv;charset=utf-8');
      U.toast('已导出 CSV，可以直接用 Excel 打开', 'ok');
    }
  }
};