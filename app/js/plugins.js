/* 知行台 · 插件中心：把本地事件推到常用机器人和任意 Webhook。
   设计成「轻插件」：不执行第三方 JS，只做可审计的出站通知，避免把桌面端变成脚本宿主。 */
const Plugins = (() => {
  const EVENTS = [
    { id: 'task.created', name: '新建任务' },
    { id: 'task.done', name: '完成任务' },
    { id: 'event.created', name: '新建日程' },
    { id: 'note.created', name: '新建事项' },
    { id: 'habit.checked', name: '习惯打卡' },
    { id: 'focus.done', name: '专注结束' }
  ];

  const PRESETS = [
    {
      id: 'feishu', name: '飞书群机器人', brand: '飞书', kind: 'json',
      hint: 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
      note: '群设置 → 群机器人 → 添加「自定义机器人」，复制 Webhook 地址',
      events: ['task.done', 'event.created'],
      body: (text) => ({ msg_type: 'text', content: { text } })
    },
    {
      id: 'dingtalk', name: '钉钉群机器人', brand: '钉钉', kind: 'json',
      hint: 'https://oapi.dingtalk.com/robot/send?access_token=…',
      note: '群设置 → 智能群助手 → 添加机器人 → 自定义，复制 Webhook',
      events: ['task.done', 'event.created'],
      body: (text) => ({ msgtype: 'text', text: { content: text } })
    },
    {
      id: 'wecom', name: '企业微信群机器人', brand: '企业微信', kind: 'json',
      hint: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…',
      note: '群设置 → 群机器人 → 添加，复制 Webhook 地址',
      events: ['task.done', 'event.created'],
      body: (text) => ({ msgtype: 'text', text: { content: text } })
    },
    {
      id: 'bark', name: 'Bark（iPhone 推送）', brand: 'Bark', kind: 'bark',
      hint: 'https://api.day.app/你的Key',
      note: 'App 里复制推送地址，填到上面；标题和正文会自动拼进 URL',
      events: ['task.done', 'event.created', 'habit.checked'],
      body: (text) => text
    },
    {
      id: 'serverchan', name: 'Server 酱', brand: 'Server 酱', kind: 'serverchan',
      hint: 'https://sctapi.ftqq.com/你的SendKey.send',
      note: '微信推送，SendKey 在 Server 酱后台复制',
      events: ['task.done', 'event.created'],
      body: (text) => text
    },
    {
      id: 'telegram', name: 'Telegram Bot', brand: 'Telegram', kind: 'json',
      hint: 'https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<CHAT_ID>',
      note: '把 <TOKEN> 和 <CHAT_ID> 换成自己的；需要能访问 Telegram',
      events: ['task.done', 'event.created', 'habit.checked'],
      body: (text) => ({ text, disable_web_page_preview: true })
    },
    {
      id: 'discord', name: 'Discord Webhook', brand: 'Discord', kind: 'json',
      hint: 'https://discord.com/api/webhooks/…',
      note: '频道设置 → 整合 → Webhook → 复制 URL',
      events: ['task.done', 'event.created'],
      body: (text) => ({ content: text })
    },
    {
      id: 'slack', name: 'Slack Webhook', brand: 'Slack', kind: 'json',
      hint: 'https://hooks.slack.com/services/…',
      note: 'Slack App 里创建 Incoming Webhook，复制 URL',
      events: ['task.done', 'event.created'],
      body: (text) => ({ text })
    },
    {
      id: 'ntfy', name: 'ntfy 推送', brand: 'ntfy', kind: 'ntfy',
      hint: 'https://ntfy.sh/你的主题',
      note: '开源推送服务，手机装 ntfy 订阅同一个主题即可',
      events: ['task.done', 'event.created', 'habit.checked'],
      body: (text) => text
    },
    {
      id: 'generic', name: '通用 Webhook（自定义 JSON）', brand: 'Webhook', kind: 'json',
      hint: 'https://你的服务器/hook',
      note: '默认发 {text,event,title,time}；可在模板里改成任何 JSON',
      events: ['task.done', 'event.created'],
      body: (text, ctx) => ({ text, event: ctx.event, title: ctx.title, time: ctx.time })
    }
  ];

  const presetOf = (id) => PRESETS.find(x => x.id === id) || PRESETS[PRESETS.length - 1];
  const eventName = (id) => (EVENTS.find(x => x.id === id) || {}).name || id;
  const list = () => {
    if (!Array.isArray(DB.state.pluginHooks)) DB.state.pluginHooks = [];
    return DB.state.pluginHooks;
  };
  const logs = () => {
    if (!Array.isArray(DB.state.pluginLog)) DB.state.pluginLog = [];
    return DB.state.pluginLog;
  };

  const newHook = (preset) => {
    const p = presetOf(preset);
    return {
      id: U.uid('pl'), preset: p.id, name: p.name, url: '', enabled: true,
      events: (p.events || ['task.done']).slice(), template: '', createdAt: Date.now(),
      last: null
    };
  };

  const timeText = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const messageOf = (event, data) => {
    const d = data || {};
    const title = String(d.title || d.name || '').trim();
    if (event === 'task.done') return `✅ 完成任务：${title || '未命名任务'}${d.course ? '（' + d.course + '）' : ''}`;
    if (event === 'task.created') return `📝 新建任务：${title || '未命名任务'}${d.due ? '，截止 ' + d.due : ''}`;
    if (event === 'event.created') return `📅 新建日程：${title || '未命名日程'} ${d.date || ''} ${d.start || ''}-${d.end || ''}${d.place ? ' @' + d.place : ''}`;
    if (event === 'note.created') return `📌 新建事项：${title || '未命名事项'}${d.due ? '，截止 ' + d.due : ''}`;
    if (event === 'habit.checked') return `✅ 习惯打卡：${title || '习惯'} ${d.date || ''}`;
    if (event === 'focus.done') return `⏱ 专注结束：${title || '专注'} ${Number(d.min) || 0} 分钟`;
    return `${eventName(event)}：${title}`;
  };

  const renderTemplate = (tpl, ctx) => String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => {
    const v = ctx[k];
    return v == null ? '' : String(v);
  });

  const proxyBase = () => {
    if (typeof window !== 'undefined' && window.ZXT_DESKTOP) {
      const m = /[?&]px=([^&]+)/.exec(location.search);
      if (m) { try { return decodeURIComponent(m[1]).replace(/\/+$/, ''); } catch (_) { } }
      return 'http://127.0.0.1:8787';
    }
    const s = (DB.state.settings || {});
    return String(s.proxyUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  };

  const viaProxy = (url) => {
    const s = (DB.state.settings || {});
    if (s.viaProxy === false) return url;
    try {
      const u = new URL(url);
      if (/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) return url;
      return proxyBase() + '/proxy?url=' + encodeURIComponent(url);
    } catch (_) { return url; }
  };

  const payloadOf = (h, ctx) => {
    const p = presetOf(h.preset);
    const text = ctx.text;
    const tpl = String(h.template || '').trim();
    if (tpl) {
      const out = renderTemplate(tpl, ctx);
      try { return { body: JSON.stringify(JSON.parse(out)), type: 'application/json' }; }
      catch (_) { return { body: out, type: 'text/plain; charset=utf-8' }; }
    }
    if (p.kind === 'bark' || p.kind === 'ntfy') return { body: text, type: 'text/plain; charset=utf-8' };
    if (p.kind === 'serverchan') {
      return {
        body: 'title=' + encodeURIComponent('知行台 · ' + ctx.eventName) + '&desp=' + encodeURIComponent(text),
        type: 'application/x-www-form-urlencoded'
      };
    }
    return { body: JSON.stringify(p.body(text, ctx)), type: 'application/json' };
  };

  const logOne = (h, event, ok, msg) => {
    const row = { at: Date.now(), hook: h.id, name: h.name, event, ok: !!ok, msg: String(msg || '').slice(0, 200) };
    h.last = row;
    logs().unshift(row);
    DB.state.pluginLog = logs().slice(0, 60);
    try { DB.saveSoon(); } catch (_) { }
  };

  const sendOne = async (h, ctx) => {
    if (!h.url || !/^https?:\/\//i.test(h.url)) throw new Error('Webhook 地址没填或不是 http(s)');
    const p = presetOf(h.preset);
    let url = h.url.trim();
    let method = 'POST';
    let body = '';
    let type = 'application/json';
    if (p.kind === 'bark') {
      method = 'GET';
      url = url.replace(/\/+$/, '') + '/' + encodeURIComponent(ctx.text);
    } else {
      const payload = payloadOf(h, ctx);
      body = payload.body;
      type = payload.type;
    }
    const res = await fetch(viaProxy(url), {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': type },
      body: method === 'GET' ? undefined : body
    });
    const raw = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status + '：' + raw.slice(0, 120));
    return raw.slice(0, 160);
  };

  const test = async (h) => {
    const ctx = {
      event: 'task.done', eventName: eventName('task.done'), title: '知行台插件测试',
      text: '✅ 知行台插件测试：如果你看到这条消息，说明这个 Webhook 已经接通。', time: timeText()
    };
    try {
      await sendOne(h, ctx);
      logOne(h, 'test', true, '测试消息已发出');
      U.toast('测试消息已发出', 'ok');
      return true;
    } catch (e) {
      logOne(h, 'test', false, e.message || e);
      U.toast('没发出去：' + (e.message || e), 'err', 6000);
      return false;
    }
  };

  let queue = Promise.resolve();
  const emit = (event, data) => {
    const hooks = list().filter(h => h && h.enabled && h.url && (h.events || []).indexOf(event) >= 0);
    if (!hooks.length) return;
    const ctx = Object.assign({}, data || {}, {
      event, eventName: eventName(event), time: timeText(),
      text: messageOf(event, data || {})
    });
    queue = queue.then(async () => {
      for (const h of hooks.slice(0, 8)) {
        try { await sendOne(h, ctx); logOne(h, event, true, '已发送'); }
        catch (e) { logOne(h, event, false, e.message || e); }
      }
    }).catch(() => { });
    return queue;
  };

  const card = (h) => {
    const p = presetOf(h.preset);
    const on = (h.events || []).map(x => `<label class="plg-ev"><input type="checkbox" data-plg-ev="${x}" ${h.events.indexOf(x) >= 0 ? 'checked' : ''}> ${eventName(x)}</label>`).join('');
    return `<div class="plg-card" data-id="${h.id}">
      <div class="plg-card-top">
        <b>${U.esc(h.name || p.name)}</b><span class="plg-brand">${U.esc(p.brand)}</span>
        <span class="spacer"></span>
        <label class="plg-switch"><input type="checkbox" data-plg-on ${h.enabled ? 'checked' : ''}> 启用</label>
        <button class="btn btn-sm btn-danger" data-plg-del>删除</button>
      </div>
      <label class="field"><span>Webhook 地址</span>
        <input type="text" data-plg-url value="${U.esc(h.url || '')}" placeholder="${U.esc(p.hint)}">
        <small class="small muted">${U.esc(p.note)}</small></label>
      <div class="plg-events">${on}</div>
      <label class="field"><span>消息模板（可选，留空用默认格式）</span>
        <textarea data-plg-tpl rows="2" placeholder='{"text":"{{text}}","event":"{{event}}"}'>${U.esc(h.template || '')}</textarea>
        <small class="small muted">可用变量：{{text}} {{event}} {{title}} {{time}}；写 JSON 就按 JSON 发，写普通文字就按文本发。</small></label>
      <div class="plg-card-foot">
        <button class="btn btn-sm" data-plg-test>发一条测试</button>
        <span class="small muted" data-plg-state>${h.last ? ((h.last.ok ? '上次成功 · ' : '上次失败 · ') + U.esc(h.last.msg || '')) : '还没发过'}</span>
      </div>
    </div>`;
  };

  const open = () => {
    const hooks = list();
    const logRows = logs().slice(0, 8);
    U.modal({
      title: '插件中心',
      wide: true,
      body: `<div class="plg-wrap">
        <p class="small muted" style="line-height:1.8;margin:0 0 10px">上半区是 Webhook 插件：把知行台里的动作推到常用机器人或任意 Webhook；下半区是页面插件（用户脚本）：写几行本地 JS 给知行台加命令、钩子、样式、调数据接口。两者都只在本机运行，不会把数据上传到知行台服务器。</p>
        <div class="plg-add">
          <select id="plgPreset">${PRESETS.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}</select>
          <button class="btn btn-primary" data-plg-add>＋ 添加插件</button>
          <span class="small muted">${hooks.length ? hooks.filter(h => h.enabled).length + ' 个已启用' : '还没有插件'}</span>
        </div>
        <div class="plg-list">${hooks.length ? hooks.map(card).join('') : '<div class="empty" style="padding:18px">还没有插件。选一个常用机器人，填上 Webhook 地址就能用。</div>'}</div>
        <div class="plg-log">
          <div class="plg-log-head"><b>最近触发</b><span class="small muted">只保留最近 60 条，失败原因也会记下</span></div>
          ${logRows.length ? logRows.map(r => `<div class="plg-log-row ${r.ok ? 'ok' : 'bad'}"><i></i><span>${U.esc(r.name)} · ${U.esc(eventName(r.event))}</span><em>${U.esc(r.msg || '')}</em><time>${new Date(r.at).toLocaleString('zh-CN', { hour12: false })}</time></div>`).join('') : '<div class="small muted" style="padding:8px 0">还没有触发记录。</div>'}
        </div>
        ${typeof UserPlugins !== 'undefined' ? UserPlugins.panelHtml() : ''}
      </div>`,
      footer: `<span class="small muted">Webhook 地址里通常带密钥，别发给别人</span><button class="btn" data-modal-close>关掉</button>`,
      onMount: (mask, close) => {
        const find = (el) => {
          const cardEl = el.closest('.plg-card');
          return cardEl ? hooks.find(h => h.id === cardEl.dataset.id) : null;
        };
        const save = () => { try { DB.commit(); } catch (_) { } };
        mask.querySelector('[data-plg-add]').onclick = () => {
          const h = newHook(mask.querySelector('#plgPreset').value);
          list().push(h); save(); close(); setTimeout(open, 60);
        };
        mask.querySelectorAll('[data-plg-del]').forEach(btn => btn.onclick = () => {
          const h = find(btn); if (!h) return;
          DB.state.pluginHooks = list().filter(x => x.id !== h.id);
          save(); close(); setTimeout(open, 60);
        });
        mask.querySelectorAll('[data-plg-test]').forEach(btn => btn.onclick = async () => {
          const h = find(btn); if (!h) return;
          const state = btn.parentElement.querySelector('[data-plg-state]');
          if (state) state.textContent = '发送中…';
          const ok = await test(h);
          if (state) state.textContent = ok ? '刚发了一条测试' : '没发出去，看提示';
        });
        mask.querySelectorAll('[data-plg-url]').forEach(inp => inp.onchange = () => {
          const h = find(inp); if (h) { h.url = inp.value.trim(); save(); }
        });
        mask.querySelectorAll('[data-plg-tpl]').forEach(inp => inp.onchange = () => {
          const h = find(inp); if (h) { h.template = inp.value; save(); }
        });
        mask.querySelectorAll('[data-plg-on]').forEach(inp => inp.onchange = () => {
          const h = find(inp); if (h) { h.enabled = inp.checked; save(); }
        });
        mask.querySelectorAll('[data-plg-ev]').forEach(inp => inp.onchange = () => {
          const h = find(inp); if (!h) return;
          const ev = inp.dataset.plgEv;
          const set = new Set(h.events || []);
          if (inp.checked) set.add(ev); else set.delete(ev);
          h.events = [...set]; save();
        });
        if (typeof UserPlugins !== 'undefined' && UserPlugins.panelBind) {
          UserPlugins.panelBind(mask, { close: close, reopen: () => setTimeout(open, 60) });
        }
      }
    });
  };

  return { EVENTS, PRESETS, list, logs, emit, test, open, newHook, messageOf };
})();