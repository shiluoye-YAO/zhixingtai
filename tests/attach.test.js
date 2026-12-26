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

console.log('附件测试全部通过（16 项断言）');