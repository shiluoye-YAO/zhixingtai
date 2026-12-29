/* ============ 完整备份包（.zxpack）============
   普通导出（json / .zxt）只带附件名和大小；完整备份包把附件原始字节一起塞进一个文件，
   换电脑后直接「导入备份」就能连附件一起恢复。
   格式（小端）：
     8 字节魔数 "ZXTPACK1"
     4 字节 meta 长度 N
     N 字节 UTF-8 JSON（{ format:'zxt-fullpack', version, createdAt, state, files:[{id,name,size,type,at,offset,length}] }）
     接着是各附件原始字节（offset 相对数据区起点） */
const FullPack = (() => {
  const MAGIC = 'ZXTPACK1';
  const FORMAT = 'zxt-fullpack';
  const SUPPORTED_VERSION = 1; /* 当前程序能读的最高格式版本；将来格式升级靠它挡住旧程序导入新包 */
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const isPack = (input) => {
    let u8;
    if (input instanceof Uint8Array) u8 = input;
    else if (input instanceof ArrayBuffer) u8 = new Uint8Array(input);
    else return false;
    if (!u8 || u8.length < 12) return false;
    try { return dec.decode(u8.subarray(0, 8)) === MAGIC; } catch (_) { return false; }
  };

  /* 和 data.export 一样：备份可能被转发，不写 API Key / 密码 */
  const backupState = (state) => {
    const clone = JSON.parse(JSON.stringify(state || {}));
    (clone.providers || []).forEach(p => {
      if (!p || typeof p !== 'object') return;
      delete p.keys; delete p.key; p.__keysHidden = true;
    });
    if (clone.settings) delete clone.settings.voice;
    if (clone.settings && clone.settings.caldav) delete clone.settings.caldav.pass;
    return clone;
  };

  const countsOf = (s) => ({
    events: (s.events || []).length,
    tasks: (s.tasks || []).length,
    notes: (s.notes || []).length,
    habits: (s.habits || []).length,
    money: (s.money || []).length,
    countdowns: (s.countdowns || []).length
  });

  const bytesOf = async (blob) => {
    if (blob && typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
    return new Uint8Array(await new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onload = () => resolve(rd.result);
      rd.onerror = () => reject(new Error('附件读取失败'));
      rd.readAsArrayBuffer(blob);
    }));
  };

  /* state + 附件记录（Attach.all() 的结果，带 blob）→ 一个 Blob */
  const build = async (state, files) => {
    const list = (files || []).filter(f => f && f.id && f.blob);
    const stateClone = backupState(state);
    const metas = [];
    const parts = [];
    let offset = 0;
    for (const f of list) {
      const bytes = await bytesOf(f.blob);
      metas.push({
        id: String(f.id), name: f.name || '未命名', size: Number(f.size) || bytes.length,
        type: f.type || '', at: Number(f.at) || Date.now(), offset, length: bytes.length
      });
      parts.push(bytes);
      offset += bytes.length;
    }
    stateClone.__meta = {
      app: 'zhixingtai', schema: stateClone.version || 5, kind: 'fullpack',
      exportedAt: new Date().toISOString(), attachments: metas.length, attachmentBytes: offset,
      counts: countsOf(stateClone)
    };
    const meta = { format: FORMAT, version: 1, createdAt: Date.now(), state: stateClone, files: metas };
    const metaBytes = enc.encode(JSON.stringify(meta));
    const head = new Uint8Array(12);
    head.set(enc.encode(MAGIC), 0);
    new DataView(head.buffer).setUint32(8, metaBytes.length, true);
    return new Blob([head, metaBytes].concat(parts), { type: 'application/octet-stream' });
  };

  /* ArrayBuffer / Uint8Array → { state, files:[{id,name,size,type,at,blob}], meta } */
  const parse = async (input) => {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (!isPack(u8)) throw new Error('这不是知行台的完整备份包（.zxpack）');
    const metaLen = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(8, true);
    if (metaLen <= 0 || 12 + metaLen > u8.length) throw new Error('完整备份包已损坏（头信息不完整）');
    let meta;
    try { meta = JSON.parse(dec.decode(u8.subarray(12, 12 + metaLen))); }
    catch (_) { throw new Error('完整备份包已损坏（清单读不出来）'); }
    if (!meta || meta.format !== FORMAT || !meta.state || typeof meta.state !== 'object') {
      throw new Error('这不是知行台的完整备份包');
    }
    if (meta.state.__meta && meta.state.__meta.app && meta.state.__meta.app !== 'zhixingtai') {
      throw new Error('这不是知行台的备份');
    }
    const ver = meta.version == null ? 1 : Number(meta.version);
    if (!isFinite(ver) || ver < 1) throw new Error('完整备份包版本号无效');
    if (ver > SUPPORTED_VERSION) {
      throw new Error('完整备份包版本过高（v' + ver + '），当前知行台最多支持 v' + SUPPORTED_VERSION + '，请先升级知行台再导入');
    }
    const dataStart = 12 + metaLen;
    const files = [];
    for (const f of (meta.files || [])) {
      if (!f || !f.id) continue;
      const off = Number(f.offset) || 0, len = Number(f.length) || 0;
      if (off < 0 || len < 0 || dataStart + off + len > u8.length) {
        throw new Error('完整备份包里的附件数据不完整：' + (f.name || f.id));
      }
      const bytes = u8.slice(dataStart + off, dataStart + off + len);
      files.push({
        id: String(f.id), name: f.name || '未命名', size: Number(f.size) || len,
        type: f.type || '', at: Number(f.at) || Date.now(),
        blob: new Blob([bytes], { type: f.type || 'application/octet-stream' })
      });
    }
    return { state: meta.state, files, meta };
  };

  return { MAGIC, FORMAT, SUPPORTED_VERSION, isPack, build, parse, backupState, countsOf };
})();
