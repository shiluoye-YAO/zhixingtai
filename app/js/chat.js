/* ============ 问问知行台：带当前日程上下文的 AI 对话 ============ */
const AIChat = (() => {
  const KEY = 'zxt_ai_chat_v1';
  const MAX = 30;
  let mask = null, panel = null, body = null, input = null, sendBtn = null, statusEl = null, footNote = null, fileInput = null, lastFile = null;
  let msgs = [];
  let busy = false;
  /* 正在流式回字时的临时回答：{ text }，出完就清空并落进 msgs */
  let live = null;
  let useContext = (() => { try { return localStorage.getItem('zxt_ai_ctx') !== '0'; } catch (_) { return true; } })();
  let agentMode = (() => { try { return localStorage.getItem('zxt_ai_agent') !== '0'; } catch (_) { return true; } })();

  const tokenCount = (usage) => {
    const u = usage || {};
    const t = Number(u.total_tokens || u.totalTokenCount ||
      ((Number(u.prompt_tokens) || Number(u.input_tokens) || 0) + (Number(u.completion_tokens) || Number(u.output_tokens) || 0)));
    return t > 0 ? t : 0;
  };

  const suggestOf = (text) => {
    const lines = String(text || '').split('\n').map(s => s.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(/(?:可(?:以)?在|在)底部[^：:\n]{0,20}[：:]\s*(.+)$/);
      if (m) return m[1].replace(/^[「"']+/, '').replace(/[」"'。]+$/, '').trim().slice(0, 160);
    }
    return '';
  };

  const parseScheduleScope = (scope, line, raw) => {
    const cn = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
    const num = (v) => /^\d+$/.test(v) ? Number(v) : (cn[v] ?? NaN);
    let sh = NaN, sm = 0, eh = NaN, em = 0, idx = -1, len = 0;
    const c = scope.match(/(\d{1,2})\s*[:：]\s*(\d{2})\s*[-–—~～至到]\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (c) {
      sh = Number(c[1]); sm = Number(c[2]); eh = Number(c[3]); em = Number(c[4]);
      idx = c.index; len = c[0].length;
    } else {
      const d = scope.match(/(上午|下午|晚上|中午)?\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*[点時时]\s*(半|\d{1,2})?\s*[-–—~～至到]\s*(上午|下午|晚上|中午)?\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*[点時时]\s*(半|\d{1,2})?/);
      if (d) {
        sh = num(d[2]); sm = d[3] === '半' ? 30 : (Number(d[3]) || 0);
        eh = num(d[5]); em = d[6] === '半' ? 30 : (Number(d[6]) || 0);
        const pm1 = /下午|晚上/.test(d[1] || '');
        const pm2 = /下午|晚上/.test(d[4] || '') || pm1;
        if (pm1 && sh >= 1 && sh < 12) sh += 12;
        if (pm2 && eh >= 1 && eh < 12) eh += 12;
        if (/中午/.test(d[1] || '') && sh >= 1 && sh < 11) sh += 12;
        if (/中午/.test(d[4] || '') && eh >= 1 && eh < 11) eh += 12;
        idx = d.index; len = d[0].length;
      }
    }
    if (!(sh >= 0 && sh < 24 && sm >= 0 && sm < 60 && eh >= 0 && eh < 24 && em >= 0 && em < 60)) return null;
    if (eh * 60 + em <= sh * 60 + sm) return null;
    let title = (scope.slice(0, idx) + ' ' + scope.slice(idx + len))
      .replace(/\*\*|__|`|#+/g, '')
      .replace(/^[\s\-*•·>]+|[\s。；;，,]+$/g, '')
      .replace(/^(?:我?建议|可以|不妨|那就|先|再|安排|把|于|在)\s*/, '')
      .replace(/(?:今天|明天|后天|大后天|本周|这周|下周)?\s*(?:周|星期)[一二三四五六日天]\s*/g, '')
      .replace(/(?:今天|明天|后天|大后天)\s*/g, '')
      .replace(/\d{4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}\s*/g, '')
      .replace(/\d{1,2}\s*月\s*\d{1,2}\s*[日号]?\s*/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (title.length > 30) title = title.slice(0, 30).replace(/[，,。；;、\s]+$/, '');
    let place = '';
    const pl = scope.match(/(?:在|去)\s*([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9·]{1,11}?)(?=写|做|看|读|复习|背|开|上|学|讨论|完成|考试|，|,|。|$)/)
      || scope.match(/(?:在|去)\s*((?:\d+|[一二三四五六七八九十]+)\s*[教楼馆室场厅])(?=写|做|看|读|复习|背|开|上|学|讨论|完成|考试|，|,|。|$)/);
    if (pl && !/[点分秒号月日]/.test(pl[1]) && !/^(?:这里|那儿|哪里|哪)/.test(pl[1])) {
      place = pl[1].replace(/\s+/g, '');
      title = title.replace(pl[0], '').replace(/^在\s*/, '').trim();
      if (title.startsWith(pl[1])) title = title.slice(pl[1].length).trim();
    }
    if (title.length < 2) title = 'AI 建议的安排';
    let date = '';
    try { date = (typeof Dock !== 'undefined' && Dock.parseRelDate) ? (Dock.parseRelDate(line) || Dock.parseRelDate(raw) || '') : ''; } catch (_) { date = ''; }
    return {
      date: date || (typeof U !== 'undefined' ? U.todayISO() : ''),
      start: `${U.pad2(sh)}:${U.pad2(sm)}`,
      end: `${U.pad2(eh)}:${U.pad2(em)}`,
      title,
      place,
      note: scope.slice(0, 300)
    };
  };

  const scheduleListOf = (text) => {
    const raw = String(text || '');
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const line of lines) {
      const segs = line.split(/[，,。；;]/).map(s => s.trim()).filter(Boolean);
      for (const scope of (segs.length ? segs : [line])) {
        if (!/[点:：]/.test(scope) || !/[-–—~～至到]/.test(scope)) continue;
        const s = parseScheduleScope(scope, line, raw);
        if (!s) continue;
        const key = `${s.date}|${s.start}|${s.end}|${s.title}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(s);
      }
    }
    return out;
  };

  const scheduleOf = (text) => scheduleListOf(text)[0] || null;

  /* 从回答里估一个时长：认 90 分钟 / 2 小时 / 一个半小时 / 两小时 / 四十五分钟 */
  const estMinutes = (raw) => {
    const t = String(raw || '');
    const clamp = (n) => Math.max(10, Math.min(480, Math.round(n) || 60));
    const m = t.match(/(\d+(?:\.\d+)?)\s*(小时|个小时|钟头|h|分钟|min)/i);
    if (m) return clamp(/^(小时|个小时|钟头|h)$/i.test(m[2]) ? Number(m[1]) * 60 : Number(m[1]));
    const CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const cnNum = (s) => {
      if (/^\d+$/.test(s)) return Number(s);
      if (s === '十') return 10;
      if (s.includes('十')) {
        const [a, b] = s.split('十');
        return (a ? (CN[a] || 0) : 1) * 10 + (b ? (CN[b] || 0) : 0);
      }
      return s.split('').reduce((n, c) => n * 10 + (CN[c] || 0), 0);
    };
    const half = t.match(/([零〇一二两三四五六七八九十]+)\s*个?\s*半\s*(?:个)?\s*(?:小时|钟头)/);
    if (half) return clamp(cnNum(half[1]) * 60 + 30);
    if (/半\s*个?\s*(?:小时|钟头)/.test(t)) return 30;
    const hour = t.match(/([零〇一二两三四五六七八九十]+)\s*个?\s*(?:小时|钟头)/);
    if (hour) return clamp(cnNum(hour[1]) * 60);
    const min = t.match(/([零〇一二两三四五六七八九十]+)\s*(?:分钟|分)/);
    if (min) return clamp(cnNum(min[1]));
    return 60;
  };

  const pickSchedule = (list) => new Promise(resolve => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const clash = (s) => {
      try { return DB.clashes({ date: s.date, start: s.start, end: s.end }).length > 0; } catch (_) { return false; }
    };
    const bad = list.filter(clash).length;
    const m = U.modal({
      title: `这条回答里有 ${list.length} 个时间段${bad ? `，其中 ${bad} 段和已有安排冲突` : ''}`,
      body: `<div class="sch-list">${list.map((s, i) => `<button type="button" class="sch-item${clash(s) ? ' sch-clash' : ''}" data-sch="${i}">
        <b>${U.esc(s.title)}</b>
        <span>${U.esc(s.date)} ${U.esc(s.start)}-${U.esc(s.end)}${s.place ? ' · ' + U.esc(s.place) : ''}${clash(s) ? ' · 和已有安排冲突' : ''}</span>
      </button>`).join('')}</div>`,
      footer: `<button type="button" class="btn" data-modal-close>取消</button><button type="button" class="btn btn-primary" data-sch-all${bad >= list.length ? ' disabled' : ''}>${bad >= list.length ? '都冲突，请逐段改时间' : bad ? `加入不冲突的 ${list.length - bad} 段` : '全部加入'}</button>`
    });
    m.el.addEventListener('click', e => {
      if (e.target.closest('[data-sch-all]')) { finish({ all: true }); m.close(); return; }
      const b = e.target.closest('[data-sch]');
      if (!b) { if (e.target.closest('[data-modal-close]') || e.target === m.el) finish(null); return; }
      finish(list[Number(b.dataset.sch)] || null);
      m.close();
    });
  });

  const load = () => {
    try {
      const raw = localStorage.getItem(KEY);
      const arr = JSON.parse(raw || '[]');
      if (!Array.isArray(arr)) return;
      msgs = arr.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-MAX).map(m => ({ role: m.role, content: String(m.content).slice(0, 8000), t: Number(m.t) || Date.now(), error: !!m.error, by: String(m.by || '').slice(0, 40), tk: Number(m.tk) || 0, ms: Number(m.ms) || 0, undo: !!m.undo }));
    } catch (_) { msgs = []; }
  };
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(msgs.filter(m => !m.error).slice(-MAX))); } catch (_) { }
  };

  const usable = () => {
    try { return (typeof LLM !== 'undefined' && LLM.route) ? LLM.route().length : 0; } catch (_) { return 0; }
  };

  const contextDigest = () => {
    const iso = U.todayISO();
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const L = [`今天：${U.fmtCN(iso)}`, `现在：${hhmm}`];
    const evLines = [];
    let todayEvents = [];
    let tomorrowEvents = [];
    for (let i = 0; i < 7; i++) {
      const d = U.addDays(iso, i);
      const map = new Map();
      try {
        (DB.eventsOn ? DB.eventsOn(d) : []).forEach(x => {
          const e = x && x.ev ? x.ev : x;
          if (e) map.set(e.id || (e.title + '|' + e.date + '|' + e.start), e);
        });
      } catch (_) { }
      const arr = [...map.values()].filter(e => e && e.start).sort((a, b) => U.toMin(a.start) - U.toMin(b.start));
      if (i === 0) todayEvents = arr;
      if (i === 1) tomorrowEvents = arr;
      if (arr.length) {
        evLines.push(`${U.WD[U.weekday(d)]} ${d.slice(5)}：` + arr.slice(0, 4)
          .map(e => `${e.start}-${e.end || ''} ${e.title || '未命名'}${e.auto ? '（自动排）' : ''}`).join('；'));
      }
    }
    L.push('未来 7 天安排：', evLines.join('\n') || '（空）');

    const tasks = (DB.state.tasks || []).filter(t => t && t.status !== 'done')
      .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')) || (a.priority ?? 1) - (b.priority ?? 1))
      .slice(0, 12);
    L.push('未完成任务：', tasks.map(t => `${t.title || '未命名'}${t.due ? '（' + t.due + ' 截止' + (t.dueTime ? ' ' + t.dueTime : '') + '）' : ''}${t.est ? ' 约' + U.fmtDur(Number(t.est)) : ''}${t.course ? ' · ' + t.course : ''}`).join('；') || '（空）');

    try {
      const weekStart = U.addDays(iso, -6);
      const allTasks = DB.state.tasks || [];
      const done7 = allTasks.filter(t => t && t.status === 'done' && String(t.doneAt || '').slice(0, 10) >= weekStart);
      const overdue = allTasks.filter(t => t && t.status !== 'done' && t.due && t.due < iso).length;
      const focus7 = (DB.state.focusLog || []).filter(f => f && String(f.date || '').slice(0, 10) >= weekStart)
        .reduce((a, f) => a + (Number(f.min) || 0), 0);
      const todayDone = done7.filter(t => String(t.doneAt || '').slice(0, 10) === iso).length;
      L.push(`最近 7 天：完成 ${done7.length} 个任务（今天 ${todayDone} 个），专注 ${U.fmtDur(Math.round(focus7))}，当前逾期 ${overdue} 个`);
    } catch (_) { }

    const p = DB.state.profile || {};
    const pf = [p.role, p.goal, p.wake ? '起床 ' + p.wake : '', p.sleep ? '睡觉 ' + p.sleep : '', p.energy, p.avoid].filter(Boolean);
    if (pf.length) L.push('用户档案：' + pf.join('；'));

    const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    const wake = U.toMin(p.wake || '07:00');
    const sleep = Math.max(wake + 60, U.toMin(p.sleep || '23:00'));
    const freeGaps = (events, from) => {
      let cursor = Math.max(from, wake);
      const gaps = [];
      events.forEach(e => {
        const s = U.toMin(e.start);
        if (!isFinite(s)) return;
        const en = Math.min(sleep, Math.max(s + 30, U.toMin(e.end || '') || s + 60));
        if (en <= cursor) return;
        if (s > cursor && s - cursor >= 30) gaps.push([cursor, Math.min(s, sleep)]);
        cursor = Math.max(cursor, en);
      });
      if (cursor < sleep && sleep - cursor >= 30) gaps.push([cursor, sleep]);
      return gaps;
    };
    const gapText = (gaps) => gaps.length
      ? gaps.slice(0, 3).map(g => `${clock(g[0])}-${clock(g[1])}`).join('、')
      : '没有 30 分钟以上的整块';
    L.push('今天剩余空档：' + gapText(freeGaps(todayEvents, now.getHours() * 60 + now.getMinutes())));
    L.push('明天剩余空档：' + gapText(freeGaps(tomorrowEvents, wake)));

    try {
      const cd = (DB.countdownList ? DB.countdownList() : []).slice(0, 3);
      if (cd.length) L.push('临近倒数日：' + cd.map(x => `${x.title || x.name || '倒数日'} ${x.date || ''}`).join('；'));
    } catch (_) { }
    return L.join('\n').slice(0, 3000);
  };

  const systemPrompt = () => {
    const base = [
      '你是「知行台」桌面软件里的日程助理。用户可能问接下来做什么、这周忙不忙、怎么安排、某件事要花多久。',
      '规则：',
      '1. 先用一句话给结论，再给最多 3 条能马上执行的建议；不要长篇大论。',
      '2. 只使用下面摘要里的真实信息，不要编造不存在的日程、任务或日期；没有数据就直说。',
      '3. 不要声称或暗示你能直接修改日程，也不要问「要不要我帮你改」。需要改时，直接给用户在底部「说一句」里可以照说的短句，例如「把英语任务顺延到今天」。',
      '4. 中文回答，控制在 260 字内；不要输出 Markdown 表格、代码块或 API Key。',
      '5. 如果用户只是闲聊，可以简短回应，但仍尽量把话题带回他真正要完成的事。',
      '6. 摘要里有「现在」，先判断时间：还没到的安排不要写成已开始，已经过了开始时间的才说已开始。',
      '7. 给具体时间时优先用「今天 / 明天剩余空档」，不要和已有安排、睡觉时间重叠；空档不够就直说。',
      '8. 「今天 / 明天剩余空档」已经排除了日程，不要再说这些空档里已有安排；发现冲突就直接建议挪到空档。',
      '9. 被问到「复盘 / 这周怎么样」时，先引用「最近 7 天」的完成数、专注时长和逾期数，再给最多 3 条调整建议，不要编造数字。'
    ];
    if (useContext) base.push('', '【用户当前数据摘要】', contextDigest());
    return base.join('\n');
  };

  const agentSystemPrompt = () => {
    const schema = (typeof Dock !== 'undefined' && Dock.SYS) ? Dock.SYS : '';
    return [
      schema,
      '',
      '【全权执行模式】',
      '你现在拥有知行台应用内的最高权限，可以直接执行日程、任务、事项、倒数日、记账、习惯、专注、排期规则、档案和页面跳转等操作。',
      '用户让你做任何应用内的事，直接输出 actions，不要反问、不要要求确认、不要说「我可以帮你」。',
      '一次最多 8 个 action；只做用户明确要求或完成这件事明显必要的事，不要顺手改无关数据。',
      'reply 用一句话说明结果或结论；如果用户只是提问，actions 给空数组，reply 直接回答。',
      '所有日期用 YYYY-MM-DD，时间用 24 小时制 HH:MM；不确定的字段留空。',
      '删除、清空、改规则这类动作也可以直接做，但必须在 reply 里说清楚改了什么。',
      '（多轮）如果这件事分几步做更稳，或者要做的动作超过 8 条，这一轮先做前几步就行：系统把「已执行」结果发回来以后，你还能接着给下一轮的 actions，最多 3 轮。已经全部做完的那一轮，actions 给空数组、reply 写最终结果；没做完的不要把话说死。'
    ].join('\n');
  };

  const statusText = () => {
    const n = usable();
    if (!n) return '还没有可用模型';
    const sum = (() => { try { return LLM.summary(); } catch (_) { return null; } })();
    return `${n} 个模型可用${sum && sum.cooling ? ' · ' + sum.cooling + ' 冷却' : ''}${agentMode ? ' · 全权执行' : ' · 只问答'}${useContext ? ' · 读日程' : ''}`;
  };

  const ensure = () => {
    if (panel) return;
    mask = document.createElement('div');
    mask.className = 'ai-mask';
    mask.hidden = true;
    mask.addEventListener('click', close);

    panel = document.createElement('section');
    panel.className = 'ai-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '问问知行台');
    panel.innerHTML = `
      <div class="ai-head">
        <div class="ai-title">
          <span class="ai-logo" aria-hidden="true">知</span>
          <div><b>问问知行台</b><span id="aiStatus">${statusText()}</span></div>
        </div>
        <div class="ai-head-acts">
          <button type="button" class="ai-agent${agentMode ? ' on' : ''}" data-ai-agent title="${agentMode ? '当前是应用内最高权限：模型可以直接改日程、任务、记账等，所有改动可撤销' : '当前只问答，不执行操作'}">${agentMode ? '全权执行' : '只问答'}</button>
          <button type="button" class="ai-ctx${useContext ? ' on' : ''}" data-ai-ctx title="把当前日程和任务摘要一起发给模型；点一下可以关掉">${useContext ? '带日程' : '不带日程'}</button>
          <button type="button" class="ai-clear" data-ai-clear title="清空对话记录">清空</button>
          <button type="button" class="ai-x" data-ai-close aria-label="关闭">✕</button>
        </div>
      </div>
      <div class="ai-body" id="aiBody"></div>
      <div class="ai-foot">
        <div class="ai-tip">Enter 发送 · Shift+Enter 换行 · 文件/图片/视频可直接拖进来问</div>
        <div class="ai-quick" aria-label="常用问法">
          <button type="button" data-ai-quick="今天怎么排？先做什么？">今天怎么排</button>
          <button type="button" data-ai-quick="这周还有哪些没做完？按紧急程度排一下。">这周还差什么</button>
          <button type="button" data-ai-quick="明天几点有空？能塞下多长的任务？">明天几点有空</button>
          <button type="button" data-ai-quick="把刚才的回答拆成能直接做的小步骤。">拆成步骤</button>
          <button type="button" data-ai-recap>复盘这周</button>
        </div>
        <div class="ai-compose">
          <button type="button" class="ai-attach" data-ai-attach title="带一个文件、图片或视频问">📎</button>
          <textarea id="aiInput" rows="1" placeholder="比如：这周怎么安排？今天还剩什么？" aria-label="问 AI"></textarea>
          <button type="button" class="btn btn-primary" id="aiSend">发送</button>
        </div>
        <input type="file" id="aiFile" hidden>
        <div class="ai-foot-note" id="aiFootNote"></div>
      </div>`;
    document.body.append(mask, panel);

    body = panel.querySelector('#aiBody');
    input = panel.querySelector('#aiInput');
    sendBtn = panel.querySelector('#aiSend');
    statusEl = panel.querySelector('#aiStatus');
    footNote = panel.querySelector('#aiFootNote');
    fileInput = panel.querySelector('#aiFile');

    panel.querySelector('[data-ai-attach]').onclick = () => fileInput.click();
    panel.querySelectorAll('[data-ai-quick]').forEach(btn => {
      btn.onclick = () => {
        if (busy) return;
        input.value = btn.dataset.aiQuick || '';
        input.focus();
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) { }
        input.dispatchEvent(new Event('input'));
      };
    });
    const recapBtn = panel.querySelector('[data-ai-recap]');
    if (recapBtn) recapBtn.onclick = () => weeklyRecap();
    fileInput.onchange = () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (f) attachAsk(f);
    };
    input.addEventListener('paste', e => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.kind === 'file' && /^image\//i.test(it.type || '')) {
          const raw = it.getAsFile();
          if (!raw) continue;
          e.preventDefault();
          const ext = (raw.type || 'image/png').split('/')[1].replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '') || 'png';
          const f = new File([raw], '剪贴板截图.' + ext, { type: raw.type || 'image/png' });
          attachAsk(f);
          return;
        }
      }
    });

    panel.querySelector('[data-ai-close]').onclick = close;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && panel && panel.classList.contains('on') && !document.querySelector('.modal-mask')) {
        e.preventDefault(); e.stopPropagation(); close();
      }
    }, true);
    panel.querySelector('[data-ai-clear]').onclick = clear;
    panel.querySelector('[data-ai-ctx]').onclick = (e) => {
      useContext = !useContext;
      e.currentTarget.classList.toggle('on', useContext);
      e.currentTarget.textContent = useContext ? '带日程' : '不带日程';
      try { localStorage.setItem('zxt_ai_ctx', useContext ? '1' : '0'); } catch (_) { }
      if (statusEl) statusEl.textContent = statusText();
      U.toast(useContext ? '会带上当前日程和任务摘要' : '这次不发送日程数据', 'ok');
    };
    panel.querySelector('[data-ai-agent]').onclick = (e) => {
      agentMode = !agentMode;
      e.currentTarget.classList.toggle('on', agentMode);
      e.currentTarget.textContent = agentMode ? '全权执行' : '只问答';
      e.currentTarget.title = agentMode ? '当前是应用内最高权限：模型可以直接改日程、任务、记账等，所有改动可撤销' : '当前只问答，不执行操作';
      try { localStorage.setItem('zxt_ai_agent', agentMode ? '1' : '0'); } catch (_) { }
      if (statusEl) statusEl.textContent = statusText();
      U.toast(agentMode ? '已开全权执行：模型可以直接操作，改动可撤销' : '已切回只问答', 'ok');
    };
    sendBtn.onclick = () => send();
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(132, input.scrollHeight) + 'px';
    });
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    panel.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !document.querySelector('.modal-mask')) { e.preventDefault(); close(); }
    });
    body.addEventListener('click', e => {
      const q = e.target.closest('[data-ai-q]');
      if (q) { input.value = q.dataset.aiQ || ''; input.dispatchEvent(new Event('input')); send(); return; }
      const cp = e.target.closest('[data-ai-copy]');
      if (cp) {
        const i = Number(cp.dataset.aiCopy);
        const m = msgs[i];
        if (m) U.copyText(m.content).then(ok => U.toast(ok ? '回答已复制' : '复制没成功，可以手动选中', ok ? 'ok' : 'warn'));
        return;
      }
      const rt = e.target.closest('[data-ai-retry]');
      if (rt) { retry(Number(rt.dataset.aiRetry)); return; }
      const un = e.target.closest('[data-ai-undo]');
      if (un) {
        if (typeof Dock !== 'undefined' && Dock.undo) Dock.undo();
        const m = msgs[Number(un.dataset.aiUndo)];
        if (m) m.undo = false;
        save();
        render();
        return;
      }
      const ar = e.target.closest('[data-ai-askrecap]');
      if (ar) {
        if (!usable()) { U.toast('还没有可用模型，先去「模型」页接一个', 'warn'); return; }
        const m = msgs[Number(ar.dataset.aiAskrecap)];
        if (m) send(`这是我本周的本地统计：\n${m.content}\n请基于这些数字，用 3 条建议告诉我下周该怎么调整。`);
        return;
      }
      const sp = e.target.closest('[data-ai-speak]');
      if (sp) {
        const m = msgs[Number(sp.dataset.aiSpeak)];
        if (!m) return;
        if (typeof App === 'undefined' || !App.speakRaw) { U.toast('这台机器没有可用的系统朗读', 'warn'); return; }
        const st = App.speakRaw(m.content.slice(0, 2000));
        if (st === 'unsupported') U.toast('这台机器没有可用的系统朗读，先看文字版吧', 'warn');
        else if (st === 'stopped') U.toast('已停止朗读', 'ok');
        else U.toast('开始朗读这条回答，再点一次可以停', 'ok');
        return;
      }
      const evb = e.target.closest('[data-ai-event]');
      if (evb) {
        const m = msgs[Number(evb.dataset.aiEvent)];
        const list = m ? scheduleListOf(m.content) : [];
        if (!list.length) { U.toast('这条回答里没有找到完整的时间段', 'warn'); return; }
        if (typeof ViewCalendar === 'undefined' || !ViewCalendar.openForm) { U.toast('日程页这会儿打不开，先复制这条回答吧', 'warn'); return; }
        const open = (sc) => {
          if (!sc) return;
          close();
          setTimeout(() => ViewCalendar.openForm(null, sc.date, { title: sc.title, start: sc.start, end: sc.end, type: '安排', place: sc.place || '', note: sc.note || '' }), 40);
        };
        const addAll = () => {
          const before = DB.snapshot();
          let ok = 0, skip = 0;
          list.forEach(sc => {
            try {
              if (DB.clashes({ date: sc.date, start: sc.start, end: sc.end }).length) { skip++; return; }
              DB.addEvent({ title: sc.title, date: sc.date, start: sc.start, end: sc.end, type: '安排', place: sc.place || '', note: sc.note ? '来自 AI 回答：' + sc.note : '来自 AI 回答' });
              ok++;
            } catch (_) { skip++; }
          });
          close();
          try { App.render(); } catch (_) { }
          const msg = skip ? `已加入 ${ok} 段，${skip} 段和已有安排冲突没加` : `已加入 ${ok} 段日程`;
          if (ok && typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '日程');
          else U.toast(msg, skip ? 'warn' : 'ok');
        };
        if (list.length === 1) open(list[0]);
        else pickSchedule(list).then(p => { if (!p) return; if (p.all) addAll(); else open(p); });
        return;
      }
      const nt = e.target.closest('[data-ai-note]');
      if (nt) {
        const m = msgs[Number(nt.dataset.aiNote)];
        if (!m) return;
        const first = String(m.content || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean)[0] || 'AI 回答';
        const clause = first.split(/[，,。；;！!？?]/)[0].trim();
        const title = (clause.length >= 4 ? clause : first).replace(/[。；;，,]$/, '').slice(0, 42);
        try {
          if (DB.state.notes.some(x => x.content === m.content)) { U.toast('这条回答已经存进事项了', 'ok'); return; }
          DB.addNote({ title, content: m.content, tags: ['AI'], created: Date.now() });
          U.toast('已存进事项：' + title, 'ok');
        } catch (err) { U.toast('没存进去：' + (err.message || err), 'err'); }
        return;
      }
      const tk = e.target.closest('[data-ai-task]');
      if (tk) {
        const m = msgs[Number(tk.dataset.aiTask)];
        if (!m) return;
        const first = String(m.content || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean)[0] || 'AI 建议的任务';
        const clause = first.split(/[，,。；;！!？?]/)[0].trim();
        const title = (clause.length >= 4 ? clause : first)
          .replace(/^(?:[-*•·]|\d+[.)、]|[①-⑩]|第[一二三四五六七八九十\d]+步\s*[:：、.]?)\s*/, '')
          .replace(/[。；;，,]$/, '').slice(0, 60);
        if (typeof ViewStudy === 'undefined' || !ViewStudy.openForm) { U.toast('任务页这会儿打不开，先复制这条回答吧', 'warn'); return; }
        const raw = String(m.content || '');
        const est = estMinutes(raw);
        const dueWord = /(截止|提交|交作业|交论文|交报告|到期|deadline|due|之前|前完成|前\s*(?:交|提交|上传|完成))/i;
        let due = '';
        let dueCtx = '';
        if (dueWord.test(raw) && typeof Dock !== 'undefined' && Dock.parseRelDate) {
          const kw = raw.match(dueWord);
          dueCtx = raw.slice(Math.max(0, kw.index - 16), Math.min(raw.length, kw.index + kw[0].length + 8));
          const iso = dueCtx.match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
          const md = dueCtx.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
          if (iso) due = `${iso[1]}-${U.pad2(iso[2])}-${U.pad2(iso[3])}`;
          else if (md) {
            const y = Number(U.todayISO().slice(0, 4));
            due = `${y}-${U.pad2(md[1])}-${U.pad2(md[2])}`;
            if (due < U.todayISO()) due = `${y + 1}-${U.pad2(md[1])}-${U.pad2(md[2])}`;
          } else due = Dock.parseRelDate(dueCtx) || Dock.parseRelDate(raw) || '';
        }
        let dueTime = '';
        if (due) {
          const cn = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
          const colon = dueCtx.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
          const dian = dueCtx.match(/(上午|下午|晚上|中午)?\s*([零一二两三四五六七八九十\d]{1,2})\s*[点時时]\s*(半|\d{1,2})?/);
          let hh = -1, mm = 0;
          if (colon) { hh = Number(colon[1]); mm = Number(colon[2]); }
          else if (dian) {
            hh = /^\d+$/.test(dian[2]) ? Number(dian[2]) : (cn[dian[2]] ?? -1);
            mm = dian[3] === '半' ? 30 : (Number(dian[3]) || 0);
            if (/下午|晚上/.test(dian[1] || '') && hh >= 1 && hh < 12) hh += 12;
            if (/中午/.test(dian[1] || '') && hh >= 1 && hh < 11) hh += 12;
          }
          if (hh >= 0 && hh < 24 && mm >= 0 && mm < 60) dueTime = `${U.pad2(hh)}:${U.pad2(mm)}`;
        }
        let remindBefore = 0;
        if (dueTime) {
          const rm = raw.match(/提前\s*(\d+)\s*(分钟|小时|天|钟头)/);
          if (rm) remindBefore = Math.max(0, Math.round(Number(rm[1]) * (/小时|钟头/.test(rm[2]) ? 60 : /天/.test(rm[2]) ? 1440 : 1)));
          else if (/提前半(?:个)?小时/.test(raw)) remindBefore = 30;
          else if (/提前一(?:个)?小时/.test(raw)) remindBefore = 60;
          remindBefore = [0, 10, 15, 30, 60, 120, 1440].includes(remindBefore) ? remindBefore : 0;
        }
        const startM = raw.match(/(下周[一二三四五六日天]?|这周[一二三四五六日天]?|明天|后天)\s*(?:才|再)?\s*(?:开始|动手)/);
        let start = startM && typeof Dock !== 'undefined' && Dock.parseRelDate ? (Dock.parseRelDate(startM[1]) || '') : '';
        if (start && due && start > due) start = '';
        const courses = [...new Set(DB.state.tasks.map(x => x.course).filter(c => c && c !== '通用'))]
          .sort((a, b) => b.length - a.length);
        const course = courses.find(c => raw.includes(c)) || '';
        let priority = 1;
        if (/(重要|很急|急|尽快|优先|ddl|deadline)/i.test(raw)) priority = 0;
        else if (/(不急|有空|闲时|低优先)/.test(raw)) priority = 2;
        const pm = raw.match(/(?:尽量|最好|优先|安排|放到|用|在)\s*(上午|早上|早晨|下午|晚上|睡前)\s*(?:做|写|背|复习|看|安排|完成|优先)/);
        const prefer = pm ? (/晚上|睡前/.test(pm[1]) ? 'evening' : /下午/.test(pm[1]) ? 'afternoon' : 'morning') : '';
        const repeat = /每\s*两\s*(?:周|星期)/.test(raw) ? 'biweekly'
          : /每\s*个?\s*工作日/.test(raw) ? 'weekdays'
          : /每\s*天|每日/.test(raw) ? 'daily'
          : /每\s*(?:周|星期)/.test(raw) ? 'weekly'
          : /每\s*个?\s*月/.test(raw) ? 'monthly' : '';
        const stepMark = /^(?:[-*•·]|\d+[.)、]|[①-⑩]|[一二三四五六七八九十]+[、.]|第[一二三四五六七八九十\d]+步\s*[:：、.]?)\s*/;
        const steps = raw.split(/\r?\n/).slice(1)
          .map(x => x.trim())
          .filter(x => stepMark.test(x))
          .map(x => x.replace(stepMark, '').trim())
          .filter(x => x && !/^可在底部/.test(x))
          .slice(0, 6);
        close();
        setTimeout(() => ViewStudy.openForm(null, { title, desc: raw.slice(0, 2000), est, due, dueTime, remindBefore, start, course, priority, prefer, repeat, steps }), 40);
        return;
      }
      const cmd = e.target.closest('[data-ai-cmd]');
      if (cmd) {
        const m = msgs[Number(cmd.dataset.aiCmd)];
        const text = m ? suggestOf(m.content) : '';
        if (!text) return;
        close();
        setTimeout(() => {
          const di = document.getElementById('dockInput');
          if (di) {
            di.value = text;
            di.dispatchEvent(new Event('input', { bubbles: true }));
            di.focus();
            try { di.setSelectionRange(di.value.length, di.value.length); } catch (_) { }
          }
          U.toast('已填到底部，确认后按回车执行', 'ok');
        }, 220);
        return;
      }
      const imp = e.target.closest('[data-ai-import]');
      if (imp) {
        const f = lastFile;
        if (!f) return;
        close();
        setTimeout(() => {
          try {
            /* 从对话进导入时强制走预览：这里是要把刚看过的文件变成任务，先让人确认，
               不沿用「投喂后自动入库」的设置，避免点一下就直接写进日程。 */
            const prevAuto = DB.state.settings.autoIngest;
            DB.state.settings.autoIngest = false;
            Promise.resolve(Ingest.handleFiles([f])).finally(() => {
              DB.state.settings.autoIngest = prevAuto;
              DB.saveSoon();
            });
          } catch (err) { U.toast('打开导入失败：' + String(err.message || err).slice(0, 80), 'warn'); }
        }, 220);
        return;
      }
      const go = e.target.closest('[data-ai-go]');
      if (go) {
        close();
        const b = document.querySelector('[data-view="' + go.dataset.aiGo + '"]');
        if (b) b.click();
      }
    });

    panel.addEventListener('dragenter', e => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
    });
    panel.addEventListener('dragover', e => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      panel.classList.add('drag');
    });
    panel.addEventListener('dragleave', e => {
      e.stopPropagation();
      if (!panel.contains(e.relatedTarget)) panel.classList.remove('drag');
    });
    panel.addEventListener('drop', e => {
      if (!e.dataTransfer) return;
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      e.preventDefault();
      e.stopPropagation();
      panel.classList.remove('drag');
      if (f) attachAsk(f);
    });

    load();
    render();
  };

  const welcomeHtml = () => {
    const n = usable();
    const h = new Date().getHours();
    const hi = h < 5 ? '晚上好' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好';
    return `<div class="ai-welcome">
      <div class="ai-welcome-k">${hi}，我是知行台里的助理。</div>
      <p>${agentMode ? '我有应用内最高权限，可以直接改日程、任务、记账、习惯和专注；每次改动都能一键撤销。' : '我会先看你今天的安排、未来 7 天和还没做完的任务，再回答。当前只问答，不会动你的数据。'}</p>
      <div class="ai-chips">
        <button type="button" data-ai-q="我接下来该做什么？">接下来做什么</button>
        <button type="button" data-ai-q="这周会不会太满？帮我看看节奏。">这周忙不忙</button>
        <button type="button" data-ai-q="帮我把明天排得松一点，先做什么？">明天怎么排</button>
        <button type="button" data-ai-q="我有哪些任务快到期了？">快到期的事</button>
        <button type="button" data-ai-q="今天还有哪些空档？适合先做什么？">今天空档</button>
      </div>
      ${n ? '' : `<div class="ai-empty"><b>还没有可用模型</b><span>去「模型」页接入豆包、DeepSeek、通义等任意一个，再回来问。</span><button type="button" class="btn btn-sm" data-ai-go="model">去模型页</button></div>`}
    </div>`;
  };

  const render = () => {
    if (!body) return;
    if (!msgs.length) body.innerHTML = welcomeHtml();
    else {
      let lastAI = -1;
      for (let j = msgs.length - 1; j >= 0; j--) { if (msgs[j].role === 'assistant') { lastAI = j; break; } }
      body.innerHTML = msgs.map((m, i) => {
        const isUser = m.role === 'user';
        const meta = !isUser ? [m.by, m.tk ? m.tk + ' tokens' : ''].filter(Boolean).join(' · ') : '';
        const schs = isUser ? [] : scheduleListOf(m.content);
        const schBad = schs.reduce((n, s) => {
          try { return n + (DB.clashes({ date: s.date, start: s.start, end: s.end }).length ? 1 : 0); } catch (_) { return n; }
        }, 0);
        return `<div class="ai-msg ${isUser ? 'me' : 'ai'}${m.error ? ' err' : ''}">
          <div class="ai-av" aria-hidden="true">${isUser ? '我' : '知'}</div>
          <div class="ai-bubble">
            <div class="ai-text">${U.esc(m.content)}</div>
            ${meta ? `<div class="ai-meta">${U.esc(meta)}</div>` : ''}
            ${isUser ? '' : `<div class="ai-b-acts"><button type="button" data-ai-copy="${i}">复制</button>${!m.error ? `<button type="button" data-ai-note="${i}" title="把这条回答存到「事项」，回头还能翻">存成事项</button><button type="button" data-ai-task="${i}" title="把这条回答变成任务，先填好标题和要求，确认后再入库">存成任务</button>${schs.length ? `<button type="button" data-ai-event="${i}" title="这条回答里有 ${schs.length} 个时间段${schBad ? '，其中 ' + schBad + ' 段和已有安排冲突' : ''}，先选一个填进日程，确认后再保存">${schs.length > 1 ? '存成日程（' + schs.length + ' 段' + (schBad ? ' · ' + schBad + ' 冲突' : '') + '）' : (schBad ? '存成日程 · 有冲突' : '存成日程')}</button>` : ''}<button type="button" data-ai-speak="${i}" title="用系统语音读这条回答，再点一次停止">朗读</button>` : ''}${i === lastAI && !busy ? (m.by === '本地统计' ? `<button type="button" data-ai-askrecap="${i}" title="把这份本地统计交给模型，再听一版分析和建议">让 AI 分析</button>` : `<button type="button" data-ai-retry="${i}">重新回答</button>${m.undo ? `<button type="button" data-ai-undo="${i}" title="撤销这条回答带来的所有改动">撤销这次改动</button>` : ''}`) : ''}${i === lastAI && !busy && suggestOf(m.content) ? `<button type="button" data-ai-cmd="${i}" title="把这句建议填进底部指令条，确认后再按回车">填到底部</button>` : ''}${i === lastAI && !busy && lastFile ? `<button type="button" data-ai-import="${i}" title="把这份文件交给投喂，先预览日程或任务，确认后再入库">整理文件内容</button>` : ''}${m.error ? `<button type="button" data-ai-go="model">检查模型</button>` : ''}</div>`}
          </div>
        </div>`;
      }).join('');
      if (busy) body.insertAdjacentHTML('beforeend', live && live.text
        ? `<div class="ai-msg ai"><div class="ai-av" aria-hidden="true">知</div><div class="ai-bubble"><div class="ai-text ai-stream-text">${U.esc(live.text)}</div><div class="ai-meta">正在回答…</div></div></div>`
        : `<div class="ai-msg ai"><div class="ai-av" aria-hidden="true">知</div><div class="ai-bubble"><div class="ai-typing"><i></i><i></i><i></i></div></div></div>`);
    }
    statusEl.textContent = statusText();
    if (sendBtn) { sendBtn.disabled = busy || !usable(); sendBtn.textContent = busy ? '思考中' : '发送'; }
    if (input) input.disabled = busy;
    const attachBtn = panel && panel.querySelector('[data-ai-attach]');
    if (attachBtn) attachBtn.disabled = busy;
    body.scrollTop = body.scrollHeight;
  };

  const add = (role, content, error, meta = {}) => {
    msgs.push({
      role, content: String(content || '').slice(0, 8000), t: Date.now(), error: !!error,
      by: String(meta.by || '').slice(0, 40), tk: Number(meta.tk) || 0, ms: Number(meta.ms) || 0, undo: !!meta.undo
    });
    if (msgs.length > MAX) msgs = msgs.slice(-MAX);
    save();
    render();
  };

  /* 本地周复盘：不调用模型也能出结果，断网或没填 Key 时照样能用 */
  const weeklyRecap = () => {
    if (busy) return;
    const iso = U.todayISO();
    const start = U.addDays(iso, -((U.weekday(iso) + 6) % 7));
    const tasks = DB.state.tasks || [];
    const done = tasks.filter(t => t && t.status === 'done' && String(t.doneAt || '').slice(0, 10) >= start && String(t.doneAt || '').slice(0, 10) <= iso);
    const todayDone = done.filter(t => String(t.doneAt || '').slice(0, 10) === iso).length;
    const focus = (DB.state.focusLog || []).filter(f => f && String(f.date || '').slice(0, 10) >= start && String(f.date || '').slice(0, 10) <= iso)
      .reduce((a, f) => a + (Number(f.min) || 0), 0);
    const overdue = tasks.filter(t => t && t.status !== 'done' && t.due && t.due < iso)
      .sort((a, b) => String(a.due).localeCompare(String(b.due)));
    const soon = tasks.filter(t => t && t.status !== 'done' && t.due && t.due >= iso && t.due <= U.addDays(iso, 2));
    const lines = [
      `本周（${U.fmtShort(start)}–${U.fmtShort(iso)}）：完成 ${done.length} 个任务${todayDone ? `，今天 ${todayDone} 个` : ''}；专注 ${focus > 0 ? U.fmtDur(Math.round(focus)) : '0 分钟'}；当前逾期 ${overdue.length} 个。`
    ];
    if (overdue.length) {
      lines.push(`最该先补：${overdue.slice(0, 2).map(t => `「${String(t.title || '未命名').slice(0, 18)}」`).join('、')}${overdue.length > 2 ? ` 等 ${overdue.length} 个` : ''}。`);
    }
    if (soon.length) lines.push(`未来 3 天还有 ${soon.length} 个截止，最早是「${String(soon[0].title || '未命名').slice(0, 18)}」。`);
    const tips = [];
    if (overdue.length) tips.push('先挑逾期最久的一条，今天只做 25 分钟，把它从列表里消掉');
    else if (soon.length) tips.push('把最早截止的那件事拆成两步，今晚先做第一步');
    if (!focus) tips.push('本周还没有专注记录，点一次「开始 50 分钟」，或者直接说「专注 25 分钟」');
    else tips.push('保持现在的专注节奏，明天先做最重要的一件，再处理零碎消息');
    lines.push('建议：' + tips.slice(0, 2).map((x, i) => `${i + 1}. ${x}`).join('；') + '。');
    add('assistant', lines.join('\n'), false, { by: '本地统计' });
  };

  /* 全权执行：让模型输出 actions，应用内立刻执行；执行结果和回答一起回显。
     支持多轮：模型看过上一轮执行结果后还能接着给下一轮 actions，最多 3 轮；
     输出不是合法 JSON 时，自动用「只要 JSON」的提示再问一次。 */
  const AGENT_ROUNDS = 3;
  const agentCall = async (payload) => {
    const r = await LLM.call({
      system: agentSystemPrompt(),
      user: JSON.stringify(payload),
      json: true,
      temperature: 0.2,
      maxTokens: 1600,
      purpose: 'AI 全权执行'
    });
    const read = (txt) => {
      const o = U.parseJSONLoose(txt);
      return (o && (typeof o.reply === 'string' || Array.isArray(o.actions))) ? o : null;
    };
    let o = read(r.text);
    if (o) return { o, r };
    /* 不是合法 JSON：带上原话再问一次，要它只吐 JSON */
    const fix = await LLM.call({
      system: agentSystemPrompt(),
      user: JSON.stringify(Object.assign({}, payload, {
        上次输出不是合法JSON: String(r.text || '').slice(0, 600),
        要求: '只输出一个 JSON 对象 {"reply":"一句话","actions":[...]}，不要任何解释、不要 Markdown 代码块'
      })),
      json: true,
      temperature: 0,
      maxTokens: 1400,
      purpose: 'AI 全权执行·修复'
    });
    o = read(fix.text);
    return o ? { o, r: fix } : { o: null, r };
  };

  const callAgent = async (text, prior) => {
    const mkBase = () => ({
      指令: text,
      参考: (typeof Dock !== 'undefined' && Dock.contextPacket) ? Dock.contextPacket() : {},
      最近对话: (prior || []).slice(-6)
    });
    let payload = mkBase();
    const lines = [];
    const execAll = [];
    let undoable = false, by = '', tk = 0, ms = 0, raw = '', rounds = 0;

    for (let round = 1; round <= AGENT_ROUNDS; round++) {
      const { o, r } = await agentCall(payload);
      rounds = round;
      by = (r.provider && r.provider.name) || by;
      tk += tokenCount(r.usage);
      ms = (r.provider && r.provider.lastMs) || ms;
      if (!o) { raw = r.text || ''; break; }
      const reply = String(o.reply || '').trim();
      const acts = (Array.isArray(o.actions) ? o.actions : []).slice(0, 8);
      if (reply) lines.push(reply);
      if (!acts.length) break;

      let exec = { items: [], undoable: false };
      if (typeof Dock !== 'undefined' && Dock.execute) {
        try { exec = Dock.execute(acts); }
        catch (e) { exec = { items: [{ kind: 'warn', text: '执行失败：' + String(e.message || e).slice(0, 100) }], undoable: false }; }
      }
      execAll.push(...exec.items);
      if (exec.undoable) undoable = true;
      /* 全是 warn（没一条真正生效）就不再往下问了，免得模型在错的地方打转 */
      if (!exec.items.some(it => it && it.kind !== 'warn')) break;
      if (round === AGENT_ROUNDS) break;

      payload = Object.assign(mkBase(), {
        进度: '第 ' + round + ' 轮已执行完，下面是这一轮的结果。还有没做完的步骤就继续给 actions（最多 8 条）；已经全部做完就 actions 给空数组、reply 说最终结果。',
        上一轮回复: reply,
        已执行: exec.items.slice(0, 12).map(it => String((it && it.text) || '').slice(0, 180))
      });
    }

    if (!lines.length && raw) return { text: String(raw).slice(0, 4000), by, tk, ms };

    const out = [];
    out.push(lines.join('\n') || (execAll.length ? '已经按你说的做了。' : '收到。'));
    if (execAll.length) {
      out.push('', '已执行：');
      execAll.slice(0, 16).forEach(it => out.push('· ' + String((it && it.text) || '').slice(0, 180)));
    }
    if (rounds > 1) out.push('', '（分 ' + rounds + ' 轮完成）');
    return { text: out.join('\n'), undo: undoable, by, tk, ms };
  };

  const send = async (preset, opts = {}) => {
    ensure();
    if (busy) return;
    const text = String(preset != null ? preset : (input && input.value) || '').trim();
    if (!text) { if (input) input.focus(); return; }
    if (!usable()) {
      add('assistant', '现在还没有可用的模型。去「模型」页填一个 Key，或者先关掉这个面板，用底部「说一句」的本地规则也能记事、排期。', true);
      return;
    }
    lastFile = null;
    const prior = (opts.resend ? msgs.slice(0, -1) : msgs)
      .filter(m => !m.error && (m.role === 'user' || m.role === 'assistant')).slice(-8)
      .map(m => ({ role: m.role, content: m.content }));
    if (!opts.resend) add('user', text);
    if (input) { input.value = ''; input.style.height = 'auto'; }
    busy = true; live = null; render();

    /* 流式回答：把正在生成的半段文字直接写进最后那个气泡，不再整块重绘 */
    const paintLive = () => {
      if (!live || !body) return;
      let t = body.querySelector('.ai-stream-text');
      if (!t) {
        const typing = body.querySelector('.ai-typing');
        const holder = typing ? typing.closest('.ai-msg') : null;
        if (holder) holder.remove();
        body.insertAdjacentHTML('beforeend', `<div class="ai-msg ai"><div class="ai-av" aria-hidden="true">知</div><div class="ai-bubble"><div class="ai-text ai-stream-text"></div><div class="ai-meta">正在回答…</div></div></div>`);
        t = body.querySelector('.ai-stream-text');
      }
      if (t) t.textContent = live.text;
      if (sendBtn) sendBtn.textContent = '回答中';
      body.scrollTop = body.scrollHeight;
    };

    try {
      let res;
      if (agentMode && typeof Dock !== 'undefined' && Dock.execute) {
        res = await callAgent(text, prior);
      } else {
        res = await LLM.callStream({
          system: systemPrompt(),
          messages: prior,
          user: text,
          temperature: 0.55,
          maxTokens: 900,
          purpose: 'AI 对话'
        }, (d, full) => {
          live = { text: String(full != null ? full : ((live && live.text) || '') + String(d || '')) };
          paintLive();
        });
      }
      live = null;
      add('assistant', res.text || '模型没有返回内容，再说一次试试。', false, {
        by: (res.provider && res.provider.name) || res.by,
        tk: tokenCount(res.usage) || res.tk,
        ms: (res.provider && res.provider.lastMs) || res.ms,
        undo: !!res.undo
      });
    } catch (e) {
      live = null;
      const part = (e && e.partial) ? String(e.partial) : '';
      add('assistant', part
        ? (part + '\n\n（' + String(e.message || e).slice(0, 160) + '）')
        : ('这次没连上：' + String(e.message || e).slice(0, 220)), true);
    } finally {
      live = null; busy = false; render();
      if (input) { input.disabled = false; input.focus(); }
    }
  };

  const attachAsk = async (file) => {
    ensure();
    if (busy) { U.toast('先等这次回答完，再把文件丢进来', 'warn'); return; }
    if (!file) return;
    if (!usable()) {
      add('assistant', '现在还没有可用的模型。去「模型」页填一个 Key，再回来让我读文件。', true);
      return;
    }
    const q = String((input && input.value) || '').trim();
    if (input) { input.value = ''; input.style.height = 'auto'; }
    lastFile = file;
    add('user', '📎 ' + file.name + (q ? '：' + q : ''));
    busy = true; render();
    if (footNote) footNote.textContent = '正在读「' + file.name + '」…';
    try {
      if (typeof Ingest === 'undefined' || !Ingest._readOne) throw new Error('文件解析模块没有加载');
      const r = await Ingest._readOne(file, s => { if (footNote) footNote.textContent = '正在' + s + '…'; });
      const text = String(r.text || '').trim();
      const imgs = (r.images || []).slice(0, 3);
      if (!text && !imgs.length) throw new Error('这个文件里没读到文字或画面，换一个文件、或先转成 PDF / 图片再试');
      const isImage = /^(png|jpe?g|webp|bmp|gif|heic|heif)$/i.test(r.ext || '');
      const brief = `用户上传了文件「${file.name}」。${r.note ? '解析说明：' + r.note + '。' : ''}`;
      const askText = q || '请阅读这份资料，提炼重点，并告诉我接下来要做什么。';
      if (footNote) footNote.textContent = '文件读完了，正在想…';
      let res;
      if (imgs.length && (isImage || text.length < 30)) {
        if (footNote) footNote.textContent = '正在看图…';
        const prompt = `${brief}\n这份文件主要是图片，请直接看图。\n用户想问：${askText}\n只根据文件内容和上面提供的日程摘要回答；看不清就说看不清，不要编造。`;
        res = await LLM.callVision({ system: systemPrompt(), user: prompt, images: imgs, temperature: 0.35, maxTokens: 900, purpose: '文件问答' });
      } else {
        const prompt = `${brief}\n文件文字（可能很长，已截断）：\n${text.slice(0, 10000)}\n\n用户想问：${askText}\n只根据文件内容和上面提供的日程摘要回答；文件里没有的不要编造。`;
        const prior = msgs.slice(0, -1).filter(m => !m.error && (m.role === 'user' || m.role === 'assistant')).slice(-6).map(m => ({ role: m.role, content: m.content }));
        res = await LLM.call({ system: systemPrompt(), messages: prior, user: prompt, temperature: 0.4, maxTokens: 900, purpose: '文件问答' });
      }
      add('assistant', res.text || '模型没有返回内容，再说一次试试。', false, {
        by: res.provider && res.provider.name,
        tk: tokenCount(res.usage),
        ms: res.provider && res.provider.lastMs
      });
    } catch (e) {
      lastFile = null;
      add('assistant', '这个文件没读出来：' + String(e.message || e).slice(0, 220), true);
    } finally {
      if (footNote) footNote.textContent = '';
      busy = false; render();
      if (input) { input.disabled = false; input.focus(); }
    }
  };

  const retry = (i) => {
    if (busy || !msgs.length) return;
    let u = Math.min(Number(i) || 0, msgs.length - 1);
    while (u >= 0 && msgs[u].role !== 'user') u--;
    if (u < 0) return;
    const text = msgs[u].content;
    msgs = msgs.slice(0, u + 1);
    render();
    send(text, { resend: true });
  };

  const clear = async () => {
    if (!msgs.length) { U.toast('还没有对话', 'warn'); return; }
    if (!await U.confirmBox('清空这页对话', '只删对话记录，不动日程、任务和模型配置。', { okText: '清空', danger: true })) return;
    msgs = [];
    lastFile = null;
    try { localStorage.removeItem(KEY); } catch (_) { }
    render();
    U.toast('对话已清空', 'ok');
  };

  const open = () => {
    ensure();
    if (mask) mask.hidden = false;
    panel.hidden = false;
    requestAnimationFrame(() => panel.classList.add('on'));
    render();
    setTimeout(() => { try { input.focus(); } catch (_) { } }, 120);
  };

  const close = () => {
    if (!panel) return;
    panel.classList.remove('on');
    setTimeout(() => {
      if (panel && !panel.classList.contains('on')) { panel.hidden = true; if (mask) mask.hidden = true; }
    }, 180);
  };

  const ask = (text) => {
    const t = String(text || '').trim();
    open();
    if (t) send(t);
  };

  return { open, close, send, clear, ask, scheduleOf, scheduleListOf, estMinutes };
})();
