/* ============ 全局错误兜底 ============
   目的：白屏或某个按钮点了没反应时，能留下线索，而不是什么都没有。
   - 只写本地 localStorage（最近 20 条），不联网、不改业务数据
   - 顶部挂一条 8 秒自动消失的提示，不打断正在做的事
   - 设置 → 数据 → 运行日志 里可以看和清空
   - 控制台也可以 window.ZxtErrorLog.list() 直接看 */
(function () {
  var KEY = 'zhixingtai_errorlog_v1';
  var MAX = 20;
  var shownOnce = false;

  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }

  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (_) { }
  }

  function banner() {
    if (shownOnce) return;
    shownOnce = true;
    try {
      var el = document.createElement('div');
      el.id = 'zxt-error-banner';
      el.setAttribute('role', 'status');
      el.textContent = '刚才有个操作出错了，已记录（设置 → 数据 → 运行日志）';
      el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:99999;' +
        'max-width:80vw;padding:8px 14px;border-radius:10px;font-size:13px;line-height:1.5;' +
        'background:#2f2f33;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.28);cursor:pointer;';
      el.title = '点击关闭';
      el.onclick = function () { try { el.remove(); } catch (_) { } };
      (document.body || document.documentElement).appendChild(el);
      setTimeout(function () { try { el.remove(); } catch (_) { } }, 8000);
    } catch (_) { }
  }

  function record(kind, msg, extra) {
    var e = extra || {};
    var item = {
      t: new Date().toISOString().replace('T', ' ').slice(0, 19),
      kind: kind,
      msg: String(msg == null ? '' : msg).slice(0, 500),
      src: String(e.src || '').slice(0, 200),
      line: Number(e.line) || 0,
      stack: String(e.stack || '').slice(0, 800)
    };
    var list = read();
    list.push(item);
    save(list);
    try { console.error('[知行台]', kind, item.msg, item.src + (item.line ? ':' + item.line : '')); } catch (_) { }
    banner();
    return item;
  }

  /* 捕获阶段监听，连 <img>/<script> 加载失败也能拿到 */
  window.addEventListener('error', function (ev) {
    if (!ev) return;
    if (ev.target && ev.target !== window && (ev.target.src || ev.target.href)) {
      record('resource', ev.target.src || ev.target.href, {});
      return;
    }
    record('error', ev.message, {
      src: ev.filename,
      line: ev.lineno,
      stack: ev.error && ev.error.stack
    });
  }, true);

  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    record('promise', r && (r.message || r), { stack: r && r.stack });
  });

  window.ZxtErrorLog = {
    list: read,
    last: function () { var l = read(); return l[l.length - 1] || null; },
    clear: function () { try { localStorage.removeItem(KEY); } catch (_) { } }
  };
})();