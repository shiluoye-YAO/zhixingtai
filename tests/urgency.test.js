/* 紧急度打分的最小回归测试：node tests/urgency.test.js
   不依赖浏览器，直接把 app/js/view-study.js 里的 taskUrgency 抽出来跑。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'view-study.js'), 'utf8');
const head = src.split('const ViewStudy = {')[0];

const U = {
  diffDays: (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000)
};
const DB = { state: { tasks: [] } };
const taskUrgency = new Function('U', 'DB', head + '\nreturn taskUrgency;')(U, DB);

const iso = '2026-12-27';
const mk = (o) => Object.assign({ id: String(Math.random()), title: 't', status: 'open', priority: 1 }, o);

/* 单条打分 */
assert.strictEqual(taskUrgency(mk({ due: '2026-12-27', priority: 0 }), iso), 50, '今天截止 + 高优先 = 50');
assert.strictEqual(taskUrgency(mk({ due: '2026-12-24', priority: 1 }), iso), 44, '逾期 3 天 + 中优先 = 44');
assert.strictEqual(taskUrgency(mk({ due: '2026-12-30', priority: 0 }), iso), 26, '3 天后 + 高优先 = 20 + 6 = 26');
assert.strictEqual(taskUrgency(mk({ priority: 0 }), iso), 20, '没有截止日期 = 20');
assert.strictEqual(taskUrgency(mk({ due: '2026-12-27', priority: 1, status: 'done' }), iso) < -1e8, true, '已完成不参与排序');

/* 前置任务未完成要减分 */
const blocked = mk({ due: '2026-12-27', after: 'p1' });
DB.state.tasks = [{ id: 'p1', status: 'open' }];
assert.strictEqual(taskUrgency(blocked, iso), 23, '被前置卡住：38 - 15 = 23');
DB.state.tasks = [{ id: 'p1', status: 'done' }];
assert.strictEqual(taskUrgency(blocked, iso), 38, '前置完成后恢复 38');

/* 整体排序：紧急度从高到低 */
const list = [
  mk({ n: '3天后高优先', due: '2026-12-30', priority: 0 }),
  mk({ n: '今天中优先', due: '2026-12-27', priority: 1 }),
  mk({ n: '逾期3天中优先', due: '2026-12-24', priority: 1 }),
  mk({ n: '今天高优先', due: '2026-12-27', priority: 0 }),
  mk({ n: '无截止低优先', due: '', priority: 2 })
];
DB.state.tasks = list;
list.sort((a, b) => taskUrgency(b, iso) - taskUrgency(a, iso));
assert.deepStrictEqual(
  list.map(t => t.n),
  ['今天高优先', '逾期3天中优先', '今天中优先', '3天后高优先', '无截止低优先'],
  '排序结果应为：今天高优先 > 逾期3天 > 今天中优先 > 3天后高优先 > 无截止低优先'
);

console.log('紧急度测试全部通过（10 项断言）');