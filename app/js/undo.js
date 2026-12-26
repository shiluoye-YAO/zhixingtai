/* ============ 全局撤销：Ctrl+Z 退回上一步 ============ */
const Undo = (() => {
  const MAX = 30;
  const stack = [];
  let prev = DB.snapshot();
  let lastAt = 0;
  let busy = false;

  DB.onChange(() => {
    if (busy) return;
    const cur = DB.snapshot();
    if (prev !== null && prev !== cur) {
      const now = Date.now();
      /* 连着一串改动算一步（比如一次重排会连着提交好几次） */
      if (now - lastAt > 700) {
        stack.push(prev);
        if (stack.length > MAX) stack.shift();
      }
      lastAt = now;
    }
    prev = cur;
  });

  const undo = () => {
    if (!stack.length) { U.toast('已经退到最早那一步了'); return false; }
    const snap = stack.pop();
    busy = true;
    const ok = DB.restore(snap);
    prev = DB.snapshot();
    busy = false;
    if (ok) {
      try { if (typeof App !== 'undefined') App.render(); } catch (_) { }
      U.toast('撤回了一步', 'ok');
    }
    return ok;
  };

  const size = () => stack.length;

  document.addEventListener('keydown', e => {
    const t = e.target || {};
    const tag = (t.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || t.isContentEditable) return;   /* 输入框里让系统自己撤销 */
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      undo();
    }
  });

  return { undo, size };
})();