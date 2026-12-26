/* 知行台 · 本地历史快照（自动，离线保存在本机） */
(function () {
  const KEY = 'zxt_snapshots_v1';
  const KEEP = 7;
  const GAP = 6 * 3600 * 1000; // 6 小时内不重复存

  const read = () => {
    try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (_) { return []; }
  };
  const write = (arr) => {
    try { localStorage.setItem(KEY, JSON.stringify(arr)); return true; }
    catch (_) { return false; }
  };

  const counts = (d) => {
    d = d || {};
    return {
      e: (d.events || []).filter(x => !x.auto).length,
      t: (d.tasks || []).length,
      n: (d.notes || []).length,
      m: (d.money || []).length
    };
  };

  const contentScore = (d) => {
    const c = counts(d);
    return c.e + c.t + c.n + c.m;
  };

  const Snapshot = {
    list() { return read().slice().sort((a, b) => b.t - a.t); },

    /* 启动时调用：有内容且距上次超过 6 小时，自动留一份 */
    maybe(quiet) {
      const cur = (typeof DB !== 'undefined' && DB.state) ? DB.state : null;
      if (!cur) return false;
      if (contentScore(cur) < 1) return false;
      const arr = read();
      const last = arr.length ? Math.max.apply(null, arr.map(x => x.t)) : 0;
      if (Date.now() - last < GAP) return false;
      const sig = JSON.stringify({ e: counts(cur), t: counts(cur).t });
      const prev = arr[arr.length - 1];
      let same = false;
      try { same = prev && JSON.stringify(prev.sig) === JSON.stringify(sig) && (Date.now() - prev.t < 3 * 86400000); } catch (_) { }
      if (same) return false;
      return this.saveNow('自动', quiet);
    },

    saveNow(note, quiet) {
      const arr = read();
      const data = JSON.parse(JSON.stringify(DB.state));
      /* 历史快照不落 API Key：只保留模型配置本身，恢复时从当前模型配置按 id / 地址取回 */
      (data.providers || []).forEach(p => {
        p.keys = '';
        p.keyIdx = 0;
        p.__keysStripped = true;
      });
      /* 讯飞听写凭证同样不进快照 */
      if (data.settings) delete data.settings.voice;
      const snap = {
        id: 's' + Date.now().toString(36),
        t: Date.now(),
        note: note || '手动',
        sig: counts(DB.state),
        data
      };
      arr.push(snap);
      while (arr.length > KEEP) arr.shift();
      const ok = write(arr);
      if (!ok && !quiet && typeof U !== 'undefined') U.toast('本机空间不足，快照没存下，建议先导出备份', 'warn');
      return ok;
    },

    del(id) {
      write(read().filter(x => x.id !== id));
    },

    /* 清理旧版本快照里残留的 API Key：只动快照，不动当前模型配置 */
    scrub() {
      const arr = read();
      let n = 0;
      arr.forEach(s => {
        (s.data && s.data.providers || []).forEach(p => {
          if (p && p.keys) {
            p.keys = '';
            p.keyIdx = 0;
            p.__keysStripped = true;
            n++;
          }
        });
        if (s.data && s.data.settings && s.data.settings.voice) { delete s.data.settings.voice; n++; }
      });
      if (n) write(arr);
      return n;
    },

    restore(id) {
      const s = read().find(x => x.id === id);
      if (!s) return false;
      /* 恢复前先把当前状态也留一份，防止误操作 */
      this.saveNow('恢复前', true);
      const data = JSON.parse(JSON.stringify(s.data));
      /* 快照里的 Key 是空的：按 id 或接口地址从当前模型配置取回；旧快照里有 Key 的则保留 */
      const live = (DB.state.providers || []).slice();
      (data.providers || []).forEach(p => {
        const cur = live.find(x => (p.id && x.id === p.id) || (x.baseUrl === p.baseUrl && x.model === p.model));
        if (cur && cur.keys) {
          p.keys = cur.keys;
          p.keyIdx = cur.keyIdx || 0;
        }
        delete p.__keysStripped;
      });
      try {
        DB.replace(data);
      } catch (_) {
        localStorage.setItem('zhixingtai_state_v1', JSON.stringify(data));
        location.reload();
        return true;
      }
      if (typeof Engine !== 'undefined') { try { Engine.replan({ quiet: true }); } catch (_) { } }
      return true;
    },

    when(t) {
      const d = new Date(t);
      const now = new Date();
      const sameDay = d.toDateString() === now.toDateString();
      const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      if (sameDay) return '今天 ' + hm;
      const y = new Date(now.getTime() - 86400000);
      if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
      return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
    },

    open() {
      const arr = this.list();
      const rows = arr.map(s => {
        const c = s.sig || counts(s.data);
        return `<div class="snap-row">
          <div class="snap-main">
            <b>${this.when(s.t)}</b>
            <span>${c.e} 条日程 · ${c.t} 个任务 · ${c.n} 条事记 · ${c.m} 笔账${s.note && s.note !== '自动' ? ' · ' + s.note : ''}</span>
          </div>
          <button class="btn btn-sm" data-act="snap.restore" data-id="${s.id}">恢复</button>
          <button class="btn btn-sm btn-ghost-x" data-act="snap.del" data-id="${s.id}" title="删除这份">×</button>
        </div>`;
      }).join('');

      U.modal({
        title: '历史快照',
        wide: true,
        body: `<p class="set-desc" style="margin-top:0">自动保存在本机，最多留 7 份。误删、改乱了一键回到之前的版本。</p>`
          + (arr.length ? `<div class="snap-list">${rows}</div>` : `<p class="empty-line">还没有快照。用一会儿就会自动生成，也可以现在手动存一份。</p>`),
        footer: `<button class="btn" data-act="snap.now">现在存一份</button><button class="btn btn-primary" data-modal-close>关闭</button>`
      });
    }
  };

  window.Snapshot = Snapshot;
})();