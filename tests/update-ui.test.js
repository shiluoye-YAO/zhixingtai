/* 设置页「检查更新 / 一键升级」页面状态机测试：node tests/update-ui.test.js
   桩 window.ZxtDesk / U / document，检查各阶段文案、按钮显隐、进度条、错误处理与说明弹窗。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'updater-ui.js'), 'utf8');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

function load() {
  const win = { ZXT_DESKTOP: true, ZXT_WEB_VERSION: '5.90' };
  const toasts = [], modals = [];
  const U = {
    esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: (m, k, ms) => toasts.push({ m, k, ms }),
    modal: (o) => { modals.push(o); }
  };
  const els = {};
  ['updBox', 'updState', 'updBar', 'updFill', 'updCheck', 'updApply', 'updNotes', 'updLog'].forEach(id => {
    els[id] = { id, textContent: '', hidden: false, disabled: false, style: {}, dataset: {} };
  });
  els.updState.textContent = '占位';
  const document = { getElementById: (id) => els[id] || null };
  const calls = { check: 0, download: 0 };
  let cbCheck = null, cbApply = null, cbProgress = null, onReady = null;
  win.ZxtDesk = {
    checkUpdate: (cb) => { calls.check++; cbCheck = cb; },
    downloadUpdate: (cb) => { calls.download++; cbApply = cb; },
    onUpdateProgress: (cb) => { cbProgress = cb; }
  };
  const UpdateUI = new Function('window', 'U', 'document', src + '\nreturn UpdateUI;')(win, U, document);
  const resolveCheck = (r) => { const cb = cbCheck; cbCheck = null; if (cb) cb(r); };
  const resolveApply = (r) => { const cb = cbApply; cbApply = null; if (cb) cb(r); };
  const progress = (pct, text) => { if (cbProgress) cbProgress(pct, text); };
  return { UpdateUI, win, U, toasts, modals, els, calls, resolveCheck, resolveApply, progress };
}

const INFO = {
  ok: true, current: '5.90', latest: '5.91', hasUpdate: true, name: 'v5.91',
  notes: '· 修复一个小问题\n· 新增功能 <b>高亮</b>', publishedAt: '2026-12-29T08:00:00Z',
  htmlUrl: 'https://github.com/shiluoye-YAO/zhixingtai/releases/tag/v5.91',
  assetName: 'zhixingtai-5.91-win-x64.zip', assetUrl: 'https://example.com/a.zip', assetApiUrl: '', assetSize: 12 * 1024 * 1024,
  lastLog: '2026-12-28 10:00:00 OK 已升级到 v5.90'
};

/* 1. 非桌面端不显示卡片、检查时只提示 */
{
  const env = load();
  env.win.ZXT_DESKTOP = false;
  eq(env.UpdateUI.html(), '', '非桌面版不渲染更新卡片');
  env.UpdateUI.check();
  eq(env.calls.check, 0, '非桌面版不会发检查请求');
  eq(env.toasts.length, 1, '提示只在桌面版可用');
  ok(env.toasts[0].m.indexOf('桌面版') >= 0 && env.toasts[0].k === 'warn', '提示文案与类型');
}

/* 2. 初始 idle 状态 HTML */
const env = load();
const U = env.UpdateUI;
eq(U._state.phase, 'idle');
const h0 = U.html();
ok(h0.indexOf('id="updBox"') >= 0 && h0.indexOf('data-phase="idle"') >= 0, '有 updBox 且 phase=idle');
ok(h0.indexOf('当前 v5.90') >= 0, '初始显示当前版本');
ok(h0.indexOf('	id="updCheck"') >= 0 || h0.indexOf('id="updCheck"') >= 0, '有检查按钮');
ok(/id="updApply"[^>]*hidden/.test(h0), 'idle 时升级按钮隐藏');
ok(/id="updNotes"[^>]*hidden/.test(h0), 'idle 时说明按钮隐藏');
ok(/id="updBar"[^>]*hidden/.test(h0), 'idle 时进度条隐藏');
ok(h0.indexOf('检查更新') >= 0, '检查按钮文案');

