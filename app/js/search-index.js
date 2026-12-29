/* ============ 搜索索引 ============
   全局搜索（Ctrl+F）和命令面板（Ctrl+K）共用：按 DB.rev 缓存每条记录的小写检索文本和标题，
   数据没变就直接复用，不再每次按键都遍历嵌套字段、重复 toLowerCase；
   v5.91：多关键词（空格/逗号分隔，全部命中才返回）+ 字段权重排序（标题 > 正文，完全相等 > 开头 > 包含，
   完整短语命中额外加权）+ 子序列模糊兜底（只在一个词没有任何精确命中时参与，得分低）；
   扫描全量后按权重稳定排序再截断，几千条任务也在毫秒级。 */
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
  /* 子序列模糊匹配：词里的字按顺序出现即可（至少 2 个字符才启用，1 个字符等价于包含匹配）；不跨字段拼凑 */
  const fuzzy = (hay, term) => {
    if (!term || term.length < 2) return false;
    const segs = String(hay || '').split('\u0001');
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      let i = 0;
      for (let j = 0; j < seg.length && i < term.length; j++) if (seg[j] === term[i]) i++;
      if (i === term.length) return true;
    }
    return false;
  };

  const build = () => {
    const S = (typeof DB !== 'undefined' && DB.state) || {};
    const mk = (kind, arr, textOf, titleOf) => (arr || [])
      .filter(x => x && typeof x === 'object')
      .map(x => ({ kind, id: x.id, item: x, text: textOf(x), title: titleOf ? low(titleOf(x)) : '' }));
    const events = (S.events || []).filter(e => e && !e.auto);
    return {
      events: mk('events', events, e => pack([e.title, e.place, e.note]), e => e.title),
      tasks: mk('tasks', S.tasks, t => pack([
        t.title, t.course, t.desc,
        (t.steps || []).map(s => s && s.t).join(' '),
        (t.links || []).join(' ')
      ]), t => t.title),
      notes: mk('notes', S.notes, n => pack([n.title, n.content, n.body, (n.tags || []).join(' ')]), n => n.title),
      money: mk('money', S.money, m => pack([m.note, m.cat, m.amount]), m => m.note),
      habits: mk('habits', S.habits, h => pack([h.name]), h => h.name),
      ingestLog: mk('ingestLog', S.ingestLog, l => pack([l.files, l.summary]), l => l.files),
      notices: mk('notices', S.notices, n => pack([n.title, n.body]), n => n.title),
      focusLog: mk('focusLog', S.focusLog, f => pack([f.title]), f => f.title),
      tplTasks: mk('tplTasks', tpl('tasks'), t => pack([t.name, t.title, t.course]), t => t.name || t.title),
      tplEvents: mk('tplEvents', tpl('events'), t => pack([t.name, t.title, t.place]), t => t.name || t.title),
      countdowns: mk('countdowns', S.countdowns, c => pack([c.title, c.note]), c => c.title)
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

  const termsOf = (kw) => {
    const seen = {};
    const out = [];
    low(kw).split(/[\s,，;；、]+/).forEach(t => {
      const s = t.trim();
      if (s && !seen[s]) { seen[s] = 1; out.push(s); }
    });
    return out;
  };

  /* 给一条记录按关键词打分；有任何一个词完全找不到就返回 -1 */
  const scoreOne = (e, terms, phrase) => {
    const title = e.title || '';
    const text = e.text || '';
    let score = 0;
    let allTitleExact = true;
    for (let k = 0; k < terms.length; k++) {
      const term = terms[k];
      const ti = title.indexOf(term);
      if (ti >= 0) {
        score += 100;
        if (ti === 0) score += 20;
        if (title === term) score += 25;
        continue;
      }
      allTitleExact = false;
      if (text.indexOf(term) >= 0) { score += 35; continue; }
      if (fuzzy(text, term)) { score += 8; continue; }
      return -1;
    }
    /* 完整短语命中加权：标题里整句出现最相关，其次是正文 */
    if (terms.length > 1 && phrase) {
      if (title.indexOf(phrase) >= 0) score += 60;
      else if (text.indexOf(phrase) >= 0) score += 18;
    }
    if (terms.length > 1 && allTitleExact) score += 35;
    return score;
  };

  /* limit：最多返回几条；0 表示不限（命令面板要先拿全再打分） */
  const query = (kind, kw, limit) => {
    const terms = termsOf(kw);
    if (!terms.length) return [];
    const phrase = low(kw).trim();
    const list = (ensure()[kind]) || [];
    const cap = (limit == null || limit === 0) ? Infinity : Number(limit);
    const scored = [];
    for (let i = 0; i < list.length; i++) {
      const sc = scoreOne(list[i], terms, phrase);
      if (sc >= 0) scored.push({ item: list[i].item, score: sc, i: i });
    }
    scored.sort((a, b) => (b.score - a.score) || (a.i - b.i));
    return scored.slice(0, cap).map(x => x.item);
  };

  const stats = () => {
    ensure();
    const counts = {};
    Object.keys(cache).forEach(k => { counts[k] = cache[k].length; });
    return { builds: buildCount, rev, counts };
  };

  const reset = () => { rev = -1; cache = null; };

  return { ensure, query, stats, reset, builds: () => buildCount, fuzzy, termsOf };
})();