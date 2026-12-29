/* 完整备份包（.zxpack）回归测试：node tests/fullpack.test.js
   把 fullpack.js 装进 Node（Node 20+ 自带 Blob / TextEncoder / TextDecoder），
   检查打包 → 解析往返（含二进制附件、中文文件名）、钥匙隐藏、越界/损坏包报错。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'fullpack.js'), 'utf8');
const FullPack = new Function(src + '\nreturn FullPack;')();

let n = 0;
const ok = (cond, msg) => { n++; assert.ok(cond, msg); };
const eq = (a, b, msg) => { n++; assert.strictEqual(a, b, msg); };
const throws = async (fn, part, msg) => {
  n++;
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert.ok(err, msg + '（应当抛错）');
  assert.ok(String(err.message || err).indexOf(part) >= 0, msg + '：错误信息里应有「' + part + '」，实际：' + (err && err.message));
};

(async () => {
  /* 1. 魔数识别 */
  eq(FullPack.MAGIC, 'ZXTPACK1');
  eq(FullPack.FORMAT, 'zxt-fullpack');
  ok(!FullPack.isPack('ZXTPACK1xxxxxxxx'), '字符串不算备份包');
  ok(!FullPack.isPack(new Uint8Array([1, 2, 3])), '太短不算备份包');
  ok(!FullPack.isPack(new Uint8Array(16)), '全 0 不算备份包');
  ok(!FullPack.isPack(null), 'null 不算备份包');
  const magicOnly = new Uint8Array(16);
  magicOnly.set(new TextEncoder().encode('ZXTPACK1'), 0);
  ok(FullPack.isPack(magicOnly), '只要有魔数就认（长度够 12）');

  /* 2. 备份状态：隐藏 API Key / 声音 / CalDAV 密码，不改原对象 */
  const original = {
    version: 5,
    events: [{ id: 'e1', title: '组会' }],
    tasks: [{ id: 't1', title: '交作业' }, { id: 't2', title: '复习' }],
    notes: [{ id: 'n1', title: '买笔' }],
    habits: [{ id: 'h1', name: '跑步' }],
    money: [{ id: 'm1', amount: 12.5 }],
    countdowns: [{ id: 'c1', title: '考试' }],
    providers: [{ id: 'p1', name: '豆包', keys: ['secret-1'], key: 'secret-2' }, { id: 'p2', name: '星火' }],
    settings: { theme: 'dark', voice: 'zh-CN-Xiaoxiao', caldav: { url: 'https://cal.example', user: 'u', pass: 'cal-secret' } }
  };
  const clean = FullPack.backupState(original);
  eq(clean.providers[0].keys, undefined, '备份里去掉 keys');
  eq(clean.providers[0].key, undefined, '备份里去掉 key');
  eq(clean.providers[0].__keysHidden, true, '标记钥匙已隐藏');
  eq(clean.providers[1].__keysHidden, true, '没有钥匙的也标记');
  eq(clean.settings.voice, undefined, '备份里去掉声音');
  eq(clean.settings.caldav.pass, undefined, '备份里去掉 CalDAV 密码');
  eq(clean.settings.caldav.user, 'u', 'CalDAV 用户名保留');
  eq(clean.settings.theme, 'dark', '其它设置保留');
  eq(original.providers[0].keys.length, 1, '不修改原对象');
  eq(original.settings.caldav.pass, 'cal-secret', '不改原 CalDAV 密码');

  /* 3. countsOf */
  const cnt = FullPack.countsOf(original);
  eq(cnt.events, 1); eq(cnt.tasks, 2); eq(cnt.notes, 1); eq(cnt.habits, 1); eq(cnt.money, 1); eq(cnt.countdowns, 1);
  eq(FullPack.countsOf({}).tasks, 0, '缺字段按 0 算');

  /* 4. 打包 → 解析往返：中文文件名 + 二进制字节 + 空附件 */
  const bin = new Uint8Array([0, 1, 2, 250, 255, 128, 64, 13, 10, 0]);
  const big = new Uint8Array(64 * 1024);
  for (let i = 0; i < big.length; i++) big[i] = i % 251;
  const files = [
    { id: 'a1', name: '实验报告.txt', size: 5, type: 'text/plain', at: 1700000000001, blob: new Blob(['hello'], { type: 'text/plain' }) },
    { id: 'a2', name: '数据.bin', size: bin.length, type: 'application/octet-stream', at: 1700000000002, blob: new Blob([bin]) },
    { id: 'a3', name: '大文件.dat', size: big.length, type: '', at: 1700000000003, blob: new Blob([big]) }
  ];
  const blob = await FullPack.build(original, files);
  eq(blob instanceof Blob, true, 'build 返回 Blob');
  const u8 = new Uint8Array(await blob.arrayBuffer());
  ok(FullPack.isPack(u8), '产物是合法 .zxpack');
  const metaLen = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(8, true);
  const meta = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + metaLen)));
  eq(meta.format, 'zxt-fullpack');
  eq(meta.version, 1);
  eq(meta.state.__meta.app, 'zhixingtai');
  eq(meta.state.__meta.kind, 'fullpack');
  eq(meta.state.__meta.attachments, 3);
  eq(meta.state.__meta.attachmentBytes, 5 + bin.length + big.length);
  eq(meta.state.__meta.counts.tasks, 2);
  eq(meta.files.length, 3);
  eq(meta.files[0].offset, 0);
  eq(meta.files[1].offset, 5);
  eq(meta.files[2].offset, 5 + bin.length);
  eq(u8.length, 12 + metaLen + 5 + bin.length + big.length, '总长度 = 头 + 清单 + 附件字节');
  ok(meta.state.providers && meta.state.providers[0].keys === undefined, '包里的 state 同样不含钥匙');

  const parsed = await FullPack.parse(u8.buffer);
  eq(parsed.files.length, 3, '解析出 3 个附件');
  eq(parsed.state.tasks.length, 2, '状态恢复');
  eq(parsed.files[0].id, 'a1'); eq(parsed.files[0].name, '实验报告.txt'); eq(parsed.files[0].type, 'text/plain'); eq(parsed.files[0].at, 1700000000001);
  eq(await parsed.files[0].blob.text(), 'hello', '文本附件内容一致');
  const binBack = new Uint8Array(await parsed.files[1].blob.arrayBuffer());
  eq(binBack.length, bin.length); eq(Array.from(binBack).join(','), Array.from(bin).join(','), '二进制附件逐字节一致');
  const bigBack = new Uint8Array(await parsed.files[2].blob.arrayBuffer());
  eq(bigBack.length, big.length); eq(bigBack[65535], big[65535], '大附件尾部一致'); eq(bigBack[12345], big[12345], '大附件中部一致');
  eq(parsed.files[2].type, '', '空 MIME 原样保留');