/* 3. check → checking：重复点击被忽略；返回有新版本 → available */
U.check();
eq(U._state.phase, 'checking');
eq(env.calls.check, 1, '发了一次检查请求');
ok(U._text().indexOf('正在向 GitHub Releases 检查更新') >= 0, 'checking 文案');
ok(/id="updCheck"[^>]*disabled/.test(U.html()), '检查中按钮禁用');
U.check();
eq(env.calls.check, 1, '检查中重复点击不发请求');
U._reset(); env.UpdateUI.check(); env.resolveCheck(INFO);
eq(U._state.phase, 'available');
eq(U._state.info.latest, '5.91');
const t1 = U._text();
ok(t1.indexOf('发现新版本 v5.91') >= 0 && t1.indexOf('当前 v5.90') >= 0, 'available 文案含新旧版本');
ok(t1.indexOf('zhixingtai-5.91-win-x64.zip') >= 0 && t1.indexOf('12.0 MB') >= 0, 'available 文案含安装包名与大小');
const h1 = U.html();
ok(!/id="updApply"[^>]*hidden/.test(h1), 'available 时升级按钮显示');
ok(!/id="updNotes"[^>]*hidden/.test(h1), 'available 时有说明按钮');
ok(/id="updCheck"[^>]*>重新检查</.test(h1) || h1.indexOf('>重新检查<') >= 0, '检查完按钮变「重新检查」');
ok(env.toasts.some(t => t.m.indexOf('发现新版本 v5.91') >= 0), '发现新版会 toast 提示');
ok(h1.indexOf('上次升级记录') >= 0 && h1.indexOf('OK 已升级到 v5.90') >= 0, '显示上次升级记录');

/* 4. 更新说明弹窗：转义 + 换行转 <br> + 元信息 */
U.notes();
eq(env.modals.length, 1, '打开说明弹窗');
const m = env.modals[0];
ok(m.title === 'v5.91 更新说明', '弹窗标题');
ok(m.body.indexOf('&lt;b&gt;高亮&lt;/b&gt;') >= 0, '说明里的 HTML 被转义');
ok(m.body.indexOf('<ul class="upd-ul">') >= 0 && m.body.indexOf('<li>修复一个小问题</li>') >= 0, '· 列表渲染成 ul/li');
ok(m.body.indexOf('<li>新增功能 &lt;b&gt;高亮&lt;/b&gt;</li>') >= 0, '列表项里的 HTML 仍被转义');
ok(m.body.indexOf('当前 v5.90 → 最新 v5.91') >= 0, '元信息含版本变化');
ok(m.body.indexOf('releases/tag/v5.91') >= 0, '显示发布页地址');

/* 4b. v5.91 更新说明 Markdown-lite 渲染 */
const R = U.renderNotes;
const md = R('## 新功能\n\n- **粗体** 与 `代码`\n- [发布页](https://example.com/a?x=1&y=2)\n\n1. 第一步\n2. 第二步\n\n普通一段\n第二行<script>x</script>\n\n**未闭合');
ok(md.indexOf('<div class="upd-h">新功能</div>') >= 0, '## 标题渲染');
ok(md.indexOf('<strong>粗体</strong>') >= 0, '**粗体** 渲染');
ok(md.indexOf('<code>代码</code>') >= 0, '`代码` 渲染');
ok(md.indexOf('<a href="https://example.com/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">发布页</a>') >= 0, '链接渲染且 & 转义、带安全属性');
ok(md.indexOf('<ol class="upd-ol"><li>第一步</li><li>第二步</li></ol>') >= 0, '编号列表渲染成 ol/li');
ok(md.indexOf('<p class="upd-p">普通一段<br>第二行&lt;script&gt;x&lt;/script&gt;</p>') >= 0, '普通段落换行成 br 且脚本转义');
ok(md.indexOf('<strong>') >= 0 && md.indexOf('**未闭合') >= 0, '未闭合的 ** 原样保留不吞字符');
ok(R('').indexOf('无内容') >= 0 && R(null).indexOf('无内容') >= 0, '空说明有兜底');
ok(R('javascript:alert(1)').indexOf('<a ') < 0, '非 http(s) 链接不生成 <a>');
ok(R('- 外层\n  - 子项').indexOf('<li>外层</li><li>子项</li>') >= 0, '缩进列表项也能渲染');
/* v5.92：围栏代码块 / 引用 / 分割线 / 未闭合代码块 */
const md2 = R('```js\nconst a = 1 < 2;\n```\n\n> 引用 **重点**\n\n---\n\n后文');
ok(md2.indexOf('<pre class="upd-code"><code>const a = 1 &lt; 2;</code></pre>') >= 0, '围栏代码块渲染且转义');
ok(md2.indexOf('<blockquote class="upd-q">引用 <strong>重点</strong></blockquote>') >= 0, '引用块渲染');
ok(md2.indexOf('<hr class="upd-hr">') >= 0 && md2.indexOf('<p class="upd-p">后文</p>') >= 0, '分割线后的段落');
ok(R('```\n<b>没闭合</b>\n第二行').indexOf('<pre class="upd-code"><code>&lt;b&gt;没闭合&lt;/b&gt;\n第二行</code></pre>') >= 0, '未闭合代码块整体转义');
ok(R('> <script>x</script>').indexOf('&lt;script&gt;x&lt;/script&gt;') >= 0 && R('> <script>x</script>').indexOf('<script>') < 0, '引用块内脚本转义');

