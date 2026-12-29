/* 本地 API 的 REST 专用处理（get_task / list_events 及 v5.85 的增删改）：node tests/api-rest.test.js
   把 app/js/api.js 放进最小替身环境里跑：只替换 U / DB 两个全局，window 给一个空对象。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'api.js'), 'utf8');

const D = 86400000;
const pad = n => String(n).padStart(2, '0');
const toISO = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const fromISO = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(NaN); };

/* 生成 id 从 101 开始，避免和下面手写的 fixture id（tk_1 / ev_1 …）撞车 */
let uidSeq = 100;
const U = {
  todayISO: () => '2026-12-29',
  addDays: (s, n) => { const d = fromISO(s); d.setDate(d.getDate() + n); return toISO(d); },
  weekday: s => fromISO(s).getDay(),
  fromISO,
  isoDate: d => toISO(d),
  diffDays: (a, b) => Math.round((fromISO(a) - fromISO(b)) / D),
  fmtCN: s => s,
  toMin: t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; },
  toTime: n => pad(Math.floor(n / 60)) + ':' + pad(n % 60),
  uid: p => p + '_' + (++uidSeq)
};

const state = {
  settings: { moneyBudget: 1500 },
  tasks: [
    { id: 'tk_1', title: '写实验报告', course: '数据结构', status: 'todo', due: '2026-12-31', est: 90, priority: 0,
      steps: [{ title: '查资料', t: '查资料', done: true }, { title: '写正文', t: '写正文', done: false }],
      desc: '3000 字', created: 1700000000000, updatedAt: 1700000001000, pomodoro: 2 },
    { id: 'tk_2', title: '背单词', course: '英语', status: 'done', due: '2026-12-28', est: 30, doneAt: 1700000002000 }
  ],
  notes: [
    { id: 'nt_1', title: '借书', content: '图书馆', due: '', priority: 1, done: false, pinned: false, tags: ['书单'] }
  ],
  events: [
    { id: 'ev_1', title: '组会', date: '2026-12-30', start: '14:00', end: '16:00', place: '3 教', type: '会议' },
    { id: 'ev_rep', title: '英语角', date: '2026-12-24', start: '19:00', end: '20:00', repeat: { weekly: true } }
  ],
  habits: [{ id: 'hb_1', name: '早起', icon: '🌅', target: 7 }],
  counts: {},
  money: [],
  countdowns: [{ id: 'cd_1', title: '期末考试', date: '2027-01-10', yearly: false, icon: '📌' }]
};

const checks = { hb_1: { '2026-12-29': 1 } };

