/* 知行台真机 UI 端到端测试（CDP）：node tests/e2e/app-e2e.js [--port 9333]
 *
 * 先启动带远程调试的安装版（仅在测试时这么启动，测完正常重开即可）：
 *   PowerShell: $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9333'; & "$env:LOCALAPPDATA\Programs\Zhixingtai\知行台.exe"
 *   （测完关掉，正常重开即可，不要长期带这个调试端口启动）
 *
 * 检查：版本号 / 自检 / 插件权限编辑器真实点击（默认遮蔽 DOM、无写权限被拒、授权后可写可读）/
 *       .zxpack 真实动作导出 + 解析 + 合并导入（测试后整库还原）/ 更新说明 Markdown 弹窗 / 搜索多关键词与权重。
 * 所有改动都在页面快照里做完后还原，不污染用户数据。Node 需要 22+（自带 WebSocket）。
 */
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
let PORT = '9333';
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--port' && argv[i + 1]) PORT = argv[++i];
}
const ROOT = path.join(__dirname, '..', '..');
const expected = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const suiteFile = path.join(__dirname, 'page-suite.js');
const suite = fs.readFileSync(suiteFile, 'utf8');

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json();
      const page = list.find(t => t.type === 'page' && /zhixingtai\.app/i.test(t.url || ''))
        || list.find(t => t.type === 'page' && /index\.html/i.test(t.url || ''))
        || list.find(t => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page;
    } catch (_) { }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('找不到调试目标：确认知行台是用 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=' + PORT + ' 启动的');
}

(async () => {
  const target = await getTarget();
  console.log('目标页面：' + (target.url || '').slice(0, 120));
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const ex = r.result.exceptionDetails;
      throw new Error('页面执行异常：' + (ex.exception && ex.exception.description ? ex.exception.description : JSON.stringify(ex)).slice(0, 2000));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await evalJs('window.__E2E_EXPECT_VERSION = ' + JSON.stringify(expected) + '; true');
  const out = await evalJs(suite);
  ws.close();
  if (!out || !Array.isArray(out.results)) throw new Error('页面测试没有返回结果：' + JSON.stringify(out).slice(0, 500));
  let pass = 0, fail = 0;
  for (const r of out.results) {
    if (r.pass) { pass++; console.log('PASS ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); }
    else { fail++; console.log('FAIL ' + r.name + '  ' + (r.detail || '')); }
  }
  console.log('\n真机 UI E2E：' + pass + ' 项通过 / ' + fail + ' 项失败（页面版本 v' + out.version + '，期望 v' + expected + '）');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('E2E 失败：' + (e && e.message ? e.message : e)); process.exit(2); });