/* 5. apply → downloading → 进度 → applying */
U.apply();
eq(U._state.phase, 'downloading');
eq(env.calls.download, 1, '发起下载');
ok(U._text().indexOf('正在下载并校验：0%') >= 0, '下载初始文案');
env.progress(42, '已下载 600 / 1400 KB');
eq(U._state.pct, 42);
ok(U._state.text === '已下载 600 / 1400 KB', '进度文本记录');
ok(U._text().indexOf('42%') >= 0 && U._text().indexOf('已下载 600 / 1400 KB') >= 0, '下载中文案含百分比与文本');
const h2 = U.html();
ok(!/id="updBar"[^>]*hidden/.test(h2) && h2.indexOf('width:42%') >= 0, '进度条显示 42%');
ok(/id="updCheck"[^>]*disabled/.test(h2), '下载中禁用检查按钮');
ok(/id="updApply"[^>]*hidden/.test(h2), '下载中隐藏升级按钮');
U.apply(); eq(env.calls.download, 1, '下载中重复点升级不会重复下载');
env.progress(120, '越多越界');
eq(U._state.pct, 100, '进度上限 100');
env.progress(-5, '负值');
eq(U._state.pct, 0, '进度下限 0');
env.resolveApply({ ok: true, version: '5.91' });
eq(U._state.phase, 'applying');
ok(U._text().indexOf('正在重启并升级') >= 0, 'applying 文案');
const h3 = U.html();
ok(h3.indexOf('width:100%') >= 0, 'applying 时进度条 100%');
ok(/id="updCheck"[^>]*disabled/.test(h3), 'applying 时按钮仍禁用');
ok(/id="updApply"[^>]*hidden/.test(h3), 'applying 时隐藏升级按钮');
const beforeCheck = env.calls.check;
U.check(); eq(env.calls.check, beforeCheck, 'applying 期间不能重新检查');

/* 6. 下载失败 → error，可重新检查 */
U._reset();
U.check();
env.resolveCheck(INFO);
eq(U._state.phase, 'available');
const beforeDl = env.calls.download;
U.apply();
eq(env.calls.download, beforeDl + 1, '重新发起下载');
env.resolveApply({ ok: false, error: '安装包里缺少 知行台.exe' });
eq(U._state.phase, 'error');
ok(U._text().indexOf('更新失败：安装包里缺少 知行台.exe') >= 0, '下载失败文案');
const h4 = U.html();
ok(!/id="updCheck"[^>]*disabled/.test(h4), '出错后检查按钮恢复可点');
ok(/id="updApply"[^>]*hidden/.test(h4), '出错后隐藏升级按钮');

/* 6b. v5.94 当前平台不支持自动覆盖：按钮变「打开发布页」，点击后回 available + toast，不进入错误态 */
{
  const envU = load();
  const U2 = envU.UpdateUI;
  U2.check();
  envU.resolveCheck(Object.assign({}, INFO, {
    current: '5.94', latest: '5.95', autoApply: false, assetName: '', assetSize: 0, assetMode: 'unsupported',
    htmlUrl: 'https://github.com/shiluoye-YAO/zhixingtai/releases/tag/v5.95'
  }));
  eq(U2._state.phase, 'available', '不支持自动覆盖时仍为 available');
  const t = U2._text();
  ok(t.indexOf('没有适用于当前平台的自动升级包') >= 0, 'unsupported 文案提示没有自动升级包');
  ok(t.indexOf('当前平台将打开发布页手动下载') >= 0, 'unsupported 文案提示打开发布页');
  const h = U2.html();
  ok(h.indexOf('>打开发布页<') >= 0 && h.indexOf('一键升级并重启') < 0, '按钮文案改为打开发布页');
  ok(envU.toasts.some(x => x.m.indexOf('打开发布页') >= 0), '发现新版 toast 引导打开发布页');
  U2.apply();
  eq(envU.calls.download, 1, '仍调用 downloadUpdate 让外壳打开发布页');
  eq(U2._state.phase, 'downloading', '等待外壳回应期间为 downloading');
  envU.resolveApply({ ok: false, unsupported: true });
  eq(U2._state.phase, 'available', '外壳回应 unsupported 后回到 available');
  eq(U2._state.error, '', '不记录错误');
  ok(U2._text().indexOf('更新失败') < 0, '不显示更新失败');
  ok(envU.toasts[envU.toasts.length - 1].m.indexOf('已打开 GitHub Release 页面') >= 0, '提示已打开发布页');
  ok(envU.els.updApply.textContent === '打开发布页' && envU.els.updApply.hidden === false, 'paint 恢复按钮与文案');
  ok(/id="updCheck"[^>]*>重新检查</.test(U2.html()) || U2.html().indexOf('>重新检查<') >= 0, '检查按钮可用');
}