const DB = {
  state,
  eventsOn: (iso) => {
    const wd = U.weekday(iso);
    const out = [];
    for (const ev of state.events) {
      if (ev.date === iso) { out.push({ ev, iso, series: !!ev.repeat }); continue; }
      if (ev.repeat && ev.repeat.weekly && U.weekday(ev.date) === wd && iso > ev.date) out.push({ ev, iso, series: true });
    }
    return out;
  },
  isChecked: (id, iso) => !!(checks[id] && checks[id][iso || '2026-12-29']),
  habitStreak: () => 3,
  toggleCheck: (id, iso) => {
    checks[id] = checks[id] || {};
    if (checks[id][iso]) delete checks[id][iso]; else checks[id][iso] = 1;
  },
  addTask: (o) => { const t = Object.assign({ id: U.uid('tk'), steps: [] }, o); state.tasks.unshift(t); return t; },
  addEvent: (o) => { const e = Object.assign({ id: U.uid('ev') }, o); state.events.push(e); return e; },
  updateEvent: (id, patch) => { const i = state.events.findIndex(e => e.id === id); if (i >= 0) state.events[i] = Object.assign({}, state.events[i], patch); },
  addNote: (o) => { const n = Object.assign({ id: U.uid('nt') }, o); state.notes.push(n); return n; },
  updateNote: (id, patch) => { const i = state.notes.findIndex(n => n.id === id); if (i >= 0) state.notes[i] = Object.assign({}, state.notes[i], patch); },
  deleteNote: (id) => { state.notes = state.notes.filter(n => n.id !== id); },
  deleteTask: (id) => { state.tasks = state.tasks.filter(t => t.id !== id); },
  deleteEvent: (id) => { state.events = state.events.filter(e => e.id !== id); },
  addHabit: (o) => { const h = Object.assign({ id: U.uid('hb'), target: 7, icon: '✅', remind: '' }, o); state.habits.push(h); return h; },
  updateHabit: (id, patch) => { const i = state.habits.findIndex(h => h.id === id); if (i >= 0) state.habits[i] = Object.assign({}, state.habits[i], patch); },
  deleteHabit: (id) => { state.habits = state.habits.filter(h => h.id !== id); delete checks[id]; },
  addCountdown: (o) => { const c = Object.assign({ id: U.uid('cd'), icon: '📌', note: '' }, o); state.countdowns.unshift(c); return c; },
  updateCountdown: (id, patch) => { const i = state.countdowns.findIndex(c => c.id === id); if (i >= 0) state.countdowns[i] = Object.assign({}, state.countdowns[i], patch); },
  deleteCountdown: (id) => { state.countdowns = state.countdowns.filter(c => c.id !== id); },
  countdownNext: (c) => ({ date: c.date || '', days: c.date ? U.diffDays(c.date, U.todayISO()) : null }),
  addMoney: (o) => { const m = Object.assign({ id: U.uid('mn') }, o); state.money.unshift(m); return m; },
  moneyMonth: (ym) => {
    const list = state.money.filter(m => String(m.date || '').slice(0, 7) === ym);
    const out = list.filter(m => m.type !== 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
    const inn = list.filter(m => m.type === 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
    const byCat = {};
    list.filter(m => m.type !== 'in').forEach(m => { byCat[m.cat || '其他'] = (byCat[m.cat || '其他'] || 0) + Number(m.amount || 0); });
    const cats = Object.keys(byCat).map(k => ({ cat: k, sum: byCat[k] })).sort((a, b) => b.sum - a.sum);
    return { list, out, in: inn, cats };
  },
  countdownList: () => state.countdowns.map(c => Object.assign({}, c, { nextDate: c.date, days: 12 })),
  updateTask: (id, patch) => { const i = state.tasks.findIndex(t => t.id === id); if (i >= 0) state.tasks[i] = Object.assign({}, state.tasks[i], patch); }
};

const win = {};
const ZxtApi = new Function('U', 'DB', 'window', src + '\nreturn window.ZxtApi;')(U, DB, win);

let pass = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); pass++; };

/* ---- get_task ---- */
let r = ZxtApi.callSync('get_task', { id: 'tk_1' });
ok(r.ok === true && r.result.title === '写实验报告' && r.result.desc === '3000 字', 'get_task 返回任务主体与描述');
ok(r.result.doneSteps === 1 && r.result.totalSteps === 2 && r.result.pomodoro === 2 && r.result.created === 1700000000000, 'get_task 带步骤进度、番茄数、创建时间');
r = ZxtApi.callSync('get_task', { id: '不存在' });
ok(r.ok === false && /找不到任务/.test(r.error), 'get_task 找不到时报错（REST 层映射成 404）');
r = ZxtApi.callSync('get_task', {});
ok(r.ok === false && /id 不能为空/.test(r.error), 'get_task 缺 id 报错');

/* ---- list_events ---- */
r = ZxtApi.callSync('list_events', { from: '2026-12-28', to: '2027-01-03' });
ok(r.ok === true && r.result.from === '2026-12-28' && r.result.to === '2027-01-03', 'list_events 回显日期范围');
ok(r.result.events.some(e => e.id === 'ev_1' && e.date === '2026-12-30' && e.place === '3 教'), 'list_events 含普通日程');
const rep = r.result.events.filter(e => e.id === 'ev_rep');
ok(rep.length === 1 && rep[0].date === '2026-12-31' && rep[0].series === true, '重复日程逐日展开，date 是发生当天');
ok(r.result.total === r.result.events.length && r.result.total === 2, 'total 与 events 条数一致');

r = ZxtApi.callSync('list_events', { from: '2026-12-29' });
ok(r.ok === true && r.result.to === U.addDays('2026-12-29', 6), 'list_events 不给 to 时默认今天起 7 天');

r = ZxtApi.callSync('list_events', { from: '2026-01-01', to: '2026-12-31' });
ok(r.result.from === '2026-01-01' && r.result.to === U.addDays('2026-01-01', 60), 'list_events 超过 61 天会截到第 61 天');

r = ZxtApi.callSync('list_events', { from: '2027-01-03', to: '2027-01-01' });
ok(r.ok === true && r.result.from === '2027-01-03' && r.result.to === '2027-01-03' && r.result.total === 0, 'to 早于 from 时收成同一天');

