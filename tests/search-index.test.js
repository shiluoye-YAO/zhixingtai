/* 搜索索引缓存回归测试：node tests/search-index.test.js
   检查：按 DB.rev 缓存（不重复建索引）、字段覆盖（步骤/链接/标签/模板/倒数日）、大小写、上限、失效重建。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'search-index.js'), 'utf8');

let rev = 1;
let buildsOfTpl = 0;
const state = {
  events: [
    { id: 'e1', title: '操作系统 期中考试', place: '教三 201', note: '带计算器' },
    { id: 'e2', title: '自动排期块', auto: true, place: '图书馆' },
    { id: 'e3', title: '社团例会', place: '活动中心', note: 'Data 结构分享' }
  ],
  tasks: [
    { id: 't1', title: '写 OS 实验报告', course: '操作系统', desc: '包含调度算法', steps: [{ t: '画 进程 状态图' }, { t: '写 代码' }], links: ['https://example.com/os-lab'] },
    { id: 't2', title: '复习高数', course: '数学', desc: '第七章', steps: [], links: [] },
    { id: 't3', title: '背单词', course: '英语', desc: 'CET6', steps: [{ t: 'List 12' }], links: [] }
  ],
  notes: [
    { id: 'n1', title: '买笔记本', content: '草莓图案', body: '送给室友', tags: ['礼物', '文具'] }
  ],
  money: [{ id: 'm1', note: '食堂午饭', cat: '餐饮', amount: 15.5 }],
  habits: [{ id: 'h1', name: '晨跑 3 公里' }],
  ingestLog: [{ id: 'i1', files: '课表截图.png', summary: '周三高数调课' }],
  notices: [{ id: 'no1', title: '停水通知', body: '周六上午停水' }],
  focusLog: [{ id: 'f1', title: 'OS 实验专注', min: 25 }],
  countdowns: [{ id: 'c1', title: '期末考试', note: '操作系统和网络' }]
};
const tpl = {
  tasks: [{ id: 'tt1', name: '读书笔记', title: '读书笔记模板', course: '通用' }],
  events: [{ id: 'te1', name: '组会模板', title: '组会', place: '线上会议' }]
};
const DB = {
  state: state,
  rev: () => rev,
  templateList: (type) => { buildsOfTpl++; return tpl[type] || []; }
};
const SearchIndex = new Function('DB', src + '\nreturn SearchIndex;')(DB);

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

/* 1. 空关键词不命中也不建索引 */
eq(SearchIndex.query('tasks', '', 10).length, 0, '空关键词返回空');
eq(SearchIndex.query('tasks', '   ', 10).length, 0, '全空格返回空');
eq(SearchIndex.builds(), 0, '空关键词不建索引');

/* 2. 首次查询建一次；字段覆盖 */
const r1 = SearchIndex.query('tasks', 'os', 10);
eq(r1.length, 1, '任务按标题（大小写不敏感）命中');
eq(r1[0].id, 't1');
eq(SearchIndex.query('tasks', '调度算法', 10)[0].id, 't1', '任务描述命中');
eq(SearchIndex.query('tasks', '进程 状态图', 10)[0].id, 't1', '任务步骤命中');
eq(SearchIndex.query('tasks', 'example.com/os-lab', 10)[0].id, 't1', '任务链接命中');
eq(SearchIndex.query('tasks', 'cet6', 10)[0].id, 't3', '大小写不敏感（CET6 → cet6）');
eq(SearchIndex.query('tasks', 'list 12', 10)[0].id, 't3', '步骤间用空格拼');
eq(SearchIndex.query('tasks', '不存在的东西', 10).length, 0, '不命中返回空');
eq(SearchIndex.query('tasks', 'os', 10)[0], state.tasks[0], '返回原对象引用');
ok(SearchIndex.builds() === 1, '多次查询只建一次索引');

