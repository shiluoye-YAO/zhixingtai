/* 知行台真机页面内测试套件（由 tests/e2e/app-e2e.js 通过 CDP 注入执行）
 * 整个套件在页面里跑真实 DOM 交互与真实模块；开始时快照 DB.state，结束时整库还原。 */
(async () => {
  const R = [];
  const ok = (name, cond, detail) => R.push({ name, pass: !!cond, detail: detail == null ? '' : String(detail).slice(0, 260) });
  const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), '得到 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const waitFor = async (fn, ms) => {
    const t0 = Date.now(), lim = ms || 3000;
    while (Date.now() - t0 < lim) { try { if (fn()) return true; } catch (_) { } await sleep(40); }
    return false;
  };
  const click = (el) => { if (el) el.click(); };
  const lastMask = () => { const all = document.querySelectorAll('.modal-mask'); return all.length ? all[all.length - 1] : null; };
  const closeModals = () => { try { App.closeAllModals(); } catch (_) { } document.querySelectorAll('.modal-mask').forEach(el => { try { el.remove(); } catch (_) { } }); };

  const orig = JSON.parse(JSON.stringify(DB.state));
  let version = '';
  try {
    /* A. 基础与自检 */
    version = String(window.ZXT_WEB_VERSION || '');
    eq('网页版本号与仓库 VERSION 一致', version, window.__E2E_EXPECT_VERSION);
    ok('桌面桥 ZXT_DESKTOP / ZxtDesk 可用', !!(window.ZXT_DESKTOP && window.ZxtDesk), typeof window.ZxtDesk);
    ok('本地数据接口 ZxtApi 可用（32 工具）', !!(window.ZxtApi && ZxtApi.tools && ZxtApi.tools.length === 32), window.ZxtApi && ZxtApi.tools ? ZxtApi.tools.length : 'missing');
    const st = SelfTest.run();
    const badSelf = st.results.filter(x => !x.pass).map(x => x.name + ':' + x.detail).join(' | ');
    ok('页面自检全部通过', st.fail === 0 && st.pass >= 120, 'pass=' + st.pass + ' fail=' + st.fail + (badSelf ? ' :: ' + badSelf : ''));

    /* B. 插件权限模型：真实打开编辑器、勾选、保存、运行 */
    try {
      ok('权限清单 9 项', UserPlugins.PERMS.length === 9, UserPlugins.PERMS.join(','));
      const origUP = JSON.parse(JSON.stringify(DB.state.userPlugins || []));
      closeModals();
      UserPlugins.editor(null);
      await sleep(80);
      let mask = lastMask();
      ok('「新建页面脚本」弹窗打开', !!mask && !!mask.querySelector('[data-up-code]'));
      if (mask) {
        const boxes = mask.querySelectorAll('[data-up-perm]');
        eq('编辑器渲染 9 个权限勾选框', boxes.length, 9);
        eq('默认不勾「写入数据」', mask.querySelector('[data-up-perm][value="api.write"]').checked, false);
        eq('默认不勾「访问页面 DOM」', mask.querySelector('[data-up-perm][value="dom"]').checked, false);
        eq('默认勾选「读取数据」', mask.querySelector('[data-up-perm][value="api.read"]').checked, true);
        mask.querySelector('[data-up-name]').value = 'E2E权限探针';
        mask.querySelector('[data-up-code]').value = [
          "Zxt.command('e2e_probe', 'E2E 探测', () => { Zxt.toast('dom=' + (typeof document) + ',fetch=' + (typeof fetch) + ',xhr=' + (typeof XMLHttpRequest), 'ok', 1); });",
          "Zxt.command('e2e_w', 'E2E 写', () => Zxt.call('create_task', { title: 'E2E-unexpected-task' }));",
          "Zxt.command('e2e_read', 'E2E 读', () => { const t = Zxt.call('get_today'); Zxt.storage.set('k', (Zxt.storage.get('k', 0) + 1)); Zxt.toast('read=' + t.counts.openTasks + ',store=' + Zxt.storage.get('k', 0), 'ok', 1); });"
        ].join('\n');
        click(mask.querySelector('[data-up-save]'));
        await sleep(150);
        const rec = UserPlugins.list().find(p => p.name === 'E2E权限探针');
        ok('点「保存并运行」创建插件', !!rec);
        if (rec) {
          ok('落盘权限为显式清单且不含写/DOM', Array.isArray(rec.perms) && rec.perms.indexOf('api.write') < 0 && rec.perms.indexOf('dom') < 0 && rec.perms.indexOf('command') >= 0, (rec.perms || []).join(','));
          const loaded = await waitFor(() => { const st = UserPlugins.status(rec.id); return st && (st.commands >= 3 || st.error); }, 3500);
          ok('沙箱 iframe 内插件加载完成', loaded && UserPlugins.status(rec.id).error === '', loaded ? UserPlugins.status(rec.id).error : 'timeout');
          eq('插件加载无错误', UserPlugins.status(rec.id).error, '');
          eq('沙箱里注册了 3 个命令', UserPlugins.status(rec.id).commands, 3);
          const csp = (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '';
          ok('主页面 CSP 已去掉 unsafe-eval', csp.indexOf("'unsafe-eval'") < 0, csp.slice(0, 120));
          ok('主页面 CSP 允许本机沙箱 iframe', /frame-src http:\/\/127\.0\.0\.1:\*/.test(csp));
          const sbFrames = Array.prototype.slice.call(document.querySelectorAll('iframe[sandbox]')).filter(f => f.getAttribute('sandbox') === 'allow-scripts');
          ok('插件跑在 sandbox="allow-scripts" iframe 里', sbFrames.length >= 1 && !!window.ZXT_PLUGIN_BRIDGE, 'frames=' + sbFrames.length);
          const probe = UserPlugins.commands().find(c => c.id === 'user.' + rec.id + '.e2e_probe');
          ok('命令 e2e_probe 已注册', !!probe);
          const origToast = U.toast; const heard = [];
          U.toast = (m) => { heard.push(String(m)); };
          try { probe.run(); } catch (_) { }
          await waitFor(() => heard.length >= 1, 2000);
          ok('未授权 DOM 时 document / fetch / XHR 被遮蔽', heard.some(m => m.indexOf('dom=undefined,fetch=undefined,xhr=undefined') >= 0), heard.join('|'));
          const rcmd = UserPlugins.commands().find(c => c.id === 'user.' + rec.id + '.e2e_read');
          ok('命令 e2e_read 已注册', !!rcmd);
          try { rcmd.run(); } catch (_) { }
          await waitFor(() => heard.some(m => m.indexOf('read=') === 0), 3000);
          const readMsg = heard.find(m => m.indexOf('read=') === 0) || '';
          ok('沙箱内 Zxt.call 同步桥与 storage 往返可用', /^read=\d+,store=\d+$/.test(readMsg), readMsg || heard.join('|'));
          try { localStorage.removeItem('zxt_up_' + rec.id + '_k'); } catch (_) { }
          const wcmd = UserPlugins.commands().find(c => c.id === 'user.' + rec.id + '.e2e_w');
          try { wcmd.run(); } catch (_) { }
          await waitFor(() => UserPlugins.status(rec.id).error.indexOf('api.write') >= 0, 2500);
          U.toast = origToast;
          ok('未授权写数据时被拒且报 api.write', UserPlugins.status(rec.id).error.indexOf('api.write') >= 0, UserPlugins.status(rec.id).error);
          ok('被拒的写没有产生脏任务', !DB.state.tasks.some(t => t.title === 'E2E-unexpected-task'));

          closeModals();
          await sleep(40);
          UserPlugins.editor(rec.id);
          await sleep(80);
          mask = lastMask();
          const domBox = mask ? mask.querySelector('[data-up-perm][value="dom"]') : null;
          ok('编辑弹窗回显已有权限（dom 未勾）', !!domBox && domBox.checked === false, domBox ? String(domBox.checked) : 'missing');
          if (domBox) {
            domBox.checked = true;
            click(mask.querySelector('[data-up-save]'));
            await sleep(150);
            const rec2 = UserPlugins.find(rec.id);
            ok('勾选 DOM 后保存生效', !!rec2 && rec2.perms.indexOf('dom') >= 0, rec2 ? rec2.perms.join(',') : 'null');
            await waitFor(() => { const st = UserPlugins.status(rec.id); return st && (st.commands >= 3 || st.error); }, 3500);
            const probe2 = UserPlugins.commands().find(c => c.id === 'user.' + rec.id + '.e2e_probe');
            const heard2 = [];
            U.toast = (m) => { heard2.push(String(m)); };
            try { probe2.run(); } catch (_) { }
            await waitFor(() => heard2.length >= 1, 2000);
            U.toast = origToast;
            ok('授权 DOM 后拿到受控 document 代理且网络仍禁用', heard2.some(m => m.indexOf('dom=object') >= 0 && m.indexOf('fetch=undefined') >= 0 && m.indexOf('xhr=undefined') >= 0), heard2.join('|'));
          }
          const panel = UserPlugins.panelHtml();
          ok('插件面板显示权限与高危提醒', panel.indexOf('权限：') >= 0 && panel.indexOf('up-perm-warn') >= 0);
        }
      }
      closeModals();
    } catch (e) {
      ok('插件权限流程异常', false, e && e.message);
      closeModals();
    } finally {
      DB.state.userPlugins = JSON.parse(JSON.stringify(orig.userPlugins || []));
      try { DB.commit(); } catch (_) { try { DB.save(); } catch (_) { } }
      try { UserPlugins.reload(); } catch (_) { }
    }

    /* C. 完整备份包 .zxpack：真实导出动作 + 解析往返 + 合并导入动作 */
    try {
      const fakeState = JSON.parse(JSON.stringify(DB.state));
      fakeState.tasks = (fakeState.tasks || []).concat([{ id: 'e2e_pack_task', title: 'E2E 打包任务', est: 30, status: 'todo', steps: [], links: [] }]);
      const blob = await FullPack.build(fakeState, [{ id: 'e2e_att', name: '探针.txt', size: 5, type: 'text/plain', at: Date.now(), blob: new Blob(['hello'], { type: 'text/plain' }) }]);
      const ab = await blob.arrayBuffer();
      ok('FullPack.build 生成带魔数的包', FullPack.isPack(ab) && blob.size > 20, 'size=' + blob.size);
      const parsed = await FullPack.parse(ab);
      ok('FullPack.parse 还原任务', parsed.state.tasks.some(t => t.id === 'e2e_pack_task'));
      eq('FullPack.parse 附件数量', parsed.files.length, 1);
      eq('FullPack.parse 附件字节一致', await parsed.files[0].blob.text(), 'hello');
      const h = FullPack.backupState({ providers: [{ id: 'p', keys: ['secret'], key: 'secret' }], settings: { caldav: { pass: 'p' }, voice: { key: 'k' } } });
      ok('backupState 隐藏 API Key / 密码', h.providers[0].keys === undefined && h.providers[0].key === undefined && h.providers[0].__keysHidden === true && h.settings.caldav.pass === undefined && h.settings.voice === undefined);

      const origDL = U.download; let cap = null;
      U.download = (name, b) => { cap = { name, blob: b }; };
      try { await App.ACTIONS['data.export.full'](); await sleep(120); } finally { U.download = origDL; }
      ok('设置页「完整备份（含附件）」动作导出 .zxpack', !!(cap && /\.zxpack$/.test(cap.name) && cap.blob && cap.blob.size > 20), cap ? cap.name + ' ' + (cap.blob && cap.blob.size) : 'no capture');
      if (cap) {
        const ab2 = await cap.blob.arrayBuffer();
        ok('导出的 .zxpack 魔数正确', FullPack.isPack(ab2));
        const p2 = await FullPack.parse(ab2);
        eq('导出包里的任务数与当前一致', p2.state.tasks.length, (DB.state.tasks || []).length);
      }

      /* 合并导入：用合成的 .zxpack 驱动 data.merge 动作（拦截文件选择框），测试完整库还原 */
      const synth = { version: DB.state.version || 1, events: [], notes: [], habits: [], money: [], countdowns: [], settings: {},
        tasks: [{ id: 'e2e_merge_task', title: 'E2E 合并任务', est: 30, status: 'todo', steps: [], links: [], createdAt: Date.now(), updatedAt: Date.now() }] };
      const mp = new Uint8Array(await (await FullPack.build(synth, [])).arrayBuffer());
      const capEl = { el: null };
      const origCreate = document.createElement.bind(document);
      const origClick = HTMLInputElement.prototype.click;
      document.createElement = function (tag, opts) { const el = origCreate(tag, opts); if (String(tag).toLowerCase() === 'input') capEl.el = el; return el; };
      HTMLInputElement.prototype.click = function () { capEl.el = this; };
      try {
        App.ACTIONS['data.merge']();
        if (capEl.el) {
          const file = new File([mp], 'e2e-merge.zxpack', { type: 'application/octet-stream' });
          const dt = new DataTransfer(); dt.items.add(file);
          Object.defineProperty(capEl.el, 'files', { value: dt.files, configurable: true });
          capEl.el.dispatchEvent(new Event('change'));
        }
      } finally {
        document.createElement = origCreate;
        HTMLInputElement.prototype.click = origClick;
      }
      let merged = false;
      for (let i = 0; i < 50; i++) { if (DB.state.tasks.some(t => t.id === 'e2e_merge_task')) { merged = true; break; } await sleep(60); }
      ok('「合并导入」动作识别 .zxpack 并合并到任务', merged, capEl.el ? 'input 已捕获' : '没捕获到 input');
    } catch (e) {
      ok('完整备份包流程异常', false, e && e.message);
    }

    /* D. 更新说明 Markdown 渲染（真实弹窗） */
    try {
      const md = UpdateUI.renderNotes('## 新功能\n- **粗体** 与 `code`\n1. 第一条\n2. 第二条\n\n[发布页](https://example.com/r?a=1&b=2)');
      ok('renderNotes 渲染标题/粗体/代码', md.indexOf('<div class="upd-h">新功能</div>') >= 0 && md.indexOf('<strong>粗体</strong>') >= 0 && md.indexOf('<code>code</code>') >= 0, md.slice(0, 140));
      ok('renderNotes 渲染有序列表', md.indexOf('<ol class="upd-ol"><li>第一条</li><li>第二条</li></ol>') >= 0);
      ok('renderNotes 链接转义并带 noopener', md.indexOf('href="https://example.com/r?a=1&amp;b=2"') >= 0 && md.indexOf('rel="noopener noreferrer"') >= 0);
      closeModals();
      UpdateUI._state.info = { current: version, latest: '9.99', notes: '## 版本亮点\n- **粗体** 更新\n- `x<y` 不执行 HTML', htmlUrl: 'https://example.com/release' };
      UpdateUI._state.phase = 'available';
      UpdateUI.notes();
      await sleep(60);
      const nm = lastMask();
      ok('更新说明弹窗出现并渲染标题', !!nm && !!nm.querySelector('.upd-notes .upd-h'));
      ok('更新说明弹窗渲染列表/粗体/代码并转义', !!nm && !!nm.querySelector('.upd-notes ul li strong') && !!nm.querySelector('.upd-notes code') && nm.innerHTML.indexOf('&lt;y') >= 0, nm ? nm.querySelector('.upd-notes').innerHTML.slice(0, 120) : 'no modal');
      closeModals();
      UpdateUI._reset();
    } catch (e) {
      ok('更新说明流程异常', false, e && e.message);
      closeModals();
    }

    /* E. 搜索多关键词 / 权重 / 模糊（临时加数据后整库还原） */
    try {
      eq('SearchIndex 词拆分（逗号/空格/去重小写）', SearchIndex.termsOf('Alpha, beta  GAMMA alpha').join('|'), 'alpha|beta|gamma');
      ok('SearchIndex 子序列模糊匹配', SearchIndex.fuzzy('a b c', 'abc') === true && SearchIndex.fuzzy('abc', 'xyz') === false);
      DB.state.tasks = (DB.state.tasks || []).concat([
        { id: 'e2e_s1', title: 'Alpha Beta 报告', course: '', desc: '', steps: [], links: [], status: 'todo' },
        { id: 'e2e_s2', title: '其他', course: '', desc: 'Alpha Beta', steps: [], links: [], status: 'todo' },
        { id: 'e2e_s3', title: '无关', course: '', desc: 'A l p h a B e t a', steps: [], links: [], status: 'todo' }
      ]);
      DB.commit();
      const ids = SearchIndex.query('tasks', 'alpha beta', 20).map(t => t.id).filter(id => id.indexOf('e2e_s') === 0);
      eq('多关键词按权重排序：标题 > 正文 > 模糊', ids.join(','), 'e2e_s1,e2e_s2,e2e_s3');
      const none = SearchIndex.query('tasks', 'alpha 绝对不存在的词xyz', 20).filter(t => t.id.indexOf('e2e_s') === 0);
      eq('多关键词必须全部命中', none.length, 0);
      eq('空关键词返回空', SearchIndex.query('tasks', '   ', 10).length, 0);
    } catch (e) {
      ok('搜索增强流程异常', false, e && e.message);
    }
  } catch (e) {
    ok('测试套件外层异常', false, e && e.message);
  } finally {
    try { closeModals(); } catch (_) { }
    try { DB.replace(orig); App.render(); } catch (_) { try { DB.commit(); } catch (__) { } }
    await sleep(120);
    ok('测试结束数据已还原（无临时任务）', !DB.state.tasks.some(t => t.id === 'e2e_merge_task' || t.id === 'e2e_s1' || t.id === 'e2e_s2' || t.id === 'e2e_s3'));
  }
  return { version, results: R };
})();