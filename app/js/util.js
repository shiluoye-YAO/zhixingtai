/* ============ 通用工具 ============ */
const U = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const uid = (p = 'id') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const pad2 = n => String(n).padStart(2, '0');

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---- 日期 ---- */
  const isoDate = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const todayISO = () => isoDate(new Date());
  const fromISO = s => {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  };
  const addDays = (iso, n) => { const d = fromISO(iso); d.setDate(d.getDate() + n); return isoDate(d); };
  const weekday = iso => fromISO(iso).getDay();          // 0=周日
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const fmtCN = iso => { const d = fromISO(iso); return `${d.getMonth() + 1}月${d.getDate()}日 ${WD[d.getDay()]}`; };
  const fmtShort = iso => { const d = fromISO(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const diffDays = (a, b) => Math.round((fromISO(a) - fromISO(b)) / 86400000);

  /* 同一门课永远同一种颜色：日历点、任务标签、统计条对得上号 */
  const COURSE_COLORS = ['#7c6cf0', '#3d9be9', '#2fb98b', '#e0a13a', '#e06c9f', '#38b2c4', '#d1755a', '#8b7cf0'];
  const courseColor = name => {
    const s = String(name || '通用');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
    return COURSE_COLORS[h % COURSE_COLORS.length];
  };

  const monthMatrix = (y, m) => {
    const first = new Date(y, m, 1);
    const start = new Date(y, m, 1 - ((first.getDay() + 6) % 7)); // 周一为首列
    const out = [];
    for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); out.push(isoDate(d)); }
    return out;
  };

  /* ---- 时间 ---- */
  const toMin = t => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  const toTime = m => {
    // 先四舍五入到整分钟再拆时分，避免 59.6 分钟被格式化成 “09:60”
    const total = Math.round(Number(m) || 0);
    return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
  };
  const fmtDur = min => {
    min = Math.round(min);
    if (min < 60) return min + ' 分钟';
    const h = Math.floor(min / 60), m = min % 60;
    return h + ' 小时' + (m ? ' ' + m + ' 分' : '');
  };
  const overlap = (s1, e1, s2, e2) => s1 < e2 && s2 < e1;

  /* ---- 提示 ---- */
  let toastTimer = [];
  const toast = (msg, type = '', ms = 0) => {
    const root = $('#toastRoot');
    if (!root) return;
    while (root.children.length >= 4) root.removeChild(root.firstElementChild);
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    root.appendChild(el);
    const t = setTimeout(() => { el.style.transition = '.25s'; el.style.opacity = '0'; el.style.transform = 'translateX(16px)'; setTimeout(() => el.remove(), 260); }, ms || (type === 'err' ? 4200 : 2600));
    toastTimer.push(t);
  };

  /* ---- 弹窗 ---- */
  const modal = ({ title, body, footer = '', wide = false, onMount, onClose }) => {
    const mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-h"><h3>${esc(title)}</h3><button class="x-btn" data-modal-close aria-label="关闭">×</button></div>
      <div class="modal-b">${body}</div>
      ${footer ? `<div class="modal-f">${footer}</div>` : ''}
    </div>`;
    document.getElementById('modalRoot').appendChild(mask);
    const prevFocus = document.activeElement;
    let closed = false;
    const focusables = () => Array.from(mask.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])'))
      .filter(x => !x.disabled && x.type !== 'hidden' && (x.offsetWidth || x.offsetHeight || x.getClientRects().length));
    const close = () => {
      if (closed) return;
      closed = true;
      mask.remove();
      document.removeEventListener('keydown', onKey);
      if (prevFocus && prevFocus.focus && document.body.contains(prevFocus)) { try { prevFocus.focus(); } catch (_) { } }
      if (typeof onClose === 'function') { try { onClose(); } catch (_) { } }
    };
    const onKey = e => {
      if (!document.body.contains(mask)) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { close(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        const btn = mask.querySelector('.modal-f .btn-primary');
        if (btn) { e.preventDefault(); btn.click(); }
        return;
      }
      if (e.key === 'Tab') {
        const f = focusables();
        if (!f.length) { e.preventDefault(); return; }
        const first = f[0], last = f[f.length - 1];
        if (!mask.contains(document.activeElement)) { e.preventDefault(); first.focus(); return; }
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    mask.addEventListener('click', e => {
      if (e.target === mask || e.target.closest('[data-modal-close]')) close();
    });
    setTimeout(() => {
      if (!document.body.contains(mask)) return;
      const f = focusables();
      const pick = f.find(x => /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName)) ||
        f.find(x => x.matches('.btn-primary,.btn-danger')) || f[0];
      if (pick) { try { pick.focus(); } catch (_) { } }
    }, 40);
    if (onMount) onMount(mask, close);
    return { el: mask, close, body: $('.modal-b', mask) };
  };

  const confirmBox = (title, message, { okText = '确定', danger = false } = {}) => new Promise(resolve => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const m = modal({
      title,
      body: `<p class="muted" style="font-size:13px;line-height:1.7;padding-bottom:6px">${esc(message)}</p>`,
      footer: `<button class="btn" data-modal-close>取消</button>
               <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(okText)}</button>`,
      onClose: () => finish(false),
      onMount(el, close) {
        el.querySelector('[data-ok]').onclick = () => { finish(true); close(); };
      }
    });
  });

  /* ---- 下载 ---- */
  const download = (filename, content, mime = 'application/json') => {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const debounce = (fn, wait = 300) => {
    let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
  };

  const esc4attr = s => esc(s);

  const cls = (...a) => a.filter(Boolean).join(' ');

  /* 复制到剪贴板：优先 Clipboard API，file:// 下回退到 execCommand */
  const copyText = async (text) => {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  };

  const parseJSONLoose = (txt) => {
    if (!txt) return null;
    let s = String(txt).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const tryParse = t => { try { return JSON.parse(t); } catch (_) { return null; } };
    let r = tryParse(s);
    if (r) return r;
    const i = s.indexOf('{'), j = s.lastIndexOf('}');
    if (i >= 0 && j > i) { r = tryParse(s.slice(i, j + 1)); if (r) return r; }
    const i2 = s.indexOf('['), j2 = s.lastIndexOf(']');
    if (i2 >= 0 && j2 > i2) { r = tryParse(s.slice(i2, j2 + 1)); if (r) return r; }
    return null;
  };

  /* 农历：交给系统自带的 Intl 中国历，不引入第三方库；取不到就返回空字符串 */
  const LUNAR_DAY = ['', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
  const LUNAR_MONTH = { '一月': '正月', '十一月': '冬月', '十二月': '腊月' };
  const lunarInfo = (iso) => {
    try {
      const d = fromISO(iso);
      if (isNaN(d.getTime())) return null;
      /* 优先用内置的 lunar-javascript（1900–2100 查表，春节等边界比 Intl 准） */
      if (typeof Solar !== 'undefined' && Solar.fromYmd) {
        const l = Solar.fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate()).getLunar();
        return {
          month: l.getMonthInChinese() + '月',
          day: l.getDay(),
          leap: l.getMonth() < 0,
          dayTxt: l.getDayInChinese()
        };
      }
      const s = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).format(d);
      const m = String(s).match(/^(.+?月)\s*(\d+)\s*日?$/);
      if (!m) return null;
      let mon = m[1];
      const leap = mon.indexOf('闰') === 0;
      if (leap) mon = mon.slice(1);
      mon = LUNAR_MONTH[mon] || mon;
      if (leap) mon = '闰' + mon;
      const day = Number(m[2]);
      return { month: mon, day, leap, dayTxt: LUNAR_DAY[day] || (day + '日') };
    } catch (_) { return null; }
  };
  const lunar = (iso, full) => {
    try {
      const i = lunarInfo(iso);
      if (!i) return '';
      return full || i.day === 1 ? i.month + i.dayTxt : i.dayTxt;
    } catch (_) { return ''; }
  };

  /* 常见节日：农历节日按农历算，公历节日按公历算；没有就返回空字符串 */
  const FESTIVAL_LUNAR = {
    '正月初一': '春节', '正月十五': '元宵', '二月初二': '龙抬头',
    '五月初五': '端午', '七月初七': '七夕', '八月十五': '中秋',
    '九月初九': '重阳', '腊月初八': '腊八', '腊月廿三': '小年'
  };
  const FESTIVAL_SOLAR = {
    '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '05-01': '劳动节',
    '05-04': '青年节', '06-01': '儿童节', '09-10': '教师节', '10-01': '国庆',
    '12-25': '圣诞'
  };
  const festival = (iso) => {
    try {
      const full = lunar(iso, true);
      if (full && FESTIVAL_LUNAR[full]) return FESTIVAL_LUNAR[full];
      const nextFull = lunar(addDays(iso, 1), true);
      if (full && nextFull && nextFull.indexOf('正月初一') === 0 && full.indexOf('正月初一') !== 0) return '除夕';
      const md = String(iso || '').slice(5);
      return FESTIVAL_SOLAR[md] || '';
    } catch (_) { return ''; }
  };

  /* 二十四节气：当天正好是节气就返回名字，否则空字符串 */
  const jieqi = (iso) => {
    try {
      if (typeof Solar === 'undefined' || !Solar.fromYmd) return '';
      const d = fromISO(iso);
      if (isNaN(d.getTime())) return '';
      return Solar.fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate()).getLunar().getJieQi() || '';
    } catch (_) { return ''; }
  };

  return { $, $$, uid, pad2, esc, isoDate, todayISO, fromISO, addDays, weekday, WD, fmtCN, fmtShort, diffDays, courseColor, monthMatrix, toMin, toTime, fmtDur, overlap, toast, modal, confirmBox, download, debounce, esc4attr, cls, copyText, parseJSONLoose, lunar, lunarInfo, festival, jieqi };
})();