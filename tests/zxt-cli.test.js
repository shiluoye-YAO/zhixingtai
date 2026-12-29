/* zxt 命令行 + PowerShell 补全的自动化测试：node tests/zxt-cli.test.js
   只测命令行这层：起一个本地 HTTP 桩服务冒充知行台 REST，把 ZXT_URL 指过去，
   看 zxt 发出的请求对不对、终端输出/退出码对不对。只在 Windows 上跑（依赖 Windows PowerShell 5.1）。 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync, spawn } = require('child_process');

if (process.platform !== 'win32') {
  console.log('zxt 命令行测试只在 Windows 上跑（依赖 Windows PowerShell），已跳过');
  process.exit(0);
}

const ROOT = path.join(__dirname, '..');
const ZXT = path.join(ROOT, 'tools', 'zxt.ps1');
const COMP = path.join(ROOT, 'tools', 'zxt-completion.ps1');
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = new Date(); today.setHours(0, 0, 0, 0);
const isoAdd = n => { const d = new Date(today.getTime()); d.setDate(d.getDate() + n); return iso(d); };

let pass = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); pass++; };

/* ---- 桩数据 ---- */
const tasks = [
  { id: 'tk_1', title: '写实验报告', course: '数据结构', due: isoAdd(10), priority: 0, est: 90, status: 'todo' },
  { id: 'tk_2', title: '背单词', course: '英语', due: isoAdd(2), priority: 2, est: 30, status: 'todo' },
  { id: 'tk_3', title: '复习链表', course: '数据结构', due: isoAdd(-1), priority: 1, est: 60, status: 'doing' },
  { id: 'tk_4', title: '已做完的', course: '英语', due: isoAdd(-2), priority: 0, est: 20, status: 'done' }
];
const reqs = [];
const created = [];

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    let j = null;
    try { j = body ? JSON.parse(body) : null; } catch (e) { j = { __bad: body }; }
    const u = new URL(req.url, 'http://x');
    const p = u.pathname.replace(/^\/api/, '');
    reqs.push({ method: req.method, path: p, query: u.search, body: j, auth: req.headers.authorization || '' });
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'GET' && p === '') return send(200, { name: 'zhixingtai-rest', version: '5.88', endpoints: [], readOnly: false });
    if (req.method === 'GET' && p === '/tasks') return send(200, { total: tasks.length, tasks });
    if (req.method === 'POST' && p === '/tasks') {
      created.push(j);
      return send(200, Object.assign({ id: 'tk_imp_' + created.length, course: '', due: '', est: 30, priority: 1, status: 'todo' }, j));
    }
    if (req.method === 'GET' && p === '/today') {
      return send(200, {
        date: isoAdd(0), weekday: '周二',
        events: [{ id: 'ev_1', title: '组会', start: '09:00', end: '10:00', place: 'A302' }],
        tasks: tasks.filter(x => x.status !== 'done').slice(0, 2),
        notes: [],
        habits: [{ id: 'hb_1', name: '早起', checked: true, streak: 5, target: 7 }, { id: 'hb_2', name: '跑步', checked: false, streak: 0, target: 3 }],
        money: { out: 12.5, in: 0, count: 1 }
      });
    }
    if (req.method === 'GET' && p === '/notes') {
      return send(200, { total: 2, notes: [{ id: 'nt_1', title: '借书', done: false, due: isoAdd(3), tags: [] }, { id: 'nt_2', title: '已办', done: true, tags: ['杂'] }] });
    }
    if (req.method === 'GET' && p === '/events') {
      const ef = u.searchParams.get('from'), et = u.searchParams.get('to');
      return send(200, { from: ef, to: et, total: 1, events: [{ id: 'ev_' + ef, date: ef, start: '09:00', end: '10:00', title: '区间首日', place: '' }] });
    }
    if (req.method === 'GET' && p === '/habits') {
      return send(200, { date: isoAdd(0), habits: [{ id: 'hb_1', name: '早起', checked: true, streak: 5, target: 7 }] });
    }
    if (req.method === 'GET' && p === '/countdowns') {
      return send(200, { date: isoAdd(0), total: 1, countdowns: [{ id: 'cd_1', title: '期末', icon: '📌', nextDate: '2027-01-10', days: 12, yearly: false }] });
    }
    if (req.method === 'GET' && p === '/money') {
      return send(200, { month: '2026-12', out: 12.5, in: 0, net: -12.5, count: 1, budget: 0, cats: [], items: [] });
    }
    if (req.method === 'GET' && p === '/stats') {
      return send(200, { days: 30, from: isoAdd(-29), to: isoAdd(0), tasks: { total: 4, open: 3, doneInRange: 1, overdue: 1, todayDue: 0, completionRate: 25, focusMinutes: 0 }, byCourse: [], habits: { total: 1, checkedToday: 1, bestStreak: 5 }, money: { month: '2026-12', out: 12.5, in: 0, count: 1 } });
    }
    if (req.method === 'POST' && /^\/tasks\/[^/]+\/complete$/.test(p)) {
      const id = p.split('/')[2];
      const t = tasks.find(x => x.id === id);
      if (!t) return send(404, { ok: false, error: '找不到任务：' + id });
      return send(200, { id: id, title: t.title, status: 'done', next: null, repeatStopped: '' });
    }
    if (req.method === 'PATCH' && p === '/tasks/tk_1') {
      return send(200, Object.assign({}, tasks[0], j, { id: 'tk_1', steps: (j.steps || []).map(s => ({ title: s.title, done: false })), links: j.links || [] }));
    }
    if (req.method === 'POST' && p === '/countdowns') {
      return send(200, Object.assign({ id: 'cd_new', icon: '📌', note: '', yearly: false, lunarYearly: false, nextDate: j.date, days: 5 }, j));
    }
    if (req.method === 'PATCH' && p === '/countdowns/cd_new') {
      return send(200, Object.assign({ id: 'cd_new', title: '考研初试', icon: '📌', note: '', yearly: false, lunarYearly: false, days: 3 }, j, { nextDate: j.date || '2027-12-20' }));
    }
    if (req.method === 'DELETE' && p === '/countdowns/cd_new') return send(200, { id: 'cd_new', title: '考研初试', deleted: true });
    if (req.method === 'POST' && p === '/habits') {
      return send(200, Object.assign({ id: 'hb_new', icon: '✅', target: 7, remind: '', checked: false, streak: 0 }, j));
    }
    if (req.method === 'PATCH' && p === '/habits/hb_new') {
      return send(200, Object.assign({ id: 'hb_new', name: '早起', icon: '✅', target: 7, remind: '', checked: false, streak: 0 }, j));
    }
    if (req.method === 'DELETE' && p === '/habits/hb_new') return send(200, { id: 'hb_new', name: '早起', deleted: true });
    if (req.method === 'PATCH' && p === '/events/ev_1') {
      return send(200, Object.assign({ id: 'ev_1', title: '组会', date: isoAdd(1), start: '09:00', end: '10:00', place: '', type: '其他', note: '' }, j));
    }
    if (req.method === 'DELETE' && p === '/tasks/tk_2') return send(404, { ok: false, error: '找不到任务：tk_2' });
    if (req.method === 'DELETE' && /^\/tasks\/[^/]+$/.test(p)) return send(200, { id: p.split('/')[2], title: '任务', deleted: true });
    if (req.method === 'POST' && p === '/batch') {
      return send(200, {
        resource: j.resource, op: j.op, total: j.ids.length, succeeded: j.ids.length, failed: [],
        items: j.ids.map(id => ({ id: id, title: '任务' + id, status: 'done', deleted: true, next: null }))
      });
    }
    send(404, { ok: false, error: '桩服务没有这个接口：' + req.method + ' ' + p });
  });
});