eq(parsed.files[2].blob.type, 'application/octet-stream', '空 MIME 的 Blob 回退为八位字节流');

  /* 5. 没有附件 / 过滤无效附件记录 */
  const bare = await FullPack.build(original, [null, { id: '', blob: new Blob(['x']) }, { id: 'no-blob' }]);
  const bareU8 = new Uint8Array(await bare.arrayBuffer());
  const bareParsed = await FullPack.parse(bareU8);
  eq(bareParsed.files.length, 0, '无效附件被过滤');
  eq(bareParsed.meta.state.__meta.attachments, 0);
  eq(bareParsed.state.events.length, 1);

  /* 6. Uint8Array 子视图（byteOffset 非 0）也能解析 */
  const padded = new Uint8Array(u8.length + 7);
  padded.set(u8, 7);
  const view = padded.subarray(7);
  ok(FullPack.isPack(view), '子视图识别魔数');
  const parsedView = await FullPack.parse(view);
  eq(parsedView.files.length, 3, '子视图解析成功');

  /* 7. 损坏与非法包 */
  await throws(() => FullPack.parse(new Uint8Array(20)), '不是知行台的完整备份包', '短包');
  const truncated = u8.slice(0, 12 + 5);
  await throws(() => FullPack.parse(truncated), '头信息不完整', '清单被截断');
  const badJson = u8.slice();
  badJson[12] = 0x7b ^ 0xff; badJson[13] = 0x00; // 破坏 JSON 起始
  await throws(() => FullPack.parse(badJson), '清单读不出来', '清单不是合法 JSON');
  const cutFile = u8.slice(0, u8.length - 10);
  await throws(() => FullPack.parse(cutFile), '附件数据不完整', '附件字节被截断');
  const wrongFormat = u8.slice();
  const m2 = JSON.parse(new TextDecoder().decode(wrongFormat.subarray(12, 12 + metaLen)));
  m2.format = 'something-else';
  const m2Bytes = new TextEncoder().encode(JSON.stringify(m2));
  const rebuilt = new Uint8Array(12 + m2Bytes.length + 5 + bin.length + big.length);
  rebuilt.set(new TextEncoder().encode('ZXTPACK1'), 0);
  new DataView(rebuilt.buffer).setUint32(8, m2Bytes.length, true);
  rebuilt.set(m2Bytes, 12);
  rebuilt.set(u8.subarray(12 + metaLen), 12 + m2Bytes.length);
  await throws(() => FullPack.parse(rebuilt), '不是知行台的完整备份包', 'format 不对');
  const wrongApp = JSON.parse(JSON.stringify(m2));
  wrongApp.format = 'zxt-fullpack'; wrongApp.state.__meta.app = 'other-app';
  const wBytes = new TextEncoder().encode(JSON.stringify(wrongApp));
  const rebuilt2 = new Uint8Array(12 + wBytes.length + 5 + bin.length + big.length);
  rebuilt2.set(new TextEncoder().encode('ZXTPACK1'), 0);
  new DataView(rebuilt2.buffer).setUint32(8, wBytes.length, true);
  rebuilt2.set(wBytes, 12);
  rebuilt2.set(u8.subarray(12 + metaLen), 12 + wBytes.length);
  await throws(() => FullPack.parse(rebuilt2), '不是知行台的备份', '其它 app 的备份');

  /* 8. v5.91 格式版本兼容边界 */
  eq(FullPack.SUPPORTED_VERSION, 1, '当前支持的格式版本');
  const payload = u8.subarray(12 + metaLen);
  const packMeta = (patch, del) => {
    const mm = JSON.parse(JSON.stringify(m2));
    mm.format = 'zxt-fullpack'; mm.state.__meta.app = 'zhixingtai';
    Object.keys(patch || {}).forEach(k => { mm[k] = patch[k]; });
    (del || []).forEach(k => { delete mm[k]; });
    const mb = new TextEncoder().encode(JSON.stringify(mm));
    const out = new Uint8Array(12 + mb.length + payload.length);
    out.set(new TextEncoder().encode('ZXTPACK1'), 0);
    new DataView(out.buffer).setUint32(8, mb.length, true);
    out.set(mb, 12);
    out.set(payload, 12 + mb.length);
    return out;
  };
  await throws(() => FullPack.parse(packMeta({ version: 2 })), '版本过高', '未来格式版本（v2）被挡住');
  await throws(() => FullPack.parse(packMeta({ version: 99 })), '最多支持 v1', '报错说明当前最高支持版本');
  await throws(() => FullPack.parse(packMeta({ version: 0 })), '版本号无效', 'version=0 无效');
  await throws(() => FullPack.parse(packMeta({ version: 'abc' })), '版本号无效', '非数字 version 无效');
  const noVer = await FullPack.parse(packMeta({}, ['version']));
  eq(noVer.files.length, (m2.files || []).length, '缺 version 字段的旧包按 v1 兼容读取');
  eq(noVer.state.tasks.length, 2, '旧包状态完整读出');
  const strVer = await FullPack.parse(packMeta({ version: '1' }));
  eq(strVer.files.length, (m2.files || []).length, '字符串 "1" 兼容');

  console.log(`完整备份包测试全部通过（${n} 项断言）`);
})().catch(e => { console.error(e); process.exit(1); });