/* 3. 各类别覆盖 */
eq(SearchIndex.query('events', '计算器', 10)[0].id, 'e1', '日程 note 命中');
eq(SearchIndex.query('events', '活动中心', 10)[0].id, 'e3', '日程 place 命中');
eq(SearchIndex.query('events', '自动排期', 10).length, 0, 'auto 自动排期块不进搜索索引');
eq(SearchIndex.query('notes', '礼物', 10)[0].id, 'n1', '事项 tags 命中');
eq(SearchIndex.query('notes', '草莓', 10)[0].id, 'n1', '事项 content 命中');
eq(SearchIndex.query('notes', '室友', 10)[0].id, 'n1', '事项 body 命中');
eq(SearchIndex.query('money', '食堂', 10)[0].id, 'm1', '账目 note 命中');
eq(SearchIndex.query('money', '餐饮', 10)[0].id, 'm1', '账目分类命中');
eq(SearchIndex.query('money', '15.5', 10)[0].id, 'm1', '账目金额数字也能搜');
eq(SearchIndex.query('habits', '晨跑', 10)[0].id, 'h1', '习惯名命中');
eq(SearchIndex.query('ingestLog', '高数调课', 10)[0].id, 'i1', '投喂摘要命中');
eq(SearchIndex.query('ingestLog', '课表截图', 10)[0].id, 'i1', '投喂文件名命中');
eq(SearchIndex.query('notices', '停水', 10)[0].id, 'no1', '通知标题命中');
eq(SearchIndex.query('notices', '周六', 10)[0].id, 'no1', '通知正文命中');
eq(SearchIndex.query('focusLog', '实验专注', 10)[0].id, 'f1', '专注记录标题命中');
eq(SearchIndex.query('countdowns', '网络', 10)[0].id, 'c1', '倒数日备注命中');
eq(SearchIndex.query('tplTasks', '读书', 10)[0].id, 'tt1', '任务模板名命中');
eq(SearchIndex.query('tplTasks', '通用', 10)[0].id, 'tt1', '任务模板 course 命中');
eq(SearchIndex.query('tplEvents', '线上会议', 10)[0].id, 'te1', '日程模板地点命中');
eq(SearchIndex.query('不存在类别', 'x', 10).length, 0, '未知类别返回空');

/* 4. limit：达到上限就提前停；0 / null / 省略都表示不限 */
const many = [];
for (let i = 0; i < 40; i++) many.push({ id: 'mk' + i, title: '批量任务 ' + i, course: '测试', steps: [], links: [] });
state.tasks = state.tasks.concat(many);
rev++;
const lim = SearchIndex.query('tasks', '批量任务', 5);
eq(lim.length, 5, 'limit=5 只回 5 条');
eq(lim[0].id, 'mk0'); eq(lim[4].id, 'mk4');
eq(SearchIndex.query('tasks', '批量任务', 0).length, 40, 'limit=0 不限');
eq(SearchIndex.query('tasks', '批量任务', null).length, 40, 'limit=null 不限');
eq(SearchIndex.query('tasks', '批量任务').length, 40, '不传 limit 不限');
eq(SearchIndex.query('tasks', '批量任务', 1000).length, 40, 'limit 超过总数');
eq(SearchIndex.query('tasks', '批量任务', 1).length, 1, 'limit=1');

/* 5. rev 变化触发重建，旧缓存失效 */
const before = SearchIndex.builds();
state.tasks[0].title = '写 编译原理 实验报告';
rev++;
eq(SearchIndex.query('tasks', 'os 实验', 10)[0].id, 't1', '多关键词：os 命中原链接、实验命中新标题');
eq(SearchIndex.query('tasks', 'os 不存在词', 10).length, 0, '多关键词必须全部命中');
eq(SearchIndex.query('tasks', '编译原理', 10)[0].id, 't1', '新标题能搜到');
eq(SearchIndex.builds(), before + 1, 'rev 变了只重建一次');
SearchIndex.ensure(); SearchIndex.stats();
eq(SearchIndex.builds(), before + 1, '重复 ensure/stats 不再重建');