/* ---- v5.87：REST 专用处理现在也注册成 MCP 工具，和 15 个原有工具一共 32 个 ---- */
const new17 = ['get_task', 'list_events', 'delete_task', 'delete_event', 'update_note', 'delete_note', 'list_countdowns', 'money_month', 'uncheck_habit', 'update_event', 'create_habit', 'update_habit', 'delete_habit', 'create_countdown', 'update_countdown', 'delete_countdown', 'batch'];
ok(ZxtApi.toolNames.length === 32 && new17.every(n => ZxtApi.toolNames.indexOf(n) >= 0), 'MCP 工具 32 个，17 个 REST 专用处理全部注册');
ok(new Set(ZxtApi.toolNames).size === 32, 'MCP 工具名不重复');
ok(ZxtApi.tools.every(t => t.name && t.description && t.inputSchema && t.inputSchema.type === 'object'), '32 个 MCP 工具都有描述和 inputSchema');
ok(ZxtApi.tools.filter(t => t.name === 'delete_task' || t.name === 'batch' || t.name === 'update_event').every(t => (t.inputSchema.required || []).indexOf('id') >= 0 || (t.inputSchema.required || []).indexOf('resource') >= 0), '新写工具的必填字段写清楚了');
const toolsRes = ZxtApi.callSync('__tools', {});
ok(Array.isArray(toolsRes.result) && toolsRes.result.length === 32, '__tools 返回 32 个工具');

/* ---- 和原有写操作往返 ---- */
const cr = ZxtApi.callSync('create_task', { title: '新任务', est: 45, due: '2027-01-05' });
ok(cr.ok === true && cr.result.id, 'create_task 正常');
const got = ZxtApi.callSync('get_task', { id: cr.result.id });
ok(got.ok === true && got.result.title === '新任务' && got.result.est === 45 && got.result.due === '2027-01-05', '新建后能按 id 取回同一条');

/* ==== v5.85：delete_task ==== */
r = ZxtApi.callSync('delete_task', { id: 'tk_2' });
ok(r.ok === true && r.result.deleted === true && r.result.title === '背单词', 'delete_task 正常返回 deleted');
r = ZxtApi.callSync('get_task', { id: 'tk_2' });
ok(r.ok === false && /找不到任务/.test(r.error), 'delete_task 之后 get_task 找不到');
r = ZxtApi.callSync('delete_task', { id: 'tk_2' });
ok(r.ok === false && /找不到任务/.test(r.error), 'delete_task 不存在报找不到任务');
r = ZxtApi.callSync('delete_task', {});
ok(r.ok === false && /id 不能为空/.test(r.error), 'delete_task 缺 id 报错');

/* ==== v5.85：update_note ==== */
r = ZxtApi.callSync('update_note', { id: 'nt_1', done: true });
ok(r.ok === true && r.result.done === true && r.result.title === '借书', 'update_note 只改 done，其余不动');
r = ZxtApi.callSync('update_note', { id: 'nt_1', title: ' 还书 ', due: '2027-01-03', priority: 2, pinned: true, tags: '考试, 重要' });
ok(r.ok === true && r.result.title === '还书' && r.result.due === '2027-01-03' && r.result.priority === 2 && r.result.pinned === true && r.result.tags.join('|') === '考试|重要', 'update_note 多字段一起改（tags 支持逗号串）');
r = ZxtApi.callSync('update_note', { id: 'nt_1', done: 'false' });
ok(r.ok === true && r.result.done === false, "update_note done='false' 字符串也能识别成 false");
r = ZxtApi.callSync('update_note', { id: 'nt_1', title: '   ' });
ok(r.ok === false && /title 不能为空/.test(r.error), 'update_note 把标题改空会被拒');
r = ZxtApi.callSync('update_note', { id: 'nt_nope', title: 'x' });
ok(r.ok === false && /找不到事项/.test(r.error), 'update_note 找不到事项');
r = ZxtApi.callSync('list_notes', { include_done: true });
ok(r.ok === true && r.result.notes.some(n => n.id === 'nt_1' && n.title === '还书'), 'update_note 后 list_notes 能看到新标题');

