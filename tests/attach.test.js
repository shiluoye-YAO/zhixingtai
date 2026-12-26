/* 附件的纯函数测试（IndexedDB 相关的部分只能在应用里点，这里测大小换算和准入判断）
   node tests/attach.test.js */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'attachments.js'), 'utf8');
const Attach = new Function(src + '\nreturn Attach;')();

assert.strictEqual(Attach.human(0), '0 B');
assert.strictEqual(Attach.human(512), '512 B');
assert.strictEqual(Attach.human(1024), '1.0 KB');
assert.strictEqual(Attach.human(1536), '1.5 KB');
assert.strictEqual(Attach.human(1024 * 1024), '1.0 MB');
assert.strictEqual(Attach.human(20 * 1024 * 1024), '20 MB');

assert.strictEqual(Attach.icon('报告.pdf'), '📕');
assert.strictEqual(Attach.icon('data.XLSX'), '📗');
assert.strictEqual(Attach.icon('课件.pptx'), '📙');
assert.strictEqual(Attach.icon('照片.jpg'), '🖼');
assert.strictEqual(Attach.icon('打包.zip'), '🗜');
assert.strictEqual(Attach.icon('没有扩展名'), '📎');
assert.strictEqual(Attach.ext('A.PDF'), 'pdf');

const big = { name: '视频.mp4', size: 21 * 1024 * 1024 };
const r1 = Attach.checkFile(big, 0);
assert.ok(!r1.ok && /单个上限/.test(r1.msg), '超过 20 MB 应被挡下');

const okFile = { name: '课件.pdf', size: 5 * 1024 * 1024 };
assert.ok(Attach.checkFile(okFile, 0).ok, '正常文件应放行');

const r2 = Attach.checkFile(okFile, 299 * 1024 * 1024);
assert.ok(!r2.ok && /超过/.test(r2.msg), '总量超限应被挡下');

assert.ok(!Attach.checkFile({ name: '空.txt', size: 0 }, 0).ok, '空文件应被挡下');
assert.ok(!Attach.checkFile(null, 0).ok, '没选文件应被挡下');

/* v5.79 拖拽/多选去重 + 合计 */
const a1 = { name: '课件.pdf', size: 1000, lastModified: 111 };
const a2 = { name: '数据.xlsx', size: 2000, lastModified: 222 };
assert.strictEqual(Attach.sumSize([a1, a2]), 3000);
assert.strictEqual(Attach.sumSize([]), 0);
assert.strictEqual(Attach.sumSize([a1, null, { name: '没大小' }]), 1000);

const dup = { name: '课件.pdf', size: 1000, lastModified: 111 };
const merged = Attach.merge([a1], [dup, a2]);
assert.strictEqual(merged.length, 2, '同名同大小同时间应算同一份');
assert.strictEqual(merged[1].name, '数据.xlsx');

const sameNameDiffSize = { name: '课件.pdf', size: 1200, lastModified: 111 };
assert.strictEqual(Attach.merge([a1], [sameNameDiffSize]).length, 2, '同名但大小不同应保留');
assert.strictEqual(Attach.merge([], [a1, a2, dup]).length, 2, '一次拖入多份也要去重');
assert.strictEqual(Attach.merge([a1], []).length, 1, '没新文件时保持原样');

console.log('附件测试全部通过（23 项断言）');
/* v5.80 回收站里的任务仍算「在用」，清理不能碰 */
const stTrash = {
  tasks: [{ id: 't1', attachments: [{ id: 'f1' }] }],
  trash: [{ id: 't9', attachments: [{ id: 'f2' }] }, { id: 't8' }]
};
const refs = Attach.refsOf(stTrash);
assert.ok(refs.active.has('f1'), '任务上的附件应算在用');
assert.ok(refs.trash.has('f2'), '回收站任务上的附件应单独记');
assert.ok(!refs.active.has('f2'), '回收站的不能混进任务集合');
assert.strictEqual(refs.active.size, 1);
assert.strictEqual(refs.trash.size, 1);
assert.strictEqual(Attach.refsOf({}).active.size, 0, '空状态不能报错');
assert.strictEqual(Attach.refsOf(null).trash.size, 0, 'null 也不能报错');
console.log('回收站附件保护 7 项通过');

/* 回收站真实结构是 {id,kind,at,data,extra}，任务本体在 data 里 */
const stWrap = {
  tasks: [],
  trash: [
    { id: 'tr1', kind: 'task', data: { id: 't1', attachments: [{ id: 'fw1' }] } },
    { id: 'tr2', kind: 'event', data: { id: 'e1' } }
  ]
};
const refsWrap = Attach.refsOf(stWrap);
assert.ok(refsWrap.trash.has('fw1'), '回收站包装层里的附件要认出来');
assert.strictEqual(refsWrap.trash.size, 1);
console.log('回收站包装结构 2 项通过');