/* 6. stats 计数 */
const st = SearchIndex.stats();
eq(st.rev, rev, 'stats.rev 跟随');
eq(st.counts.events, 2, 'events 数量不含 auto（共 3 条，auto 1 条）');
eq(st.counts.tasks, 43, 'tasks 数量 3 + 40');
eq(st.counts.notes, 1); eq(st.counts.money, 1); eq(st.counts.habits, 1);
eq(st.counts.ingestLog, 1); eq(st.counts.notices, 1); eq(st.counts.focusLog, 1); eq(st.counts.countdowns, 1);
eq(st.counts.tplTasks, 1); eq(st.counts.tplEvents, 1);
eq(st.builds, before + 1);

/* 7. 脏数据容错：缺数组 / 缺字段 / null 条目 */
state.tasks.push(null, '坏数据', { id: 't9' }, { id: 't10', title: null, steps: null, links: null });
rev++;
const t9 = SearchIndex.query('tasks', 't9', 10);
eq(t9.length, 0, '全空字段不会误命中（id 不进检索文本）');
eq(SearchIndex.query('tasks', '编译原理', 10)[0].id, 't1', '脏数据不影响正常命中');
const savedTasks = state.tasks;
state.tasks = undefined;
rev++;
eq(SearchIndex.query('tasks', 'x', 10).length, 0, '数组缺失也不崩');
state.tasks = savedTasks;

/* 8. reset 后强制重建 */
const b0 = SearchIndex.builds();
SearchIndex.reset();
SearchIndex.query('habits', '晨跑', 10);
eq(SearchIndex.builds(), b0 + 1, 'reset 后第一次查询会重建');

/* 9. v5.91：多关键词 AND、权重排序、模糊兜底、词拆分 */
eq(SearchIndex.termsOf('OS, os 实验、测试;  ').join('|'), 'os|实验|测试', '词拆分：空格/中英文逗号分号顿号，小写去重');
eq(SearchIndex.fuzzy('a b c', 'abc'), true, '子序列模糊：字符按顺序出现');
eq(SearchIndex.fuzzy('abc', 'xyz'), false, '子序列模糊：缺字符不命中');
eq(SearchIndex.fuzzy('abc', 'a'), false, '子序列模糊至少 2 字符');
state.notes = [
  { id: 'nA', title: '操作系统实验报告', content: '' },
  { id: 'nB', title: '实验报告', content: '操作系统' },
  { id: 'nC', title: '实验', content: '操作系统 报告' },
  { id: 'nD', title: '无关', content: '操 作 系 统 实 验 报 告' },
  { id: 'nE', title: '其他', content: '操作系统实验报告' }
];
rev++;
const multi = SearchIndex.query('notes', '操作系统 实验报告', 10).map(x => x.id);
eq(multi.join(','), 'nA,nB,nE,nD', '多关键词排序：标题全命中 > 标题+正文 > 正文 > 模糊兜底');
eq(SearchIndex.query('notes', '操作系统 实验报告 不存在', 10).length, 0, '多关键词有一个不命中就排除');
eq(SearchIndex.query('notes', '操作系统, 实验报告', 10).map(x => x.id).join(',') , 'nA,nB,nE,nD', '英文逗号分隔等价空格');
eq(SearchIndex.query('notes', '操作系统 实验报告', 2).map(x => x.id).join(','), 'nA,nB', '先按权重排序再截断 limit');
eq(SearchIndex.query('notes', '操作系统实验报告', 10).map(x => x.id).join(','), 'nA,nE,nD', '单关键词：标题 > 正文 > 模糊');
eq(SearchIndex.query('notes', '实验报告', 10).map(x => x.id).join(','), 'nB,nA,nE,nD', '标题完全相等 > 标题开头包含 > 正文 > 模糊');
eq(SearchIndex.query('notes', 'nC', 10).length, 0, 'id 不参与搜索');
eq(SearchIndex.query('notes', '实验 不存在词', 10).length, 0, '多词部分命中不返回');
ok(SearchIndex.termsOf('').length === 0, '空查询无词');

console.log(`搜索索引测试全部通过（${n} 项断言）`);