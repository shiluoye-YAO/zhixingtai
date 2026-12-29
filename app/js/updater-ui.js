/* 知行台 v5.90 · 设置页「检查更新 / 一键升级」的页面侧状态与交互
 * 外壳（Updater.cs）负责：读 GitHub Releases → 下载安装包 zip → 校验 → 解压到临时目录 → 备份 → 退出后由脚本覆盖并重启。
 * 这里只负责按钮、进度和结果展示；状态存在模块里，设置页重渲染后还能接着显示。
 */
const UpdateUI = (() => {
  const st = { phase: 'idle', info: null, pct: 0, text: '', error: '', checkedAt: 0 };

  const cur = () => (typeof window !== 'undefined' && window.ZXT_WEB_VERSION) ? window.ZXT_WEB_VERSION : '';
  const fmtSize = (n) => {
    const v = Number(n) || 0;
    if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
    if (v >= 1024) return Math.round(v / 1024) + ' KB';
    return v ? v + ' B' : '大小未知';
  };
  const fmtDate = (s) => {
    if (!s) return '';
    try { const d = new Date(s); return isNaN(d.getTime()) ? String(s) : d.toLocaleString('zh-CN', { hour12: false }); } catch (_) { return String(s); }
  };
  const esc = (s) => (typeof U !== 'undefined' && U.esc) ? U.esc(s) : String(s == null ? '' : s);
  const desc = () => {
    const info = st.info || {};
    switch (st.phase) {
      case 'checking': return '正在向 GitHub Releases 检查更新…';
      case 'latest': return `已是最新版本 v${info.latest || cur()}（当前 v${info.current || cur()}）` + (info.publishedAt ? ' · 最近发布 ' + fmtDate(info.publishedAt) : '');
      case 'available': return `发现新版本 v${info.latest}（当前 v${info.current || cur()}）` + (info.assetName ? ` · 安装包 ${info.assetName}（${fmtSize(info.assetSize)}）` : ' · 这个版本没有适用于当前平台的自动升级包') + (info.autoApply === false ? ' · 当前平台将打开发布页手动下载' : '');
      case 'downloading': return `正在下载并校验：${st.pct}%${st.text ? ' · ' + st.text : ''}`;
      case 'applying': return '下载完成，正在重启并升级…窗口会自动关闭再打开，数据都保留。';
      case 'error': return '更新失败：' + (st.error || '未知错误');
      default: return `当前 v${cur()} · 从 GitHub Releases 检查新版本，有就一键下载、校验、备份、重启升级（数据保留）`;
    }
  };
  const busy = () => st.phase === 'checking' || st.phase === 'downloading' || st.phase === 'applying';
  const hasNotes = () => !!(st.info && st.info.notes);
  const applyLabel = () => (st.info && st.info.autoApply === false) ? '打开发布页' : '一键升级并重启';
  /* v5.91：把更新说明里的 Markdown-lite（# 标题 / - · * 列表 / 1. 编号 / **粗体** / `代码` / [文字](链接)）
     渲染成安全的 HTML：先整体转义，再只生成固定的几个标签，绝不把原始 HTML 塞进 innerHTML。
     v5.92 起补上围栏代码块、引用块与分割线；未闭合的 ``` 会把余下内容整体当代码块并转义。 */
  const inlineMd = (s) => esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const renderNotes = (raw) => {
    const lines = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let list = null;
    let para = [];
    let code = null;
    const flushPara = () => { if (para.length) { out.push('<p class="upd-p">' + para.join('<br>') + '</p>'); para = []; } };
    const flushList = () => {
      if (!list) return;
      out.push(list.tag === 'ol'
        ? '<ol class="upd-ol">' + list.items.map(x => '<li>' + x + '</li>').join('') + '</ol>'
        : '<ul class="upd-ul">' + list.items.map(x => '<li>' + x + '</li>').join('') + '</ul>');
      list = null;
    };
    const flushCode = () => {
      if (!code) return;
      out.push('<pre class="upd-code"><code>' + esc(code.lines.join('\n')) + '</code></pre>');
      code = null;
    };
    const flushAll = () => { flushPara(); flushList(); };
    lines.forEach(line => {
      const t = line.trim();
      if (code) {
        if (/^```/.test(t)) flushCode(); else code.lines.push(line);
        return;
      }
      if (/^```/.test(t)) { flushAll(); code = { lines: [] }; return; }
      if (!t) { flushAll(); return; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flushAll(); out.push('<hr class="upd-hr">'); return; }
      const qm = t.match(/^>\s?(.*)$/);
      if (qm) { flushAll(); out.push('<blockquote class="upd-q">' + inlineMd(qm[1]) + '</blockquote>'); return; }
      const hm = t.match(/^(#{1,4})\s+(.+)$/);
      if (hm) { flushAll(); out.push('<div class="upd-h">' + inlineMd(hm[2]) + '</div>'); return; }
      const bm = t.match(/^[-*·•]\s+(.+)$/);
      if (bm) {
        flushPara();
        if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
        list.items.push(inlineMd(bm[1]));
        return;
      }
      const om = t.match(/^\d+[.、)]\s+(.+)$/);
      if (om) {
        flushPara();
        if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
        list.items.push(inlineMd(om[1]));
        return;
      }
      flushList();
      para.push(inlineMd(t));
    });
    flushCode();
    flushAll();
    return out.join('') || '<p class="upd-p muted">（无内容）</p>';
  };
  const showBar = () => st.phase === 'downloading' || st.phase === 'applying' || (st.phase === 'available' && st.pct > 0);
  const logLine = () => {
    const info = st.info || {};
    const log = String(info.lastLog || '').trim();
    if (!log) return '';
    return '上次升级记录：' + log.split('\n').slice(-2).join(' / ').slice(0, 220);
  };

  const html = () => {
    if (typeof window === 'undefined' || !window.ZXT_DESKTOP) return '';
    const pct = st.phase === 'applying' ? 100 : Math.max(0, Math.min(100, Number(st.pct) || 0));
    const log = logLine();
    return `<div class="card card-pad upd-card" id="updCard">
      <div class="card-head"><h3>更新 <span class="hint">安装版专属：从 GitHub Releases 检查更新，下载后校验压缩包、自动备份，再重启切换新版本</span></h3></div>
      <div class="upd-box" id="updBox" data-phase="${esc(st.phase)}">
        <div class="small muted upd-state" id="updState">${esc(desc())}</div>
        <div class="upd-bar" id="updBar" ${showBar() ? '' : 'hidden'}><i id="updFill" style="width:${pct}%"></i></div>
        <div class="upd-btns">
          <button class="btn btn-sm" id="updCheck" data-act="update.check" ${busy() ? 'disabled' : ''}>${(st.phase === 'idle' || st.phase === 'checking' || st.phase === 'downloading') ? '检查更新' : '重新检查'}</button>
          <button class="btn btn-sm btn-primary" id="updApply" data-act="update.apply" ${st.phase === 'available' ? '' : 'hidden'}>${esc(applyLabel())}</button>
          <button class="btn btn-sm" id="updNotes" data-act="update.notes" ${hasNotes() ? '' : 'hidden'}>看更新说明</button>
        </div>
        <div class="small muted upd-log" id="updLog" ${log ? '' : 'hidden'}>${esc(log)}</div>
      </div>
    </div>`;
  };

  const paint = () => {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('updBox');
    if (!box) return;
    box.dataset.phase = st.phase;
    const s = document.getElementById('updState'); if (s) s.textContent = desc();
    const bar = document.getElementById('updBar'); if (bar) bar.hidden = !showBar();
    const fill = document.getElementById('updFill'); if (fill) fill.style.width = (st.phase === 'applying' ? 100 : Math.max(0, Math.min(100, Number(st.pct) || 0))) + '%';
    const btn = document.getElementById('updCheck');
    if (btn) {
      btn.disabled = busy();
      btn.textContent = (st.phase === 'idle' || st.phase === 'checking' || st.phase === 'downloading') ? '检查更新' : '重新检查';
    }
    const ap = document.getElementById('updApply'); if (ap) { ap.hidden = st.phase !== 'available'; ap.textContent = applyLabel(); }
    const nt = document.getElementById('updNotes'); if (nt) nt.hidden = !hasNotes();
    const lg = document.getElementById('updLog');
    if (lg) { const line = logLine(); lg.textContent = line; lg.hidden = !line; }
  };

  const check = () => {
    const desk = (typeof window !== 'undefined') ? window.ZxtDesk : null;
    if (!window.ZXT_DESKTOP || !desk || !desk.checkUpdate) {
      if (typeof U !== 'undefined') U.toast('检查更新只在 Windows 桌面版可用', 'warn', 4000);
      return;
    }
    if (busy()) return;
    st.phase = 'checking'; st.error = ''; st.text = ''; paint();
    try {
      desk.checkUpdate((r) => {
        if (!r || !r.ok) {
          st.phase = 'error';
          st.error = (r && r.error) || '网络或接口错误';
          if (r) st.info = r;
          paint();
          return;
        }
        st.info = r; st.pct = 0; st.text = '';
        st.phase = r.hasUpdate ? 'available' : 'latest';
        st.checkedAt = Date.now();
        paint();
        if (r.hasUpdate && typeof U !== 'undefined') U.toast(r.autoApply === false ? `发现新版本 v${r.latest}，点「打开发布页」下载对应安装包` : `发现新版本 v${r.latest}，点「一键升级并重启」就能更新`, 'ok', 5000);
      });
    } catch (e) {
      st.phase = 'error'; st.error = String(e && e.message ? e.message : e); paint();
    }
  };

  const apply = () => {
    if (!st.info || st.phase !== 'available') return;
    const desk = (typeof window !== 'undefined') ? window.ZxtDesk : null;
    if (!desk || !desk.downloadUpdate) return;
    st.phase = 'downloading'; st.pct = 0; st.text = ''; paint();
    try {
      if (desk.onUpdateProgress) desk.onUpdateProgress((pct, text) => {
        st.pct = Math.max(0, Math.min(100, Number(pct) || 0));
        st.text = text || '';
        paint();
      });
      desk.downloadUpdate((r) => {
        if (r && r.unsupported) {
          st.phase = 'available'; st.pct = 0; st.text = ''; paint();
          if (typeof U !== 'undefined') U.toast('已打开 GitHub Release 页面，请下载对应安装包', 'ok', 4000);
          return;
        }
        if (!r || !r.ok) {
          st.phase = 'error';
          st.error = (r && r.error) || '下载或校验失败';
          paint();
          return;
        }
        st.phase = 'applying'; st.pct = 100; st.text = ''; paint();
      });
    } catch (e) {
      st.phase = 'error'; st.error = String(e && e.message ? e.message : e); paint();
    }
  };

  const notes = () => {
    const info = st.info || {};
    if (!info.notes) { if (typeof U !== 'undefined') U.toast('这个版本没有写更新说明', ''); return; }
    if (typeof U === 'undefined' || !U.modal) return;
    U.modal({
      title: `v${info.latest || ''} 更新说明`,
      body: `<div class="upd-meta small muted">当前 v${esc(info.current || cur())} → 最新 v${esc(info.latest || '')}${info.publishedAt ? ' · 发布于 ' + esc(fmtDate(info.publishedAt)) : ''}${info.assetName ? ' · 安装包 ' + esc(info.assetName) + '（' + esc(fmtSize(info.assetSize)) + '）' : ''}</div>
        <div class="upd-notes">${renderNotes(info.notes)}</div>
        ${info.htmlUrl ? `<div class="small muted upd-url">发布页：${esc(info.htmlUrl)}</div>` : ''}`,
      footer: '<button class="btn btn-primary" data-modal-close>知道了</button>'
    });
  };

  return { html, paint, check, apply, notes, renderNotes, _state: st, _text: desc, _reset: () => { st.phase = 'idle'; st.info = null; st.pct = 0; st.text = ''; st.error = ''; } };
})();