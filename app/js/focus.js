/* 知行台 · 专注计时（番茄钟）
   从任务卡片点「开始」或底部说一句「专注 25 分钟」就会浮出一个小胶囊：
   环形进度 + 倒计时 + 暂停/结束；结束时报系统通知 + 响声。刷新页面也不会丢。 */
const Focus = (() => {
  const KEY = 'zhixingtai_focus_v1';
  const AMB = 'zxt_ambient_v1';

  /* 环境音：纯本地合成，不联网、不带音频文件。雨声＝高频噪声压一压，白噪＝低沉一点的沙沙声 */
  const Amb = (() => {
    let ctx = null, src = null, gain = null, kind = 'off';
    const ensure = () => {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch (_) { return null; }
      }
      if (ctx.state === 'suspended') { try { ctx.resume(); } catch (_) { } }
      return ctx;
    };
    const stop = () => {
      if (src) { try { src.stop(); } catch (_) { } src.disconnect(); src = null; }
      if (gain) { try { gain.disconnect(); } catch (_) { } gain = null; }
      kind = 'off';
      try { localStorage.setItem(AMB, 'off'); } catch (_) { }
    };
    const play = (k) => {
      const c = ensure();
      if (!c) { U.toast('这台机器不支持环境音', 'warn'); return; }
      stop();
      if (!k || k === 'off') return;
      const len = Math.floor(c.sampleRate * 3);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (k === 'rain') d[i] = w * 0.62;
        else { last = (last + 0.03 * w) / 1.03; d[i] = last * 4.2; }
      }
      const s = c.createBufferSource();
      s.buffer = buf; s.loop = true;
      const hp = c.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = k === 'rain' ? 600 : 60;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = k === 'rain' ? 5800 : 1000;
      lp.Q.value = 0.3;
      const g = c.createGain();
      g.gain.value = 0.0001;
      s.connect(hp); hp.connect(lp); lp.connect(g); g.connect(c.destination);
      s.start();
      g.gain.setTargetAtTime(k === 'rain' ? 0.075 : 0.1, c.currentTime, 0.8);
      src = s; gain = g; kind = k;
      try { localStorage.setItem(AMB, k); } catch (_) { }
    };
    return { play, stop, kind: () => kind };
  })();
  let st = { total: 25 * 60, left: 25 * 60, title: '', running: false, taskId: null, mode: 'focus', endsAt: 0, startedAt: 0, pausedMs: 0, pausedAt: 0 };
  let timer = null, el = null, mini = false;

  const fmt = s => `${U.pad2(Math.floor(Math.max(0, s) / 60))}:${U.pad2(Math.max(0, s) % 60)}`;

  const save = () => {
    try {
      if (!el && !st.running) return localStorage.removeItem(KEY);
      localStorage.setItem(KEY, JSON.stringify({
        total: st.total, left: st.left, title: st.title, taskId: st.taskId, mode: st.mode,
        running: st.running, endsAt: st.running ? (st.endsAt || Date.now() + st.left * 1000) : 0,
        startedAt: st.startedAt || 0, pausedMs: st.pausedMs || 0
      }));
    } catch (_) { }
  };
  const clear = () => { try { localStorage.removeItem(KEY); } catch (_) { } };

  const ring = () => {
    const p = 1 - st.left / Math.max(1, st.total);
    const deg = Math.round(p * 360);
    const color = st.left <= 60 ? 'var(--danger)' : st.mode === 'break' ? 'var(--ok)' : 'var(--accent)';
    return `background:conic-gradient(${color} ${deg}deg, var(--line) ${deg}deg)`;
  };

  const paint = () => {
    if (!el) return;
    const t = el.querySelector('#fpTime');
    if (t) t.textContent = fmt(st.left);
    const r = el.querySelector('.fp-ring');
    if (r) r.setAttribute('style', ring());
    const tt = el.querySelector('#fpTitle');
    if (tt) tt.textContent = st.mode === 'break' ? '休息一下' : (st.title || '专注中');
    const hint = el.querySelector('#fpHint');
    if (hint) hint.textContent = st.mode === 'break'
      ? (st.running ? `休息 ${Math.round(st.total / 60)} 分钟 · 起来走两步` : '已暂停，点继续')
      : (st.running ? `共 ${Math.round(st.total / 60)} 分钟 · 别切走` : '已暂停，点继续');
    const tg = el.querySelector('[data-fp="toggle"]');
    if (tg) tg.textContent = st.running ? '暂停' : '继续';
    const amb = el.querySelector('[data-fp="amb"]');
    if (amb) {
      const k = Amb.kind();
      amb.textContent = k === 'rain' ? '🌧 雨声' : k === 'brown' ? '🌫 沙沙' : '🔇 静音';
      amb.classList.toggle('on', k !== 'off');
    }
    el.classList.toggle('mini', mini);
    el.classList.toggle('is-break', st.mode === 'break');
    document.title = st.running ? `${st.mode === 'break' ? '☕' : '⏳'} ${fmt(st.left)} · ${st.mode === 'break' ? '休息' : (st.title || '专注')}` : '知行台';
  };

  const resetPos = () => {
    try { localStorage.removeItem('zxt_focus_pos_v1'); } catch (_) { }
    if (el) { el.style.left = ''; el.style.top = ''; el.style.right = ''; }
  };

  const build = () => {
    if (el && document.body.contains(el)) return el;
    el = document.createElement('div');
    el.className = 'focus-pill' + (mini ? ' mini' : '');
    el.id = 'focusPill';
    el.innerHTML = `
      <button class="fp-ring" data-fp="mini" title="收起 / 展开" aria-label="收起或展开计时器"><span id="fpTime">25:00</span></button>
      <div class="fp-body" title="按住拖动；双击回到右上角">
        <b id="fpTitle">专注中</b>
        <span id="fpHint">共 25 分钟</span>
      </div>
      <div class="fp-btns">
        <button class="btn btn-sm fp-amb" data-fp="amb" title="环境音：雨声 / 沙沙声，纯本地合成">🔇 静音</button>
        <button class="btn btn-sm" data-fp="more" title="再来 5 分钟">+5</button>
        <button class="btn btn-sm" data-fp="toggle">暂停</button>
        <button class="btn btn-sm" data-fp="stop">结束</button>
      </div>`;
    document.body.appendChild(el);

    /* 计时胶囊可以拖动：默认在右上角，挡到内容就拖走，位置下次还在这里 */
    try {
      const saved = JSON.parse(localStorage.getItem('zxt_focus_pos_v1') || 'null');
      if (saved && isFinite(saved.x) && isFinite(saved.y)) {
        el.style.right = 'auto';
        el.style.left = Math.max(8, Math.min(window.innerWidth - 260, saved.x)) + 'px';
        el.style.top = Math.max(8, Math.min(window.innerHeight - 90, saved.y)) + 'px';
      }
    } catch (_) { }
    let drag = null;
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const r = el.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
      el.classList.add('dragging');
      try { el.setPointerCapture(e.pointerId); } catch (_) { }
      e.preventDefault();
    });
    el.addEventListener('pointermove', e => {
      if (!drag) return;
      const x = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, e.clientX - drag.dx));
      const y = Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, e.clientY - drag.dy));
      el.style.right = 'auto';
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      drag.moved = true;
    });
    const endDrag = () => {
      if (!drag) return;
      drag = null;
      el.classList.remove('dragging');
      try {
        localStorage.setItem('zxt_focus_pos_v1', JSON.stringify({ x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0 }));
      } catch (_) { }
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('dblclick', e => {
      if (e.target.closest('button')) return;
      resetPos();
      U.toast('计时器回到右上角', 'ok', 2500);
    });

    el.addEventListener('click', e => {
      const b = e.target.closest('[data-fp]');
      if (!b) return;
      const act = b.dataset.fp;
      if (act === 'toggle') toggle();
      else if (act === 'more') {
        // 运行中加时，必须同时把 endsAt 往后推；否则下一秒 tick 会按旧 endsAt 把时间拨回去
        st.left += 300; st.total += 300;
        if (st.running) st.endsAt += 300 * 1000;
        save(); paint(); U.toast('加 5 分钟', 'ok');
      }
      else if (act === 'stop') stop();
      else if (act === 'amb') {
        const order = ['off', 'rain', 'brown'];
        const next = order[(order.indexOf(Amb.kind()) + 1) % order.length];
        Amb.play(next);
        paint();
      }
      else if (act === 'mini') { mini = !mini; paint(); }
    });
    paint();
    return el;
  };

  const drop = (msg) => {
    clearInterval(timer); timer = null;
    st.running = false;
    Amb.stop();
    clear();
    document.title = '知行台';
    if (el) { el.classList.add('gone'); const n = el; setTimeout(() => { if (n && n.parentNode) n.remove(); }, 260); el = null; }
    if (msg) U.toast(msg, 'ok', 5000);
  };

  const bumpTask = (mins) => {
    try {
      const tk = st.taskId && DB.state.tasks.find(x => x.id === st.taskId);
      if (tk) {
        const spent = (Number(tk.spent) || 0) + mins;
        DB.updateTask(tk.id, { spent: Math.round(spent * 10) / 10 });
        try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
        try { if (typeof App !== 'undefined' && App.render) App.render(); } catch (_) { }
      }
    } catch (_) { }
  };

  const logOpts = (mins, endAt) => {
    const tk = st.taskId ? DB.state.tasks.find(x => x.id === st.taskId) : null;
    const endedAt = Number(endAt) || Date.now();
    return {
      startedAt: st.startedAt || (endedAt - Math.max(1, mins) * 60000),
      endedAt,
      taskId: st.taskId || null,
      course: tk ? (tk.course || '') : '',
      source: 'focus',
      note: st.pausedMs >= 60000 ? `含暂停 ${Math.round(st.pausedMs / 60000)} 分钟` : '',
      title: st.title || ''
    };
  };

  const finish = () => {
    Sound.play('done');
    if (st.mode === 'break') {
      U.toast('休息结束，回来接着干。', 'ok', 8000);
      Remind.push('休息结束', `${Math.round(st.total / 60)} 分钟到了，伸个懒腰再开始下一轮`);
      drop('');
      return;
    }
    const title = '专注结束：' + (st.title || '这一轮');
    U.toast(title + '，起来走两步。', 'ok', 9000);
    Remind.push(title, `${Math.round(st.total / 60)} 分钟到点了，歇 5 分钟再继续`);
    try { DB.logFocus(st.total / 60, st.title || '', logOpts(st.total / 60)); } catch (_) { }
    bumpTask(st.total / 60);
    drop('');
  };

  const tick = () => {
    if (!st.running || !st.endsAt) return;
    const prev = st.left;
    st.left = Math.max(0, Math.round((st.endsAt - Date.now()) / 1000));
    if (st.left !== prev) paint();
    if (prev > 60 && st.left <= 60) Sound.play('tick');
    if (st.left <= 0) { finish(); return; }
    if (st.left % 5 === 0 && st.left !== prev) save();
  };

  const start = (opts = {}) => {
    const min = Math.min(180, Math.max(5, Number(opts.minutes) || (DB.state.settings.focusMin || 25)));
    st = { total: Math.round(min * 60), left: Math.round(min * 60), title: String(opts.title || '').slice(0, 40), running: true, taskId: opts.taskId || null, mode: 'focus', endsAt: Date.now() + Math.round(min * 60) * 1000, startedAt: Date.now(), pausedMs: 0, pausedAt: 0 };
    mini = false;
    build();
    clearInterval(timer); timer = setInterval(tick, 1000);
    paint(); save();
    Sound.ensure();
  };

  const startBreak = (opts = {}) => {
    if (el) { U.toast('先结束当前计时，再休息', 'warn'); return; }
    const min = Math.min(30, Math.max(1, Number(opts.minutes) || 5));
    st = { total: Math.round(min * 60), left: Math.round(min * 60), title: '休息', running: true, taskId: null, mode: 'break', endsAt: Date.now() + Math.round(min * 60) * 1000, startedAt: Date.now(), pausedMs: 0, pausedAt: 0 };
    mini = false;
    build();
    clearInterval(timer); timer = setInterval(tick, 1000);
    paint(); save();
    U.toast(`休息 ${min} 分钟，起来走两步`, 'ok', 4000);
  };

  const toggle = () => {
    if (!el) return;
    if (st.running) {
      st.left = Math.max(0, Math.round((st.endsAt - Date.now()) / 1000));
      st.running = false;
      st.endsAt = 0;
      st.pausedAt = Date.now();
    } else {
      st.running = true;
      if (st.pausedAt) { st.pausedMs = (st.pausedMs || 0) + Math.max(0, Date.now() - st.pausedAt); st.pausedAt = 0; }
      st.endsAt = Date.now() + st.left * 1000;
    }
    clearInterval(timer);
    if (st.running) timer = setInterval(tick, 1000); else timer = null;
    paint(); save();
  };

  const stop = () => {
    const done = st.total - st.left;
    if (st.mode === 'break') {
      if (done < 10) { drop('休息还没开始，先不记'); return; }
      drop(`休息了 ${U.fmtDur(done / 60)}，回来吧`);
      return;
    }
    if (done < 60) { drop('太短了，不算一轮'); return; }
    drop(`这一轮专注了 ${U.fmtDur(done / 60)}，先记下`);
    try { DB.logFocus(done / 60, st.title || '', logOpts(done / 60)); } catch (_) { }
    /* 如果这一轮绑着任务，顺手把进度往前推 */
    bumpTask(done / 60);
  };

  const restore = () => {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { }
    if (!o || !o.total) return;
    if (o.running && o.endsAt > Date.now()) {
      const left = Math.round((o.endsAt - Date.now()) / 1000);
      st = { total: o.total, left, title: o.title, running: true, taskId: o.taskId, mode: o.mode === 'break' ? 'break' : 'focus', endsAt: o.endsAt, startedAt: o.startedAt || 0, pausedMs: o.pausedMs || 0, pausedAt: 0 };
      build(); timer = setInterval(tick, 1000); paint();
    } else if (o.running && o.endsAt && o.endsAt <= Date.now()) {
      /* 关着软件时这一轮已经到点：补记，不让工时凭空消失 */
      const endedAt = o.endsAt;
      st = { total: o.total, left: 0, title: o.title, running: false, taskId: o.taskId, mode: o.mode === 'break' ? 'break' : 'focus', endsAt: 0, startedAt: o.startedAt || (endedAt - o.total * 1000), pausedMs: o.pausedMs || 0, pausedAt: 0 };
      if (st.mode !== 'break') {
        try { DB.logFocus(st.total / 60, st.title || '', logOpts(st.total / 60, endedAt)); } catch (_) { }
        bumpTask(st.total / 60);
        U.toast('上次专注在关闭期间结束，已经补进时间台账', 'ok', 5000);
      }
      clear();
    } else if (!o.running && o.left > 0) {
      st = { total: o.total, left: o.left, title: o.title, running: false, taskId: o.taskId, mode: o.mode === 'break' ? 'break' : 'focus', endsAt: 0, startedAt: o.startedAt || 0, pausedMs: o.pausedMs || 0, pausedAt: Date.now() };
      build(); paint();
    } else { clear(); }
  };

  const init = () => { restore(); };

  return { init, start, startBreak, stop, toggle, resetPos, isOn: () => !!el, _state: () => st };
})();
