/* ============ 全局命令面板（Ctrl+K） ============
   一个入口找所有东西：页面、动作、任务、日程、事项。
   只调用已有模块，不复制业务逻辑；输入框里也能直接按 Ctrl+K 叫出来。 */
const Palette = (() => {
  let mask = null;
  let input = null;
  let listEl = null;
  let items = [];
  let active = 0;
  let built = false;

  const COMMANDS = [
    { id: 'new.task', title: '新建任务', sub: '任务 · 拆成能完成的小块', icon: '＋', run: () => { App.goto('study'); setTimeout(() => ViewStudy.openForm(null), 60); } },
    { id: 'new.event', title: '新建日程', sub: '日程 · 课程、会议、固定安排', icon: '＋', run: () => { App.goto('calendar'); setTimeout(() => ViewCalendar.openForm(null), 60); } },
    { id: 'new.note', title: '新建事项', sub: '事项 · 零碎但别忘了', icon: '＋', run: () => { App.goto('notes'); setTimeout(() => ViewNotes.openForm(null), 60); } },
    { id: 'new.money', title: '记一笔', sub: '记账 · 今天花了多少', icon: '¥', run: () => { App.goto('money'); setTimeout(() => { const b = document.querySelector('[data-act="money.quick"]'); if (b) b.click(); }, 80); } },
    { id: 'new.cd', title: '新建倒数日', sub: '倒数 · 还有几天', icon: '⌛', run: () => { App.ACTIONS['cd.add'] && App.ACTIONS['cd.add'](); } },
    { id: 'open.automation', title: '自动化工作流', sub: '设置 · 规则、触发、动作', icon: '⚡', run: () => { if (typeof Automation !== 'undefined') Automation.open(); } },
    { id: 'open.plugins', title: '插件中心', sub: '设置 · 飞书、钉钉、Webhook、页面脚本', icon: '◈', run: () => { if (typeof Plugins !== 'undefined') Plugins.open(); } },
    { id: 'open.userplugins', title: '页面插件（用户脚本）', sub: '插件 · 自己写脚本加命令、钩子、样式', icon: '🧩', run: () => { if (typeof UserPlugins !== 'undefined') UserPlugins.openCenter(); } },
    { id: 'cloud.sync', title: '跨设备同步一次', sub: '同步 · 电脑和手机合并任务与日程', icon: '⇅', run: () => { App.ACTIONS['cloud.sync'] && App.ACTIONS['cloud.sync'](); } },
    { id: 'cloud.open', title: '配置跨设备同步', sub: '同步 · WebDAV、加密口令', icon: '⇅', run: () => { if (typeof CloudSync !== 'undefined') CloudSync.open(); } },
    { id: 'open.market', title: '模型接口市场', sub: '模型 · 36 个预设，一键加入', icon: '◇', run: () => { App.goto('model'); setTimeout(() => App.ACTIONS['model.market'] && App.ACTIONS['model.market'](), 60); } },
    { id: 'open.settings', title: '打开设置', sub: '外观、提醒、备份、同步', icon: '⚙', run: () => App.goto('settings') },
    { id: 'open.stats', title: '回顾这周', sub: '统计 · 任务、专注、花销、习惯', icon: '▤', run: () => App.goto('stats') },
    { id: 'open.model', title: '模型与额度', sub: '接入大模型、看用量', icon: '◇', run: () => App.goto('model') },
    { id: 'focus.start', title: '开始专注', sub: '25 分钟，先做最重要的那件', icon: '▶', run: () => { App.ACTIONS['focus.start'] && App.ACTIONS['focus.start'](); } },
    { id: 'today.speak', title: '朗读今天的安排', sub: '不想看屏幕的时候用', icon: '🔊', run: () => { App.ACTIONS['today.speak'] && App.ACTIONS['today.speak'](); } },
    { id: 'data.export', title: '导出备份', sub: '数据 · 换电脑前先存一份', icon: '↓', run: () => { App.ACTIONS['data.export'] && App.ACTIONS['data.export'](); } },
    { id: 'data.mobile', title: '迁移到手机', sub: '数据 · 带到 Android / iPhone', icon: '📱', run: () => { App.ACTIONS['data.mobile'] && App.ACTIONS['data.mobile'](); } },
    { id: 'data.export.enc', title: '加密导出', sub: '数据 · 带密码的备份，放网盘也安全', icon: '🔒', run: () => { App.ACTIONS['data.export.enc'] && App.ACTIONS['data.export.enc'](); } },
    { id: 'data.check', title: '数据体检', sub: '修一遍越界时间和空标题', icon: '✓', run: () => { App.ACTIONS['data.check'] && App.ACTIONS['data.check'](); } },
    { id: 'data.health', title: '清单体检', sub: '任务 · 逾期、没设截止、估时偏差、重复录入', icon: '🩺', run: () => { App.ACTIONS['data.health'] && App.ACTIONS['data.health'](); } },
    { id: 'task.matrix', title: '四象限视图', sub: '任务 · 按重要 × 紧急自动分格', icon: '⊞', run: () => { App.goto('study'); ViewStudy._layout = 'matrix'; App.render(); } },
    { id: 'task.urgent', title: '按紧急度排序', sub: '任务 · 逾期和临近截止的排最前面', icon: '⚡', run: () => { App.goto('study'); ViewStudy._sort = 'urgent'; DB.state.settings.taskSort = 'urgent'; DB.save(); App.render(); } },
    { id: 'selftest.run', title: '运行自检', sub: '本地解析、时间换算、数据结构', icon: '✓', run: () => { App.ACTIONS['selftest.run'] && App.ACTIONS['selftest.run'](); } },
    { id: 'theme.toggle', title: '切换深浅色', sub: '外观 · 立刻生效', icon: '◐', run: () => { App.toggleTheme(); } },
    { id: 'help.keys', title: '查看全部快捷键', sub: '帮助 · 键盘优先', icon: '⌘', run: () => { App.ACTIONS['help.keys'] && App.ACTIONS['help.keys'](); } },
    { id: 'help.open', title: '使用帮助', sub: '帮助 · 5 分钟上手', icon: '?', run: () => { App.ACTIONS['help.open'] && App.ACTIONS['help.open'](); } }
  ];

  const navItems = () => Object.entries({
    today: '今日', calendar: '日程', notes: '事项', study: '任务', plan: '自动排期',
    money: '记账', habit: '习惯', stats: '回顾', profile: '我的档案', model: '模型', settings: '设置'
  }).map(([id, title]) => ({
    id: 'nav.' + id, title: '打开' + title, sub: '页面 · ' + title, icon: '→',
    run: () => App.goto(id)
  }));

  const searchItems = (q) => {
    const query = String(q || '').trim().toLowerCase();
    if (!query) return [];
    const out = [];
    const score = (s) => {
      const t = String(s || '').toLowerCase();
      if (!t) return -1;
      if (t === query) return 100;
      if (t.startsWith(query)) return 80;
      if (t.indexOf(query) >= 0) return 50;
      return -1;
    };
    const cand = (kind) => (typeof SearchIndex !== 'undefined' && SearchIndex.query) ? SearchIndex.query(kind, query, 0) : [];
    cand('tasks').forEach(t => {
      if (!t) return;
      const sc = Math.max(score(t.title), score(t.course));
      if (sc < 0) return;
      out.push({
        id: 'task.' + t.id, title: t.title || '未命名任务', sub: `任务 · ${t.course || '通用'}${t.due ? ' · 截止 ' + t.due : ''}${t.status === 'done' ? ' · 已完成' : ''}`,
        icon: t.status === 'done' ? '✓' : '○', score: sc + 10,
        run: () => { App.goto('study'); setTimeout(() => ViewStudy.openForm(t.id), 60); }
      });
    });
    cand('events').forEach(e => {
      if (!e || e.auto) return;
      const sc = Math.max(score(e.title), score(e.place), score(e.type));
      if (sc < 0) return;
      out.push({
        id: 'event.' + e.id, title: e.title || '未命名日程', sub: `日程 · ${e.date || ''} ${e.start || ''}-${e.end || ''}${e.place ? ' · ' + e.place : ''}`,
        icon: '▦', score: sc + 8,
        run: () => { App.goto('calendar'); setTimeout(() => ViewCalendar.openForm(e.id, e.date), 60); }
      });
    });
    cand('notes').forEach(n => {
      if (!n) return;
      const sc = Math.max(score(n.title), score(n.content), score(n.text));
      if (sc < 0) return;
      out.push({
        id: 'note.' + n.id, title: n.title || '未命名事项', sub: `事项 · ${String(n.content || n.text || '').slice(0, 40)}${n.due ? ' · ' + n.due : ''}`,
        icon: '·', score: sc + 6,
        run: () => { App.goto('notes'); setTimeout(() => ViewNotes.openForm(n.id), 60); }
      });
    });
    return out.sort((a, b) => b.score - a.score).slice(0, 12);
  };

  const build = () => {
    if (built) return;
    built = true;
    mask = document.createElement('div');
    mask.className = 'pal-mask';
    mask.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="命令面板">
      <div class="pal-h"><span class="pal-icon">⌘</span><input id="palInput" autocomplete="off" spellcheck="false" placeholder="搜任务、日程、事项，或输入命令…"><kbd>Esc</kbd></div>
      <div class="pal-list" id="palList"></div>
      <div class="pal-f"><span>↑↓ 选择</span><span>Enter 打开</span><span>Ctrl+K 随时呼出</span></div>
    </div>`;
    document.body.appendChild(mask);
    input = mask.querySelector('#palInput');
    listEl = mask.querySelector('#palList');
    mask.addEventListener('mousedown', e => { if (e.target === mask) close(); });
    input.addEventListener('input', render);
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); runActive(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    listEl.addEventListener('mousemove', e => {
      const row = e.target.closest('[data-pal-i]');
      if (!row) return;
      const i = Number(row.getAttribute('data-pal-i'));
      if (i !== active) { active = i; paint(); }
    });
    listEl.addEventListener('click', e => {
      const row = e.target.closest('[data-pal-i]');
      if (!row) return;
      active = Number(row.getAttribute('data-pal-i'));
      runActive();
    });
  };

  const paint = () => {
    if (!listEl) return;
    const rows = items.map((it, i) => `<div class="pal-row ${i === active ? 'on' : ''}" data-pal-i="${i}">
      <span class="pal-ico">${it.icon || '•'}</span>
      <span class="pal-txt"><b>${U.esc(it.title)}</b><em>${U.esc(it.sub || '')}</em></span>
      <span class="pal-go">↵</span>
    </div>`).join('');
    listEl.innerHTML = rows || `<div class="pal-empty">没找到。换个关键词，或者直接输入「新建任务」。</div>`;
    const cur = listEl.querySelector('.pal-row.on');
    if (cur) { try { cur.scrollIntoView({ block: 'nearest' }); } catch (_) { } }
  };

  const userCmds = () => (typeof UserPlugins !== 'undefined' && UserPlugins.commands) ? UserPlugins.commands() : [];

  const render = () => {
    const q = input.value.trim();
    if (!q) {
      items = COMMANDS.slice(0, 9).concat(navItems(), userCmds().slice(0, 2)).slice(0, 16);
    } else {
      const low = q.toLowerCase();
      const cmds = COMMANDS.concat(navItems(), userCmds()).filter(c => (c.title + ' ' + c.sub).toLowerCase().indexOf(low) >= 0);
      items = cmds.concat(searchItems(q));
      if (!items.length) {
        items = [{
          id: 'quick.add', title: '把「' + q + '」记成事项', sub: '事项 · 回车直接保存', icon: '＋',
          run: () => { DB.addNote({ title: q, content: '' }); U.toast('已记到事项里', 'ok'); App.goto('notes'); }
        }];
      }
    }
    active = 0;
    paint();
  };

  const move = (d) => {
    if (!items.length) return;
    active = (active + d + items.length) % items.length;
    paint();
  };

  const runActive = () => {
    const it = items[active];
    if (!it) return;
    close();
    setTimeout(() => { try { it.run(); } catch (e) { U.toast('命令执行失败：' + (e.message || e), 'err'); } }, 30);
  };

  const open = () => {
    build();
    mask.classList.add('on');
    input.value = '';
    render();
    setTimeout(() => { try { input.focus(); } catch (_) { } }, 20);
  };

  const close = () => {
    if (!mask) return;
    mask.classList.remove('on');
    try { input.blur(); } catch (_) { }
  };

  const bind = () => {
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        if (mask && mask.classList.contains('on')) close(); else open();
        return;
      }
      if (e.key === 'Escape' && mask && mask.classList.contains('on')) { e.preventDefault(); close(); }
    });
  };

  const boot = () => { build(); bind(); };

  return { open, close, boot, get isOpen() { return !!(mask && mask.classList.contains('on')); } };
})();

document.addEventListener('DOMContentLoaded', () => { try { Palette.boot(); } catch (_) { } });