/* 7. 检查失败 / 已是最新 */
U._reset();
U.check();
env.resolveCheck({ ok: false, error: '仓库是私有的（或还没发布 Release）' });
eq(U._state.phase, 'error');
ok(U._text().indexOf('仓库是私有的') >= 0, '检查失败显示原因');
U.check();
env.resolveCheck({ ok: false, error: '' });
eq(U._state.phase, 'error');
ok(U._text().indexOf('网络或接口错误') >= 0, '空错误也有兜底文案');
U._reset();
U.check();
env.resolveCheck({ ok: true, current: '5.90', latest: '5.90', hasUpdate: false, notes: '', publishedAt: '2026-12-29T08:00:00Z' });
eq(U._state.phase, 'latest');
const t5 = U._text();
ok(t5.indexOf('已是最新版本 v5.90') >= 0, '最新版本文案');
const h5 = U.html();
ok(/id="updApply"[^>]*hidden/.test(h5), '已是最新时隐藏升级按钮');
ok(/id="updNotes"[^>]*hidden/.test(h5), '没有说明时隐藏说明按钮');
ok(h5.indexOf('>重新检查<') >= 0, '已是最新按钮为重新检查');
U.notes();
eq(env.toasts[env.toasts.length - 1].m.indexOf('没有写更新说明') >= 0, true, '没有说明时 toast 提示');

/* 8. paint 直接改 DOM 元素（不整块重渲染） */
U._reset(); U.check(); env.resolveCheck(INFO); U.apply(); env.progress(66, '解压中');
U.paint();
eq(env.els.updBox.dataset.phase, 'downloading', 'paint 更新 data-phase');
ok(env.els.updState.textContent.indexOf('66%') >= 0, 'paint 更新文案');
eq(env.els.updFill.style.width, '66%', 'paint 更新进度条宽度');
eq(env.els.updBar.hidden, false, 'paint 显示进度条');
eq(env.els.updCheck.disabled, true, 'paint 禁用检查按钮');
eq(env.els.updApply.hidden, true, 'paint 隐藏升级按钮');
eq(env.els.updNotes.hidden, false, 'paint 显示说明按钮');
env.els.updLog.hidden = true;
U.paint();
eq(env.els.updLog.hidden, false, 'paint 显示上次升级记录');
ok(env.els.updLog.textContent.indexOf('上次升级记录') >= 0, 'paint 填日志文本');
env.els.updBox = null;
eq(U.paint(), undefined, '找不到 updBox 时 paint 安全返回');
delete env.els.updBox;

/* 9. 异常保护：桌面对象报错不崩 */
const env2 = load();
env2.win.ZxtDesk.checkUpdate = () => { throw new Error('桥断了'); };
env2.UpdateUI.check();
eq(env2.UpdateUI._state.phase, 'error');
ok(env2.UpdateUI._text().indexOf('桥断了') >= 0, '同步异常也进入 error 状态');
const env3 = load();
env3.UpdateUI.check(); env3.resolveCheck(INFO);
env3.win.ZxtDesk.downloadUpdate = () => { throw new Error('下载桥断了'); };
env3.UpdateUI.apply();
eq(env3.UpdateUI._state.phase, 'error');
ok(env3.UpdateUI._text().indexOf('下载桥断了') >= 0, '下载同步异常进入 error 状态');

console.log(`更新界面状态机测试全部通过（${n} 项断言）`);