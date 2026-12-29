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
    if (req.method === 'GET' && p === '/tasks') return send(200, { total: tasks.length, tasks });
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

    /* ---- 帮助 / 未知命令 / 补全说明 ---- */
    r = await runZxt(['help']);
    ok(r.code === 0 && /edit <任务id>/.test(r.out) && /ev ls\|add\|edit\|rm/.test(r.out) && /habit add/.test(r.out) && /cd add/.test(r.out) && /completion/.test(r.out) && /--due-within/.test(r.out), 'help 列出全部新命令与过滤参数');
    r = await runZxt(['不存在的命令']);
    ok(r.code === 2 && /不认识的命令/.test(r.out), '未知命令退出码 2');
    r = await runZxt(['completion']);
    ok(r.code === 0 && /zxt-completion\.ps1/.test(r.out) && /\$PROFILE/.test(r.out), 'completion 说明补全怎么装');
    r = await runZxt(['today']);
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
    ok(/ls/.test(c.out) && /completion/.test(c.out) && /today/.test(c.out) && /cd/.test(c.out), '补全：空参数给全部子命令');
    c = runPsFile(tpre + `T 'zxt ls --sort '`);
    ok(c.out === 'due|priority|est|title', '补全：--sort 给 4 个取值');

    console.log('zxt 命令行测试全部通过（' + pass + ' 项断言）');
    server.close();
    process.exit(0);
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    server.close();
    process.exit(1);
  }
});
