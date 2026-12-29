/* 知行台自检：只测纯函数和数据结构，不改用户数据。 */
(function () {
  const results = [];
  const ok = (name, cond, detail) => results.push({ name, pass: !!cond, detail: detail == null ? '' : String(detail) });
  const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `得到 ${JSON.stringify(got)}，期望 ${JSON.stringify(want)}`);

  const run = () => {
    results.length = 0;
    try {
      const a = Dock.localQuick('新建任务 写实验报告 明天 2小时')[0];
      ok('本地建任务', a && a.type === 'task', a && a.type);
      ok('任务时长 2 小时', a && Number(a.est) === 120, a && a.est);
      ok('任务截止是明天', a && a.due === U.addDays(U.todayISO(), 1), a && a.due);
    } catch (e) { ok('本地建任务', false, e.message); }

    try {
      const a = Dock.localQuick('新建日程 明天 9点到10点 上课')[0];
      ok('本地建日程', a && a.type === 'event', a && a.type);
      ok('日程开始 09:00', a && a.start === '09:00', a && a.start);
      ok('日程结束 10:00', a && a.end === '10:00', a && a.end);
    } catch (e) { ok('本地建日程', false, e.message); }

    try {
      eq('中文时间 下午三点半', Dock.normTime('下午三点半'), '15:30');
      eq('中文时间 九点一刻', Dock.normTime('九点一刻'), '09:15');
    } catch (e) { ok('中文时间', false, e.message); }

    try {
      const r = Dock.localQuick('明天下午三点开会，周五交论文约3小时');
      ok('一句话拆多条', Array.isArray(r) && r.length === 2, r && r.length);
    } catch (e) { ok('一句话拆多条', false, e.message); }

    try {
      const r = Ingest._checklistParse({ kind: 'text', text: '日期,开始,结束,事项,地点\n2026-12-20,09:00,10:00,开会,A302\n2026-12-21,14:00,15:30,上课,图书馆' });
      ok('日程表 CSV', r && r.events && r.events.length === 2, r && r.summary);
      ok('日程表分类', r && r.events && r.events[0] && r.events[0].category === '会议', r && r.events && r.events[0] && r.events[0].category);
      ok('日程表地点', r && r.events && r.events[0] && r.events[0].place === 'A302', r && r.events && r.events[0] && r.events[0].place);
    } catch (e) { ok('日程表 CSV', false, e.message); }

    try {
      const r = Ingest._checklistParse({ kind: 'text', text: '任务,截止,预计分钟\n交论文,2026-12-20,180\n交报告,12月22日,90' });
      ok('作业表 CSV', r && r.tasks && r.tasks.length === 2, r && r.summary);
      ok('作业表时长', r && r.tasks && r.tasks[0] && r.tasks[0].est === 180, r && r.tasks && r.tasks[0] && r.tasks[0].est);
    } catch (e) { ok('作业表 CSV', false, e.message); }

    try {
      const r = Ingest._checklistParse({ kind: 'text', text: '明天下午三点开会\n周五交论文 3小时' });
      ok('正文短句拆事', r && r.events.length === 1 && r.tasks.length === 1, r && r.summary);
    } catch (e) { ok('正文短句拆事', false, e.message); }

    try {
      ok('日历导入入口', typeof Ingest.pickIcs === 'function', typeof Ingest.pickIcs);
      const d = U.addDays(U.todayISO(), 1).replace(/-/g, '');
      const ics = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:selftest-1\nDTSTART:${d}T090000\nDTEND:${d}T100000\nSUMMARY:自检日历\nLOCATION:A101\nEND:VEVENT\nEND:VCALENDAR`;
      const txt = Ingest._icsToText(ics);
      ok('日历 ICS 本地解析', /09:00/.test(txt) && /自检日历/.test(txt), String(txt).slice(0, 60));
    } catch (e) { ok('日历导入入口', false, e.message); }

    try {
      eq('时间换算 09:30', U.toMin('09:30'), 570);
      eq('时间还原 570', U.toTime(570), '09:30');
      ok('日期加一天', U.addDays('2026-12-20', 1) === '2026-12-21', U.addDays('2026-12-20', 1));
    } catch (e) { ok('时间日期工具', false, e.message); }

    try {
      const S = DB.state;
      ok('数据结构版本', Number(S.version) >= 4, S.version);
      ok('日程是数组', Array.isArray(S.events), typeof S.events);
      ok('任务是数组', Array.isArray(S.tasks), typeof S.tasks);
      ok('事项是数组', Array.isArray(S.notes), typeof S.notes);
      const ids = (S.events || []).map(x => x.id).filter(Boolean);
      ok('日程 ID 唯一', new Set(ids).size === ids.length, `${ids.length} 条`);
    } catch (e) { ok('数据结构', false, e.message); }

    try {
      ok('加密备份可用', typeof CryptoBackup !== 'undefined' && !!(window.crypto && crypto.subtle), typeof CryptoBackup);
    } catch (e) { ok('加密备份可用', false, e.message); }

    try {
      ok('本地 API 已加载', !!window.ZxtApi && typeof ZxtApi.callSync === 'function', typeof window.ZxtApi);
      const tools = window.ZxtApi ? ZxtApi.toolNames : [];
      ok('MCP 工具齐全', tools.length === 32 && tools.indexOf('get_today') >= 0 && tools.indexOf('create_task') >= 0 && tools.indexOf('get_stats') >= 0 && tools.indexOf('search') >= 0 && tools.indexOf('delete_task') >= 0 && tools.indexOf('update_event') >= 0 && tools.indexOf('create_countdown') >= 0 && tools.indexOf('batch') >= 0, `${tools.length} 个`);
      const restOnly = ['get_task', 'list_events', 'delete_task', 'delete_event', 'update_note', 'delete_note', 'list_countdowns', 'money_month', 'uncheck_habit', 'update_event', 'create_habit', 'update_habit', 'delete_habit', 'create_countdown', 'update_countdown', 'delete_countdown', 'batch'];
      ok('MCP 工具覆盖全部 REST 处理', restOnly.every(n => tools.indexOf(n) >= 0), restOnly.filter(n => tools.indexOf(n) < 0).join(',') || '17 个都在');
      const r = window.ZxtApi ? ZxtApi.callSync('get_today', {}) : null;
      ok('MCP 读今天可用', r && r.ok === true && r.result && r.result.date, r && r.result && r.result.date);
      const st = window.ZxtApi ? ZxtApi.callSync('get_stats', { days: 7 }) : null;
      ok('MCP 统计可用', st && st.ok === true && st.result && st.result.tasks, st && st.result && st.result.from);
      const se = window.ZxtApi ? ZxtApi.callSync('search', { query: '作业' }) : null;
      ok('MCP 搜索可用', se && se.ok === true && typeof se.result.total === 'number', se && se.result && se.result.total);
      const bad = window.ZxtApi ? ZxtApi.callSync('not_a_tool', {}) : null;
      ok('MCP 拒绝未知工具', bad && bad.ok === false, bad && bad.error);
      const evn = window.ZxtApi ? ZxtApi.callSync('list_events', { from: U.todayISO(), to: U.todayISO() }) : null;
      ok('REST 列日程可用', evn && evn.ok === true && Array.isArray(evn.result.events) && evn.result.from === U.todayISO(), evn && evn.result && evn.result.total + ' 条');
      const gt1 = window.ZxtApi ? ZxtApi.callSync('get_task', { id: '__no_such_task__' }) : null;
      ok('REST 取单条任务', gt1 && gt1.ok === false && /找不到任务/.test(gt1.error || ''), gt1 && gt1.error);
      const mm1 = window.ZxtApi ? ZxtApi.callSync('money_month', {}) : null;
      ok('REST 月度收支可用', mm1 && mm1.ok === true && /^\d{4}-\d{2}$/.test((mm1.result && mm1.result.month) || '') && typeof (mm1.result && mm1.result.out) === 'number', mm1 && mm1.result && mm1.result.month + ' 支出 ' + mm1.result.out);
      const dt1 = window.ZxtApi ? ZxtApi.callSync('delete_task', { id: '__no_such_task__' }) : null;
      ok('REST 删除任务能识别不存在', dt1 && dt1.ok === false && /找不到任务/.test(dt1.error || ''), dt1 && dt1.error);
      const ue1 = window.ZxtApi ? ZxtApi.callSync('update_event', { id: '__no_such_event__', start: '09:00' }) : null;
      ok('REST 改日程能识别不存在', ue1 && ue1.ok === false && /找不到日程/.test(ue1.error || ''), ue1 && ue1.error);
      const uh1 = window.ZxtApi ? ZxtApi.callSync('update_habit', { id: '__no_such_habit__', name: 'x' }) : null;
      ok('REST 改习惯能识别不存在', uh1 && uh1.ok === false && /找不到习惯/.test(uh1.error || ''), uh1 && uh1.error);
      const cc1 = window.ZxtApi ? ZxtApi.callSync('create_countdown', { title: '  ' }) : null;
      ok('REST 建倒数日校验标题', cc1 && cc1.ok === false && /title 不能为空/.test(cc1.error || ''), cc1 && cc1.error);
      const ch1 = window.ZxtApi ? ZxtApi.callSync('create_habit', {}) : null;
      ok('REST 建习惯校验名称', ch1 && ch1.ok === false && /name 不能为空/.test(ch1.error || ''), ch1 && ch1.error);
      const bt1 = window.ZxtApi ? ZxtApi.callSync('batch', { resource: 'tasks', op: 'complete', ids: ['__no_such_task__'] }) : null;
      ok('REST 批量操作可用', bt1 && bt1.ok === true && bt1.result && bt1.result.total === 1 && bt1.result.succeeded === 0 && bt1.result.failed && bt1.result.failed.length === 1, bt1 && bt1.result && (bt1.result.succeeded + ' 成功 / ' + (bt1.result.failed || []).length + ' 失败'));
      const bt2 = window.ZxtApi ? ZxtApi.callSync('batch', { resource: 'nope', op: 'delete', ids: ['x'] }) : null;
      ok('REST 批量拒绝未知资源', bt2 && bt2.ok === false && /resource/.test(bt2.error || ''), bt2 && bt2.error);
      ok('MCP 地址已注入', !window.ZXT_DESKTOP || !!window.ZXT_MCP_URL, window.ZXT_MCP_URL || '网页版不提供');
      ok('MCP 审计已注入', !window.ZXT_DESKTOP || !!window.ZXT_MCP_AUDIT, window.ZXT_MCP_AUDIT ? '已开启' : '网页版不提供');
      ok('MCP 只读配置已注入', !window.ZXT_DESKTOP || !!window.ZXT_MCP_CONFIG, window.ZXT_MCP_CONFIG ? '已开启' : '网页版不提供');
      ok('MCP stdio 已注入', !window.ZXT_DESKTOP || /mcp-stdio\.(ps1|js)$/i.test(window.ZXT_MCP_STDIO || ''), window.ZXT_MCP_STDIO || '网页版不提供');
      ok('桌面桥：换令牌入口', !window.ZXT_DESKTOP || !!(window.ZxtDesk && typeof window.ZxtDesk.rotateMcpToken === 'function'), 'rotateMcpToken');
    } catch (e) { ok('本地 API', false, e.message); }

    try {
      const list = LLM.domesticPresets();
      const bad = list.filter(p => !p.name || !p.baseUrl || !p.model);
      ok('国内 AI 预设', list.length >= 14 && bad.length === 0, `${list.length} 个，缺字段 ${bad.length} 个`);
    } catch (e) { ok('国内 AI 预设', false, e.message); }

    try {
      const all = LLM.PRESETS || [];
      const bad = all.filter(p => p.pid !== 'custom' && (!p.name || !p.baseUrl || !p.model));
      const azure = all.filter(p => p.kind === 'azure');
      const local = all.filter(p => p.noKey);
      ok('模型接口市场', all.length >= 34 && bad.length === 0, `${all.length} 个预设，缺字段 ${bad.length} 个`);
      ok('接口市场入口', typeof ViewModel.openMarket === 'function' && LLM.PRESETS.length - 1 >= 34, `${LLM.PRESETS.length - 1} 个可加入`);
      ok('Azure / 本地模型适配', azure.length >= 1 && local.length >= 3, `Azure ${azure.length} 个，免 Key ${local.length} 个`);
    } catch (e) { ok('模型接口市场', false, e.message); }

    try {
      const hs = Plugins.PRESETS || [];
      const h = Plugins.newHook('feishu');
      ok('插件中心预设', hs.length >= 10 && h && h.enabled && h.events.length > 0, `${hs.length} 个连接器`);
      ok('插件事件数据层', Array.isArray(DB.state.pluginHooks) && Array.isArray(DB.state.pluginLog), 'pluginHooks / pluginLog 已初始化');
      ok('插件文案生成', /完成任务/.test(Plugins.messageOf('task.done', { title: '自检任务' })), Plugins.messageOf('task.done', { title: '自检任务' }));
    } catch (e) { ok('插件中心预设', false, e.message); }

    try {
      const p = LLM.newProvider();
      p.keys = 'key-a\nkey-b';
      ok('多 Key 轮换配置', LLM.keyList(p).length === 2 && p.keyIdx === 0, `${LLM.keyList(p).length} 个 Key`);
      ok('每日调用限额字段', p.dailyLimit === 0 && typeof LLM.usedToday === 'function', `dailyLimit=${p.dailyLimit}`);
      ok('请求超时字段', p.timeout === 90, `timeout=${p.timeout}`);
      const d = new Date();
      const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const q = LLM.newProvider();
      q.dayKey = k; q.dayUsed = 7;
      ok('每日计数可持久化', LLM.usedToday(q) === 7, `读回 ${LLM.usedToday(q)} 次`);
      ok('AI 流式接口', typeof LLM.callStream === 'function' && typeof LLM.callOneStream === 'function', 'SSE 逐字输出已接好');
    } catch (e) { ok('模型路由增强', false, e.message); }

    try {
      const raw = localStorage.getItem('zhixingtai_state_v1') || '';
      const leak = /"keys"\s*:\s*"[^"]+"/.test(raw);
      ok('API Key 不落明文', !leak, leak ? '本地存储里还有明文 Key' : '已隔离');
    } catch (e) { ok('API Key 不落明文', false, e.message); }

    try {
      let bad = '';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || '';
        if (/"keys"\s*:\s*"[^"]+"/.test(v)) { bad = k; break; }
      }
      ok('历史副本无明文 Key', !bad, bad ? bad + ' 里还有' : '全部干净');
    } catch (e) { ok('历史副本无明文 Key', false, e.message); }

    try {
      let bad = '';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || '';
        if (/"voice"\s*:\s*\{[^}]*"(?:key|secret)"\s*:\s*"[^"]+/.test(v)) { bad = k; break; }
      }
      ok('语音凭证不落明文', !bad, bad ? bad + ' 里还有' : '已隔离');
    } catch (e) { ok('语音凭证不落明文', false, e.message); }

    try {
      const orig = CanvasRenderingContext2D.prototype.fillText;
      const texts = [];
      CanvasRenderingContext2D.prototype.fillText = function (t, ...rest) {
        texts.push(String(t));
        return orig.apply(this, [t, ...rest]);
      };
      let c;
      try { c = ViewCalendar.weekShareCanvas(); }
      finally { CanvasRenderingContext2D.prototype.fillText = orig; }
      const want = U.WD[U.weekday(ViewCalendar.weekStart())];
      const labelOk = texts.indexOf(want) >= 0;
      ok('周安排分享图', !!(c && c.width === 1080 && c.height >= 980 && c.height <= 1800 && labelOk),
        c ? c.width + '×' + c.height + (labelOk ? '' : '，但周几标签不对') : '没生成');
    } catch (e) { ok('周安排分享图', false, e.message); }

    try {
      const c = ViewCalendar.monthShareCanvas();
      ok('月安排分享图', !!(c && c.width === 1080 && c.height >= 1000 && c.height <= 1400),
        c ? c.width + '×' + c.height : '没生成');
    } catch (e) { ok('月安排分享图', false, e.message); }

    try {
      const c = ViewToday.shareCanvas();
      ok('今日安排分享图', !!(c && c.width === 1080 && c.height >= 1000 && c.height <= 1500),
        c ? c.width + '×' + c.height : '没生成');
    } catch (e) { ok('今日安排分享图', false, e.message); }

    try {
      const html = ViewCalendar.weekDueHtml();
      ok('本周要交清单', typeof html === 'string' && html.indexOf('本周要交') >= 0, '生成');
    } catch (e) { ok('本周要交清单', false, e.message); }

    try {
      const html = ViewCalendar.monthDueHtml();
      ok('本月要交清单', typeof html === 'string' && html.indexOf('本月要交') >= 0, '生成');
    } catch (e) { ok('本月要交清单', false, e.message); }

    try {
      const txt = ViewCalendar.monthExportText();
      ok('本月导出', typeof txt === 'string' && txt.indexOf('月安排') >= 0 && txt.indexOf('共') >= 0, '生成');
    } catch (e) { ok('本月导出', false, e.message); }

    try {
      const csv = ViewModel.csvText();
      const rows = String(csv || '').split('\r\n');
      const want = 1 + (DB.state.events || []).length + (DB.state.tasks || []).length + (DB.state.notes || []).length;
      ok('表格导出表头', csv.indexOf('"类型","标题","日期","开始","结束","地点","课程","截止","预计分钟","状态","优先级","备注"') >= 0, '中文表头');
      ok('表格导出行数', rows.length === want, `${rows.length} 行，期望 ${want} 行`);
      ok('表格防公式注入', ViewModel.csvCell('=1+1') === '"\'=1+1"', ViewModel.csvCell('=1+1'));
    } catch (e) { ok('表格导出', false, e.message); }

    try {
      const html = ViewSettings.render();
      const looks = (html.match(/data-act="set\.look"/g) || []).length;
      const toggles = html.indexOf('data-key="motionOn"') >= 0 && html.indexOf('data-key="textureOn"') >= 0;
      ok('外观工作室入口', looks === 4 && toggles, `${looks} 套风格`);
    } catch (e) { ok('外观工作室入口', false, e.message); }

    try {
      ok('问 AI 面板', typeof AIChat !== 'undefined' && typeof AIChat.open === 'function' && typeof AIChat.send === 'function', '可用');
      AIChat.open();
      const ap = document.querySelector('.ai-panel');
      const canAttach = !!(ap && ap.querySelector('[data-ai-attach]') && ap.querySelector('#aiFile'));
      ok('文件丢进对话', canAttach, canAttach ? '可拖拽或点 📎' : '缺附件入口');
      const recapBtn = ap ? ap.querySelector('[data-ai-recap]') : null;
      ok('复盘这周入口', !!recapBtn && recapBtn.textContent.includes('复盘这周'), recapBtn ? '本地统计，不耗模型' : '缺复盘按钮');
      let mm = null;
      try {
        AIChat.open();
        mm = U.modal({ title: '层级检查', body: '<p>检查用</p>' });
        const mz = Number(getComputedStyle(document.querySelector('.modal-mask')).zIndex) || 0;
        const az = Number(getComputedStyle(ap || document.querySelector('.ai-panel')).zIndex) || 0;
        ok('弹窗盖得住 AI 面板', mz > az, `弹窗 ${mz} / 面板 ${az}`);
      } finally {
        try { if (mm) mm.close(); } catch (_) { }
        AIChat.close();
      }
      let sch = null;
      try { sch = AIChat.scheduleOf ? AIChat.scheduleOf('明天 9:00-10:30 在图书馆写论文') : null; } catch (_) { sch = null; }
      const schOk = !!sch && sch.start === '09:00' && sch.end === '10:30' && sch.place === '图书馆' && sch.title === '写论文' && /^\d{4}-\d{2}-\d{2}$/.test(sch.date || '');
      ok('存成日程识别', schOk, sch ? `${sch.date} ${sch.start}-${sch.end} ${sch.title} @${sch.place}` : '没认出来');
      let none = null;
      try { none = AIChat.scheduleOf ? AIChat.scheduleOf('下午 3 点上课') : null; } catch (_) { none = null; }
      ok('半句不误认日程', none === null, none ? '误认成 ' + none.start + '-' + none.end : '正确跳过');
      let many = [];
      try { many = AIChat.scheduleListOf ? AIChat.scheduleListOf('明天 9:00-10:30 在图书馆写论文，下午 2 点到 4 点在 3 教做数据结构。') : []; } catch (_) { many = []; }
      const manyOk = many.length === 2 && many[0].start === '09:00' && many[1].start === '14:00' && many[1].place === '3教';
      ok('多段日程识别', manyOk, many.length + ' 段' + (many[1] ? '，第二段 ' + many[1].start + '-' + many[1].end : ''));
      const eh = AIChat.estMinutes ? AIChat.estMinutes('预计一个半小时写论文') : 0;
      ok('AI 时长 一个半小时', eh === 90, eh);
      const em = AIChat.estMinutes ? AIChat.estMinutes('大概四十五分钟能做完') : 0;
      ok('AI 时长 四十五分钟', em === 45, em);
      const e2 = AIChat.estMinutes ? AIChat.estMinutes('需要两小时') : 0;
      ok('AI 时长 两小时', e2 === 120, e2);
      const eh2 = AIChat.estMinutes ? AIChat.estMinutes('半小时就够') : 0;
      ok('AI 时长 半小时', eh2 === 30, eh2);
      const e3 = AIChat.estMinutes ? AIChat.estMinutes('大概三个钟头') : 0;
      ok('AI 时长 三个钟头', e3 === 180, e3);
    } catch (e) { ok('问 AI 面板', false, e.message); }

    try {
      ok('自动化模块已加载', typeof Automation !== 'undefined' && typeof Automation.fire === 'function', typeof Automation);
      const r = Automation.blankRule();
      ok('自动化默认规则', r && r.actions && r.actions.length === 1, r && r.summary ? r.summary : '');
      ok('自动化规则摘要', /完成任务/.test(Automation.summary(r)), Automation.summary(r));
      const S = DB.state;
      ok('自动化数据结构', Array.isArray(S.automations) && Array.isArray(S.automationLog) && !!S.autoMarks, Array.isArray(S.automations));
    } catch (e) { ok('自动化模块已加载', false, e.message); }

    try {
      ok('命令面板已加载', typeof Palette !== 'undefined' && typeof Palette.open === 'function', typeof Palette);
    } catch (e) { ok('命令面板已加载', false, e.message); }

    try {
      ok('CalDAV 模块已加载', typeof CalDAV !== 'undefined' && typeof CalDAV.sync === 'function', typeof CalDAV);
      const d = U.addDays(U.todayISO(), 2).replace(/-/g, '');
      const one = CalDAV._parseICS(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:selftest-caldav\nDTSTART:${d}T140000\nDTEND:${d}T153000\nSUMMARY:同步自检\nLOCATION:图书馆\nLAST-MODIFIED:${d}T010000Z\nEND:VEVENT\nEND:VCALENDAR`);
      ok('CalDAV 解析 ICS', one && one.uid === 'selftest-caldav' && one.start === '14:00' && one.end === '15:30', one && one.title);
      const back = CalDAV._buildICS({ id: 'ev_selftest', uid: 'selftest-caldav', title: '同步自检', date: U.todayISO(), start: '14:00', end: '15:30' });
      ok('CalDAV 生成 ICS', /BEGIN:VEVENT/.test(back) && /UID:selftest-caldav/.test(back), back.split('\r\n')[0]);
      const c = CalDAV.cfg();
      ok('CalDAV 配置结构', !!c && typeof c.map === 'object' && Array.isArray(c.log), typeof c.map);
    } catch (e) { ok('CalDAV 模块已加载', false, e.message); }

    try {
      ok('跨设备同步模块已加载', typeof CloudSync !== 'undefined' && typeof CloudSync.sync === 'function', typeof CloudSync);
      const c = CloudSync.cfg();
      ok('跨设备同步配置结构', !!c && typeof c.url === 'string' && typeof c.folder === 'string' && typeof c.autoMin === 'number' && typeof c.deviceId === 'string', c && c.folder);
      ok('跨设备统计可用', typeof CloudSync.stats === 'function' && Number.isFinite(CloudSync.stats().total), typeof CloudSync.stats);
      ok('跨设备测试与历史', typeof CloudSync.test === 'function' && Array.isArray(c.history) && typeof c.lastLevel === 'string', c.history.length);
      const merged = CloudSync._merge(
        { tasks: [{ id: 't1', title: '旧标题', updatedAt: 100 }], notes: [{ id: 'n1', text: '只在本地', created: 1 }], caldavDeleted: [{ uid: 'a', at: 1 }] },
        { tasks: [{ id: 't1', title: '新标题', updatedAt: 200 }, { id: 't2', title: '只在云端', updatedAt: 150 }], notes: [], caldavDeleted: [{ uid: 'a', at: 3 }, { uid: 'b', at: 2 }] }
      );
      const t1 = merged.tasks.find(x => x.id === 't1');
      ok('跨设备合取较新记录', t1 && t1.title === '新标题' && merged.tasks.some(x => x.id === 't2') && merged.notes.some(x => x.id === 'n1'), t1 && t1.title);
      const tomb = merged.caldavDeleted.find(x => x.uid === 'a');
      ok('跨设备删除墓碑取最新', tomb && tomb.at === 3 && merged.caldavDeleted.some(x => x.uid === 'b'), tomb && tomb.at);
    } catch (e) { ok('跨设备同步模块已加载', false, e.message); }

    try {
      const html = ViewSettings.render();
      ok('设置页数据保护面板', html.indexOf('data-guard') >= 0 && html.indexOf('本机存储') >= 0 && html.indexOf('历史快照') >= 0, '本机存储 / 快照 / 备份');
      ok('设置页工作时段', html.indexOf('workStart') >= 0 && html.indexOf('work-day') >= 0 && html.indexOf('每天专注目标') >= 0, '工作时段 / 工作日 / 专注目标');
    } catch (e) { ok('设置页数据保护面板', false, e.message); }

    try {
      const tl = ViewStats.timeCard(U.todayISO());
      ok('时间台账面板', tl.indexOf('时间台账') >= 0 && tl.indexOf('data-act="time.add"') >= 0 && tl.indexOf('tl-stats') >= 0, '台账 / 补记 / 汇总');
      ok('工作时段判断', typeof inWorkHours === 'function' && inWorkHours({ workHoursOn: false }) === true, typeof inWorkHours);
      const overnight = { workHoursOn: true, workStart: '22:00', workEnd: '02:00', workDays: [5] };
      ok('跨午夜工作时段', inWorkHours(overnight, new Date(2026, 11, 19, 1, 0)) === true && inWorkHours(overnight, new Date(2026, 11, 20, 1, 0)) === false, '周六 01:00 算周五夜班，周日 01:00 不算');
    } catch (e) { ok('时间台账面板', false, e.message); }

    try {
      const iso = '2026-12-27';
      const hi = { title: '高优先逾期', course: 'X', priority: 0, status: 'doing', due: '2026-12-15', est: 60 };
      const lo = { title: '低优先逾期', course: 'X', priority: 2, status: 'doing', due: '2026-12-15', est: 60 };
      const far = { title: '高优先远期', course: 'X', priority: 0, status: 'todo', due: '2027-03-01', est: 60 };
      ok('紧急度：同逾期日高优先更急', taskUrgency(hi, iso) > taskUrgency(lo, iso), `${taskUrgency(hi, iso)} vs ${taskUrgency(lo, iso)}`);
      ok('紧急度：逾期比远期急', taskUrgency(lo, iso) > taskUrgency(far, iso), `${taskUrgency(lo, iso)} vs ${taskUrgency(far, iso)}`);
      const mHtml = ViewStudy.matrixHtml([hi, lo, far], iso);
      ok('四象限分格：高优先逾期在重要·紧急', mHtml.indexOf('高优先逾期') > 0 && mHtml.indexOf('高优先逾期') < mHtml.indexOf('重要 · 不紧急'), '按判定规则落格');
      ok('四象限分格：低优先逾期在紧急·不重要', mHtml.indexOf('低优先逾期') > mHtml.indexOf('紧急 · 不重要'), '按判定规则落格');
    } catch (e) { ok('紧急度与四象限', false, e.message); }

    try {
      ok('任务分段：超过 300 条每段 60 张', ViewStudy.pageSize(500) === 60 && ViewStudy.pageSize(300) === 120, ViewStudy.pageSize(500) + ' / ' + ViewStudy.pageSize(300));
      const ch = ViewStudy.cardHtml({ id: 'x', title: '自检卡片', course: '测试', priority: 0, status: 'todo', due: '2026-12-20', est: 30 }, { pri: { 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] }, iso: '2026-12-29', nextBlock: {} });
      ok('单张任务卡片可单独渲染', ch.indexOf('自检卡片') >= 0 && ch.indexOf('逾期 9 天') >= 0 && ch.indexOf('undefined') < 0, '含标题和逾期天数');
      const bak = DB.state.tasks, bakQ = ViewStudy._q, bakC = ViewStudy._course, bakP = ViewStudy._pri;
      let bh = '';
      try {
        ViewStudy._q = ''; ViewStudy._course = ''; ViewStudy._pri = '';
        DB.state.tasks = Array.from({ length: 90 }, (_, i) => ({ id: 'st' + i, title: '自检任务' + i, course: '测试', priority: 1, status: 'todo', due: '', est: 30 }));
        bh = ViewStudy.boardHtml({ 0: ['高', 'danger'], 1: ['中', 'warn'], 2: ['低', 'ok'] }, '2026-12-29');
      } finally { DB.state.tasks = bak; ViewStudy._q = bakQ; ViewStudy._course = bakC; ViewStudy._pri = bakP; }
      ok('看板每列最多 60 张', (bh.match(/class="kb-card /g) || []).length === 60 && bh.indexOf('还有 30 个没画出来') >= 0 && bh.indexOf('task.toList') >= 0, '90 条只画 60 张 + 去清单按钮');
      ok('任务续载入口在', typeof ViewStudy.loadMore === 'function' && typeof ViewStudy.actions['task.more'] === 'function' && typeof ViewStudy.bindManualDrag === 'function', 'loadMore / task.more / bindManualDrag');
    } catch (e) { ok('任务分段渲染', false, e.message); }

    try {
      const clean = Health.report({ settings: { focusMin: 25 }, tasks: [] }, '2026-12-27');
      ok('清单体检：空数据不报问题', clean && clean.items.length === 0, clean && clean.items.length);
      const pmState = { settings: { focusMin: 25 }, tasks: [
        { title: 'A', course: 'X', status: 'done', est: 60, pomodoro: 4 },
        { title: 'B', course: 'X', status: 'done', est: 60, pomodoro: 4 },
        { title: 'C', course: 'X', status: 'done', est: 60, pomodoro: 4 },
        { title: 'D', course: 'X', status: 'doing', est: 60, pomodoro: 1 }
      ] };
      const r2 = Health.report(pmState, '2026-12-27');
      const t2 = r2.items.map(x => x.text).join('|');
      ok('清单体检：番茄数换算真实用时', /1\.7 倍/.test(t2), t2 || '没报偏差');
      ok('清单体检：有番茄不算假进行中', !/没有专注记录/.test(t2), t2 || '正常');
      ok('错误日志接口可用', !!(window.ZxtErrorLog && typeof ZxtErrorLog.list === 'function'), typeof window.ZxtErrorLog);
    } catch (e) { ok('清单体检', false, e.message); }

    try {
      ok('附件大小换算', typeof Attach !== 'undefined' && Attach.human(1536) === '1.5 KB', typeof Attach !== 'undefined' ? Attach.human(1536) : '模块没加载');
      ok('附件准入：超过 20 MB 挡下', typeof Attach !== 'undefined' && !Attach.checkFile({ name: 'a.mp4', size: 21 * 1024 * 1024 }, 0).ok, '单个上限 20 MB');
      ok('多附件合计大小', typeof Attach !== 'undefined' && Attach.sumSize([{ size: 1000 }, { size: 2000 }]) === 3000, '1 KB + 2 KB = 3 KB');
      ok('拖两次同一文件只算一份', typeof Attach !== 'undefined' && Attach.merge([{ name: 'a.pdf', size: 5, lastModified: 1 }], [{ name: 'a.pdf', size: 5, lastModified: 1 }]).length === 1, '按名字+大小+修改时间去重');
      ok('回收站任务的附件不算孤儿', typeof Attach !== 'undefined' && Attach.refsOf({ tasks: [], trash: [{ attachments: [{ id: 'x1' }] }] }).trash.has('x1'), '从回收站恢复后附件还能打开');
      ok('清单体检能查出附件缺失', typeof Health !== 'undefined' && Health.report({ tasks: [{ title: 'a', attachments: [{ id: 'gone' }] }] }, '2026-12-27', { have: [] }).items.some(i => /不在本机/.test(i.text)), '换电脑后能提示重挂');
      const vn = document.getElementById('verNum');
      ok('版本号以网页层为准', !!window.ZXT_WEB_VERSION && !!vn && String(vn.textContent).indexOf(window.ZXT_WEB_VERSION) >= 0, (vn ? vn.textContent : '没找到版本号') + ' / 网页层 ' + window.ZXT_WEB_VERSION);
    } catch (e) { ok('附件与版本号', false, e.message); }

    try {
      /* v5.91 / v5.92 新功能自检 */
      const cspMeta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      const csp = cspMeta ? String(cspMeta.content || '') : '';
      ok('插件权限模型 9 项', typeof UserPlugins !== 'undefined' && UserPlugins.PERMS.length === 9 && UserPlugins.DEFAULT_PERMS.indexOf('api.write') < 0 && UserPlugins.DEFAULT_PERMS.indexOf('dom') < 0, typeof UserPlugins !== 'undefined' ? UserPlugins.PERMS.join(',') : '模块没加载');
      ok('主页面 CSP 去掉 unsafe-eval', csp.indexOf("'unsafe-eval'") < 0 && csp.indexOf("script-src 'self'") >= 0, csp.slice(0, 80));
      ok('主页面 CSP 允许本机沙箱 iframe', /frame-src http:\/\/127\.0\.0\.1:\*/.test(csp), 'frame-src 127.0.0.1:*');
      ok('插件沙箱桥已注入', !window.ZXT_DESKTOP || (/^http:\/\/127\.0\.0\.1:\d+\/__plugin$/.test(window.ZXT_PLUGIN_BRIDGE || '') && String(window.ZXT_PLUGIN_TOKEN || '').length >= 16), window.ZXT_PLUGIN_BRIDGE || '网页版不提供');
      ok('插件桥宿主校验可用', typeof UserPlugins.bridge === 'function' && UserPlugins.bridge({ id: '__selftest_missing__', op: 'api', name: 'get_today' }).ok === false, '未知插件被拒绝');
      ok('.zxpack 格式版本上限 1', typeof FullPack !== 'undefined' && FullPack.SUPPORTED_VERSION === 1 && typeof FullPack.isPack === 'function' && typeof FullPack.parse === 'function', typeof FullPack !== 'undefined' ? String(FullPack.SUPPORTED_VERSION) : '模块没加载');
      ok('.zxpack 魔数边界', FullPack.isPack(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])) === false, '非 ZXTPACK1 拒绝');
      ok('搜索增强：多词拆分与子序列模糊', typeof SearchIndex !== 'undefined' && SearchIndex.termsOf('foo, bar；foo').join('|') === 'foo|bar' && SearchIndex.fuzzy('知行台搜索增强', '知行搜') === true && SearchIndex.fuzzy('知行台', 'zzz') === false, typeof SearchIndex !== 'undefined' ? SearchIndex.termsOf('foo, bar；foo').join('|') : '模块没加载');
      ok('更新说明 Markdown 渲染', typeof UpdateUI !== 'undefined' && typeof UpdateUI.renderNotes === 'function' && (() => { const h = UpdateUI.renderNotes('## 标题\n- **重点** `code`\n\n普通段落'); return h.indexOf('upd-h') >= 0 && h.indexOf('<strong>重点</strong>') >= 0 && h.indexOf('<code>code</code>') >= 0 && h.indexOf('<p class="upd-p">') >= 0; })(), '标题 / 列表 / 行内格式');
      ok('自检版本含 v5.91/v5.92 项', results.length >= 125, String(results.length) + ' 项');
    } catch (e) { ok('v5.91/v5.92 新功能自检', false, e.message); }

    const fail = results.filter(x => !x.pass).length;
    return { pass: results.length - fail, fail, results };
  };

  const open = () => {
    const r = run();
    const rows = r.results.map(x => `<div class="self-row ${x.pass ? 'ok' : 'bad'}">
      <span class="self-mark">${x.pass ? '✓' : '×'}</span>
      <b>${U.esc(x.name)}</b>
      <span>${x.pass ? '通过' : U.esc(x.detail || '没通过')}</span>
    </div>`).join('');
    U.modal({
      title: r.fail ? `自检 ${r.pass} 项通过，${r.fail} 项没通过` : `自检全部通过（${r.pass} 项）`,
      wide: true,
      body: `<p class="muted" style="font-size:12.5px;line-height:1.8;margin-bottom:10px">只测本地解析、时间换算和数据结构，不改动你的日程与任务。没通过时把这一屏截图发出来即可。</p>
        <div class="self-list">${rows}</div>`,
      footer: `<button class="btn" data-self-again>再跑一次</button><button class="btn btn-primary" data-modal-close>关掉</button>`,
      onMount: (mask, close) => {
        const b = mask.querySelector('[data-self-again]');
        if (b) b.onclick = () => { close(); setTimeout(open, 30); };
      }
    });
  };

  window.SelfTest = { run, open };
})();