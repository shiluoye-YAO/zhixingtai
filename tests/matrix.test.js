/* 四象限分格的最小回归测试：node tests/matrix.test.js
   把 view-study.js 整个对象装进 Node（用桩替换 U/DB/App），检查分格结果。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'view-study.js'), 'utf8');

const U = {
  diffDays: (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000),
  fmtShort: (s) => String(s).slice(5),
  esc: (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
};
const DB = { state: { tasks: [], settings: {} }, templateList: () => [] };
const App = { render() { } };
const window = {};

const ViewStudy = new Function('U', 'DB', 'App', 'window', src + '\nreturn ViewStudy;')(U, DB, App, window);

const iso = '2026-12-27';
const tasks = [
  { id: 'a', title: '重要且今天截止', priority: 0, due: '2026-12-27', status: 'todo' },
  { id: 'b', title: '重要但还早', priority: 0, due: '2027-01-20', status: 'todo' },
  { id: 'c', title: '不重要但明天到期', priority: 1, due: '2026-12-28', status: 'todo' },
  { id: 'd', title: '不重要也没截止', priority: 2, due: '', status: 'todo' },
  { id: 'e', title: '已完成的不要出现', priority: 0, due: '2026-12-27', status: 'done' }
];

const html = ViewStudy.matrixHtml(tasks, iso);

/* 每条任务只落在正确的格子里 */
const q1 = html.split('重要 · 紧急')[1].split('重要 · 不紧急')[0];
const q2 = html.split('重要 · 不紧急')[1].split('紧急 · 不重要')[0];
const q3 = html.split('紧急 · 不重要')[1].split('不紧急 · 不重要')[0];
const q4 = html.split('不紧急 · 不重要')[1];

assert.ok(q1.includes('重要且今天截止'), '重要+今天截止 应该在「重要·紧急」');
assert.ok(q2.includes('重要但还早'), '重要+还早 应该在「重要·不紧急」');
assert.ok(q3.includes('不重要但明天到期'), '不重要+明天到期 应该在「紧急·不重要」');
assert.ok(q4.includes('不重要也没截止'), '不重要+没截止 应该在「不紧急·不重要」');

/* 已完成的不进任何格子 */
assert.ok(!html.includes('已完成的不要出现'), '已完成的任务不该出现在四象限里');

/* 关卡：每条任务只出现一次 */
const total = (html.match(/class="quad-i"/g) || []).length;
assert.strictEqual(total, 4, '四条未完成任务，卡片数应为 4，实际 ' + total);

/* 逾期要标红 */
const late = ViewStudy.matrixHtml([{ id: 'x', title: '逾期任务', priority: 0, due: '2026-12-24', status: 'todo' }], iso);
assert.ok(/quad-d od/.test(late), '逾期任务的时间要带 od 标记');
assert.ok(late.includes('逾期 3 天'), '逾期天数要算对');

console.log('四象限测试全部通过（8 项断言）');