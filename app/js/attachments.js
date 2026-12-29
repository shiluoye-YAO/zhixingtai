/* ============ 任务附件 ============
   文件本体存进这台电脑上浏览器自己的 IndexedDB（跟着 WebView2 的用户目录走），
   任务里只记 meta：id / 名字 / 大小 / 类型 / 存的时间。
   不经过外壳、不上传、不进 state.json（否则每次改任务都要整份重写）。
   ⚠️ 备份（导出 json / 加密导出 / 磁盘快照）只带 meta，不带文件本体。 */
const Attach = (() => {
  const DB_NAME = 'zhixingtai_files_v1';
  const STORE = 'files';
  const MAX_FILE = 20 * 1024 * 1024;      // 单个 20 MB
  const MAX_TOTAL = 300 * 1024 * 1024;    // 总共 300 MB

  const human = (b) => {
    const n = Math.max(0, Number(b) || 0);
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + ' KB';
    return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
  };

  const ext = (name) => {
    const m = /\.([a-z0-9]{1,8})$/i.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  };

  const icon = (name) => ({
    pdf: '📕', doc: '📘', docx: '📘', ppt: '📙', pptx: '📙', xls: '📗', xlsx: '📗', csv: '📗',
    png: '🖼', jpg: '🖼', jpeg: '🖼', gif: '🖼', webp: '🖼', bmp: '🖼',
    zip: '🗜', rar: '🗜', '7z': '🗜', tar: '🗜', gz: '🗜',
    txt: '📄', md: '📄', json: '📄', py: '📄', js: '📄', c: '📄', cpp: '📄', java: '📄',
    mp3: '🎵', wav: '🎵', m4a: '🎵', mp4: '🎬', mov: '🎬', mkv: '🎬'
  })[ext(name)] || '📎';

  /* 选文件前先算一遍：太大会撑爆存储，直接挡在门外 */
  const checkFile = (file, totalBytes) => {
    if (!file) return { ok: false, msg: '没选到文件' };
    if (!file.size) return { ok: false, msg: `「${file.name}」是空文件` };
    if (file.size > MAX_FILE) return { ok: false, msg: `「${file.name}」有 ${human(file.size)}，单个上限 ${human(MAX_FILE)}` };
    if ((Number(totalBytes) || 0) + file.size > MAX_TOTAL) {
      return { ok: false, msg: `再存就超过 ${human(MAX_TOTAL)} 了，先去设置里清理没挂任务的附件` };
    }
    return { ok: true, msg: '' };
  };

  /* 同一个文件拖两次、点两次，按「名字 + 大小 + 修改时间」认成一份 */
  const keyOf = (f) => [String((f && f.name) || ''), Number((f && f.size) || 0), Number((f && f.lastModified) || 0)].join('|');

  const sumSize = (list) => (list || []).reduce((a, x) => a + (Number(x && x.size) || 0), 0);

  const merge = (list, incoming) => {
    const out = (list || []).slice();
    const seen = new Set(out.map(keyOf));
    (incoming || []).forEach(f => {
      if (!f) return;
      const k = keyOf(f);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(f);
    });
    return out;
  };

  const supported = () => typeof indexedDB !== 'undefined';

  let dbp = null;
  const db = () => {
    if (!supported()) return Promise.reject(new Error('这台机器的浏览器存储不可用'));
    if (!dbp) {
      dbp = new Promise((res, rej) => {
        const rq = indexedDB.open(DB_NAME, 1);
        rq.onupgradeneeded = () => {
          const d = rq.result;
          if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
        };
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error || new Error('打不开附件库'));
      });
    }
    return dbp;
  };

  const newId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* 按给定记录整条写入（完整备份包导入时用原 id 写回，任务里的附件引用才对得上） */
  const putRecord = async (src) => {
    if (!src || !src.blob) throw new Error('附件记录不完整');
    const d = await db();
    const rec = {
      id: String(src.id || newId()),
      name: src.name || '未命名',
      size: Number(src.size) || (Number(src.blob.size) || 0),
      type: src.type || '',
      at: Number(src.at) || Date.now(),
      blob: src.blob
    };
    await new Promise((res, rej) => {
      const t = d.transaction(STORE, 'readwrite');
      t.objectStore(STORE).put(rec);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error || new Error('写附件失败'));
    });
    return { id: rec.id, name: rec.name, size: rec.size, type: rec.type, at: rec.at };
  };

  const put = async (file) => {
    const rec = {
      id: newId(),
      name: file.name || '未命名',
      size: file.size || 0,
      type: file.type || '',
      at: Date.now(),
      blob: file
    };
    return putRecord(rec);
  };

  const get = async (id) => {
    const d = await db();
    return new Promise((res, rej) => {
      const rq = d.transaction(STORE, 'readonly').objectStore(STORE).get(id);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => rej(rq.error);
    });
  };

  const del = async (id) => {
    const d = await db();
    await new Promise((res, rej) => {
      const t = d.transaction(STORE, 'readwrite');
      t.objectStore(STORE).delete(id);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  };

  const all = async () => {
    const d = await db();
    return new Promise((res, rej) => {
      const rq = d.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
  };

  const stats = async () => {
    try {
      const list = await all();
      return { count: list.length, bytes: list.reduce((a, x) => a + (Number(x.size) || 0), 0) };
    } catch (_) { return { count: 0, bytes: 0 }; }
  };

  const open = async (id) => {
    const rec = await get(id);
    if (!rec || !rec.blob) throw new Error('文件已经不在了');
    const url = URL.createObjectURL(rec.blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) { } }, 60000);
  };

  const download = async (id) => {
    const rec = await get(id);
    if (!rec || !rec.blob) throw new Error('文件已经不在了');
    const url = URL.createObjectURL(rec.blob);
    const a = document.createElement('a');
    a.href = url; a.download = rec.name || '附件';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) { } }, 30000);
  };

  /* 任务删了、撤销又恢复了、模板套用完 —— 附件可能变成没人认领的孤儿，这里清掉。
   注意：进「回收站」的任务还认这份文件，必须留着，否则从回收站恢复就找不到附件了。 */
  const refsOf = (state) => {
    const active = new Set(), trash = new Set();
    const idsOf = (t) => {
      /* 回收站里放的是 {id, kind, at, data, extra}，任务本体在 data 里 */
      const obj = (t && t.data && typeof t.data === 'object') ? t.data : t;
      return ((obj && obj.attachments) || []).map(a => a && a.id).filter(Boolean);
    };
    ((state && state.tasks) || []).forEach(t => idsOf(t).forEach(id => active.add(id)));
    ((state && state.trash) || []).forEach(t => idsOf(t).forEach(id => trash.add(id)));
    return { active, trash };
  };

  /* 给「附件与空间」用：分清挂在任务上 / 在回收站 / 没人认领 */
  const report = async (state) => {
    const list = await all().catch(() => []);
    const { active, trash } = refsOf(state);
    const out = { count: list.length, bytes: 0, onTasks: 0, onTrash: 0, orphans: 0, orphanBytes: 0 };
    list.forEach(f => {
      const size = Number(f.size) || 0;
      out.bytes += size;
      if (active.has(f.id)) out.onTasks++;
      else if (trash.has(f.id)) out.onTrash++;
      else { out.orphans++; out.orphanBytes += size; }
    });
    return out;
  };

  const sweep = async (state) => {
    const { active, trash } = refsOf(state);
    const list = await all();
    let n = 0, bytes = 0;
    for (const f of list) {
      if (active.has(f.id) || trash.has(f.id)) continue;
      await del(f.id); n++; bytes += Number(f.size) || 0;
    }
    return { n, bytes };
  };

  return { put, putRecord, get, del, all, stats, report, refsOf, open, download, sweep, checkFile, human, icon, ext, keyOf, sumSize, merge, supported, MAX_FILE, MAX_TOTAL };
})();