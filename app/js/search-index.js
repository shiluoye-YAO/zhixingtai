/* ============ 搜索索引 ============
   全局搜索（Ctrl+F）和命令面板（Ctrl+K）共用：按 DB.rev 缓存每条记录的小写检索文本，
   数据没变就直接复用，不再每次按键都遍历嵌套字段、重复 toLowerCase；
   查询时按类别命中到上限就停，几千条任务也不用扫完整张表。 */
const SearchIndex = (() => {
  let rev = -1;
  let cache = null;
  let buildCount = 0;

  const low = v => String(v == null ? '' : v).toLowerCase();
  const pack = parts => parts.map(low).join('\u0001');
  const tpl = (type) => {
    try { return (typeof DB !== 'undefined' && DB.templateList) ? (DB.templateList(type) || []) : []; }
    catch (_) { return []; }
  };

  const build = () => {
    const S = (typeof DB !== 'undefined' && DB.state) || {};
    const mk = (kind, arr, textOf) => (arr || [])
      .filter(x => x && typeof x === 'object')
      .map(x => ({ kind, id: x.id, item: x, text: textOf(x) }));
    const events = (S.events || []).filter(e => e && !e.auto);
    return {
      events: mk('events', events, e => pack([e.title, e.place, e.note])),
      tasks: mk('tasks', S.tasks, t => pack([
        t.title, t.course, t.desc,
        (t.steps || []).map(s => s && s.t).join(' '),
        (t.links || []).join(' ')
      ])),
      notes: mk('notes', S.notes, n => pack([n.title, n.content, n.body, (n.tags || []).join(' ')])),
      money: mk('money', S.money, m => pack([m.note, m.cat, m.amount])),
      habits: mk('habits', S.habits, h => pack([h.name])),
      ingestLog: mk('ingestLog', S.ingestLog, l => pack([l.files, l.summary])),
      notices: mk('notices', S.notices, n => pack([n.title, n.body])),
      focusLog: mk('focusLog', S.focusLog, f => pack([f.title])),
      tplTasks: mk('tplTasks', tpl('tasks'), t => pack([t.name, t.title, t.course])),
      tplEvents: mk('tplEvents', tpl('events'), t => pack([t.name, t.title, t.place])),
      countdowns: mk('countdowns', S.countdowns, c => pack([c.title, c.note]))
    };
  };

  const ensure = () => {
    const r = (typeof DB !== 'undefined' && typeof DB.rev === 'function') ? DB.rev() : 0;
    if (!cache || r !== rev) {
      cache = build();
      rev = r;
      buildCount++;
    }
    return cache;
  };

  /* limit：最多返回几条；0 表示不限（命令面板要先拿全再打分） */
  const query = (kind, kw, limit) => {
    const key = low(kw).trim();
    if (!key) return [];
    const list = (ensure()[kind]) || [];
    const cap = (limit == null || limit === 0) ? Infinity : Number(limit);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].text.indexOf(key) >= 0) {
        out.push(list[i].item);
        if (out.length >= cap) break;
      }
    }
    return out;
  };

  const stats = () => {
    ensure();
    const counts = {};
    Object.keys(cache).forEach(k => { counts[k] = cache[k].length; });
    return { builds: buildCount, rev, counts };
  };

  const reset = () => { rev = -1; cache = null; };

  return { ensure, query, stats, reset, builds: () => buildCount };
})();