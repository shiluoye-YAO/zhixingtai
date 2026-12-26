/* ============ 底部指令条：说一句话，自动记事 → 自动排 → 自动跳 ============ */
const Dock = (() => {
  const HKEY = 'zhixingtai_cmd_v1';

  let history = [];
  const undoStack = [];
  const rememberUndo = (s) => {
    if (!s) return;
    undoStack.push(s);
    if (undoStack.length > 12) undoStack.shift();
  };
  let busy = false;
  let rec = null, listening = false;
  let composing = false;
  let hideTimer = null;
  let dictateTimer = null;
  let byDictation = false;
  let lastItems = [];

  const SYS = `你是「知行台」的指令理解器。把用户随口说的一句话变成结构化操作，只输出 JSON，不要解释、不要 Markdown。

输出格式：{"reply":"给用户看的一句话（40字内）","actions":[...]}

action.type 只能是以下几种：
1. event 日程（有具体日期和起止时间）：{"type":"event","title":"","date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","place":"","category":"课程|会议|安排|其他","repeatWeekly":false,"repeatDaily":false,"repeatBiweekly":false}
2. task 要花时间做的事：{"type":"task","title":"","course":"","est":60,"due":"YYYY-MM-DD","dueTime":"HH:MM","remindBefore":30,"prefer":"morning|afternoon|evening|","start":"","priority":1,"repeat":"daily|weekdays|weekly|biweekly|monthly|","repeatUntil":"YYYY-MM-DD","desc":""}
   dueTime 是截止的具体时刻（用户说「23:59 前交」「下午五点截止」才填），只说到哪天就留空；remindBefore 是截止前多少分钟提醒（用户说「提前半小时提醒我交」才填，没说不填）；prefer 是尽量安排在哪个时段（用户说「尽量上午做」「晚上再背」才填，没说就不填）；start 是「最早开始做」的日期（用户说「下周才开始」「等资料到了再做」才填）；repeat 只有在这件事本身要周期性做时才填，普通一次性任务留空字符串；repeatUntil 只在用户说「重复到 1 月 10 日」「交到期末」时填，没说不填；desc 放老师/对方提出的具体要求，没有就留空。
3. note 要记住的信息、注意事项：{"type":"note","title":"","content":"","tags":[],"due":"","remindAt":"YYYY-MM-DD HH:MM"}
   用户说「到点提醒我」「明天九点提醒我拿材料」就把时间填进 remindAt；只是随手记就留空。
4. constraint 每周固定占用（例如每周三下午实验课）：{"type":"constraint","label":"","day":3,"start":"14:00","end":"17:00"}
5. rule 改排期规则：{"type":"rule","key":"dailyStudyMax","value":180}
   可用 key：dayStart dayEnd dailyStudyMax maxChunk minChunk breakMin planHorizon weekendStudy mealOn autoPlan
6. done 把某个任务/事项标记完成：{"type":"done","key":"标题里的关键词"}
7. del 删除某个任务/事项/日程：{"type":"del","key":"标题里的关键词"}
8. goto 跳页面：{"type":"goto","view":"today|calendar|notes|study|plan|profile|model|money|habit|stats|settings"}
9. replan 立刻重排：{"type":"replan"}
10. focus 开始专注计时：{"type":"focus","minutes":25,"title":"要做的事"}
10b. rest 开始休息计时：{"type":"rest","minutes":5}
    用户说「休息 5 分钟」「歇一会儿」「休息一下」时用，默认 5 分钟，最多 30 分钟。
11. money 记一笔花销或收入：{"type":"money","kind":"out|in","amount":25,"cat":"餐饮","note":"","date":"YYYY-MM-DD"}
    支出分类只能用：餐饮 交通 学习 购物 娱乐 医疗 居住 其他；收入分类只能用：生活费 工资 报销 其他
12. check 给某个习惯打卡：{"type":"check","name":"习惯名"}
13. habit 新建一个每天要坚持的习惯：{"type":"habit","name":"","icon":"📖","target":7}
14. countdown 倒数日（离某天还有多久）：{"type":"countdown","title":"考研初试","date":"YYYY-MM-DD","yearly":false,"icon":"🎯","note":""}
    「还有 30 天考研」「记一下 12 月 20 日答辩」用这个；生日、纪念日、周年这类每年都过的给 yearly:true
15. edit 修改已经存在的一条日程 / 任务 / 事项：{"type":"edit","kind":"event|task|note","target":"原标题里的关键词","title":"","date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","place":"","due":"YYYY-MM-DD","dueTime":"HH:MM","remindBefore":30,"prefer":"morning|afternoon|evening|","priority":1,"est":60,"course":"","repeat":"daily|weekdays|weekly|biweekly|monthly|","repeatUntil":"YYYY-MM-DD","desc":"","content":"","remindAt":"YYYY-MM-DD HH:MM"}
    用户说「把周三的组会改到周四下午四点」「那个文献综述延到 20 号」「英语任务改成高优先」时用 edit，只填要改的字段，没提到的留空。
    target 填原条目标题里最有辨识度的一段，不要填新标题；kind 不确定可以留空。找不到就不要新建，交给程序提示。
    如果用户只说「改到三点」「延到后天」「改成高优先」而没说是哪一条，就看「参考.上一条」：把最近刚建或刚改的那条标题填进 target，不要反问。
16. busy 某天或连续几天不排期（出门、考试、回家、整天有事）：{"type":"busy","date":"YYYY-MM-DD","end":"YYYY-MM-DD","off":true}
    用户说「明天没空别排了」「周六全天有事」用这个；连续几天（回家、旅行）把最后一天填进 end，只填一天就留空。off:true 是不排，off:false 是恢复。只影响自动安排，手动的日程不动。
17. profile 记录关于用户本人的长期信息：{"type":"profile","name":"","role":"","goal":"","wake":"","sleep":"","energy":"","habits":"","avoid":"","freeText":""}
    用户说「我是大三的」「我在准备考研」「我晚上效率最高」「我不喜欢早上背单词」这类长期信息时用；只填这次明确提到的字段。name/role/goal/energy 会更新，habits/avoid/freeText 会追加。不要把一次性任务或临时安排写进 profile。

规则：
- 「每天 / 每天晚上」这类固定时段的活动用 event 加 repeatDaily:true；「每天要花时间做」的（如每天背单词 30 分钟）用 task + repeat:"daily"；只在工作日做的用 repeat:"weekdays"。
- 「每周交一次周报」「每月交房租」这种要花时间做的重复任务，用 task + repeat，不要建成 event；只有「每周三下午 2 点开会」这种有固定起止时间的才用 event + repeatWeekly。
- 「下周才开始做」「等资料到了再动手」把那天填进 task.start，不要提前排进这几天。
- 日期换算成 YYYY-MM-DD（今天、明天、后天、周五都要算准；day 字段：周日0 周一1 … 周六6）。
- 时间用 24 小时制 HH:MM；"下午三点"是 15:00；没说结束时间按 1 小时。
- est 是分钟整数（"3 小时"是 180）；priority 0=高 1=中 2=低。
- 用户只是提问（今天有什么、还差多少、这周忙不忙）：actions 给空数组 []，reply 直接回答，可以引用参考数据里的日程、任务和空档。
- 一句话里有几件事就输出几个 action，最多 6 个。绝不编造用户没说的内容。
- 「花了 25 块打车」这类输出 money；没说是收入就是 out；分类按语义就近归（打车/地铁→交通，吃饭/奶茶→餐饮，买书→学习）。
- 「打卡 背单词」「今天跑步了」这类如果和已有习惯对得上就输出 check；用户明确说"以后每天…"想养成新习惯才输出 habit。`;

  const $ = s => U.$(s);
  const isDom = () => typeof document !== 'undefined';
  const uiReady = () => isDom() && !!$('#dockInput');

  /* ---------------- 工具 ---------------- */
  const nowHM = () => {
    const d = new Date();
    return U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes());
  };

  const normDate = (v) => {
    if (!v) return '';
    const s = String(v).trim();
    const valid = (y, m, d) => {
      const dt = new Date(y, m - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
    };
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3])) ? `${m[1]}-${U.pad2(m[2])}-${U.pad2(m[3])}` : '';
    m = s.match(/^(\d{1,2})[-/月](\d{1,2})日?$/);
    if (m) {
      const y = new Date().getFullYear();
      return valid(y, Number(m[1]), Number(m[2])) ? `${y}-${U.pad2(m[1])}-${U.pad2(m[2])}` : '';
    }
    return '';
  };

  const normTime = (v) => {
    if (!v) return '';
    let s = String(v).trim();
    const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const cnNum = (g) => {
      if (/^\d+$/.test(g)) return g;
      if (g === '十') return '10';
      if (/^零[一二三四五六七八九]$/.test(g)) return '0' + CN[g[1]];
      let mm = g.match(/^十([一二三四五六七八九])$/);
      if (mm) return String(10 + CN[mm[1]]);
      mm = g.match(/^([一二三四五六七八九])十([一二三四五六七八九])?$/);
      if (mm) return String(CN[mm[1]] * 10 + (mm[2] ? CN[mm[2]] : 0));
      return CN[g] != null ? String(CN[g]) : g;
    };
    s = s.replace(/([零一二两三四五六七八九十]{1,3})\s*(?=[:：点时])/g, (all, g) => cnNum(g));
    s = s.replace(/([零一二两三四五六七八九十]{1,3})\s*分/g, (all, g) => cnNum(g) + '分');
    const pm = /下午|晚上|傍晚|夜里|晚/i.test(s);
    const noon = /中午/.test(s);
    const m = s.match(/(\d{1,2})\s*[:：点时]?\s*(\d{1,2})?/);
    if (!m) return '';
    let h = Number(m[1]), mi = Number(m[2] || 0);
    if (!m[2]) {
      if (/一刻/.test(s)) mi = 15;
      else if (/三刻/.test(s)) mi = 45;
      else if (/半/.test(s)) mi = 30;
    }
    if (pm && h < 12) h += 12;
    if (h === 12 && /(凌晨|晚上|夜里|夜间)/.test(s)) h = 0;
    if (noon && h < 11) h += 12;
    if (h > 23 || mi > 59) return '';
    return U.pad2(h) + ':' + U.pad2(mi);
  };

  /* 相对日期：后天 / 下周四 / 20 号 / 月底 / 周末 → ISO */
  const parseRelDate = (v) => {
    if (!v) return '';
    const s = String(v).replace(/\s+/g, '');
    const today = U.todayISO();
    let m = s.match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (m) return `${m[1]}-${U.pad2(m[2])}-${U.pad2(m[3])}`;
    const offs = [[/大后天/, 3], [/后天/, 2], [/明天|明日|明儿/, 1], [/今天|今日|今儿/, 0]];
    for (let i = 0; i < offs.length; i++) if (offs[i][0].test(s)) return U.addDays(today, offs[i][1]);
    if (/下下个?周末/.test(s)) {
      const cur = U.fromISO(today).getDay();
      const toSat = (6 - cur + 7) % 7;
      return U.addDays(today, (cur === 0 ? 6 : toSat + 7) + 7);
    }
    if (/下个?周末/.test(s)) {
      const cur = U.fromISO(today).getDay();
      const toSat = (6 - cur + 7) % 7;
      return U.addDays(today, cur === 0 ? 6 : toSat + 7);
    }
    if (/上上个?周末/.test(s)) {
      const cur = U.fromISO(today).getDay();
      const lastSat = U.addDays(today, (6 - cur + 7) % 7 - 7);
      return U.addDays(lastSat, -7);
    }
    if (/上个?周末/.test(s)) {
      const cur = U.fromISO(today).getDay();
      return U.addDays(today, (6 - cur + 7) % 7 - 7);
    }
    if (/周末/.test(s)) {
      const cur = U.fromISO(today).getDay();
      return U.addDays(today, (6 - cur + 7) % 7);
    }
    if (/下下个?月底/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() + 3, 0));
    }
    if (/下个?月底/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() + 2, 0));
    }
    if (/上上个?月底/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() - 1, 0));
    }
    if (/上个?月底/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth(), 0));
    }
    if (/下下个?月初/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() + 2, 1));
    }
    if (/下个?月初/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 1));
    }
    if (/上上个?月初/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() - 2, 1));
    }
    if (/上个?月初/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() - 1, 1));
    }
    if (/月底/.test(s)) {
      const d = U.fromISO(today);
      return U.isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    }
    m = s.match(/(上上个?|上个?|下下个?|下个?|这个?|本)?(?:周|星期|礼拜)([一二三四五六日天])/);
    if (m) {
      const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
      const target = map[m[2]];
      const d = U.fromISO(today);
      const cur = d.getDay();
      const pre = m[1] || '';
      if (pre === '下' || pre === '下个') return U.addDays(today, (((8 - cur) % 7) || 7) + (target === 0 ? 6 : target - 1));
      if (pre === '下下' || pre === '下下个') return U.addDays(today, (((8 - cur) % 7) || 7) + 7 + (target === 0 ? 6 : target - 1));
      let diff = (target - cur + 7) % 7;
      if (pre === '上' || pre === '上个') return U.addDays(today, diff - 7);
      if (pre === '上上' || pre === '上上个') return U.addDays(today, diff - 14);
      if (pre === '这' || pre === '这个' || pre === '本') diff = target >= cur ? target - cur : diff;
      return U.addDays(today, diff);
    }
    m = s.match(/(下个?月)?(\d{1,2})[月\/](\d{1,2})[日号]?/) || s.match(/(?:\D|^)(\d{1,2})[日号]/);
    if (m) {
      const now = U.fromISO(today);
      let mon, day;
      if (m.length === 4 && m[2] && m[3]) { mon = Number(m[2]); day = Number(m[3]); }
      else { mon = now.getMonth() + 1; day = Number(m[1]); }
      if (mon < 1 || mon > 12 || day < 1 || day > 31) return '';
      const onlyDay = !(m[2] && m[3]);
      /* 「下下个月 5 号」：比「下个月」再往后一个月 */
      if (onlyDay && /下下个?月/.test(s)) {
        const nm = new Date(now.getFullYear(), now.getMonth() + 2, 1);
        const last = new Date(nm.getFullYear(), nm.getMonth() + 1, 0).getDate();
        return U.isoDate(new Date(nm.getFullYear(), nm.getMonth(), Math.min(day, last)));
      }
      /* 「下个月 5 号」：按月偏移，不能当成当前月的 5 号 */
      if (onlyDay && /下个?月/.test(s)) {
        const nm = new Date(now.getFullYear(), now.getMonth() + 1, 1);
        const last = new Date(nm.getFullYear(), nm.getMonth() + 1, 0).getDate();
        return U.isoDate(new Date(nm.getFullYear(), nm.getMonth(), Math.min(day, last)));
      }
      const makeDate = (y, mo) => {
        const dt = new Date(y, mo - 1, day);
        return dt.getMonth() === mo - 1 ? U.isoDate(dt) : '';
      };
      if (onlyDay) {
        /* 「5 号」「31 号」只给日：找今天之后第一个真实存在的这一天，
           避免把 4 月 31 日、2 月 30 日这种日期建出来 */
        let y = now.getFullYear(), mo = now.getMonth();
        for (let k = 0; k < 24; k++) {
          const dt = new Date(y, mo, day);
          if (dt.getMonth() === mo) {
            const iso = U.isoDate(dt);
            if (iso >= today) return iso;
          }
          mo++;
          if (mo > 11) { mo = 0; y++; }
        }
        return '';
      }
      let iso = makeDate(now.getFullYear(), mon);
      if (!iso) {
        /* 2 月 29 日这种：当年没有就找最近一个存在的年份，8 年足够覆盖闰年 */
        for (let k = 1; k <= 8; k++) { iso = makeDate(now.getFullYear() + k, mon); if (iso) break; }
      }
      if (iso && iso < today && !m[1]) {
        /* 只说了「1 月 5 日」而现在已经过了：落到下一个存在该日期的年份 */
        for (let k = 1; k <= 8; k++) {
          const nx = makeDate(now.getFullYear() + k, mon);
          if (nx) { iso = nx; break; }
        }
      }
      return iso;
    }
    return '';
  };

  const clampNum = (v, lo, hi) => {
    const n = Number(v);
    if (!isFinite(n)) return null;
    return Math.min(hi, Math.max(lo, n));
  };

  /* ---------------- 上下文：尽量让模型知道我是谁 ---------------- */
  const contextPacket = () => {
    const t = U.todayISO();
    const p = DB.state.profile || {};
    const s = DB.state.settings;
    const evs = [];
    for (let i = 0; i < 3; i++) {
      const d = U.addDays(t, i);
      DB.eventsOn(d).forEach(x => evs.push(`${d} ${x.ev.start}-${x.ev.end} ${x.ev.title}`));
    }
    return {
      今天: `${U.fmtCN(t)} ${t}`,
      现在: nowHM(),
      档案: {
        称呼: p.name || '', 身份: p.role || '', 目标: p.goal || '',
        作息: `${p.wake || ''}-${p.sleep || ''}`, 高效时段: p.energy || '',
        习惯: p.habits || '', 不喜欢: p.avoid || '', 补充: p.freeText || ''
      },
      每周固定: (p.constraints || []).map(c => `${U.WD[c.day]} ${c.start}-${c.end} ${c.label}`),
      排期规则: `可排 ${s.dayStart}-${s.dayEnd}，每日上限 ${s.dailyStudyMax} 分钟，单块 ${s.minChunk}-${s.maxChunk} 分钟`,
      未来三天日程: evs.slice(0, 18),
      不排期: (s.busyDays || []).filter(d => d >= t).slice(0, 14),
      固定支出: (s.fixedCosts || []).slice(0, 10).map(f => `每月${f.day}号 ${f.name} ¥${Number(f.amount).toFixed(2)}${(s.fixedPaid || {})[(f.id || f.name) + '|' + t.slice(0, 7)] ? '（本月已交）' : ''}`),
      倒数日: (DB.countdownList ? DB.countdownList() : []).slice(0, 5).map(c => `${c.title} ${c.nextDate}`),
      本月开销: (() => { const m = DB.moneyMonth(t.slice(0, 7)); return `已花 ¥${m.out.toFixed(2)}${s.moneyBudget ? ` / 预算 ¥${Number(s.moneyBudget).toFixed(2)}` : '（没设预算）'}`; })(),
      习惯: (DB.state.habits || []).slice(0, 8).map(h => `${h.name}${DB.isChecked(h.id, t) ? '✓' : ''}`),
      课程: [...new Set(DB.state.tasks.filter(x => x.status !== 'done').map(x => x.course).filter(Boolean))].slice(0, 8),
      未完成任务: DB.state.tasks.filter(x => x.status !== 'done').slice(0, 10).map(x => `${x.title}｜${x.est}分钟｜截止${x.due || '未定'}${x.dueTime ? ' ' + x.dueTime : ''}`),
      未完成事项: DB.state.notes.filter(x => !x.done).slice(0, 8).map(x => x.title),
      今天空档: Planner.freeSlots(t).map(([a, b]) => U.toTime(a) + '-' + U.toTime(b)),
      上一条: lastItems.filter(x => x && x.text).slice(0, 3).map((x, i) => `${i + 1}. ${x.text}`),
      近七天: (() => {
        const from = U.addDays(t, -6);
        const focusMin = (DB.state.focusLog || []).filter(f => f.date >= from).reduce((a, f) => a + (Number(f.min) || 0), 0);
        const doneN = DB.state.tasks.filter(x => x.status === 'done' && (x.doneAt || '') >= from).length;
        const evN = (() => { let n = 0; for (let i = 6; i >= 0; i--) n += DB.eventsOn(U.addDays(t, -i)).length; return n; })();
        return `专注 ${focusMin} 分钟 · 完成 ${doneN} 个任务 · 日程 ${evN} 条`;
      })()
    };
  };

  /* ---------------- 本地解析：模型不可用也不耽误 ---------------- */
  const itemToAction = (it) => {
    if (it.type === 'event') {
      const rep = typeof it.repeat === 'string' ? it.repeat : '';
      const rp = it.repeat && typeof it.repeat === 'object' ? it.repeat : {};
      return {
        type: 'event', title: it.title, date: it.date,
        start: it.start || '09:00', end: it.end || '',
        place: it.place || '', category: it.type === '课程' ? '课程' : (it.category || '其他'),
        repeatWeekly: !!(rp.weekly || rep === 'weekly'),
        repeatDaily: !!(rp.daily || rep === 'daily'),
        repeatBiweekly: !!(rp.biweekly || rep === 'biweekly')
      };
    }
    if (it.type === 'task') {
      return {
        type: 'task', title: it.title, course: it.course || '', est: it.est || 60,
        due: it.due || '', dueTime: it.dueTime || '', remindBefore: it.remindBefore == null ? 0 : it.remindBefore,
        prefer: it.prefer || '', start: it.start || '', priority: it.priority == null ? 1 : it.priority,
        repeat: it.repeat || '', repeatUntil: it.repeatUntil || '', desc: it.desc || ''
      };
    }
    return { type: 'note', title: it.title, content: it.content || it.body || '', tags: it.tags || [] };
  };

  const isQuestion = (t) => {
    if (/[?？]\s*$/.test(t)) return true;
    if (/(有什么|有啥|多少|哪些|怎么样|怎么排|忙不忙|空不空|空闲|空档|还差|还剩)/.test(t)) return true;
    return /^(今天|明天|后天|这周|本周|下周|现在)/.test(t) && /(看看|查|安排|情况|计划)/.test(t);
  };

  /* 「接下来做什么 / 我现在该干嘛」：直接看当前时间落在哪一项，给下一项 */
  const whatsNext = () => {
    const iso = U.todayISO();
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const evs = DB.eventsOn(iso).slice().sort((a, b) => String(a.ev.start).localeCompare(String(b.ev.start)));
    const cur = evs.find(x => U.toMin(x.ev.start) <= nowMin && U.toMin(x.ev.end) > nowMin);
    const next = evs.find(x => U.toMin(x.ev.start) > nowMin);
    if (cur) {
      const left = U.toMin(cur.ev.end) - nowMin;
      let s = `现在 ${U.toTime(nowMin)}，你在「${cur.ev.title}」，${cur.ev.end} 结束，还剩 ${U.fmtDur(left)}。`;
      if (next) s += ` 后面 ${next.ev.start} 是「${next.ev.title}」。`;
      return s;
    }
    if (next) {
      return `接下来 ${next.ev.start}–${next.ev.end} 是「${next.ev.title}」，还有 ${U.fmtDur(U.toMin(next.ev.start) - nowMin)} 开始。`;
    }
    const tomorrow = DB.eventsOn(U.addDays(iso, 1)).sort((a, b) => String(a.ev.start).localeCompare(String(b.ev.start)))[0];
    if (tomorrow) return `今天剩下没有安排了。明天 ${tomorrow.ev.start} 第一项是「${tomorrow.ev.title}」。`;
    const open = DB.state.tasks.filter(x => x.status !== 'done')
      .sort((a, b) => (a.due || '9999') < (b.due || '9999') ? -1 : 1);
    if (open.length) return `今天没有排定的日程了。最紧的任务是「${open[0].title}」（预计 ${U.fmtDur(open[0].est)}${open[0].due ? '，' + U.fmtShort(open[0].due) + ' 截止' : ''}）。`;
    return '今天没有安排了，任务也清空了。想加什么直接说一句。';
  };

  const localAnswer = (text) => {
    if (/专注|计时|番茄/.test(text) && /(还剩|多久|多少|状态|在做什么|暂停|继续)/.test(text) && typeof Focus !== 'undefined' && Focus.isOn()) {
      const s = Focus._state();
      const left = s.running ? Math.max(0, Math.round((s.endsAt - Date.now()) / 1000)) : s.left;
      return `正在${s.mode === 'break' ? '休息' : '专注'}「${s.title || '未命名'}」，${s.running ? '还剩' : '已暂停，剩'} ${U.fmtDur(left / 60)}。`;
    }
    const t = U.todayISO();
    const which = /明天/.test(text) ? U.addDays(t, 1) : /后天/.test(text) ? U.addDays(t, 2) : t;
    const lines = [];
    const evs = DB.eventsOn(which);
    lines.push(`${U.fmtCN(which)}有 ${evs.length} 项日程：` + (evs.length ? evs.map(x => `${x.ev.start}-${x.ev.end} ${x.ev.title}`).join('；') : '没有安排'));
    const open = DB.state.tasks.filter(x => x.status !== 'done');
    if (open.length) {
      const order = open.slice().sort((a, b) => (a.due || '9999') < (b.due || '9999') ? -1 : 1);
      lines.push(`还有 ${open.length} 个任务没完成，最紧的是「${order[0].title}」（预计 ${U.fmtDur(order[0].est)}${order[0].due ? '，' + U.fmtShort(order[0].due) + ' 截止' : ''}）`);
    } else lines.push('任务都做完了');
    const slots = Planner.freeSlots(which);
    if (slots.length) {
      const big = slots.slice().sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
      lines.push(`那段最大的空档是 ${U.toTime(big[0])}–${U.toTime(big[1])}，共 ${U.fmtDur(big[1] - big[0])}`);
    }
    return lines.join('\n');
  };

  /* ---------------- 执行 ---------------- */
  const findOne = (key) => {
    const k = String(key || '').trim();
    if (!k) return null;
    const hit = (arr) => arr.filter(x => String(x.title || '').includes(k));
    const tasks = hit(DB.state.tasks.filter(x => x.status !== 'done'));
    if (tasks.length) return { kind: 'task', item: tasks[0], n: tasks.length };
    const notes = hit(DB.state.notes.filter(x => !x.done));
    if (notes.length) return { kind: 'note', item: notes[0], n: notes.length };
    const evs = hit(DB.state.events.filter(e => !e.auto));
    if (evs.length) return { kind: 'event', item: evs[0], n: evs.length };
    return null;
  };

  const applyOne = (a) => {
    if (!a || !a.type) return null;
    const type = String(a.type);

    /* 撞车时给一个离原时间最近的可用空档 */
    const gapHint = (ev) => {
      try {
        if (typeof Planner === 'undefined' || !ev || !ev.date) return { text: '', slot: null };
        const need = Math.max(15, U.toMin(ev.end) - U.toMin(ev.start));
        const want = U.toMin(ev.start);
        const fit = Planner.freeSlots(ev.date).filter(s => s[1] - s[0] >= need)
          .sort((x, y) => Math.abs(x[0] - want) - Math.abs(y[0] - want))[0];
        if (!fit) return { text: '', slot: null };
        return {
          text: `，最近空档 ${U.toTime(fit[0])}–${U.toTime(fit[0] + need)}`,
          slot: { date: ev.date, start: U.toTime(fit[0]), end: U.toTime(fit[0] + need) }
        };
      } catch (_) { return { text: '', slot: null }; }
    };

    if (type === 'edit') {
      const key = String(a.target || a.key || a.title || '').trim();
      if (!key) return { kind: 'warn', text: '没说是哪一条，没有改' };
      const pool = {
        task: DB.state.tasks.filter(x => x.status !== 'done'),
        note: DB.state.notes.filter(x => !x.done),
        event: DB.state.events.filter(e => !e.auto)
      };
      const kinds = ['task', 'note', 'event'].indexOf(String(a.kind || '')) >= 0 ? [String(a.kind)] : ['task', 'note', 'event'];
      let hit = null;
      for (const k of kinds) {
        const arr = pool[k] || [];
        hit = arr.find(x => String(x.title || '').includes(key)) || arr.find(x => key.includes(String(x.title || ''))) || null;
        if (hit) { hit = { kind: k, item: hit }; break; }
      }
      if (!hit) return { kind: 'warn', text: `没找到「${key}」，没有改。换个更准的词试试` };

      if (hit.kind === 'event') {
        const ev = hit.item;
        const patch = {};
        const date = normDate(a.date);
        const start = normTime(a.start);
        const end = normTime(a.end);
        if (date) patch.date = date;
        if (start) {
          patch.start = start;
          const dur = Math.max(15, U.toMin(ev.end) - U.toMin(ev.start));
          patch.end = end && U.toMin(end) > U.toMin(start) ? end : U.toTime(U.toMin(start) + dur);
        } else if (end && U.toMin(end) > U.toMin(ev.start)) patch.end = end;
        if (a.title && String(a.title).trim()) patch.title = String(a.title).trim().slice(0, 60);
        if (a.place != null && String(a.place).trim()) patch.place = String(a.place).trim().slice(0, 40);
        if (!Object.keys(patch).length) return { kind: 'warn', text: '没听出要改日程的哪一项，没有动' };
        DB.updateEvent(ev.id, patch);
        const cl = DB.clashes(Object.assign({}, ev, patch));
        const g = cl.length ? gapHint(Object.assign({}, ev, patch)) : { text: '', slot: null };
        const tail = cl.length ? `（和「${cl[0].title}」撞了）${g.text}` : '';
        return { kind: 'edit', date: patch.date || ev.date, open: { kind: 'event', id: ev.id }, slot: g.slot ? Object.assign({ id: ev.id }, g.slot) : null, text: `已改日程：${patch.title || ev.title}${patch.date ? ' · ' + U.fmtShort(patch.date) : ''}${patch.start ? ' ' + patch.start + '–' + patch.end : ''}${(patch.date || patch.start) ? `（原 ${U.fmtShort(ev.date)} ${ev.start}–${ev.end}）` : ''}${tail}` };
      }

      if (hit.kind === 'task') {
        const tk = hit.item;
        const patch = {};
        const due = normDate(a.due || a.date);
        const dueTime = normTime(a.dueTime);
        const start = normDate(a.start);
        const est = clampNum(a.est, 5, 2880);
        const pr = clampNum(a.priority, 0, 2);
        const rb = clampNum(a.remindBefore, 0, 10080);
        if (due) patch.due = due;
        if (dueTime) patch.dueTime = dueTime;
        if (rb != null) patch.remindBefore = Math.round(rb);
        if (a.prefer != null) {
          const pf = String(a.prefer);
          if (['morning', 'afternoon', 'evening'].indexOf(pf) >= 0) patch.prefer = pf;
          else if (pf === '') patch.prefer = '';
        }
        if (start) patch.start = start;
        if (est != null) patch.est = Math.round(est);
        if (pr != null) patch.priority = Math.round(pr);
        if (a.title && String(a.title).trim()) patch.title = String(a.title).trim().slice(0, 80);
        if (a.course && String(a.course).trim()) patch.course = String(a.course).trim().slice(0, 20);
        if (a.desc != null && String(a.desc).trim()) patch.desc = String(a.desc).trim().slice(0, 1000);
        if (['daily', 'weekdays', 'weekly', 'biweekly', 'monthly', ''].indexOf(String(a.repeat)) >= 0 && a.repeat != null) patch.repeat = String(a.repeat);
        const repUntil = normDate(a.repeatUntil);
        if (repUntil) patch.repeatUntil = repUntil;
        else if (a.repeatUntil === '') patch.repeatUntil = '';
        if (!Object.keys(patch).length) return { kind: 'warn', text: '没听出要改任务的哪一项，没有动' };
        DB.updateTask(tk.id, patch);
        return { kind: 'edit', open: { kind: 'task', id: tk.id }, text: `已改任务：${patch.title || tk.title}${(patch.due || patch.dueTime) ? ' · ' + U.fmtShort(patch.due || tk.due) + ((patch.dueTime || tk.dueTime) ? ' ' + (patch.dueTime || tk.dueTime) : '') + ' 截止' : ''}${patch.priority != null ? ' · ' + ['高', '中', '低'][patch.priority] + '优先' : ''}${(patch.due || patch.dueTime || patch.priority != null) ? `（原 ${tk.due ? U.fmtShort(tk.due) + (tk.dueTime ? ' ' + tk.dueTime : '') + ' 截止' : '无截止'} · ${['高', '中', '低'][tk.priority] || '中'}优先）` : ''}` };
      }

      const nt = hit.item;
      const patch = {};
      const due = normDate(a.due || a.date);
      if (due) patch.due = due;
      if (a.title && String(a.title).trim()) patch.title = String(a.title).trim().slice(0, 60);
      if (a.content != null && String(a.content).trim()) patch.content = String(a.content).trim().slice(0, 800);
      if (a.remindAt) patch.remindAt = String(a.remindAt).replace('T', ' ').slice(0, 16);
      if (!Object.keys(patch).length) return { kind: 'warn', text: '没听出要改事项的哪一项，没有动' };
      DB.updateNote(nt.id, patch);
      return { kind: 'edit', open: { kind: 'note', id: nt.id }, text: `已改事项：${patch.title || nt.title}${patch.due ? ' · ' + U.fmtShort(patch.due) : ''}${patch.due && nt.due ? `（原 ${U.fmtShort(nt.due)}）` : ''}` };
    }

    if (type === 'event') {
      const date = normDate(a.date) || U.todayISO();
      let start = normTime(a.start) || '09:00';
      let end = normTime(a.end);
      if (!end || U.toMin(end) <= U.toMin(start)) end = U.toTime(U.toMin(start) + (clampNum(a.minutes, 10, 720) || 60));
      const cat = /^(课程|会议|安排|其他)$/.test(a.category || '') ? a.category : '其他';
      let repeat = null;
      if (a.repeatDaily) repeat = { daily: true, until: U.addDays(date, 180) };
      else if (a.repeatBiweekly) repeat = { biweekly: true, until: U.addDays(date, 180) };
      else if (a.repeatWeekly) repeat = { weekly: true, until: U.addDays(date, 180) };
      const ev = DB.addEvent({
        title: String(a.title || '新日程').slice(0, 60), date, start, end,
        place: String(a.place || '').slice(0, 40), type: cat, note: '',
        repeat
      });
      /* 23:30 再加 60 分钟会被校正到 23:59，回执也按真正存下的时间说 */
      start = ev.start;
      end = ev.end;
      const repTxt = a.repeatDaily ? '（每天）' : a.repeatWeekly ? '（每周）' : a.repeatBiweekly ? '（每两周）' : '';
      const past = date === U.todayISO() && U.toMin(start) < new Date().getHours() * 60 + new Date().getMinutes();
      const cl = DB.clashes(ev);
      const g = cl.length ? gapHint(ev) : { text: '', slot: null };
      return {
        kind: 'event',
        open: { kind: 'event', id: ev.id },
        slot: g.slot ? Object.assign({ id: ev.id }, g.slot) : null,
        text: `${U.fmtCN(date)} ${start}–${end}　${ev.title}${repTxt}${past ? '（今天这个时间已经过了）' : ''}${cl.length ? `（和「${cl[0].title}」撞了）${g.text}` : ''}`,
        date
      };
    }

    if (type === 'task') {
      const due = normDate(a.due);
      const start = normDate(a.start);
      const dueTime = normTime(a.dueTime);
      const est = clampNum(a.est, 5, 2880) || 60;
      const pr = clampNum(a.priority, 0, 2);
      const rb = clampNum(a.remindBefore, 0, 10080) || 0;
      const pref = ['morning', 'afternoon', 'evening'].indexOf(String(a.prefer || '')) >= 0 ? String(a.prefer) : '';
      const rep = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly'].indexOf(String(a.repeat || '')) >= 0 ? String(a.repeat) : '';
      const repUntil = rep ? normDate(a.repeatUntil) : '';
      const tk = DB.addTask({
        title: String(a.title || '新任务').slice(0, 80),
        course: String(a.course || '通用').slice(0, 20),
        est: Math.round(est), due: due || '', dueTime: due ? (dueTime || '') : '', remindBefore: due && dueTime ? Math.round(rb) : 0, prefer: pref, start: start || '', priority: pr == null ? 1 : Math.round(pr),
        repeat: rep, repeatUntil: repUntil, desc: String(a.desc || '').slice(0, 1000), steps: []
      });
      const extra = (tk.prefer ? '，尽量' + (tk.prefer === 'morning' ? '上午' : tk.prefer === 'afternoon' ? '下午' : '晚上') : '') + (tk.remindBefore ? '，提前 ' + U.fmtDur(tk.remindBefore) + '提醒' : '') + (tk.repeat ? '，' + (tk.repeat === 'daily' ? '每天' : tk.repeat === 'weekdays' ? '工作日' : tk.repeat === 'weekly' ? '每周' : tk.repeat === 'biweekly' ? '每两周' : '每月') + '重复' + (tk.repeatUntil ? '到 ' + U.fmtShort(tk.repeatUntil) : '') : '') + (tk.start ? '，' + U.fmtShort(tk.start) + ' 起' : '');
      return { kind: 'task', open: { kind: 'task', id: tk.id }, text: `任务：${tk.title}（预计 ${U.fmtDur(tk.est)}${tk.due ? '，' + U.fmtShort(tk.due) + (tk.dueTime ? ' ' + tk.dueTime : '') + ' 截止' : ''}${extra}）` };
    }

    if (type === 'note') {
      const nt = DB.addNote({
        title: String(a.title || a.content || '随手记').slice(0, 60),
        content: String(a.content || '').slice(0, 800),
        tags: Array.isArray(a.tags) ? a.tags.slice(0, 4).map(x => String(x).slice(0, 10)) : ['指令记录'],
        priority: 1, due: normDate(a.due) || '',
        remindAt: a.remindAt ? String(a.remindAt).replace('T', ' ').slice(0, 16) : ''
      });
      return { kind: 'note', open: { kind: 'note', id: nt.id }, text: `事项：${nt.title}${nt.remindAt ? ' · ' + nt.remindAt + ' 提醒' : ''}` };
    }

    if (type === 'profile') {
      const p = DB.state.profile || (DB.state.profile = {});
      const labels = { name: '称呼', role: '身份', goal: '目标', wake: '起床', sleep: '睡觉', energy: '高效时段', habits: '习惯', avoid: '不喜欢', freeText: '补充' };
      const changed = [];
      const setOne = (k, v, max) => {
        const s = String(v == null ? '' : v).trim();
        if (!s || String(p[k] || '').trim() === s) return;
        p[k] = s.slice(0, max || 80);
        changed.push(labels[k]);
      };
      const addOne = (k, v, max) => {
        const s = String(v == null ? '' : v).trim();
        if (!s) return;
        const old = String(p[k] || '').trim();
        if (old.includes(s)) return;
        p[k] = (old ? old + '\n' : '') + s.slice(0, max || 300);
        if (p[k].length > 1500) p[k] = p[k].slice(-1500);
        changed.push(labels[k]);
      };
      setOne('name', a.name, 30);
      setOne('role', a.role, 60);
      setOne('goal', a.goal, 120);
      const wk = normTime(a.wake), sl = normTime(a.sleep);
      if (wk) setOne('wake', wk, 5);
      if (sl) setOne('sleep', sl, 5);
      setOne('energy', a.energy, 80);
      addOne('habits', a.habits, 300);
      addOne('avoid', a.avoid, 300);
      addOne('freeText', a.freeText || a.fact || a.content, 300);
      if (!changed.length) return { kind: 'rule', text: '这些信息档案里已经记过了' };
      DB.save();
      return { kind: 'profile', text: `已记到「我」档案：${[...new Set(changed)].join('、')}` };
    }

    if (type === 'money') {
      const amt = Math.abs(Number(a.amount));
      if (!isFinite(amt) || amt <= 0) return { kind: 'warn', text: '这笔金额没听懂，没记账' };
      const kind = /^(in|收入|收|收账)$/.test(String(a.kind || a.dir || '')) ? 'in' : 'out';
      const cats = (kind === 'in' ? MONEY_CATS.in : MONEY_CATS.out).map(x => x[0]);
      let cat = String(a.cat || '').trim();
      if (cats.indexOf(cat) < 0) cat = kind === 'in' ? '其他' : '其他';
      const mDate = normDate(a.date) || U.todayISO();
      const prevOut = kind === 'in' ? -1 : DB.moneyMonth(mDate.slice(0, 7)).out;
      const m = DB.addMoney({
        type: kind, amount: Math.round(amt * 100) / 100, cat,
        note: String(a.note || '').slice(0, 40), date: normDate(a.date) || U.todayISO()
      });
      if (typeof ViewMoney !== 'undefined' && ViewMoney.warnBudget) {
        try { ViewMoney.warnBudget(prevOut, m.date); } catch (_) { }
      }
      return { kind: 'money', text: `${kind === 'in' ? '收入' : '支出'} ¥${m.amount.toFixed(2)}　${m.cat}${m.note ? ' · ' + m.note : ''}` };
    }

    if (type === 'check' || type === 'habit') {
      const name = String(a.name || a.title || '').trim();
      if (!name) return null;
      let h = DB.state.habits.find(x => x.name === name) || DB.state.habits.find(x => x.name.indexOf(name) >= 0 || name.indexOf(x.name) >= 0);
      if (type === 'habit' && !h) {
        h = DB.addHabit({ name: name.slice(0, 20), icon: String(a.icon || '📖').slice(0, 4), target: clampNum(a.target, 1, 7) || 7 });
        return { kind: 'note', text: `新习惯：${h.name}（每天一点，慢慢来）` };
      }
      if (!h) return { kind: 'warn', text: `没有叫「${name}」的习惯，先去习惯页建一个` };
      const was = DB.isChecked(h.id, U.todayISO());
      if (was) return { kind: 'rule', text: `「${h.name}」今天已经打过卡了` };
      DB.toggleCheck(h.id, U.todayISO());
      const st = DB.habitStreak(h.id);
      return { kind: 'done', text: `打卡：${h.icon} ${h.name}${st > 1 ? `　连续 ${st} 天` : ''}` };
    }

    if (type === 'countdown') {
      const title = String(a.title || a.name || '').trim();
      const d = normDate(a.date);
      if (!title || !d) return { kind: 'warn', text: '倒数日要有名字和日期，比如「12 月 20 日考研初试」' };
      const yearly = !!(a.yearly || a.repeat === 'yearly' || a.everyYear);
      const c = DB.addCountdown({
        title: title.slice(0, 24), date: d,
        icon: String(a.icon || '📌').slice(0, 4),
        note: String(a.note || '').slice(0, 60), yearly
      });
      const n = DB.countdownNext(c);
      const text = n.days > 0 ? `还有 ${n.days} 天` : n.days === 0 ? '就是今天' : `已过 ${-n.days} 天`;
      return { kind: 'countdown', text: `倒数日：${c.title} · ${d}（${text}${yearly ? '，每年重复' : ''}）` };
    }

    if (type === 'constraint') {
      const day = clampNum(a.day, 0, 6);
      const start = normTime(a.start), end = normTime(a.end);
      if (day == null || !start || !end || U.toMin(end) <= U.toMin(start)) return null;
      DB.state.profile.constraints = DB.state.profile.constraints || [];
      const same = DB.state.profile.constraints.find(c => Number(c.day) === Math.round(day) && c.start === start && c.end === end && String(c.label || '') === String(a.label || '固定占用').slice(0, 20));
      if (same) return { kind: 'rule', text: '这条固定占用已经记过了，没有重复添加' };
      DB.state.profile.constraints.push({ id: U.uid('cs'), day: Math.round(day), start, end, label: String(a.label || '固定占用').slice(0, 20) });
      DB.commit();
      return { kind: 'constraint', text: `每周${U.WD[Math.round(day)].replace('周', '')} ${start}-${end} ${a.label || '固定占用'}（排期会绕开）` };
    }

    if (type === 'rule') {
      const keys = {
        dayStart: 'time', dayEnd: 'time', dailyStudyMax: [30, 900], maxChunk: [20, 180],
        minChunk: [10, 90], breakMin: [0, 60], planHorizon: [1, 60]
      };
      const key = String(a.key || '');
      if (key === 'weekendStudy' || key === 'autoPlan' || key === 'mealOn') {
        DB.state.settings[key] = a.value === true || a.value === 'true' || a.value === 1;
        DB.commit();
        const names = { weekendStudy: '周末也安排', autoPlan: '自动跟随', mealOn: '留出饭点' };
        return { kind: 'rule', text: `规则：${names[key]} → ${DB.state.settings[key] ? '开' : '关'}` };
      }
      if (!keys[key]) return null;
      let val;
      if (keys[key] === 'time') {
        val = normTime(a.value);
        if (!val) return null;
      } else {
        val = clampNum(a.value, keys[key][0], keys[key][1]);
        if (val == null) return null;
        val = Math.round(val);
      }
      DB.state.settings[key] = val;
      DB.commit();
      return { kind: 'rule', text: `规则：${key} → ${val}` };
    }

    if (type === 'done') {
      const f = findOne(a.key);
      if (!f) return { kind: 'warn', text: `没找到「${a.key}」，没有改动` };
      if (f.kind === 'task') {
        DB.updateTask(f.item.id, { status: 'done', doneAt: U.todayISO() });
        const today = U.todayISO();
        DB.state.events = DB.state.events.filter(e => !(e.auto && e.auto.taskId === f.item.id && e.date >= today));
        DB.commit();
      }
      else if (f.kind === 'note') DB.updateNote(f.item.id, { done: true });
      else return { kind: 'warn', text: `「${a.key}」是日程，不能标记完成` };
      return { kind: 'done', text: `已完成：${f.item.title}${f.n > 1 ? `（同名 ${f.n} 条，只改了第一条）` : ''}` };
    }

    if (type === 'del') {
      const f = findOne(a.key);
      if (!f) return { kind: 'warn', text: `没找到「${a.key}」，没有删除` };
      if (f.kind === 'task') DB.deleteTask(f.item.id);
      else if (f.kind === 'note') DB.deleteNote(f.item.id);
      else DB.deleteEvent(f.item.id);
      return { kind: 'del', text: `已删除：${f.item.title}` };
    }

    if (type === 'busy') {
      let d0 = normDate(a.date) || U.todayISO();
      let d1 = normDate(a.end) || d0;
      if (d1 < d0) { const tmp = d0; d0 = d1; d1 = tmp; }
      const span = Math.max(0, Math.min(60, U.diffDays(d1, d0)));
      const list = Array.isArray(DB.state.settings.busyDays) ? DB.state.settings.busyDays.slice() : [];
      const off = a.off !== false;
      for (let i = 0; i <= span; i++) {
        const d = U.addDays(d0, i);
        const at = list.indexOf(d);
        if (off && at < 0) list.push(d);
        if (!off && at >= 0) list.splice(at, 1);
      }
      DB.state.settings.busyDays = list;
      DB.save();
      try { Engine.replan({ manual: true, quiet: true }); } catch (_) { }
      const range = span > 0 ? `${U.fmtShort(d0)}–${U.fmtShort(d1)} 共 ${span + 1} 天` : U.fmtShort(d0);
      return { kind: 'replan', text: off ? `${range} 设为不排期，自动安排会绕开` : `${range} 恢复自动排期`, date: d0 };
    }

    if (type === 'replan') {
      const r = Engine.replan({ manual: true, quiet: true });
      return { kind: 'replan', text: r ? `已重排：${r.plan.items.length} 个自动排的块，共 ${U.fmtDur(r.plan.totalMin)}` : '重排没跑起来' };
    }

    if (type === 'goto') {
      const v = String(a.view || '');
      const MAP = { today: '今日', calendar: '日程', notes: '事项', study: '任务', plan: '自动排期', profile: '我的档案', model: '模型', money: '记账', habit: '习惯', stats: '回顾', settings: '设置' };
      if (!MAP[v]) return null;
      return { kind: 'goto', text: '跳到「' + MAP[v] + '」', view: v };
    }

    if (type === 'focus') {
      const min = clampNum(a.minutes, 5, 180) || 25;
      if (typeof Focus === 'undefined') return { kind: 'warn', text: '专注计时器没加载' };
      Focus.start({ minutes: Math.round(min), title: String(a.title || '').slice(0, 40), taskId: a.taskId || null });
      return { kind: 'replan', text: `开始专注 ${Math.round(min)} 分钟${a.title ? '：' + a.title : ''}` };
    }
    if (type === 'focusPause' || type === 'focusResume' || type === 'focusEnd') {
      if (typeof Focus === 'undefined' || !Focus.isOn()) return { kind: 'warn', text: '现在没有在专注' };
      const fs = Focus._state();
      if (type === 'focusEnd') {
        Focus.stop();
        return { kind: 'replan', text: '专注已结束，用时记下了' };
      }
      if (type === 'focusPause' && fs.running) { Focus.toggle(); return { kind: 'replan', text: '专注已暂停，随时说「继续」' }; }
      if (type === 'focusResume' && !fs.running) { Focus.toggle(); return { kind: 'replan', text: '继续专注' }; }
      return { kind: 'warn', text: type === 'focusPause' ? '本来就在暂停' : '正在专注中' };
    }

    if (type === 'rest') {
      const min = clampNum(a.minutes, 1, 30) || 5;
      if (typeof Focus === 'undefined') return { kind: 'warn', text: '休息计时器没加载' };
      Focus.startBreak({ minutes: Math.round(min) });
      return { kind: 'replan', text: `开始休息 ${Math.round(min)} 分钟` };
    }

    return null;
  };

  const viewFor = (acts) => {
    const has = t => acts.some(a => String(a.type) === t);
    if (has('busy')) return 'calendar';
    if (has('constraint')) return 'profile';
    if (has('rule') || has('replan')) return 'plan';
    const ed = acts.find(a => String(a.type) === 'edit');
    if (ed) {
      if (String(ed.kind) === 'event') return 'calendar';
      if (String(ed.kind) === 'task') return 'study';
      if (String(ed.kind) === 'note') return 'notes';
      return 'today';
    }
    if (has('event')) return 'calendar';
    if (has('task')) return 'study';
    if (has('note')) return 'notes';
    if (has('profile')) return 'profile';
    if (has('money')) return 'money';
    if (has('check') || has('habit')) return 'habit';
    if (has('countdown')) return 'today';
    if (has('rest')) return 'today';
    if (has('focus')) return 'study';
    const g = acts.find(a => String(a.type) === 'goto');
    return g ? String(g.view) : null;
  };

  /* ---------------- 结果面板 ---------------- */
  let lastReply = '';
  const showResult = ({ reply, items, by, undoable }) => {
    if (!isDom()) return;
    const box = $('#dockResult');
    if (!box) return;
    lastReply = String(reply || '');
    const icon = { event: '日', task: '任', note: '记', constraint: '固', rule: '规', done: '✓', del: '删', replan: '排', goto: '→', warn: '!', money: '¥', countdown: '⏳', edit: '✎', rest: '休', profile: '我' };
    box.innerHTML = `
      <div class="dr-top">
        <span class="dr-by">${U.esc(by || '')}</span>
        <span class="dr-title">${items.length ? `已处理 ${items.length} 项` : '回答'}</span>
        <div class="spacer"></div>
        ${reply ? '<button class="dr-undo" data-dock-copy title="复制这段回答">复制</button>' : ''}
        ${undoable ? '<button class="dr-undo" data-dock-undo title="可连续撤销，最多 12 步；不在输入框时也能按 Ctrl+Z">撤销</button>' : ''}
        <button class="dr-x" data-dock-close aria-label="关闭">×</button>
      </div>
      ${reply ? `<div class="dr-reply">${U.esc(reply).replace(/\n/g, '<br>')}</div>` : ''}
      ${items.length ? `<ul class="dr-list">${items.map(i => `<li class="${i.open ? 'dr-open' : ''}" ${i.open ? `data-dock-open="${U.esc(i.open.kind)}:${U.esc(i.open.id)}" title="点开修改这条"` : ''}><i class="dr-i ${i.kind}">${icon[i.kind] || '·'}</i><span>${U.esc(i.text)}</span>${i.slot ? `<button class="dr-slot" data-dock-slot="${U.esc(i.slot.id)}" data-date="${U.esc(i.slot.date)}" data-start="${U.esc(i.slot.start)}" data-end="${U.esc(i.slot.end)}" title="把这个日程挪到这个空档">用空档 ${U.esc(i.slot.start)}</button>` : ''}</li>`).join('')}</ul>` : ''}`;
    box.classList.add('on');
    clearTimeout(hideTimer);
    const stay = undoable ? 30000 : (String(reply || '').length > 140 ? 45000 : 16000);
    hideTimer = setTimeout(() => box.classList.remove('on'), stay);
  };

  /* ---------------- 主流程 ---------------- */
  const DKEY = 'zxt_dock_draft_v1';
  const saveDraft = (v) => { try { v ? localStorage.setItem(DKEY, String(v)) : localStorage.removeItem(DKEY); } catch (_) { } };

  const run = async (raw) => {
    const text = String(raw || '').trim();
    if (!text) return;
    /* 嘴上一句就能朗读，不用先点今日页；今天/明天/后天都行 */
    const spoken = text.replace(/[，。！!？?、\s]/g, '');
    /* 接下来做什么：不消耗模型额度，直接按当前时间回答 */
    if (/^(?:接下来|下一步|现在|我(?:现在|接下来)?)(?:该|要|应该)?(?:做|干|安排|忙)(?:什么|啥|嘛|点啥)$/.test(spoken) || /^(?:下一件事|下个安排|接下来呢)$/.test(spoken)) {
      pushHistory(text);
      showResult({ reply: whatsNext(), items: [], by: '本地规则', undoable: false });
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; box.focus(); }
      saveDraft('');
      return;
    }
    /* 窗口置顶：不用去托盘菜单翻 */
    if (/^(窗口)?置顶$|^取消置顶$/.test(spoken)) {
      pushHistory(text);
      if (typeof ZxtDesk !== 'undefined' && ZxtDesk.toggleTopMost) {
        const will = !window.ZXT_TOPMOST;
        ZxtDesk.toggleTopMost();
        U.toast(will ? '窗口已置顶，会一直压在其他窗口上面' : '已取消置顶', 'ok');
      } else U.toast('置顶只在桌面版可用', 'warn');
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; saveDraft(''); }
      return;
    }
    const sm1 = spoken.match(/^(朗读|朗读一下|念一下|读一下|读一遍|读读)(今天|今日|明天|明日|后天)?(的)?(安排|日程)?$/);
    const sm2 = sm1 ? null : spoken.match(/^(念|读)(一下|一遍)?(今天|今日|明天|明日|后天)(的)?(安排|日程)$/);
    const wk1 = spoken.match(/^(朗读|朗读一下|念一下|读一下|读一遍|读读)(本周|这周|这一周|未来一周|未来七天|一周|七天)(的)?(安排|日程)?$/);
    const wk2 = wk1 ? null : spoken.match(/^(念|读)(一下|一遍)?(本周|这周|这一周|未来一周|未来七天|一周|七天)(的)?(安排|日程)$/);
    if (wk1 || wk2) {
      pushHistory(text);
      if (typeof App !== 'undefined' && App.speakWeek) App.speakWeek();
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; saveDraft(''); }
      return;
    }
    /* 指定日期：朗读 12 月 15 日的安排 / 念一下 20 号日程 / 读下周一安排 */
    const dm = spoken.match(/^(朗读一下|念一下|读一下|读一遍|朗读|读读|念|读)(一下|一遍)?(.+?)(的)?(安排|日程)$/);
    if (dm && dm[3] && !/^(今天|今日|明天|明日|后天)$/.test(dm[3])) {
      const iso = parseRelDate(dm[3]);
      if (iso) {
        pushHistory(text);
        if (typeof App !== 'undefined' && App.speakDate) App.speakDate(iso);
        const box = isDom() ? $('#dockInput') : null;
        if (box) { box.value = ''; saveDraft(''); }
        return;
      }
    }
    if (sm1 || sm2) {
      const dayWord = sm1 ? (sm1[2] || '今天') : (sm2[3] || '今天');
      const off = /明天|明日/.test(dayWord) ? 1 : /后天/.test(dayWord) ? 2 : 0;
      pushHistory(text);
      if (typeof App !== 'undefined' && App.speakDay) App.speakDay(off);
      else if (typeof App !== 'undefined' && App.ACTIONS && App.ACTIONS['today.speak']) App.ACTIONS['today.speak']();
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; saveDraft(''); }
      return;
    }
    if (/^(暂停|暂停一下|先停一下|停一下)(朗读|念|读|一下)?$/.test(spoken)) {
      pushHistory(text);
      const st = (typeof App !== 'undefined' && App.pauseSpeak) ? App.pauseSpeak() : 'unsupported';
      U.toast(st === 'paused' ? '已暂停，说「继续朗读」接着读' : (st === 'idle' ? '现在没有在朗读' : '这台机器不支持暂停朗读'), st === 'paused' ? 'ok' : 'warn');
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; saveDraft(''); }
      return;
    }
    if (/^(继续|接着)(朗读|念|读|读一下)?$/.test(spoken)) {
      pushHistory(text);
      const st = (typeof App !== 'undefined' && App.resumeSpeak) ? App.resumeSpeak() : 'unsupported';
      U.toast(st === 'resumed' ? '接着读' : (st === 'idle' ? '现在没有暂停的朗读' : '这台机器不支持继续朗读'), st === 'resumed' ? 'ok' : 'warn');
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; saveDraft(''); }
      return;
    }
    if (/^(停止|别|不要)(朗读|念了|读了|念|读)$/.test(spoken)) {
      pushHistory(text);
      if (typeof App !== 'undefined' && App.ACTIONS && App.ACTIONS['today.speak']) App.ACTIONS['today.speak']();
      const box = isDom() ? $('#dockInput') : null;
      if (box) { box.value = ''; saveDraft(''); }
      return;
    }
    if (busy) { U.toast('上一条还在处理', 'warn'); return; }
    /* 想投喂文件时，直接开选文件，不浪费一次模型调用 */
    if (/^(投喂|喂|导入文件|读文件|读一下文件|丢文件|拖文件|上传文件)(资料|文件)?$/.test(text.replace(/[，。！!\s]/g, ''))) {
      if (typeof Ingest !== 'undefined') { Ingest.pick(); const box = isDom() ? $('#dockInput') : null; if (box) box.value = ''; saveDraft(''); }
      return;
    }
    busy = true;
    setStatus('正在理解这句话…');
    pushHistory(text);
    const before = DB.snapshot();
    const { acts, reply, by } = await understand(text);

    let items = [];
    acts.slice(0, 6).forEach(a => {
      try {
        const r = applyOne(a);
        if (r) items.push(r);
      } catch (e) {
        items.push({ kind: 'warn', text: '这一条没处理成功：' + String(e && e.message || e).slice(0, 80) });
      }
    });
    if (!items.length && /^(done|del)$/.test((acts[0] || {}).type || '')) reply = reply || '没找到要处理的条目';
    if (items.some(i => ['event', 'task', 'edit', 'del', 'done'].indexOf(i.kind) >= 0) && typeof Engine !== 'undefined') {
      try { Engine.replan({ quiet: true }); } catch (_) { }
    }

    const undoable = items.some(i => i.kind !== 'goto' && i.kind !== 'warn');
    lastItems = items;

    const view = viewFor(acts);
    if (typeof App !== 'undefined') {
      if (view === 'calendar') {
        const d = (items.find(i => ((i.kind === 'event' || i.kind === 'edit') && i.date) || (i.kind === 'replan' && i.date)) || {}).date;
        if (d) {
          ViewCalendar._sel = d;
          ViewCalendar._y = U.fromISO(d).getFullYear();
          ViewCalendar._m = U.fromISO(d).getMonth();
        }
        App.goto('calendar');
      } else if (view) App.goto(view);
      else App.render();
    }

    showResult({ reply, items, by, undoable });
    setStatus('');
    if (undoable) rememberUndo(before);
    busy = false;
    const box = isDom() ? $('#dockInput') : null;
    if (box) { box.value = ''; box.focus(); }
    saveDraft('');
  };

  /* 本地兜底：模型挂了也先把"记一笔"和"打个卡"认出来 */
  const localQuick = (text, noMulti) => {
    const t = text.replace(/\s+/g, '');
    const out = [];

    /* 「打开设置 / 去日程 / 进入模型」：页面切换不用等模型，断网也能用 */
    const NAV = {
      今天: 'today', 今日: 'today', 日历: 'calendar', 日程: 'calendar', 任务: 'study', 学习: 'study',
      事项: 'notes', 笔记: 'notes', 记账: 'money', 账本: 'money', 习惯: 'habit', 回顾: 'stats', 统计: 'stats',
      自动排期: 'plan', 排期: 'plan', 计划: 'plan', 我的档案: 'profile', 档案: 'profile', 模型: 'model', 设置: 'settings'
    };
    const nm = t.match(/^(?:打开|进入|跳到|切到|去|到)(今天|今日|日历|日程|任务|学习|事项|笔记|记账|账本|习惯|回顾|统计|自动排期|排期|计划|我的档案|档案|模型|设置)(?:页|页面)?$/);
    if (nm && NAV[nm[1]]) out.push({ type: 'goto', view: NAV[nm[1]] });

    /* 「新建任务 写实验报告 明天 2小时」：不联网也能把任务拆出标题、截止和用时 */
    const nwt = t.match(/^(?:新建|添加|加个|加一个|记个|记一个)任务[:：]?(.+)$/);
    if (nwt) {
      let body = nwt[1];
      const dueBody = body.replace(/重复到\d{1,2}月\d{1,2}[日号]?$/, '');
      let due = '';
      const cm = dueBody.match(/(\d{1,2})月(\d{1,2})[日号]?/);
      if (cm) due = `${new Date().getFullYear()}-${U.pad2(cm[1])}-${U.pad2(cm[2])}`;
      if (!due) {
        const rel = dueBody.match(/(大后天|后天|明天|明日|今天|今日|下周末|周末|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])/);
        if (rel) due = parseRelDate(rel[1]);
      }
      /* 重复任务：每天 / 工作日 / 每周X / 每两周X / 每月N号 */
      const daily = /每天|每日/.test(body);
      const weekdays = /每(?:个)?工作日/.test(body);
      const wkT = body.match(/每(?:周|星期)([一二三四五六日天])/);
      const biT = /每(?:两|双)周/.test(body);
      const monT = body.match(/每月(\d{1,2})[日号]/);
      let repTask = '';
      if (daily) repTask = 'daily';
      else if (weekdays) repTask = 'weekdays';
      else if (biT && wkT) repTask = 'biweekly';
      else if (wkT) repTask = 'weekly';
      else if (monT) repTask = 'monthly';
      if (!due && wkT) {
        const wd = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 }[wkT[1]];
        const cur = U.fromISO(U.todayISO()).getDay();
        due = U.addDays(U.todayISO(), (wd - cur + 7) % 7);
      }
      if (!due && monT) {
        const day = Math.max(1, Math.min(28, Number(monT[1])));
        let d = U.todayISO().slice(0, 8) + U.pad2(day);
        if (d < U.todayISO()) {
          const dt = U.fromISO(d); dt.setMonth(dt.getMonth() + 1);
          d = `${dt.getFullYear()}-${U.pad2(dt.getMonth() + 1)}-${U.pad2(day)}`;
        }
        due = d;
      }
      let repUntil = '';
      const ru = body.match(/重复到(\d{1,2})月(\d{1,2})[日号]?$/);
      if (ru) repUntil = `${new Date().getFullYear()}-${U.pad2(ru[1])}-${U.pad2(ru[2])}`;
      /* 「下午五点前交报告」：除了日期，也把截止时刻拆出来 */
      const dueTimeRe = /(?:截止到|截止|在)?\s*(?:上午|下午|晚上|中午|凌晨)?\s*[零一二两三四五六七八九十\d]{1,3}\s*(?:点|[:：])\s*(?:半|一刻|三刻|整|[零一二两三四五六七八九十\d]{0,3})\s*(?:前|之前)?/;
      const dueTm = body.match(dueTimeRe);
      const dueTime = dueTm ? normTime(dueTm[0]) : '';
      let est = 60;
      const hm = body.match(/(\d+(?:\.\d+)?)(?:个)?(?:小时|h|H)/);
      const mm = body.match(/(\d+)(?:分钟|min)/);
      if (hm) est = Math.round(Number(hm[1]) * 60);
      else if (mm) est = Number(mm[1]);
      else if (/半小时/.test(body)) est = 30;
      est = Math.max(5, Math.min(2880, est));
      const pr = /紧急|最高优先/.test(body) ? 0 : /重要|优先/.test(body) ? 1 : 2;
      const title = body
        .replace(/重复到\d{1,2}月\d{1,2}[日号]?/g, '')
        .replace(/(\d{1,2})月(\d{1,2})[日号]?/g, '')
        .replace(/每月\d{1,2}[日号]?/g, '')
        .replace(/重复到\d{1,2}月\d{1,2}[日号]?$/g, '')
        .replace(/每(?:两|双)?(?:周|星期)[一二三四五六日天]?/g, '')
        .replace(/每天|每日|每(?:个)?工作日/g, '')
        .replace(/(大后天|后天|明天|明日|今天|今日|下周末|周末|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])/g, '')
        .replace(/约(?=\d+(?:\.\d+)?(?:个)?(?:小时|分钟|h|min))/g, '')
        .replace(/(\d+(?:\.\d+)?)(?:个)?(?:小时|h|H|分钟|min)/g, '')
        .replace(dueTimeRe, '')
        .replace(/半小时|紧急|最高优先|重要|优先/g, '')
        .replace(/[，,。；;]/g, ' ').trim();
      if (title) out.push({ type: 'task', title: title.slice(0, 40), due: due || U.todayISO(), dueTime: dueTime || '', est, priority: pr, repeat: repTask, repeatUntil: repUntil });
    }

    /* 「新建日程 明天 9点到10点 上课」：本地拆日期和时间，不联网也能先排上 */
    const nev = t.match(/^(?:新建|添加|加个|加一个)(?:日程|会议|会)[:：]?(.+)$/) || t.match(/^约(?:个|一个)(?:会|会议)[:：]?(.+)$/);
    if (nev) {
      let body = nev[1];
      let date = '';
      const dm2 = body.match(/(\d{1,2})月(\d{1,2})[日号]?/);
      if (dm2) date = `${new Date().getFullYear()}-${U.pad2(dm2[1])}-${U.pad2(dm2[2])}`;
      /* 「每周一 9点 上课」：没写具体日期时，从下一个周一算起 */
      const wkM = body.match(/每(?:周|星期)([一二三四五六日天])/);
      const biweekly = /每(?:两|双)周/.test(body);
      if (!date && wkM) {
        const wd = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 }[wkM[1]];
        const cur = U.fromISO(U.todayISO()).getDay();
        date = U.addDays(U.todayISO(), (wd - cur + 7) % 7);
      }
      if (!date) {
        const rel = body.match(/(大后天|后天|明天|明日|今天|今日|下周末|周末|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])/);
        if (rel) date = parseRelDate(rel[1]);
      }
      const timeRe = /(?:上午|下午|晚上|中午|凌晨)?\s*[零一二两三四五六七八九十\d]{1,3}\s*(?:点|[:：])\s*(?:半|一刻|三刻|整|[零一二两三四五六七八九十\d]{0,3})/g;
      const times = [];
      let mm2;
      while ((mm2 = timeRe.exec(body))) {
        const hm = normTime(mm2[0]);
        if (hm) times.push(hm);
      }
      let start = times[0] || '09:00';
      let end = times[1] || '';
      let durMin = 60;
      const dhm = body.match(/(\d+(?:\.\d+)?)(?:个)?(?:小时|h|H)/);
      const dmm = body.match(/(\d+)(?:分钟|min)/);
      if (dhm) durMin = Math.round(Number(dhm[1]) * 60);
      else if (dmm) durMin = Number(dmm[1]);
      else if (/半小时/.test(body)) durMin = 30;
      durMin = Math.max(5, Math.min(1440, durMin));
      if (!end) end = U.toTime(U.toMin(start) + durMin);
      if (U.toMin(end) <= U.toMin(start)) end = U.toTime(U.toMin(start) + 60);
      const cat = /课|上课|考试|讲座/.test(body) ? '课程' : /会|讨论|组会|面谈/.test(body) ? '会议' : '安排';
      /* 「在图书馆开会 / 在三教 302 上课」：把地点单独存，标题只留事情 */
      const placeM = body.match(/在\s*([^，,。；;]{1,20}?)(?=开会|上课|考试|讨论|见面|见客户|$)/);
      const place = placeM ? placeM[1].trim() : '';
      const titleBody = placeM ? body.replace(placeM[0], '') : body;
      const title = titleBody
        .replace(/(\d{1,2})月(\d{1,2})[日号]?/g, '')
        .replace(/每(?:两|双)?(?:周|星期)[一二三四五六日天]?/g, '')
        .replace(/(大后天|后天|明天|明日|今天|今日|下周末|周末|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])/g, '')
        .replace(/约(?=\d+(?:\.\d+)?(?:个)?(?:小时|分钟|h|min))/g, '')
        .replace(/(\d+(?:\.\d+)?)(?:个)?(?:小时|h|H|分钟|min)/g, '')
        .replace(/半小时/g, '')
        .replace(timeRe, '')
        .replace(/[到至~—\-]/g, ' ')
        .replace(/[，,。；;]/g, ' ').trim();
      out.push({ type: 'event', title: (title || '新日程').slice(0, 40), date: date || U.todayISO(), start, end, place, category: cat, repeatWeekly: !!wkM, repeatBiweekly: biweekly });
    }

    /* 「完成数学作业 / 数学作业做完了」：本地直接找到任务勾掉，优先于「开始做」 */
    const dm = t.match(/^(?:我)?(?:已经)?(?:完成|做完|写完|搞定|弄完)(?:了)?(.+)$/) || t.match(/^(.+?)(?:做完了|完成了|写完了|搞定了|弄完了)$/);
    if (dm && !out.length) {
      const key = dm[1].replace(/[，。,.!！?？]/g, '').trim();
      if (key.length >= 2) {
        try {
          const f = findOne(key);
          if (f && f.kind === 'task') out.push({ type: 'done', key: f.item.title });
        } catch (_) { }
      }
    }

    /* 「我现在要做数学作业 / 开始写论文 / 复习英语」：直接找到对应任务并开专注，
       不用先翻到学习页再点任务。找不到同名任务也能先开一个计时。 */
    const fm = t.match(/^(?:我)?(?:现在|马上|立刻|开始|准备|要|想|去)*(?:去)?(?:做|写|复习|背|学|弄|搞|完成|刷|练)(.+)$/);
    if (fm && !out.length) {
      const raw = fm[1].replace(/^完/, '').replace(/[，。,.!！?？]/g, '').trim();
      if (raw.length >= 2 && !/什么|啥|哪些|吗|呢|怎么|安排|计划|多久|多长时间|几点/.test(raw)) {
        const clean = (s) => String(s || '').replace(/[（(][^）)]*[）)]/g, ' ').replace(/[^\u4e00-\u9fa5a-z0-9]/gi, '').toLowerCase();
        const kw = clean(raw);
        let best = null;
        DB.state.tasks.filter(x => x.status !== 'done').forEach(x => {
          const a = clean(x.title);
          if (!a || !kw) return;
          let score = 0;
          if (a === kw) score = 100;
          else if (a.indexOf(kw) >= 0) score = 80 + Math.min(15, kw.length);
          else if (kw.indexOf(a) >= 0) score = 70 + Math.min(15, a.length);
          else {
            let n = 0;
            const seen = {};
            for (const ch of kw) { if (a.indexOf(ch) >= 0 && !seen[ch]) { seen[ch] = 1; n++; } }
            if (n >= 2) score = n;
          }
          if (score > 0 && (!best || score > best.score || (score === best.score && String(x.due || '9999') < String(best.t.due || '9999')))) best = { t: x, score };
        });
        if (best) out.push({ type: 'focus', minutes: 25, title: best.t.title, taskId: best.t.id });
        else if (/^(?:我)?(?:现在|马上|立刻|开始)/.test(t)) out.push({ type: 'focus', minutes: 25, title: raw.slice(0, 30) });
      }
    }

    /* 专注计时也能用一句话控制，不必去点悬浮胶囊 */
    if (/^(?:请|帮我)?(?:暂停|停一下|先停)(?:一下|一会儿|一会)?(?:专注|计时|番茄钟)?$/.test(t)) out.push({ type: 'focusPause' });
    else if (/^(?:请|帮我)?(?:继续|接着|恢复)(?:专注|计时|番茄钟)?$/.test(t)) out.push({ type: 'focusResume' });
    else if (/^(?:请|帮我)?(?:结束|停止|关掉|取消)(?:专注|计时|番茄钟)?$/.test(t)) out.push({ type: 'focusEnd' });

    /* 某天不排期：明天没空 / 周六全天有事 / 后天别排了 */
    const bm = t.match(/^(明天|后天|今天|周末|这个?周末|本周末|下个?周末|下下个?周末|上(?:个|上)?个?周末|月底|下个月底|下下个月底|周[一二三四五六日天]|下周[一二三四五六日天]|\d{1,2}[月\/.-]\d{1,2}[日号]?)(?:全天)?(?:都)?(?:没空|有事|不排|别排|不要排|不安排)(?:了|吧)?$/);
    if (bm) {
      const d = parseRelDate(bm[1]) || U.todayISO();
      out.push({ type: 'busy', date: d, off: true });
    }
    const um = t.match(/^(明天|后天|今天|周末|这个?周末|本周末|下个?周末|下下个?周末|上(?:个|上)?个?周末|月底|下个月底|下下个月底|周[一二三四五六日天]|下周[一二三四五六日天]|\d{1,2}[月\/.-]\d{1,2}[日号]?)(?:恢复|可以)(?:排期|安排|排)(?:了|吧)?$/);
    if (um) {
      const d = parseRelDate(um[1]) || U.todayISO();
      out.push({ type: 'busy', date: d, off: false });
    }
    /* 连续几天不排：20 号到 25 号回家 / 明天到周六都没空 */
    const br = t.match(/^(?:从)?(今天|明天|后天|周末|这个?周末|本周末|下个?周末|下下个?周末|上(?:个|上)?个?周末|月底|下个月底|下下个月底|周[一二三四五六日天]|下周[一二三四五六日天]|\d{1,2}[月\/.-]\d{1,2}[日号]?)(?:到|至|~|-)(今天|明天|后天|周末|这个?周末|本周末|下个?周末|下下个?周末|上(?:个|上)?个?周末|月底|下个月底|下下个月底|周[一二三四五六日天]|下周[一二三四五六日天]|\d{1,2}[月\/.-]\d{1,2}[日号]?)(?:都)?(?:没空|有事|不排|别排|不要排|不安排)(?:了|吧)?$/);
    if (br) {
      const d0 = parseRelDate(br[1]) || U.todayISO();
      const d1 = parseRelDate(br[2]) || d0;
      out.push({ type: 'busy', date: d0, end: d1, off: true });
    }

    /* 改期：把组会改到后天下午四点 / 论文延到 20 号 / 英语任务挪到明天 */
    const em = t.match(/^(?:请|帮我|帮忙)?(?:把)?(.{1,24}?)(?:改|挪|移|调|推|延|顺延|推迟|提前)到?(.+)$/);
    if (em && !/^(这|那|怎|为什么|怎么)/.test(em[1])) {
      const target = em[1].replace(/[，。,.!！?？]/g, '').trim();
      const rest = em[2];
      const date = parseRelDate(rest) || '';
      const start = /(点|:|时)/.test(rest) ? (normTime(rest) || '') : '';
      if (target && (date || start)) out.push({ type: 'edit', target, date, start, dueTime: start });
    }

    /* 改优先级：英语任务改高优先 / 把论文设成中优先 */
    const pm = t.match(/^(?:请|帮我|帮忙)?(?:把)?(.{1,24}?)(?:改|调|设|标)到?(?:成|为)?(高|中|低)(?:优先|优先级)?$/);
    if (pm) out.push({ type: 'edit', target: pm[1].replace(/[，。,.!！?？]/g, '').trim(), priority: { 高: 0, 中: 1, 低: 2 }[pm[2]] });

    /* 到点提醒：10 分钟后提醒我喝水 / 明天九点提醒我拿材料 */
    const rm = t.match(/^(?:请|帮我)?(?:在)?(\d{1,3})\s*分钟后(?:提醒我|提醒一下|叫我)(.+)$/);
    if (rm) {
      const d = new Date(Date.now() + Math.max(1, Number(rm[1])) * 60000);
      out.push({ type: 'note', title: rm[2].replace(/[，。,.!！?？]/g, '').slice(0, 60) || '到点提醒', remindAt: `${U.isoDate(d)} ${U.pad2(d.getHours())}:${U.pad2(d.getMinutes())}` });
    } else {
      const rt = t.match(/^(?:请|帮我)?(?:在)?(.{1,12}?)(?:提醒我|提醒一下|叫我)(.+)$/);
      if (rt) {
        const when = rt[1], what = rt[2].replace(/[，。,.!！?？]/g, '').slice(0, 60);
        const dIso = parseRelDate(when);
        const hhmm = normTime(when);
        if (what && (dIso || hhmm)) out.push({ type: 'note', title: what, remindAt: `${dIso || U.todayISO()} ${hhmm || '09:00'}` });
      }
    }

    /* 休息：休息 10 分钟 / 歇一会儿 */
    const rst = t.match(/^(?:我)?(?:要|想|先)?(?:休息|歇)(?:一下|一会儿|一会)?(?:(\d{1,2})分钟)?(?:吧|了)?$/);
    if (rst) out.push({ type: 'rest', minutes: rst[1] ? Number(rst[1]) : 5 });

    /* 记一笔：花了 25、打车 25 块、收入 3000 生活费、午饭 18 元 */
    const m = t.match(/(收入|收到|进账|花了|花|付了|付|买了|消费|支出|报销)?(\d+(?:\.\d{1,2})?)(元|块钱|块|rmb|RMB)?/);
    const isMoney = /(花了|花|付了|付|买了|消费|支出|收入|收到|进账|报销|块钱|块|元)/.test(t) && m && Number(m[2]) > 0;
    if (isMoney) {
      const inc = /(收入|收到|进账|报销|发了|工资)/.test(t);
      const CAT = [
        [/打车|地铁|公交|高铁|火车|机票|加油|停车|滴滴|骑车/, '交通'],
        [/饭|午饭|晚饭|早饭|早餐|午餐|晚餐|外卖|奶茶|咖啡|吃|食堂|水果|零食/, '餐饮'],
        [/书|课|学费|资料|打印|文具|考试|报名/, '学习'],
        [/药|医院|挂号|看病|体检/, '医疗'],
        [/房租|水费|电费|网费|话费|物业/, '居住'],
        [/衣服|鞋|超市|日用品|淘宝|购物|快递/, '购物'],
        [/电影|游戏|演出|门票|ktv|唱歌|旅游/, '娱乐'],
        [/生活费|工资|奖|红包|补贴|报销/, inc ? '工资' : '其他']
      ];
      let cat = '';
      for (let i = 0; i < CAT.length; i++) if (CAT[i][0].test(t)) { cat = CAT[i][1]; break; }
      if (inc && cat === '交通') cat = '其他';
      if (inc && (cat === '餐饮' || cat === '学习' || cat === '医疗' || cat === '居住' || cat === '购物' || cat === '娱乐')) cat = '其他';
      let note = t.replace(/(收入|收到|进账|花了|花|付了|付|买了|消费|支出|报销)/g, '')
        .replace(/\d+(\.\d{1,2})?/g, '').replace(/(元|块钱|块|rmb|RMB)/g, '').replace(/[，。,.!！?？]/g, '');
      out.push({ type: 'money', kind: inc ? 'in' : 'out', amount: Number(m[2]), cat: cat || '其他', note: note.slice(0, 20) });
    }

    /* 打卡：打卡 背单词 / 今天跑步了 / 背单词打卡 */
    const ck = t.match(/^(?:打卡|完成)[:：]?(.+)$/) || t.match(/^(.+?)(?:打卡|已完成|完成了)$/) || t.match(/^今天(.+?)(?:了)$/);
    if (ck && DB.state.habits.length) {
      const name = ck[1].replace(/[，。,.!！?？]/g, '');
      const h = DB.state.habits.find(x => x.name === name) || DB.state.habits.find(x => name.indexOf(x.name) >= 0 || x.name.indexOf(name) >= 0);
      if (h) out.push({ type: 'check', name: h.name });
    }

    /* 倒数日：「记一下 12 月 20 日答辩」「还有 30 天考研」「妈妈生日 3 月 5 日」 */
    const cdN = t.match(/^(?:距离|离)?(?:还有|剩|剩下)\s*(\d{1,4})\s*天\s*(.+)$/)
      || t.match(/^(?:距离|离)?(.{1,16}?)(?:还有|剩|剩下)\s*(\d{1,4})\s*天$/)
      || t.match(/^(.+?)\s*倒计时\s*(\d{1,4})\s*天$/);
    if (cdN && !out.length) {
      const days = Number(/^\d+$/.test(cdN[1]) ? cdN[1] : cdN[2]);
      const title = String((/^\d+$/.test(cdN[1]) ? cdN[2] : cdN[1]) || '').replace(/^(?:距离|离)/, '').replace(/[，。,.!！?？]/g, '').trim();
      if (days >= 0 && days <= 3650 && title) {
        out.push({ type: 'countdown', title: title.slice(0, 24), date: U.addDays(U.todayISO(), days), yearly: false, icon: /考试|考研|答辩|考公|雅思|托福/.test(title) ? '🎯' : '📌' });
      }
    }
    const cd = t.match(/(\d{4}[-\/])?(\d{1,2})\s*[月\/.-]\s*(\d{1,2})\s*[日号]?/);
    const cdWord = /(倒数|还有.{0,6}天|记一下|提醒我|重要|考试|答辩|生日|纪念日|毕业|deadline|截止)/.test(t);
    if (cd && cdWord) {
      const y = cd[1] ? Number(cd[1].replace(/[^\d]/g, '')) : new Date().getFullYear();
      const mo = Number(cd[2]), da = Number(cd[3]);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        const iso = y + '-' + U.pad2(mo) + '-' + U.pad2(da);
        const yearly = /生日|纪念日|周年/.test(t);
        let title = t.replace(/^(记一下|帮我记一下|提醒我|还有|倒数)/, '')
          .replace(/(\d{4}[-\/])?\d{1,2}\s*[月\/.-]\s*\d{1,2}\s*[日号]?/g, '')
          .replace(/(还有|剩下)?\s*\d+\s*天/g, '')
          .replace(/[，。,.!！?？]/g, '').replace(/(生日|纪念日)$/, '$1').trim();
        if (!title) title = yearly ? '纪念日' : '重要日子';
        out.push({ type: 'countdown', title: title.slice(0, 24), date: iso, yearly: yearly, icon: /生日/.test(t) ? '🎂' : /考试|答辩/.test(t) ? '🎓' : '📌' });
      }
    }
    /* 「新建事项 12月20日 交材料」：显式建事项，日期会存成截止 */
    const nnt = t.match(/^(?:新建|添加|加个|加一个|记个|记一个)事项[:：]?(.+)$/);
    if (nnt) {
      const body = nnt[1].replace(/[，。,.!！?？]$/, '').trim();
      if (body) {
        let due = '';
        const cm2 = body.match(/(\d{1,2})月(\d{1,2})[日号]?/);
        if (cm2) due = `${new Date().getFullYear()}-${U.pad2(cm2[1])}-${U.pad2(cm2[2])}`;
        if (!due) {
          const rel2 = body.match(/(大后天|后天|明天|明日|今天|今日|下周末|周末|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])/);
          if (rel2) due = parseRelDate(rel2[1]);
        }
        const title2 = body
          .replace(/(\d{1,2})月(\d{1,2})[日号]?/g, '')
          .replace(/(大后天|后天|明天|明日|今天|今日|下周末|周末|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天])/g, '')
          .replace(/[，,。；;]/g, ' ').trim();
        out.push({ type: 'note', title: (title2 || body).slice(0, 40), content: body, due, tags: ['随手记'] });
      }
    }

    /* 「新建习惯 每天喝水 / 每周三次跑步」：不用先去习惯页，直接建 */
    const nh = t.match(/^(?:新建|添加|加个|加一个)习惯[:：]?(.+)$/);
    if (nh) {
      const body = nh[1].replace(/[，。,.!！?？]$/, '').trim();
      if (body) {
        const targetM = body.match(/每周\s*([1-7一二三四五六七])\s*次/);
        const target = targetM
          ? ({ 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7 }[targetM[1]] || Number(targetM[1]) || 3)
          : 7;
        const name = body.replace(/^每天|^每日|^每周[1-7一二三四五六七]次|^每周/, '').replace(/[，,。；;]/g, ' ').trim();
        if (name) out.push({ type: 'habit', name: name.slice(0, 20), target: Math.max(1, Math.min(7, target)), icon: /水|喝/.test(name) ? '💧' : /跑|走|运动/.test(name) ? '🏃' : /书|读|单词/.test(name) ? '📖' : '✅' });
      }
    }

    /* 随手记：「记一下买打印机」「备忘：周三带材料」——没带日期就存成事项 */
    const nt = t.match(/^(?:记一下|记下|记个事|备忘|记录一下|记录)[:：]?(.+)$/);
    if (nt && !out.length) {
      const body = nt[1].replace(/[，。,.!！?？]$/, '').trim();
      if (body && !/(\d{1,2})\s*[月\/.-]\s*(\d{1,2})/.test(body)) {
        out.push({ type: 'note', title: body.slice(0, 40), content: body, tags: ['随手记'] });
      }
    }
    /* 「明天下午三点开会，周五交论文约3小时」：一句话里有会也有任务，本地也拆成两条。
       只在没有显式口令、并且逗号两侧确实一边像日程、一边像任务时才动手，避免误伤普通句子。 */
    if (!noMulti && !out.length) {
      const clauses = t.split(/[，,；;]/).map(x => x.trim()).filter(Boolean);
      if (clauses.length >= 2 && clauses.length <= 4) {
        const acts = [];
        let miss = 0;
        clauses.forEach(c => {
          const asEvent = /(开会|会议|组会|上课|考试|面试|讲座|聚会|活动|看病|约见|面谈|见客户|拜访)/.test(c)
            && /(点|[:：]\s*\d|上午|下午|晚上|中午)/.test(c);
          /* 任务侧要有「做事」的词 + 时间/截止/时长信号，避免把「今天很累」「想早点睡」当成任务 */
          const asTask = /(作业|论文|报告|材料|复习|预习|背|写|做|交|整理|准备|完成|买|练|读|听|任务|笔记|实验|项目|申请|填表|打印|打扫|洗|运动|跑步)/.test(c)
            && /(明天|后天|今天|今日|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}|\d{1,2}[日号]|\d{1,2}点|小时|分钟|半小时|截止|之前)/.test(c);
          if (!asEvent && !asTask) { miss++; return; }
          const one = localQuick((asEvent ? '新建日程 ' : '新建任务 ') + c, true) || [];
          if (!one.length) { miss++; return; }
          one.forEach(a => { if (a.type === 'event' || a.type === 'task') acts.push(a); });
        });
        if (!miss && acts.length >= 2 && acts.length === clauses.length) out.push(...acts);
      }
    }
    return out;
  };

  /* 让模型把一句话变成操作；模型不可用时退回本地规则 */
  const understand = async (text) => {
    /* 专注类的口令走本地规则：不用等模型，也不会因为模型额度用完就失灵 */
    try {
      const q = localQuick(text);
      if (q.length && q.every(a => /^(focus|focusPause|focusResume|focusEnd|done|rest|busy|money|check|note|countdown|goto|task|event|habit)$/.test(String(a.type)))) {
        return { acts: q, reply: '', by: '本地规则' };
      }
    } catch (_) { }
    try {
      if (!LLM.route().length) throw new Error('NO_MODEL');
      const r = await LLM.call({
        system: SYS,
        user: JSON.stringify({ 指令: text, 参考: contextPacket() }),
        json: true, temperature: 0.2, maxTokens: 900, purpose: '一句话指令'
      });
      const o = U.parseJSONLoose(r.text);
      if (!o || (!Array.isArray(o.actions) && typeof o.reply !== 'string')) throw new Error('返回不是 JSON');
      return {
        acts: Array.isArray(o.actions) ? o.actions : [],
        reply: String(o.reply || '').slice(0, 200),
        by: r.provider.name
      };
    } catch (e) {
      if (isQuestion(text)) {
        try { return { acts: [], reply: localAnswer(text), by: '本地规则' }; } catch (_) { }
      }
      let acts = [];
      try {
        const quick = localQuick(text);
        acts = (quick.length ? quick : Planner.parseMulti(text).map(itemToAction)).slice(0, 6);
      } catch (_) { acts = []; }
      return { acts, reply: acts.length ? '模型暂时用不了，已按本地规则处理。' : '没太听懂，换个说法试试，或者点「详细填写」。', by: '本地规则' };
    }
  };

  /* 给 AI 对话用：一次执行多条操作，返回可读结果；所有改动合成一步撤销 */
  const execute = (acts) => {
    const list = Array.isArray(acts) ? acts.slice(0, 8) : [];
    if (!list.length) return { items: [], undoable: false };
    const before = DB.snapshot();
    const items = [];
    list.forEach(a => {
      try {
        const r = applyOne(a);
        if (r) items.push(r);
      } catch (e) {
        items.push({ kind: 'warn', text: '这一条没处理成功：' + String(e && e.message || e).slice(0, 80) });
      }
    });
    const changed = items.some(i => i && i.kind !== 'goto' && i.kind !== 'warn');
    if (changed && typeof Engine !== 'undefined') {
      try { Engine.replan({ quiet: true }); } catch (_) { }
    }
    if (changed) rememberUndo(before);
    try { if (typeof App !== 'undefined') App.render(); } catch (_) { }
    const go = items.find(i => i && i.kind === 'goto');
    if (go && typeof App !== 'undefined' && App.goto) {
      try { App.goto(go.view); } catch (_) { }
    }
    return { items, undoable: changed };
  };

  const undo = () => {
    const s = undoStack.pop();
    if (!s) { U.toast('没有可撤销的改动了', 'warn'); return; }
    if (DB.restore(s)) {
      const box = $('#dockResult'); if (box) box.classList.remove('on');
      if (typeof App !== 'undefined') App.render();
      U.toast(undoStack.length ? `已撤销上一步，还能再撤销 ${undoStack.length} 步` : '已撤销刚才的改动', 'ok');
    } else {
      rememberUndo(s);
      U.toast('撤销失败', 'err');
    }
  };

  /* 点结果里的某一条，直接打开它的编辑表单 */
  const openResult = (kind, id) => {
    const r = $('#dockResult'); if (r) r.classList.remove('on');
    if (!id) return;
    if (kind === 'event') {
      const ev = DB.state.events.find(x => x.id === id);
      if (!ev || typeof ViewCalendar === 'undefined') return;
      ViewCalendar._sel = ev.date;
      ViewCalendar._y = U.fromISO(ev.date).getFullYear();
      ViewCalendar._m = U.fromISO(ev.date).getMonth();
      App.goto('calendar');
      setTimeout(() => { try { ViewCalendar.openForm(id); } catch (_) { } }, 80);
      return;
    }
    if (kind === 'task') {
      if (typeof ViewStudy === 'undefined') return;
      App.goto('study');
      setTimeout(() => { try { ViewStudy.openForm(id); } catch (_) { } }, 80);
      return;
    }
    if (kind === 'note') {
      if (typeof ViewNotes === 'undefined') return;
      App.goto('notes');
      setTimeout(() => { try { ViewNotes.openForm(id); } catch (_) { } }, 80);
    }
  };

  /* 给别的模块（资料解析、批量导入）用：直接挂一条可撤销的结果 */
  /* 一键把撞车的日程挪到建议空档 */
  const useSlot = (el) => {
    const id = el.dataset.dockSlot;
    const ev = DB.state.events.find(x => x.id === id);
    if (!ev) { U.toast('这条日程已经不在了', 'warn'); return; }
    const date = el.dataset.date, start = el.dataset.start, end = el.dataset.end;
    if (!date || !start || !end) return;
    DB.updateEvent(id, { date, start, end });
    try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
    const r = $('#dockResult'); if (r) r.classList.remove('on');
    if (typeof ViewCalendar !== 'undefined') {
      ViewCalendar._sel = date;
      ViewCalendar._y = U.fromISO(date).getFullYear();
      ViewCalendar._m = U.fromISO(date).getMonth();
    }
    if (typeof App !== 'undefined') App.goto('calendar');
    U.toast(`已挪到 ${U.fmtShort(date)} ${start}–${end}`, 'ok', 4500);
  };

  const notifyUndo = (snapshot, text, by) => {
    if (!snapshot) { showResult({ reply: text, items: [], by: by || '资料解析', undoable: false }); return; }
    rememberUndo(snapshot);
    showResult({ reply: text, items: [], by: by || '资料解析', undoable: true });
  };

  /* ---------------- 界面 ---------------- */
  const setStatus = (txt) => {
    if (!isDom()) return;
    const s = $('#dockStatus');
    if (!s) return;
    if (!txt) { s.classList.remove('on'); s.innerHTML = ''; return; }
    s.innerHTML = '<span class="spin dark"></span> ' + U.esc(txt);
    s.classList.add('on');
    const send = $('#dockSend');
    if (send) send.disabled = !!txt;
  };

  const setListening = (on) => {
    listening = on;
    const mic = $('#dockMic');
    if (mic) mic.classList.toggle('rec', on);
    if (on) setStatus('在听…说完自动执行');
    else setStatus('');
  };

  const voiceHelp = (err) => {
    const map = {
      'not-allowed': '浏览器没给麦克风权限（file:// 页面常被限），或声卡被占用。',
      'service-not-allowed': '这个浏览器所在的网络连不上语音服务。',
      network: '连不上浏览器的语音识别服务（需要访问 Google 的接口，国内网络常常不通）。',
      'no-speech': '没听到声音，再试一次。',
      aborted: ''
    };
    const why = map[err] || '浏览器语音识别没能启动。';
    if (err === 'aborted') return;
    U.modal({
      title: '语音输入怎么用',
      body: `<div style="font-size:13px;line-height:1.9;color:var(--text-2)">
        ${why ? `<p style="color:var(--danger)">${U.esc(why)}</p>` : ''}
        <p class="mt12"><b style="color:var(--text)">更稳的办法：用 Windows 自带的听写</b><br>
        1. 把光标点进下方输入框；<br>
        2. 按 <b>Win + H</b>，屏幕上方会弹出听写条；<br>
        3. 直接说话，字会自己出现在输入框里，说完按回车。</p>
        <p class="mt12 muted">Windows 听写走系统语音服务，不依赖网络插件，也不受浏览器限制；中英文都能识别。</p>
      </div>`,
      footer: `<button class="btn btn-primary" data-modal-close>知道了</button>`
    });
  };

  /* 桌面版在软件里直接录音，再用讯飞听写转文字；不依赖 Win+H 那个悬浮条 */
  let micStream = null, micRec = null, micChunks = [], micStopTimer = null, micTick = null, micSec = 0;
  let micAC = null, micSrc = null, micAna = null, micVAD = null, micSpeech = false, micQuiet = 0, micLoud = 0;
  const stopMic = () => {
    if (micStopTimer) { clearTimeout(micStopTimer); micStopTimer = null; }
    if (micTick) { clearInterval(micTick); micTick = null; }
    if (micVAD) { clearInterval(micVAD); micVAD = null; }
    if (micAC) { try { micAC.close(); } catch (_) { } micAC = null; micSrc = null; micAna = null; }
    micSpeech = false; micQuiet = 0; micLoud = 0;
    if (micStream) { try { micStream.getTracks().forEach(t => t.stop()); } catch (_) { } micStream = null; }
    micRec = null;
  };
  const startInAppVoice = async () => {
    if (micRec && micRec.state === 'recording') { try { micRec.stop(); } catch (_) { } return true; }
    if (typeof ASR === 'undefined' || !ASR.available()) return false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      U.toast('没拿到麦克风权限，改用系统听写', 'warn', 4000);
      return false;
    }
    const box = $('#dockInput');
    micChunks = [];
    const mime = window.MediaRecorder && MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    try {
      micRec = mime ? new MediaRecorder(micStream, { mimeType: mime }) : new MediaRecorder(micStream);
    } catch (e) {
      stopMic();
      U.toast('这台电脑的录音组件不可用，改用系统听写', 'warn', 4000);
      return false;
    }
    micRec.ondataavailable = (e) => { if (e.data && e.data.size) micChunks.push(e.data); };
    micRec.onstop = async () => {
      const typ = (micRec && micRec.mimeType) || 'audio/webm';
      stopMic();
      setListening(false);
      const blob = new Blob(micChunks, { type: typ });
      micChunks = [];
      if (!blob.size) { U.toast('没有录到声音，再试一次', 'warn'); return; }
      const auto = DB.state.settings.voiceAuto !== false;
      setStatus('正在把刚才的话转成文字…');
      try {
        const t = await ASR.transcribe(new File([blob], '语音.webm', { type: typ }), s => setStatus(s));
        setStatus('');
        if (!t) { U.toast('没听出文字，再说一次或换系统听写', 'warn', 5000); return; }
        if (box) { box.value = t; box.dispatchEvent(new Event('input', { bubbles: true })); }
        U.toast('听出来了：' + t.slice(0, 40), 'ok', 3500);
        if (auto && box) run(box.value);
      } catch (e) {
        setStatus('');
        U.toast('转文字失败：' + String(e.message || e).slice(0, 60), 'warn', 5000);
      }
    };
    micRec.start();
    setListening(true);
    micSec = 0;
    setStatus('在听… 0s / 60s，松手、按回车或再点一下结束');
    if (micTick) clearInterval(micTick);
    micTick = setInterval(() => {
      if (!micRec || micRec.state !== 'recording') { if (micTick) { clearInterval(micTick); micTick = null; } return; }
      micSec++;
      setStatus(`在听… ${micSec}s / 60s，松手、按回车或再点一下结束`);
    }, 1000);
    micStopTimer = setTimeout(() => { if (micRec && micRec.state === 'recording') { try { micRec.stop(); } catch (_) { } } }, 60000);
    return true;
  };

  const startWindowsVoice = () => {
    /* 桌面版：直接用 Windows 系统听写，识别走本机语音服务，比浏览器接口稳得多 */
    if (window.ZxtDesk && window.ZxtDesk.dictate) {
      const box = $('#dockInput');
      if (box) box.focus();
      const auto = DB.state.settings.voiceAuto !== false;
      byDictation = auto;
      if (dictateTimer) clearTimeout(dictateTimer);
      /* 听写期间如果一直没开口，90 秒后自动退出，避免下次打字被误提交 */
      dictateTimer = setTimeout(() => { byDictation = false; }, 90000);
      window.ZxtDesk.dictate();
      U.toast(auto ? '已打开 Windows 听写：说完停顿 3 秒会自动执行，按回车也能立刻执行' : '已打开 Windows 听写：说完按回车执行', 'ok', 6000);
      if (auto) setStatus('听写中 · 停顿 3 秒自动执行');
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { voiceHelp('unsupported'); return; }
    if (listening && rec) { try { rec.stop(); } catch (_) { } return; }
    const box = $('#dockInput');
    try {
      rec = new SR();
      rec.lang = 'zh-CN';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      rec.onstart = () => setListening(true);
      rec.onresult = (e) => {
        let txt = '', final = false;
        for (let i = 0; i < e.results.length; i++) {
          txt += e.results[i][0].transcript;
          if (e.results[i].isFinal) final = true;
        }
        if (box) box.value = txt.replace(/\s+/g, '');
        if (final) { setListening(false); if (box && box.value.trim()) run(box.value); }
      };
      rec.onerror = (e) => { setListening(false); voiceHelp(e.error); };
      rec.onend = () => setListening(false);
      rec.start();
    } catch (e) { setListening(false); voiceHelp('start'); }
  };

  const startVoice = () => {
    if (micRec && micRec.state === 'recording') { try { micRec.stop(); } catch (_) { } return; }
    /* 桌面版优先在软件内录音 + 讯飞听写；失败再退回 Windows 听写 */
    if (window.ZxtDesk && typeof ASR !== 'undefined' && ASR.available()) {
      startInAppVoice().then((ok) => { if (!ok) startWindowsVoice(); });
      return;
    }
    startWindowsVoice();
  };

  const pushHistory = (t) => {
    if (history[history.length - 1] !== t) history.push(t);
    history = history.slice(-30);
    try { localStorage.setItem(HKEY, JSON.stringify(history)); } catch (_) { }
  };

  const loadHistory = () => {
    try { history = JSON.parse(localStorage.getItem(HKEY) || '[]') || []; } catch (_) { history = []; }
  };

  const chips = () => {
    const t = U.todayISO();
    const tomorrow = U.addDays(t, 1);
    const pick = [
      `明天 15:00-16:00 小组会议`,
      `周五前交论文初稿 大约 3 小时`,
      `每周三 14:00-17:00 实验课`,
      `今天还有什么没做完？`,
      `记一下 12 月 25 日圣诞节`
    ];
    const h = DB.state.habits[0];
    if (h && !DB.isChecked(h.id, t)) pick[3] = `${h.name}打卡`;
    const p = DB.state.profile || {};
    if (!(p.constraints || []).length) pick[2] = '每周三 14:00-17:00 实验课';
    if ((DB.state.countdowns || []).length) pick[4] = '花了 15 块买奶茶';
    return pick;
  };

  const focus = () => {
    const box = $('#dockInput');
    if (!box) return;
    box.focus();
    box.select();
  };

  /* ---------------- 初始化 ---------------- */
  const bind = () => {
    const form = $('#dockForm');
    const box = $('#dockInput');
    if (!form || !box) return;
    /* 上次没发出去的话还在：关软件、切页面都不丢 */
    try { const d = localStorage.getItem(DKEY); if (d && !box.value) box.value = d; } catch (_) { }
    box.addEventListener('input', () => saveDraft(box.value));

    form.addEventListener('submit', e => { e.preventDefault(); if (composing) return; run(box.value); });
    const micBtn = $('#dockMic');
    let micPressAt = 0, micPressStarted = false, micHoldStopped = false;
    /* 按住说话：按下开始，松手结束；轻点一下则保持录音，再点一下结束 */
    micBtn.addEventListener('pointerdown', e => {
      if (e.button && e.button !== 0) return;
      micPressAt = Date.now();
      if (micRec && micRec.state === 'recording') return;
      micPressStarted = true;
      setTimeout(() => { micPressStarted = false; }, 900);
      if (window.ZxtDesk && typeof ASR !== 'undefined' && ASR.available()) {
        startInAppVoice().then((ok) => { if (!ok) startWindowsVoice(); });
      } else startWindowsVoice();
    });
    micBtn.addEventListener('pointerup', () => {
      if (micRec && micRec.state === 'recording' && Date.now() - micPressAt >= 450) {
        micHoldStopped = true;
        setTimeout(() => { micHoldStopped = false; }, 900);
        try { micRec.stop(); } catch (_) { }
      }
    });
    micBtn.addEventListener('pointercancel', () => {
      if (micRec && micRec.state === 'recording') { try { micRec.stop(); } catch (_) { } }
    });
    micBtn.addEventListener('click', () => {
      if (micPressStarted) { micPressStarted = false; return; }
      if (micHoldStopped) { micHoldStopped = false; return; }
      startVoice();
    });
    $('#dockClose') && $('#dockClose').addEventListener('click', () => { box.value = ''; box.blur(); saveDraft(''); });

    /* 中文输入法：选词的回车不能当提交，否则会把半截句子发出去 */
    box.addEventListener('compositionstart', () => { composing = true; });
    box.addEventListener('compositionend', () => { setTimeout(() => { composing = false; }, 0); });

    /* 听写自动执行：说完停顿 3 秒就提交，不用再回来点按钮或按回车。
       只在「刚点过麦克风」的这一轮生效；手动打字不会触发。 */
    box.addEventListener('input', () => {
      if (!byDictation || composing) return;
      if (dictateTimer) clearTimeout(dictateTimer);
      if (box.value.trim().length < 3) return;
      dictateTimer = setTimeout(() => {
        if (!byDictation || busy) return;
        const txt = box.value.trim();
        if (txt.length < 3) return;
        byDictation = false;
        setStatus('');
        if (!busy) run(txt);
      }, 3000);
    });

    let idx = history.length;
    box.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229 || composing) return;
      if (micRec && micRec.state === 'recording' && e.key === 'Enter') {
        e.preventDefault();
        try { micRec.stop(); } catch (_) { }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (dictateTimer) clearTimeout(dictateTimer);
        byDictation = false;
        if (!busy) run(box.value);
        return;
      }
      if (e.key === 'ArrowUp' && !box.value.trim()) {
        if (!history.length) return;
        e.preventDefault();
        idx = history.length;
        idx = Math.max(0, idx - 1);
        box.value = history[idx] || '';
        saveDraft(box.value);
        box.setSelectionRange(box.value.length, box.value.length);
      } else if (e.key === 'ArrowDown' && idx < history.length - 1) {
        e.preventDefault();
        idx++;
        box.value = history[idx] || '';
        saveDraft(box.value);
      } else if (e.key === 'Escape') {
        box.value = ''; box.blur(); saveDraft('');
      }
    });

    const root = $('#dock');
    /* 底部输入条是浮层，高度会随字号、窗口宽度和提示行变化。
       按它的真实高度给内容留白，滚到底时最后一张卡不会被压住。 */
    const viewEl = document.getElementById('view');
    const fitDock = () => {
      if (!root || !viewEl) return;
      const h = root.getBoundingClientRect().height;
      if (h > 0) viewEl.style.paddingBottom = Math.ceil(h + 26) + 'px';
      if (box) {
        const ph = window.innerWidth <= 900
          ? '说一句：明天三点开会，周五交论文 3 小时'
          : '说一句：明天下午三点开会，周五交论文约 3 小时 · 也可以问：接下来做什么';
        if (box.placeholder !== ph) box.placeholder = ph;
      }
    };
    fitDock();
    window.addEventListener('resize', fitDock);
    if (window.ResizeObserver) {
      try { new ResizeObserver(fitDock).observe(root); } catch (_) { }
    }
    root.addEventListener('click', e => {
      if (e.target.closest('[data-dock-copy]')) {
        if (lastReply) U.copyText(lastReply).then(ok => U.toast(ok ? '回答已复制' : '复制失败，可以手动选中文字', ok ? 'ok' : 'warn'));
        return;
      }
      if (e.target.closest('[data-dock-undo]')) { undo(); return; }
      if (e.target.closest('[data-dock-close]')) { const r = $('#dockResult'); if (r) r.classList.remove('on'); return; }
      const slotBtn = e.target.closest('[data-dock-slot]');
      if (slotBtn) { useSlot(slotBtn); return; }
      const op = e.target.closest('[data-dock-open]');
      if (op) { const p = String(op.dataset.dockOpen || '').split(':'); openResult(p[0], p.slice(1).join(':')); return; }
      const chip = e.target.closest('[data-dock-chip]');
      if (chip) { box.value = chip.dataset.dockChip; box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    });

    /* 建议条 */
    const hint = $('#dockHints');
    if (hint) hint.innerHTML = chips().map(c => `<button class="dock-chip" data-dock-chip="${U.esc(c)}">${U.esc(c)}</button>`).join('');

    /* 全局快捷键 */
    document.addEventListener('keydown', e => {
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
      if (document.querySelector('.modal-mask')) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (micRec && micRec.state === 'recording' && e.key === 'Enter') {
        e.preventDefault();
        try { micRec.stop(); } catch (_) { }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); focus(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); return; }
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        const views = ['today', 'calendar', 'study', 'notes', 'money', 'habit', 'stats', 'plan', 'profile'];
        e.preventDefault();
        if (typeof App !== 'undefined') App.goto(views[Number(e.key) - 1]);
        return;
      }
      if (e.altKey && e.key === '0') { e.preventDefault(); if (typeof App !== 'undefined') App.goto('model'); return; }
      if (e.key === '/' && !typing) { e.preventDefault(); focus(); }
    });

    window.addEventListener('focus', () => { });
  };

  const init = () => {
    loadHistory();
    bind();
  };

  return { init, run, understand, undo, execute, SYS, focus, applyOne, viewFor, itemToAction, localQuick, localAnswer, isQuestion, contextPacket, normDate, normTime, parseRelDate, notifyUndo, showResult };
})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => Dock.init());
}