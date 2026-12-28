/* 本地 API 的 REST 专用处理（get_task / list_events）：node tests/api-rest.test.js
   把 app/js/api.js 放进最小替身环境里跑：只替换 U / DB 两个全局，window 给一个空对象。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'api.js'), 'utf8');

const D = 86400000;
const pad = n => String(n).padStart(2, '0');
const toISO = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const fromISO = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(NaN); };

let uidSeq = 0;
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
  tasks: [
    { id: 'tk_1', title: '写实验报告', course: '数据结构', status: 'todo', due: '2026-12-31', est: 90, priority: 0,
      steps: [{ title: '查资料', t: '查资料', done: true }, { title: '写正文', t: '写正文', done: false }],
      desc: '3000 字', created: 1700000000000, updatedAt: 1700000001000, pomodoro: 2 },
    { id: 'tk_2', title: '背单词', course: '英语', status: 'done', due: '2026-12-28', est: 30, doneAt: 1700000002000 }
  ],
  notes: [],
  events: [
    { id: 'ev_1', title: '组会', date: '2026-12-30', start: '14:00', end: '16:00', place: '3 教', type: '会议' },
    { id: 'ev_rep', title: '英语角', date: '2026-12-24', start: '19:00', end: '20:00', repeat: { weekly: true } }
  ],
  habits: [],
  money: []
};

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
  isChecked: () => false,
  habitStreak: () => 0,
  toggleCheck: () => { },
  addTask: (o) => { const t = Object.assign({ id: U.uid('tk'), steps: [] }, o); state.tasks.unshift(t); return t; },
  addEvent: (o) => { const e = Object.assign({ id: U.uid('ev') }, o); state.events.push(e); return e; },
  addNote: (o) => { const n = Object.assign({ id: U.uid('nt') }, o); state.notes.push(n); return n; },
  addMoney: (o) => Object.assign({ id: U.uid('m') }, o),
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

/* ---- 不影响 MCP 工具清单 ---- */
ok(ZxtApi.toolNames.length === 15 && ZxtApi.toolNames.indexOf('get_task') < 0 && ZxtApi.toolNames.indexOf('list_events') < 0, 'REST 专用处理不改变 15 个 MCP 工具');

/* ---- 和原有写操作往返 ---- */
const cr = ZxtApi.callSync('create_task', { title: '新任务', est: 45, due: '2027-01-05' });
ok(cr.ok === true && cr.result.id, 'create_task 正常');
const got = ZxtApi.callSync('get_task', { id: cr.result.id });
ok(got.ok === true && got.result.title === '新任务' && got.result.est === 45 && got.result.due === '2027-01-05', '新建后能按 id 取回同一条');

console.log('本地 API（REST 支撑）测试全部通过（' + pass + ' 项断言）');