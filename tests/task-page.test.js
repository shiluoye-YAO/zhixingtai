/* 任务页大列表分段渲染的回归测试：node tests/task-page.test.js
   把 view-study.js 装进 Node（桩替换 U/DB/App/document），检查首屏张数、续载提示、看板列上限和增量追加。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'view-study.js'), 'utf8');

const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
const isoOf = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const base = new Date(2026, 11, 29);

const U = {
  todayISO: () => '2026-12-29',
  addDays: (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return isoOf(d); },
  weekday: () => 2,
  diffDays: (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000),
  fmtShort: (s) => String(s).slice(5),
  fmtDur: (n) => (Number(n) || 0) + ' 分钟',
  courseColor: () => '#888',
  esc: (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  toast: () => { }
};
const DB = {
  state: { tasks: [], settings: {} },
  autoEvents: () => [],
  templateList: () => [],
  isChecked: () => false
};
const App = { render() { }, renderSoft() { } };
const window = {};

let appendedHtml = [];
let gridCardCount = 60;
let moreBoxRemoved = false;
let moreBoxInner = '';
const fakeGrid = {
  querySelectorAll: () => new Array(gridCardCount),
  insertAdjacentHTML: (pos, html) => { appendedHtml.push({ pos, html }); }
};
const fakeMoreBox = {
  remove: () => { moreBoxRemoved = true; },
  set innerHTML(v) { moreBoxInner = v; },
  get innerHTML() { return moreBoxInner; }
};
const document = {
  querySelector: (sel) => {
    if (sel === '.task-grid') return fakeGrid;
    if (sel === '#taskMore') return moreBoxRemoved ? null : fakeMoreBox;
    return null;
  },
  querySelectorAll: () => []
};

const ViewStudy = new Function('U', 'DB', 'App', 'window', 'document', src + '\nreturn ViewStudy;')(U, DB, App, window, document);

const mk = (i, extra) => Object.assign({
  id: 'tk_' + i,
  title: '任务 ' + i,
  course: '数据结构',
  est: 60,
  priority: i % 3,
  status: 'todo',
  due: '2027-01-15',
  created: i
}, extra || {});

/* 1. 分段大小 */
assert.strictEqual(ViewStudy.pageSize(0), 120, '空列表按 120 起步');
assert.strictEqual(ViewStudy.pageSize(300), 120, '300 条以内仍按 120 一次画');
assert.strictEqual(ViewStudy.pageSize(301), 60, '超过 300 条改成每段 60 张');
assert.strictEqual(ViewStudy.pageSize(1500), 60, '上千条也是每段 60 张');

/* 2. 单张卡片：纯函数，能按传入的上下文画逾期 / 步骤 / 优先级 */
const card = ViewStudy.cardHtml(mk(1, {
  title: '交实验报告', priority: 0, due: '2026-12-27', dueTime: '23:59', est: 90,
  steps: [{ t: '跑数据', done: true }, { t: '写结论', done: false }]
}), { pri: { 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] }, iso: '2026-12-29', nextBlock: {} });
assert.ok(card.includes('交实验报告') && card.includes('task-card'), '卡片包含标题和 task-card');
assert.ok(card.includes('高优先') && card.includes('逾期 2 天'), '优先级和逾期天数正确');
assert.ok(card.includes('跑数据') && card.includes('1/2 步完成'), '步骤进度保留');
assert.ok(!card.includes('undefined'), '卡片里不该出现 undefined');

