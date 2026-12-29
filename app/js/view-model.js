/* 加密备份的密码框：只在本地内存里用一下，不写进 localStorage */
const askBackupPassword = ({ title, confirm = false, hint = '' }) => new Promise(resolve => {
  let done = false;
  const finish = (v) => { if (!done) { done = true; resolve(v); } };
  const body = `<p class="muted" style="font-size:12.5px;line-height:1.8;margin-bottom:10px">${U.esc(hint || '备份会用 AES-GCM 加密；密码只在这台电脑的内存里用，不会上传。')}</p>
    <label class="field"><span>密码</span><input id="bpw1" type="password" autocomplete="new-password" placeholder="至少 8 位"></label>
    ${confirm ? '<label class="field"><span>再输一次</span><input id="bpw2" type="password" autocomplete="new-password" placeholder="确认密码"></label>' : ''}
    <div id="bpwErr" class="muted" style="color:#d9534f;font-size:12px;min-height:18px"></div>`;
  U.modal({
    title, body,
    footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="bpwOk">${confirm ? '加密导出' : '解密导入'}</button>`,
    onClose: () => finish(null),
    onMount: (mask, close) => {
      const p1 = mask.querySelector('#bpw1');
      const p2 = mask.querySelector('#bpw2');
      const err = mask.querySelector('#bpwErr');
      const ok = mask.querySelector('#bpwOk');
      const submit = () => {
        const a = String(p1 && p1.value || '');
        if (a.length < 8) { err.textContent = '密码至少 8 位'; p1.focus(); return; }
        if (confirm && a !== String(p2 && p2.value || '')) { err.textContent = '两次输入不一致'; p2.focus(); return; }
        finish(a); close();
      };
      ok.onclick = submit;
      [p1, p2].filter(Boolean).forEach(x => {
        x.addEventListener('keydown', e => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      });
      setTimeout(() => { try { p1.focus(); } catch (_) { } }, 30);
    }
  });
});

/* 给 Excel / WPS 的通用表格：日程、任务、事项各一行，保留中文表头 */
const csvCell = (v) => {
  let s = String(v == null ? '' : v);
  /* 防止 CSV 公式注入：标题以 = + - @ 开头时，Excel 会当公式执行 */
  if (/^\s*[=+\-@]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};
const csvText = () => {
  const rows = [['类型', '标题', '日期', '开始', '结束', '地点', '课程', '截止', '预计分钟', '状态', '优先级', '备注', '相关链接']];
  const pri = { 0: '高', 1: '中', 2: '低' };
  const st = { todo: '待办', doing: '进行中', done: '已完成' };
  for (const ev of (DB.state.events || [])) {
    rows.push(['日程', ev.title, ev.date, ev.start || '', ev.end || '', ev.place || '', ev.type || '', '', '', '', '', ev.note || '', '']);
  }
  for (const t of (DB.state.tasks || [])) {
    rows.push(['任务', t.title, '', '', '', '', t.course || '', t.due || '', t.est || '', st[t.status] || '待办', pri[t.priority] == null ? '中' : pri[t.priority], (t.steps || []).map(x => x.t).filter(Boolean).join('；'), (t.links || []).join(' | ')]);
  }
  for (const n of (DB.state.notes || [])) {
    rows.push(['事项', n.title, n.date || '', '', '', '', n.course || '', '', '', n.done ? '已完成' : '未完成', '', n.note || '', '']);
  }
  return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
};

/* ============ 模型接入与额度路由 ============ */
const ViewModel = {
  csvText,
  csvCell,
  render() {
    const provs = DB.state.providers || [];
    const order = LLM.plannedOrder();
    const sum = LLM.summary();
    const tierLabel = { free: '免费', credit: '已有额度', paid: '付费' };
    const on = LLM.proxyOn();
    const proxyUrl = LLM.proxyBase();
    const lowQuota = (p) => {
      if (p.remaining === '' || p.remaining == null) return false;
      const n = Number(p.remaining);
      if (!isFinite(n) || n <= 0) return false;
      return p.unit === 'tokens' ? n <= 100000 : n <= 5;
    };
    /* 大额 token 额度按「亿 / 万」显示，10 亿不至于写成 1000000000 一串零 */
    const quotaText = (p) => {
      if (p.remaining === '' || p.remaining == null) return '不限/未知';
      const n = Number(p.remaining);
      if ((p.unit || '') === 'tokens' && isFinite(n)) {
        if (n >= 1e8) {
          const v = n / 1e8;
          return (v >= 10 ? v.toFixed(0) : v.toFixed(2).replace(/\.?0+$/, '')) + ' 亿 tokens';
        }
        if (n >= 1e4) return (n / 1e4).toFixed(0) + ' 万 tokens';
        return n + ' tokens';
      }
      return p.remaining + ' ' + (p.unit || '次');
    };
    const lowBadge = '<span class="tag danger" style="font-size:10px;padding:1px 6px;flex:none" title="剩余额度不多了，用完会自动换下一个模型">额度快用完</span>';

    const orderHtml = order.length ? order.map((p, i) => {
      const st = LLM.statusOf(p);
      return `
      <div class="row" style="gap:9px;padding:7px 10px;border-radius:9px;background:var(--panel-2);margin-bottom:6px">
        <span class="small muted" style="width:16px">${i + 1}</span>
        <span class="tier-badge tier-${p.tier}">${tierLabel[p.tier]}</span>
        <b style="font-size:13px">${U.esc(p.name)}</b>
        <span class="small muted">${U.esc(p.model || '未填模型')}</span>
        <div class="spacer"></div>
        <span class="small ${st.k === 'ok' ? 'muted' : ''}" style="${st.k === 'ok' ? '' : 'color:var(--warn)'}">${U.esc(st.t)}</span>
        <span class="small muted">剩余 ${quotaText(p)}</span>
        ${lowQuota(p) ? lowBadge : ''}
      </div>`;
    }).join('') : `<div class="empty" style="padding:18px">还没有启用的模型，先在下面添加一个</div>`;

    const providerInitial = (n) => {
      const s = String(n || '?').replace(/[·\s].*$/, '').trim();
      return (s.slice(0, 1) || '?').toUpperCase();
    };
    const healthOf = (p) => {
      const rows = (DB.state.logs || []).filter(l => l.name === p.name).slice(0, 60);
      if (!rows.length) return null;
      const ok = rows.filter(l => l.ok).length;
      return { n: rows.length, pct: Math.round(ok / rows.length * 100) };
    };
    const cards = provs.map((p, idx) => {
      const st = LLM.statusOf(p);
      const keys = LLM.keyList(p);
      const hr = healthOf(p);
      const noKey = !p.noKey && !/localhost|127\.0\.0\.1/.test(p.baseUrl || '') && !LLM.keyList(p).length;
      if (!p.enabled && noKey) st.t = '待配置';
      return `<div class="prov-card ${p.enabled ? '' : 'off'}" style="--prov-i:${idx}"
        data-prov-key="${U.esc(((p.name || '') + ' ' + (p.model || '') + ' ' + (p.presetId || '')).toLowerCase())}"
        data-prov-state="${!p.enabled ? (noKey ? 'setup' : 'off') : st.k === 'ok' ? 'ready' : st.k === 'warn' ? 'cooling' : st.k === 'err' ? 'error' : 'setup'}">
        <div class="ph">
          <span class="prov-avatar tier-${p.tier}" aria-hidden="true">${U.esc(providerInitial(p.name))}</span>
          <div class="prov-title">
            <div class="row" style="gap:6px;min-width:0">
              <b>${U.esc(p.name)}</b>
              <span class="st ${st.k}" title="${U.esc(st.t)}"></span>
            </div>
            <span class="prov-model" title="${U.esc(p.model || '')}">${U.esc(p.model || '未填模型')}</span>
          </div>
          <span class="tier-badge tier-${p.tier}">${tierLabel[p.tier]}</span>
          <div class="spacer"></div>
          <label class="switch" title="${p.enabled ? '停用' : '启用'}这个模型"><input type="checkbox" data-act="model.toggle" data-id="${p.id}" ${p.enabled ? 'checked' : ''}><i></i></label>
        </div>
        <div class="prov-meta">
          <span>状态 <b>${st.t}</b></span>
          <span>优先级 <b>${p.priority}</b></span>
          <span>调用 <b>${p.used || 0}</b> 次</span>
          <span>延迟 <b>${p.lastMs ? p.lastMs + 'ms' : '—'}</b></span>
          <span>超时 <b>${p.timeout || 90}s</b></span>
          ${hr ? `<span>成功率 <b style="color:${hr.pct >= 90 ? 'var(--ok)' : hr.pct >= 60 ? 'var(--warn)' : 'var(--danger)'}">${hr.pct}%</b></span>` : ''}
          ${p.dailyLimit > 0 ? `<span>今日 <b style="color:${LLM.usedToday(p) >= Number(p.dailyLimit) ? 'var(--warn)' : ''}">${LLM.usedToday(p)}/${p.dailyLimit}</b> 次</span>` : ''}
          <span>剩余 <b style="${lowQuota(p) ? 'color:var(--warn)' : ''}">${quotaText(p)}</b> ${lowQuota(p) ? lowBadge : ''}</span>
          ${keys.length > 1 ? `<span>Key <b>${((p.keyIdx || 0) % keys.length) + 1}/${keys.length}</b> 轮换</span>` : ''}
        </div>
        <div class="prov-foot">
          <span class="prov-endpoint" title="${U.esc(p.baseUrl || '')}">${U.esc((p.baseUrl || '').replace(/^https?:\/\//, '') || '—')}</span>
          ${p.site ? `<a class="small" href="https://${U.esc(p.site)}" target="_blank" rel="noreferrer" title="打开服务商控制台，登录后创建 API Key">控制台 ↗</a>` : ''}
        </div>
        ${p.lastErr ? `<div class="small prov-err">${U.esc(p.lastErr)}</div>` : ''}
        <div class="row mt12 prov-actions" style="gap:7px">
          <button class="btn btn-sm" data-act="model.test" data-id="${p.id}">测试连接</button>
          <button class="btn btn-sm" data-act="model.edit" data-id="${p.id}">编辑</button>
          <div class="spacer"></div>
          <button class="icon-btn" data-act="model.del" data-id="${p.id}" title="移除这个模型" aria-label="移除这个模型">✕</button>
        </div>
      </div>`;
    }).join('');

    const logs = (DB.state.logs || []).map(l => `
      <tr>
        <td>${new Date(l.t).toLocaleTimeString('zh-CN', { hour12: false })}</td>
        <td>${U.esc(l.name)}</td>
        <td><span class="tier-badge tier-${l.tier}">${tierLabel[l.tier] || l.tier}</span></td>
        <td class="${l.ok ? 'ok' : 'fail'}">${l.ok ? '成功 ' + l.ms + 'ms' : '失败'}</td>
        <td class="log-msg ${l.ok ? '' : 'fail'}" data-msg="${U.esc(l.msg || '')}" title="点击复制完整信息">${U.esc((l.msg || '').slice(0, 46))}</td>
        <td class="muted">${U.esc(l.purpose || '')}</td>
      </tr>`).join('');

    const nowM = new Date();
    const ml = (DB.state.logs || []).filter(l => {
      const d = new Date(l.t);
      return d.getFullYear() === nowM.getFullYear() && d.getMonth() === nowM.getMonth();
    });
    const okN = ml.filter(l => l.ok).length;
    const failN = ml.length - okN;
    const avgMs = okN ? Math.round(ml.filter(l => l.ok).reduce((s, l) => s + Number(l.ms || 0), 0) / okN) : 0;
    const byPurpose = {};
    ml.forEach(l => { const k = l.purpose || '其它'; byPurpose[k] = (byPurpose[k] || 0) + 1; });
    const topPurpose = Object.keys(byPurpose).sort((a, b) => byPurpose[b] - byPurpose[a]).slice(0, 3);
    const byModel = {};
    ml.forEach(l => { const k = (l.name || '') + ' · ' + (l.model || ''); byModel[k] = (byModel[k] || 0) + 1; });
    const tokenN = ml.reduce((s, l) => {
      const m = String(l.msg || '').match(/([\d,]+)\s*tokens/i);
      return s + (m ? Number(String(m[1]).replace(/,/g, '')) || 0 : 0);
    }, 0);
    const tokenText = tokenN >= 1e8 ? (tokenN / 1e8).toFixed(2).replace(/\.?0+$/, '') + ' 亿'
      : tokenN >= 1e4 ? (tokenN / 1e4).toFixed(1).replace(/\.?0+$/, '') + ' 万'
      : String(tokenN);
    const freePct = ml.length ? Math.round(ml.filter(l => l.tier === 'free').length / ml.length * 100) : 0;
    const topModel = Object.keys(byModel).sort((a, b) => byModel[b] - byModel[a]).slice(0, 3);
    const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const dayCount = {};
    (DB.state.logs || []).forEach(l => { const d = new Date(l.t); if (!isNaN(d)) { const k = dayKey(d); dayCount[k] = (dayCount[k] || 0) + 1; } });
    const spark = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (13 - i));
      return { k: dayKey(d), n: dayCount[dayKey(d)] || 0, label: (d.getMonth() + 1) + '/' + d.getDate() };
    });
    const sparkMax = Math.max(1, ...spark.map(x => x.n));
    const sparkPeak = Math.max(...spark.map(x => x.n));
    const sparkDays = spark.filter(x => x.n).length;
    const avgText = avgMs ? (avgMs >= 1000 ? (avgMs / 1000).toFixed(1) + 's' : avgMs + 'ms') : '还没调用';
    const usageCard = `<details class="card card-pad usage-fold" ${window.innerWidth > 900 ? 'open' : ''}>
      <summary class="usage-sum">
        <span class="usage-sum-t">本月模型用量 <span class="hint">按调用记录统计，不上传</span></span>
        <span class="usage-sum-v">${ml.length} 次 · ${avgText}</span>
      </summary>
      <div class="usage-body">
      <div class="usage-grid">
        <div class="usage-stat"><div class="k">总调用</div><div class="v">${ml.length}</div></div>
        <div class="usage-stat"><div class="k">成功 / 失败</div><div class="v"><span style="color:var(--ok)">${okN}</span> <span class="muted" style="font-size:14px">/ ${failN}</span></div></div>
        <div class="usage-stat"><div class="k">平均耗时</div><div class="v">${avgMs ? (avgMs >= 1000 ? (avgMs / 1000).toFixed(1) + 's' : avgMs + 'ms') : '—'}</div></div>
        <div class="usage-stat"><div class="k">本月 tokens</div><div class="v">${tokenText}</div></div>
        <div class="usage-stat"><div class="k">免费层占比</div><div class="v">${ml.length ? freePct + '%' : '—'}</div>
          <div class="usage-bar" aria-hidden="true"><i style="width:${ml.length ? freePct : 0}%"></i></div></div>
      </div>
      ${sparkDays >= 3 ? `<div class="usage-spark" aria-label="最近 14 天模型调用次数">
        ${spark.map(x => `<i class="${x.n ? '' : 'zero'}" style="height:${x.n ? Math.max(8, Math.round(x.n / sparkMax * 100)) : 3}%" title="${x.label} · ${x.n} 次"></i>`).join('')}
      </div>` : ''}
      <div class="small muted" style="margin-top:5px">${sparkDays >= 3 ? `最近 14 天调用量 · 最高 ${sparkPeak} 次/天` : sparkDays ? `最近 14 天有 ${sparkDays} 天调用，最多 ${sparkPeak} 次/天；再积累几天就能看趋势` : '最近 14 天还没有调用；接入模型后这里会出现用量柱状图'}</div>
      <div class="small muted mt12" style="line-height:1.9">
        ${topPurpose.length ? '用得最多：' + topPurpose.map(k => k + ' ' + byPurpose[k] + ' 次').join('、') : '这个月还没调用过模型'}
        ${topModel.length ? '<br>主要模型：' + topModel.map(k => k + ' ' + byModel[k] + ' 次').join('、') : ''}
      </div>
      </div>
    </details>`;

    const voiceCfg = (typeof ASR !== 'undefined' && ASR.cfg) ? ASR.cfg() : {};
    const voiceOn = !!(voiceCfg.appid && voiceCfg.key && voiceCfg.secret);
    const voiceCard = `<div class="card card-pad mt16">
      <div class="card-head">
        <h3>语音听写 <span class="hint">把录音、视频里的声音转成文字，走讯飞听写</span></h3>
        <span class="tag ${voiceOn ? 'ok' : ''}">${voiceOn ? '已配置' : '未配置'}</span>
      </div>
      <details class="voice-fold" ${voiceOn ? '' : 'open'}>
        <summary>${voiceOn ? '讯飞听写已配置，点这里展开修改' : '填写讯飞听写凭证（可选）'}</summary>
        <div class="voice-fold-body">
          <div class="field-row">
            <label class="field"><span>AppID</span><input id="vAppid" type="text" value="${U.esc(voiceCfg.appid || '')}" placeholder="讯飞控制台里的 AppID"></label>
            <label class="field"><span>APIKey</span><input id="vKey" type="password" value="${U.esc(voiceCfg.key || '')}" placeholder="APIKey"></label>
          </div>
          <label class="field"><span>APISecret</span><input id="vSecret" type="password" value="${U.esc(voiceCfg.secret || '')}" placeholder="APISecret"></label>
          <div class="row mt10" style="gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-primary" data-act="voice.save">保存到本机</button>
            <button class="btn btn-sm" data-act="voice.test">选一段音频测试</button>
            <span class="small muted">密钥只存在这台电脑；有这组凭证后，音频/视频会自动尝试转写，失败仍可只看画面。</span>
          </div>
          <div class="small muted mt8" style="line-height:1.8">讯飞听写有免费额度；超过 45 分钟的录音/视频只转前 45 分钟，并会在结果里标出来。没有凭证时，录音会提示改用系统听写（Win+H）。</div>
        </div>
      </details>
    </div>`;

    const missingKey = provs.filter(p => !p.noKey && !/localhost|127\.0\.0\.1/.test(p.baseUrl || '') && !LLM.keyList(p).length).length;
    const dailyCapped = provs.filter(p => p.enabled && p.dailyLimit > 0 && LLM.usedToday(p) >= Number(p.dailyLimit)).length;
    const providersCard = `<div class="card card-pad mt16">
      <div class="card-head prov-card-head">
        <h3>已接入的模型 <span class="hint">${window.ZXT_DESKTOP ? '密钥只保存在这台电脑上，不会上传' : '密钥只保存在本机浏览器，不会上传'}</span></h3>
        <div class="row prov-head-actions" style="gap:8px;flex-wrap:wrap">
          <span class="tag">${provs.length} 个入口</span>
          ${sum.cooling ? `<span class="tag warn">${sum.cooling} 个冷却中</span>` : ''}
          ${missingKey ? `<span class="tag warn">${missingKey} 个待填 Key</span>` : ''}
          ${dailyCapped ? `<span class="tag warn" title="这些模型今天已经达到你设的调用上限">${dailyCapped} 个今日封顶</span>` : ''}
          <button class="btn btn-sm" data-act="model.market" title="浏览 36 个内置接口：国内外、聚合平台和本地模型">接口市场 · ${LLM.PRESETS.length - 1}</button>
          <button class="btn btn-sm btn-primary" data-act="model.add">＋ 添加模型</button>
          <button class="btn btn-sm" data-act="model.addDomestic" title="一次加入豆包、星火、智谱、通义、DeepSeek、Kimi、文心、混元、MiniMax 等常用国内模型">＋ 国内常用</button>
          <button class="btn btn-sm" data-act="model.testAll" title="逐个测试已启用并填了 Key 的模型">测试全部</button>
        </div>
      </div>
      ${provs.length ? `<div class="prov-tools">
        <label class="prov-search"><span aria-hidden="true">⌕</span><input id="provSearch" type="search" autocomplete="off" placeholder="搜索服务商或模型名…"></label>
        <div class="prov-filter" role="group" aria-label="筛选模型">
          <button type="button" class="chip on" data-prov-filter="all">全部</button>
          <button type="button" class="chip" data-prov-filter="ready">可调用</button>
          <button type="button" class="chip" data-prov-filter="issue">需处理</button>
          <button type="button" class="chip" data-prov-filter="off">停用</button>
        </div>
        <div class="prov-links">
          <button type="button" class="link-btn" data-act="model.exportConfig" title="导出服务商、模型名、优先级和备注，不包含 API Key">导出配置</button>
          <button type="button" class="link-btn" data-act="model.importConfig" title="导入别人分享的模型配置，Key 仍由你自己填">导入配置</button>
        </div>
      </div>
      <div id="provGrid" class="grid g2 prov-grid">${cards}</div>
      <div id="provEmpty" class="empty" style="display:none;padding:24px">没有匹配的模型，换个关键词或筛选条件试试</div>`
        : `<div class="empty"><b>还没有接入模型</b>点右上角「添加模型」，从预设里选一个，填上 Key 就能用<br>
            <small>没有 Key 也能用：日程、事项、任务、自动排期都不依赖模型</small></div>`}
    </div>`;

    return `
    ${usageCard}
    ${providersCard}
    <div class="card card-pad mt16">
      <div class="card-head">
        <h3>调用顺序 <span class="hint">免费额度 → 已有额度 → 付费，前一个失败自动换下一个</span></h3>
        <span class="tag ${sum.usable ? 'ok' : 'danger'}">${sum.usable} 个可调用</span>
      </div>
      ${orderHtml}
      <div class="small muted mt12" style="line-height:1.8">
        规则：同一层级内按「优先级数字小的先调」排序，优先级相同则剩余额度多的优先；
        失败（密钥无效 / 限流 / 额度耗尽 / 超时）会自动进入冷却并跳过，冷却结束后自动恢复；设置「每日最多调用」的模型达到上限后当天自动让位给下一个。
      </div>
    </div>

    ${voiceCard}

    <div class="card card-pad mt16">
      <div class="card-head">
        <h3>网络通道 <span class="hint">${window.ZXT_DESKTOP ? '桌面版自带转发，已经内置在程序里' : '浏览器的跨域限制会拦住模型接口，程序统一走本机小转发'}</span></h3>
        <div class="row">
          <span id="proxyState" class="tag">检测中…</span>
          <label class="switch" title="开启/关闭本机转发"><input type="checkbox" data-act="net.toggle" ${on ? 'checked' : ''}><i></i></label>
        </div>
      </div>
      <div class="field-row">
        <label class="field"><span>${window.ZXT_DESKTOP ? '内置转发通道' : '本机转发地址'}</span>
          <input type="text" id="proxyUrlInput" value="${U.esc(proxyUrl)}" placeholder="http://127.0.0.1:8787" ${window.ZXT_DESKTOP ? 'readonly' : ''}></label>
        <label class="field"><span>&nbsp;</span>
          <button class="btn btn-sm" data-act="net.test">测试转发</button></label>
      </div>
      <div class="small muted" style="line-height:1.8">
        ${window.ZXT_DESKTOP
        ? '这一栏不用管：转发服务随「知行台.exe」一起启动、一起退出，地址由程序自动分配，不会和别人抢端口。'
        : '用桌面的「知行台」快捷方式打开时，转发会在后台自动启动，不用管这里；如果关掉转发就只能连本机服务（如 Ollama），第三方接口会提示 Failed to fetch。'}
      </div>
    </div>

    <div class="card card-pad mt16">
      <div class="card-head"><h3>调用记录 <span class="hint">最多保留 200 条，可按模型 / 用途 / 结果搜索</span></h3>
        <div class="row log-tools" style="gap:6px">
          <input id="logSearch" class="log-search" type="search" autocomplete="off" placeholder="搜索记录…">
          <button class="btn btn-sm" data-act="model.logs.export">导出记录</button>
          <button class="btn btn-sm" data-act="model.logs.clear">清空</button>
        </div></div>
      ${logs ? `<div class="log-scroll"><table class="log-table">
        <thead><tr><th>时间</th><th>模型</th><th>层级</th><th>结果</th><th>信息</th><th>用途</th></tr></thead>
        <tbody id="logBody">${logs}</tbody></table></div>
        <div id="logNoMatch" class="empty" style="display:none;padding:18px">没有匹配的调用记录</div>` : `<div class="empty" style="padding:18px">还没有调用记录</div>`}
    </div>

    <div class="card card-pad mt16">
      <div class="card-head"><h3>数据与备份 <span class="hint">${window.ZXT_DESKTOP ? '桌面版本机数据目录，改动会自动镜像' : '全部数据存在本机浏览器 localStorage'}</span></h3></div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm" data-act="data.export">导出备份 (.json)</button>
        <button class="btn btn-sm" data-act="data.export.full" title="状态 + 附件原始文件打成一个 .zxpack，换电脑也不丢附件">完整备份（含附件）</button>
        <button class="btn btn-sm" data-act="data.mobile" title="把桌面数据带到 Android / iPhone">迁移到手机</button>
        <button class="btn btn-sm" data-act="data.export.enc">加密导出 (.zxt)</button>
        <button class="btn btn-sm" data-act="data.import">导入备份</button>
        <button class="btn btn-sm" data-act="data.merge" title="把另一份 JSON / .zxt / .zxpack 备份里的内容加进来，不覆盖现在的东西">合并导入</button>
        <button class="btn btn-sm" data-act="data.ics">导出日程 (.ics)</button>
        <button class="btn btn-sm" data-act="data.csv" title="日程、任务、事项导出为 CSV，Excel / WPS 可直接打开">导出表格 (.csv)</button>
        <button class="btn btn-sm" data-act="data.demo">恢复示例数据</button>
        <div class="spacer"></div>
        <button class="btn btn-sm btn-danger" data-act="data.clear">清空全部数据</button>
      </div>
      <div class="small muted mt12" style="line-height:1.8">
        换电脑或换浏览器时，先导出备份，再在新环境里导入。导出的备份不含 API Key，转发出去也不会泄露；在本机导回会自动接回原来的 Key。<br>
        「导出日程」生成的 .ics 双击即可加进手机或电脑自带日历，到点由系统提醒，关掉知行台也不会漏。<br>
        清空浏览器数据 / 无痕模式会导致记录丢失，重要内容建议定期导出。${window.ZXT_DESKTOP ? ' 桌面版同时会在数据目录保留 state.prev.json 和最近 14 份自动备份。' : ''}
      </div>
    </div>`;
  },

  mount() {
    const logSearch = document.getElementById('logSearch');
    if (logSearch) {
      const filterLogs = () => {
        const q = String(logSearch.value || '').trim().toLowerCase();
        const body = document.getElementById('logBody');
        const no = document.getElementById('logNoMatch');
        let shown = 0;
        if (body) {
          Array.from(body.querySelectorAll('tr')).forEach(tr => {
            const hit = !q || String(tr.innerText || '').toLowerCase().indexOf(q) >= 0;
            tr.style.display = hit ? '' : 'none';
            if (hit) shown++;
          });
        }
        if (no) no.style.display = q && !shown ? '' : 'none';
        const wrap = document.querySelector('.log-scroll');
        if (wrap) wrap.style.display = shown ? '' : 'none';
      };
      logSearch.oninput = filterLogs;
    }
    const logBody = document.getElementById('logBody');
    if (logBody) logBody.addEventListener('click', (e) => {
      const cell = e.target.closest('.log-msg');
      if (!cell) return;
      const text = cell.dataset.msg || cell.textContent || '';
      if (!text) return;
      U.copyText(text).then(ok => U.toast(ok ? '完整信息已复制' : '复制失败，请手动选中', ok ? 'ok' : 'warn'));
    });    const inp = document.getElementById('proxyUrlInput');
    if (inp) inp.onchange = () => {
      const v = inp.value.trim() || LLM.PROXY_DEFAULT;
      DB.state.settings.proxyUrl = v;
      DB.commit(); App.render();
      U.toast('转发地址已改为 ' + v, 'ok');
    };
    const box = document.getElementById('proxyState');
    if (box) {
      if (!LLM.proxyOn()) { box.className = 'tag'; box.textContent = '已关闭'; }
      else {
        LLM.probeProxy().then(r => {
          const el = document.getElementById('proxyState');
          if (!el) return;
          el.className = 'tag ' + (r.ok ? 'ok' : 'danger');
          el.textContent = r.ok ? '转发正常' : '转发未启动';
          el.title = r.ok ? r.base : (r.msg || '');
        });
      }
    }

    /* 模型多起来之后，搜索和筛选比一条条翻更快 */
    const search = document.getElementById('provSearch');
    const grid = document.getElementById('provGrid');
    const empty = document.getElementById('provEmpty');
    if (!grid) return;
    let filter = 'all';
    const apply = () => {
      const q = String(search && search.value || '').trim().toLowerCase();
      let shown = 0;
      grid.querySelectorAll('.prov-card').forEach(card => {
        const state = card.dataset.provState || '';
        const byText = !q || String(card.dataset.provKey || '').includes(q);
        const byState = filter === 'all'
          || (filter === 'ready' && state === 'ready')
          || (filter === 'issue' && ['setup', 'error', 'cooling'].includes(state))
          || (filter === 'off' && state === 'off');
        const show = byText && byState;
        card.style.display = show ? '' : 'none';
        if (show) shown++;
      });
      if (empty) empty.style.display = shown ? 'none' : '';
    };
    if (search) search.oninput = apply;
    document.querySelectorAll('[data-prov-filter]').forEach(btn => {
      btn.onclick = () => {
        filter = btn.dataset.provFilter || 'all';
        document.querySelectorAll('[data-prov-filter]').forEach(x => x.classList.toggle('on', x === btn));
        apply();
      };
    });
  },

  openMarket() {
    const hosts = LLM.PRESETS.filter(p => p.pid !== 'custom');
    const groups = [
      { id: 'domestic', name: '国内常用', list: hosts.filter(p => LLM.DOMESTIC_PIDS.includes(p.pid)) },
      { id: 'global', name: '国际与聚合', list: hosts.filter(p => !LLM.DOMESTIC_PIDS.includes(p.pid) && p.tier !== 'free') },
      { id: 'local', name: '本地 / 免费', list: hosts.filter(p => !LLM.DOMESTIC_PIDS.includes(p.pid) && p.tier === 'free') }
    ];
    const cur = DB.state.providers || [];
    const has = (p) => cur.some(x => x.presetId === p.pid || (x.baseUrl === p.baseUrl && x.model === p.model));
    const tierName = { free: '免费', credit: '已有额度', paid: '付费' };
    const card = (p) => `<div class="mk-card" data-pid="${p.pid}" data-search="${U.esc((p.name + ' ' + p.model + ' ' + (p.note || '')).toLowerCase())}">
      <div class="mk-card-h"><b>${U.esc(p.name)}</b><span class="tag ${p.tier === 'free' ? 'ok' : p.tier === 'paid' ? 'warn' : ''}">${tierName[p.tier] || p.tier}</span></div>
      <div class="mk-model">${U.esc(p.model)}</div>
      <div class="mk-note">${U.esc(p.note || '')}</div>
      <div class="mk-card-f"><span class="small muted">${U.esc((p.baseUrl || '').replace(/^https?:\/\//, '').split('/')[0])}</span><button class="btn btn-sm ${has(p) ? '' : 'btn-primary'}" data-mk-add="${p.pid}" ${has(p) ? 'disabled' : ''}>${has(p) ? '已接入' : '＋ 加入'}</button></div>
    </div>`;
    U.modal({
      title: `接口市场 · ${hosts.length} 个预设`,
      wide: true,
      body: `<div class="mk-wrap">
        <p class="small muted" style="line-height:1.8;margin:0 0 10px">选一个服务加入模型列表，再填自己的 Key。国内入口按「免费额度 → 已有额度 → 付费」参与调用；国际聚合和本地模型也走同一套路由、冷却、限额和失败切换。</p>
        <label class="prov-search" style="display:flex;margin-bottom:10px"><span aria-hidden="true">⌕</span><input id="mkSearch" type="search" autocomplete="off" placeholder="搜索服务商、模型名或用途…"></label>
        <div class="mk-groups">${groups.map(g => `<div class="mk-group" data-group="${g.id}"><div class="mk-group-h"><b>${g.name}</b><span class="small muted">${g.list.length} 个</span></div><div class="mk-grid">${g.list.map(card).join('')}</div></div>`).join('')}</div>
        <div class="empty" id="mkEmpty" style="display:none;padding:16px">没有匹配的接口，换个关键词试试。</div>
      </div>`,
      footer: `<span class="small muted">新加入的模型默认停用，填 Key 测试通过后再打开</span><button class="btn" data-modal-close>关闭</button>`,
      onMount: (mask, close) => {
        const search = U.$('#mkSearch', mask);
        const filter = () => {
          const q = String(search.value || '').trim().toLowerCase();
          let shown = 0;
          mask.querySelectorAll('.mk-card').forEach(c => {
            const hit = !q || c.dataset.search.includes(q);
            c.style.display = hit ? '' : 'none';
            if (hit) shown++;
          });
          mask.querySelectorAll('.mk-group').forEach(g => {
            const any = Array.from(g.querySelectorAll('.mk-card')).some(c => c.style.display !== 'none');
            g.style.display = any ? '' : 'none';
          });
          const emp = U.$('#mkEmpty', mask);
          if (emp) emp.style.display = shown ? 'none' : '';
        };
        search.oninput = filter;
        mask.querySelectorAll('[data-mk-add]').forEach(btn => btn.onclick = () => {
          const p = LLM.PRESETS.find(x => x.pid === btn.dataset.mkAdd);
          if (!p) return;
          if (has(p)) { U.toast('这个接口已经在列表里了', 'ok'); return; }
          const n = LLM.newProvider(p);
          n.enabled = false;
          DB.setProviders((DB.state.providers || []).concat(n));
          btn.disabled = true; btn.classList.remove('btn-primary'); btn.textContent = '已接入';
          U.toast(`已加入「${p.name}」，填 Key 后打开开关`, 'ok', 3600);
        });
      }
    });
  },

  openForm(id) {
    const p = id ? DB.state.providers.find(x => x.id === id) : null;
    const isNew = !p;
    U.modal({
      title: isNew ? '添加模型' : '编辑模型',
      wide: true,
      body: `
        ${isNew ? `<label class="field"><span>从预设快速填入（可选）</span>
          <select id="mPreset">
            <option value="">— 手动填写 —</option>
            <optgroup label="国内常用">
              ${LLM.PRESETS.filter(x => LLM.DOMESTIC_PIDS.includes(x.pid)).map(x => `<option value="${x.pid}">${x.name} · ${x.note}</option>`).join('')}
            </optgroup>
            <optgroup label="国际 / 本地 / 自定义">
              ${LLM.PRESETS.filter(x => !LLM.DOMESTIC_PIDS.includes(x.pid)).map(x => `<option value="${x.pid}">${x.name} · ${x.note}</option>`).join('')}
            </optgroup>
          </select></label>` : ''}
        <div class="field-row">
          <label class="field"><span>显示名称</span><input type="text" id="mName" value="${U.esc(p ? p.name : '')}" placeholder="例如：智谱 GLM"></label>
          <label class="field"><span>接口类型</span>
            <select id="mKind">
              <option value="openai" ${p && p.kind === 'openai' ? 'selected' : ''}>OpenAI 兼容（多数服务用这个）</option>
              <option value="anthropic" ${p && p.kind === 'anthropic' ? 'selected' : ''}>Anthropic Claude</option>
              <option value="gemini" ${p && p.kind === 'gemini' ? 'selected' : ''}>Google Gemini</option>
              <option value="azure" ${p && p.kind === 'azure' ? 'selected' : ''}>Azure OpenAI（api-key）</option>
            </select></label>
        </div>
        <label class="field"><span>接口地址 Base URL</span>
          <input type="text" id="mBase" value="${U.esc(p ? p.baseUrl : '')}" placeholder="https://api.deepseek.com/v1"></label>
        <div class="field-row">
          <label class="field"><span>模型名</span>
            <input type="text" id="mModel" value="${U.esc(p ? p.model : '')}" placeholder="deepseek-chat"></label>
          <label class="field"><span>额度层级</span>
            <select id="mTier">
              <option value="free" ${p && p.tier === 'free' ? 'selected' : ''}>免费额度（最先调用）</option>
              <option value="credit" ${!p || p.tier === 'credit' ? 'selected' : ''}>已有额度（其次）</option>
              <option value="paid" ${p && p.tier === 'paid' ? 'selected' : ''}>付费（最后）</option>
            </select></label>
        </div>
        <label class="field"><span>API Key（多个 Key 用换行或逗号分隔，会自动轮换）</span>
          <textarea id="mKeys" rows="3" placeholder="${p && p.keys ? '已保存，末 4 位 ' + U.esc(String(p.keys).slice(-4)) + '；留空表示不修改' : 'sk-xxxx'}"></textarea></label>
        <div class="field-row">
          <label class="field"><span>自定义请求头 JSON（可选）</span>
            <textarea id="mHeaders" rows="2" placeholder='{"HTTP-Referer":"https://zhixingtai.app"}'>${U.esc(p && p.extraHeaders ? JSON.stringify(p.extraHeaders) : '')}</textarea>
            <small class="small muted">只支持普通请求头；Azure 的 api-key 已自动处理，不用写在这里。</small></label>
          <label class="field"><span>Azure API 版本（仅 Azure 用）</span>
            <input type="text" id="mApiVer" value="${U.esc(p && p.apiVersion ? p.apiVersion : '')}" placeholder="2024-10-21"></label>
        </div>
        <input type="hidden" id="mSite" value="${p ? U.esc(p.site || '') : ''}">
        <div class="field-row">
          <label class="field"><span>剩余额度（可留空表示不限）</span>
            <input type="number" id="mRemain" value="${p && p.remaining !== '' && p.remaining != null ? p.remaining : ''}" placeholder="例如 500"></label>
          <label class="field"><span>额度单位</span>
            <select id="mUnit">
              <option value="次" ${!p || p.unit === '次' ? 'selected' : ''}>次</option>
              <option value="tokens" ${p && p.unit === 'tokens' ? 'selected' : ''}>tokens（按用量自动扣）</option>
              <option value="¥" ${p && p.unit === '¥' ? 'selected' : ''}>元（仅显示）</option>
            </select></label>
        </div>
        <div class="field-row">
          <label class="field"><span>同层优先级（数字越小越先调）</span>
            <input type="number" id="mPri" min="1" max="99" value="${p ? p.priority : 3}"></label>
          <label class="field"><span>备注（自己看）</span>
            <input type="text" id="mNote" value="${U.esc(p ? p.note || '' : '')}" placeholder="例如：注册送的 14 元额度"></label>
        </div>
        <label class="field" style="margin-top:10px"><span>每日最多调用（0 = 不限，防止意外烧额度）</span>
          <input type="number" id="mDaily" min="0" step="1" value="${p && p.dailyLimit ? p.dailyLimit : 0}" placeholder="例如 200">
          <small class="small muted">按本机累计调用次数统计，测试连接也会计入；达到上限后当天自动跳过，第二天恢复。</small></label>
        <label class="field" style="margin-top:10px"><span>单次请求超时（秒，5–600）</span>
          <input type="number" id="mTimeout" min="5" max="600" step="5" value="${p && p.timeout ? p.timeout : 90}" placeholder="90">
          <small class="small muted">长文、图片或推理模型可调到 180–300 秒；本地模型太慢就调小，失败会更快切到下一个。</small></label>
        <label class="check" style="margin-bottom:8px">
          <input type="checkbox" id="mEnabled" ${!p || p.enabled ? 'checked' : ''}><span>启用</span></label>
        <div class="small muted" style="line-height:1.7;border-top:1px solid var(--line);padding-top:10px">
          提示：本地服务（如 Ollama）可以留空 Key。第三方接口必须经本机转发（上方的「网络通道」，默认开），
          直接用浏览器直连会被跨域拦住、报 Failed to fetch。
        </div>`,
      footer: `<button class="btn" data-modal-close>取消</button><button class="btn" id="mSaveTest">保存并测试</button><button class="btn btn-primary" id="mSave">保存</button>`,
      onMount(el, close) {
        const $ = s => U.$(s, el);
        if (isNew) {
          $('#mPreset').onchange = () => {
            const pre = LLM.PRESETS.find(x => x.pid === $('#mPreset').value);
            if (!pre) return;
            $('#mName').value = pre.name;
            $('#mKind').value = pre.kind;
            $('#mBase').value = pre.baseUrl;
            $('#mModel').value = pre.model;
            $('#mTier').value = pre.tier;
            $('#mNote').value = pre.note;
            $('#mPri').value = pre.priority || 3;
            $('#mSite').value = pre.site || '';
            $('#mTimeout').value = pre.timeout || 90;
            $('#mHeaders').value = pre.extraHeaders ? JSON.stringify(pre.extraHeaders) : '';
            $('#mApiVer').value = pre.apiVersion || '';
          };
        }
        const save = (thenTest) => {
          const name = $('#mName').value.trim();
          if (!name) { U.toast('请填写名称', 'err'); return; }
          let extraHeaders = null;
          const hRaw = ($('#mHeaders').value || '').trim();
          if (hRaw) {
            try {
              const parsed = JSON.parse(hRaw);
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象');
              extraHeaders = parsed;
            } catch (_) {
              U.toast('自定义请求头要写成 JSON，例如 {"X-Title":"Zhixingtai"}', 'err', 5000);
              return;
            }
          }
          const data = {
            name,
            kind: $('#mKind').value,
            baseUrl: $('#mBase').value.trim(),
            model: $('#mModel').value.trim(),
            tier: $('#mTier').value,
            keys: $('#mKeys').value.trim() || (p ? p.keys || '' : ''),
            unit: $('#mUnit').value,
            remaining: $('#mRemain').value === '' ? '' : Number($('#mRemain').value),
            priority: Number($('#mPri').value) || 3,
            dailyLimit: Math.max(0, Number($('#mDaily').value) || 0),
            timeout: Math.min(600, Math.max(5, Number($('#mTimeout').value) || 90)),
            note: $('#mNote').value.trim(),
            site: $('#mSite').value.trim(),
            extraHeaders,
            apiVersion: ($('#mApiVer').value || '').trim(),
            enabled: $('#mEnabled').checked
          };
          if (!data.baseUrl) { U.toast('请填写接口地址', 'err'); return; }
          let target = p;
          if (p) Object.assign(p, data);
          else {
            target = Object.assign(LLM.newProvider(null), data);
            DB.state.providers.push(target);
          }
          DB.commit(); close(); App.render();
          if (!thenTest) { U.toast('已保存', 'ok'); return; }
          U.toast('已保存，正在测试连接…', 'ok', 2200);
          LLM.test(target).then(r => {
            App.render();
            if (r.ok) U.toast(`${name} 连接正常，${r.ms || 0}ms`, 'ok', 4000);
            else U.toast(`${name} 没连上：${r.msg || '看卡片上的错误'}`, 'err', 6000);
          }).catch(e => U.toast('测试失败：' + (e && e.message || e), 'err', 5000));
        };
        $('#mSave').onclick = () => save(false);
        $('#mSaveTest').onclick = () => save(true);
      }
    });
  },

  actions: {
    'voice.save': () => {
      const g = (id) => U.$('#' + id);
      const v = {
        appid: String(g('vAppid') ? g('vAppid').value : '').trim(),
        key: String(g('vKey') ? g('vKey').value : '').trim(),
        secret: String(g('vSecret') ? g('vSecret').value : '').trim()
      };
      DB.state.settings.voice = v;
      DB.commit();
      U.toast(v.appid && v.key && v.secret ? '语音听写凭证已保存在本机' : '已清空语音听写凭证', 'ok');
      App.render();
    },
    'voice.test': () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.mp3,.wav,.m4a,.aac,.flac,.ogg,.wma,.mp4,.mov,.m4v,.webm,.avi,.mkv';
      inp.style.display = 'none';
      document.body.appendChild(inp);
      inp.onchange = async () => {
        const f = (inp.files || [])[0];
        inp.remove();
        if (!f) return;
        U.toast('正在听这段音频…', 'ok');
        try {
          const t = await ASR.transcribe(f, (s) => U.toast(s, 'ok', 1800));
          U.toast(t ? '听出来了：' + t.slice(0, 80) : '没听出文字', t ? 'ok' : 'warn', 6000);
        } catch (e) {
          U.toast(String(e.message || e).slice(0, 120), 'warn', 6000);
        }
      };
      inp.click();
    },
    'model.add': () => ViewModel.openForm(null),
    'model.exportConfig': () => {
      const list = (DB.state.providers || []).map(p => ({
        name: p.name, kind: p.kind, baseUrl: p.baseUrl, model: p.model,
        tier: p.tier, priority: p.priority, note: p.note || '', site: p.site || '',
        presetId: p.presetId || '', extraBody: p.extraBody || null, extraHeaders: p.extraHeaders || null,
        apiVersion: p.apiVersion || '', noKey: !!p.noKey, dailyLimit: Number(p.dailyLimit) || 0,
        timeout: Number(p.timeout) || 90
      }));
      U.download(`知行台模型配置-${U.todayISO()}.json`, JSON.stringify({
        kind: 'zxt-model-config', version: 1, exportedAt: new Date().toISOString(), providers: list
      }, null, 2));
      U.toast(`已导出 ${list.length} 个模型配置，不含 API Key`, 'ok');
    },
    'model.importConfig': () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.style.display = 'none';
      document.body.appendChild(inp);
      inp.onchange = async () => {
        const f = (inp.files || [])[0];
        inp.remove();
        if (!f) return;
        try {
          const raw = JSON.parse(await f.text());
          const arr = Array.isArray(raw) ? raw : (raw && raw.providers);
          if (!Array.isArray(arr) || !arr.length) throw new Error('文件里没有模型配置');
          const cur = (DB.state.providers || []).slice();
          let added = 0, updated = 0;
          arr.slice(0, 50).forEach(x => {
            if (!x || !x.name || !x.baseUrl) return;
            const baseUrl = String(x.baseUrl || '').trim();
            const model = String(x.model || '').trim();
            const same = cur.find(p => (p.baseUrl === baseUrl && p.model === model) || p.name === x.name);
            if (same) {
              ['name', 'kind', 'baseUrl', 'model', 'tier', 'priority', 'note', 'site', 'presetId', 'extraBody', 'extraHeaders', 'apiVersion', 'noKey', 'dailyLimit', 'timeout']
                .forEach(k => { if (x[k] !== undefined) same[k] = k === 'timeout' ? Math.min(600, Math.max(5, Number(x[k]) || 90)) : x[k]; });
              updated++;
            } else {
              const n = LLM.newProvider();
              Object.assign(n, {
                name: String(x.name), kind: ['openai', 'anthropic', 'gemini', 'azure'].includes(x.kind) ? x.kind : 'openai',
                baseUrl, model: model || n.model, tier: LLM.TIERS.includes(x.tier) ? x.tier : 'credit',
                priority: Math.max(1, Math.min(9, Number(x.priority) || 3)),
                note: String(x.note || ''), site: String(x.site || ''), presetId: String(x.presetId || ''),
                extraBody: x.extraBody && typeof x.extraBody === 'object' ? x.extraBody : null,
                extraHeaders: x.extraHeaders && typeof x.extraHeaders === 'object' ? x.extraHeaders : null,
                apiVersion: String(x.apiVersion || ''),
                noKey: !!x.noKey, keys: '', enabled: false, used: 0, lastOk: 0, lastErr: '', cooldownUntil: 0,
                dailyLimit: Math.max(0, Number(x.dailyLimit) || 0),
                timeout: Math.min(600, Math.max(5, Number(x.timeout) || 90))
              });
              cur.push(n); added++;
            }
          });
          if (!added && !updated) throw new Error('没有读到可用的模型配置');
          DB.setProviders(cur);
          App.render();
          U.toast(`导入完成：新增 ${added} 个、更新 ${updated} 个；新模型默认停用，填 Key 后再打开`, 'ok', 5200);
        } catch (e) {
          U.toast('导入失败：' + String(e.message || e).slice(0, 140), 'err', 5200);
        }
      };
      inp.click();
    },
    'model.addDomestic': () => {
      const have = new Set((DB.state.providers || []).map(p => p && p.presetId).filter(Boolean));
      const add = LLM.domesticPresets().filter(p => !have.has(p.pid)).map(p => {
        const n = LLM.newProvider(p);
        n.enabled = false;  /* 先停用，填了 Key 再打开，避免空 Key 一直报错 */
        return n;
      });
      if (!add.length) return U.toast('国内常用模型都已经在列表里了', 'ok');
      DB.setProviders((DB.state.providers || []).concat(add));
      App.render();
      U.toast(`已加入 ${add.length} 个国内模型。点「编辑」填 Key，再把开关打开`, 'ok', 4500);
    },
    'model.testAll': async (el) => {
      const list = (DB.state.providers || []).filter(p => p.enabled && (LLM.keyList(p).length || /localhost|127\.0\.0\.1/.test(p.baseUrl || '') || p.noKey));
      if (!list.length) return U.toast('还没有填了 Key 并启用的模型', 'warn');
      el.disabled = true;
      const old = el.innerHTML;
      el.innerHTML = '<span class="spin dark"></span> 测试中';
      let ok = 0, fail = 0;
      for (const p of list) {
        const r = await LLM.test(p);
        if (r.ok) ok++; else fail++;
        el.innerHTML = `<span class="spin dark"></span> ${ok + fail}/${list.length}`;
      }
      el.disabled = false; el.innerHTML = old;
      App.render();
      U.toast(`测试完成：${ok} 个可用，${fail} 个失败。失败的卡片上会显示原因`, ok && !fail ? 'ok' : fail ? 'warn' : 'err', 5000);
    },
    'model.market': () => ViewModel.openMarket(),
    'model.edit': (el) => ViewModel.openForm(el.dataset.id),
    'model.toggle': (el) => {
      const p = DB.state.providers.find(x => x.id === el.dataset.id);
      if (p) { p.enabled = el.checked; DB.commit(); App.render(); }
    },
    'model.del': async (el) => {
      const p = DB.state.providers.find(x => x.id === el.dataset.id);
      if (!p) return;
      if (await U.confirmBox('移除模型', `确定移除「${p.name}」吗？`, { danger: true, okText: '移除' })) {
        DB.setProviders(DB.state.providers.filter(x => x.id !== p.id));
        App.render(); U.toast('已移除', 'ok');
      }
    },
    'model.test': async (el) => {
      const p = DB.state.providers.find(x => x.id === el.dataset.id);
      if (!p) return;
      el.disabled = true; el.innerHTML = '<span class="spin dark"></span> 测试中';
      const r = await LLM.test(p);
      App.render();
      if (r.ok) U.toast(`${p.name} 连接正常，返回：${r.text}（${r.ms}ms）`, 'ok');
      else U.toast(`${p.name} 失败：${String(r.msg || '接口没有返回内容').slice(0, 90)}`, 'err');
    },
    'model.logs.export': () => {
      const rows = (DB.state.logs || []).map(l => [
        new Date(l.t).toLocaleString('zh-CN', { hour12: false }), l.name || '', l.model || '',
        l.tier || '', l.ok ? '成功' : '失败', l.ms || '', l.msg || '', l.purpose || ''
      ]);
      const head = ['时间', '服务商', '模型', '层级', '结果', '耗时ms', '信息', '用途'];
      const csv = [head, ...rows].map(r => r.map(x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"').join(',')).join('\r\n');
      U.download(`知行台模型调用记录-${U.todayISO()}.csv`, '\ufeff' + csv, 'text/csv;charset=utf-8');
      U.toast(`已导出 ${rows.length} 条调用记录`, 'ok');
    },
    'model.logs.clear': async () => {
      if (await U.confirmBox('清空调用记录', '只清空日志，不会删除模型和 Key。确定继续？', { danger: true, okText: '清空' })) {
        DB.state.logs = []; DB.commit(); App.render(); U.toast('调用记录已清空', 'ok');
      }
    },
    'net.toggle': (el) => {
      DB.state.settings.viaProxy = el.checked;
      DB.commit(); App.render();
      U.toast(el.checked ? '已开启本机转发' : '已关闭本机转发', 'ok');
    },
    'net.test': async (el) => {
      el.disabled = true;
      const r = await LLM.probeProxy();
      el.disabled = false;
      if (r.ok) U.toast('本机转发正常：' + r.base, 'ok');
      else U.toast(r.msg || '转发未启动，请用「启动知行台（含AI）」打开', 'err');
    },
    'data.mobile': () => {
      const steps = [
        ['1', '先在电脑上导出', '点下面的「导出迁移包」，会生成一份标准 JSON。文件里不含 API Key，发到手机也不会泄露密钥。'],
        ['2', '把文件发到手机', '用微信文件传输助手、数据线、网盘或 AirDrop 都行。'],
        ['3', '在手机上导入', '打开知行台手机版 → 更多 → 设置与数据 → 导入备份，选这份 JSON。任务、日程、笔记、习惯打卡、专注、记账、倒数日和个人档案会一起过去；桌面专属的插件、自动化、模板会原样保留在数据里，不会被覆盖。']
      ];
      U.modal({
        title: '迁移到手机',
        body: `<div style="display:grid;gap:9px">${steps.map(([n, t, d]) => `<div style="display:grid;grid-template-columns:30px 1fr;gap:10px;padding:11px 12px;border:1px solid rgba(120,110,180,.16);border-radius:14px;background:rgba(120,110,180,.06)"><div style="width:26px;height:26px;border-radius:9px;display:grid;place-items:center;background:rgba(108,92,231,.14);color:#6c5ce7;font-weight:800;font-size:12px">${n}</div><div><b style="font-size:13.5px">${t}</b><div class="small muted" style="margin-top:3px;line-height:1.65">${d}</div></div></div>`).join('')}</div>
          <p class="small muted" style="margin:12px 2px 0;line-height:1.7">手机端导入后，可以在「更多」里看到记账、倒数日和个人档案；桌面版的 WebDAV 同步也能继续用，手机上填同一个 WebDAV 文件夹即可双向同步。</p>`,
        footer: `<button class="btn" data-modal-close>稍后</button><button class="btn btn-primary" id="migExport">导出迁移包</button>`,
        onMount(el, close) {
          const b = el.querySelector('#migExport');
          if (b) b.onclick = () => { close(); App.ACTIONS['data.export'] && App.ACTIONS['data.export'](); };
        }
      });
    },
    'data.export': () => {
      /* 备份文件可能被转发，默认不把 API Key 写进去 */
      const clone = JSON.parse(JSON.stringify(DB.state));
      (clone.providers || []).forEach(p => {
        if (!p || typeof p !== 'object') return;
        delete p.keys;
        delete p.key;
        p.__keysHidden = true;
      });
      if (clone.settings) delete clone.settings.voice;
      if (clone.settings && clone.settings.caldav) delete clone.settings.caldav.pass;
      /* 备份自带一份清单：以后导入时能确认这是知行台的文件，也能看出导的是什么 */
      clone.__meta = {
        app: 'zhixingtai',
        schema: clone.version || 4,
        exportedAt: new Date().toISOString(),
        counts: {
          events: (clone.events || []).length,
          tasks: (clone.tasks || []).length,
          notes: (clone.notes || []).length,
          habits: (clone.habits || []).length,
          money: (clone.money || []).length,
          countdowns: (clone.countdowns || []).length
        }
      };
      U.download(`知行台备份-${U.todayISO()}.json`, JSON.stringify(clone, null, 2));
      DB.state.settings.lastBackup = Date.now();
      DB.save();
      U.toast('备份已导出（不含 API Key，换电脑后重新填一下即可）', 'ok');
    },
    'data.export.full': async () => {
      if (typeof FullPack === 'undefined') return U.toast('完整备份模块没加载，先重启一下软件', 'err');
      let files = [];
      if (typeof Attach !== 'undefined' && Attach.supported()) {
        try { files = await Attach.all(); } catch (_) { files = []; }
      }
      U.toast('正在把附件打进备份包…', 'ok', 1500);
      try {
        const blob = await FullPack.build(DB.state, files);
        U.download(`知行台完整备份-${U.todayISO()}.zxpack`, blob);
        DB.state.settings.lastBackup = Date.now();
        DB.save();
        const human = (typeof Attach !== 'undefined' && Attach.human) ? Attach.human(blob.size) : Math.round(blob.size / 1024) + ' KB';
        U.toast(`完整备份已导出：${files.length} 个附件，共 ${human}；换电脑用「导入备份」选这个文件`, 'ok', 4500);
      } catch (e) { U.toast('完整备份失败：' + (e.message || e), 'err', 5000); }
    },
    'data.export.enc': async () => {
      if (typeof CryptoBackup === 'undefined') return U.toast('加密模块没加载，先重启一下软件', 'err');
      const pw = await askBackupPassword({
        title: '加密导出备份', confirm: true,
        hint: '备份里不含 API Key。加密后的 .zxt 文件可以放网盘；密码忘了就打不开，请自己记牢。'
      });
      if (!pw) return;
      const clone = JSON.parse(JSON.stringify(DB.state));
      (clone.providers || []).forEach(p => {
        if (!p || typeof p !== 'object') return;
        delete p.keys; delete p.key; p.__keysHidden = true;
      });
      if (clone.settings) delete clone.settings.voice;
      if (clone.settings && clone.settings.caldav) delete clone.settings.caldav.pass;
      clone.__meta = {
        app: 'zhixingtai', schema: clone.version || 4, encrypted: true,
        exportedAt: new Date().toISOString(),
        counts: {
          events: (clone.events || []).length, tasks: (clone.tasks || []).length,
          notes: (clone.notes || []).length, habits: (clone.habits || []).length,
          money: (clone.money || []).length, countdowns: (clone.countdowns || []).length
        }
      };
      U.toast('正在加密…', 'ok', 1200);
      try {
        const text = await CryptoBackup.encrypt(clone, pw);
        U.download(`知行台加密备份-${U.todayISO()}.zxt`, text, 'application/octet-stream');
        DB.state.settings.lastBackup = Date.now();
        DB.save();
        U.toast('加密备份已导出，换电脑用「导入备份」选这个 .zxt 就行', 'ok', 3500);
      } catch (e) { U.toast('加密失败：' + e.message, 'err'); }
    },
    'data.csv': () => {
      U.download('知行台-日程任务事项-' + U.todayISO() + '.csv', csvText(), 'text/csv;charset=utf-8');
      U.toast('表格已导出，Excel / WPS 可以直接打开', 'ok');
    },
    'data.errlog': () => {
      const list = (window.ZxtErrorLog ? window.ZxtErrorLog.list() : []).slice().reverse();
      if (!list.length) { U.toast('没有记录到错误，一切正常', 'ok'); return; }
      const rows = list.map(e => `<div style="padding:10px 0;border-bottom:1px solid rgba(128,128,128,.22)">
        <b>${U.esc(e.kind)}</b> <span style="opacity:.6">${U.esc(e.t)}</span><br>
        <span>${U.esc(e.msg)}</span>
        ${e.src ? `<br><i style="opacity:.6">${U.esc(e.src)}${e.line ? ':' + e.line : ''}</i>` : ''}
      </div>`).join('');
      U.modal({
        title: '运行日志（最近 ' + list.length + ' 条）',
        wide: true,
        body: `<p style="opacity:.7;margin:0 0 10px">这里只记页面报错，不含你的任务、日程和钥匙。发给别人排查前先看一眼有没有敏感内容。</p>${rows}`,
        footer: '<button class="btn" data-modal-close>关闭</button>'
      });
    },
    'data.errlog.clear': () => {
      if (window.ZxtErrorLog) window.ZxtErrorLog.clear();
      U.toast('日志已清空，数据没动', 'ok');
      App.render();
    },
    'data.attach': async () => {
      if (typeof Attach === 'undefined') { U.toast('附件模块没加载上，重启一下试试', 'warn'); return; }
      if (!Attach.supported()) { U.toast('这台机器的浏览器存储不可用，附件暂时用不了', 'warn', 5000); return; }
      const st = await Attach.stats();
      const rep = await Attach.report(DB.state);
      U.modal({
        title: '附件与空间',
        wide: true,
        body: `<p style="margin:0 0 10px">本机共存了 <b>${st.count}</b> 个附件，占 <b>${Attach.human(st.bytes)}</b>（上限 ${Attach.human(Attach.MAX_TOTAL)}，单个不超过 ${Attach.human(Attach.MAX_FILE)}）。</p>
          <p style="margin:0 0 14px;line-height:1.9">
            挂在任务上 <b>${rep.onTasks}</b> 个 · 在回收站的任务上 <b>${rep.onTrash}</b> 个 · 没人认领 <b>${rep.orphans}</b> 个${rep.orphans ? `（占 ${Attach.human(rep.orphanBytes)}，可以清掉）` : ''}
          </p>
          <p class="small muted" style="margin:0 0 14px;line-height:1.75">回收站里的任务还算「在用」——从回收站恢复时附件还能打开，所以清理时不会动它们；把回收站彻底清空之后再清理才腾得出空间。<br>附件走这台电脑的浏览器存储（IndexedDB），不上传、也不写进普通导出的备份 json。换电脑时用「完整备份（含附件）」导出 .zxpack，附件会一起带走；也可以把原文件拷走或逐个点「下载」。</p>`,
        footer: `<button class="btn" data-modal-close>关掉</button><button class="btn btn-primary" id="attachClean">清理没挂任务的附件</button>`,
        onMount(el, close) {
          U.$('#attachClean', el).onclick = async () => {
            try {
              const r = await Attach.sweep(DB.state);
              U.toast(r.n ? `清掉 ${r.n} 个没人用的附件，腾出 ${Attach.human(r.bytes)}` : '没有需要清理的附件', r.n ? 'ok' : 'warn');
              close();
            } catch (e) { U.toast(e.message || '清理失败', 'err', 5000); }
          };
        }
      });
    },
    'data.health': async () => {
      if (typeof Health === 'undefined') { U.toast('体检模块没加载上，重启一下试试', 'warn'); return; }
      let have = null;
      try {
        if (typeof Attach !== 'undefined' && Attach.supported()) have = (await Attach.all()).map(f => f.id);
      } catch (_) { have = null; }
      const r = Health.report(DB.state, U.todayISO(), { have });
      const dot = { warn: '#e5484d', info: '#3d9be9' };
      const body = r.items.length
        ? `<div style="display:flex;flex-direction:column;gap:13px">${r.items.map(it => `<div style="display:flex;gap:9px">
            <span style="width:8px;height:8px;border-radius:50%;margin-top:7px;flex:none;background:${dot[it.level] || dot.info}"></span>
            <div><div>${U.esc(it.text)}</div><div class="small muted" style="margin-top:3px">${U.esc(it.hint || '')}</div></div>
          </div>`).join('')}</div>`
        : '<p style="margin:0">没发现问题：逾期、截止、估时、重复、停滞、附件都对得上。</p>';
      U.modal({
        title: '清单体检',
        wide: true,
        body: `<p class="small muted" style="margin:0 0 12px">共 ${r.total} 条任务（${r.open} 条未完成），数据约 ${r.kb} KB。只读检查，不改任何数据。</p>${body}`,
        footer: '<button class="btn" data-modal-close>知道了</button>'
      });
    },
    'data.ics': () => {
      const pad = n => String(n).padStart(2, '0');
      const stamp = (d, hm) => `${d.replace(/-/g, '')}T${hm.replace(':', '')}00`;
      const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n');
      /* iCalendar 规定每行不超过 75 字节，中文按 UTF-8 折行，避免部分手机日历导入失败 */
      const foldIcs = (line) => {
        const bytes = new TextEncoder();
        let out = '', n = 0;
        for (const ch of String(line)) {
          const b = bytes.encode(ch).length;
          if (n + b > 73) { out += '\r\n '; n = 1; }
          out += ch; n += b;
        }
        return out;
      };
      const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zhixingtai//ZHIXINGTAI//CN', 'CALSCALE:GREGORIAN'];
      const now = new Date();
      const nowU = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
      let n = 0;
      for (const ev of DB.state.events) {
        const start = ev.start || '09:00';
        const startMin = U.toMin(start);
        const endMin = ev.end && U.toMin(ev.end) > startMin ? U.toMin(ev.end) : Math.min(1439, startMin + 60);
        const end = U.toTime(endMin);
        lines.push('BEGIN:VEVENT', `UID:${ev.id}@zhixingtai`, `DTSTAMP:${nowU}`,
          `DTSTART:${stamp(ev.date, start)}`, `DTEND:${stamp(ev.date, end)}`,
          `SUMMARY:${esc(ev.title)}`);
        if (ev.place) lines.push(`LOCATION:${esc(ev.place)}`);
        const desc = [ev.type ? '类型：' + ev.type : '', ev.note || ''].filter(Boolean).join(' / ');
        if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
        /* 把知行台里的提前提醒一起带进系统日历，手机上也能按同样时间响 */
        if (DB.state.settings.remindOn !== false) {
          const pLead = (ev.lead == null || String(ev.lead).trim() === '') ? (DB.state.settings.remindLead || 0) : ev.lead;
          const lead = Math.max(0, Math.min(120, Math.round(Number(pLead) || 0)));
          lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(ev.title)}`, `TRIGGER:-PT${lead}M`, 'END:VALARM');
        }
        const rp = ev.repeat || {};
        const until = rp.until || U.addDays(ev.date, 180);
        if (rp.daily) lines.push(`RRULE:FREQ=DAILY;UNTIL=${stamp(until, '23:59')}`);
        else if (rp.biweekly) lines.push(`RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=MO;UNTIL=${stamp(until, '23:59')}`);
        else if (rp.weekly) lines.push(`RRULE:FREQ=WEEKLY;WKST=MO;UNTIL=${stamp(until, '23:59')}`);
        else if (rp.monthly) lines.push(`RRULE:FREQ=MONTHLY;BYMONTHDAY=${Number(ev.date.slice(8, 10))};UNTIL=${stamp(until, '23:59')}`);
        else if (rp.weekday) lines.push(`RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=${stamp(until, '23:59')}`);
        /* 只跳过某几次的安排也要带出去，否则手机日历会比知行台多出几天 */
        if (Array.isArray(ev.skip)) {
          ev.skip.forEach(d => lines.push(`EXDATE:${stamp(d, start)}`));
        }
        lines.push('END:VEVENT');
        n++;
      }
      /* 顺带把还没做完、有截止日的任务也放进去，手机上就能看到哪天要交 */
      for (const t of (DB.state.tasks || []).filter(x => x.status !== 'done' && x.due)) {
        const head = ['BEGIN:VEVENT', `UID:due-${t.id}@zhixingtai`, `DTSTAMP:${nowU}`];
        if (t.dueTime) {
          const end = U.toTime(Math.min(U.toMin(t.dueTime) + 30, 23 * 60 + 59));
          lines.push(...head, `DTSTART:${stamp(t.due, t.dueTime)}`, `DTEND:${stamp(t.due, end)}`,
            `SUMMARY:${esc('截止：' + t.title)}`, 'END:VEVENT');
        } else {
          lines.push(...head,
            `DTSTART;VALUE=DATE:${t.due.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${U.addDays(t.due, 1).replace(/-/g, '')}`,
            `SUMMARY:${esc('截止：' + t.title)}`, 'END:VEVENT');
        }
        n++;
      }
      lines.push('END:VCALENDAR');
      if (!n) { U.toast('还没有日程可以导出', 'warn'); return; }
      const icsName = `知行台日程-${U.todayISO()}.ics`;
      const icsText = lines.map(foldIcs).join('\r\n') + '\r\n';
      if (window.ZxtDesk && ZxtDesk.saveText) ZxtDesk.saveText(icsName, icsText);
      else U.download(icsName, icsText, 'text/calendar');
      U.toast(`已导出 ${n} 条（含未完成任务的截止日），双击就能加到手机或电脑日历`, 'ok');
    },
    'data.report': () => {
      const S = DB.state || {};
      const counts = {
        日程: (S.events || []).length, 任务: (S.tasks || []).length, 事项: (S.notes || []).length,
        习惯: (S.habits || []).length, 账目: (S.money || []).length, 倒数日: (S.countdowns || []).length,
        模板: ((S.templates || {}).tasks || []).length + ((S.templates || {}).events || []).length,
        回收站: (S.trash || []).length
      };
      const dup = [];
      ['events', 'tasks', 'notes', 'habits', 'money', 'countdowns'].forEach(k => {
        const seen = new Set(), bad = new Set();
        (S[k] || []).forEach(x => {
          if (!x || !x.id) return;
          if (seen.has(x.id)) bad.add(x.id);
          seen.add(x.id);
        });
        if (bad.size) dup.push({ 集合: k, 重复ID: [...bad].slice(0, 10), 条数: bad.size });
      });
      const badDates = (S.events || []).filter(e => !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')).length;
      const badEnd = (S.events || []).filter(e => e.start && e.end && U.toMin(e.end) <= U.toMin(e.start)).length;
      const orphan = (S.events || []).filter(e => e.auto && e.auto.taskId && !(S.tasks || []).some(t => t.id === e.auto.taskId)).length;
      let storage = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i) || '';
          if (k.indexOf('zhixingtai') === 0 || k.indexOf('zxt_') === 0) storage += (localStorage.getItem(k) || '').length * 2;
        }
      } catch (_) { }
      const last = Number((S.settings || {}).lastBackup || 0);
      const report = {
        生成时间: new Date().toLocaleString('zh-CN'),
        界面版本: ((document.querySelector('.ver') || {}).textContent || '').trim(),
        数据结构版本: S.version || 0,
        数据量: counts,
        本机占用: (storage / 1024 / 1024).toFixed(2) + ' MB',
        上次导出备份: last ? new Date(last).toLocaleString('zh-CN') : '还没有',
        快照数量: (typeof Snapshot !== 'undefined' && Snapshot.list) ? Snapshot.list().length : '未加载',
        可自动修复: { 结束早于开始: badEnd, 自动块对应任务已删: orphan, 重复ID: dup.reduce((s, x) => s + x.条数, 0) },
        需手动检查: { 日期格式不对: badDates },
        重复ID: dup,
        设置: {
          自动排期: (S.settings || {}).autoPlan !== false,
          投喂自动加入: (S.settings || {}).autoIngest !== false,
          撞车自动错开: (S.settings || {}).autoShiftClash === true,
          已完成上手引导: (S.settings || {}).onboarded === true
        }
      };
      const text = JSON.stringify(report, null, 2);
      U.modal({
        title: '数据诊断报告',
        wide: true,
        body: `<p class="muted" style="font-size:12.5px;line-height:1.8;margin-bottom:10px">这份报告不含 API Key 和具体内容，只统计数量和问题。反馈问题或换电脑前，可以先复制一份。</p>
          <pre class="crash-pre" style="max-height:48vh;overflow:auto;white-space:pre-wrap">${U.esc(text)}</pre>`,
        footer: `<button class="btn" data-report-fix>一键修复</button><button class="btn" data-report-copy>复制报告</button><button class="btn btn-primary" data-modal-close>关掉</button>`,
        onMount: (mask, close) => {
          const b = mask.querySelector('[data-report-copy]');
          if (b) b.onclick = async () => { const ok = await U.copyText(text); U.toast(ok ? '诊断报告已复制' : '复制失败，可以手动选中上面的文字', ok ? 'ok' : 'warn'); };
          const fix = mask.querySelector('[data-report-fix]');
          if (fix) fix.onclick = async () => {
            if (!await U.confirmBox('一键修复数据', '会先自动留一份快照，再修好结束时间、清掉任务已删的自动块、重排重复 ID。日期格式不对的不会乱改，只标出来让你看一眼。', { okText: '开始修复' })) return;
            try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('修复数据前', true); } catch (_) { }
            let fixedEnd = 0, orphan = 0, dupFixed = 0;
            try {
              (DB.state.events || []).forEach(e => {
                if (!e) return;
                let s = U.toMin(e.start);
                if (s == null || s < 0 || s > 1439) { e.start = '09:00'; s = 540; fixedEnd++; }
                let en = U.toMin(e.end);
                if (en == null || en <= s) { e.end = U.toTime(Math.min(1439, s + 60)); fixedEnd++; }
                else if (en > 1439) { e.end = U.toTime(1439); fixedEnd++; }
              });
              const before = (DB.state.events || []).length;
              DB.state.events = (DB.state.events || []).filter(e => !(e.auto && e.auto.taskId && !(DB.state.tasks || []).some(t => t.id === e.auto.taskId)));
              orphan = before - DB.state.events.length;
              ['events', 'tasks', 'notes', 'habits', 'money', 'countdowns'].forEach(k => {
                if (!Array.isArray(DB.state[k])) return;
                const seen = new Set();
                DB.state[k].forEach(x => {
                  if (!x || !x.id) return;
                  if (seen.has(x.id)) { x.id = U.uid(k.slice(0, 2)); dupFixed++; }
                  seen.add(x.id);
                });
              });
              DB.commit();
              App.render();
              close();
              U.toast(`修复完成：时间 ${fixedEnd} 处，自动块 ${orphan} 条，重复 ID ${dupFixed} 个`, 'ok', 6000);
            } catch (e) { U.toast('修复失败：' + (e && e.message || e), 'err'); }
          };
        }
      });
    },
    'data.restore.disk': () => {
      if (!window.ZxtDesk || !window.ZxtDesk.loadState) return U.toast('只有桌面版支持从磁盘镜像恢复', 'warn');
      window.ZxtDesk.loadState(async raw => {
        if (!raw) return U.toast('还没有磁盘镜像，先正常用一会儿再来', 'warn');
        let o;
        try { o = JSON.parse(raw); } catch (_) { return U.toast('磁盘镜像损坏，读取失败', 'err'); }
        if (!o || typeof o !== 'object') return U.toast('磁盘镜像格式不对', 'err');
        if (!await U.confirmBox('从磁盘镜像恢复', '会用数据目录里的 state.json 覆盖当前内容。当前内容会先自动留一份快照，确定吗？', { okText: '恢复' })) return;
        try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('恢复磁盘镜像前', true); } catch (_) { }
        try {
          if (o.settings) delete o.settings.voice;
          DB.replace(o);
          App.applyLook(); App.render();
          U.toast('已从磁盘镜像恢复', 'ok');
        } catch (e) { U.toast('恢复失败：' + e.message, 'err'); }
      });
    },
    'data.import': () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,.zxt,.zxpack,application/json,application/octet-stream';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        const buf = await new Promise((resolve, reject) => {
          const rd = new FileReader();
          rd.onload = () => resolve(rd.result);
          rd.onerror = () => reject(new Error('文件读取失败'));
          rd.readAsArrayBuffer(f);
        }).catch(e => { U.toast(e.message, 'err'); return null; });
        if (!buf) return;
        try {
          let o, pack = null;
          if (typeof FullPack !== 'undefined' && FullPack.isPack(buf)) {
            pack = await FullPack.parse(buf);
            o = pack.state;
          } else {
            const text = new TextDecoder().decode(buf);
            if (typeof CryptoBackup !== 'undefined' && CryptoBackup.isEncrypted(text)) {
              const pw = await askBackupPassword({
                title: '解密备份', hint: '输入导出这份 .zxt 时设置的密码。密码不对会打不开，没有找回入口。'
              });
              if (!pw) return;
              o = await CryptoBackup.decrypt(text, pw);
            } else {
              o = JSON.parse(text);
            }
          }
          if (!o || typeof o !== 'object') throw new Error('格式不对');
          if (o.__meta && o.__meta.app && o.__meta.app !== 'zhixingtai') throw new Error('这不是知行台的备份');
          const hasData = ['events', 'tasks', 'notes', 'habits', 'money', 'countdowns', 'constraints', 'providers', 'settings'].some(k => o[k] != null);
          if (!hasData) throw new Error('这份文件里没有知行台数据');
          if (pack && pack.files.length) {
            if (typeof Attach === 'undefined' || !Attach.supported()) throw new Error('这台机器的浏览器存储不可用，附件导入不了');
          }
          delete o.__meta;
          if (o.settings) delete o.settings.voice;
          /* 新的备份不含 Key；导回本机时按 id / 接口地址把原来的 Key 接回去 */
          const oldProv = (DB.state.providers || []).slice();
          (o.providers || []).forEach(p => {
            if (!p || !p.__keysHidden) return;
            const old = oldProv.find(x => x && (x.id === p.id || (x.baseUrl === p.baseUrl && x.model === p.model)));
            if (old && old.keys) p.keys = old.keys;
            delete p.__keysHidden;
          });
          try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('导入备份前', true); } catch (_) { }
          let putFiles = 0;
          if (pack && pack.files.length) {
            for (const af of pack.files) { await Attach.putRecord(af); putFiles++; }
          }
          DB.replace(o);
          App.applyLook();
          App.render();
          const n = ['events', 'tasks', 'notes'].reduce((s, k) => s + ((o[k] || []).length), 0);
          U.toast(pack ? `已导入完整备份（${n} 条日程/任务/事项，附件 ${putFiles} 个）` : `已导入备份（${n} 条日程/任务/事项）`, 'ok', 3500);
        } catch (e) { U.toast('导入失败：' + e.message, 'err'); }
      };
      inp.click();
    },
    'data.merge': () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,.zxt,.zxpack,application/json,application/octet-stream';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        const buf = await new Promise((resolve, reject) => {
          const rd = new FileReader();
          rd.onload = () => resolve(rd.result);
          rd.onerror = () => reject(new Error('文件读取失败'));
          rd.readAsArrayBuffer(f);
        }).catch(e => { U.toast(e.message, 'err'); return null; });
        if (!buf) return;
        try {
          let o, pack = null;
          if (typeof FullPack !== 'undefined' && FullPack.isPack(buf)) {
            pack = await FullPack.parse(buf);
            o = pack.state;
          } else {
            const text = new TextDecoder().decode(buf);
            if (typeof CryptoBackup !== 'undefined' && CryptoBackup.isEncrypted(text)) {
              const pw = await askBackupPassword({
                title: '解密备份', hint: '输入导出这份 .zxt 时设置的密码。密码不对会打不开，没有找回入口。'
              });
              if (!pw) return;
              o = await CryptoBackup.decrypt(text, pw);
            } else {
              o = JSON.parse(text);
            }
          }
          if (!o || typeof o !== 'object') throw new Error('格式不对');
          if (o.__meta && o.__meta.app && o.__meta.app !== 'zhixingtai') throw new Error('这不是知行台的备份');
          if (!DB.mergeState) throw new Error('这版还不支持合并，导出的备份仍然可以整份导入');
          delete o.__meta;
          try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('合并导入前', true); } catch (_) { }
          const add = DB.mergeState(o);
          let putFiles = 0;
          if (pack && pack.files.length) {
            if (typeof Attach === 'undefined' || !Attach.supported()) throw new Error('这台机器的浏览器存储不可用，附件合并不了');
            for (const af of pack.files) { await Attach.putRecord(af); putFiles++; }
          }
          if (!add && !putFiles) { U.toast('没有新内容，这份备份里的东西你都已经有了', 'ok'); return; }
          try { if (typeof Engine !== 'undefined') Engine.replan({ quiet: true }); } catch (_) { }
          App.render();
          U.toast(`合并完成，新增 ${add} 条${putFiles ? '、附件 ' + putFiles + ' 个' : ''}，原来的都在`, 'ok', 3500);
        } catch (e) { U.toast('合并失败：' + e.message, 'err'); }
      };
      inp.click();
    },
    'data.demo': async () => {
      if (!await U.confirmBox('恢复示例数据', '会用示例数据覆盖当前内容，确定吗？', { danger: true, okText: '覆盖' })) return;
      try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('恢复示例前', true); } catch (_) { }
      /* 示例数据只覆盖日程/任务等，不要把已经配好的模型和 Key 一起冲掉 */
      const demo = DB.seed();
      demo.providers = (DB.state.providers || []).slice();
      DB.replace(demo);
      App.applyLook(); App.render(); U.toast('已恢复示例数据（模型配置保留）', 'ok');
    },
    'data.clear': async () => {
      if (!await U.confirmBox('清空全部数据', '所有日程、事项、任务、账目、习惯、档案信息和模型配置都会被删除。清空前会自动留一份快照，确定清空吗？', { danger: true, okText: '确定清空' })) return;
      try { if (typeof Snapshot !== 'undefined') Snapshot.saveNow('清空前', true); } catch (_) { }
      DB.reset();
      App.applyLook(); App.render(); U.toast('已清空，可以重新开始', 'ok');
    }
  }
};