let base = '';
/* 必须异步 spawn：桩服务和测试在同一个 Node 进程里，spawnSync 会卡死事件循环，桩服务回不了请求 */
function runZxt(args) {
  return new Promise(resolve => {
    const ch = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ZXT].concat(args), {
      env: Object.assign({}, process.env, { ZXT_URL: base + '/mcp?t=testtoken' })
    });
    let out = '', err = '';
    ch.stdout.setEncoding('utf8');
    ch.stderr.setEncoding('utf8');
    ch.stdout.on('data', d => { out += d; });
    ch.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => { try { ch.kill(); } catch (e) { } }, 60000);
    ch.on('close', code => { clearTimeout(timer); resolve({ code: code, out: out, err: err }); });
    ch.on('error', e => { clearTimeout(timer); resolve({ code: -1, out: out, err: String(e && e.message || e) }); });
  });
}
function lastReq() { return reqs[reqs.length - 1]; }

function runPsFile(content) {
  const f = path.join(os.tmpdir(), 'zxt-cli-test-' + process.pid + '.ps1');
  fs.writeFileSync(f, content, 'utf8');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { encoding: 'utf8', timeout: 60000 });
  try { fs.unlinkSync(f); } catch (e) { }
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '') };
}

server.listen(0, '127.0.0.1', async () => {
  base = 'http://127.0.0.1:' + server.address().port;
  try {
    /* ---- ls 过滤 ---- */
    let r = await runZxt(['ls', '--priority', '高']);
    ok(r.code === 0 && /任务 1 条/.test(r.out) && /写实验报告/.test(r.out) && !/背单词/.test(r.out) && !/已做完的/.test(r.out), 'ls --priority 高 只留高优先级未完成任务');
    ok(/优先级 高/.test(r.out), 'ls 表头写明筛选条件');
    ok(lastReq().method === 'GET' && lastReq().path === '/tasks' && /status=all/.test(lastReq().query) && /limit=200/.test(lastReq().query), 'ls 带客户端筛选时向服务端要全量再本地过滤');
    ok(lastReq().auth === 'Bearer testtoken', '请求带上了 mcp-url.txt / ZXT_URL 里的令牌');

    r = await runZxt(['ls', '--overdue']);
    ok(r.code === 0 && /复习链表/.test(r.out) && !/写实验报告/.test(r.out) && !/背单词/.test(r.out) && !/已做完的/.test(r.out), 'ls --overdue 只留已逾期未完成');
    r = await runZxt(['ls', '--due-within', '3']);
    ok(r.code === 0 && /背单词/.test(r.out) && !/写实验报告/.test(r.out) && !/复习链表/.test(r.out), 'ls --due-within 3 只留 3 天内到期的');
    r = await runZxt(['ls', '--q', '单词']);
    ok(r.code === 0 && /背单词/.test(r.out) && !/写实验报告/.test(r.out), 'ls --q 按关键词过滤');
    r = await runZxt(['ls', '--sort', 'priority']);
    ok(r.code === 0 && r.out.indexOf('写实验报告') < r.out.indexOf('复习链表') && r.out.indexOf('复习链表') < r.out.indexOf('背单词'), 'ls --sort priority 按优先级排序');
    r = await runZxt(['ls', '--status', 'all', '--priority', '高']);
    ok(r.code === 0 && /任务 2 条/.test(r.out) && /已做完的/.test(r.out) && /写实验报告/.test(r.out), 'ls --status all 把已完成也算进来');
    r = await runZxt(['ls', '--priority', '超高']);
    ok(r.code === 1 && /优先级要写/.test(r.err), 'ls 优先级写错退出码 1 并说明原因');
    r = await runZxt(['ls', '--overdue', '--priority', '中']);
    ok(r.code === 0 && /任务 1 条/.test(r.out) && /复习链表/.test(r.out) && /已逾期/.test(r.out) && /优先级 中/.test(r.out), '开关 --overdue 后面紧跟其它参数也能正确解析（且两个条件同时生效）');
    ok(!/--priority/.test(lastReq().query) && !/overdue/.test(lastReq().query), '客户端过滤参数不会乱塞进服务端 query');

    /* ---- 倒数日 ---- */
    r = await runZxt(['cd', 'add', '考研初试', '--date', '2027-12-20', '--yearly']);
    ok(r.code === 0 && /已新建倒数日 \[cd_new\] 📌 考研初试\s+2027-12-20（还有 5 天）/.test(r.out), 'cd add 输出新 id、日期和剩余天数');
    ok(lastReq().method === 'POST' && lastReq().path === '/countdowns' && lastReq().body.title === '考研初试' && lastReq().body.date === '2027-12-20' && lastReq().body.yearly === '1', 'cd add 发 POST /countdowns');
    r = await runZxt(['cd', 'edit', 'cd_new', '--date', '2027-12-21', '--yearly', '0']);
    ok(r.code === 0 && /已修改倒数日 \[cd_new\]/.test(r.out), 'cd edit 正常');
    ok(lastReq().method === 'PATCH' && lastReq().path === '/countdowns/cd_new' && lastReq().body.date === '2027-12-21' && lastReq().body.yearly === '0' && lastReq().body.title === undefined, 'cd edit 只发传进来的字段');
    r = await runZxt(['cd', 'edit', 'cd_new']);
    ok(r.code === 1 && /没有要改的字段/.test(r.err), 'cd edit 不带字段报错');
    r = await runZxt(['cd', 'rm', 'cd_new']);
    ok(r.code === 0 && /已删除倒数日 \[cd_new\]/.test(r.out) && lastReq().method === 'DELETE' && lastReq().path === '/countdowns/cd_new', 'cd rm 发 DELETE');

    /* ---- 习惯 ---- */
    r = await runZxt(['habit', 'add', '早起', '--target', '5', '--remind', '07:00']);
    ok(r.code === 0 && /已新建习惯 \[hb_new\] ✅ 早起，目标 5 天\/周，提醒 07:00/.test(r.out), 'habit add 正常');
    ok(lastReq().method === 'POST' && lastReq().path === '/habits' && lastReq().body.name === '早起' && lastReq().body.target === 5 && lastReq().body.remind === '07:00', 'habit add 发 POST /habits');
    r = await runZxt(['habit', 'edit', 'hb_new', '--name', '早睡']);
    ok(r.code === 0 && /已修改习惯 \[hb_new\] ✅ 早睡/.test(r.out) && lastReq().method === 'PATCH' && lastReq().path === '/habits/hb_new' && lastReq().body.name === '早睡', 'habit edit 正常');
    r = await runZxt(['habit', 'rm', 'hb_new']);
    ok(r.code === 0 && /已删除习惯 \[hb_new\] 早起/.test(r.out) && lastReq().method === 'DELETE' && lastReq().path === '/habits/hb_new', 'habit rm 正常');

    /* ---- 日程 ---- */
    r = await runZxt(['ev', 'edit', 'ev_1', '--start', '15:00', '--place', '3 教']);
    ok(r.code === 0 && /已修改日程 \[ev_1\]/.test(r.out) && /15:00/.test(r.out) && /@3 教/.test(r.out), 'ev edit 正常');
    ok(lastReq().method === 'PATCH' && lastReq().path === '/events/ev_1' && lastReq().body.start === '15:00' && lastReq().body.place === '3 教', 'ev edit 发 PATCH /events/ev_1');

    /* ---- 任务 edit ---- */
    r = await runZxt(['edit', 'tk_1', '--est', '45', '--desc', '新要求', '--steps', '查资料;写正文', '--links', 'https://a.example/x;https://b.example/y']);
    ok(r.code === 0 && /已修改任务 \[tk_1\]/.test(r.out) && /45 分/.test(r.out), 'edit 任务正常');
    const eb = lastReq().body;
    ok(lastReq().method === 'PATCH' && lastReq().path === '/tasks/tk_1' && eb.est === 45 && eb.desc === '新要求', 'edit 发 PATCH /tasks/tk_1（数值型字段是数字）');
    ok(Array.isArray(eb.steps) && eb.steps.length === 2 && eb.steps[0].title === '查资料' && eb.steps[1].title === '写正文', '--steps 按分号拆成步骤数组');
    ok(Array.isArray(eb.links) && eb.links.length === 2 && eb.links[1] === 'https://b.example/y', '--links 按分号拆成链接数组');
    r = await runZxt(['edit', 'tk_1']);
    ok(r.code === 1 && /没有要改的字段/.test(r.err), 'edit 不带字段报错');

    /* ---- 批量 done / rm ---- */
    r = await runZxt(['done', 'tk_1', 'tk_2']);
    ok(r.code === 0 && /批量完成：2 \/ 2 条成功/.test(r.out) && /已完成 \[tk_1\]/.test(r.out) && /已完成 \[tk_2\]/.test(r.out), 'done 多个 id 走批量完成');
    ok(lastReq().method === 'POST' && lastReq().path === '/batch' && lastReq().body.resource === 'tasks' && lastReq().body.op === 'complete' && lastReq().body.ids.join(',') === 'tk_1,tk_2', 'done 多 id 发 POST /batch complete');
    r = await runZxt(['done', 'tk_1']);
    ok(r.code === 0 && /已完成 \[tk_1\] 写实验报告/.test(r.out) && lastReq().path === '/tasks/tk_1/complete', 'done 单个 id 仍走 /tasks/{id}/complete');
    r = await runZxt(['rm', 'tk_1', 'tk_2']);
    ok(r.code === 0 && /批量删除：2 \/ 2 条成功/.test(r.out) && lastReq().path === '/batch' && lastReq().body.op === 'delete', 'rm 多个 id 走批量删除');
    r = await runZxt(['rm', 'tk_2']);
    ok(r.code === 1 && /找不到任务/.test(r.err), '单条删除不存在时退出码 1 并带服务端原因');

    /* ---- v5.88：export / import / watch ---- */
    reqs.length = 0;
    r = await runZxt(['export', '--json']);
    ok(r.code === 0, 'export --json 退出码 0');
    let ex = null; try { ex = JSON.parse(r.out); } catch (e) { ex = null; }
    ok(!!ex && ex.app === 'zhixingtai' && typeof ex.exportedAt === 'string' && Array.isArray(ex.tasks) && ex.tasks.length === 4, 'export --json 输出可解析的 JSON，含 4 条任务');
    ok(!!ex && Array.isArray(ex.notes) && ex.notes.length === 2 && Array.isArray(ex.habits) && ex.habits.length === 1 && Array.isArray(ex.countdowns) && ex.countdowns.length === 1 && ex.money && ex.money.out === 12.5 && ex.stats && ex.stats.days === 30, 'export JSON 含事项/习惯/倒数日/本月收支/统计');
    ok(reqs.some(x => x.path === '/tasks' && x.method === 'GET' && /status=all/.test(x.query) && /limit=1000/.test(x.query)) && reqs.some(x => x.path === '/notes' && /include_done=true/.test(x.query) && /limit=1000/.test(x.query)), 'export 取任务（status=all&limit=1000）与事项（include_done=true&limit=1000）');
    const evReqs = reqs.filter(x => x.path === '/events');
    ok(!!ex && Array.isArray(ex.events) && ex.events.length === 2 && evReqs.length === 2, 'export 日程默认 90 天窗口按 61 天一段拆成 2 次请求并合并');

    reqs.length = 0;
    r = await runZxt(['export', '--from', '2027-01-01', '--to', '2027-01-05', '--json']);
    const evShort = reqs.filter(x => x.path === '/events');
    ok(r.code === 0 && evShort.length === 1 && /from=2027-01-01/.test(evShort[0].query) && /to=2027-01-05/.test(evShort[0].query), 'export --from/--to 指定短窗口只请求 1 次日程');
    r = await runZxt(['export', '--from', '2027-01-05', '--to', '2027-01-01']);
    ok(r.code === 1 && /--from 不能晚于 --to/.test(r.err), 'export --from 晚于 --to 报错退出码 1');
    r = await runZxt(['export']);
    ok(r.code === 0 && /任务 4 条/.test(r.out) && /事项 2 条/.test(r.out) && /日程 2 条/.test(r.out) && /--json/.test(r.out), 'export 不带 --json 输出人读摘要');
    const expFile = path.join(os.tmpdir(), 'zxt-export-' + process.pid + '.json');
    try { fs.unlinkSync(expFile); } catch (e) { }
    r = await runZxt(['export', '--json', '--out', expFile]);
    const rawBuf = fs.existsSync(expFile) ? fs.readFileSync(expFile) : Buffer.alloc(0);
    let exFile = null; try { exFile = JSON.parse(rawBuf.toString('utf8')); } catch (e) { exFile = null; }
    ok(r.code === 0 && /已导出 JSON/.test(r.out) && rawBuf.length > 0 && rawBuf[0] !== 0xEF && !!exFile && exFile.tasks.length === 4, 'export --json --out 写 UTF-8 无 BOM 文件且 stdout 只报路径');

    /* ---- v5.88：import ---- */
    reqs.length = 0; created.length = 0;
    r = await runZxt(['import', expFile, '--dry-run']);
    ok(r.code === 0 && /预演（没有写入）：将新建 0 条 \/ 同名跳过 4 条 \/ 校验失败 0 条（共 4 条）/.test(r.out) && created.length === 0 && reqs.some(x => x.path === '/tasks' && x.method === 'GET' && /limit=1000/.test(x.query)), 'import --dry-run：导出的 4 条同名全跳过、不发 POST');

    const newFile = path.join(os.tmpdir(), 'zxt-import-' + process.pid + '.json');
    fs.writeFileSync(newFile, JSON.stringify({
      tasks: [
        { title: '写实验报告', due: isoAdd(5) },
        { title: '导入任务甲', course: '数学', due: isoAdd(6), est: 45, priority: '高', desc: '来自文件', steps: ['列提纲', '写正文'], links: ['https://example.com/a'] },
        { title: '导入任务乙', priority: '低', est: 20 },
        { title: '   ' }
      ]
    }), 'utf8');
    created.length = 0; reqs.length = 0;
    r = await runZxt(['import', newFile, '--dry-run']);
    ok(r.code === 1 && /预演（没有写入）：将新建 2 条 \/ 同名跳过 1 条 \/ 校验失败 1 条（共 4 条）/.test(r.out) && /\[将新建\] 导入任务甲/.test(r.out) && /\[没成\] 第 4 条：标题不能为空/.test(r.out) && created.length === 0, 'import --dry-run 预演：2 新建 / 1 同名 / 1 标题为空，不写入');
    created.length = 0; reqs.length = 0;
    r = await runZxt(['import', newFile]);
    ok(r.code === 1 && /导入完成：新建 2 条 \/ 跳过 1 条 \/ 失败 1 条（共 4 条）/.test(r.out) && /\[已新建\] \[tk_imp_1\] 导入任务甲/.test(r.out) && created.length === 2, 'import 真正写入 2 条，另 1 同名跳过、1 校验失败退出码 1');
    const c1 = created[0] || {};
    ok(c1.title === '导入任务甲' && c1.course === '数学' && c1.due === isoAdd(6) && c1.est === 45 && c1.priority === 0 && c1.desc === '来自文件' && Array.isArray(c1.steps) && c1.steps.length === 2 && Array.isArray(c1.links) && c1.links[0] === 'https://example.com/a', 'import 把字段完整传给 POST /tasks（优先级 高→0、步骤/链接数组）');
    const c2 = created[1] || {};
    ok(c2.title === '导入任务乙' && c2.priority === 2 && c2.est === 20, 'import 第二条：优先级 低→2、est 20');
    created.length = 0; reqs.length = 0;
    r = await runZxt(['import', newFile, '--force']);
    ok(r.code === 1 && /导入完成：新建 3 条 \/ 跳过 0 条 \/ 失败 1 条/.test(r.out) && created.length === 3, 'import --force 同名也建（3 新建 / 0 跳过 / 1 失败）');

    const csvFile = path.join(os.tmpdir(), 'zxt-import-' + process.pid + '.csv');
    fs.writeFileSync(csvFile, '\uFEFF标题,截止,预估,优先级,课程,描述\r\nCSV任务一,2027-01-10,45,高,数学,"含逗号, 的描述"\r\n"CSV任务二",,30,低,英语,\r\n', 'utf8');
    created.length = 0; reqs.length = 0;
    r = await runZxt(['import', csvFile]);
    ok(r.code === 0 && /导入完成：新建 2 条 \/ 跳过 0 条 \/ 失败 0 条（共 2 条）/.test(r.out) && created.length === 2, 'import CSV（带 BOM、引号、逗号、中文表头）建 2 条');
    const cv1 = created[0] || {};
    ok(cv1.title === 'CSV任务一' && cv1.due === '2027-01-10' && cv1.est === 45 && cv1.priority === 0 && cv1.course === '数学' && cv1.desc === '含逗号, 的描述', 'CSV 列映射正确（引号里的逗号不拆列）');
    const cv2 = created[1] || {};
    ok(cv2.title === 'CSV任务二' && cv2.priority === 2 && cv2.est === 30 && cv2.course === '英语' && cv2.due === undefined, 'CSV 第二行空截止不传 due');
    created.length = 0;
    r = await runZxt(['import', csvFile, '--dry-run', '--source', 'json']);
    ok(r.code === 1 && /不是合法的 JSON/.test(r.err) && created.length === 0, 'import --source json 强行按 JSON 读 CSV 文件会报错');
    r = await runZxt(['import', path.join(os.tmpdir(), 'no-such-' + process.pid + '.json')]);
    ok(r.code === 1 && /找不到要导入的文件/.test(r.err), 'import 文件不存在退出码 1');
    const badJson = path.join(os.tmpdir(), 'zxt-bad-' + process.pid + '.json');
    fs.writeFileSync(badJson, '{not json', 'utf8');
    r = await runZxt(['import', badJson]);
    ok(r.code === 1 && /不是合法的 JSON/.test(r.err), 'import 坏 JSON 退出码 1 并说明');
    r = await runZxt(['import']);
    ok(r.code === 1 && /缺文件/.test(r.err), 'import 缺文件参数报错');
    const noTasks = path.join(os.tmpdir(), 'zxt-notasks-' + process.pid + '.json');
    fs.writeFileSync(noTasks, JSON.stringify({ events: [] }), 'utf8');
    r = await runZxt(['import', noTasks]);
    ok(r.code === 1 && /没有 tasks/.test(r.err), 'import 的 JSON 没有 tasks 时明确报错');
    const badCsv = path.join(os.tmpdir(), 'zxt-badcsv-' + process.pid + '.csv');
    fs.writeFileSync(badCsv, '名字,备注\r\n甲,乙\r\n', 'utf8');
    r = await runZxt(['import', badCsv]);
    ok(r.code === 1 && /标题/.test(r.err) && /表头/.test(r.err), 'import CSV 缺「标题」列时明确报错');

    /* ---- v5.88：watch ---- */
    reqs.length = 0;
    r = await runZxt(['watch', '--interval', '1', '--count', '2']);
    ok(r.code === 0 && (r.out.match(/知行台 · 实时看板/g) || []).length === 2, 'watch --interval 1 --count 2 刷新 2 次后退出码 0');
    ok(reqs.filter(x => x.path === '/today').length === 2 && reqs.filter(x => x.path === '/tasks').length === 2, 'watch 每轮各取 1 次 /today 和 /tasks');
    ok(/今天 /.test(r.out) && /组会/.test(r.out) && /未完成任务 3 条/.test(r.out) && /写实验报告/.test(r.out) && /复习链表/.test(r.out) && !/已做完的/.test(r.out), 'watch 显示今天日程 + 未完成任务（不含已完成）');
    ok(/习惯 2 个（已打卡 1）/.test(r.out) && /今日收支：支出 12.5 元 \/ 收入 0 元/.test(r.out), 'watch 显示习惯打卡与今日收支');
    reqs.length = 0;
    r = await runZxt(['watch', '--interval', '0', '--count', '1']);
    ok(r.code === 1 && /--interval 要写正整数/.test(r.err) && reqs.length === 0, 'watch --interval 0 报错退出码 1（不发请求）');
    r = await runZxt(['watch', '--count', 'abc']);
    ok(r.code === 1 && /--count 要写正整数/.test(r.err), 'watch --count abc 报错退出码 1');
    r = await runZxt(['watch', '--interval', '1', '--count', '1', '--no-clear']);
    ok(r.code === 0 && /实时看板/.test(r.out) && /未完成任务 3 条/.test(r.out), 'watch --no-clear --count 1 正常');
    for (const f of [expFile, newFile, csvFile, badJson, noTasks, badCsv]) { try { fs.unlinkSync(f); } catch (e) { } }

    /* ---- 帮助 / 未知命令 / 补全说明 ---- */
    r = await runZxt(['help']);
    ok(r.code === 0 && /edit <任务id>/.test(r.out) && /ev ls\|add\|edit\|rm/.test(r.out) && /habit add/.test(r.out) && /cd add/.test(r.out) && /completion/.test(r.out) && /--due-within/.test(r.out) && /watch \[--interval/.test(r.out) && /export \[--json\]/.test(r.out) && /import <文件>/.test(r.out), 'help 列出全部新命令与过滤参数（含 watch / export / import）');
    r = await runZxt(['不存在的命令']);
    ok(r.code === 2 && /不认识的命令/.test(r.out), '未知命令退出码 2');
    r = await runZxt(['completion']);
    ok(r.code === 0 && /zxt-completion\.ps1/.test(r.out) && /\$PROFILE/.test(r.out), 'completion 说明补全怎么装');
    r = await runZxt(['week']);
    ok(r.code === 1 && /桩服务没有这个接口/.test(r.err), '服务端报错时把 error 原文带出来');

    /* ---- PowerShell 补全（Windows PowerShell 5.1 下用 TabExpansion2 验） ---- */
    const tpre = `. '${COMP.replace(/'/g, "''")}'; function T($s) { ((TabExpansion2 $s $s.Length).CompletionMatches | ForEach-Object { $_.CompletionText }) -join '|' }; `;
    let c = runPsFile(tpre + `T 'zxt ls --st'`);
    ok(c.code === 0 && c.out === '--status', '补全：zxt ls --st → --status');
    c = runPsFile(tpre + `T 'zxt ls --status '`);
    ok(c.out === 'open|todo|doing|done|all', '补全：--status 给 5 个取值');
    c = runPsFile(tpre + `T 'zxt ev edit --st'`);
    ok(c.out === '--start', '补全：ev edit 的参数');
    c = runPsFile(tpre + `T 'zxt cd a'`);
    ok(c.out === 'add', '补全：cd 的子命令');
    c = runPsFile(tpre + `T 'zxt edit tk_1 --de'`);
    ok(c.out === '--desc', '补全：edit 的参数');
    c = runPsFile(tpre + `T 'zxt '`);
    ok(/ls/.test(c.out) && /completion/.test(c.out) && /today/.test(c.out) && /cd/.test(c.out) && /watch/.test(c.out) && /export/.test(c.out) && /import/.test(c.out), '补全：空参数给全部子命令（含 watch / export / import）');
    c = runPsFile(tpre + `T 'zxt ls --sort '`);
    ok(c.out === 'due|priority|est|title', '补全：--sort 给 4 个取值');
    c = runPsFile(tpre + `T 'zxt ex'`);
    ok(c.out === 'export', '补全：zxt ex → export');
    c = runPsFile(tpre + `T 'zxt watch --in'`);
    ok(c.out === '--interval', '补全：watch 的参数');
    c = runPsFile(tpre + `T 'zxt export --j'`);
    ok(c.out === '--json', '补全：export 的参数');
    c = runPsFile(tpre + `T 'zxt import --dr'`);
    ok(c.out === '--dry-run', '补全：import 的参数');
    c = runPsFile(tpre + `T 'zxt import --source '`);
    ok(c.out === 'json|csv', '补全：--source 给 json|csv');
    c = runPsFile(tpre + `T 'zxt export --from '`);
    ok(/^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}$/.test(c.out), '补全：export --from 给今天/明天/后天三个日期');

    console.log('zxt 命令行测试全部通过（' + pass + ' 项断言）');
    server.close();
    process.exit(0);
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    server.close();
    process.exit(1);
  }
});
