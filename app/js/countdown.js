/* 知行台 · 倒数日（考试 / 答辩 / 生日 / 纪念日）
   用法：今日页卡片直接展示，点「管理」开弹窗增删改；dock 说"还有30天考研"也能建。 */
const Countdown = {
  ICONS: ['📌', '🎯', '📝', '🎓', '🎂', '💑', '✈️', '💊', '🏃', '💰', '🎁', '⏰'],

  /* 距离显示：未来给"还有 N 天"，当天给"就是今天"，已过给"已过 N 天" */
  text(c) {
    const d = Number(c.days);
    if (d === 0) return '就是今天';
    if (d > 0) return '还有 ' + d + ' 天';
    return '已过 ' + Math.abs(d) + ' 天';
  },
  tone(d) {
    d = Number(d);
    if (d === 0) return 'today';
    if (d > 0 && d <= 7) return 'soon';
    if (d < 0) return 'past';
    return 'normal';
  },

  /* 今日页卡片 */
  card() {
    const s = DB.state.settings || {};
    if (s.countdownShow === false) return '';
    const list = DB.countdownList();
    if (!list.length) return '';
    const top = list.filter(x => x.days >= 0).slice(0, 4);
    const show = top.length ? top : list.slice(0, 3);
    return `
    <div class="card cd-card">
      <div class="card-head">
        <h3>还有多少天</h3>
        <span class="spacer"></span>
        <button class="btn btn-sm" data-act="cd.manage">管理</button>
      </div>
      <div class="cd-row">
        ${show.map(c => {
          const t = this.tone(c.days);
          return `<div class="cd-item ${t}" data-act="cd.edit" data-id="${c.id}" title="${U.esc(c.note || '')}" aria-label="编辑倒数日 ${U.esc(c.title || '未命名')}">
            <div class="cd-ico">${U.esc(c.icon || '📌')}</div>
            <div class="cd-main">
              <div class="cd-title">${U.esc(c.title || '未命名')}</div>
              <div class="cd-date">${U.esc(c.nextDate)}${c.lunarYearly ? ' · 每年农历' : c.yearly ? ' · 每年' : ''}</div>
            </div>
            <div class="cd-days"><b>${Math.abs(c.days)}</b><span>${c.days > 0 ? '天后' : c.days === 0 ? '就在今天' : '天前'}</span></div>
          </div>`;
        }).join('')}
      </div>
      ${list.length > show.length ? `<div class="cd-more">还有 ${list.length - show.length} 个，点「管理」看全部</div>` : ''}
    </div>`;
  },

  /* 管理弹窗 */
  manage() {
    const list = DB.countdownList();
    const body = `
      <div class="cd-mg">
        ${list.length ? list.map(c => `
          <div class="cd-mg-item">
            <div class="cd-ico">${U.esc(c.icon || '📌')}</div>
            <div class="cd-main">
              <div class="cd-title">${U.esc(c.title || '未命名')}</div>
              <div class="cd-date">${U.esc(c.nextDate)} · ${this.text(c)}${c.lunarYearly ? ' · 每年农历' : c.yearly ? ' · 每年重复' : ''}</div>
              ${c.note ? `<div class="cd-note">${U.esc(c.note)}</div>` : ''}
            </div>
            <button class="icon-btn" data-act="cd.edit" data-id="${c.id}" title="编辑" aria-label="编辑">✎</button>
            <button class="icon-btn" data-act="cd.del" data-id="${c.id}" title="删除" aria-label="删除">×</button>
          </div>`).join('') : `<div class="empty">还没有倒数日。加一个「考研初试」「论文答辩」，心里有数。</div>`}
      </div>
      <div class="cd-form">
        <div class="cd-form-t">新增一个（也可以直接在底部一句话说：「记一下 12 月 20 日考研初试」）</div>
        <div class="cd-row3">
          <label class="field"><span>名称</span>
            <input type="text" id="cdTitle" placeholder="比如 考研初试 / 论文答辩 / 妈妈生日"></label>
          <label class="field"><span>日期</span>
            <input type="date" id="cdDate" value="${U.todayISO()}"></label>
          <label class="field"><span>图标</span>
            <select id="cdIcon">${this.ICONS.map(i => `<option value="${i}">${i}</option>`).join('')}</select></label>
        </div>
        <div class="cd-row2">
          <label class="field"><span>备注（可不填）</span>
            <input type="text" id="cdNote" placeholder="考点 / 需要带的东西 / 提醒自己什么"></label>
          <label class="cd-chk"><input type="checkbox" id="cdYearly"> 每年重复</label>
          <label class="cd-chk"><input type="checkbox" id="cdLunar"> 按农历算（生日/祭日）</label>
        </div>
        <div class="cd-form-b">
          <button class="btn btn-primary" data-act="cd.add">加上</button>
        </div>
      </div>`;
    U.modal({ title: '倒数日', body, wide: true });
    setTimeout(() => { const el = U.$('#cdTitle'); if (el) el.focus(); }, 60);
  },

  edit(id) {
    const c = DB.state.countdowns.find(x => x.id === id);
    if (!c) return;
    const body = `
      <div class="cd-row3">
        <label class="field"><span>名称</span>
          <input type="text" id="cdTitle" value="${U.esc(c.title || '')}"></label>
        <label class="field"><span>日期</span>
          <input type="date" id="cdDate" value="${U.esc(c.date || '')}"></label>
        <label class="field"><span>图标</span>
          <select id="cdIcon">${this.ICONS.map(i => `<option value="${i}" ${i === (c.icon || '📌') ? 'selected' : ''}>${U.esc(i)}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>备注</span>
        <input type="text" id="cdNote" value="${U.esc(c.note || '')}" placeholder="可不填"></label>
      <div class="cd-chks">
        <label class="cd-chk"><input type="checkbox" id="cdYearly" ${c.yearly ? 'checked' : ''}> 每年重复（生日、纪念日）</label>
        <label class="cd-chk"><input type="checkbox" id="cdLunar" ${c.lunarYearly ? 'checked' : ''}> 按农历算（农历生日、祭日）</label>
      </div>
      <div class="cd-form-b">
        <button class="btn" data-act="cd.cancel">取消</button>
        <button class="btn btn-primary" data-act="cd.save" data-id="${c.id}">保存</button>
      </div>`;
    U.modal({ title: '编辑倒数日', body, wide: true });
  }
};

