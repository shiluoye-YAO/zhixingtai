/* ============ 应用主体 ============ */
const App = (() => {
  const VIEWS = {
    today: { v: ViewToday, title: '今日', sub: '一眼看清今天该做什么' },
    calendar: { v: ViewCalendar, title: '日程', sub: '月视图 / 周视图管理课程、会议和固定安排' },
    notes: { v: ViewNotes, title: '事项', sub: '注意事项、待办、要记下来的零碎信息' },
    study: { v: ViewStudy, title: '任务', sub: '把要做的事拆成能完成的小块' },
    plan: { v: ViewPlan, title: '自动排期', sub: '持续跟随你的需求，重排整张行程表' },
    money: { v: ViewMoney, title: '记账', sub: '一天花多少、花在哪，一个月下来一眼看清' },
    habit: { v: ViewHabit, title: '习惯', sub: '每天想坚持的小事，点一下就打卡' },
    stats: { v: ViewStats, title: '回顾', sub: '任务、专注、花销、习惯，这周到底怎么样' },
    profile: { v: ViewProfile, title: '我的档案', sub: '让系统尽量了解你，排期才会贴你' },
    model: { v: ViewModel, title: '模型', sub: '接入多个大模型，先免费、再已有额度、最后付费' },
    settings: { v: ViewSettings, title: '设置', sub: '外观、提醒、备份，都在这儿' }
  };

  let current = 'today';
  let syncToTop = () => { };
  /* 每页记住上次滚到哪儿，切走再回来不用重新翻 */
  const viewScroll = {};
  const ACTIONS = {};
  let speakDay = () => 'unsupported';
  let speakRaw = () => 'unsupported';
  let speakWeek = () => 'unsupported';
  let speakDate = () => 'unsupported';
  const pauseSpeak = () => {
    if (window.ZXT_DESKTOP && window.ZxtDesk && window.ZxtDesk.speakPause) {
      if (!window.__zxtSpeakOn || window.__zxtSpeakPaused) return 'idle';
      try { window.ZxtDesk.speakPause(); window.__zxtSpeakPaused = true; return 'paused'; }
      catch (_) { return 'failed'; }
    }
    if (!('speechSynthesis' in window)) return 'unsupported';
    const ss = window.speechSynthesis;
    if (!ss.speaking || ss.paused) return 'idle';
    try { ss.pause(); return 'paused'; } catch (_) { return 'failed'; }
  };
  const resumeSpeak = () => {
    if (window.ZXT_DESKTOP && window.ZxtDesk && window.ZxtDesk.speakResume) {
      if (!window.__zxtSpeakOn || !window.__zxtSpeakPaused) return 'idle';
      try { window.ZxtDesk.speakResume(); window.__zxtSpeakPaused = false; return 'resumed'; }
      catch (_) { return 'failed'; }
    }
    if (!('speechSynthesis' in window)) return 'unsupported';
    const ss = window.speechSynthesis;
    if (!ss.paused) return 'idle';
    try { ss.resume(); return 'resumed'; } catch (_) { return 'failed'; }
  };

  const buildActions = () => {
    Object.values(VIEWS).forEach(({ v }) => Object.assign(ACTIONS, v.actions || {}));
    const todayBrief = (isoIn) => {
      const iso = isoIn || U.todayISO();
      const evs = (DB.eventsOn ? DB.eventsOn(iso).filter(x => !x.ev.auto).map(x => x.ev) : DB.state.events.filter(e => e.date === iso && !e.auto))
        .concat((DB.autoEvents(iso) || []).filter(e => e.date === iso))
        .sort((a, b) => U.toMin(a.start) - U.toMin(b.start));
      const tasks = DB.state.tasks.filter(t => t.status !== 'done')
        .sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1)).slice(0, 6);
      const notes = (DB.state.notes || []).filter(n => !n.done).slice(0, 6);
      const cds = (DB.countdownList ? DB.countdownList() : []).slice(0, 3);
      const L = [];
      L.push(U.fmtCN(iso) + ' 的安排');
      try {
        const f = U.festival(iso) || U.jieqi(iso);
        if (f) L.push('今天是' + f);
        const f2 = U.festival(U.addDays(iso, 1)) || U.jieqi(U.addDays(iso, 1));
        if (f2) L.push('明天是' + f2);
      } catch (_) { }
      try {
        const w = JSON.parse(localStorage.getItem('zxt_weather_v1') || 'null');
        if (w && w.city) L.push(`天气：${w.city} ${w.temp}°，${w.min}~${w.max}°${w.rain >= 40 ? `，降水 ${w.rain}% 记得带伞` : (w.rain >= 20 ? `，可能有雨（${w.rain}%）` : '')}`);
      } catch (_) { }
      L.push('');
      if (evs.length) {
        L.push('【时间块】');
        evs.forEach(e => L.push(`${e.start}${e.end ? '-' + e.end : ''} ${e.title}${e.place ? '（' + e.place + '）' : ''}`));
        L.push('');
      }
      if (tasks.length) {
        L.push('【要完成】');
        tasks.forEach(t => L.push('- ' + t.title + (t.due ? '（' + t.due + ' 前）' : '')));
        L.push('');
      }
      if (notes.length) {
        L.push('【记着】');
        notes.forEach(n => L.push('· ' + (n.title ? n.title + '：' : '') + (n.content || n.text || '')));
        L.push('');
      }
      if (cds.length) {
        L.push('【倒数】');
        cds.forEach(c => L.push(`${c.title} ${c.days <= 0 ? '已过' : '还有 ' + c.days + ' 天'}`));
      }
      return L.join('\n').trim();
    };
    const speakText = (text, toggle = false) => {
      const rate = Math.min(2, Math.max(0.5, Number(DB.state.settings.speakRate) || 1));
      const voice = DB.state.settings.speakVoice || '';
      const volume = Math.min(100, Math.max(0, Number(DB.state.settings.speakVolume) || 80));
      /* 桌面版优先走外壳的系统朗读：不受网页自动播放限制，定时早报也能出声 */
      if (window.ZXT_DESKTOP && window.ZxtDesk && window.ZxtDesk.speak) {
        if (toggle && window.__zxtSpeakOn) {
          try { window.ZxtDesk.speakStop(); } catch (_) { }
          window.__zxtSpeakOn = false;
          window.__zxtSpeakPaused = false;
          return 'stopped';
        }
        window.__zxtSpeakOn = true;
        window.__zxtSpeakPaused = false;
        try { window.ZxtDesk.speak(String(text || ''), rate, voice, volume); }
        catch (_) { window.__zxtSpeakOn = false; return 'failed'; }
        return 'started';
      }
      if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return 'unsupported';
      const ss = window.speechSynthesis;
      if (toggle && (ss.speaking || ss.pending)) {
        ss.cancel();
        return 'stopped';
      }
      const u = new SpeechSynthesisUtterance(String(text || '').replace(/[【】]/g, ' '));
      u.lang = 'zh-CN';
      u.rate = rate;
      u.volume = volume / 100;
      u.pitch = 1;
      try {
        const list = ss.getVoices() || [];
        const picked = (voice && list.find(v => v.name === voice))
          || list.find(v => /zh|Chinese|中文|普通话/i.test(String(v.lang) + ' ' + String(v.name)));
        if (picked) u.voice = picked;
      } catch (_) { }
      ss.cancel();
      ss.speak(u);
      return 'started';
    };
    /* 把任意一段话读出来，供提醒/复盘共用 */
    speakRaw = (text) => speakText(text, true);
    /* 读哪一天：0 今天，1 明天，2 后天 */
    speakDay = (offset = 0) => {
      const off = Math.max(0, Math.min(2, Number(offset) || 0));
      const iso = U.addDays(U.todayISO(), off);
      const dayName = off === 1 ? '明天' : off === 2 ? '后天' : '今天';
      const st = speakText(todayBrief(iso), true);
      if (st === 'unsupported') U.toast('这台机器没有可用的系统朗读，先看文字版吧', 'warn');
      else if (st === 'stopped') U.toast('已停止朗读', 'ok');
      else U.toast(`开始朗读${dayName}的安排，再点一次可以停`, 'ok');
      return st;
    };
    /* 未来七天：每天只报有安排或有任务到期的日子，避免读一长串空档 */
    const weekBrief = () => {
      const start = U.todayISO();
      const L = ['从今天起的七天安排'];
      let any = false;
      for (let i = 0; i < 7; i++) {
        const iso = U.addDays(start, i);
        const evs = (DB.eventsOn ? DB.eventsOn(iso).filter(x => !x.ev.auto).map(x => x.ev) : [])
          .concat((DB.autoEvents(iso) || []).filter(e => e.date === iso))
          .sort((a, b) => U.toMin(a.start) - U.toMin(b.start));
        const due = DB.state.tasks.filter(t => t.status !== 'done' && t.due === iso);
        if (!evs.length && !due.length) continue;
        any = true;
        L.push('');
        L.push(`【${U.fmtCN(iso)}】`);
        evs.forEach(e => L.push(`${e.start}${e.end ? '-' + e.end : ''} ${e.title}${e.place ? '（' + e.place + '）' : ''}`));
        due.forEach(t => L.push(`· ${t.title} 今天到期`));
      }
      if (!any) L.push('这七天暂时没有排定的事，可以先把手上的任务往前推');
      return L.join('\n').trim();
    };
    speakWeek = () => {
      const st = speakText(weekBrief(), true);
      if (st === 'unsupported') U.toast('这台机器没有可用的系统朗读，先看文字版吧', 'warn');
      else if (st === 'stopped') U.toast('已停止朗读', 'ok');
      else U.toast('开始朗读未来七天的安排，再点一次可以停', 'ok');
      return st;
    };
    speakDate = (iso) => {
      if (!iso) return 'unsupported';
      const st = speakText(todayBrief(iso), true);
      if (st === 'unsupported') U.toast('这台机器没有可用的系统朗读，先看文字版吧', 'warn');
      else if (st === 'stopped') U.toast('已停止朗读', 'ok');
      else U.toast(`开始朗读${U.fmtCN(iso)}的安排，再点一次可以停`, 'ok');
      return st;
    };
    Object.assign(ACTIONS, {
      'nav.goto': (el) => {
        if (el.dataset.date && typeof ViewCalendar !== 'undefined') {
          const d = el.dataset.date;
          ViewCalendar._sel = d;
          ViewCalendar._y = U.fromISO(d).getFullYear();
          ViewCalendar._m = U.fromISO(d).getMonth();
        }
        goto(el.dataset.view);
      },
      'app.theme': () => toggleTheme(),
      'app.help': () => help(),
      'chat.open': () => { if (typeof AIChat !== 'undefined') AIChat.open(); },
      'ingest.open': () => { if (typeof Ingest !== 'undefined') Ingest.open(); },
      'ingest.pick': () => { if (typeof Ingest !== 'undefined') Ingest.pick(); },
      'search.open': () => { if (typeof Search !== 'undefined') Search.open(); },
      'money.quick': () => goto('money'),
      'dock.open': () => { if (typeof Dock !== 'undefined') Dock.focus(); },
      'quick.open': () => quickAdd(),
      'remind.toggle': () => { if (typeof Remind !== 'undefined') Remind.toggle(); },
      'focus.start': () => {
        if (typeof Focus === 'undefined') return;
        Focus.start({ minutes: DB.state.settings.focusMin || 25, title: '自己安排的一轮' });
      },

      /* ---------- v1.9 倒数日 ---------- */
      'cd.manage': () => { if (typeof Countdown !== 'undefined') Countdown.manage(); },
      'cd.edit': (el) => { if (typeof Countdown !== 'undefined') Countdown.edit(el.dataset.id); },
      'cd.add': () => {
        const t = U.$('#cdTitle'), d = U.$('#cdDate'), ic = U.$('#cdIcon'), nt = U.$('#cdNote'), y = U.$('#cdYearly'), l = U.$('#cdLunar');
        if (!t || !t.value.trim()) { U.toast('给它起个名字', 'warn'); if (t) t.focus(); return; }
        if (!d || !d.value) { U.toast('选个日期', 'warn'); return; }
        const lunar = !!(l && l.checked);
        DB.addCountdown({
          title: t.value.trim(), date: d.value,
          icon: ic ? ic.value : '📌',
          note: nt ? nt.value.trim() : '',
          yearly: lunar || !!(y && y.checked),
          lunarYearly: lunar
        });
        closeAllModals();
        if (typeof Countdown !== 'undefined') Countdown.manage();
        renderSoft();
        U.toast('已加上，今日页能看到', 'ok');
      },
      'cd.save': (el) => {
        const t = U.$('#cdTitle'), d = U.$('#cdDate'), nt = U.$('#cdNote'), y = U.$('#cdYearly'), l = U.$('#cdLunar');
        if (!t || !t.value.trim()) { U.toast('名称不能空着', 'warn'); if (t) t.focus(); return; }
        if (!d || !d.value) { U.toast('请选择日期', 'warn'); return; }
        const lunar = !!(l && l.checked);
        DB.updateCountdown(el.dataset.id, {
          title: t.value.trim(), date: d.value,
          note: nt ? nt.value.trim() : '', yearly: lunar || !!(y && y.checked),
          lunarYearly: lunar
        });
        closeAllModals(); renderSoft(); U.toast('已保存', 'ok');
      },
      'cd.del': (el) => {
        const c = DB.state.countdowns.find(x => x.id === el.dataset.id);
        const before = DB.snapshot();
        DB.deleteCountdown(el.dataset.id);
        renderSoft();
        const msg = '已放进回收站' + (c && c.title ? '：' + c.title : '');
        if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '倒数日');
        else U.toast(msg, 'ok');
      },
      'cd.cancel': () => { const m = U.$$('.modal-mask'); if (m.length) m[m.length - 1].remove(); },

      /* ---------- v1.9 设置 ---------- */
      'set.theme': (el) => {
        const v = el.dataset.v;
        DB.state.settings.themeMode = v;
        DB.state.settings.theme = v === 'dark' ? 'dark' : 'light';
        DB.save(); applyLook(); renderSoft();
      },
      'set.fs': (el) => { DB.state.settings.fontSize = el.dataset.v; DB.save(); applyLook(); renderSoft(); },
      'set.accent': (el) => { DB.state.settings.accent = el.dataset.v; DB.save(); applyLook(); renderSoft(); },
      'set.look': (el) => { DB.state.settings.look = el.dataset.v; DB.save(); applyLook(); renderSoft(); },
      'set.lookReset': () => {
        const s = DB.state.settings;
        s.look = 'paper'; s.themeMode = 'light'; s.theme = 'light'; s.accent = 'violet';
        s.fontSize = 'normal'; s.density = 'cozy'; s.textureOn = true; s.motionOn = true;
        DB.commit(); applyLook(); renderSoft();
        U.toast('外观已恢复默认：纸月 · 浅色 · 紫罗兰', 'ok');
      },
      'set.focusReset': () => {
        if (typeof Focus !== 'undefined' && Focus.resetPos) Focus.resetPos();
        else { try { localStorage.removeItem('zxt_focus_pos_v1'); } catch (_) { } }
        U.toast('专注计时器回到右上角', 'ok');
      },
      'set.density': (el) => { DB.state.settings.density = el.dataset.v; DB.save(); applyLook(); renderSoft(); },
      'set.toggle': (el) => {
        const k = el.dataset.key;
        /* 复习默认是关的；其余提醒类默认开。不能一律按「!== false」算，否则默认关的项永远打不开 */
        const def = (k === 'reviewTaskOn' || k === 'briefSpeak' || k === 'reviewSpeak' || k === 'remindSpeak') ? false : true;
        const cur = DB.state.settings[k] === undefined ? def : !!DB.state.settings[k];
        DB.state.settings[k] = !cur;
        if (k === 'remindOn' && typeof Remind !== 'undefined') Remind.renderBtn();
        DB.commit(); applyLook(); renderSoft();
        U.toast((DB.state.settings[k] ? '已打开：' : '已关闭：') + ({
          remindOn: '日程提醒', remindSpeak: '提醒读出来', focusSound: '提示音', countdownShow: '今日页倒数日', voiceAuto: '语音自动执行',
          reviewTaskOn: '间隔回顾', quietOn: '夜间免打扰', sitOn: '久坐提醒', briefOn: '早上简报', briefSpeak: '简报顺便读出来', reviewOn: '晚间复盘', reviewSpeak: '复盘顺便读出来',
          textureOn: '背景装饰', motionOn: '界面动效'
        }[k] || k), '');
      },
      'set.lead': (el) => { DB.state.settings.remindLead = Number(el.dataset.v); DB.save(); renderSoft(); },
      'set.testRemind': () => {
        const on = DB.state.settings.focusSound !== false;
        if (on && typeof Sound !== 'undefined') Sound.play('remind');
        U.toast(on ? '如果听到两声「叮」，提示音就是正常的；到点还会弹窗 + 托盘气泡' : '提示音现在是关的，到点只有弹窗和托盘气泡', on ? 'ok' : 'warn');
      },
      'crash.reload': () => { location.reload(); },
      'set.focus': (el) => { DB.state.settings.focusMin = Number(el.dataset.v); DB.save(); renderSoft(); },
      'set.focusGoal': (el) => { DB.state.settings.focusGoal = Number(el.dataset.v) || 120; DB.save(); renderSoft(); },
      'set.speakRate': (el) => { DB.state.settings.speakRate = Number(el.dataset.v) || 1; DB.save(); renderSoft(); },
      'set.speakVolume': (el) => { DB.state.settings.speakVolume = Number(el.dataset.v) || 80; DB.save(); renderSoft(); },
      'set.nudge': (el) => { DB.state.settings.nudgeHour = Number(el.dataset.v); DB.save(); renderSoft(); },
      'set.sit': (el) => {
        DB.state.settings.sitMin = Number(el.dataset.v) || 60;
        DB.save();
        try { localStorage.removeItem('zxt_sit_v1'); } catch (_) { }
        U.toast('以后每 ' + DB.state.settings.sitMin + ' 分钟提醒你起来走两下', 'ok');
        renderSoft();
      },
      'set.briefAt': (el) => { DB.state.settings.briefAt = el.dataset.v; DB.save(); renderSoft(); },
      'set.weekGoal': (el) => {
        DB.state.settings.weekGoal = Number(el.dataset.v) || 0;
        DB.save();
        U.toast(DB.state.settings.weekGoal ? '本周目标设成 ' + DB.state.settings.weekGoal + ' 小时' : '不设周目标了，按你实际排的算', 'ok');
        renderSoft();
      },
      'set.reviewAt': (el) => { DB.state.settings.reviewAt = el.dataset.v; DB.save(); renderSoft(); },
      'set.copy': async () => {
        const safe = JSON.parse(JSON.stringify(DB.state));
        (safe.providers || []).forEach(p => { if (p.keys) p.keys = '***已隐藏***'; });
        const ok = await U.copyText(JSON.stringify(safe, null, 2));
        U.toast(ok ? '全部数据已复制到剪贴板（API Key 已隐藏）' : '复制失败，改用「导出备份」', ok ? 'ok' : 'warn');
      },
      'help.keys': () => { if (typeof Shortcuts !== 'undefined') Shortcuts.open(); },
      'help.open': () => help(),
      'help.start': () => showOnboarding(true),
      'selftest.run': () => {
        if (typeof SelfTest !== 'undefined') SelfTest.open();
        else U.toast('自检模块没加载，重新打开程序再试', 'warn');
      },
      'goto.profile': () => goto('profile'),
      'goto.model': () => goto('model'),
      'set.autostart': () => {
        if (!window.ZxtDesk) return;
        const on = !window.ZXT_AUTOSTART;
        window.ZxtDesk.setAutoStart(on);
        setTimeout(() => { if (current === 'settings') renderSoft(); }, 400);
        U.toast(on ? '已设为开机自动启动' : '已取消开机自启', 'ok');
      },
      'set.topmost': () => {
        if (!window.ZxtDesk || !window.ZxtDesk.toggleTopMost) { U.toast('这是桌面版才有的功能', 'warn'); return; }
        const on = !window.ZXT_TOPMOST;
        window.ZxtDesk.toggleTopMost();
        U.toast(on ? '窗口已置顶，会一直压在其他窗口上面' : '已取消置顶', 'ok');
      },
      'desk.data': () => { if (window.ZxtDesk) window.ZxtDesk.openData(); },
      'backup.folder': () => {
        if (!window.ZxtDesk || !window.ZxtDesk.pickSyncFolder) return U.toast('这是桌面版才有的功能', 'warn');
        window.ZxtDesk.pickSyncFolder(p => {
          if (!p) return;
          window.ZXT_SYNC_DIR = p;
          U.toast('已设为额外备份文件夹：' + p, 'ok', 4000);
          App.renderSoft();
        });
      },
      'backup.folderClear': () => {
        if (!window.ZxtDesk || !window.ZxtDesk.setSyncFolder) return;
        window.ZxtDesk.setSyncFolder('');
        window.ZXT_SYNC_DIR = '';
        U.toast('已清除额外备份文件夹', 'ok');
        App.renderSoft();
      },
      'desk.setup': () => {
        if (window.ZxtDesk && window.ZxtDesk.openSetup) window.ZxtDesk.openSetup();
        else U.toast('这是桌面版才有的功能', 'warn');
      },
      'update.check': () => { if (typeof UpdateUI !== 'undefined') UpdateUI.check(); },
      'update.apply': () => { if (typeof UpdateUI !== 'undefined') UpdateUI.apply(); },
      'update.notes': () => { if (typeof UpdateUI !== 'undefined') UpdateUI.notes(); },
      'desk.backups': () => {
        if (!window.ZxtDesk || !window.ZxtDesk.listBackups) { U.toast('这是桌面版才有的功能', 'warn'); return; }
        const m = U.modal({
          title: '磁盘上的自动备份',
          wide: true,
          body: '<p class="hint">每天第一次打开软件时自动存一份，最多留 14 份。选一份就能回到那天的样子（当前数据会被替换）。</p><div id="bkList"><p class="hint">正在读…</p></div>',
          footer: '<button class="btn" data-bk="open">打开文件夹</button><button class="btn" data-bk="again">刷新</button>',
          onMount(el) {
            const box = el.querySelector('#bkList');
            const draw = () => {
              box.innerHTML = '<p class="hint">正在读…</p>';
              window.ZxtDesk.listBackups((rows) => {
                if (!rows.length) { box.innerHTML = '<p class="hint">还没有备份。明天再打开就有了，也可以在下面手动存一份。</p>'; return; }
                box.innerHTML = '<div class="bk-rows">' + rows.map((r) => {
                  const t = String(r.at || '').replace(/^\d{4}-/, '');
                  return '<div class="bk-row"><div class="bk-t"><b>' + U.esc(t) + '</b><span>' + U.esc((r.name || '').replace(/^知行台-|\.json$/g, '')) + ' · ' + r.kb + ' KB</span></div>' +
                    '<button class="btn btn-sm" data-bk-restore="' + U.esc(r.name || '') + '">恢复到这份</button></div>';
                }).join('') + '</div>';
              });
            };
            draw();
            el.addEventListener('click', (e) => {
              const o = e.target.closest('[data-bk="open"]');
              if (o) { window.ZxtDesk.openBackups(); return; }
              const a = e.target.closest('[data-bk="again"]');
              if (a) { draw(); return; }
              const r = e.target.closest('[data-bk-restore]');
              if (!r) return;
              const name = r.getAttribute('data-bk-restore');
              U.confirmBox('恢复备份', '用「' + name + '」覆盖现在的全部数据？建议先「导出备份」留一份现在的。', { okText: '恢复', danger: true }).then((ok) => {
                if (!ok) return;
                window.ZxtDesk.readBackup(name, (txt) => {
                  try {
                    const snap = JSON.parse(txt);
                    if (!DB.restore(snap)) throw new Error('这份文件格式不对');
                    m.close();
                    location.reload();
                  } catch (err) { U.toast('恢复失败：' + err.message, 'err'); }
                });
              });
            });
          }
        });
      },
      'desk.app': () => { if (window.ZxtDesk) window.ZxtDesk.openApp(); },
      'desk.logs': () => { if (window.ZxtDesk && window.ZxtDesk.openLogs) window.ZxtDesk.openLogs(); },
      'data.dedup': async () => {
        const evs = DB.state.events.filter(e => !e.auto);
        const seen = {}, dups = [];
        evs.forEach(e => {
          const k = [e.title, e.date, e.start, e.end, e.repeat ? 'r' : '', e.place || ''].join('|');
          if (seen[k]) dups.push(e); else seen[k] = 1;
        });
        if (!dups.length) { U.toast('没有重复的日程，很干净', 'ok'); return; }
        if (!await U.confirmBox('清理重复日程', `发现 ${dups.length} 条重复（标题、日期、时间都一样），删掉多余的那几条？清理前会自动留一份快照。`, { danger: true, okText: '清理' })) return;
        try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('清理重复前', true); } catch (_) { }
        const ids = {};
        dups.forEach(d => { ids[d.id] = 1; });
        DB.state.events = DB.state.events.filter(e => !ids[e.id]);
        DB.commit();
        try { Engine.replan({ quiet: true }); } catch (_) { }
        renderSoft();
        U.toast(`已清理 ${dups.length} 条重复日程`, 'ok');
      },

      /* ---------- v1.10 历史快照 ---------- */
      'snap.open': () => Snapshot.open(),
      'trash.open': () => {
        const KIND = { event: '日程', task: '任务', note: '事项', money: '账目', habit: '习惯', countdown: '倒数日' };
        const rows = DB.trashList();
        const line = (r) => {
          const d = r.data || {};
          if (r.kind === 'event') return `${d.title || '未命名'} · ${d.date || ''} ${d.start || ''}`;
          if (r.kind === 'task') return `${d.title || '未命名'} · ${d.course || '通用'} · 预计 ${U.fmtDur(d.est || 0)}`;
          if (r.kind === 'money') return `${d.note || d.cat || '一笔账'} · ${d.type === 'in' ? '+' : '-'}${d.amount || 0} 元`;
          if (r.kind === 'habit') return d.name || '未命名';
          if (r.kind === 'countdown') return `${d.title || '未命名'} · ${d.date || ''}`;
          return d.title || d.name || '未命名';
        };
        const body = rows.length
          ? '<p class="hint">删掉的东西会先放这里，最多留 60 条。点「恢复」就回到原来的位置。</p><div class="bk-rows">' + rows.map((r) => {
            const t = new Date(r.at || Date.now());
            const when = `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
            return `<div class="bk-row"><div class="bk-t"><b>${U.esc(line(r))}</b><span>${KIND[r.kind] || '内容'} · 删除于 ${when}</span></div><button class="btn btn-sm" data-trash-restore="${r.id}">恢复</button><button class="btn btn-sm btn-danger" data-trash-del="${r.id}" title="只彻底删这一条，其他保留">彻底删除</button></div>`;
          }).join('') + '</div>'
          : '<p class="hint">回收站是空的。删掉的日程、任务、事项、账目、习惯、倒数日会先放这里。</p>';
        const m = U.modal({
          title: '最近删除',
          wide: true,
          body,
          footer: rows.length ? '<button class="btn btn-danger btn-sm" data-trash="clear">清空回收站</button>' : '',
          onMount(el) {
            el.addEventListener('click', async (e) => {
              const r = e.target.closest('[data-trash-restore]');
              if (r) {
                const row = DB.restoreTrash(r.getAttribute('data-trash-restore'));
                if (!row) { U.toast('这条已经找不到了', 'warn'); return; }
                m.close(); renderSoft(); U.toast('已恢复', 'ok');
                return;
              }
              const c = e.target.closest('[data-trash="clear"]');
              const one = e.target.closest('[data-trash-del]');
              if (one) {
                const id = one.getAttribute('data-trash-del');
                if (!await U.confirmBox('彻底删除这一条', '删了就找不回来了（其他回收站内容不受影响）。确定吗？', { okText: '彻底删除', danger: true })) return;
                DB.delTrash(id); m.close(); renderSoft(); U.toast('已彻底删除', 'ok');
                return;
              }
              if (c) {
                if (!await U.confirmBox('清空回收站', '清空后就真的找不回来了，确定吗？', { okText: '清空', danger: true })) return;
                DB.clearTrash(); m.close(); renderSoft(); U.toast('回收站已清空', 'ok');
              }
            });
          }
        });
      },
      'snap.now': () => {
        const ok = Snapshot.saveNow('手动');
        U.toast(ok ? '已存一份快照' : '本机空间不足，没存下', ok ? 'ok' : 'warn');
      },
      'snap.del': (el) => {
        Snapshot.del(el.dataset.id);
        Snapshot.open();
      },
      'snap.restore': async (el) => {
        if (!await U.confirmBox('恢复这份快照', '当前的日程、任务、账目会被这份快照覆盖。当前状态会先自动留一份，万一不对还能退回来。', { okText: '恢复' })) return;
        const ok = Snapshot.restore(el.dataset.id);
        if (!ok) { U.toast('这份快照找不到了', 'warn'); return; }
        closeAllModals();
        renderSoft();
        U.toast('已恢复到那份快照', 'ok');
      },

      /* ---------- v1.11 数据体检 ---------- */
      'data.check': async () => {
        const S = DB.state;
        const bad = [];
        let fixEnd = 0, orphan = 0, noTitle = 0, badDate = 0;
        const validISO = iso => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
          const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10));
          const dt = new Date(y, m - 1, d);
          return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
        };
        (S.events || []).forEach(e => {
          if (!validISO(e.date)) badDate++;
          if (e.start && e.end && U.toMin(e.end) <= U.toMin(e.start)) fixEnd++;
          if (e.auto && e.auto.taskId && !(S.tasks || []).some(t => t.id === e.auto.taskId)) orphan++;
        });
        (S.notes || []).forEach(n => { if (!String(n.title || '').trim()) noTitle++; });
        if (badDate) bad.push(`${badDate} 条日程日期格式不对`);
        if (fixEnd) bad.push(`${fixEnd} 条结束时间早于开始`);
        if (orphan) bad.push(`${orphan} 个自动排的块对应的任务已经删了`);
        if (noTitle) bad.push(`${noTitle} 条事项没写标题`);
        if (!bad.length) { U.toast('数据体检通过，没发现毛病', 'ok'); return; }
        if (!await U.confirmBox('数据体检', '发现这些问题：\n' + bad.join('\n') + '\n\n要不要顺手修好？修之前会自动留一份快照。', { okText: '修好它' })) return;
        try { Snapshot.saveNow('体检前', true); } catch (_) { }
        S.events = (S.events || []).filter(e => {
          if (e.auto && e.auto.taskId && !(S.tasks || []).some(t => t.id === e.auto.taskId)) return false;
          return true;
        });
        S.events.forEach(e => {
          if (!e) return;
          let st = U.toMin(e.start);
          if (st == null || st < 0 || st > 1439) { e.start = '09:00'; st = 540; }
          let en = U.toMin(e.end);
          if (en == null || en <= st) {
            en = Math.min(1439, st + 60);
            if (en <= st) { st = Math.max(0, 1439 - 30); e.start = U.toTime(st); en = 1439; }
            e.end = U.toTime(en);
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) e.date = U.todayISO();
        });
        (S.notes || []).forEach(n => { if (!String(n.title || '').trim()) n.title = '未命名事项'; });
        DB.commit();
        try { Engine.replan({ quiet: true }); } catch (_) { }
        renderSoft();
        U.toast('体检完成，问题都修好了', 'ok');
      },
      'data.tpl': () => ViewSettings.openTemplates(),
      'data.aitools': () => ViewSettings.openAiTools(),
      'plugins.open': () => { if (typeof Plugins !== 'undefined') Plugins.open(); else U.toast('插件模块没加载，重新打开程序再试', 'warn'); },
      'automation.open': () => { if (typeof Automation !== 'undefined') Automation.open(); else U.toast('自动化模块没加载，重新打开程序再试', 'warn'); },
      'automation.overdue': () => {
        if (typeof Automation === 'undefined') { U.toast('自动化模块没加载，重新打开程序再试', 'warn'); return; }
        const n = Automation.overdueScan();
        U.toast(n ? `触发了 ${n} 条逾期规则，详情看自动化里的最近执行` : '没有新的逾期任务需要处理', n ? 'ok' : '');
      },
      'caldav.open': () => { if (typeof CalDAV !== 'undefined') CalDAV.open(); else U.toast('日历同步模块没加载，重新打开程序再试', 'warn'); },
      'caldav.sync': async () => {
        if (typeof CalDAV === 'undefined') { U.toast('日历同步模块没加载，重新打开程序再试', 'warn'); return; }
        const c = CalDAV.cfg();
        if (!c.url && !c.calendar) { CalDAV.open(); U.toast('先填服务器地址和日历地址', 'warn'); return; }
        try { await CalDAV.sync(true); } catch (_) { }
      },
      'cloud.open': () => { if (typeof CloudSync !== 'undefined') CloudSync.open(); else U.toast('跨设备同步模块没加载，重新打开程序再试', 'warn'); },
      'cloud.sync': async () => {
        if (typeof CloudSync === 'undefined') { U.toast('跨设备同步模块没加载，重新打开程序再试', 'warn'); return; }
        const c = CloudSync.cfg();
        if (!c.url || !c.user) { CloudSync.open(); U.toast('先填 WebDAV 地址和账号', 'warn'); return; }
        try { await CloudSync.sync('auto'); U.toast(CloudSync.cfg().lastResult || '同步完成', 'ok'); } catch (_) { }
      },
      'plugins.testAll': async () => {
        if (typeof Plugins === 'undefined') { U.toast('插件模块没加载，重新打开程序再试', 'warn'); return; }
        const hs = (DB.state.pluginHooks || []).filter(h => h && h.enabled && h.url);
        if (!hs.length) { U.toast('还没有启用的插件，先去插件中心填一个 Webhook', 'warn'); return; }
        let ok = 0;
        for (const h of hs) { if (await Plugins.test(h)) ok++; }
        U.toast(`${ok}/${hs.length} 个插件测试成功`, ok === hs.length ? 'ok' : 'warn');
      },
    'data.phone': () => ViewSettings.openPhone(),
  'data.notices': () => ViewSettings.openNotices(),
      'today.copy': async () => {
        const ok = await U.copyText(todayBrief());
        U.toast(ok ? '今日安排已复制，可以直接粘贴发送' : '复制失败，可以截图代替', ok ? 'ok' : 'warn');
      },
      'today.speak': () => {
        speakDay(0);
      },
      'set.speakTest': () => {
        const st = speakText('这是朗读测试，今天的安排会这样读出来。', false);
        U.toast(st === 'unsupported' ? '这台机器没有可用的系统朗读' : '试听中，可以回设置调语速和声音', st === 'unsupported' ? 'warn' : 'ok');
      },
    });
  };

  /* 换页时给首屏一点入场动效；关掉动效或系统要求减少动态时直接跳过 */
  const animateView = () => {
    const host = U.$('#view');
    if (!host) return;
    host.classList.remove('view-in');
    if (document.documentElement.getAttribute('data-motion') === 'off') return;
    try { if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (_) { }
    void host.offsetWidth;
    host.classList.add('view-in');
  };

  const goto = (name, push = true) => {
    if (!VIEWS[name]) return;
    const host = U.$('#view');
    const same = name === current;
    if (host && current) viewScroll[current] = host.scrollTop;
    current = name;
    /* 记住上次停在哪一页：下次打开直接回到这儿 */
    try { if (DB.state.settings) { DB.state.settings.lastView = name; DB.saveSoon(); } } catch (_) { }
    if (push && location.hash !== '#' + name) {
      try { history.replaceState(null, '', '#' + name); } catch (_) { }
    }
    render(true);
    if (!same) animateView();
    /* 换页时回到那一页原来的位置；点当前页则回到顶部 */
    const top = same ? 0 : (viewScroll[name] || 0);
    if (host) setTimeout(() => { host.scrollTop = Math.min(top, host.scrollHeight); }, 0);
  };

  const render = (scrollTop) => {
    const conf = VIEWS[current];
    const tEl = U.$('#viewTitle');
    if (tEl.textContent !== conf.title) tEl.textContent = conf.title;
    U.$('#viewSub').textContent = conf.sub;
    try { document.title = `${conf.title} · 知行台`; } catch (_) { }
    U.$$('.nav-item').forEach(b => {
      const on = b.dataset.view === current;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const host = U.$('#view');
    /* 某一页画崩了也不能整窗白掉：兜一张「出错了」的卡片，还能一键求救 */
    try {
      host.innerHTML = conf.v.render();
    } catch (err) {
      window.__zxLastErr = err;
      host.innerHTML = `<div class="card card-pad crash-card">
        <div class="card-head"><h3>这页没画出来</h3><span class="tag danger">已拦下</span></div>
        <p class="small" style="color:var(--text-2);line-height:1.9">
          页面渲染时出了个错，你的数据没有丢。可以先回「今日」继续用，或者导出一份备份。</p>
        <pre class="crash-pre">${U.esc(String(err && err.message || err)).slice(0, 300)}</pre>
        <div class="row" style="gap:8px;margin-top:10px">
          <button class="btn btn-primary btn-sm" data-act="nav.goto" data-view="today">回今日</button>
          <button class="btn btn-sm" data-act="data.export">导出备份</button>
          <button class="btn btn-sm" data-act="crash.reload">重新加载界面</button>
        </div>
      </div>`;
    }
    if (conf.v.mount) { try { conf.v.mount(); } catch (err) { window.__zxLastErr = err; } }
    /* 开关本体只有一条 <i>，给读屏补上所在行的名字，避免只念「按钮 已按下」 */
    U.$$('.switch').forEach(btn => {
      if (btn.getAttribute('aria-label')) return;
      const row = btn.closest('.set-row, .set-blk, .set-line') || btn.parentElement;
      const name = row && row.querySelector('.set-l b, .set-l span, b');
      if (name && name.textContent.trim()) btn.setAttribute('aria-label', name.textContent.trim());
      else if (btn.getAttribute('title')) btn.setAttribute('aria-label', btn.getAttribute('title'));
    });
    if (scrollTop) host.scrollTop = 0;
    /* 非 button 的整块可点区域：键盘也能 Tab 到、回车/空格能触发 */
    U.$$('[data-act]').forEach(el => {
      if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if (el.querySelector('button,a,input,select,textarea')) return;
      if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
      if (!el.getAttribute('aria-label')) {
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        const tip = (el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const label = [text, tip].filter(Boolean).join('，');
        if (label) el.setAttribute('aria-label', label.slice(0, 140));
      }
    });
    updateChip();
    updateNavBadges();
    syncToTop();
  };

  /* 重绘但保持滚动位置：切主题、切字号、开关这类不该跳回顶部 */
  const renderSoft = () => {
    const host = U.$('#view');
    const top = host ? host.scrollTop : 0;
    render(false);
    if (host) host.scrollTop = top;
  };

  const closeAllModals = () => {
    U.$$('.modal-mask').forEach(m => m.remove());
  };

  /* 外观落地：主题 / 字号 / 行间距，全部写到 <html> 上，CSS 变量接管 */
  let mediaDark = null;
  const applyLook = () => {
    const s = DB.state.settings || {};
    const root = document.documentElement;
    let mode = s.themeMode || s.theme || 'light';
    if (mode === 'auto' || mode === 'system') {
      mode = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    root.setAttribute('data-theme', mode);
    root.setAttribute('data-fs', s.fontSize || 'normal');
    root.setAttribute('data-density', s.density || 'cozy');
    root.setAttribute('data-accent', s.accent || 'violet');
    root.setAttribute('data-look', s.look || 'paper');
    root.setAttribute('data-texture', s.textureOn === false ? 'off' : 'on');
    root.setAttribute('data-motion', s.motionOn === false ? 'off' : 'on');
    if (!mediaDark && window.matchMedia) {
      mediaDark = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        const m = (DB.state.settings || {}).themeMode;
        if (m === 'auto' || m === 'system') applyLook();
      };
      if (mediaDark.addEventListener) mediaDark.addEventListener('change', onChange);
      else if (mediaDark.addListener) mediaDark.addListener(onChange);
    }
  };

  const renderKeepFocus = (sel) => {
    const conf = VIEWS[current];
    const host = U.$('#view');
    host.innerHTML = conf.v.render();
    if (conf.v.mount) conf.v.mount();
    const el = U.$(sel);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  };

  const updateChip = () => {
    const chip = U.$('#llmChip');
    const dockAi = U.$('#dockAi');
    if (!chip) return;
    const s = LLM.summary();
    if (!s.total) {
      chip.innerHTML = '<i class="off"></i> 未接入模型';
      if (dockAi) dockAi.textContent = '本地规则模式';
      return;
    }
    if (!s.usable) {
      const waiting = (DB.state.providers || []).find(p => p.enabled && !LLM.keyList(p).length);
      chip.innerHTML = waiting
        ? '<i class="warn"></i> 待填 Key · ' + U.esc(waiting.name)
        : '<i class="warn"></i> 模型都不可用';
      if (dockAi) dockAi.textContent = '本地规则模式';
      return;
    }
    const best = LLM.route()[0];
    const tierIcon = best.tier === 'free' ? '免费优先' : best.tier === 'credit' ? '已有额度' : '付费';
    chip.innerHTML = `<i class="ok"></i> ${U.esc(best.name)} · ${tierIcon} · 共 ${s.usable} 个可用`;
    if (dockAi) dockAi.textContent = '由 ' + best.name + ' 理解';
  };

  const updateNavBadges = () => {
    const st = DB.stats();
    const map = { notes: DB.state.notes.filter(n => !n.done).length, study: DB.state.tasks.filter(t => t.status !== 'done').length };
    U.$$('.nav-item').forEach(b => {
      const old = b.querySelector('.badge-mini');
      if (old) old.remove();
      const n = map[b.dataset.view];
      if (n) {
        const s = document.createElement('span');
        s.className = 'badge-mini'; s.textContent = n;
        b.appendChild(s);
      }
    });
  };

  const toggleTheme = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    DB.state.settings.theme = next;
    DB.state.settings.themeMode = next;
    DB.save();
    if (current === 'settings') renderSoft();
    U.toast(next === 'dark' ? '已切到深色' : '已切到浅色', '');
  };

  /* ---------- 快速记录 ---------- */
  const quickAdd = (prefill) => {
    U.modal({
      title: '快速记录',
      body: `
        <label class="field"><span>一句话描述（自动识别日期、时间、时长）</span>
          <input type="text" id="qInput" placeholder="例如：明天 15:00-16:00 小组会议" autocomplete="off">
        </label>
        <div class="small muted" style="margin:-4px 0 10px;line-height:1.7">
          试试：<span class="tag" data-act="quick.fill" data-t="明天 15:00-16:00 小组会议">明天 15:00-16:00 小组会议</span>
          <span class="tag" data-act="quick.fill" data-t="周五前交论文初稿 90分钟">周五前交论文初稿 90分钟</span>
          <span class="tag" data-act="quick.fill" data-t="下周一 上午9点 打疫苗">下周一 上午9点 打疫苗</span>
        </div>
        <div id="qPrev" class="empty" style="padding:14px;font-size:12.5px">输入后这里会显示识别结果</div>
        <div class="row mt12" style="gap:7px" id="qTypeRow">
          <span class="small muted">存为：</span>
          <button class="chip" data-act="quick.type" data-t="event">日程</button>
          <button class="chip" data-act="quick.type" data-t="task">任务</button>
          <button class="chip" data-act="quick.type" data-t="note">事项</button>
        </div>`,
      footer: `<button class="btn" data-modal-close>取消</button>
               <button class="btn btn-primary" id="qSave">保存</button>`,
      onMount(el, close) {
        const input = U.$('#qInput', el);
        const prev = U.$('#qPrev', el);
        let parsed = null, type = '';

        const refresh = () => {
          const txt = input.value.trim();
          if (!txt) { prev.className = 'empty'; prev.textContent = '输入后这里会显示识别结果'; return; }
          parsed = Planner.parseQuick(txt);
          if (!type) type = parsed.type;
          prev.className = '';
          prev.style.cssText = 'padding:12px 14px;border-radius:10px;background:var(--accent-soft);color:var(--accent);font-size:12.5px;line-height:1.8';
          const tname = { event: '日程', task: '任务', note: '事项' }[type];
          const detail = type === 'event'
            ? `${U.fmtCN(parsed.date)} ${parsed.start}–${parsed.end}` + (parsed.repeat ? (parsed.repeat.daily ? ' · 每天重复' : parsed.repeat.biweekly ? ' · 每两周重复' : ' · 每周重复') : '')
            : type === 'task'
              ? `预计 ${U.fmtDur(parsed.est)}${parsed.due ? '，' + U.fmtCN(parsed.due) + ' 截止' : ''}`
              : '存为注意事项';
          prev.innerHTML = `将保存为 <b>${tname}</b>：${U.esc(parsed.title)}<br><span style="opacity:.8">${detail}</span>`;
          U.$$('#qTypeRow .chip', el).forEach(c => c.classList.toggle('on', c.dataset.t === type));
        };

        input.oninput = () => { type = ''; refresh(); };
        input.onkeydown = e => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') U.$('#qSave', el).click();
        };
        setTimeout(() => {
          if (prefill) { input.value = String(prefill); type = ''; refresh(); }
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }, 50);

        el.addEventListener('click', e => {
          const fill = e.target.closest('[data-act="quick.fill"]');
          if (fill) { input.value = fill.dataset.t; type = ''; refresh(); input.focus(); }
          const ty = e.target.closest('[data-act="quick.type"]');
          if (ty) { type = ty.dataset.t; refresh(); }
        });

        U.$('#qSave', el).onclick = () => {
          const txt = input.value.trim();
          if (!txt) { U.toast('先写点什么', 'warn'); return; }
          const p = Planner.parseQuick(txt);
          const t = type || p.type;
          if (t === 'event') {
            const ev = DB.addEvent({
              title: p.title, date: p.date, start: p.start || '09:00',
              end: p.end || U.toTime(U.toMin(p.start || '09:00') + 60),
              type: '其他', note: '', repeat: p.repeat || null
            });
            if (!ev) { U.toast('这条日程没存进去，检查一下日期和时间', 'err'); return; }
            try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
            U.toast('已加入 ' + U.fmtCN(p.date) + ' 的日程' + (p.repeat ? '（' + (p.repeat.daily ? '每天' : p.repeat.biweekly ? '每两周' : '每周') + '重复）' : ''), 'ok');
            const cl = DB.clashes(ev);
            if (cl.length) U.toast(`注意：${ev.start}-${ev.end} 和「${cl[0].title}」撞了，正在自动重排`, 'warn', 7000);
          } else if (t === 'task') {
            DB.addTask({ title: p.title, course: '通用', est: p.est || 60, due: p.due || '', priority: 1, steps: [] });
            U.toast('已创建任务', 'ok');
          } else {
            DB.addNote({ title: p.title, content: '', tags: ['快速记录'], priority: 1, due: '' });
            U.toast('已记到事项', 'ok');
          }
          close();
          render();
        };
      }
    });
  };

  /* ---------- 第一次上手：只教三件事，不塞说明书 ---------- */
  const showOnboarding = (force) => {
    const s = DB.state.settings || (DB.state.settings = {});
    if (!force && s.onboarded) return;
    const tryLine = (text) => {
      const box = U.$('#dockInput');
      if (box) {
        box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.focus();
        try { box.setSelectionRange(box.value.length, box.value.length); } catch (_) { }
      } else if (typeof Dock !== 'undefined' && Dock.focus) {
        Dock.focus();
      }
    };
    U.modal({
      title: '5 分钟上手',
      wide: true,
      body: `<div class="onb-lead">不用先学一堆按钮。先把最常用的三件事试一遍，剩下的用着用着就会了。</div>
        <div class="onb-grid">
          <div class="onb-step">
            <span class="onb-n">1</span>
            <b>底部说一句</b>
            <p>打字或按麦克风说话。比如「明天下午三点开会」「周五交论文 3 小时」，它会自己建好并排进日历。</p>
            <button class="btn btn-sm btn-primary" type="button" data-onb-try="明天下午三点开会">试一句日程</button>
          </div>
          <div class="onb-step">
            <span class="onb-n">2</span>
            <b>文件直接丢进来</b>
            <p>课表、作业表、PDF、截图、Word、压缩包、邮件都能拖进窗口；表格表头写清楚，它会本地拆成日程和任务。</p>
            <button class="btn btn-sm" type="button" data-onb-file>选一个文件试试</button>
          </div>
          <div class="onb-step">
            <span class="onb-n">3</span>
            <b>排期不用你动手</b>
            <p>加完任务就自动排进空档，按截止、优先级和你自己的作息走。想改规则，再去「自动排期」页。</p>
            <button class="btn btn-sm" type="button" data-onb-plan>看自动排期</button>
          </div>
        </div>
        <div class="onb-note">数据只存在这台电脑上；只有你主动用 AI 功能时，相关文字或图片才会发给豆包 / 星火。换电脑前按 Ctrl+S 导一份备份。</div>`,
      footer: `<button class="btn" type="button" data-modal-close>以后再说</button>
               <button class="btn btn-primary" type="button" data-onb-done>开始用</button>`,
      onClose: () => { s.onboarded = true; DB.saveSoon(); },
      onMount: (mask, close) => {
        const tryBtn = mask.querySelector('[data-onb-try]');
        if (tryBtn) tryBtn.onclick = () => { close(); setTimeout(() => tryLine(tryBtn.dataset.onbTry || '明天下午三点开会'), 60); };
        const fileBtn = mask.querySelector('[data-onb-file]');
        if (fileBtn) fileBtn.onclick = () => { close(); setTimeout(() => { if (typeof Ingest !== 'undefined') Ingest.pick(); }, 60); };
        const planBtn = mask.querySelector('[data-onb-plan]');
        if (planBtn) planBtn.onclick = () => { close(); setTimeout(() => goto('plan'), 60); };
        const doneBtn = mask.querySelector('[data-onb-done]');
        if (doneBtn) doneBtn.onclick = () => { close(); setTimeout(() => { if (typeof Dock !== 'undefined' && Dock.focus) Dock.focus(); }, 80); };
      }
    });
  };

  /* ---------- 帮助 ---------- */
  const help = () => {
    U.modal({
      title: '使用说明',
      wide: true,
      body: `<div style="font-size:13px;line-height:1.9;color:var(--text-2)">
        <p><b style="color:var(--text)">一句话：</b>这是一个装在本机的桌面程序，双击图标就能开，不经过浏览器。你把事情丢进来，它负责排进日历；你每改一次，它就重排一次。数据只存在你这台电脑上；只有点 AI 功能时，要处理的那段文字才会发给豆包或星火。</p>
        <p class="mt12"><b style="color:var(--text)">1. 最常用的：底部那一句</b><br>
        页面底部有一条常驻输入框，打字或点麦克风说话，回车就执行：<br>
        · 「明天下午三点和小组成员开会」→ 加日程，自动跳到日程页并选中那天<br>
        · 「周五前交论文初稿，大约 3 小时」→ 建任务，自动排进空档<br>
        · 「每周三 14:00-17:00 实验课」→ 存为每周固定占用，排期以后自动绕开<br>
        · 「每天最多学 3 小时」→ 直接改排期规则并重排<br>
        · 「今天还有什么没做完」→ 不当命令，直接回答你<br>
        · 「接下来做什么」→ 按当前时间告诉你正在做什么、下一项几点开始<br>
        · 「花了 25 块打车」「午饭 18」→ 记一笔账，自动跳到记账页<br>
        · 「背单词打卡」→ 给这个习惯打上今天的卡<br>
        一次说几件事也行，用分号或「然后」隔开。执行完上方会出现结果和<b>撤销</b>按钮。</p>
        <p class="mt12"><b style="color:var(--text)">2. 让它更懂你</b><br>
        去「我的档案」：身份、目标、作息、高效时段、习惯、不喜欢的安排，还有每周固定的实验课/例会。写得越具体，排出来的行程越像你自己的。底部指令条每次都会把这些信息一起告诉模型。</p>
        <p class="mt12"><b style="color:var(--text)">3. 它会一直自动重排</b><br>
        「自动排期」页的开关默认打开。之后你每加一个任务、改一个截止日期、加一场会议、改一次规则，它都会在 1 秒内重算整张表：<br>
        · 先排截止日期近的，再按优先级；<br>
        · 每块 25–60 分钟，块间留休息；<br>
        · 避开已有课程会议和档案里的固定占用；<br>
        · 每天不超过你设的每日上限。<br>
        重排后底部会提示「已自动调整：新增 N 段」。不想让它动，关掉开关即可。</p>
        <p class="mt12"><b style="color:var(--text)">4. 想改就改，改完自动跟着变</b><br>
        觉得每天太满 → 把每日上限调小；觉得任务太碎 → 把单块最长调大；某天特别忙 → 直接在那天加一个日程，它会把自动排的块挪走。<br>
        如果任务在设定的天数内排不下，页面顶部会出现「放不下」的提醒，并告诉你差多少时间。</p>
        <p class="mt12"><b style="color:var(--text)">5. 接入模型（可选）</b><br>
        「模型」页 → 添加模型 → 选预设 → 填 Key。每个模型标一个层级：<b>免费额度 → 已有额度 → 付费</b>，程序严格按这个顺序调用，前一个失败自动换下一个。<br>
        不接模型也完全能用：底部指令条会退回本地规则解析，排期、日程、任务、事项全是本地逻辑。</p>
        <p class="mt12"><b style="color:var(--text)">6. 语音与快捷键</b><br>
        · <b>Win + H</b>：Windows 自带听写，点进输入框按一下就说话，最稳；<br>
        · 输入框左边的麦克风：按住说话、松手结束，也可以轻点一下保持录音、再点一下或按回车结束；转成文字后自动提交，想手动确认可在「设置 → 提醒」关掉「语音说完自动执行」；<br>
        · <b>Ctrl/⌘ + K</b> 唤出指令条，<b>↑</b> 调出上一条，<b>Alt + 1~9</b> 切页面（Alt+0 是模型页），<b>Ctrl + F</b> 全局搜索，<b>Ctrl/⌘ + J</b> 换深浅色。</p>
        <p class="mt12"><b style="color:var(--text)">6.5 生活里的三件小事</b><br>
        · <b>记账</b>：支出/收入、分类、预算，一个月结束能导出 CSV；花到预算 80% 和花超时会各提醒一次。<br>
        · <b>习惯</b>：点一下打卡，近两周格子能补打卡，连续天数和每周目标自己算；晚上还有没打的会提醒一次。<br>
        · <b>回顾</b>：专注时长、专注轮次、任务完成率、本月支出，一键生成这周小结。</p>
        <p class="mt12"><b style="color:var(--text)">6.6 倒数日与设置</b><br>
        · <b>倒数日</b>：考试、答辩、生日、纪念日，今日页有一张「还有多少天」，最近的会出现在顶部横条。加的方法有三：点卡片上的「管理」、对着底部说「记一下 12 月 20 日考研初试」、或者「妈妈生日 3 月 5 日」这种带「生日/纪念日」的会自动设成每年重复。<br>
        · <b>设置</b>（Alt+S）：主题浅色/深色/跟随系统、字号标准/大/特大、行间距舒适/紧凑、提醒提前几分钟、一次专注多长、晚上几点提醒打卡。<br>
        · <b>备份</b>：设置页可以一键导出/导入，Ctrl+S 直接导出；半个月没备份会轻轻提醒一次。换电脑前一定先导一份。</p>
        <p class="mt12"><b style="color:var(--text)">6.7 问 AI</b><br>
        右上角「问 AI」或 <b>Ctrl + Shift + A</b> 打开右侧面板。它会先读你今天的安排、未来 7 天、未完成任务和档案摘要，再回答「接下来做什么 / 这周忙不忙 / 明天怎么排 / 哪些快到期」。不想让它读日程时，点一下面板顶部的「带日程」关掉；对话只留在本机，可以随时「清空」。它只给建议，不会自动改日程；要改就在底部「说一句」里说，比如「把英语任务顺延到今天」。每条回答下面会标出用了哪个模型和多少 tokens，不满意可以点「重新回答」。输入框左边有 📎，也可以把文件、图片、视频直接拖进面板：先读文件，再带着你正在问的那句话回答；文件内容只用于这一次，不写进对话记录。回答下面如果出现「整理文件内容」，点一下会带着同一个文件进导入预览，日程和任务都能先看清再确认，不用再拖一次。截图可以直接在输入框里按 Ctrl+V 粘贴，不用先存文件。回答末尾给了「可在底部说一句：……」时，还会出现「填到底部」：点一下把这句填进底部指令条，不会自动执行，你可以改完再按回车。</p>
        <p class="mt12"><b style="color:var(--text)">6.8 快捷键</b><br>
        <b>Ctrl+K</b> 说一句 · <b>Ctrl+Shift+A</b> 问 AI · <b>Ctrl+F</b> 全局搜索（搜不到会给你「把这句话记成一条」的出口）· <b>Ctrl+/</b> 看全部快捷键 · <b>Ctrl+,</b> 设置 · <b>Ctrl+J</b> 深浅色 · <b>Ctrl+S</b> 备份 · <b>Ctrl+Alt+T</b> 新建任务 · <b>Ctrl+Alt+F</b> 投喂文件 · <b>Ctrl+Alt+X</b> 框选截屏 · <b>Ctrl+Alt+C</b> 读剪贴板 · <b>Ctrl+Alt+V</b> 语音说一句 · <b>Ctrl+Alt+R</b> 休息 · <b>Alt+1~9</b> 切页 · <b>Alt+0</b> 模型 · <b>Alt+S</b> 设置。</p>
        <p class="mt12"><b style="color:var(--text)">7. 不漏事的三个小东西</b><br>
        · <b>到点提醒</b>：左栏最下面「提醒」是开着的，日程前 10 分钟弹提示 + 响一声，授权后还能弹系统通知；提前几分钟在「自动排期 → 排期规则」里改。<br>
        · <b>专注计时</b>：任务卡片点「开始」就浮出一个计时胶囊，或者直接说「专注 25 分钟」，结束会提醒你歇会儿；刷新不丢。<br>
        · <b>导出到手机日历</b>：日程页右上角一键导出 .ics，双击加进手机自带日历，关掉程序也会提醒你。</p>
        <p class="mt12"><b style="color:var(--text)">8. 最近加的几件顺手事</b><br>
        · <b>每周固定安排</b>：自动排期页把早读、健身、例会定成模板，一键铺到这一周或连铺 4 周，排期自动绕开。<br>
        · <b>收工复盘</b>：今日页最下面，今天做了什么、专注多久、还剩几件一目了然，能一键写成笔记，也能把没做完的挪到明天。<br>
        · <b>估时 / 拆步</b>：任务卡上点「⏱ 估时/拆步」，模型给个时长和 3-5 步，你点头才写进去。<br>
        · <b>排到哪天</b>：任务卡上 📅 小标签就是它被排进的时段，点一下直接跳过去。<br>
        · <b>早上简报 / 晚间复盘</b>：设置页「每天的两句话」，到点各提醒一次，开机晚了 30 分钟内会补发。<br>
        · <b>重复更全</b>：日程支持每天 / 每周 / 每两周 / 工作日重复。<br>
        · <b>.ics 导入</b>：手机日历导出的文件直接拖进来，按本机时间换算，不会读歪。<br>
        · <b>间隔回顾（可选，默认关）</b>：设置里想开再开，打勾后才会在 1 / 3 / 7 天后各提醒一次回顾；不想被任务追着跑就保持关闭。<br>
        · <b>一键专注</b>：任务卡右侧「▶」直接开一个专注，任务自动标成进行中，结束时分钟数记进这条任务。<br>
        · <b>每周投入目标</b>：设置里选 10/15/20/30 小时，今日页第 4 格会写「本周目标 20h · 还差 14.4h」。</p>
        <p class="mt12"><b style="color:var(--text)">9. 数据安全</b><br>
        Key 和数据都在本机。换电脑/换浏览器前，先去「模型 → 数据与备份」导出 json，再在新环境导入。清浏览器数据会丢，建议每周导出一次。</p>
        <p class="mt12" style="color:var(--text-3)">常见问题：测试连接报 Failed to fetch，多半是对方接口不允许浏览器直连（跨域），用桌面「知行台」快捷方式启动会同时开本机转发。</p>
      </div>`,
      footer: `<button class="btn btn-primary" data-modal-close>知道了</button>`
    });
  };

  /* ---------- 事件委托 ---------- */
  const bindGlobal = () => {
    document.addEventListener('click', e => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const act = el.dataset.act;
      const fn = ACTIONS[act];
      if (!fn) return;
      if (!/^(quick\.|model\.toggle|plan\.toggle|net\.toggle)/.test(act)) e.preventDefault();
      fn(el, e);
    });
    document.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      const hasModal = !!U.$('.modal-mask');
      const inField = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || ''));

      /* Ctrl/⌘ + Shift：直接开新建，手不用离开键盘 */
      if ((e.metaKey || e.ctrlKey) && e.shiftKey) {
        if (k === 'n') { e.preventDefault(); if (typeof ViewStudy !== 'undefined') ViewStudy.openForm(null); return; }
        if (k === 'e') { e.preventDefault(); if (typeof ViewCalendar !== 'undefined') ViewCalendar.openForm(null, U.todayISO()); return; }
        if (k === 'a') { e.preventDefault(); if (typeof AIChat !== 'undefined') AIChat.open(); return; }
      }

      /* Ctrl/⌘ 组合键：输入框里也生效，但 Ctrl+F 在输入框里让位给系统查找 */
      if (e.metaKey || e.ctrlKey) {
        if (k === 'k') { e.preventDefault(); if (typeof Dock !== 'undefined') Dock.focus(); else quickAdd(); return; }
        if (k === 'j') { e.preventDefault(); toggleTheme(); return; }
        if (k === 'o') { e.preventDefault(); if (typeof Ingest !== 'undefined') Ingest.pick(); return; }
        if (k === '/') { e.preventDefault(); if (typeof Shortcuts !== 'undefined') Shortcuts.open(); return; }
        if (k === ',') { e.preventDefault(); goto('settings'); return; }
        if (k === 'f' && !inField) { e.preventDefault(); if (typeof Search !== 'undefined') Search.open(); return; }
        if (k === 's') { e.preventDefault(); ACTIONS['data.export'] && ACTIONS['data.export'](); return; }
      }

      /* Alt + 数字 / Alt+S：切页 */
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const order = ['today', 'calendar', 'study', 'notes', 'money', 'habit', 'stats', 'plan', 'profile', 'model'];
        if (/^[0-9]$/.test(e.key)) {
          const idx = e.key === '0' ? 9 : Number(e.key) - 1;
          if (order[idx]) { e.preventDefault(); goto(order[idx]); }
          return;
        }
        if (k === 's') { e.preventDefault(); goto('settings'); return; }
      }

      /* 日历页：← / → 翻页，T 回今天，M / W 切月周（不在输入框里才生效） */
      if (!inField && !hasModal && !e.metaKey && !e.ctrlKey && !e.altKey && current === 'calendar') {
        if (e.key === 'ArrowLeft') { e.preventDefault(); ACTIONS['cal.prev'] && ACTIONS['cal.prev'](); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); ACTIONS['cal.next'] && ACTIONS['cal.next'](); return; }
        if (k === 't') { e.preventDefault(); ACTIONS['cal.today'] && ACTIONS['cal.today'](); return; }
        if (k === 'm' || k === 'w') {
          e.preventDefault();
          const btn = [...document.querySelectorAll('[data-act="cal.mode"]')].find(b => b.dataset.m === (k === 'm' ? 'month' : 'week'));
          if (btn) btn.click();
          return;
        }
      }

      /* Esc：先关弹窗；没有弹窗就先收起任务页「更多」菜单，再收起底部输入 */
      if (e.key === 'Escape' && !hasModal) {
        const moreBar = document.querySelector('.filter-bar.more-open');
        if (moreBar) {
          e.preventDefault();
          if (ACTIONS['task.moreMenuClose']) ACTIONS['task.moreMenuClose']();
          return;
        }
        if (typeof Dock !== 'undefined' && Dock.blur) Dock.blur();
      }
    });

    /* 长页面回到顶部：滚过一屏才出现，免得平时挡内容 */
    const host = U.$('#view');
    const topBtn = U.$('#toTop');
    if (host && topBtn) {
      syncToTop = () => {
        const on = host.scrollTop > 760;
        topBtn.classList.toggle('on', on);
        topBtn.tabIndex = on ? 0 : -1;
        topBtn.setAttribute('aria-hidden', on ? 'false' : 'true');
      };
      host.addEventListener('scroll', syncToTop, { passive: true });
      topBtn.addEventListener('click', () => {
        let reduce = false;
        try { reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { }
        try { host.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }); }
        catch (_) { host.scrollTop = 0; }
        /* 键盘用户回到顶部后，焦点应该落在内容开头，而不是留在顶栏按钮上 */
        try { host.focus({ preventScroll: true }); } catch (_) { try { host.focus(); } catch (_) { } }
      });
      syncToTop();
    }
  };

  const boot = () => {
    let noLocalBefore = false;
    try { noLocalBefore = !localStorage.getItem(DB.KEY); } catch (_) { }
    DB.load();
    applyLook();
    buildActions();
    const h = (location.hash || '').replace('#', '');
    const last = (DB.state.settings && DB.state.settings.lastView) || '';
    if (VIEWS[h]) current = h;
    else if (VIEWS[last] && last !== 'today') current = last;
    U.$$('.nav-item').forEach(b => b.onclick = () => goto(b.dataset.view));
    /* 跳过侧栏：只把焦点送到内容区，不改地址栏的页面路由 */
    document.addEventListener('click', e => {
      if (!e.target.closest('.skip-link')) return;
      e.preventDefault();
      const v = U.$('#view');
      if (v) { try { v.focus(); v.scrollIntoView({ block: 'start' }); } catch (_) { } }
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = e.target && e.target.closest && e.target.closest('[data-act][role="button"]');
      if (!el || /^(BUTTON|A)$/.test(el.tagName)) return;
      e.preventDefault();
      el.click();
    });
    bindGlobal();
    Engine.init();
    try { if (typeof Automation !== 'undefined' && Automation.boot) Automation.boot(); } catch (_) { }
    try { if (typeof CalDAV !== 'undefined' && CalDAV.boot) CalDAV.boot(); } catch (_) { }
    try { if (typeof CloudSync !== 'undefined' && CloudSync.boot) CloudSync.boot(); } catch (_) { }
    render();
    try {
      DB.loadKeyVault((n) => {
        if (n >= 0) { try { render(); } catch (_) { } }
        else if (n === -1) { try { U.toast('加密 Key 文件读不出来，模型页可以重新填一次', 'warn', 7000); } catch (_) { } }
      });
    } catch (_) { }
    /* localStorage 被系统清理 / WebView2 升级清空时，磁盘上的 state.json 还在：自动接回来 */
    if (noLocalBefore && window.ZxtDesk && window.ZxtDesk.loadState) {
      try {
        window.ZxtDesk.loadState(raw => {
          if (!raw) return;
          let o = null;
          try { o = JSON.parse(raw); } catch (_) { return; }
          if (!o || typeof o !== 'object') return;
          const n = ['events', 'tasks', 'notes', 'habits', 'money', 'countdowns']
            .reduce((s, k) => s + ((o[k] || []).length), 0);
          if (!n) return;
          try {
            if (o.settings) delete o.settings.voice;
            DB.replace(o);
            applyLook(); render();
            U.toast('本地缓存不在了，已从数据目录里的 state.json 把 ' + n + ' 条内容接回来', 'ok', 7000);
          } catch (_) { }
        });
      } catch (_) { }
    }
    if (typeof Focus !== 'undefined') Focus.init();
    if (typeof Ingest !== 'undefined') Ingest.attachDrop();
    if (DB.state.keyAutoFilled && DB.state.keyAutoFilled.length) {
      const names = DB.state.keyAutoFilled.slice(0, 3).join('、');
      setTimeout(() => U.toast('已从本机私钥文件填入：' + names, 'ok'), 600);
      DB.state.keyAutoFilled = [];
      DB.save();
    }
    window.addEventListener('hashchange', () => {
      const v = (location.hash || '').replace('#', '');
      if (VIEWS[v] && v !== current) { current = v; render(true); }
    });

    /* 晚上还有习惯没打卡：睡前轻轻提醒一次，每天只说一次（几点提醒在设置里改） */
    const nudge = () => {
      try {
        if (typeof DB === 'undefined' || !DB.state.habits || !DB.state.habits.length) return;
        const hour = Number(DB.state.settings.nudgeHour == null ? 21 : DB.state.settings.nudgeHour);
        if (!hour) return;
        const now = new Date();
        if (now.getHours() < hour) return;
        const iso = U.todayISO();
        const left = DB.state.habits.filter(x => !DB.isChecked(x.id, iso));
        if (!left.length) return;
        const KEY = 'zxt_habit_nudge';
        if (localStorage.getItem(KEY) === iso) return;
        localStorage.setItem(KEY, iso);
        const names = left.map(x => x.name).join('、');
        U.toast(`今天还有 ${left.length} 个习惯没打卡：${names}`, 'warn', 8000);
        if (typeof Remind !== 'undefined') Remind.push('今天的习惯还没打完', names);
      } catch (_) { }
    };
    setTimeout(nudge, 3000);
    setInterval(nudge, 30 * 60 * 1000);

    /* 备份提醒：半个月没导出过就轻轻提一句，三天最多一次，不打扰 */
    const backupNudge = () => {
      try {
        if (!DB.state.events.length && !DB.state.tasks.length && !DB.state.notes.length) return;
        const last = Number(DB.state.settings.lastBackup || 0);
        const now = Date.now();
        const days = last ? Math.floor((now - last) / 86400000) : 999;
        if (days < 14) return;
        const KEY = 'zxt_backup_nudge';
        const prev = Number(localStorage.getItem(KEY) || 0);
        if (prev && now - prev < 3 * 86400000) return;
        localStorage.setItem(KEY, String(now));
        U.toast(last ? `已经 ${days} 天没备份了，按 Ctrl+S 一秒导出` : '还没备份过，按 Ctrl+S 导出一份放网盘', 'warn', 7000);
      } catch (_) { }
    };
    setTimeout(backupNudge, 9000);

    /* 倒数日提醒：当天 / 前 1 天 / 前 7 天各提醒一次，同一天只说一遍 */
    const cdNudge = () => {
      try {
        if (!DB.countdownList) return;
        const iso = U.todayISO();
        const list = DB.countdownList();
        const hit = list.filter(x => [0, 1, 7].indexOf(Number(x.days)) >= 0);
        if (!hit.length) return;
        const KEY = 'zxt_cd_nudge';
        const done = (localStorage.getItem(KEY) || '').split(',').filter(Boolean);
        const fresh = hit.filter(x => done.indexOf(iso + ':' + x.id) < 0);
        if (!fresh.length) return;
        fresh.forEach(x => done.push(iso + ':' + x.id));
        try { localStorage.setItem(KEY, done.slice(-60).join(',')); } catch (_) { }
        const txt = fresh.map(x => `${x.title}${x.days === 0 ? ' 就是今天' : ' 还有 ' + x.days + ' 天'}`).join('；');
        U.toast(txt, fresh.some(x => x.days <= 1) ? 'warn' : '', 8000);
        if (typeof Remind !== 'undefined') Remind.push('倒数日提醒', txt);
      } catch (_) { }
    };
    setTimeout(cdNudge, 4500);
    setInterval(cdNudge, 60 * 60 * 1000);

    /* v1.10 自动历史快照：启动 12 秒后悄悄留一份，6 小时内不重复 */
    setTimeout(() => { try { Snapshot.scrub(); Snapshot.maybe(true); } catch (_) { } }, 12000);

    /* 第一次打开只出现一次：三步上手；设置里可以随时重看 */
    if (!DB.state.settings.onboarded) setTimeout(() => { try { showOnboarding(false); } catch (_) { } }, 1200);
  };

  return { boot, render, renderSoft, renderKeepFocus, goto, toggleTheme, quickAdd, help, showOnboarding, applyLook, closeAllModals, speakDay: (off) => speakDay(off), speakRaw: (text) => speakRaw(text), speakWeek: () => speakWeek(), speakDate: (iso) => speakDate(iso), pauseSpeak, resumeSpeak, get current() { return current; }, ACTIONS };
})();

document.addEventListener('DOMContentLoaded', () => App.boot());