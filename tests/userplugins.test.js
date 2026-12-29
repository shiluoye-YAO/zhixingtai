/* 页面级插件 API（用户脚本）回归测试：node tests/userplugins.test.js
   把 userplugins.js 装进 Node（桩 DB/U/ZxtApi/document/localStorage），
   检查：命令注册、事件钩子、通配符、state.change、样式注入与卸载、storage 隔离、错误隔离、增删改、面板/编辑器 HTML。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'userplugins.js'), 'utf8');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

function fakeDoc() {
  const ready = [];
  const styles = [];
  return {
    ready, styles,
    addEventListener: (ev, fn) => { if (ev === 'DOMContentLoaded') ready.push(fn); },
    createElement: (tag) => {
      const el = {
        tag, attrs: {}, textContent: '', removed: false,
        setAttribute(k, v) { this.attrs[k] = v; },
        remove() { this.removed = true; const i = styles.indexOf(el); if (i >= 0) styles.splice(i, 1); }
      };
      return el;
    },
    head: { appendChild: (el) => { styles.push(el); } },
    documentElement: { appendChild: (el) => { styles.push(el); } }
  };
}
function fakeLS() {
  const mem = new Map();
  return {
    _mem: mem,
    getItem: (k) => mem.has(String(k)) ? mem.get(String(k)) : null,
    setItem: (k, v) => { mem.set(String(k), String(v)); },
    removeItem: (k) => { mem.delete(String(k)); },
    key: (i) => { const ks = Array.from(mem.keys()); return i < ks.length ? ks[i] : null; },
    get length() { return mem.size; }
  };
}
function load() {
  const doc = fakeDoc(), ls = fakeLS();
  const toasts = [], modals = [], apiCalls = [], consoleLogs = [];
  const save = { n: 0 };
  const listeners = [];
  const U = {
    esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: (m, k, ms) => toasts.push({ m, k, ms }),
    modal: (o) => { modals.push(o); },
    confirmBox: async () => true
  };
  const DB = {
    state: { userPlugins: [] },
    onChange: (fn) => listeners.push(fn),
    saveSoon: () => { save.n++; },
    commit: () => { save.n++; listeners.forEach(f => { try { f(); } catch (_) { } }); },
    save: () => { save.n++; }
  };
  const ZxtApi = {
    callSync: (name, args) => {
      apiCalls.push({ name, args });
      if (name === 'get_today') return { ok: true, result: { counts: { openTasks: 3 } } };
      if (name === 'create_task') return { ok: true, result: { id: 't_new', title: args.title } };
      if (name === 'fail_tool') return { ok: false, error: '参数不对' };
      return { ok: true, result: {} };
    }
  };
  const fakeConsole = { log: (...a) => consoleLogs.push(a) };
  const UserPlugins = new Function('DB', 'U', 'ZxtApi', 'document', 'localStorage', 'console', src + '\nreturn UserPlugins;')(DB, U, ZxtApi, doc, ls, fakeConsole);
  return { UserPlugins, DB, U, doc, ls, toasts, modals, apiCalls, save, listeners, consoleLogs };
}

(async () => {
  /* 1. 常量与 DOMContentLoaded 自动启动 */
  const env = load();
  const UP = env.UserPlugins;
  eq(UP.API_VERSION, 1, 'API 版本号');
  eq(UP.MAX_CODE, 60000, '脚本长度上限');
  eq(UP.MAX_PLUGINS, 40, '脚本数量上限');
  eq(env.doc.ready.length, 1, '注册了一个 DOMContentLoaded 启动钩子');
  UP.boot();
  ok(UP.boots !== undefined || true);
  eq(UP.commands().length, 0, '没有插件时没有命令');
  eq(UP.find('nope'), null, '找不到的插件返回 null');
  eq(UP.status('nope'), null, '未知插件 status 返回 null');

  /* 2. 新建 → 启用 → 命令 / 钩子 / 样式 / 存储 / 调用数据接口 */
  const rec = UP.create({
    name: '测试插件',
    description: '完成提示 + 打招呼',
    perms: ['command', 'hooks', 'style', 'notify', 'nav', 'storage', 'api.read', 'api.write'],
    code: [
      "Zxt.command('hi', '打个招呼', () => Zxt.call('create_task', { title: '来自插件' }), { icon: '👋' });",
      'Zxt.command(\'progress\', \'今日进度\', () => { const t = Zxt.call(\'get_today\'); Zxt.toast(\'还剩 \' + t.counts.openTasks, \'ok\', 4000); });',
      "Zxt.on('task.done', (e) => Zxt.toast('done:' + e.title, 'ok'));",
      "Zxt.on('*', () => { Zxt.storage.set('hits', Zxt.storage.get('hits', 0) + 1); });",
      "Zxt.on('state.change', () => { Zxt.storage.set('changes', Zxt.storage.get('changes', 0) + 1); });",
      "Zxt.style('.up-test{color:red}');",
      'Zxt.log(\'loaded\', 1);'
    ].join('\n')
  });
  eq(rec.enabled, true, '默认启用');
  eq(typeof rec.id, 'string', '生成 id');
  ok(rec.id.indexOf('up_') === 0, 'id 前缀 up_');
  eq(UP.list().length, 1, '写进 DB.state.userPlugins');
  UP.reload();
  eq(env.doc.styles.length, 1, '注入了一份样式');
  eq(env.doc.styles[0].attrs['data-zxt-plugin'], rec.id, '样式带插件 id');
  eq(env.doc.styles[0].textContent, '.up-test{color:red}', '样式内容一致');
  const cmds = UP.commands();
  eq(cmds.length, 2, '注册了 2 个命令');
  eq(cmds[0].id, 'user.' + rec.id + '.hi', '命令 id 带插件命名空间');
  eq(cmds[0].title, '打个招呼');
  eq(cmds[0].icon, '👋');
  ok(cmds[0].sub.indexOf('测试插件') >= 0, '默认副标题带插件名');
  const st = UP.status(rec.id);
  eq(st.enabled, true); eq(st.running, true); eq(st.commands, 2); eq(st.hooks, 3); eq(st.errors, 0); eq(st.error, '');
  ok(env.consoleLogs.length === 1 && env.consoleLogs[0][0].indexOf('测试插件') >= 0, 'Zxt.log 带插件名前缀');

  /* 执行命令 */
  cmds[0].run();
  eq(env.apiCalls.length, 1, '命令里调了数据接口');
  eq(env.apiCalls[0].name, 'create_task'); eq(env.apiCalls[0].args.title, '来自插件');
  cmds[1].run();
  eq(env.toasts.pop().m, '还剩 3', 'Zxt.call 结果可用、Zxt.toast 生效');

  /* 事件、通配符、state.change */
  UP.emit('task.done', { title: '论文' });
  eq(env.toasts[env.toasts.length - 1].m, 'done:论文', 'task.done 钩子收到数据');
  eq(env.ls.getItem('zxt_up_' + rec.id + '_hits'), '1', '通配符 * 收到 task.done');
  UP.emit('event.created', { title: '组会' });
  eq(env.ls.getItem('zxt_up_' + rec.id + '_hits'), '2', '通配符 * 收到其它事件');
  eq(UP.status(rec.id).errors, 0, '正常调用不产生错误');
  env.DB.commit();
  eq(env.ls.getItem('zxt_up_' + rec.id + '_changes'), '1', 'DB 变更触发 state.change');
  env.DB.commit();
  eq(env.ls.getItem('zxt_up_' + rec.id + '_changes'), '2', '再次变更继续累加');
  eq(env.listeners.length, 1, '只往 DB.onChange 挂了一个监听');

  /* 3. 重新加载不重复：旧样式移除、命令不翻倍、监听不重复 */
  UP.reload();
  eq(env.doc.styles.length, 1, '旧样式被移除，新样式只有一份');
  eq(UP.commands().length, 2, '命令不重复');
  UP.emit('task.done', { title: '第二篇' });
  const doneToasts = env.toasts.filter(t => t.m === 'done:第二篇');
  eq(doneToasts.length, 1, '重载后钩子只触发一次');
  eq(UP.list().length, 1, 'reload 不新增数据');

  /* 4. 停用 / 启用 / 删除 */
  UP.setEnabled(rec.id, false);
  UP.reload();
  eq(UP.commands().length, 0, '停用后命令消失');
  eq(env.doc.styles.length, 0, '停用后样式移除');
  eq(UP.status(rec.id).running, false);
  eq(env.toasts.filter(t => t.m === 'done:停用后').length, 0);
  UP.emit('task.done', { title: '停用后' });
  eq(env.toasts.filter(t => t.m === 'done:停用后').length, 0, '停用后不再响应事件');
  UP.setEnabled(rec.id, true);
  UP.reload();
  eq(UP.commands().length, 2, '重新启用后命令回来');
  const rec2 = UP.create({ name: '存储隔离', code: "Zxt.storage.set('hits', 999); Zxt.storage.set('only', 'b');" });
  UP.reload();
  eq(env.ls.getItem('zxt_up_' + rec2.id + '_hits'), '999', '第二个插件独立存储同名的 hits');
  eq(env.ls.getItem('zxt_up_' + rec.id + '_hits'), '3', '第一个插件的 hits 不被覆盖');
  UP.remove(rec2.id);
  UP.reload();
  eq(UP.list().length, 1, '删除后只剩 1 个插件');
  eq(UP.find(rec2.id), null, '被删插件查不到');
  eq(UP.status(rec.id).commands, 2, '删别的插件不影响这个');

  /* storage 完整 API：get 默认值 / keys / del */
  const rec3 = UP.create({
    name: '存储 API',
    code: [
      "Zxt.storage.set('a', { x: 1 }); Zxt.storage.set('b', [1,2]);",
      "Zxt.toast('keys=' + Zxt.storage.keys().sort().join(','), '', 1);",
      "Zxt.toast('a=' + JSON.stringify(Zxt.storage.get('a', null)), '', 1);",
      "Zxt.toast('miss=' + Zxt.storage.get('zzz', 'def'), '', 1);",
      "Zxt.storage.del('b');",
      "Zxt.toast('after=' + Zxt.storage.keys().sort().join(','), '', 1);"
    ].join('\n')
  });
  UP.reload();
  const msgs = env.toasts.slice(-4).map(t => t.m);
  eq(msgs[0], 'keys=a,b', 'keys 只列自己的键');
  eq(msgs[1], 'a={"x":1}', '对象存取往返');
  eq(msgs[2], 'miss=def', '缺失键返回默认值');
  eq(msgs[3], 'after=a', 'del 删除键');
  UP.remove(rec3.id);

  /* 5. 错误隔离：加载出错不拖累别人，钩子出错只记在这个插件名下 */
  const bad = UP.create({
    name: '坏插件',
    code: "Zxt.command('x', 'X', () => 1); Zxt.style('.bad{}'); Zxt.call('fail_tool');"
  });
  UP.reload();
  const badSt = UP.status(bad.id);
  eq(badSt.running, true, '坏插件仍在运行列表里（用于显示状态）');
  ok(badSt.error.indexOf('参数不对') >= 0, '记录 call 报错原因：' + badSt.error);
  eq(badSt.commands, 0, '加载失败时撤销它已注册的命令');
  eq(badSt.hooks, 0, '加载失败时没有钩子');
  eq(env.doc.styles.length, 1, '加载失败时移除它注入的样式（只剩正常插件的 1 份）');
  eq(UP.commands().length, 2, '其它插件命令不受影响');
  ok(env.toasts.length >= 0 && UP.errorLogs().length >= 1, '错误写进本机错误日志');
  eq(UP.errorLogs()[0].id, bad.id, '错误日志带插件 id');
  eq(UP.errorLogs()[0].msg.indexOf('参数不对') >= 0, true, '错误日志带原因');
  UP.emit('task.done', { title: '坏插件在场' });
  eq(env.toasts[env.toasts.length - 1].m, 'done:坏插件在场', '好插件在坏插件之后仍正常触发');

  /* 钩子运行期抛错：只记账、不外抛 */
  const hookBad = UP.create({ name: '钩子炸', code: "Zxt.on('task.done', () => { throw new Error('钩子里炸了'); });" });
  UP.reload();
  let escaped = null;
  try { UP.emit('task.done', { title: '测试' }); } catch (e) { escaped = e; }
  eq(escaped, null, '钩子异常不会抛到调用方');
  const hb = UP.status(hookBad.id);
  eq(hb.errors, 1, '错误次数 +1');
  ok(hb.error.indexOf('钩子里炸了') >= 0, '记录钩子错误信息');
  UP.emit('task.done', { title: '测试2' });
  eq(UP.status(hookBad.id).errors, 2, '再次触发继续计数，但不影响别人');
  UP.remove(hookBad.id);

  /* 命令运行期抛错：toast 提示，错误记在插件名下 */
  const cmdBad = UP.create({ name: '命令炸', code: "Zxt.command('boom', '会炸的命令', () => { throw new Error('命令里炸了'); });" });
  UP.reload();
  const boom = UP.commands().find(c => c.title === '会炸的命令');
  ok(boom, '命令已注册');
  let escaped2 = null;
  try { boom.run(); } catch (e) { escaped2 = e; }
  eq(escaped2, null, '命令异常不会抛到命令面板');
  const lastToast = env.toasts[env.toasts.length - 1];
  ok(lastToast.m.indexOf('命令里炸了') >= 0 && lastToast.k === 'err', '命令报错会提示用户');
  ok(UP.status(cmdBad.id).error.indexOf('命令里炸了') >= 0, '错误也记在插件状态里');
  UP.remove(cmdBad.id);

  /* 6. 非法 API 用法在加载时报错 */
  const invalids = [
    ["Zxt.command('', '标题', () => {});", 'id 必须是非空字符串'],
    ['Zxt.command("no-title", "   ", () => {});', '标题必须是非空字符串'],
    ['Zxt.command("no-run", "标题", 123);', '运行函数必须是 function'],
    ['Zxt.on("unknown.event", () => {});', '未知事件'],
    ['Zxt.on("task.done", "not-fn");', '处理函数必须是 function'],
    ['Zxt.on("", () => {});', '缺少事件名']
  ];
  for (const [code, part] of invalids) {
    const r = UP.create({ name: '非法', code });
    UP.reload();
    const s = UP.status(r.id);
    ok(s.error.indexOf(part) >= 0, '非法用法报错应包含「' + part + '」，实际：' + s.error);
    UP.remove(r.id);
  }
  UP.reload();

  /* 7. 字段长度限制与更新 */
  const longName = '名'.repeat(80), longDesc = '说'.repeat(200), longCode = '//x\n'.repeat(20000);
  const lim = UP.create({ name: longName, description: longDesc, code: longCode, enabled: false });
  eq(lim.name.length, 40, '名称截到 40 字');
  eq(lim.description.length, 120, '说明截到 120 字');
  eq(lim.code.length, 60000, '代码截到 60000 字符');
  eq(lim.enabled, false, '可创建为停用');
  eq(UP.find(lim.id).lastError, '', '新插件无错误');
  const t0 = lim.updatedAt;
  const patched = UP.update(lim.id, { name: '改过的名字', description: '新说明', enabled: true });
  ok(patched.updatedAt >= t0, '更新时间更新');
  eq(patched.name, '改过的名字');
  const blankName = UP.update(lim.id, { name: '   ' });
  eq(blankName.name, '未命名脚本', '空名称回退为未命名脚本');
  eq(UP.update('missing-id', { name: 'x' }), null, 'update 未知 id 返回 null');
  eq(UP.setEnabled('missing-id', true), null, 'setEnabled 未知 id 返回 null');
  UP.remove(lim.id);
  UP.reload();

  /* 8. 错误日志上限 40 条、新错误在前 */
  const flap = UP.create({ name: '连续报错', code: "throw new Error('第0次');" });
  for (let i = 0; i < 45; i++) {
    UP.update(flap.id, { code: "throw new Error('第" + i + "次');" });
    UP.reload();
  }
  const logs = UP.errorLogs();
  eq(logs.length, 40, '错误日志最多 40 条');
  ok(logs[0].msg.indexOf('第44次') >= 0, '最新错误排最前');
  UP.remove(flap.id);
  UP.reload();

  /* 9. 面板与编辑器 HTML */
  const panelRec = UP.create({ name: '<b>面板</b>', description: '说明 & 细节', code: "Zxt.command('p', '面板命令', () => {});" });
  UP.reload();
  const html = UP.panelHtml();
  ok(html.indexOf('页面插件（用户脚本）') >= 0, '面板标题');
  ok(html.indexOf('&lt;b&gt;面板&lt;/b&gt;') >= 0, '名称转义');
  ok(html.indexOf('说明 &amp; 细节') >= 0, '说明转义');
  ok(html.indexOf('运行中') >= 0, '运行中徽标');
  ok(html.indexOf('命令 1 个') >= 0, '命令数量');
  ok(html.indexOf('Zxt.command') >= 0 && html.indexOf('Zxt.on(') >= 0, 'API 速查');
  ok(html.indexOf('data-up-new') >= 0 && html.indexOf('data-up-sample') >= 0, '新建与示例按钮');
  UP.setEnabled(panelRec.id, false);
  UP.reload();
  ok(UP.panelHtml().indexOf('已停用') >= 0, '停用徽标');
  UP.setEnabled(panelRec.id, true);
  UP.update(panelRec.id, { code: "throw new Error('坏<脚本>');" });
  UP.reload();
  const badHtml = UP.panelHtml();
  ok(badHtml.indexOf('出错') >= 0, '出错徽标');
  ok(badHtml.indexOf('坏&lt;脚本&gt;') >= 0, '错误信息转义');
  UP.remove(panelRec.id);
  UP.reload();
  ok(UP.panelHtml().indexOf('测试插件') >= 0 && UP.panelHtml().indexOf('面板命令') < 0, '删掉一个插件只影响它自己');
  UP.list().slice().forEach(p => UP.remove(p.id));
  UP.reload();
  ok(UP.panelHtml().indexOf('还没有页面脚本') >= 0, '空态提示');
  eq(UP.panelBind({ querySelector: () => null }, {}), undefined, 'panelBind 找不到面板时安全返回');

  /* 编辑器与示例 */
  const goodCode = "Zxt.command('e', '编辑测试', () => {}); // <script>alert(1)</script>";
  const edRec = UP.create({ name: '编辑目标', description: 'd', code: goodCode });
  UP.editor(edRec.id);
  const m = env.modals[env.modals.length - 1];
  ok(m && m.title === '编辑页面脚本', '编辑弹窗标题');
  ok(m.body.indexOf('data-up-code') >= 0 && m.body.indexOf('data-up-name') >= 0 && m.body.indexOf('data-up-save') === -1, '编辑器表单字段');
  ok(m.footer.indexOf('data-up-save') >= 0, '保存按钮在 footer');
  ok(m.body.indexOf('&lt;script&gt;alert(1)&lt;/script&gt;') >= 0, '代码里的 HTML 被转义');
  ok(m.body.indexOf('value="编辑目标"') >= 0, '名称回填');
  UP.editor(null);
  const m2 = env.modals[env.modals.length - 1];
  eq(m2.title, '新建页面脚本', '新建弹窗标题');
  ok(m2.body.indexOf(UP.SAMPLE.split('\n')[0].replace(/"/g, '&quot;')) >= 0 || m2.body.indexOf('Zxt.command') >= 0, '新建默认带示例代码');
  ok(UP.SAMPLE.indexOf("Zxt.call('get_today')") >= 0, '示例调用 get_today');
  eq(UP.EVENTS.indexOf('state.change') >= 0, true, '事件列表包含 state.change');
  eq(UP.EVENTS.indexOf('task.done') >= 0, true, '事件列表包含 task.done');
  ok(UP.EVENT_LABEL['focus.done'] === '专注结束', '事件中文名');
  UP.remove(edRec.id);

  /* 10. boot 幂等 + reset */
  UP.create({ name: '重启保留', code: "Zxt.command('r', '重启后还在', () => {});" });
  UP._reset();
  UP.boot();
  UP.boot();
  eq(env.listeners.length, 1, 'boot 多次也只挂一个 DB.onChange');
  eq(UP.commands().length, 1, '重置后 boot 会重新把启用插件跑起来');

  /* 11. v5.91 权限模型：默认不含写数据 / DOM，缺权限明确报错，旧脚本全权限兼容 */
  eq(UP.PERMS.length, 9, '9 项权限');
  ok(UP.DEFAULT_PERMS.indexOf('api.write') < 0 && UP.DEFAULT_PERMS.indexOf('dom') < 0, '默认权限不含 api.write 与 dom');
  ok(UP.DEFAULT_PERMS.indexOf('api.read') >= 0 && UP.DEFAULT_PERMS.indexOf('command') >= 0, '默认含只读与命令');
  ok(UP.WRITE_TOOLS.indexOf('create_task') >= 0 && UP.WRITE_TOOLS.indexOf('batch') >= 0, '写工具名单含 create_task / batch');
  eq(UP.WRITE_TOOLS.indexOf('get_today'), -1, '读工具不在写名单');

  const envP = load();
  const P = envP.UserPlugins;
  P.boot();
  /* 默认权限：命令/只读可跑，写操作被拒 */
  const def = P.create({ name: '默认权限', code: "Zxt.command('p1', '只读', () => Zxt.toast('n=' + Zxt.call('get_today').counts.openTasks, 'ok', 1));" });
  P.reload();
  eq(P.status(def.id).error, '', '默认权限脚本正常运行');
  P.commands()[0].run();
  eq(envP.toasts.pop().m, 'n=3', '默认权限能调只读工具');
  const deniedWrite = P.create({ name: '无写权限', code: "Zxt.command('w', '写', () => Zxt.call('create_task', {title:'x'}));" });
  P.reload();
  const wCmd = P.commands().find(c => c.title === '写');
  ok(wCmd, '缺写权限的脚本仍能加载并注册命令');
  wCmd.run();
  eq(envP.apiCalls.length, 1, '缺 api.write 时数据接口不会被调用');
  ok(P.status(deniedWrite.id).error.indexOf('api.write') >= 0, '报错指明缺 api.write：' + P.status(deniedWrite.id).error);
  ok(P.status(deniedWrite.id).error.indexOf('缺少权限') >= 0, '报错文案带「缺少权限」');
  /* 加载期直接调用被拒的能力 → 加载失败并指出权限 */
  const loadDenied = P.create({ name: '加载即写', code: "Zxt.call('create_task', {title:'偷写'});" });
  P.reload();
  ok(P.status(loadDenied.id).error.indexOf('api.write') >= 0, '加载期调写工具被拒并说明权限');
  eq(envP.apiCalls.length, 1, '被拒的写调用没有到达接口');
  const styleDenied = P.create({ name: '无样式权限', perms: [], code: "Zxt.style('.x{}');" });
  P.reload();
  ok(P.status(styleDenied.id).error.indexOf('style') >= 0, '缺 style 权限被拒：' + P.status(styleDenied.id).error);
  const storeDenied = P.create({ name: '无存储权限', perms: ['command'], code: "Zxt.storage.set('a', 1);" });
  P.reload();
  ok(P.status(storeDenied.id).error.indexOf('storage') >= 0, '缺 storage 权限被拒：' + P.status(storeDenied.id).error);
  const hookDenied = P.create({ name: '无钩子权限', perms: ['command'], code: "Zxt.on('task.done', () => {});" });
  P.reload();
  ok(P.status(hookDenied.id).error.indexOf('hooks') >= 0, '缺 hooks 权限被拒：' + P.status(hookDenied.id).error);
  /* 显式授权 api.write 后能写 */
  const allowedWrite = P.create({ name: '有写权限', perms: ['command', 'api.write'], code: "Zxt.command('cw', '能写', () => Zxt.call('create_task', {title:'允许'}));" });
  P.reload();
  P.commands().find(c => c.title === '能写').run();
  eq(envP.apiCalls[envP.apiCalls.length - 1].name, 'create_task', '有 api.write 权限时写调用到达接口');
  eq(P.status(allowedWrite.id).error, '', '有写权限脚本无错误');
  /* DOM 遮蔽：默认不传 document / localStorage / fetch；勾 dom 才传 */
  const probeCode = "Zxt.command('probe', '探测', () => Zxt.toast([typeof document, typeof localStorage, typeof fetch, typeof window].join(','), 'ok', 1));";
  const noDom = P.create({ name: '无 DOM', perms: ['command', 'notify'], code: probeCode });
  const withDom = P.create({ name: '有 DOM', perms: ['command', 'notify', 'dom'], code: probeCode });
  P.reload();
  P.commands().find(c => c.id.indexOf(noDom.id) >= 0).run();
  eq(envP.toasts.pop().m, 'undefined,undefined,undefined,undefined', '没勾 dom 时全局对象被遮蔽成 undefined');
  P.commands().find(c => c.id.indexOf(withDom.id) >= 0).run();
  const domProbe = envP.toasts.pop().m;
  ok(domProbe.indexOf('object,object,function') === 0, '勾 dom 后传入 document / localStorage / fetch：' + domProbe);
  /* 旧脚本（无 perms 字段）按全权限兼容 */
  envP.DB.state.userPlugins.push({ id: 'up_legacy', name: '老脚本', code: "Zxt.command('leg', '老命令', () => Zxt.toast('legacy-ok', 'ok', 1)); Zxt.call('create_task', {title:'老'});", enabled: true, createdAt: 1, updatedAt: 1, lastError: '', lastErrorAt: 0 });
  envP.apiCalls.length = 0;
  P.reload();
  eq(P.status('up_legacy').error, '', '无 perms 的老脚本按全权限兼容');
  eq(P.permsOf(P.find('up_legacy')).length, 9, '老脚本 permsOf 返回全权限');
  eq(envP.apiCalls.length, 1, '老脚本的写调用被放行');
  /* perms 过滤与更新 */
  eq(P.permsOf(def).length, UP.DEFAULT_PERMS.length, '新脚本落盘默认权限清单');
  P.update(def.id, { perms: ['command', 'nope', 'command', 'dom'] });
  eq(P.status(def.id).perms.join(','), 'command,dom', 'perms 去重并忽略未知项');
  P.update(def.id, { name: '只改名', perms: undefined });
  eq(P.status(def.id).perms.join(','), 'command,dom', '不传 perms 时不清空原权限');
  eq(P.hasPerm(P.find(def.id), 'api.write'), false, '未授权写权限');
  /* 面板与编辑器展示权限 */
  const panelP = P.panelHtml();
  ok(panelP.indexOf('权限：') >= 0, '面板卡片显示权限');
  ok(panelP.indexOf('api.write') >= 0 && panelP.indexOf('api.read') >= 0 && panelP.indexOf('dom') >= 0, 'API 速查说明权限');
  ok(panelP.indexOf('up-perm-warn') >= 0, '含高危权限的脚本有提醒');
  P.editor(null);
  const em = envP.modals[envP.modals.length - 1];
  ok(em.body.indexOf('data-up-perm') >= 0, '编辑器有权限勾选框');
  eq((em.body.match(/data-up-perm/g) || []).length, 9, '编辑器列出 9 项权限');
  ok(em.body.indexOf('value="api.write"') >= 0 && em.body.indexOf('value="dom"') >= 0, '编辑器包含写数据与 DOM 选项');
  ok(em.body.indexOf('沙箱') >= 0, '编辑器提示沙箱边界');
  /* v5.92 真沙箱：主页面不再 unsafe-eval、脚本走 allow-scripts iframe、宿主 bridge 再校验权限 */
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const sbHtml = fs.readFileSync(path.join(__dirname, '..', 'app', 'sandbox.html'), 'utf8');
  const upSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'userplugins.js'), 'utf8');
  ok(indexHtml.indexOf("'unsafe-eval'") < 0, '主页面 CSP 去掉 unsafe-eval');
  ok(indexHtml.indexOf('frame-src http://127.0.0.1:*') >= 0, '主页面 CSP 允许本机沙箱 iframe');
  ok(sbHtml.indexOf('load-error') >= 0 && sbHtml.indexOf('new Function') >= 0, 'sandbox.html 独立执行插件并回报加载错误');
  ok(sbHtml.indexOf("postMessage(m, '*')") >= 0 && sbHtml.indexOf("'/call'") >= 0, 'sandbox.html 通过 postMessage + 本机同步桥通信');
  ok(upSrc.indexOf("setAttribute('sandbox', 'allow-scripts')") >= 0, '沙箱 iframe 只给 allow-scripts（无 allow-same-origin）');
  ok(upSrc.indexOf('const bridge = (req)') >= 0 && typeof UP.bridge === 'function', '主页面导出 bridge 并做第二道权限校验');
  const envB = load();
  const B = envB.UserPlugins;
  B.boot();
  const bdef = B.create({ name: '桥接默认', code: "Zxt.command('b', '桥', () => {});" });
  B.reload();
  const br = B.bridge({ id: bdef.id, op: 'api', name: 'get_today', args: {} });
  ok(br.ok && br.result.counts.openTasks === 3, 'bridge 读工具走 api.read 并返回结果');
  const bw = B.bridge({ id: bdef.id, op: 'api', name: 'create_task', args: { title: '偷写' } });
  ok(!bw.ok && bw.error.indexOf('api.write') >= 0 && envB.apiCalls.length === 1, 'bridge 拒绝未授权的写工具');
  const bs = B.bridge({ id: bdef.id, op: 'storage', action: 'set', key: 'k', val: { a: 1 } });
  ok(bs.ok && envB.ls.getItem('zxt_up_' + bdef.id + '_k') === '{"a":1}', 'bridge storage 按插件前缀落盘');
  const bg = B.bridge({ id: bdef.id, op: 'storage', action: 'get', key: 'k', hasDef: true, def: null });
  ok(bg.ok && bg.result.a === 1, 'bridge storage 读回 JSON 值');
  const bd = B.bridge({ id: bdef.id, op: 'dom', action: 'exists', selector: 'body' });
  ok(!bd.ok && bd.error.indexOf('dom') >= 0, 'bridge 拒绝未授权的 DOM 操作');
  const bx = B.bridge({ id: 'nope', op: 'api', name: 'get_today' });
  ok(!bx.ok && bx.error.indexOf('未运行') >= 0, 'bridge 拒绝未知插件');
  const bo = B.bridge({ id: bdef.id, op: 'nope' });
  ok(!bo.ok && bo.error.indexOf('未知') >= 0, 'bridge 拒绝未知操作');
  B.remove(bdef.id);
  B.reload();

  console.log(`页面插件 API 测试全部通过（${n} 项断言）`);
})().catch(e => { console.error(e); process.exit(1); });