/* ============ 排期引擎：任何改动都自动重排 ============ */
const Engine = (() => {
  let busy = false;
  let pending = null;
  let timer = null;
  let lastSig = '';
  let lastDay = '';

  const today = () => U.todayISO();

  /* 只把「影响排期的输入」纳入签名，避免自己写回的自动块反复触发 */
  const signature = () => JSON.stringify({
    s: DB.state.settings,
    c: (DB.state.profile && DB.state.profile.constraints) || [],
    t: DB.state.tasks.map(t => [t.id, t.title, t.est, t.due, t.dueTime, t.priority, t.status, Number(t.spent) || 0, t.start || '', t.after || '', t.prefer || '']),
    e: DB.state.events.filter(e => !e.auto).map(e => [e.id, e.date, e.start, e.end, e.type || '', e.repeat ? 1 : 0]),
    w: (DB.state.profile && DB.state.profile.avoid) || ''
  });

  const keyOf = e => `${e.auto.taskId}|${e.date}|${e.start}|${e.end}`;

  const replan = ({ manual = false, quiet = false } = {}) => {
    const s = DB.state.settings;
    if (!s.autoPlan && !manual) return null;
    if (busy) {
      /* 上一次还没算完就又改了数据：记下来，等它结束后再补一次，避免改动被吞掉 */
      pending = {
        manual: manual || !!pending && pending.manual,
        quiet: quiet && (!pending || pending.quiet)
      };
      return null;
    }
    busy = true;
    try {
      const day = today();
      const before = new Map(DB.autoEvents(day).map(e => [keyOf(e), e]));
      DB.purgeAutoEvents(day);

      const plan = Planner.generatePlan({ settings: s });

      /* 同一任务被切成多段时，标题后标出第几段，时间线上一眼能分清 */
      const seq = {};
      plan.items.forEach(it => {
        const k = (it.taskId || it.title) + '@' + it.date;
        seq[k] = seq[k] || { n: 0, total: 0 };
        seq[k].total++;
      });
      const doneSeq = {};

      plan.items.forEach(it => {
        const k = (it.taskId || it.title) + '@' + it.date;
        doneSeq[k] = (doneSeq[k] || 0) + 1;
        /* 段号只放进 auto 元数据，不再写进标题：界面上两段同名任务靠时间区分，
           标题保持干净，分享图需要时再读 auto.seg / auto.total。 */
        DB.addEventQuiet({
          title: it.title,
          date: it.date, start: it.start, end: it.end,
          type: '安排', place: '',
          note: it.course ? '课程：' + it.course : '',
          auto: {
            taskId: it.taskId, course: it.course, at: Date.now(),
            seg: doneSeq[k], total: seq[k].total,
            overdue: it.title.indexOf('（逾期）') >= 0
          }
        });
      });

      const after = new Map(DB.autoEvents(day).map(e => [keyOf(e), e]));
      let added = 0, removed = 0;
      after.forEach((v, k) => { if (!before.has(k)) added++; });
      before.forEach((v, k) => { if (!after.has(k)) removed++; });

      DB.state.planMeta = {
        at: Date.now(), blocks: plan.items.length, totalMin: plan.totalMin,
        added, removed, unscheduled: plan.unscheduled.length, conflicts: plan.conflicts.length
      };
      lastSig = signature();
      DB.commit();

      if (!quiet && (added + removed) && s.autoPlan) {
        U.toast(`已自动调整行程：新增 ${added} 段${removed ? '，移除 ' + removed + ' 段' : ''}`, 'ok');
        try { if (typeof App !== 'undefined' && App.render) App.render(); } catch (_) { }
      }
      return { added, removed, plan };
    } catch (e) {
      console.error('自动排期失败：', e);
      return null;
    } finally {
      busy = false;
      if (pending) {
        const p = pending;
        pending = null;
        setTimeout(() => { try { replan(p); } catch (_) { } }, 40);
      }
    }
  };

  const schedule = () => {
    if (!DB.state.settings.autoPlan) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (signature() === lastSig) return;
      /* 正在重排时不能直接丢掉这次变更，交给 replan 的 pending 队列补算一次 */
      if (busy) { replan({ quiet: false }); return; }
      replan({ quiet: false });
    }, 650);
  };

  const clearAuto = () => {
    const n = DB.purgeAutoEvents(today());
    DB.state.planMeta = null;
    lastSig = signature();
    DB.commit();
    return n;
  };

  /* 老版本的自动日程把「（第1/2段）」写进了标题；升级后清掉标题里的段号，
     段号转存到 auto 元数据，界面和通知都只显示干净标题。 */
  const migrateAutoTitles = () => {
    let changed = false;
    DB.state.events.forEach(e => {
      if (!e.auto || !e.title) return;
      const m = String(e.title).match(/（第(\d+)\/(\d+)段）/);
      if (!m) return;
      e.title = String(e.title).replace(/（第\d+\/\d+段）/g, '').trim() || '未命名';
      e.auto.seg = Number(m[1]);
      e.auto.total = Number(m[2]);
      e.auto.overdue = e.auto.overdue || String(e.title).indexOf('（逾期）') >= 0;
      changed = true;
    });
    if (changed) DB.commit();
  };

  const init = () => {
    migrateAutoTitles();
    lastDay = today();
    lastSig = signature();
    if (DB.state.settings.autoPlan) replan({ quiet: true });
    DB.onChange(schedule);
    // 跨天检查：每分钟看一次日期有没有变，新的一天自动重排
    setInterval(() => {
      const d = today();
      if (d !== lastDay) {
        lastDay = d;
        if (DB.state.settings.autoPlan) {
          replan({ quiet: true });
          if (typeof App !== 'undefined' && App.render) App.render();
        }
      }
    }, 60000);
  };

  /* 待排缺口：哪些任务在排期范围内还放不下 */
  const shortfall = () => {
    const s = DB.state.settings;
    const day = today();
    const horizonEnd = U.addDays(day, (s.planHorizon || 14) - 1);
    const auto = DB.autoEvents(day);
    const map = {};
    auto.forEach(e => { map[e.auto.taskId] = (map[e.auto.taskId] || 0) + (U.toMin(e.end) - U.toMin(e.start)); });
    return DB.state.tasks
      .filter(t => t.status !== 'done')
      .map(t => {
        const planned = map[t.id] || 0;
        const need = Math.max(0, (Number(t.est) || 0) - (Number(t.spent) || 0));
        return { task: t, planned, need, gap: Math.max(0, need - planned), inRange: !t.due || t.due <= horizonEnd };
      })
      .filter(x => {
        if (x.task.after) {
          const pre = DB.state.tasks.find(y => y.id === x.task.after);
          if (pre && pre.status !== 'done') return false; // 在等前置，不算放不下
        }
        return x.gap >= Math.max(10, (s.minChunk || 25) - 5) && x.inRange;
      })
      .sort((a, b) => (a.task.due || '9999') < (b.task.due || '9999') ? -1 : 1);
  };

  return { replan, schedule, clearAuto, init, shortfall, signature };
})();