/* ==== v5.85：delete_note / delete_event ==== */
r = ZxtApi.callSync('delete_note', { id: 'nt_1' });
ok(r.ok === true && r.result.deleted === true, 'delete_note 正常');
r = ZxtApi.callSync('delete_note', { id: 'nt_1' });
ok(r.ok === false && /找不到事项/.test(r.error), 'delete_note 不存在报找不到事项');
r = ZxtApi.callSync('delete_event', { id: 'ev_1' });
ok(r.ok === true && r.result.deleted === true && r.result.title === '组会', 'delete_event 正常');
r = ZxtApi.callSync('delete_event', { id: 'ev_1' });
ok(r.ok === false && /找不到日程/.test(r.error), 'delete_event 不存在报找不到日程');

/* ==== v5.85：list_countdowns ==== */
r = ZxtApi.callSync('list_countdowns', {});
ok(r.ok === true && r.result.total === 1 && r.result.countdowns[0].title === '期末考试' && r.result.countdowns[0].days === 12, 'list_countdowns 带 nextDate/days');

/* ==== v5.85：money_month ==== */
r = ZxtApi.callSync('add_money', { amount: 12.5, type: 'out', category: '餐饮' });
ok(r.ok === true, 'add_money 正常');
ZxtApi.callSync('add_money', { amount: 1000, type: 'in', category: '生活费', date: '2026-12-01' });
r = ZxtApi.callSync('money_month', {});
ok(r.ok === true && r.result.month === '2026-12' && r.result.count === 2 && r.result.out === 12.5 && r.result.in === 1000 && r.result.net === 987.5 && r.result.budget === 1500, 'money_month 默认本月，合计/净额/预算正确');
ok(r.result.cats.length === 1 && r.result.cats[0].cat === '餐饮' && r.result.cats[0].sum === 12.5, 'money_month 分类汇总正确');
ok(r.result.items.length === 2 && r.result.items.some(x => x.category === '餐饮' && x.type === 'out') && r.result.items.some(x => x.type === 'in' && x.category === '生活费'), 'money_month 明细带类型与分类');
r = ZxtApi.callSync('money_month', { month: '2026-11' });
ok(r.ok === true && r.result.month === '2026-11' && r.result.count === 0 && r.result.out === 0, 'money_month 指定月份没记录时为 0');
r = ZxtApi.callSync('money_month', { month: 'not-a-month' });
ok(r.ok === true && r.result.month === '2026-12', 'money_month 月份格式不对回退本月');

/* ==== v5.85：uncheck_habit ==== */
r = ZxtApi.callSync('uncheck_habit', { id: 'hb_1' });
ok(r.ok === true && r.result.checked === false, 'uncheck_habit 取消今天打卡');
r = ZxtApi.callSync('check_habit', { id: 'hb_1' });
ok(r.ok === true && r.result.checked === true, 'check_habit 再打卡');
r = ZxtApi.callSync('uncheck_habit', { id: 'hb_nope' });
ok(r.ok === false && /找不到习惯/.test(r.error), 'uncheck_habit 找不到习惯');

/* ==== v5.86：update_event ==== */
let ev2 = ZxtApi.callSync('add_event', { title: '答辩', date: '2027-01-05', start: '09:00', end: '10:00', place: '1 教' });
ok(ev2.ok === true && ev2.result.id, 'add_event 正常');
r = ZxtApi.callSync('update_event', { id: ev2.result.id, start: '15:00', end: '16:30', place: '2 教', note: '带 PPT' });
ok(r.ok === true && r.result.start === '15:00' && r.result.end === '16:30' && r.result.place === '2 教' && r.result.note === '带 PPT', 'update_event 只改传进来的字段');
ok(r.result.title === '答辩' && r.result.date === '2027-01-05' && r.result.end === '16:30', 'update_event 没传的字段保持原样');
r = ZxtApi.callSync('update_event', { id: ev2.result.id, title: '  ' });
ok(r.ok === false && /title 不能为空/.test(r.error), 'update_event 标题改空被拒');
r = ZxtApi.callSync('update_event', { id: ev2.result.id, date: 'abc' });
ok(r.ok === false && /date 格式要 YYYY-MM-DD/.test(r.error), 'update_event 日期格式不对被拒');
r = ZxtApi.callSync('update_event', { id: ev2.result.id, start: '25:99' });
ok(r.ok === false && /start 格式要 HH:MM/.test(r.error), 'update_event 时间格式不对被拒');
r = ZxtApi.callSync('update_event', { id: ev2.result.id });
ok(r.ok === false && /没有要改的字段/.test(r.error), 'update_event 什么都不传被拒');
r = ZxtApi.callSync('update_event', { id: 'ev_nope', title: 'x' });
ok(r.ok === false && /找不到日程/.test(r.error), 'update_event 找不到日程');
state.events.push({ id: 'ev_auto', title: '自动排期块', date: '2026-12-30', start: '08:00', end: '09:00', auto: true });
r = ZxtApi.callSync('update_event', { id: 'ev_auto', start: '10:00' });
ok(r.ok === false && /自动排期/.test(r.error), 'update_event 拒绝改自动排期生成的日程');
state.events = state.events.filter(e => e.id !== 'ev_auto');
r = ZxtApi.callSync('update_event', { id: ev2.result.id, type: '  ', start: '14:00' });
ok(r.ok === true && r.result.type === '其他' && r.result.start === '14:00', 'update_event type 改空回退「其他」');

