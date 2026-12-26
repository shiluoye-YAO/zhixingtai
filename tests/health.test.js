/* 数据体检的最小回归测试：node tests/health.test.js */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'health.js'), 'utf8');
const Health = new Function(src + '\nreturn Health;')();

const iso = '2026-12-27';
const D = 86400000;
const now = Date.now();

const state = {
  tasks: [
    /* 逾期两条 */
    { id: '1', title: '交实验报告', course: '物理', status: 'todo', due: '2026-12-22', est: 90 },
    { id: '2', title: '背单词', course: '英语', status: 'todo', due: '2026-12-26', est: 30 },
    /* 没设截止四条 */
    { id: '3', title: '看网课', course: '高数', status: 'todo', est: 60 },
    { id: '4', title: '整理笔记', course: '高数', status: 'todo', est: 60 },
    { id: '5', title: '复习线代', course: '线代', status: 'todo', est: 90 },
    { id: '6', title: '写周报', course: '通用', status: 'todo', est: 30 },
    /* 已完成三条，实际用时都是预计的两倍 */
    { id: '7', title: '写论文A', course: '写作', status: 'done', est: 60, spent: 120 },
    { id: '8', title: '写论文B', course: '写作', status: 'done', est: 60, spent: 120 },
    { id: '9', title: '写论文C', course: '写作', status: 'done', est: 60, spent: 120 },
    /* 重复标题两条 */
    { id: '10', title: '看网课', course: '高数', status: 'todo', est: 60 },
    /* 躺了 40 天 */
    { id: '11', title: '旧任务', course: '通用', status: 'todo', est: 30, updatedAt: now - 40 * D },
    /* 标着进行中但没专注 */
    { id: '12', title: '进行中A', course: '通用', status: 'doing', est: 30, spent: 0, updatedAt: now - 45 * D },
    { id: '13', title: '进行中B', course: '通用', status: 'doing', est: 30, updatedAt: now - 50 * D }
  ]
};

const r = Health.report(state, iso);
const text = r.items.map(i => i.text).join('\n');

assert.strictEqual(r.total, 13, '总数应为 13');
assert.strictEqual(r.open, 10, '未完成应为 10（13 - 3 已完成）');
assert.ok(/2 条任务已逾期/.test(text), '应识别 2 条逾期');
assert.ok(/逾期 5 天/.test(text), '最老一条应算出逾期 5 天');
assert.ok(/8 条任务没设截止日/.test(text), '应识别 8 条没截止');
assert.ok(/2\.0 倍/.test(text), '估时应算出 2.0 倍');
assert.ok(/1 组任务标题重复/.test(text), '应识别同名任务');
assert.ok(/超过 30 天没动过/.test(text), '应识别停滞任务');
assert.ok(/没有专注记录/.test(text), '应识别假进行中');
assert.ok(r.items.some(i => i.level === 'warn'), '至少有一条是 warn 级');
assert.ok(r.kb > 0, '应算出数据体积');

/* 健康数据不该报问题 */
const clean = Health.report({ tasks: [
  { id: 'a', title: '一件事', course: '通用', status: 'todo', due: '2026-12-28', est: 60 }
] }, iso);
assert.strictEqual(clean.items.length, 0, '干净数据不应有任何提示');

/* 真机上真实数据没有 spent 字段，只有番茄个数：应按 focusMin 换算 */
const pmState = {
  settings: { focusMin: 25 },
  tasks: [
    { id: 'p1', title: '做完A', course: 'X', status: 'done', est: 60, pomodoro: 4 },
    { id: 'p2', title: '做完B', course: 'X', status: 'done', est: 60, pomodoro: 4 },
    { id: 'p3', title: '做完C', course: 'X', status: 'done', est: 60, pomodoro: 4 },
    { id: 'p4', title: '在做的', course: 'X', status: 'doing', est: 60, pomodoro: 1 }
  ]
};
const pr = Health.report(pmState, iso);
const pText = pr.items.map(i => i.text).join('\n');
assert.ok(/1\.7 倍/.test(pText), '番茄 4 个 × 25 分 / 预计 60 分 ≈ 1.7 倍，应报偏乐观');
assert.ok(!/没有专注记录/.test(pText), '有番茄记录的任务不该被当成假进行中');

/* v5.80 附件对不上：任务记着附件，但本机存储里没有对应文件 */
const attState = { tasks: [
  { id: 'a1', title: '实验报告', course: '物理', status: 'todo', due: '2026-12-30', est: 60, attachments: [{ id: 'f1', name: 'a.pdf' }, { id: 'f2', name: 'b.pdf' }] },
  { id: 'a2', title: '课件笔记', course: '通用', status: 'todo', due: '2026-12-31', est: 30, attachments: [{ id: 'f3', name: 'c.pdf' }] }
]};
const missRun = Health.report(attState, iso, { have: ['f1', 'f3'] });
const missText = missRun.items.map(i => i.text).join('\n');
assert.ok(/1 条任务挂着 1 个已经不在本机的附件/.test(missText), '少一个文件应报出来');
assert.ok(missRun.items.some(i => i.level === 'warn'), '附件缺失应是 warn 级');

const okRun = Health.report(attState, iso, { have: ['f1', 'f2', 'f3'] });
assert.ok(!/不在本机/.test(okRun.items.map(i => i.text).join('\n')), '文件都在时不该报');

const noInfo = Health.report(attState, iso);
assert.ok(!/不在本机/.test(noInfo.items.map(i => i.text).join('\n')), '没传 have 时应跳过这项检查');

console.log('数据体检测试全部通过（18 项断言）');