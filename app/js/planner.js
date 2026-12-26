/* ============ 自动排期 · 自然语言解析 · 无模型兜底 ============ */
const Planner = (() => {

  /* ---------------- 时间区间工具 ---------------- */
  const merge = (list) => {
    const arr = list.filter(x => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const it of arr) {
      if (!out.length || it[0] > out[out.length - 1][1]) out.push([it[0], it[1]]);
      else out[out.length - 1][1] = Math.max(out[out.length - 1][1], it[1]);
    }
    return out;
  };

  const subtract = (base, busy) => {
    let segs = [base.slice()];
    for (const b of busy) {
      const next = [];
      for (const s of segs) {
        if (b[1] <= s[0] || b[0] >= s[1]) { next.push(s); continue; }
        if (b[0] > s[0]) next.push([s[0], b[0]]);
        if (b[1] < s[1]) next.push([b[1], s[1]]);
      }
      segs = next;
    }
    return segs.filter(s => s[1] - s[0] >= 10);
  };

  /* 某天所有空闲时段（分钟） */
  const freeSlots = (iso, s, start, end) => {
    s = s || DB.state.settings;
    const win = [[U.toMin(start || s.dayStart), U.toMin(end || s.dayEnd)]];
    const busy = DB.eventsOn(iso).map(x => [U.toMin(x.ev.start), U.toMin(x.ev.end)]).filter(x => x[0] != null && x[1] != null);
    // 档案里填的固定不可用时段（例如每周三下午实验课）
    const prof = DB.state.profile || {};
    const wd = U.weekday(iso);
    (prof.constraints || []).forEach(c => {
      if (Number(c.day) === wd && c.start && c.end) busy.push([U.toMin(c.start), U.toMin(c.end)]);
    });
    // 「我的档案 → 不喜欢」里明确写了「周末留半天」：周日午后留出来，不排任务
    const ar = avoidRules();
    if (ar.weekendRest && wd === ar.restDay) busy.push([ar.restStart, ar.restEnd]);
    (ar.offWindows || []).forEach(w => {
      if (!w.days || w.days.indexOf(wd) >= 0) busy.push([w.start, w.end]);
    });
    // 默认给饭点留出整段时间，别把午饭排掉（可在自动排期页关掉）
    if (s.mealOn !== false) {
      /* 饭点时间可以在「自动排期 → 排期规则」里改，默认午饭 11:40–12:40、晚饭 17:40–18:40 */
      const addMeal = (a, b, da, db) => {
        let x = U.toMin(a), y = U.toMin(b);
        if (x == null || !isFinite(x)) x = U.toMin(da);
        if (y == null || !isFinite(y)) y = U.toMin(db);
        if (y <= x) y = x + 60;
        x = Math.min(1439, Math.max(0, x));
        y = Math.min(1439, Math.max(0, y));
        if (y <= x) return;
        busy.push([x, y]);
      };
      addMeal(s.mealStart, s.mealEnd, '11:40', '12:40');
      addMeal(s.dinnerStart, s.dinnerEnd, '17:40', '18:40');
    }
    return subtract(win[0], merge(busy));
  };

  /* 任务偏好时段：只影响挑空档的先后，排不下时仍会退到别的时间 */
  const PREF = { morning: [5 * 60, 12 * 60], afternoon: [12 * 60, 18 * 60], evening: [18 * 60, 24 * 60] };

  /* ---------------- 自动排期 ---------------- */
  const generatePlan = (opts = {}) => {
    const s = Object.assign({}, DB.state.settings, opts.settings || {});
    const horizon = Math.max(1, Math.min(60, Number(opts.horizon || s.planHorizon) || 14));
    const buffer = Math.min(2, Math.max(1, Number(s.buffer) || 1));
    /* 可选：拿「完成且真计过时」的任务，自动学习自己的估时偏差；
       样本少于 2 个或偏差过大时不动，仍用你填的固定倍率。 */
    const learnedBuffer = (() => {
      if (!s.autoCalib) return 0;
      const done = DB.state.tasks.filter(t => t.status === 'done' && Number(t.spent) >= 5 && Number(t.est) >= 10);
      if (done.length < 2) return 0;
      const est = done.reduce((sum, t) => sum + Number(t.est), 0);
      const spent = done.reduce((sum, t) => sum + Number(t.spent), 0);
      if (!est) return 0;
      const r = spent / est;
      return r >= 0.8 && r <= 2 ? Math.round(r * 10) / 10 : 0;
    })();
    const effBuffer = learnedBuffer || buffer;
    const baseDailyMax = Math.min(960, Math.max(30, Number(s.dailyStudyMax) || 240));
    const weekendMax = Math.min(960, Math.max(30, Number(s.weekendMax) || baseDailyMax));
    const maxChunk = Math.min(240, Math.max(15, Number(s.maxChunk) || 60));
    const minChunk = Math.min(maxChunk, Math.max(5, Number(s.minChunk) || 25));
    const stepPlan = s.stepPlan !== false;
    const brkRaw = Number(s.breakMin);
    const brk = Number.isFinite(brkRaw) ? Math.min(60, Math.max(0, brkRaw)) : 10;
    const from = U.todayISO();

    // 待排任务：未完成，按截止时间 + 优先级
    const tasks = DB.state.tasks
      .filter(t => t.status !== 'done' && Number(t.est) > 0)
      .map(t => {
        const est = Math.max(0, Number(t.est) || 0);
        const spent = Math.max(0, Number(t.spent) || 0);
        const left = Math.max(0, est - spent);
        const allSteps = stepPlan ? (t.steps || []).filter(x => x && String(x.t || '').trim()) : [];
        const openSteps = allSteps.filter(x => !x.done).map(x => String(x.t).trim().slice(0, 20));
        /* 已经勾掉的步骤按比例从剩余时长里扣掉，避免只排剩下的步骤却仍按总时长铺 */
        const stepLeft = allSteps.length >= 2 && openSteps.length ? left * openSteps.length / allSteps.length : left;
        const useSteps = openSteps.length >= 2 && stepLeft / openSteps.length >= 15;
        return { t, remain: Math.round(stepLeft * effBuffer), steps: useSteps ? openSteps : [], overdue: !!(t.due && t.due < from), softDue: !!(t.due && t.due === from) };
      })
      .filter(x => x.remain > 0)
      .sort((a, b) => {
        const da = (a.t.due || '9999-12-31') + ' ' + (a.t.dueTime || '23:59');
        const db = (b.t.due || '9999-12-31') + ' ' + (b.t.dueTime || '23:59');
        if (da !== db) return da < db ? -1 : 1;
        return (a.t.priority ?? 1) - (b.t.priority ?? 1);
      });

    const items = [];
    const unscheduled = [];
    const usedByDay = {};
    const rules = avoidRules();

    for (let d = 0; d < horizon; d++) {
      const iso = U.addDays(from, d);
      if ((s.busyDays || []).indexOf(iso) >= 0) continue;
      const wd = U.weekday(iso);
      const isWeekend = wd === 0 || wd === 6;
      if (isWeekend && !s.weekendStudy) continue;
      const dayMax = isWeekend ? weekendMax : baseDailyMax;
      const dayStart = isWeekend ? (s.weekendStart || s.dayStart) : s.dayStart;
      const dayEnd = isWeekend ? (s.weekendEnd || s.dayEnd) : s.dayEnd;

      // 当天已投入的安排时间
      let used = DB.eventsOn(iso).filter(x => x.ev.type === '安排').reduce((sum, x) => sum + Math.max(0, U.toMin(x.ev.end) - U.toMin(x.ev.start)), 0);
      usedByDay[iso] = used;
      let cap = dayMax - used;
      if (cap < 10) continue;

      let slots = freeSlots(iso, s, dayStart, dayEnd);
      if (iso === U.todayISO()) {
        const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
        slots = slots.map(([a, b]) => [Math.max(a, nowMin + 10), b]).filter(([a, b]) => b - a >= 10);
      }
      if (!slots.length) continue;

      // 同一天里的「连续学习」计时：遇到 30 分钟以上的空档就清零
      let continuous = 0, lastEnd = null;

      /* 高效时段优先：难的活先占自己最清醒的那几个小时 */
      if (s.peakOn && s.peakStart && s.peakEnd) {
        const ps = U.toMin(s.peakStart), pe = U.toMin(s.peakEnd);
        if (pe > ps) {
          slots = slots.slice().sort((a, b) => {
            const oa = (a[0] < pe && a[1] > ps) ? 0 : 1;
            const ob = (b[0] < pe && b[1] > ps) ? 0 : 1;
            return oa - ob;
          });
        }
      }

      for (const task of tasks) {
        if (task.remain <= 0) continue;
        let stepIdx = 0;
        let stepLeft = task.steps.length ? Math.max(5, Math.round((task.remain / task.steps.length) / 5) * 5) : Infinity;
        const nextStepLeft = () => {
          const left = task.steps.length - stepIdx;
          if (left <= 0) return Infinity;
          return Math.max(5, Math.round((task.remain / left) / 5) * 5);
        };
        if (task.t.after) {
          const pre = DB.state.tasks.find(x => x.id === task.t.after);
          if (pre && pre.status !== 'done') continue; // 前置任务还没完成，先不排
        }
        /* 逾期任务不要直接放弃：从今天起继续找空档补，直到补完；不逾期的任务过了截止日才停 */
        if (task.t.due && iso > task.t.due && !task.overdue && !task.softDue) continue;
        if (task.t.start && iso < task.t.start) continue; // 还没到最早开始日
        if (cap < 10) break;

        // 截止当天如果写了具体时刻，排的块必须在那之前结束
        const dueMin = (task.t.due === iso && task.t.dueTime) ? U.toMin(task.t.dueTime) : null;
        const hardEnd = dueMin == null ? Infinity : dueMin;
        const pref = PREF[task.t.prefer];
        let daySlots = slots;
        if (pref) {
          const hit = (s) => s[1] > pref[0] && s[0] < pref[1];
          // 必须在原数组上排序：下面会把已排掉的开始时间就地往后推，
          // 如果这里 slice 一份副本，其他任务仍会从旧起点开始，造成重叠。
          slots.sort((a, b) => {
            const oa = hit(a) ? 0 : 1, ob = hit(b) ? 0 : 1;
            if (oa !== ob) return oa - ob;
            return a[0] - b[0];
          });
          daySlots = slots;
        }

        for (let i = 0; i < daySlots.length && task.remain > 0 && cap >= 10; i++) {
          // 注意：daySlots 和 slots 里是同一个数组对象，就地改开始时间能防止同一天内抢块
          // 正常块不小于 minChunk；只剩最后一小截时允许它单独成块，避免 6 分钟尾数被丢掉
          while (task.remain > 0 && cap >= 10 && daySlots[i][0] < hardEnd) {
            /* 按步骤分完后常常只剩 1-4 分钟的取整尾巴，不值得再单独占一格 */
            if (task.steps.length && stepIdx >= task.steps.length && task.remain < 5) { task.remain = 0; break; }
            if (lastEnd != null && daySlots[i][0] >= lastEnd && daySlots[i][0] - lastEnd >= 30) {
              continuous = 0;
            }
            const step = task.steps.length ? task.steps[stepIdx] : '';
            const needBase = task.remain <= minChunk ? Math.max(10, task.remain) : minChunk;
            const need = step ? Math.min(needBase, stepLeft) : needBase;
            const room = Math.min(daySlots[i][1], hardEnd) - daySlots[i][0];
            if (room < Math.min(need, task.remain)) break;
            let dur = Math.min(maxChunk, task.remain, cap, room, stepLeft);
            if (rules.maxContinuous > 0) {
              const left = rules.maxContinuous - continuous;
              /* 这一格如果会把连续学习撑过上限，就先插 30 分钟长休息；
                 原本块间已有 brk 分钟，这里只需要再补 30 - brk。 */
              if (left < Math.min(need, task.remain)) {
                const extra = Math.max(0, 30 - brk);
                if (extra <= 0) continuous = 0;
                else {
                  daySlots[i][0] += extra;
                  continuous = 0;
                  lastEnd = null;
                  continue;
                }
              } else if (dur > left) {
                dur = left;
              }
            }
            if (dur < Math.min(need, task.remain)) break;
            const start = daySlots[i][0], end = start + dur;
            items.push({ taskId: task.t.id, title: task.t.title + (step ? ' · ' + step : '') + ((task.t.due && iso > task.t.due) ? '（逾期）' : ''), step, course: task.t.course, date: iso, start: U.toTime(start), end: U.toTime(end), minutes: dur });
            task.remain -= dur; cap -= dur; usedByDay[iso] += dur;
            if (step) {
              stepLeft -= dur;
              if (stepLeft <= 0) { stepIdx++; stepLeft = nextStepLeft(); }
            }
            continuous += dur;
            lastEnd = lastEnd == null ? end : Math.max(lastEnd, end);
            const forceBreak = rules.maxContinuous > 0 && continuous >= rules.maxContinuous;
            daySlots[i][0] = end + (forceBreak ? Math.max(brk, 30) : brk);
            if (forceBreak) continuous = 0;
          }
        }
      }
    }

    tasks.forEach(t => {
      if (t.remain <= 0) return;
      const pre = t.t.after ? DB.state.tasks.find(x => x.id === t.t.after) : null;
      if (pre && pre.status !== 'done') return; // 等前置任务，不算放不下
      unscheduled.push({ id: t.t.id, title: t.t.title, minutes: t.remain });
    });

    // 冲突检查
    const conflicts = [];
    items.forEach(it => {
      const dayEv = DB.eventsOn(it.date);
      dayEv.forEach(x => {
        if (U.overlap(U.toMin(it.start), U.toMin(it.end), U.toMin(x.ev.start), U.toMin(x.ev.end))) {
          conflicts.push({ date: it.date, title: it.title, with: x.ev.title });
        }
      });
    });

    const totalMin = items.reduce((s2, x) => s2 + x.minutes, 0);
    return { items, unscheduled, conflicts, totalMin, createdAt: Date.now(), from, horizon };
  };

  const applyPlan = (plan) => {
    let n = 0;
    plan.items.forEach(it => {
      DB.addEvent({
        title: `安排 · ${it.title}`,
        date: it.date, start: it.start, end: it.end,
        type: '安排', place: '', note: it.course ? `课程：${it.course}` : ''
      });
      n++;
    });
    DB.savePlan({ id: U.uid('pl'), createdAt: Date.now(), items: plan.items, applied: true });
    return n;
  };

  /* ---------------- 自然语言快速记录 ---------------- */
  const WEEK = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

  /* 中文数字 → 阿拉伯数字（只用在时间/时长上，避免误伤标题） */
  const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const cn2num = (s) => {
    if (/^\d+$/.test(s)) return Number(s);
    if (s === '十') return 10;
    let m = s.match(/^十([一二三四五六七八九])$/);
    if (m) return 10 + CN[m[1]];
    m = s.match(/^([一二三四五六七八九])十([一二三四五六七八九])?$/);
    if (m) return CN[m[1]] * 10 + (m[2] ? CN[m[2]] : 0);
    if (s.length === 1 && CN[s] != null) return CN[s];
    return null;
  };
  const normalizeNum = (txt) => String(txt)
    .replace(/([零一二两三四五六七八九十]{1,3})\s*(?=点半|点钟|点|时)/g, (all, g) => {
      const n = cn2num(g); return n == null ? all : String(n);
    })
    .replace(/([零一二两三四五六七八九十]{1,3})\s*(?=(个)?(小时|分钟))/g, (all, g) => {
      const n = cn2num(g); return n == null ? all : String(n);
    })
    .replace(/(\d{1,2})\s*点\s*半/g, '$1:30')
    .replace(/(\d{1,2})\s*点\s*一刻/g, '$1:15');

  /* 把档案里的「不喜欢 / 尽量避免」翻译成保守的排期规则：
     只认明确写法，不猜测；认不出来就当作没填，避免误伤正常安排。 */
  const avoidRules = () => {
    const text = normalizeNum(String(((DB.state.profile || {}).avoid) || ''));
    const rules = { weekendRest: false, restDay: 0, restStart: 13 * 60, restEnd: 18 * 60, offWindows: [], maxContinuous: 0, notes: [] };
    if (!text) return rules;
    const hm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
    const addOff = (start, end, label, days) => {
      start = Math.max(0, Math.min(24 * 60, Math.round(start)));
      end = Math.max(0, Math.min(24 * 60, Math.round(end)));
      if (end <= start) return;
      const ds = Array.isArray(days) ? days.slice().sort((a, b) => a - b) : [];
      const key = ds.join(',');
      if (!rules.offWindows.some(w => w.start === start && w.end === end && String((w.days || []).join(',')) === key)) {
        const item = { start, end, label };
        if (ds.length) item.days = ds;
        rules.offWindows.push(item);
        rules.notes.push(label);
      }
    };

    const dayMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
    const dayInfo = (pre) => {
      const p = String(pre || '');
      if (/工作日/.test(p)) return { days: [1, 2, 3, 4, 5], label: '工作日' };
      if (/周末/.test(p)) return { days: [0, 6], label: '周末' };
      if (/^(?:周|星期|礼拜)/.test(p)) {
        const dc = (p.match(/([一二三四五六日天])$/) || [])[1];
        if (dc) return { days: [dayMap[dc]], label: '周' + dc };
      }
      return { days: null, label: '每天' };
    };

    // 「周六全天不排 / 周日休息 / 周末不排」：整天留出来，优先级高于「留半天」
    const fullRe = /(每天|每日|天天|工作日|周末|周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])?\s*(?:全天|一整天|整日|整天|全天候|全部)\s*(?:都)?\s*(?:不排|别安排|不要安排|休息)/;
    const bareRestRe = /(工作日|周末|周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])\s*(?:都)?\s*(?:不排|别安排|不要安排|休息)(?!\s*(?:半天|一个下午|一下午|上午|下午|早上|晚上))/;
    const fm = text.match(fullRe);
    const bm = text.match(bareRestRe);
    let fullDay = false;
    if (fm || bm) {
      const di = dayInfo((fm || bm)[1] || '');
      if (di.days) {
        addOff(0, 24 * 60, `${di.label} 全天不排任务`, di.days);
        fullDay = true;
      }
    }

    // 「周三上午不排 / 工作日下午不排 / 周末晚上不排」：按半天留白
    const periodRe = /(每天|每日|天天|工作日|周末|周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])?\s*(上午|早上|早晨|清晨|下午|午后|晚上|夜里)\s*(?:都)?\s*(?:不排|别安排|不要安排|休息)/;
    const pm = text.match(periodRe);
    let periodRest = false;
    if (pm) {
      const di = dayInfo(pm[1] || '');
      const p = pm[2];
      let start = 12 * 60, end = 24 * 60;
      if (/上午|早上|早晨|清晨/.test(p)) { start = 0; end = 12 * 60; }
      else if (/晚上|夜里/.test(p)) { start = 18 * 60; end = 24 * 60; }
      addOff(start, end, `${di.label} ${hm(start)}–${hm(end)} 不排任务`, di.days);
      periodRest = true;
    }

    // 「周末至少留半天休息 / 周六下午留一个下午放空」
    const weekendRange = /(?:周末|周[六日天]|星期[六日天]|礼拜[六日天])[^。；;，,\n]{0,20}(?:到|至|~|～|—|-)[^。；;，,\n]{0,10}(?:不|别|不要|避免|不想|不排|不安排)/.test(text);
    if (!weekendRange && !fullDay && !periodRest
      && /(?:周末|周[六日天]|星期[六日天]|礼拜[六日天])/.test(text)
      && /(半天|一个下午|一下午|放空|休息|上午|早上|早晨|清晨|下午|午后)/.test(text)) {
      const dm = text.match(/(?:周|星期|礼拜)([六日天])/);
      const day = dm ? (dm[1] === '六' ? 6 : 0) : 0;
      const morning = /(?:周末|周[六日天]|星期[六日天]|礼拜[六日天])[^。；;\n]{0,8}(?:上午|早上|早晨|清晨)/.test(text)
        || /(?:上午|早上|早晨|清晨)[^。；;\n]{0,8}(?:周末|周[六日天]|星期[六日天]|礼拜[六日天])/.test(text);
      const start = morning ? 9 * 60 : 13 * 60;
      const end = morning ? 13 * 60 : 18 * 60;
      const label = dm ? (dm[1] === '六' ? '周六' : '周日') : '周日';
      rules.weekendRest = true;
      rules.restDay = day;
      rules.restStart = start;
      rules.restEnd = end;
      rules.notes.push(`${label} ${hm(start)}–${hm(end)} 留半天，不排任务`);
    }

    // 「连续学习不超过 2 小时 / 别连续超过两小时」
    const m = text.match(/连续[^。；;\n]{0,10}?(?:超过|多于|大于|超)\s*([一二两三四五六七八九十\d]+)\s*(?:个)?\s*小时/);
    if (m) {
      const n = cn2num(m[1]);
      if (n && n >= 1 && n <= 6) {
        rules.maxContinuous = n * 60;
        rules.notes.push(`连续学习不超过 ${n} 小时，到点自动留 30 分钟长休息`);
      }
    }

    // 「晚上 8 点后不排 / 22:30 之后别安排」
    const lm = text.match(/(?:晚上|夜里|傍晚|晚间)?\s*(\d{1,2})(?:[:：点时](\d{1,2}))?\s*(?:点)?\s*(?:以后|之后|后)\s*(?:不|别|不要|避免|不想|不排|不安排)/);
    if (lm) {
      let h = Number(lm[1]), mi = Number(lm[2] || 0);
      const night = /晚上|夜里|傍晚|晚间/.test(lm[0]);
      if (night && h < 12) h += 12;
      if (h >= 0 && h < 24 && mi >= 0 && mi < 60 && (night || h >= 13)) {
        const start = h * 60 + mi;
        addOff(start, 24 * 60, `${hm(start)} 后不排任务`);
      }
    }

    // 「早上 8 点前不排 / 上午 9 点之前别安排」
    const em = text.match(/(?:凌晨|早上|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?:[:：点时](\d{1,2}))?\s*(?:点)?\s*(?:以前|之前|前)\s*(?:不|别|不要|避免|不想|不排|不安排)/);
    if (em) {
      let h = Number(em[1]), mi = Number(em[2] || 0);
      const night = /晚上|夜里|傍晚|晚间/.test(text.slice(Math.max(0, em.index - 4), em.index + em[0].length));
      const pm = /下午|傍晚|晚上|夜里/.test(em[0]);
      if (pm && h < 12) h += 12;
      if (!night && h >= 0 && h < 24 && mi >= 0 && mi < 60) {
        const end = h * 60 + mi;
        addOff(0, end, `${hm(end)} 前不排任务`);
      }
    }

    // 「每天 12:00-13:00 不排 / 工作日 12 点到 1 点别安排 / 周六下午 2 点到 4 点不排」
    const rangeText = text
      .replace(/(?:周|星期|礼拜)一(?:到|至|~|～|—|-)(?:周|星期|礼拜)?五/g, '工作日')
      .replace(/(?:周|星期|礼拜)一(?:到|至|~|～|—|-)(?:周|星期|礼拜)?[日天]/g, '每天');
    const rangeRe = /(每天|每日|天天|工作日|周末|周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])?\s*(凌晨|早上|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?:[:：点时](\d{1,2}))?\s*(?:点)?\s*(?:到|至|~|～|—|-)\s*(凌晨|早上|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?:[:：点时](\d{1,2}))?\s*(?:点)?\s*(?:之间|这段时间|时段)?\s*(?:不|别|不要|避免|不想|不排|不安排)/;
    const rm = rangeText.match(rangeRe);
    if (rm) {
      const di = dayInfo(rm[1] || '');
      const days = di.days, dayLabel = di.label;
      const period = (p) => {
        if (!p) return '';
        if (/下午|傍晚|晚上|夜里/.test(p)) return 'pm';
        if (/中午/.test(p)) return 'noon';
        return 'am';
      };
      const toMin = (hh, mm, p, fallback) => {
        let h = Number(hh), m = Number(mm || 0);
        if (!isFinite(h) || h < 0 || h > 24) return null;
        if (h === 24 && m === 0) return 24 * 60;
        const pp = p || fallback;
        if (pp === 'pm' && h < 12) h += 12;
        if (pp === 'noon' && h < 11) h += 12;
        if (pp === 'am' && h === 12) h = 0;
        return h * 60 + m;
      };
      const p1 = period(rm[2]), p2 = period(rm[5]);
      let a = toMin(rm[3], rm[4], p1, p2 || p1);
      let b = toMin(rm[6], rm[7], p2, p1);
      if (a != null && b != null) {
        if (b === a) {
          a = null; /* 12:00-12:00 这种没有长度，忽略，别误封整天 */
        } else if (b < a) {
          if (b + 12 * 60 > a) b += 12 * 60;
          else {
            /* 23:00-7:00 这种跨零点：拆成两段 */
            addOff(a, 24 * 60, `${dayLabel} ${hm(a)}–次日 ${hm(b)} 不排任务`, days);
            addOff(0, b, `${dayLabel} 00:00–${hm(b)} 不排任务`, days);
            a = null;
          }
        }
        if (a != null) addOff(a, b, `${dayLabel} ${hm(a)}–${hm(b)} 不排任务`, days);
      }
    }

    return rules;
  };

  const parseQuick = (raw) => {
    let text = String(raw || '').trim();
    const out = { type: 'note', title: '', date: U.todayISO(), start: '', end: '', due: '', est: null, tags: [], raw: text };
    const validYMD = (y, m, d) => {
      const dt = new Date(y, m - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
    };
    let rest = normalizeNum(text);
    let hasDate = false, hasTime = false, timeHint = '';

    // 0. 每两周X / 每周X / 每天（必须先于「周X」「明天」判断）
    const dayChar = '([一二三四五六日天])';
    const biRe = new RegExp('每\\s*(?:两|2)\\s*(?:个)?\\s*(?:周|星期)\\s*(?:的)?\\s*(?:周|星期)?\\s*' + dayChar);
    const wkRe = new RegExp('每\\s*(?:个|一)?\\s*(?:周|星期)\\s*(?:的)?\\s*(?:周|星期)?\\s*' + dayChar);
    const nextWD = (ch) => {
      const target = WEEK[ch];
      if (target == null) return null;
      const cur = new Date().getDay();
      return U.addDays(U.todayISO(), (target - cur + 7) % 7);
    };
    let wm = rest.match(biRe);
    if (wm && nextWD(wm[1])) {
      out.date = nextWD(wm[1]);
      out.repeatBiweekly = true; hasDate = true;
      rest = rest.replace(wm[0], ' ');
    } else {
      wm = rest.match(wkRe);
      if (wm && nextWD(wm[1])) {
        out.date = nextWD(wm[1]);
        out.repeatWeekly = true; hasDate = true;
        rest = rest.replace(wm[0], ' ');
      } else {
        wm = null;
        const dm = rest.match(/每\s*(?:天|日|晚)/);
        if (dm) {
          out.repeatDaily = true; hasDate = true;
          rest = rest.replace(dm[0], ' ').replace(/^\s*上\s*/, ' ');
          if (/晚/.test(dm[0]) || /^\s*(晚|下午)/.test(rest)) timeHint = 'pm';
          rest = rest.replace(/^\s*(晚上|下午)\s*/, ' ');
        }
      }
    }

    // 1. 绝对日期 YYYY-MM-DD
    let m = rest.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m && validYMD(Number(m[1]), Number(m[2]), Number(m[3]))) {
      out.date = `${m[1]}-${U.pad2(m[2])}-${U.pad2(m[3])}`; hasDate = true;
      rest = rest.replace(m[0], ' ');
    }
    // 2. M月D日
    if (!hasDate) {
      m = rest.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
      if (m) {
        const y = new Date().getFullYear();
        let d = `${y}-${U.pad2(m[1])}-${U.pad2(m[2])}`;
        if (validYMD(y, Number(m[1]), Number(m[2]))) {
          if (U.diffDays(d, U.todayISO()) < -180) {
            d = `${y + 1}-${U.pad2(m[1])}-${U.pad2(m[2])}`;
          }
          if (validYMD(Number(d.slice(0, 4)), Number(m[1]), Number(m[2]))) {
            out.date = d; hasDate = true; rest = rest.replace(m[0], ' ');
          }
        }
      }
    }
    // 3. 今天/明天/后天
    if (!hasDate) {
      const rel = [['大后天', 3, ''], ['后天', 2, ''], ['明早', 1, 'am'], ['明晚', 1, 'pm'], ['明天', 1, ''], ['今晚', 0, 'pm'], ['今天', 0, ''], ['今日', 0, '']];
      for (const [w, n, h] of rel) {
        if (rest.includes(w)) {
          out.date = U.addDays(U.todayISO(), n); hasDate = true; timeHint = h;
          rest = rest.replace(w, ' '); break;
        }
      }
    }
    // 4. 周X / 下周X（含「周五前」这类截止说法）
    if (!hasDate) {
      m = rest.match(/(下周|本周|这周|周|星期)([一二三四五六日天])\s*(前|之前|以前)?/);
      if (m) {
        const target = WEEK[m[2]];
        const cur = new Date().getDay();
        let diff = (target - cur + 7) % 7;
        // 「本周X / 这周X」就是这一周的那一天，已经过了也照实落过去（会显示逾期）；
        // 「下周X」顺延到下一周；只说「周X」按最近的下一次算。
        if (m[1] === '本周' || m[1] === '这周') diff = target - cur;
        else if (m[1] === '下周' && diff === 0) diff = 7;
        out.date = U.addDays(U.todayISO(), diff); hasDate = true; rest = rest.replace(m[0], ' ');
      }
    }

    // 5. 时间段 15:00-16:00 / 15点到16点
    const parseHM = (h, mm, tail) => {
      let H = Number(h), M = Number(mm || 0);
      const t = String(tail || '');
      if ((t === 'pm' || /下午|晚上|傍晚/.test(t)) && H < 12) H += 12;
      if (/中午/.test(t) && H < 11) H += 12;
      return H * 60 + M;
    };
    m = rest.match(/(上午|下午|晚上|中午|傍晚)?\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2})?\s*[-~—–至到]\s*(上午|下午|晚上|中午|傍晚)?\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2})?/);
    if (m) {
      const s1 = parseHM(m[2], m[3], m[1] || timeHint), s2 = parseHM(m[5], m[6], m[4] || m[1] || timeHint);
      if (s2 > s1) {
        out.start = U.toTime(s1); out.end = U.toTime(Math.min(s2, s1 + 480)); hasTime = true;
        rest = rest.replace(m[0], ' ');
      }
    }
    // 6. 单个时间点 15:00 / 下午3点
    if (!hasTime) {
      m = rest.match(/(上午|下午|晚上|中午|傍晚)?\s*(\d{1,2})\s*[:：点]\s*(\d{1,2})?/);
      if (m) {
        const s1 = parseHM(m[2], m[3], m[1] || timeHint);
        out.start = U.toTime(s1); hasTime = true;
        rest = rest.replace(m[0], ' ');
      }
    }
    // 7. 时长
    m = rest.match(/(\d+(?:\.\d+)?)\s*(个)?\s*(小时|分钟|min|h|H|分)/);
    if (m) {
      const v = Number(m[1]);
      out.est = /小时|h|H/.test(m[3]) ? Math.round(v * 60) : Math.round(v);
      rest = rest.replace(m[0], ' ');
    }
    if (!hasTime && out.est && hasDate) {
      out.start = '09:00'; hasTime = false; // 只有日期和时长，按任务处理
    }
    if (out.start && !out.end) out.end = U.toTime(U.toMin(out.start) + (out.est || 60));

    // 8. 判断类型
    const isStudy = /复习|预习|背诵|背单词|作业|习题|刷题|论文|实验|课程|考试|上课|读|学|练/.test(text);
    if (hasTime && out.start && out.end) out.type = 'event';
    else if (hasDate && out.est) out.type = 'task';
    else if (/截止|ddl|DDL|前完成|之前完成|交/.test(text)) out.type = 'task';
    else if (isStudy) out.type = 'task';
    else out.type = 'note';

    if (out.repeatDaily && !hasTime) {
      out.start = timeHint === 'pm' ? '20:00' : '08:00';
      out.end = U.toTime(U.toMin(out.start) + 30);
      hasTime = true; out.type = 'event';
    }
    if (out.type === 'task') { out.due = hasDate ? out.date : ''; out.est = out.est || 60; }
    if (out.type === 'event' && !hasDate) out.date = U.todayISO();

    // 9. 标题：去掉已识别片段
    out.title = rest.replace(/[，,。;；:：\s]+/g, ' ').replace(/^[\s\-—·、]+|[\s\-—·、]+$/g, '').trim();
    out.title = out.title.replace(/^(前|之前|以前|截止|ddl[:：]?)\s*/i, '').replace(/\s*(截止|之前|以前|前)$/, '').trim();
    out.title = out.title.replace(/^(每天|每晚|每日|每)\s*/, '')
      .replace(/^(早上|上午|中午|下午|傍晚|晚上|夜里|凌晨)\s*/, '')
      .replace(/^(大约|大概|预计|约|差不多)\s*/, '')
      .replace(/\s*(大约|大概|预计|约|差不多|左右)$/, '').trim();
    if (!out.title) out.title = text;
    if (out.title.length > 46) out.title = out.title.slice(0, 46);
    if (out.repeatWeekly) out.repeat = { weekly: true, until: U.addDays(out.date, 180) };
    if (out.repeatBiweekly) out.repeat = { biweekly: true, until: U.addDays(out.date, 180) };
    if (out.repeatDaily) out.repeat = { daily: true, until: U.addDays(out.date, 180) };

    return out;
  };

  /* 一句话里塞了好几件事：按分句拆开分别解析 */
  const parseMulti = (raw) => {
    const t = String(raw || '').replace(/\r/g, '').trim();
    if (!t) return [];
    const parts = t.split(/[；;。\n]+|(?:，|,)?\s*(?:然后|接着|另外|还有)\s*/)
      .map(s => s.trim().replace(/^[，,、\s]+|[，,、\s]+$/g, ''))
      .filter(s => s.length >= 2);
    const list = parts.length ? parts : [t];
    return list.map(p => parseQuick(p));
  };

  const describe = (p) => {
    if (p.type === 'event') return `日程：${U.fmtCN(p.date)} ${p.start}-${p.end}`;
    if (p.type === 'task') return `任务：预计 ${U.fmtDur(p.est)}${p.due ? '，' + U.fmtCN(p.due) + ' 前完成' : ''}`;
    return `事项：记到注意事项里`;
  };

  /* ---------------- 无模型时的本地建议 ---------------- */
  const localAdvice = (iso) => {
    iso = iso || U.todayISO();
    const evs = DB.eventsOn(iso);
    const s = DB.state.settings;
    const slots = freeSlots(iso, s);
    const due = DB.state.tasks.filter(t => t.status !== 'done' && t.due && t.due <= iso);
    const notes = DB.state.notes.filter(n => !n.done && n.pinned).slice(0, 2);
    const lines = [];

    if (evs.length) {
      const nxt = evs.find(x => U.toMin(x.ev.start) >= new Date().getHours() * 60 + new Date().getMinutes());
      lines.push(`今天有 ${evs.length} 项日程，${nxt ? `下一个是 ${nxt.ev.start} 的「${nxt.ev.title}」` : '都已经开始了或结束了'}。`);
    } else {
      lines.push('今天日历是空的，适合集中推进一个大任务。');
    }

    if (due.length) {
      const t = due.sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1))[0];
      lines.push(`有 ${due.length} 个任务今天到期，建议先做「${t.title}」（预计 ${U.fmtDur(t.est)}），优先级最高。`);
    }

    if (slots.length) {
      const big = slots.slice().sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
      if (big && big[1] - big[0] >= 30) {
        lines.push(`今天最大的空闲段是 ${U.toTime(big[0])}–${U.toTime(big[1])}（${U.fmtDur(big[1] - big[0])}），系统会自动把任务填进这些空档。`);
      }
    }

    if (notes.length) lines.push(`别忘了置顶的注意事项：「${notes[0].title}」。`);

    lines.push('建议节奏：先做 1 个 45 分钟的高专注块，休息 10 分钟，再处理消息和杂事。');
    return lines.map((x, i) => `${i + 1}. ${x}`).join('\n');
  };

  /* ---------------- 本地排期摘要（模型不可用时用） ---------------- */
  /* 把当前自动排期整理成一段可读文字，供 AI 不可用时兜底 */
  const planSummaryText = () => {
    const t = U.todayISO();
    const evs = DB.autoEvents(t);
    if (!evs.length) return '现在还没有排进日程的自动安排。去「任务」页添加任务，系统会自动安排。';
    const byDate = {};
    evs.forEach(e => { (byDate[e.date] = byDate[e.date] || []).push(e); });
    return Object.keys(byDate).sort().slice(0, 10).map(d => {
      const list = byDate[d].sort((a, b) => a.start.localeCompare(b.start));
      return `${U.fmtCN(d)}\n` + list.map(e => `  ${e.start}-${e.end}  ${e.title}（${U.fmtDur(U.toMin(e.end) - U.toMin(e.start))}）`).join('\n');
    }).join('\n');
  };

  return { merge, subtract, freeSlots, generatePlan, applyPlan, parseQuick, parseMulti, describe, localAdvice, planSummaryText, avoidRules };
})();