/* ==== v5.86：习惯增删改 ==== */
r = ZxtApi.callSync('create_habit', { name: ' 早睡 ', icon: '🌙', target: 5, remind: '23:30' });
ok(r.ok === true && r.result.id && r.result.name === '早睡' && r.result.icon === '🌙' && r.result.target === 5 && r.result.remind === '23:30' && r.result.checked === false, 'create_habit 正常（默认未打卡）');
const hid = r.result.id;
r = ZxtApi.callSync('create_habit', { name: '默认习惯' });
ok(r.ok === true && r.result.icon === '✅' && r.result.target === 7 && r.result.remind === '', 'create_habit 缺省 icon=✅ target=7 remind 空');
r = ZxtApi.callSync('create_habit', { name: '  ' });
ok(r.ok === false && /name 不能为空/.test(r.error), 'create_habit 空名称被拒');
r = ZxtApi.callSync('create_habit', { name: '溢出', target: 99 });
ok(r.ok === true && r.result.target === 7, 'create_habit target 超过 7 夹到 7');
r = ZxtApi.callSync('create_habit', { name: '提醒格式', remind: '25:99' });
ok(r.ok === true && r.result.remind === '', 'create_habit 提醒时间格式不对当没填');
r = ZxtApi.callSync('update_habit', { id: hid, name: '早睡早起', target: 6, remind: '' });
ok(r.ok === true && r.result.name === '早睡早起' && r.result.target === 6 && r.result.remind === '' && r.result.icon === '🌙', 'update_habit 改名称/目标并清空提醒，未传字段不变');
r = ZxtApi.callSync('update_habit', { id: hid });
ok(r.ok === false && /没有要改的字段/.test(r.error), 'update_habit 空 patch 被拒');
r = ZxtApi.callSync('update_habit', { id: hid, name: '   ' });
ok(r.ok === false && /name 不能为空/.test(r.error), 'update_habit 名称改空被拒');
r = ZxtApi.callSync('update_habit', { id: 'hb_nope', name: 'x' });
ok(r.ok === false && /找不到习惯/.test(r.error), 'update_habit 找不到习惯');
r = ZxtApi.callSync('check_habit', { id: hid });
ok(r.ok === true && r.result.checked === true && r.result.name === '早睡早起', '新建的习惯能打卡');
r = ZxtApi.callSync('list_habits', {});
ok(r.ok === true && r.result.habits.some(h => h.id === hid && h.checked === true), 'list_habits 能看到新习惯和打卡状态');
r = ZxtApi.callSync('delete_habit', { id: hid });
ok(r.ok === true && r.result.deleted === true && r.result.name === '早睡早起', 'delete_habit 正常');
r = ZxtApi.callSync('delete_habit', { id: hid });
ok(r.ok === false && /找不到习惯/.test(r.error), 'delete_habit 找不到习惯');