/* 3. 500+ 条任务：首屏只画 60 张，底部给「已显示 60 / 500」和继续按钮 */
DB.state.tasks = Array.from({ length: 500 }, (_, i) => mk(i));
DB.state.settings = {};
ViewStudy._f = 'all';
ViewStudy._limit = 0;
const html500 = ViewStudy.render();
const cards500 = (html500.match(/class="task-card /g) || []).length;
assert.strictEqual(cards500, 60, '500 条任务首屏只画 60 张（实际 ' + cards500 + '）');
assert.ok(html500.includes('class="grid task-grid"'), '列表网格带 task-grid 标记');
assert.ok(html500.includes('id="taskMore"'), '有续载容器 taskMore');
assert.ok(html500.includes('已显示 60 / 500 条'), '显示已显示 / 总数');
assert.ok(html500.includes('继续显示（还有 440 条）'), '继续按钮显示剩余条数');
assert.ok(ViewStudy._cardCtx && ViewStudy._cardCtx.iso === '2026-12-29', '卡片上下文已缓存，供续载复用');

/* 4. 少量任务（≤300）：仍一次画 120 张，40 条全画没有续载条 */
DB.state.tasks = Array.from({ length: 40 }, (_, i) => mk(i));
ViewStudy._f = 'all'; ViewStudy._limit = 0;
const html40 = ViewStudy.render();
assert.strictEqual((html40.match(/class="task-card /g) || []).length, 40, '40 条任务全部画出');
assert.ok(!html40.includes('id="taskMore"'), '全画完时不出现续载条');

DB.state.tasks = Array.from({ length: 300 }, (_, i) => mk(i));
ViewStudy._f = 'all'; ViewStudy._limit = 0;
const html300 = ViewStudy.render();
assert.strictEqual((html300.match(/class="task-card /g) || []).length, 120, '300 条任务仍按 120 张起步');
assert.ok(html300.includes('已显示 120 / 300 条'), '300 条时续载提示正确');

/* 5. 看板每列最多 60 张，超了给「去清单看全部」 */
DB.state.tasks = Array.from({ length: 150 }, (_, i) => mk(i, { status: 'todo' }));
ViewStudy._q = ''; ViewStudy._course = ''; ViewStudy._pri = '';
const boardHtml = ViewStudy.boardHtml({ 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] }, '2026-12-29');
const kbCards = (boardHtml.match(/class="kb-card /g) || []).length;
assert.strictEqual(kbCards, 60, '看板待做列最多 60 张（实际 ' + kbCards + '）');
assert.ok(boardHtml.includes('还有 90 个没画出来'), '看板提示还有多少没画');
assert.ok(boardHtml.includes('data-act="task.toList"'), '看板提供去清单按钮');

DB.state.tasks = Array.from({ length: 5 }, (_, i) => mk(i));
const boardSmall = ViewStudy.boardHtml({ 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] }, '2026-12-29');
assert.strictEqual((boardSmall.match(/class="kb-card /g) || []).length, 5, '少量任务看板全画');
assert.ok(!boardSmall.includes('没画出来'), '少量任务不出现看板截断提示');

/* 6. loadMore：只追加下一段 60 张卡片，不重新渲染整页 */
DB.state.tasks = Array.from({ length: 500 }, (_, i) => mk(i));
ViewStudy._f = 'all'; ViewStudy._limit = 0;
ViewStudy.render(); /* 刷新 _listCache 和 _cardCtx */
appendedHtml = []; gridCardCount = 60; moreBoxRemoved = false;
ViewStudy.loadMore();
assert.strictEqual(appendedHtml.length, 1, 'loadMore 只调一次 insertAdjacentHTML');
assert.strictEqual(appendedHtml[0].pos, 'beforeend', '追加到网格末尾');
assert.strictEqual((appendedHtml[0].html.match(/class="task-card /g) || []).length, 60, '一次追加 60 张');
assert.strictEqual(ViewStudy._limit, 120, '续载后 _limit 变成 120');
assert.ok(moreBoxInner.includes('已显示 120 / 500 条'), '续载后底部计数同步更新');

/* 7. 动作与拖拽入口还在 */
assert.strictEqual(typeof ViewStudy.actions['task.more'], 'function', 'task.more 动作存在');
assert.strictEqual(typeof ViewStudy.actions['task.toList'], 'function', 'task.toList 动作存在');
assert.strictEqual(typeof ViewStudy.bindManualDrag, 'function', 'bindManualDrag 方法存在');

console.log('任务页分段渲染测试全部通过（31 项断言）');