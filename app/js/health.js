/* ============ 数据体检 ============
   把数据里那些「以后会咬你」的问题提前说出来：逾期堆着、没设截止、估时偏乐观、
   重复录入、躺了很久没动。纯本地计算，不联网、不改任何数据。 */
const Health = (() => {
  const day = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
  const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
  // 真实用时：优先用 spent（分钟），没有就按番茄个数 × 单个番茄时长换算
  const pomoMin = state => Number(state && state.settings && state.settings.focusMin) || 25;
  const spentMin = (t, pm) => Number(t.spent) > 0 ? Number(t.spent) : Number(t.pomodoro || 0) * pm;

  function report(state, iso, opts) {
    const tasks = ((state && state.tasks) || []).slice();
    const items = [];
    const open = tasks.filter(t => t.status !== 'done');
    const pm = pomoMin(state);

    /* 1. 逾期堆着 */
    const overdue = open.filter(t => t.due && day(t.due, iso) < 0)
      .sort((a, b) => (a.due < b.due ? -1 : 1));
    if (overdue.length) {
      const o = overdue[0];
      items.push({
        level: overdue.length >= 5 ? 'warn' : 'info',
        text: `${overdue.length} 条任务已逾期，最老的是「${o.title}」（逾期 ${-day(o.due, iso)} 天）`,
        hint: '先把它们改期或拆小，比新加任务有用'
      });
    }

    /* 2. 没设截止 */
    const nodue = open.filter(t => !t.due);
    if (nodue.length >= 3) {
      items.push({
        level: 'info',
        text: `${nodue.length} 条任务没设截止日`,
        hint: '没有截止的任务不会被自动排进日历，容易一直躺着'
      });
    }

    /* 3. 估时偏乐观：已完成任务的真实用时 / 预计用时 */
    const done = tasks.filter(t => t.status === 'done' && spentMin(t, pm) > 0 && Number(t.est) > 0);
    if (done.length >= 3) {
      const ratio = done.reduce((a, t) => a + spentMin(t, pm) / Number(t.est), 0) / done.length;
      if (ratio >= 1.3) {
        items.push({
          level: 'warn',
          text: `估时普遍偏乐观：已完成任务的真实用时平均是预计的 ${ratio.toFixed(1)} 倍`,
          hint: '新建任务时把估时往上提 30%–50%，自动排期会准很多'
        });
      } else if (ratio <= 0.6) {
        items.push({
          level: 'info',
          text: `估时偏保守：真实用时平均只有预计的 ${ratio.toFixed(1)} 倍`,
          hint: '估时调低一点，一天能塞下更多事'
        });
      }
    }

    /* 4. 重复录入：同课程同名、且都没做完 */
    const seen = {};
    open.forEach(t => {
      const k = norm(t.course) + '|' + norm(t.title);
      if (!k.trim('|')) return;
      seen[k] = (seen[k] || 0) + 1;
    });
    const dup = Object.keys(seen).filter(k => seen[k] > 1);
    if (dup.length) {
      items.push({
        level: 'info',
        text: `有 ${dup.length} 组任务标题重复（同课程同名）`,
        hint: '可能是重复录入了，合并成一条会清爽不少'
      });
    }

    /* 5. 躺太久没动 */
    const staleDays = 30;
    const stale = open.filter(t => {
      const at = Number(t.updatedAt || t.created || 0);
      return at > 0 && (Date.now() - at) / 86400000 > staleDays;
    });
    if (stale.length >= 3) {
      items.push({
        level: 'info',
        text: `${stale.length} 条任务超过 ${staleDays} 天没动过`,
        hint: '要么排进这周，要么直接删掉——留着只会让清单变长'
      });
    }

    /* 6. 标着进行中但没有专注记录 */
    const fakeDoing = open.filter(t => t.status === 'doing' && spentMin(t, pm) <= 0);
    if (fakeDoing.length >= 2) {
      items.push({
        level: 'info',
        text: `${fakeDoing.length} 条任务标着「进行中」，但没有专注记录`,
        hint: '可能是拖到看板中间忘了挪回来'
      });
    }

    /* 8. 任务上记着附件，但这台电脑的存储里已经没有文件了（换电脑、清过浏览器数据） */
    if (opts && Array.isArray(opts.have)) {
      const have = new Set(opts.have);
      let missTasks = 0, missFiles = 0;
      ((state && state.tasks) || []).forEach(t => {
        const miss = (t.attachments || []).filter(a => a && a.id && !have.has(a.id));
        if (miss.length) { missTasks++; missFiles += miss.length; }
      });
      if (missTasks) {
        items.push({
          level: 'warn',
          text: `${missTasks} 条任务挂着 ${missFiles} 个已经不在本机的附件`,
          hint: '换过电脑或清过浏览器存储会出现；重新挂一份，或者点开任务把空壳附件删掉'
        });
      }
    }

    /* 9. 数据体积 */
    let kb = 0;
    try { kb = Math.round(JSON.stringify(state || {}).length / 1024); } catch (_) { kb = 0; }
    return { iso, total: tasks.length, open: open.length, kb, items };
  }

  return { report };
})();