/* ==== v5.86：倒数日增删改 ==== */
r = ZxtApi.callSync('create_countdown', { title: ' 寒假 ', date: '2027-01-20', icon: '❄️', note: '回家', yearly: true });
ok(r.ok === true && r.result.id && r.result.title === '寒假' && r.result.date === '2027-01-20' && r.result.icon === '❄️' && r.result.note === '回家' && r.result.yearly === true && r.result.lunarYearly === false, 'create_countdown 正常');
ok(r.result.nextDate === '2027-01-20' && r.result.days === 22, 'create_countdown 带 nextDate 和剩余天数');
const cdid = r.result.id;
r = ZxtApi.callSync('create_countdown', { title: '不写日期' });
ok(r.ok === true && r.result.date === '2026-12-29' && r.result.icon === '📌' && r.result.yearly === false, 'create_countdown 不写日期默认今天，icon 默认 📌');
r = ZxtApi.callSync('create_countdown', { title: 'x', date: 'abc' });
ok(r.ok === false && /date 格式要 YYYY-MM-DD/.test(r.error), 'create_countdown 日期格式不对被拒');
r = ZxtApi.callSync('create_countdown', {});
ok(r.ok === false && /title 不能为空/.test(r.error), 'create_countdown 缺标题被拒');
r = ZxtApi.callSync('update_countdown', { id: cdid, date: '2027-01-22', yearly: false, lunarYearly: true, note: '' });
ok(r.ok === true && r.result.date === '2027-01-22' && r.result.yearly === false && r.result.lunarYearly === true && r.result.note === '' && r.result.title === '寒假' && r.result.icon === '❄️', 'update_countdown 只改传进来的字段');
r = ZxtApi.callSync('update_countdown', { id: cdid });
ok(r.ok === false && /没有要改的字段/.test(r.error), 'update_countdown 空 patch 被拒');
r = ZxtApi.callSync('update_countdown', { id: cdid, title: '   ' });
ok(r.ok === false && /title 不能为空/.test(r.error), 'update_countdown 标题改空被拒');
r = ZxtApi.callSync('update_countdown', { id: 'cd_nope', title: 'x' });
ok(r.ok === false && /找不到倒数日/.test(r.error), 'update_countdown 找不到倒数日');
r = ZxtApi.callSync('list_countdowns', {});
ok(r.ok === true && r.result.countdowns.some(c => c.id === cdid && c.date === '2027-01-22' && c.lunarYearly === true) && r.result.countdowns.every(c => typeof c.lunarYearly === 'boolean'), 'list_countdowns 带 lunarYearly 并反映修改');
r = ZxtApi.callSync('delete_countdown', { id: cdid });
ok(r.ok === true && r.result.deleted === true && r.result.title === '寒假', 'delete_countdown 正常');
r = ZxtApi.callSync('delete_countdown', { id: cdid });
ok(r.ok === false && /找不到倒数日/.test(r.error), 'delete_countdown 找不到倒数日');

/* ==== v5.86：update_task 的 desc / links / steps ==== */
/* 前面 create_task('新任务') 用 uid 生成了同名的 tk_1，按标题拿到最初的实验报告任务，避免 id 撞车 */
const mainId = state.tasks.filter(t => t.title === '写实验报告').pop().id;
r = ZxtApi.callSync('update_task', { id: mainId, steps: ['查资料', '写正文', '交作业'], desc: '  4000 字  ', links: ['https://a.example/x', 'ftp://bad', 'https://a.example/x', 'https://b.example/y'] });
ok(r.ok === true && r.result.id === mainId && r.result.steps.length === 3 && r.result.steps[0].title === '查资料' && r.result.steps[2].title === '交作业', 'update_task 改 steps');
ok(r.result.steps[0].done === true && r.result.steps[1].done === false && r.result.steps[2].done === false, '同名步骤保留完成状态、新步骤默认未完成');
ok(r.result.desc === '4000 字' && r.result.links.length === 2 && r.result.links[0] === 'https://a.example/x' && r.result.links[1] === 'https://b.example/y', 'update_task 改 desc / links（只留 http(s)、去重）');
r = ZxtApi.callSync('update_task', { id: mainId, steps: [{ title: '查资料', done: false }, { title: '写正文', done: true }] });
ok(r.ok === true && r.result.steps.length === 2 && r.result.steps[0].done === false && r.result.steps[1].done === true && r.result.totalSteps === 2 && r.result.doneSteps === 1, 'steps 可传 {title,done} 对象，doneSteps 跟着变');
r = ZxtApi.callSync('update_task', { id: mainId, steps: '甲\n乙\n\n丙' });
ok(r.ok === true && r.result.steps.length === 3 && r.result.steps[2].title === '丙', 'steps 也接受换行分隔的字符串');
r = ZxtApi.callSync('update_task', { id: mainId, title: '   ' });
ok(r.ok === false && /title 不能为空/.test(r.error), 'update_task 标题改空被拒');
r = ZxtApi.callSync('create_task', { title: '带步骤的任务', desc: '要求', links: 'https://c.example/z', steps: [{ title: '甲', done: true }, '乙'] });
ok(r.ok === true && r.result.steps.length === 2 && r.result.steps[0].done === true && r.result.links.length === 1 && r.result.links[0] === 'https://c.example/z', 'create_task 也支持 desc / links / 对象步骤');
const cid = r.result.id;
r = ZxtApi.callSync('get_task', { id: cid });
ok(r.ok === true && r.result.desc === '要求' && r.result.steps.length === 2, 'create_task 写的 desc / steps 用 get_task 能取回');

/* ==== v5.86：batch ==== */
r = ZxtApi.callSync('create_task', { title: '批A' });
const ba = r.result.id;
r = ZxtApi.callSync('create_task', { title: '批B' });
const bb = r.result.id;
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'complete', ids: [ba, bb, 'tk_nope'] });
ok(r.ok === true && r.result.total === 3 && r.result.succeeded === 2 && r.result.failed.length === 1, 'batch complete：成功的照做，失败的逐条报原因');
ok(r.result.failed[0].id === 'tk_nope' && /找不到任务/.test(r.result.failed[0].error), 'batch complete 失败项带 id 和原因');
ok(r.result.items.length === 2 && r.result.items[0].status === 'done' && r.result.items[1].status === 'done', 'batch complete 返回每条的结果');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'update', ids: [ba, bb], patch: { priority: 0, course: '批改' } });
ok(r.ok === true && r.result.succeeded === 2 && r.result.items[0].priority === 0 && r.result.items[0].course === '批改' && r.result.items[1].course === '批改', 'batch update 批量改字段');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'update', ids: [ba], patch: { title: '   ' } });
ok(r.ok === true && r.result.succeeded === 0 && r.result.failed.length === 1 && /title 不能为空/.test(r.result.failed[0].error), 'batch update 单条校验失败只记进 failed，整批不报错');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'delete', ids: [ba, bb] });
ok(r.ok === true && r.result.succeeded === 2 && r.result.failed.length === 0 && r.result.items[0].deleted === true, 'batch delete 批量删任务');
r = ZxtApi.callSync('batch', { resource: 'countdowns', op: 'delete', ids: ['cd_1', 'cd_nope'] });
ok(r.ok === true && r.result.succeeded === 1 && r.result.failed.length === 1 && r.result.items[0].deleted === true, 'batch delete 支持 countdowns，混合存在/不存在');
r = ZxtApi.callSync('batch', { resource: 'events', op: 'delete', ids: [ev2.result.id] });
ok(r.ok === true && r.result.succeeded === 1 && r.result.items[0].title === '答辩', 'batch delete 支持 events');
r = ZxtApi.callSync('batch', { resource: 'habits', op: 'update', ids: ['hb_1'], patch: { name: '早起王' } });
ok(r.ok === true && r.result.succeeded === 1 && r.result.items[0].name === '早起王', 'batch update 支持 habits');
r = ZxtApi.callSync('batch', { resource: 'nope', op: 'delete', ids: ['x'] });
ok(r.ok === false && /resource 只能是/.test(r.error), 'batch 未知 resource 报错');
r = ZxtApi.callSync('batch', { resource: 'notes', op: 'complete', ids: ['x'] });
ok(r.ok === false && /complete 只支持 tasks/.test(r.error), 'batch complete 只支持 tasks');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'update', ids: [ba], patch: {} });
ok(r.ok === false && /update 要带 patch/.test(r.error), 'batch update 缺 patch 报错');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'rewrite', ids: [ba] });
ok(r.ok === false && /op 只能是/.test(r.error), 'batch 未知 op 报错');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'delete', ids: [] });
ok(r.ok === false && /ids 不能为空/.test(r.error), 'batch 空 ids 报错');
r = ZxtApi.callSync('batch', { resource: 'tasks', op: 'delete', ids: Array.from({ length: 101 }, (_, i) => 'x' + i) });
ok(r.ok === false && /一次最多 100 个/.test(r.error), 'batch 超过 100 个 id 报错');
ok(ZxtApi.toolNames.length === 32, 'v5.87：MCP 工具 32 个（15 原有 + 17 REST 专用）');

console.log('本地 API（REST 支撑）测试全部通过（' + pass + ' 项断言）');