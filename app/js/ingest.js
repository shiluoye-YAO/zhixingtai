/* ============ 投喂：把文件 / 图片 / 视频丢进来，自动变成日程和任务 ============ */
const Ingest = (() => {
  const MAX_FILES = 6;
const FOLDER_MAX = 18;
const READABLE_RE = /\.(txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|log|srt|vtt|ics|eml|msg|mhtml?|mht|epub|ofd|xmind|rtf|docx?|docm|xlsx?|xlsb|xlsm|pptx?|pptm|odt|ods|odp|ott|ots|otp|pdf|pages|numbers|key|zip|rar|7z|tar|gz|tgz|bz2|xz|png|jpe?g|jfif|webp|avif|svg|bmp|gif|heic|heif|tif|tiff|mp4|mov|m4v|webm|avi|mkv|mp3|wav|m4a|m4b|aac|flac|ogg|opus|wma|wps|et|dps)$/i;
  const MAX_TEXT = 14000;   // 单个文件最多送进模型多少字
  const CHUNK = 5200;       // 长文分块，每块多大
  const MAX_CHUNKS = 3;     // 最多读几块，控制免费额度消耗

  const KIND_NAME = { event: '日程', task: '任务', note: '事项', constraint: '固定' };
  const $ = (s, r) => U.$(s, r);

  /* ---------------- 文件 → 字节 / 图片 ---------------- */
  const fileBytes = f => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result));
    r.onerror = () => rej(new Error('读不出来'));
    r.readAsArrayBuffer(f);
  });

  const extOf = name => {
    const m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  };

  /* ---------------- zip 解析（docx / xlsx / pptx 都是 zip） ---------------- */
  const inflateRaw = async (u8) => {
    if (typeof DecompressionStream === 'undefined') throw new Error('内核不支持解压');
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };

  const unzip = async (buf) => {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是标准的 zip / Office 文件');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder('utf-8');
    const files = {};
    for (let i = 0; i < count; i++) {
      if (off + 46 > buf.length || dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const cmtLen = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = dec.decode(buf.subarray(off + 46, off + 46 + nameLen));
      if (lho + 30 <= buf.length) {
        const lNameLen = dv.getUint16(lho + 26, true);
        const lExtraLen = dv.getUint16(lho + 28, true);
        const start = lho + 30 + lNameLen + lExtraLen;
        files[name] = { method, data: buf.subarray(start, Math.min(buf.length, start + csize)) };
      }
      off += 46 + nameLen + extraLen + cmtLen;
    }
    const text = async (name) => {
      const f = files[name];
      if (!f) return '';
      const bytes = f.method === 0 ? f.data : await inflateRaw(f.data);
      return new TextDecoder('utf-8').decode(bytes);
    };
    const bytes = async (name) => {
      const f = files[name];
      if (!f) return null;
      return f.method === 0 ? f.data : await inflateRaw(f.data);
    };
    return { names: Object.keys(files), text, bytes };
  };

  const unesc = s => String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (a, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&');

  /* 把一段 XML 变成可读文本：段落/行/单元格转成换行和制表符 */
  const xmlToText = (xml) => {
    let s = String(xml || '');
    s = s.replace(/<\/w:p>/g, '\n').replace(/<w:br[^>]*\/>/g, '\n').replace(/<w:tab[^>]*\/>/g, '\t');
    s = s.replace(/<\/w:tc>/g, '\t').replace(/<\/w:tr>/g, '\n');
    s = s.replace(/<\/a:p>/g, '\n').replace(/<a:br[^>]*\/>/g, '\n');
    s = s.replace(/<\/text:p>/g, '\n').replace(/<\/table:table-row>/g, '\n').replace(/<\/table:table-cell>/g, '\t');
    /* 网页 / epub 的常见块级标签也当换行，别把标题和正文粘成一段 */
    s = s.replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, '\n');
    s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '• ');
    s = s.replace(/<[^>]+>/g, '');
    s = unesc(s);
    s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    return s.trim();
  };

  const fromDocx = async (buf) => {
    const z = await unzip(buf);
    let out = await z.text('word/document.xml');
    if (!out && z.names.some(n => /word\/document\d*\.xml$/.test(n))) {
      out = await z.text(z.names.find(n => /word\/document\d*\.xml$/.test(n)));
    }
    let text = xmlToText(out);
    /* 老师常把要求写在批注里，正文看不到；批注单独标出来交给模型 */
    const cm = await z.text('word/comments.xml');
    const ct = cm ? xmlToText(cm) : '';
    if (ct) text += '\n【批注】\n' + ct;
    /* 脚注/尾注里偶尔会写“按这个格式”“截止周五”，正文引用处只有一个小数字 */
    for (const [f, label] of [['word/footnotes.xml', '脚注'], ['word/endnotes.xml', '尾注']]) {
      const xml = await z.text(f);
      if (!xml) continue;
      const t = xmlToText(xml);
      if (t) text += `\n【${label}】\n${t}`;
    }
    return text;
  };

  const fromPptx = async (buf) => {
    const z = await unzip(buf);
    const slides = z.names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));
    /* 老师常把作业要求写在演讲者备注里，正文字数很少时更不能漏 */
    const notes = z.names.filter(n => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));
    const parts = [];
    const noteDone = new Set();
    for (let i = 0; i < slides.length && i < 40; i++) {
      const num = Number(slides[i].replace(/\D/g, '')) || (i + 1);
      const t = xmlToText(await z.text(slides[i]));
      if (t) parts.push(`【第 ${num} 页】\n${t}`);
      /* 备注页编号不一定和幻灯片编号一致，先按 slideN.xml.rels 找它真正挂在哪一页 */
      let notePath = '';
      const rel = await z.text(`ppt/slides/_rels/slide${num}.xml.rels`);
      if (rel) {
        const m = /Target="([^"]*notesSlide\d+\.xml)"/i.exec(rel);
        if (m) notePath = 'ppt/' + m[1].replace(/^\.\.\//, '');
      }
      if ((!notePath || !z.names.includes(notePath)) && notes[i]) notePath = notes[i];
      if (notePath && !noteDone.has(notePath)) {
        const nt = xmlToText(await z.text(notePath));
        noteDone.add(notePath);
        if (nt) parts.push(`【第 ${num} 页备注】\n${nt}`);
      }
    }
    /* 没挂到任何一页的备注也别丢，单独列出来 */
    for (let i = 0; i < notes.length; i++) {
      if (noteDone.has(notes[i])) continue;
      const nt = xmlToText(await z.text(notes[i]));
      if (nt) parts.push(`【备注 ${i + 1}】\n${nt}`);
    }
    /* PPT 的审阅批注：老师可能在某一页上留“这里要改”“补数据” */
    const cfs = z.names.filter(n => /^ppt\/comments\/comment\d+\.xml$/.test(n)).slice(0, 12);
    const cts = [];
    for (const n of cfs) {
      const t = xmlToText(await z.text(n));
      if (t) cts.push(t);
    }
    if (cts.length) parts.push('【PPT 批注】\n' + cts.join('\n'));
    return parts.join('\n');
  };

  /* LibreOffice / OpenDocument：本质也是 zip，正文在 content.xml；
     xmlToText 已经会把 text:p、表格行和单元格转成换行/制表符。 */
  const fromOdf = async (buf) => {
    const z = await unzip(buf);
    const xml = await z.text('content.xml');
    return xmlToText(xml);
  };

  /* 有些 Word / PPT 是「图片版」：正文只有几行字，内容全在 word/media 或 ppt/media 里。
     文字太少时把内嵌图片取出来交给视觉模型，而不是当空文件丢掉。 */
  const ooxmlMedia = async (buf, root) => {
    const z = await unzip(buf);
    const names = z.names.filter(n => new RegExp('^' + root + '\\/media\\/[^/]+\\.(png|jpe?g|webp|bmp|gif)$', 'i').test(n)).slice(0, 6);
    const out = [];
    for (const n of names) {
      try {
        const b = await z.bytes(n);
        if (!b || !b.length || b.length > 4 * 1024 * 1024) continue;
        const ext = (n.match(/\.([a-z0-9]+)$/i) || [])[1].toLowerCase();
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'bmp' ? 'image/bmp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
        let bin = '';
        for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
        out.push('data:' + mime + ';base64,' + btoa(bin));
      } catch (_) { }
    }
    return out;
  };

  /* OpenDocument 里的图片放在 Pictures/；文字很少时同样把图交给视觉模型 */
  const odfMedia = async (buf) => {
    const z = await unzip(buf);
    const names = z.names.filter(n => /^Pictures\/[^/]+\.(png|jpe?g|webp|bmp|gif)$/i.test(n)).slice(0, 6);
    const out = [];
    for (const n of names) {
      try {
        const b = await z.bytes(n);
        if (!b || !b.length || b.length > 4 * 1024 * 1024) continue;
        const ext = (n.match(/\.([a-z0-9]+)$/i) || [])[1].toLowerCase();
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'bmp' ? 'image/bmp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
        let bin = '';
        for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
        out.push('data:' + mime + ';base64,' + btoa(bin));
      } catch (_) { }
    }
    return out;
  };

  /* XMind 思维导图：新版是 content.json，老版是 content.xml。
   把中心主题和各级子主题按缩进读出来，复习时能一眼看到层级。 */
  const fromXmind = async (buf) => {
    const z = await unzip(buf);
    const js = await z.text('content.json');
    if (js) {
      try {
        const arr = JSON.parse(js);
        const out = [];
        const walk = (n, d) => {
          if (!n || d > 8) return;
          if (n.title) out.push('  '.repeat(d) + String(n.title).trim());
          const ch = n.children || {};
          ['attached', 'detached', 'summary', 'callout'].forEach(k => {
            (Array.isArray(ch[k]) ? ch[k] : []).forEach(x => walk(x, d + 1));
          });
        };
        (Array.isArray(arr) ? arr : []).forEach(s => {
          if (s && s.title) out.push('【' + String(s.title).trim() + '】');
          if (s) walk(s.rootTopic, 1);
        });
        if (out.length) return out.join('\n');
      } catch (_) { }
    }
    const xml = await z.text('content.xml');
    return xml ? xmlToText(xml) : '';
  };

  /* OFD 是国内常见的版式文档（电子发票、通知、证明）：本质是 zip + XML，
   把 Pages 里的文字按页拼起来；文字很少时再取内嵌图片交给视觉模型。 */
  const fromOfd = async (buf) => {
    const z = await unzip(buf);
    const pages = z.names.filter(n => /(^|\/)Content\.xml$/i.test(n)).sort((a, b) => {
      const na = Number((a.match(/page[_-]?(\d+)/i) || [])[1] || 0);
      const nb = Number((b.match(/page[_-]?(\d+)/i) || [])[1] || 0);
      return na - nb || a.localeCompare(b);
    });
    const parts = [];
    for (const n of pages.slice(0, 40)) {
      try {
        const t = xmlToText(await z.text(n));
        if (t && t.trim()) parts.push(t.trim());
      } catch (_) { }
    }
    return parts.join('\n\n');
  };

  const ofdMedia = async (buf) => {
    const z = await unzip(buf);
    const names = z.names
      .filter(n => /\.(png|jpe?g|webp|bmp|gif)$/i.test(n) && !/thumb|preview/i.test(n))
      .slice(0, 6);
    const out = [];
    for (const n of names) {
      try {
        const b = await z.bytes(n);
        if (!b || !b.length || b.length > 4 * 1024 * 1024) continue;
        const ext = (n.match(/\.([a-z0-9]+)$/i) || [])[1].toLowerCase();
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'bmp' ? 'image/bmp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
        let bin = '';
        for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
        out.push('data:' + mime + ';base64,' + btoa(bin));
      } catch (_) { }
    }
    return out;
  };

  /* epub 就是 zip：把里面的 xhtml/html 按顺序读成文字 */
  const fromEpub = async (buf) => {
    const z = await unzip(buf);
    const pages = z.names.filter(n => /\.(x?html?|htm)$/i.test(n)).sort();
    const parts = [];
    for (const n of pages) {
      if (parts.length >= 40) break;
      let s = await z.text(n);
      s = s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
      const t = xmlToText(s);
      if (t) parts.push(t);
    }
    return parts.join('\n\n');
  };

  /* RTF 是老版 Word / WordPad 常用的富文本：中文一般写成 \'d6\'d0 这种码页字节 */
  const fromRtf = (buf) => {
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    const cp = (bin.match(/\\ansicpg(\d+)/) || [])[1] || '936';
    const enc = cp === '65001' ? 'utf-8' : (cp === '936' ? 'gbk' : ('windows-' + cp));
    let out = '';
    let codes = [];
    const flush = () => {
      if (!codes.length) return;
      try { out += new TextDecoder(enc).decode(new Uint8Array(codes)); }
      catch (_) { out += String.fromCharCode.apply(null, codes); }
      codes = [];
    };
    for (let i = 0; i < bin.length; i++) {
      if (bin[i] === '\\' && bin[i + 1] === "'" && /^[0-9a-f]{2}$/i.test(bin.substr(i + 2, 2))) {
        codes.push(parseInt(bin.substr(i + 2, 2), 16));
        i += 3;
      } else {
        flush();
        out += bin[i];
      }
    }
    flush();
    let s = out;
    /* 字体表 / 颜色表 / 样式表只是排版信息，别当成正文读进来 */
    const stripGroup = (str, tag) => {
      let cur = str;
      for (let guard = 0; guard < 20; guard++) {
        const idx = cur.indexOf('{\\' + tag);
        if (idx < 0) break;
        let depth = 0, end = -1;
        for (let i = idx; i < cur.length; i++) {
          if (cur[i] === '{') depth++;
          else if (cur[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
        }
        if (end < 0) break;
        cur = cur.slice(0, idx) + cur.slice(end + 1);
      }
      return cur;
    };
    ['fonttbl', 'colortbl', 'stylesheet', 'info', '*'].forEach(t => { s = stripGroup(s, t); });
    s = s.replace(/\\u(-?\d+)\??/g, (a, n) => {
        let c = Number(n);
        if (c < 0) c += 65536;
        return String.fromCharCode(c);
      })
      .replace(/\\par[d]?/gi, '\n')
      .replace(/\\line/gi, '\n')
      .replace(/\\tab/gi, '\t')
      .replace(/\\[a-z]+(-?\d+)? ?/gi, '')
      .replace(/[{}]/g, '')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n');
    return s.trim();
  };

  /* .eml 邮件：把信头、正文和 HTML 正文读出来；附件不展开，避免把 base64 当正文 */
  const decodeBytes = (bytes, charset) => {
    let enc = String(charset || 'utf-8').toLowerCase().replace(/^["']|["']$/g, '');
    if (/^(gb2312|gbk|gb18030|cp936)$/.test(enc)) enc = 'gbk';
    if (/^utf-?8$/.test(enc)) enc = 'utf-8';
    try { return new TextDecoder(enc).decode(bytes); }
    catch (_) { return new TextDecoder('utf-8').decode(bytes); }
  };
  const b64Bytes = (s) => {
    const clean = String(s || '').replace(/[^A-Za-z0-9+/=]/g, '');
    if (!clean) return new Uint8Array(0);
    let bin = '';
    try { bin = atob(clean); } catch (_) { return new Uint8Array(0); }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const qpBytes = (s) => {
    const src = String(s || '').replace(/=\r?\n/g, '');
    const out = [];
    for (let i = 0; i < src.length; i++) {
      if (src[i] === '=' && /^[0-9a-f]{2}$/i.test(src.substr(i + 1, 2))) {
        out.push(parseInt(src.substr(i + 1, 2), 16)); i += 2;
      } else out.push(src.charCodeAt(i) & 255);
    }
    return new Uint8Array(out);
  };
  const emlWord = (s) => String(s || '').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (all, cs, enc, data) => {
    try {
      const bytes = enc.toLowerCase() === 'b' ? b64Bytes(data) : qpBytes(data.replace(/_/g, ' '));
      return decodeBytes(bytes, cs);
    } catch (_) { return all; }
  });
  const emlSplit = (raw) => {
    const m = String(raw || '').match(/\r?\n\r?\n/);
    if (!m) return { head: String(raw || ''), body: '' };
    const i = m.index;
    return { head: raw.slice(0, i), body: raw.slice(i + m[0].length) };
  };
  const emlHeaders = (head) => {
    const h = {};
    String(head || '').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach(line => {
      const i = line.indexOf(':');
      if (i <= 0) return;
      const k = line.slice(0, i).trim().toLowerCase();
      h[k] = emlWord(line.slice(i + 1).trim());
    });
    return h;
  };
  const emlBody = (body, h) => {
    const enc = String(h['content-transfer-encoding'] || '').toLowerCase();
    const ct = String(h['content-type'] || 'text/plain');
    const cs = ((ct.match(/charset\s*=\s*"?([^";\s]+)/i) || [])[1]) || 'utf-8';
    let s = body;
    if (enc === 'base64') s = decodeBytes(b64Bytes(body), cs);
    else if (enc === 'quoted-printable') s = decodeBytes(qpBytes(body), cs);
    return /text\/html/i.test(ct) ? xmlToText(s) : s;
  };
  const fromEmlInner = (raw, depth) => {
    if (depth > 4) return '';
    const { head, body } = emlSplit(raw);
    const h = emlHeaders(head);
    const ct = String(h['content-type'] || 'text/plain');
    if (/multipart\//i.test(ct)) {
      const boundary = (ct.match(/boundary\s*=\s*"?([^";]+)"?/i) || [])[1];
      if (!boundary) return emlBody(body, h);
      const plain = [], html = [];
      body.split('--' + boundary).forEach(chunk => {
        if (!chunk || /^--/.test(chunk)) return;
        const part = chunk.replace(/^\r?\n/, '');
        const ph = emlHeaders(emlSplit(part).head);
        const pct = String(ph['content-type'] || '');
        const pcd = String(ph['content-disposition'] || '');
        const calPart = /text\/calendar/i.test(pct) || /filename\s*=\s*"?[^";]*\.ics/i.test(pcd);
        if (/attachment/i.test(pcd) && !calPart) return;
        const t = fromEmlInner(part, depth + 1).trim();
        if (!t) return;
        if (/text\/html/i.test(ph['content-type'] || '')) html.push(t);
        else plain.push(t);
      });
      return plain.length ? plain.join('\n') : html.join('\n');
    }
    const calSelf = /text\/calendar|application\/(?:ics|calendar)/i.test(ct) || /filename\s*=\s*"?[^";]*\.ics/i.test(h['content-disposition'] || '');
    if (/attachment/i.test(h['content-disposition'] || '') && !calSelf) return '';
    if (!/^text\//i.test(ct) && !/message\/rfc822/i.test(ct) && !calSelf) return '';
    if (/message\/rfc822/i.test(ct)) return fromEmlInner(body, depth + 1);
    return emlBody(body, h);
  };
  const emlRaw = (buf) => {
    let raw = decodeBytes(buf, 'utf-8');
    if ((raw.match(/\uFFFD/g) || []).length > 3) raw = decodeBytes(buf, 'gbk');
    return raw;
  };
  /* 邮件附件：只取真正的 attachment，正文和内嵌图片不重复读；日历附件由正文那条路处理 */
  const emlAttachments = (raw) => {
    const out = [];
    const walk = (partRaw, depth) => {
      if (depth > 5 || out.length >= 8) return;
      const { head, body } = emlSplit(partRaw);
      const h = emlHeaders(head);
      const ct = String(h['content-type'] || 'text/plain');
      if (/multipart\//i.test(ct)) {
        const boundary = (ct.match(/boundary\s*=\s*"?([^";]+)"?/i) || [])[1];
        if (!boundary) return;
        body.split('--' + boundary).forEach(chunk => {
          if (!chunk || /^--/.test(chunk)) return;
          walk(chunk.replace(/^\r?\n/, ''), depth + 1);
        });
        return;
      }
      const cd = String(h['content-disposition'] || '');
      if (!/attachment/i.test(cd)) return;
      let m = cd.match(/filename\s*=\s*"([^"]+)"/i) || cd.match(/filename\s*=\s*([^;]+)/i);
      let name = m ? m[1].trim() : '';
      if (!name) {
        m = ct.match(/name\s*=\s*"([^"]+)"/i) || ct.match(/name\s*=\s*([^;]+)/i);
        name = m ? m[1].trim() : '';
      }
      name = name.replace(/^.*[\\/]/, '').replace(/^["']|["']$/g, '').trim();
      if (!name || !READABLE_RE.test(name) || /\.ics$/i.test(name)) return;
      const enc = String(h['content-transfer-encoding'] || '').toLowerCase();
      let data;
      if (enc === 'base64') data = b64Bytes(body);
      else if (enc === 'quoted-printable') data = qpBytes(body);
      else data = new TextEncoder().encode(body);
      if (data && data.length && data.length <= 24 * 1048576) out.push({ name, data });
    };
    walk(raw, 0);
    return out.slice(0, 4);
  };
  const fromEml = (buf) => {
    const raw = emlRaw(buf);
    const { head } = emlSplit(raw);
    const h = emlHeaders(head);
    let body = fromEmlInner(raw, 0).trim();
    /* 会议邀请的正文里常带 text/calendar；直接读原始 ICS 模型容易看漏，
       先摊成“日期 时间 标题”，再和邮件正文一起交给模型。 */
    const cals = body.match(/BEGIN:VCALENDAR[\s\S]*?END:VCALENDAR/g) || [];
    if (cals.length) {
      const lines = cals.map(x => { try { return icsToText(x); } catch (_) { return ''; } }).filter(Boolean).join('\n');
      cals.forEach(x => { body = body.replace(x, ''); });
      body = body.trim();
      if (lines) body += (body ? '\n\n' : '') + '日历邀请：\n' + lines;
    }
    const meta = [
      h.subject ? '主题：' + h.subject : '',
      h.from ? '发件人：' + h.from : '',
      h.date ? '时间：' + h.date : ''
    ].filter(Boolean).join('\n');
    return (meta ? meta + '\n\n' : '') + body;
  };

  /* Outlook .msg 是复合文档，正文/主题/发件人存在 UTF-16 流里。
     这里按本机文本抽取，能读正文和常见字段；附件里的图片/文档仍建议单独拖进来。 */
  const fromMsg = (buf) => {
    const decs = ['utf-16le', 'utf-8', 'gbk'];
    let best = '', bestScore = -1;
    decs.forEach(enc => {
      let s = '';
      try { s = new TextDecoder(enc).decode(buf); } catch (_) { return; }
      const runs = s.match(/[\u4e00-\u9fa5A-Za-z0-9\u3000-\u303f\uff00-\uffef@._:：，。！？、；;()（）\[\]【】%+\-—/\\]{3,}/g) || [];
      const text = runs.map(x => x.trim()).filter(x => x.length >= 3).join('\n');
      const score = (text.match(/[\u4e00-\u9fa5]/g) || []).length * 3
        + (text.match(/[A-Za-z]/g) || []).length;
      if (score > bestScore) { bestScore = score; best = text; }
    });
    return best
      .replace(/__substg1\.0_[0-9A-F]+/gi, '')
      .replace(/\b[0-9A-F]{8,}\b/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .slice(0, 20000)
      .trim();
  };

  const fromXlsx = async (buf) => {
    const z = await unzip(buf);
    const shared = [];
    const ss = await z.text('xl/sharedStrings.xml');
    if (ss) {
      const items = ss.split(/<si[ >]/).slice(1);
      items.forEach(si => {
        const t = (si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map(x => unesc(x.replace(/<[^>]+>/g, ''))).join('');
        shared.push(t);
      });
    }
    const sheets = z.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));
    /* Excel 把日期/时间存成 46000、0.375 这种序列号，单看值猜不出来；读样式表里哪些列是日期、哪些只是时间或时长 */
    const dateStyles = new Set();
    const timeStyles = new Set();
    {
      const sx = await z.text('xl/styles.xml');
      if (sx) {
        const custom = {};
        [...sx.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)]
          .forEach(m => { custom[m[1]] = unesc(m[2]).toLowerCase(); });
        const block = (sx.match(/<cellXfs[\s\S]*?<\/cellXfs>/) || [''])[0];
        let idx = 0;
        block.replace(/<xf\b([^>]*?)\/?>/g, (all, attrs) => {
          const id = (attrs.match(/numFmtId="(\d+)"/) || [])[1];
          const code = id ? (custom[id] || '') : '';
          const n = Number(id);
          /* 去掉格式里的字面量和颜色/条件段，避免 0.00"d"、[Red] 把普通数字误判成日期 */
          const fmt = code.replace(/\[(?![hms]+\])[^\]]*\]/gi, '').replace(/"[^"]*"/g, '');
          const isDateCode = /[yd]/i.test(fmt);
          const isTimeCode = /[hs]/i.test(fmt);
          if (id && ((n >= 14 && n <= 17) || n === 22 || isDateCode)) dateStyles.add(idx);
          else if (id && ((n >= 18 && n <= 21) || (n >= 45 && n <= 47) || isTimeCode)) timeStyles.add(idx);
          idx++;
          return all;
        });
      }
    }
    let date1904 = false;
    {
      const wb = await z.text('xl/workbook.xml');
      if (wb) date1904 = /date1904\s*=\s*"(1|true)"/i.test(wb);
    }
    const excelDate = (n) => {
      if (!Number.isFinite(n) || n <= 0 || n >= 2958466) return String(n);
      const mins = Math.round((n - Math.floor(n)) * 1440);
      const hm = U.pad2(Math.floor(mins / 60)) + ':' + U.pad2(mins % 60);
      if (n < 1) return hm;
      /* Excel 1904 日期系统（Mac 版常见）比 1900 系统少 1462 天，不能一律按 25569 换算 */
      const epochShift = date1904 ? 1462 : 0;
      const d = new Date(Math.round((Math.floor(n) + epochShift - 25569) * 86400000));
      if (isNaN(d)) return String(n);
      const date = `${d.getUTCFullYear()}-${U.pad2(d.getUTCMonth() + 1)}-${U.pad2(d.getUTCDate())}`;
      return mins ? date + ' ' + hm : date;
    };
    const excelTime = (n) => {
      if (!Number.isFinite(n) || n < 0) return String(n);
      const mins = Math.round(n * 1440);
      const hh = Math.floor(mins / 60);
      return (hh < 24 ? U.pad2(hh) : String(hh)) + ':' + U.pad2(mins % 60);
    };
    const colIdx = (ref) => {
      const m = /^([A-Z]+)/.exec(ref || '');
      if (!m) return 0;
      let n = 0;
      for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
      return n - 1;
    };
    const out = [];
    for (let si = 0; si < sheets.length && si < 6; si++) {
      const xml = await z.text(sheets[si]);
      const rows = xml.split(/<row[ >]/).slice(1);
      const lines = [];
      rows.forEach(r => {
        const cells = r.split(/<c[ >]/).slice(1);
        const arr = [];
        cells.forEach(c => {
          const refM = /r="([A-Z]+\d+)"/.exec(c);
          const idx = refM ? colIdx(refM[1]) : arr.length;
          const isStr = /t="s"/.test(c);
          const sM = /\bs="(\d+)"/.exec(c);
          const style = sM ? Number(sM[1]) : -1;
          const vM = /<v>([\s\S]*?)<\/v>/.exec(c);
          const isM = /<t[^>]*>([\s\S]*?)<\/t>/.exec(c);
          let val = '';
          if (isStr && vM) val = shared[Number(vM[1])] || '';
          else if (isM) val = unesc(isM[1]);
          else if (vM) {
            const raw = unesc(vM[1]);
            if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
              const num = Number(raw);
              val = dateStyles.has(style) ? excelDate(num) : timeStyles.has(style) ? excelTime(num) : raw;
            } else {
              val = raw;
            }
          }
          while (arr.length < idx) arr.push('');
          arr[idx] = String(val).trim();
        });
        while (arr.length && !arr[arr.length - 1]) arr.pop();
        if (arr.join('').trim()) lines.push(arr.join('\t'));
      });
      if (lines.length) out.push(`【工作表 ${si + 1}】\n` + lines.join('\n'));
    }
    /* 单元格批注里可能写着“周五前交”“按这个格式”，不能只读可见单元格 */
    const cms = z.names.filter(n => /^xl\/comments\d*\.xml$/.test(n)).slice(0, 6);
    const cparts = [];
    for (const n of cms) {
      const raw = await z.text(n);
      const t = raw ? xmlToText(raw.replace(/<authors[\s\S]*?<\/authors>/g, '')) : '';
      if (t) cparts.push(t);
    }
    if (cparts.length) out.push('【批注】\n' + cparts.join('\n'));
    return out.join('\n\n');
  };

  /* ---------------- PDF（pdf.js，本地离线） ---------------- */
  let pdfReady = null;
  const loadPdf = () => {
    if (pdfReady) return pdfReady;
    pdfReady = new Promise((res, rej) => {
      if (window.pdfjsLib) return res(window.pdfjsLib);
      const s = document.createElement('script');
      s.src = 'vendor/pdf.min.js';
      s.onload = () => {
        try { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; } catch (e) { }
        res(window.pdfjsLib);
      };
      s.onerror = () => rej(new Error('PDF 组件没加载上'));
      document.head.appendChild(s);
    });
    return pdfReady;
  };

  const fromPdf = async (buf) => {
    const lib = await loadPdf();
    const doc = await lib.getDocument({ data: buf, isEvalSupported: false }).promise;
    const total = doc.numPages;
    /* 长文档读开头、结尾，再从中间均匀抽样；短文档全读 */
    const MAX_PDF_PAGES = 30;
    const pageNos = [];
    if (total <= MAX_PDF_PAGES) {
      for (let i = 1; i <= total; i++) pageNos.push(i);
    } else {
      for (let i = 1; i <= 12; i++) pageNos.push(i);
      for (let i = Math.max(13, total - 1); i <= total; i++) pageNos.push(i);
      const slots = MAX_PDF_PAGES - pageNos.length;
      const start = 13, end = total - 2;
      if (slots > 0 && end >= start) {
        for (let k = 0; k < slots; k++) {
          const p = slots === 1 ? start : Math.round(start + (end - start) * k / (slots - 1));
          if (!pageNos.includes(p)) pageNos.push(p);
        }
      }
      pageNos.sort((a, b) => a - b);
      while (pageNos.length > MAX_PDF_PAGES) pageNos.pop();
    }
    const texts = [];
    const anns = [];
    for (const i of pageNos) {
      const page = await doc.getPage(i);
      const c = await page.getTextContent();
      const rows = [];
      (c.items || []).forEach(it => {
        if (!it.str || !it.str.trim()) return;
        const tr = it.transform || [];
        const x = Number(tr[4]) || 0;
        const y = Number(tr[5]) || 0;
        let row = rows.find(r => Math.abs(r.y - y) <= 2);
        if (!row) { row = { y, items: [] }; rows.push(row); }
        row.items.push({ x, w: Number(it.width) || 0, s: it.str });
      });
      const line = rows.sort((a, b) => b.y - a.y).map(r => {
        r.items.sort((a, b) => a.x - b.x);
        let s = '';
        let right = null;
        r.items.forEach((it, i) => {
          if (i) s += (right !== null && it.x - right > 18) ? '\t' : ' ';
          s += it.s;
          right = it.x + it.w;
        });
        return s;
      }).join('\n').trim();
      if (line) texts.push(`【第 ${i} 页】\n${line}`);
      /* PDF 里的批注/便签：老师常把“这里要改”“周五前交”写在批注里 */
      try {
        const list = await page.getAnnotations();
        (list || []).forEach(a => {
          /* pdf.js 新版本把批注正文放在 contentsObj.str 里，旧字段 contents 可能是空的 */
          const s = String((a.contentsObj && a.contentsObj.str) || a.contents || '').trim();
          if (s && s.length <= 500 && !anns.includes(s)) anns.push(s);
        });
      } catch (e) { }
      page.cleanup();
    }
    const bodyText = texts.join('\n\n');
    let joined = bodyText;
    let images = [];
    let scanPages = 0;
    /* 扫描件：几乎没文字就把几页画成图交给模型看；长扫描件均匀抽样，别只看头尾 */
    if (bodyText.replace(/【第 \d+ 页】/g, '').trim().length < 60) {
      let scan = [];
      /* 桌面版有本机 OCR，可以多读几页；纯浏览器只取 6 页交给视觉模型，省时间 */
      const cap = (typeof window.ZXT_DESKTOP !== 'undefined' && DB.state.settings.localOcr !== false) ? 10 : 6;
      if (total <= cap) {
        scan = Array.from({ length: total }, (_, i) => i + 1);
      } else {
        scan = [1, 2];
        const mid = cap - 3;
        for (let k = 0; k < mid; k++) {
          const p = Math.round(3 + (total - 3) * k / Math.max(1, mid - 1));
          if (!scan.includes(p)) scan.push(p);
        }
        if (!scan.includes(total)) scan.push(total);
        scan.sort((a, b) => a - b);
      }
      images = await pdfPageImages(doc, scan);
      scanPages = scan.length;
    }
    if (anns.length) joined += '\n\n【PDF 批注】\n' + anns.slice(0, 20).join('\n');
    return { text: joined, images, pages: doc.numPages, readPages: pageNos.length, sampled: total > MAX_PDF_PAGES, scanPages };
  };

  const pdfPageImages = async (doc, pages) => {
    const out = [];
    const list = Array.isArray(pages) ? pages : Array.from({ length: Math.min(doc.numPages, Number(pages) || 1) }, (_, i) => i + 1);
    for (const i of list) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1.6 });
      const cv = document.createElement('canvas');
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      out.push(cv.toDataURL('image/jpeg', 0.82));
      page.cleanup();
    }
    return out;
  };

  /* ---------------- 图片 / 视频 ---------------- */
  const blobToImage = blob => new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('图片打不开')); };
    img.src = url;
  });

  /* 长图切成几段，字才看得清 */
  const imageDataURLs = async (blob) => {
    const img = await blobToImage(blob);
    const maxW = 1500;
    const scale = Math.min(1, maxW / img.width);
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    if (h <= 1900) {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      return [cv.toDataURL('image/jpeg', 0.86)];
    }
    const slices = Math.min(4, Math.ceil(h / 1500));
    const sh = Math.ceil(h / slices);
    const out = [];
    for (let i = 0; i < slices; i++) {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = Math.min(sh, h - i * sh);
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, i * sh, w, cv.height, 0, 0, w, cv.height);
      out.push(cv.toDataURL('image/jpeg', 0.84));
    }
    return out;
  };

  /* 本机 OCR：桌面版把图片交给外壳，用 Windows 自带中文识别，先把文字抠出来。
     不联网、不花额度；识别失败就返回空字符串，调用方继续走视觉模型。 */
  const cleanOcr = (t) => String(t || '')
    .replace(/([\u4e00-\u9fa5])[ \t]+(?=[\u4e00-\u9fa5])/g, '$1')
    .replace(/[ \t]+([，。；：！？、）】》])/g, '$1')
    .replace(/([（【《])[ \t]+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const localOcr = async (dataUrl) => {
    if (!window.ZXT_DESKTOP || !dataUrl || typeof LLM === 'undefined' || !LLM.proxyBase) return '';
    try {
      const r = await fetch(LLM.proxyBase() + '/ocr', {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: dataUrl
      });
      if (!r.ok) return '';
      const j = await r.json();
      return j && j.ok ? cleanOcr(j.text) : '';
    } catch (_) { return ''; }
  };

  /* 旧版 Office / WPS 交给桌面壳：本机装了 Word/Excel/PPT 或 WPS 就能读，不用先另存 */
  const fileB64 = (file) => new Promise((res, rej) => {
    const rd = new FileReader();
    rd.onload = () => {
      const s = String(rd.result || '');
      res(s.indexOf(',') >= 0 ? s.slice(s.indexOf(',') + 1) : '');
    };
    rd.onerror = () => rej(new Error('读不到这个文件'));
    rd.readAsDataURL(file);
  });

  /* TIFF / 多页扫描件：浏览器不会解 TIFF，交给桌面版的 GDI+ 转成 PNG 页面 */
  const tiffPages = async (file) => {
    if (!window.ZXT_DESKTOP || typeof LLM === 'undefined' || !LLM.proxyBase) {
      throw new Error('TIFF 扫描件需要桌面版才能转成图片；也可以先另存为 JPG/PNG 再丢');
    }
    if (Number(file.size || 0) > 48 * 1024 * 1024) throw new Error('这个 TIFF 超过 48 MB，先压缩或拆页再丢');
    const b64 = await fileB64(file);
    if (!b64) throw new Error('读不到这个 TIFF 文件');
    const r = await fetch(LLM.proxyBase() + '/image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name || '扫描件.tif', data: b64 })
    });
    if (!r.ok) throw new Error('本机图片转换服务没响应');
    const j = await r.json();
    if (!j || !j.ok) throw new Error((j && j.error) || '这个 TIFF 读不了，可能用了不支持的压缩方式');
    const pages = Array.isArray(j.pages) ? j.pages : [];
    if (!pages.length) throw new Error('这个 TIFF 里没有可读的页面');
    return pages;
  };

  const officeText = async (file) => {
    if (!window.ZXT_DESKTOP || typeof LLM === 'undefined' || !LLM.proxyBase) return '';
    const ext = (String(file.name || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (!/^\.(doc|xls|xlsb|ppt|wps|et|dps)$/.test(ext)) return '';
    if (Number(file.size || 0) > 64 * 1024 * 1024) throw new Error('这个文件超过 64 MB，先压缩或另存小一点');
    const b64 = await fileB64(file);
    if (!b64) return '';
    const r = await fetch(LLM.proxyBase() + '/office', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name || ('旧版文件' + ext), ext: ext, data: b64 })
    });
    if (!r.ok) throw new Error('本机 Office 转换服务没响应');
    const j = await r.json();
    if (!j || !j.ok) throw new Error((j && j.error) || '本机 Office 读不了这个文件');
    return String(j.text || '').trim();
  };

  /* rar / 7z / tar 等 zip 之外的压缩包：本机 7-Zip 解开，再把里面能读的文件逐个走同一条解析线 */
  const archiveRead = async (file, onStep, depth) => {
    if (!window.ZXT_DESKTOP || typeof LLM === 'undefined' || !LLM.proxyBase) {
      throw new Error('这种压缩包需要桌面版才能解，zip 可以直接丢');
    }
    if (Number(depth || 0) > 0) throw new Error('压缩包里又套了压缩包，先手动解开一层');
    if (Number(file.size || 0) > 96 * 1024 * 1024) throw new Error('压缩包超过 96 MB，先分卷或只丢需要的部分');
    onStep('解压缩包');
    const b64 = await fileB64(file);
    const r = await fetch(LLM.proxyBase() + '/extract', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name || '压缩包.rar', data: b64 })
    });
    if (!r.ok) throw new Error('本机解压服务没响应');
    const j = await r.json();
    if (!j || !j.ok) throw new Error((j && j.error) || '这个压缩包解不开');
    const parts = [], imgs = [];
    let ok = 0;
    for (const it of (j.files || [])) {
      try {
        const bin = atob(String(it.data || ''));
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const f = new File([arr], it.name || ('文件' + (ok + 1)), { type: '' });
        const o = await readOne(f, onStep, 1);
        if (o.text) parts.push(`【${it.name}】\n${o.text.slice(0, 5000)}`);
        (o.images || []).slice(0, Math.max(0, 8 - imgs.length)).forEach(u => imgs.push(u));
        ok++;
      } catch (e) {
        parts.push(`【${it.name}】读不了：${String(e.message || e).slice(0, 70)}`);
      }
    }
    if (!ok) throw new Error('压缩包里没有能读的文件（支持 Office / PDF / 图片 / 音视频 / 文本）');
    return {
      text: ('这是一个压缩包，按文件整理如下：\n\n' + parts.join('\n\n')).slice(0, MAX_TEXT),
      images: imgs.slice(0, 8),
      note: `压缩包，读了 ${ok} 个文件` + (imgs.length ? `，含 ${imgs.length} 张图` : ''),
      kind: 'doc'
    };
  };

  /* 长截图 / 视频帧会被切成几段；每段都识别，别只读第一段（最多 6 段，和视觉帧数对齐） */
  const ocrMany = async (urls, onStep) => {
    const list = (urls || []).slice(0, 10);
    const parts = [];
    for (let i = 0; i < list.length; i++) {
      if (onStep) onStep(list.length > 1 ? `本机识别 ${i + 1}/${list.length}` : '本机识别文字');
      const t = await localOcr(list[i]);
      if (t) parts.push(t);
    }
    return cleanOcr(parts.join('\n'));
  };

  const seek = (v, t) => new Promise(res => {
    let done = false;
    const fin = () => { if (done) return; done = true; v.removeEventListener('seeked', fin); res(); };
    v.addEventListener('seeked', fin);
    try { v.currentTime = t; } catch (e) { fin(); }
    setTimeout(fin, 1500);
  });

  const videoFrames = async (file, count) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:180px;opacity:.01;pointer-events:none';
    document.body.appendChild(v);
    const cleanup = () => {
      try { v.pause(); } catch (e) { }
      try { v.removeAttribute('src'); v.load(); } catch (e) { }
      v.remove();
      URL.revokeObjectURL(url);
    };
    v.src = url;
    /* 有些机器不 play 一次就不肯解码，先踢一下 */
    try { v.play().catch(() => { }); } catch (e) { }

    const ready = await new Promise(res => {
      let done = false;
      const fin = (r) => { if (done) return; done = true; res(r); };
      v.addEventListener('loadedmetadata', () => fin(true));
      v.addEventListener('loadeddata', () => fin(true));
      v.addEventListener('error', () => fin(false));
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (v.readyState >= 1) { clearInterval(iv); fin(true); return; }
        if (v.error) { clearInterval(iv); fin(false); return; }
        if (Date.now() - t0 > 9000) { clearInterval(iv); fin(v.readyState >= 1); }
      }, 200);
    });

    if (!ready) {
      cleanup();
      throw new Error('这个视频在这台电脑上放不出来（缺解码器或文件损坏）。可以截几张关键画面丢进来，或者把视频里的文字贴给我');
    }

    const dur = Math.max(1, Math.min(v.duration || 30, 7200));
    const n = Math.max(3, Math.min(count || 6, 8));
    const frames = [];
    const times = [];
    const sigs = {};
    const sig = (cv) => {
      const s = document.createElement('canvas'); s.width = 24; s.height = 14;
      s.getContext('2d').drawImage(cv, 0, 0, 24, 14);
      const d = s.getContext('2d').getImageData(0, 0, 24, 14).data;
      let h = '';
      for (let i = 0; i < d.length; i += 4 * 7) h += (d[i] >> 4).toString(16) + ((d[i + 1] >> 4)).toString(16);
      return h;
    };
    for (let i = 0; i < n; i++) {
      const t = dur * (i + 0.5) / n;
      await seek(v, t);
      const cv = document.createElement('canvas');
      const scale = Math.min(1, 1280 / (v.videoWidth || 1280));
      cv.width = Math.round((v.videoWidth || 1280) * scale);
      cv.height = Math.round((v.videoHeight || 720) * scale);
      const g = cv.getContext('2d');
      try { g.drawImage(v, 0, 0, cv.width, cv.height); } catch (e) { continue; }
      const k = sig(cv);
      if (sigs[k]) continue; /* 画面没变的帧不重复送给模型，省额度 */
      sigs[k] = 1;
      frames.push(cv.toDataURL('image/jpeg', 0.8));
      times.push(Math.round(t));
      if (frames.length >= Math.min(n, 6)) break;
    }
    cleanup();
    if (!frames.length) throw new Error('视频能打开，但画面一帧都没抽出来（可能是纯声音/纯黑的视频）。把关键画面截个图丢给我');
    return { frames, dur: v.duration || dur, times };
  };

  /* 帧序号 + 大致时间，交给模型时能对上“第几分钟出现了什么” */
  const frameTimeline = (times) => (times || []).map((s, i) => {
    const mm = Math.floor(s / 60), ss = String(Math.floor(s % 60)).padStart(2, '0');
    return `第${i + 1}帧 ${mm}:${ss}`;
  }).join('、');

  /* ---------------- 单个文件 → 可读内容 ---------------- */
  const TEXTY = /^(txt|md|markdown|tsv|json|ics|html?|log|xml|srt|vtt|yaml|yml|ini|conf)$/;

  /* .ics 日历文件：本地先摊成「日期 + 时间 + 标题」，不靠模型也不会读歪 */
  const icsToText = (raw) => {
    const src = String(raw || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
    const blocks = src.split('BEGIN:VEVENT').slice(1);
    const pad = (n) => String(n).padStart(2, '0');
    const pickAll = (b, k) => {
      const re = new RegExp('^' + k + '[^:\\n]*:(.*)$', 'gm');
      return [...b.matchAll(re)].map(m => m[1].trim());
    };
    const pick = (b, k) => (pickAll(b, k)[0] || '');
    const tzOf = (b, k) => {
      const re = new RegExp('^' + k + '[^:\\n]*;TZID=(?:"([^"]+)"|([^:;\\n]+))', 'mi');
      const m = b.match(re);
      return m ? String(m[1] || m[2] || '').trim() : '';
    };
    const tzOffset = (tz, dt) => {
      try {
        const f = new Intl.DateTimeFormat('en-US', {
          timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const p = {};
        f.formatToParts(dt).forEach(x => { if (x.type !== 'literal') p[x.type] = x.value; });
        const hh = Number(p.hour) === 24 ? 0 : Number(p.hour);
        const asUTC = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), hh, Number(p.minute), Number(p.second));
        return (asUTC - dt.getTime()) / 60000;
      } catch (_) { return null; }
    };
    const toLocal = (v, tz) => {
      if (!v) return null;
      const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{4})?)?$/);
      if (!m) return null;
      const [_, Y, M, D, hh, mm, ss, z] = m;
      if (!hh) return { d: `${Y}-${M}-${D}`, hm: null };
      if (z) {
        const off = z === 'Z' ? 0 : (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5)));
        const dt = new Date(Date.UTC(+Y, +M - 1, +D, +hh, +mm, +(ss || 0)) - off * 60000);
        return { d: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`, hm: `${pad(dt.getHours())}:${pad(dt.getMinutes())}` };
      }
      /* 带 TZID 的日历：按那个时区换算成本机时间，别直接把墙上时间当本地时间 */
      if (tz && tz.toUpperCase() !== 'UTC') {
        const wall = new Date(Date.UTC(+Y, +M - 1, +D, +hh, +mm, +(ss || 0)));
        const off = tzOffset(tz, wall);
        if (off != null) {
          const dt = new Date(wall.getTime() - off * 60000);
          return { d: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`, hm: `${pad(dt.getHours())}:${pad(dt.getMinutes())}` };
        }
      }
      return { d: `${Y}-${M}-${D}`, hm: `${hh}:${mm}` };
    };
    const noon = (ds) => {
      const p = ds.split('-').map(Number);
      return new Date(p[0], p[1] - 1, p[2], 12, 0, 0, 0);
    };
    const iso = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
    const cutoff = U.addDays(U.todayISO(), -30);
    const horizon = U.addDays(U.todayISO(), 180);
    const lines = [];
    /* 手机日历里“只改这一次 / 取消这一次”的例外：先记下每个 UID 被改到哪一天，
       展开原重复规则时跳过那天，避免同一天出现两条。 */
    const overrides = {};
    blocks.forEach(rawb => {
      const b = rawb.replace(/BEGIN:VALARM[\s\S]*?END:VALARM/gi, '');
      const uid = pick(b, 'UID');
      const rid = toLocal(pick(b, 'RECURRENCE-ID'), tzOf(b, 'RECURRENCE-ID') || tzOf(b, 'DTSTART'));
      if (uid && rid) {
        if (!overrides[uid]) overrides[uid] = new Set();
        overrides[uid].add(rid.d);
      }
    });
    blocks.forEach(rawb => {
      /* 提醒子组件里的 DESCRIPTION 不要被当成事项备注 */
      const b = rawb.replace(/BEGIN:VALARM[\s\S]*?END:VALARM/gi, '');
      if (/^STATUS:CANCELLED/im.test(b)) return;
      const st = toLocal(pick(b, 'DTSTART'), tzOf(b, 'DTSTART'));
      if (!st) return;
      const skipDates = pick(b, 'RECURRENCE-ID') ? null : (overrides[pick(b, 'UID')] || null);
      const sum = pick(b, 'SUMMARY') || '日历里的事项';
      const loc = pick(b, 'LOCATION');
      const desc = pick(b, 'DESCRIPTION').replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\s+/g, ' ').trim();
      const en = toLocal(pick(b, 'DTEND'), tzOf(b, 'DTEND'));
      const dRaw = pick(b, 'DURATION');
      let dMin = 0;
      if (dRaw) {
        const dm = dRaw.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
        if (dm) dMin = (+dm[1] || 0) * 1440 + (+dm[2] || 0) * 60 + (+dm[3] || 0) + Math.round((+dm[4] || 0) / 60);
      }
      /* 结束时间可能被 TZID 换算到第二天，不能只拿「时:分」相减 */
      let dur = 0;
      if (st.hm) {
        if (en && en.hm) {
          const d0 = new Date(st.d + 'T00:00:00');
          const d1 = new Date(en.d + 'T00:00:00');
          const days = Math.round((d1 - d0) / 86400000);
          dur = days * 1440 + U.toMin(en.hm) - U.toMin(st.hm);
        } else {
          dur = dMin || 60;
        }
        dur = Math.max(15, dur);
      }
      const endOf = (hm) => st.hm ? U.toTime(U.toMin(hm) + dur) : '';
      const ex = new Set();
      const exTz = tzOf(b, 'EXDATE') || tzOf(b, 'DTSTART');
      pickAll(b, 'EXDATE').forEach(v => v.split(',').forEach(x => {
        const t = toLocal(x.trim(), exTz);
        if (t) ex.add(t.d);
      }));
      const push = (d, hm) => {
        if (d < cutoff || d > horizon) return;
        if (ex.has(d)) return;
        if (skipDates && skipDates.has(d)) return;
        if (seen.has(d + '|' + (hm || ''))) return;
        seen.add(d + '|' + (hm || ''));
        const head = `${d} ${hm ? hm + '-' + endOf(hm) : '全天'}`;
        const extra = desc && d === st.d ? ' 说明:' + desc.slice(0, 180) : '';
        lines.push(`${head} ${sum}${loc ? ' @' + loc : ''}${extra}`);
      };
      const seen = new Set();
      const addRdates = () => {
        const rTz = tzOf(b, 'RDATE') || tzOf(b, 'DTSTART');
        pickAll(b, 'RDATE').forEach(v => v.split(',').forEach(x => {
          const one = x.split('/')[0].trim();
          const t = toLocal(one, rTz);
          if (t) push(t.d, t.hm);
        }));
      };
      const rr = pick(b, 'RRULE');
      if (!rr) { push(st.d, st.hm); addRdates(); return; }
      const P = {};
      rr.split(';').forEach(kv => {
        const i = kv.indexOf('=');
        if (i > 0) P[kv.slice(0, i).trim().toUpperCase()] = kv.slice(i + 1).trim();
      });
      const freq = (P.FREQ || '').toUpperCase();
      const interval = Math.max(1, Number(P.INTERVAL) || 1);
      const count = Number(P.COUNT) || 0;
      const until = toLocal(P.UNTIL || '');
      const byday = (P.BYDAY || '').split(',')
        .map(x => ({ SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 })[x.replace(/[^A-Z]/g, '').slice(-2)])
        .filter(x => x !== undefined);
      let made = 0;
      let stop = false;
      const add = (d, hm) => {
        if (until && d > until.d) { stop = true; return; }
        if (count && made >= count) { stop = true; return; }
        made++;
        push(d, hm);
        if (d > horizon) stop = true;
      };
      if (freq === 'WEEKLY') {
        const anchor = noon(st.d);
        const wkst = (P.WKST || 'MO').replace(/[^A-Z]/g, '').slice(-2);
        const wkMap = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
        const wsDow = wkMap[wkst] === undefined ? 1 : wkMap[wkst];
        const weekStart = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - ((anchor.getDay() - wsDow + 7) % 7), 12);
        const days = byday.length ? byday : [anchor.getDay()];
        let cur = anchor;
        for (let k = 0; k < 3000 && !stop; k++) {
          const diff = Math.round((cur - weekStart) / 86400000);
          const week = Math.floor(diff / 7 + 1e-6);
          if (cur >= anchor && days.includes(cur.getDay()) && week % interval === 0) add(iso(cur), st.hm);
          cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1, 12);
          if (iso(cur) > horizon) break;
        }
      } else if (freq === 'DAILY') {
        let cur = noon(st.d);
        for (let k = 0; k < 3000 && !stop; k++) {
          add(iso(cur), st.hm);
          cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + interval, 12);
          if (iso(cur) > horizon) break;
        }
      } else if (freq === 'MONTHLY') {
        const anchor = noon(st.d);
        const day = anchor.getDate();
        for (let k = 0; k < 240 && !stop; k++) {
          const cur = new Date(anchor.getFullYear(), anchor.getMonth() + k * interval, day, 12);
          if (cur.getDate() !== day) continue;
          add(iso(cur), st.hm);
          if (iso(cur) > horizon) break;
        }
      } else if (freq === 'YEARLY') {
        const anchor = noon(st.d);
        for (let k = 0; k < 20 && !stop; k++) {
          const cur = new Date(anchor.getFullYear() + k * interval, anchor.getMonth(), anchor.getDate(), 12);
          add(iso(cur), st.hm);
        }
      } else {
        push(st.d, st.hm);
      }
      addRdates();
    });
    return lines.sort().join('\n');
  };

  const readOne = async (file, onStep, depth = 0) => {
    const ext = extOf(file.name);
    const mb = file.size / 1048576;
    const out = { name: file.name, ext, size: file.size, text: '', images: [], note: '', kind: 'doc' };

    if (file.size > 120 * 1048576) throw new Error('文件太大（超过 120MB）');

    if (ext === 'ics') {
      onStep('读日历');
      const buf = await fileBytes(file);
      const txt = icsToText(new TextDecoder('utf-8').decode(buf));
      if (!txt) throw new Error('这个日历文件里没读到近期的安排');
      out.text = '这是一个日历文件导出的安排（已按本机时间换算）：\n' + txt;
      out.kind = 'text';
      out.note = '本地解析';
      out.ics = true;

    } else if (ext === 'msg') {
      onStep('读 Outlook 邮件');
      const b = await fileBytes(file);
      out.text = fromMsg(b);
      if (!String(out.text || '').trim()) throw new Error('这封 .msg 里没抽到正文；可以另存为 .eml / PDF 再丢，或把附件单独拖进来');
      out.kind = 'text';
      out.note = 'Outlook .msg 邮件，按本机文本抽取（正文/主题/发件人）';

    } else if (ext === 'eml' || ext === 'mhtml' || ext === 'mht') {
      onStep(ext === 'eml' ? '读邮件' : '读网页存档');
      const mailBuf = await fileBytes(file);
      out.text = fromEml(mailBuf);
      if (!String(out.text || '').trim()) throw new Error(ext === 'eml' ? '这封邮件里没读到正文；可能只有附件或加密了' : '这个网页存档里没读到正文；可能只有图片或加密了');
      out.kind = 'text';
      out.note = ext === 'eml' ? (/日历邀请/.test(out.text) ? '邮件正文 + 日历邀请' : '邮件正文') : '网页存档（.mhtml，只读正文）';
      /* 邮件附件也拆开读：老师常把作业要求放 PDF/Word/图片里，只读正文会漏掉 */
      if (ext === 'eml' && depth < 3) {
        const atts = emlAttachments(emlRaw(mailBuf));
        if (atts.length) {
          const extra = [];
          const attNote = [];
          for (const a of atts) {
            try {
              const sub = await readOne(new File([a.data], a.name), onStep, depth + 1);
              if (String(sub.text || '').trim()) extra.push(`【附件：${a.name}】\n${sub.text}`);
              if (sub.images && sub.images.length) out.images = out.images.concat(sub.images.slice(0, Math.max(0, 8 - out.images.length)));
              if (sub.note) attNote.push(a.name + '：' + sub.note);
            } catch (e) {
              attNote.push(a.name + ' 没读成：' + e.message);
            }
          }
          if (extra.length) out.text += '\n\n' + extra.join('\n\n');
          out.note += `；附件 ${atts.length} 个` + (attNote.length ? '（' + attNote.join('；') + '）' : '');
        }
      }

    } else if (TEXTY.test(ext) || (!ext && String(file.type || '').startsWith('text/'))) {
      onStep('读文本');
      const buf = await fileBytes(file);
      let s;
      /* Windows 记事本另存的“Unicode”是 UTF-16，带 BOM；先认 BOM，别按 UTF-8 读成乱码 */
      if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) s = new TextDecoder('utf-16le').decode(buf);
      else if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) s = new TextDecoder('utf-16be').decode(buf);
      else s = new TextDecoder('utf-8').decode(buf);
      /* 中文老文件常见的 GBK，靠替换字符比例判断 */
      if ((s.match(/\uFFFD/g) || []).length > 3) {
        try { s = new TextDecoder('gbk').decode(buf); } catch (e) { }
      }
      s = s.replace(/^\uFEFF/, '');
      if (ext === 'html' || ext === 'htm') {
        /* 网页文件先把标签/脚本去掉，只留能读的正文 */
        s = xmlToText(s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' '));
      }
      out.text = s;
      out.kind = 'text';

    } else if (ext === 'epub') {
      onStep('读电子书');
      out.text = await fromEpub(await fileBytes(file));
      if (!out.text) throw new Error('这本电子书里没读到正文');
      out.kind = 'doc';
      out.note = '电子书，读了正文页';

    } else if (ext === 'xmind') {
      onStep('读思维导图');
      out.text = await fromXmind(await fileBytes(file));
      if (!out.text) throw new Error('这个思维导图里没读到主题，可以导出成 PDF 或图片再丢');
      out.kind = 'doc';
      out.note = 'XMind 思维导图，读了主题层级';

    } else if (ext === 'ofd') {
      onStep('读 OFD 版式文档');
      const buf = await fileBytes(file);
      out.text = await fromOfd(buf);
      out.kind = 'doc';
      out.note = 'OFD 版式文档，已抽取文字';
      if (String(out.text || '').trim().length < 40) {
        const media = await ofdMedia(buf);
        if (media.length) {
          out.images = media;
          out.note = 'OFD 里文字很少，改看内嵌页面图片';
          if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
            const t = await ocrMany(media, onStep);
            if (t && t.length >= 15) {
              out.text = t;
              out.ocr = true;
              out.note = 'OFD 版式文档，本机 OCR 读了内嵌图片';
            }
          }
        }
      }
      if (!out.text && !(out.images || []).length) throw new Error('这个 OFD 里没读到文字或页面图片，可以另存为 PDF 再丢');

    } else if (ext === 'rtf') {
      onStep('读 RTF');
      out.text = fromRtf(await fileBytes(file));
      if (!out.text) throw new Error('这个 RTF 里没读到正文');
      out.kind = 'text';

    } else if (ext === 'docx' || ext === 'docm' || ext === 'doc') {
      onStep('读 Word');
      const buf = await fileBytes(file);
      if (ext === 'doc') {
        out.text = await officeText(file);
        out.note = out.text ? '本机 Office / WPS 读的旧版 Word' : '';
      } else out.text = await fromDocx(buf);
      /* 图片版 Word：正文只有「见附件」几行字，内容都在内嵌截图里 */
      if (ext !== 'doc' && String(out.text || '').trim().length < 40) {
        const media = await ooxmlMedia(buf, 'word');
        if (media.length) {
          out.images = media;
          out.note = (out.note ? out.note + '；' : '') + 'Word 里文字很少，改看内嵌图片';
        }
      }
      if (!out.text && !out.images.length) throw new Error(ext === 'doc' ? '老版 .doc 读不了：这台电脑没装 Word/WPS，或文件已加密；可以另存为 .docx 或 PDF' : '这个 Word 里没读到文字，也没有能看的内嵌图片');

    } else if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls' || ext === 'xlsb' || ext === 'csv') {
      onStep('读表格');
      const buf = await fileBytes(file);
      if (ext === 'xls' || ext === 'xlsb') {
        out.text = await officeText(file);
        out.note = out.text ? '本机 Office / WPS 读的旧版表格' : '';
        if (!out.text) throw new Error('旧版 .' + ext + ' 读不了：这台电脑没装 Excel/WPS，或文件已加密；可以另存为 .xlsx 或 CSV');
      }
      if (ext === 'csv') {
        let s = new TextDecoder('utf-8').decode(buf);
        /* Excel 导出的中文 CSV 常是 GBK，UTF-8 解出来全是替换符 */
        if ((s.match(/\uFFFD/g) || []).length > 3) {
          try { s = new TextDecoder('gbk').decode(buf); } catch (e) { }
        }
        s = s.replace(/^\uFEFF/, '');
        out.text = s;
      }
      else if (ext !== 'xls' && ext !== 'xlsb') out.text = await fromXlsx(buf);
      /* 有些课表是截图直接粘进 Excel 的：单元格里没字，图在 xl/media 里 */
      if ((ext === 'xlsx' || ext === 'xlsm') && String(out.text || '').trim().length < 40) {
        const media = await ooxmlMedia(buf, 'xl');
        if (media.length) {
          out.images = media;
          out.note = '表格里文字很少，改看内嵌图片';
        }
      }
      out.kind = 'sheet';

    } else if (ext === 'pptx' || ext === 'pptm') {
      onStep('读 PPT');
      const buf = await fileBytes(file);
      out.text = await fromPptx(buf);
      /* 图片版 PPT：每页都是一张截图，文字层是空的 */
      if (String(out.text || '').trim().length < 40) {
        const media = await ooxmlMedia(buf, 'ppt');
        if (media.length) {
          out.images = media;
          out.note = 'PPT 里文字很少，改看内嵌图片';
        }
      }
      out.kind = 'slide';
      if (!out.text && !out.images.length) throw new Error('这个 PPT 里没读到文字，也没有能看的内嵌图片');

    } else if (ext === 'ppt') {
      onStep('读旧版 PPT');
      out.text = await officeText(file);
      out.note = out.text ? '本机 Office / WPS 读的旧版 PPT' : '';
      out.kind = 'slide';
      if (!out.text) throw new Error('老版 .ppt 读不了：这台电脑没装 PowerPoint/WPS，或文件已加密；可以另存为 .pptx 或 PDF');

    } else if (ext === 'odt' || ext === 'ods' || ext === 'odp' || ext === 'ott' || ext === 'ots' || ext === 'otp') {
      onStep('读 OpenDocument');
      const buf = await fileBytes(file);
      out.text = await fromOdf(buf);
      out.kind = (ext === 'ods' || ext === 'ots') ? 'sheet' : ((ext === 'odp' || ext === 'otp') ? 'slide' : 'doc');
      out.note = 'LibreOffice / OpenDocument 文件，读了正文';
      /* 有些 ODT 是整页截图：正文只有标题甚至空白，图在 Pictures/ */
      if (String(out.text || '').trim().length < 40) {
        const media = await odfMedia(buf);
        if (media.length) {
          out.images = media;
          out.note = 'OpenDocument 里文字很少，改看内嵌图片';
        }
      }
      if (!String(out.text || '').trim() && !out.images.length) throw new Error('这个 OpenDocument 文件里没读到文字，也没有能看的内嵌图片');

    } else if (ext === 'pdf') {
      onStep('读 PDF');
      const r = await fromPdf(await fileBytes(file));
      out.text = r.text; out.images = r.images;
      out.note = r.pages + ' 页' + (r.sampled ? `（读了 ${r.readPages} 页：开头、结尾和中间抽样）` : '') + (r.scanPages ? `，扫描件抽了 ${r.scanPages} 页` : '');
      out.kind = 'pdf';
      /* 扫描件没有文字层：桌面版先用本机 OCR 读那几页，省一次视觉调用 */
      if (!String(r.text || '').trim() && r.images && r.images.length && window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
        const t = await ocrMany(r.images, onStep);
        if (t && t.length >= 15) {
          out.text = t; out.ocr = true;
          out.note += '；扫描页先用本机 OCR 读了文字';
        }
      }

    } else if (ext === 'pages' || ext === 'numbers' || ext === 'key') {
      onStep('读 Apple 文档');
      const z = await unzip(await fileBytes(file));
      const pv = z.names.find(n => /(^|\/)QuickLook\/Preview\.pdf$/i.test(n)) || z.names.find(n => /(^|\/)Preview\.pdf$/i.test(n));
      if (!pv) throw new Error('这个 Apple 文档里没有预览 PDF，请在 Mac 上导出成 PDF 再丢');
      const r = await fromPdf(await z.bytes(pv));
      out.text = r.text; out.images = r.images; out.kind = 'pdf';
      out.note = 'Apple 文档预览' + (r.pages ? ' · ' + r.pages + ' 页' : '');
      if (!String(r.text || '').trim() && r.images && r.images.length && window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
        const t = await ocrMany(r.images, onStep);
        if (t && t.length >= 15) {
          out.text = t; out.ocr = true;
          out.note += '；预览页先用本机 OCR 读了文字';
        }
      }

    } else if (ext === 'zip') {
      onStep('读压缩包');
      const z = await unzip(await fileBytes(file));
      const names = z.names
        .filter(n => n && !/\/$/.test(n) && !/^__MACOSX\//i.test(n) && !/(^|\/)(\.DS_Store|Thumbs\.db)$/i.test(n))
        .sort()
        .slice(0, 24);
      const parts = [];
      const imgs = [];
      let imgCount = 0;
      let ocrImg = 0;
      let ocrVid = 0;
      let vidCount = 0;
      let audCount = 0;
      let ok = 0;
      for (const n of names) {
        try {
          const b = await z.bytes(n);
          if (!b || !b.length) continue;
          let t = '';
          if (/\.eml$/i.test(n)) {
            t = fromEml(b);
          } else if (/\.msg$/i.test(n)) {
            t = fromMsg(b);
          } else if (/\.(txt|md|markdown|csv|tsv|json|html?|xml|ics)$/i.test(n)) {
            t = new TextDecoder('utf-8').decode(b);
            if ((t.match(/\uFFFD/g) || []).length > 3) {
              try { t = new TextDecoder('gbk').decode(b); } catch (_) { }
            }
            t = t.replace(/^\uFEFF/, '');
          } else if (/\.(docx|docm)$/i.test(n)) {
            t = await fromDocx(b);
            if (String(t || '').trim().length < 40 && imgs.length < 8) {
              const media = await ooxmlMedia(b, 'word');
              const take = media.slice(0, Math.max(0, 8 - imgs.length));
              take.forEach(u => imgs.push(u));
              imgCount += take.length;
              if (!String(t || '').trim() && media.length) t = '（图片版 Word，已取出内嵌图片）';
            }
          } else if (/\.(doc|xls|xlsb|ppt|wps|et|dps)$/i.test(n)) {
            const leaf = n.split('/').pop() || '旧版文件';
            t = await officeText(new File([b], leaf));
          } else if (/\.(xlsx|xlsm)$/i.test(n)) {
            t = await fromXlsx(b);
            if (String(t || '').trim().length < 40 && imgs.length < 8) {
              const media = await ooxmlMedia(b, 'xl');
              const take = media.slice(0, Math.max(0, 8 - imgs.length));
              take.forEach(u => imgs.push(u));
              imgCount += take.length;
              if (!String(t || '').trim() && media.length) t = '（图片版 Excel，已取出内嵌图片）';
            }
          } else if (/\.(odt|ods|odp|ott|ots|otp)$/i.test(n)) {
            t = await fromOdf(b);
            if (String(t || '').trim().length < 40 && imgs.length < 8) {
              const media = await odfMedia(b);
              const take = media.slice(0, Math.max(0, 8 - imgs.length));
              take.forEach(u => imgs.push(u));
              imgCount += take.length;
              if (!String(t || '').trim() && media.length) t = '（图片版 OpenDocument，已取出内嵌图片）';
            }
          } else if (/\.(pptx|pptm)$/i.test(n)) {
            t = await fromPptx(b);
            if (String(t || '').trim().length < 40 && imgs.length < 8) {
              const media = await ooxmlMedia(b, 'ppt');
              const take = media.slice(0, Math.max(0, 8 - imgs.length));
              take.forEach(u => imgs.push(u));
              imgCount += take.length;
              if (!String(t || '').trim() && media.length) t = '（图片版 PPT，已取出内嵌图片）';
            }
          } else if (/\.epub$/i.test(n)) {
            t = await fromEpub(b);
          } else if (/\.rtf$/i.test(n)) {
            t = fromRtf(b);
          } else if (/\.(pdf)$/i.test(n)) {
            t = (await fromPdf(b)).text;
          } else if (/\.(mp3|wav|m4a|m4b|aac|flac|ogg|opus|wma)$/i.test(n)) {
            if (audCount >= 1) { parts.push(`【${n}】音频太多，只听了前 1 段`); continue; }
            if (typeof ASR === 'undefined' || !ASR.available()) {
              parts.push(`【${n}】音频需要先配讯飞语音凭证`);
              continue;
            }
            const leaf = n.split('/').pop() || '录音';
            t = await ASR.transcribe(new File([b], leaf), onStep);
            audCount++;
          } else if (/\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(n)) {
            if (vidCount >= 1) { parts.push(`【${n}】视频太多，只看了前 1 段`); continue; }
            if (imgs.length >= 10) { parts.push(`【${n}】画面太多，这段视频先跳过`); continue; }
            const leaf = n.split('/').pop() || '视频';
            const mime = /\.webm$/i.test(n) ? 'video/webm' : 'video/mp4';
            const r = await videoFrames(new File([b], leaf, { type: mime }), 6);
            let ot = '';
            let voice = '';
            if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false) && r.frames.length) {
              try { ot = await ocrMany(r.frames, onStep); } catch (_) { }
            }
            if (typeof ASR !== 'undefined' && ASR.available()) {
              try { voice = await ASR.transcribe(new File([b], leaf, { type: mime }), onStep); } catch (_) { }
            }
            if (ot && ot.length >= 15) {
              t = `一段视频（${leaf}），时长 ${U.fmtDur(r.dur)}，抽了 ${r.frames.length} 帧（${frameTimeline(r.times)}）；画面文字已用本机 OCR 读出：\n${ot.slice(0, 3000)}`;
              ocrVid++;
            } else {
              r.frames.forEach(u => imgs.push(u));
              t = `一段视频（${leaf}），时长 ${U.fmtDur(r.dur)}，抽了 ${r.frames.length} 帧（${frameTimeline(r.times)}）交给视觉模型看。`;
            }
            if (voice) t += '\n【声音转写】\n' + voice;
            vidCount++;
          } else if (/\.(tif|tiff)$/i.test(n)) {
            if (imgCount >= 3 || imgs.length >= 8) { parts.push(`【${n}】图片太多，只看了前 3 个`); continue; }
            const leaf = n.split('/').pop() || '扫描件.tif';
            const pages = await tiffPages(new File([b], leaf, { type: 'image/tiff' }));
            const take = pages.slice(0, Math.max(1, Math.min(3, 8 - imgs.length)));
            take.forEach(u => imgs.push(u));
            imgCount++;
            t = `一份 TIFF 扫描件（${leaf}），共 ${pages.length} 页，已转成 ${take.length} 张图交给视觉模型看。`;
          } else if (/\.(png|jpe?g|jfif|webp|avif|svg|bmp|gif)$/i.test(n)) {
            if (imgCount >= 3 || imgs.length >= 8) { parts.push(`【${n}】图片太多，只看了前 3 张`); continue; }
            const leaf = n.split('/').pop() || '图片';
            const mime = /\.png$/i.test(n) ? 'image/png' : (/\.webp$/i.test(n) ? 'image/webp' : (/\.avif$/i.test(n) ? 'image/avif' : (/\.svg$/i.test(n) ? 'image/svg+xml' : 'image/jpeg')));
            const urls = await imageDataURLs(new File([b], leaf, { type: mime }));
            let ot = '';
            if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
              try { ot = await localOcr(urls[0]); } catch (_) { }
            }
            if (ot && ot.length >= 15) {
              /* 压缩包里的课表/截图先在本地读字，读得出来就不再占视觉额度 */
              t = `一张图片（${leaf}），本机 OCR 读到：\n${ot.slice(0, 3000)}`;
              ocrImg++;
            } else {
              urls.slice(0, 2).forEach(u => imgs.push(u));
              t = `一张图片（${leaf}），已转成 ${Math.min(urls.length, 2)} 张缩略图交给视觉模型看。`;
            }
            imgCount++;
          } else {
            continue;
          }
          t = String(t || '').trim();
          if (t) { parts.push(`【${n}】\n${t.slice(0, 5000)}`); ok++; }
        } catch (e) {
          parts.push(`【${n}】读不了：${String(e.message || e).slice(0, 70)}`);
        }
      }
      if (!ok) throw new Error('压缩包里没有能读的资料（支持 txt/md/csv/docx/xlsx/pptx/pdf/旧版 Office/WPS/图片/视频）');
      out.text = ('这是一个压缩包，按文件整理如下：\n\n' + parts.join('\n\n')).slice(0, MAX_TEXT);
      out.images = imgs;
      out.kind = 'doc';
      out.note = `压缩包，读了 ${ok} 个文件` + (imgCount ? `，含 ${imgCount} 张图` : '') + (ocrImg ? `（${ocrImg} 张本机读了文字）` : '') + (vidCount ? `，含 ${vidCount} 段视频` : '') + (ocrVid ? `（${ocrVid} 段本机读了画面文字）` : '') + (audCount ? `，转了 ${audCount} 段音频` : '') + (names.length >= 24 ? '（最多看前 24 个）' : '');

    } else if (/^(rar|7z|tar|gz|tgz|bz2|xz)$/.test(ext)) {
      onStep('读压缩包');
      const r = await archiveRead(file, onStep, depth);
      out.text = r.text;
      out.images = r.images;
      out.note = r.note;
      out.kind = 'doc';
      out.archive = true;

    } else if (ext === 'heic' || ext === 'heif') {
      /* 有些 Windows 装了 HEIF 扩展，WebView2 能直接解；解不开再让用户导出 JPG */
      onStep('转换 HEIC');
      try { out.images = await imageDataURLs(file); }
      catch (e) { throw new Error('这张 HEIC 照片这台电脑解不开，请在手机或电脑上导出成 JPG/PNG 再丢'); }
      if (!out.images.length) throw new Error('这张 HEIC 照片里没读出画面');
      out.kind = 'image';
      if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
        const t = await ocrMany(out.images, onStep);
        if (t && t.length >= 15) { out.text = t; out.ocr = true; out.note = 'HEIC 转成图片后本机 OCR 读了文字'; }
      }

    } else if (ext === 'tif' || ext === 'tiff') {
      /* 扫描件常见格式：本机转成 PNG 再走 OCR / 视觉 */
      onStep('转换 TIFF 扫描件');
      out.images = await tiffPages(file);
      out.kind = 'image';
      if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
        const t = await ocrMany(out.images, onStep);
        if (t && t.length >= 15) {
          out.text = t;
          out.ocr = true;
          out.note = out.images.length > 1
            ? `TIFF 共 ${out.images.length} 页，本机 OCR 读了文字`
            : 'TIFF 转成图片后本机 OCR 读了文字';
        }
      }
      if (!out.text) out.note = out.images.length > 1
        ? `TIFF 共 ${out.images.length} 页，已转成图片交给视觉模型`
        : 'TIFF 已转成图片交给视觉模型';

    } else if (/^(png|jpe?g|jfif|webp|avif|svg|bmp|gif)$/.test(ext) || (file.type || '').startsWith('image/')) {
      onStep('看图');
      try { out.images = await imageDataURLs(file); }
      catch (e) { throw new Error('这张图片解不开（可能是 AVIF/HEIC、SVG 损坏或文件不完整），请另存为 JPG/PNG 再丢'); }
      if (!out.images.length) throw new Error('这张图片里没读出画面，请换一张或另存为 JPG/PNG');
      out.kind = 'image';
      /* 桌面版默认先用本机 OCR：截图/课表/通知先把文字读出来，省一次视觉调用；
         识别不出来（没装中文识别包、图太糊）再照旧交给视觉模型。 */
      if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false)) {
        const t = await ocrMany(out.images, onStep);
        if (t && t.length >= 15) {
          out.text = t;
          out.ocr = true;
          out.note = '本机 OCR 先读了文字，再用文字模型整理；看不清可在设置里关掉';
        }
      }

    } else if (/^(mp4|mov|m4v|webm|avi|mkv)$/.test(ext) || (file.type || '').startsWith('video/')) {
      onStep('抽画面');
      let r = null;
      try {
        r = await videoFrames(file, 6);
      } catch (e) {
        /* 纯声音 / 黑屏视频抽不出画面时，至少把声音转出来，别整段丢掉 */
        if (typeof ASR !== 'undefined' && ASR.available()) {
          onStep('抽不出画面，改听声音');
          const t = await ASR.transcribe(file, onStep);
          if (t) {
            out.text = t;
            out.kind = 'audio';
            out.note = '视频没抽出画面，已转成文字；原视频不会留在这台电脑上';
            return out;
          }
        }
        throw e;
      }
      out.note = '时长 ' + U.fmtDur(r.dur) + '，抽了 ' + r.frames.length + ' 帧；只听画面、未转写语音';
      out.kind = 'video';
      /* 讲课录屏 / 幻灯片视频：画面文字先在本地读，读得出来就不花视觉额度 */
      if (window.ZXT_DESKTOP && (DB.state.settings.localOcr !== false) && r.frames.length) {
        const t = await ocrMany(r.frames, onStep);
        if (t && t.length >= 15) {
          out.text = t;
          out.ocr = true;
          out.note = '时长 ' + U.fmtDur(r.dur) + '，抽了 ' + r.frames.length + ' 帧；画面文字已用本机 OCR 读出，未转写语音';
        }
      }
      if (!out.ocr) out.images = r.frames;
      if (r.times && r.times.length) out.text = (out.text ? out.text + '\n' : '') + '视频帧大致时间：' + frameTimeline(r.times);
      /* 有讯飞语音凭证时，顺手把视频里的声音也转成文字 */
      if (typeof ASR !== 'undefined' && ASR.available()) {
        try {
          const t = await ASR.transcribe(file, onStep);
          if (t) {
            out.text = (out.text ? out.text + '\n' : '') + '【声音转写】\n' + t;
            out.asr = true;
            out.note += '；声音已转写';
          }
        } catch (e) {
          out.note += '；声音没转成：' + String(e.message || e).slice(0, 60);
        }
      }

    } else if (/^(mp3|wav|m4a|m4b|aac|flac|ogg|opus|wma)$/.test(ext) || (file.type || '').startsWith('audio/')) {
      onStep('听音频');
      if (typeof ASR === 'undefined' || !ASR.available()) {
        throw new Error('音频转文字需要先配讯飞语音凭证：在「模型」页填 AppID、APIKey、APISecret；也可以用系统听写（Win+H）');
      }
      const t = await ASR.transcribe(file, onStep);
      if (!t) throw new Error('这段音频里没听出文字');
      out.text = t;
      out.kind = 'audio';
      out.note = '讯飞语音听写，已转成文字；原音频不会留在这台电脑上';

    } else if (/^(et|wps|dps)$/.test(ext)) {
      onStep('读 WPS 文件');
      out.text = await officeText(file);
      out.kind = ext === 'et' ? 'sheet' : ext === 'dps' ? 'slide' : 'doc';
      out.note = out.text ? '本机 WPS / Office 读的专用格式' : '';
      if (!out.text) throw new Error('这个 WPS 文件读不了：这台电脑没装 WPS/Office，或文件已加密；可以另存为 .xlsx / .docx / .pptx / .pdf');

    } else if (/^(numbers|pages|key|xlsb|ods|odt|odp)$/.test(ext)) {
      throw new Error('这是苹果/其他办公软件的专用格式，先在原软件里另存为 .xlsx / .docx / .pptx / .pdf 再丢');

    } else {
      throw new Error('这种格式还没支持：.' + (ext || '未知'));
    }
    if (mb > 40 && out.kind === 'image') out.note = out.note || '大图，已压缩';
    return out;
  };

  /* ---------------- 模型：把一堆资料变成结构化条目 ---------------- */
  const SYS = () => `你是「知行台」的资料解析器。用户会把课表、会议通知、任务清单、作业要求、截图、视频画面丢给你，你要把它们变成可以直接排进行程表的条目。只输出 JSON，不要解释、不要 Markdown 代码块。

输出格式：
{"summary":"一句话总结我读到了什么（40字内，例如：这学期 5 门课，周三满课）",
 "events":[{"title":"","date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","place":"","category":"课程|会议|安排|其他","weekly":false,"biweekly":false,"until":""}],
 "tasks":[{"title":"","course":"","est":60,"due":"YYYY-MM-DD","priority":1,"repeat":"","repeatUntil":"","desc":""}],
 "notes":[{"title":"","content":""}],
 "constraints":[{"label":"","day":1,"start":"14:00","end":"17:00"}]}

规则：
1. 今天是 __TODAY__（星期__WD__）。所有日期换算成 YYYY-MM-DD，必须晚于或等于今天。
2. 【课程表】一门课在多个星期上就拆成多条 event，weekly 设 true，date 填最近一次那天（含今天）。周次/节次能换算成具体时间就换算（如第 3-4 节≈10:00-11:40），换不了就按常见作息估一个并保持整齐。
3. 【会议/活动/考试】有明确日期时间 → event；weekly 为 false。
4. 【作业/论文/复习/要花时间做的事】→ task，est 是预计要花多少分钟（整数，参考：读一篇论文 60、写 800 字 120、做一套习题 90、复习一章 120、准备一次汇报 180）。due 有就填，没有留空字符串。资料里写了具体要求、提交格式、评分标准，就用 desc 摘一句原文（不超过 120 字）；没有就留空字符串。
5. 【注意事项、要求、格式规定、要带的东西】→ note，content 写清楚，可以分几行。
6. 【长期固定的占用】只把「没有明确课程名、但必须空出来」的时段放 constraints（例如每周三下午实验课、每周例会值班），day：周日 0 … 周六 6。已经写成 event 的不要再重复写 constraint。
7. 只提取资料里真实存在的内容，绝不编造。没有的数组就给 []。
8. 时间用 24 小时制；结束时间没写就按 1 小时（课程按 100 分钟）。
9. 如果资料里全是无关内容（比如广告），全部数组给 [] 并在 summary 里说明。
10. 【视频/长截图里的多张画面】每张画面里的安排都要提取，别只看第一张；画面是幻灯片式文字就照文字读，像是讲话/口播就把要点整理成 task 或 note。
11. 【估时】资料没写要花多久时，按事情的难度和体量给一个靠谱的估计（宁可略多），估出来的那几条在 summary 里点一句"耗时是估的"。
12. 【优先级】priority：0=高（3 天内截止、明确说急/重要、会卡住别人进度），1=中（两周内要做），2=低（有空再做）。没有线索就填 1，不要全填 0。
13. 【不要重复】同一件事只能放一处：有明确日期和起止时间、必须在那时到场的（课、会议、考试、预约）放 events；只有截止时间、需要自己找时间做的放 tasks。不要为同一条同时生成 event 和 task。若通知既给了会议时间、又要求提前准备，会议放 event，准备/作业另放 task，并在标题里写清“准备：”。
14. 【重复到哪天】weekly 为 true 的 event，如果资料明确写了上到某一天（例如“上到 1 月 15 日”“16 周结课”且能算出具体日期），把日期填进 until；只知道周次、算不出具体日期就留空字符串，绝不编一个日期。
15. 【周期性任务】只有任务本身明确要反复做（例如“每周交一次实验报告”“每天背 20 个单词”“每月交一次总结”）才给 task.repeat：daily / weekdays / weekly / biweekly / monthly；资料写了截止日期就填 repeatUntil，没写就留空。普通一次性作业绝不填 repeat。
16. 【单双周】课表写“单周 / 双周 / 隔周”时，weekly 设 false、biweekly 设 true；date 仍填最近一次上课那天，until 按第 14 条处理。既不是单双周、也不是每周的课，两个都设 false。`;

  const dateCN = () => {
    const t = U.todayISO();
    return { today: t, wd: U.WD[U.weekday(t)].replace('周', '') };
  };

  /* 长文分块 */
  const chunksOf = (text) => {
    const s = String(text || '').replace(/\r/g, '').trim();
    if (!s) return [];
    if (s.length <= MAX_TEXT) return [s];
    const out = [];
    for (let i = 0; i < s.length && out.length < MAX_CHUNKS; i += CHUNK) out.push(s.slice(i, i + CHUNK));
    return out;
  };

  const mergeInto = (acc, o) => {
    if (!o) return;
    if (o.summary && !acc.summary) acc.summary = String(o.summary);
    ['events', 'tasks', 'notes', 'constraints'].forEach(k => {
      if (Array.isArray(o[k])) acc[k] = acc[k].concat(o[k]);
    });
  };

  const aiParse = async (doc, onStep) => {
    const d = dateCN();
    const sys = SYS().replace('__TODAY__', d.today).replace('__WD__', d.wd);

    /* 有图（图片/扫描件/视频帧）就走视觉模型；本机 OCR 已经读出文字的图片走文字模型 */
    if (doc.images && doc.images.length && !(doc.ocr && doc.text)) {
      onStep('让模型看图');
      const r = await LLM.callVision({
        system: sys,
        user: `这是文件「${doc.name}」${doc.note ? '（' + doc.note + '）' : ''}的画面，请把里面的安排、课程、任务、要求提取成 JSON。${doc.text ? '\n另外附上从文件里抽到的文字：\n' + doc.text.slice(0, 2000) : ''}`,
        images: doc.images.slice(0, 6).map(x => ({ dataUrl: x })),
        json: true, temperature: 0.1, maxTokens: 2400, purpose: '识图解析'
      });
      return { parsed: U.parseJSONLoose(r.text), by: r.provider.name };
    }

    const parts = chunksOf(doc.text);
    if (!parts.length) return { parsed: null, by: '' };
    const acc = { summary: '', events: [], tasks: [], notes: [], constraints: [] };
    let by = '';
    for (let i = 0; i < parts.length; i++) {
      onStep(parts.length > 1 ? `理解内容 ${i + 1}/${parts.length}` : '理解内容');
      const r = await LLM.call({
        system: sys,
        user: JSON.stringify({
          文件: doc.name,
          今天: d.today + ' 周' + d.wd,
          第几段: i + 1,
          共几段: parts.length,
          内容: parts[i]
        }),
        json: true, temperature: 0.1, maxTokens: 2600, purpose: '文件解析'
      });
      by = r.provider.name;
      mergeInto(acc, U.parseJSONLoose(r.text));
    }
    return { parsed: acc, by };
  };

  /* 没模型时的兜底：逐行套本地解析 */
  const localParse = (doc) => {
    const acc = { summary: '按本地规则读的（模型暂时用不了）', events: [], tasks: [], notes: [], constraints: [] };
    const lines = String(doc.text || '').split(/\n+/).map(s => s.trim()).filter(s => s.length > 3 && s.length < 120);
    lines.forEach(line => {
      const p = Planner.parseQuick(line);
      if (!p || !p.title) return;
      if (p.type === 'event' && p.start) {
        acc.events.push({ title: p.title, date: p.date, start: p.start, end: p.end, weekly: !!(p.repeat && p.repeat.weekly), biweekly: !!p.repeatBiweekly, until: (p.repeat && p.repeat.until) || '' });
      } else if (p.type === 'task') {
        const pri = /(重要|紧急|尽快|优先|急|ddl|deadline)/i.test(p.title) ? 0 : (/(不急|有空|闲时|低优先)/.test(p.title) ? 2 : 1);
        acc.tasks.push({ title: p.title, est: p.est || 60, due: p.due || '', priority: pri, repeat: p.repeatDaily ? 'daily' : p.repeatWeekly ? 'weekly' : p.repeatBiweekly ? 'biweekly' : '', repeatUntil: '' });
      }
    });
    if (!acc.events.length && !acc.tasks.length) acc.notes.push({ title: doc.name.replace(/\.[^.]+$/, ''), content: String(doc.text || '').slice(0, 800) });
    return acc;
  };

  /* ---------------- 归一化：模型返回什么都要能收拾干净 ---------------- */
  const normDate = (v) => {
    if (!v) return '';
    const s = String(v).trim();
    const ok = (y, m, d) => {
      const dt = new Date(y, m - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
    };
    let m = /^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?/.exec(s);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
      if (!ok(y, mo, da)) return '';
      return `${y}-${U.pad2(mo)}-${U.pad2(da)}`;
    }
    m = /^(\d{1,2})[月/.-](\d{1,2})日?/.exec(s);
    if (m) {
      const mo = Number(m[1]), da = Number(m[2]);
      if (mo < 1 || mo > 12 || da < 1 || da > 31) return '';
      const y = new Date().getFullYear();
      let d = `${y}-${U.pad2(mo)}-${U.pad2(da)}`;
      if (!ok(y, mo, da)) return '';
      if (d < U.todayISO()) d = `${y + 1}-${U.pad2(mo)}-${U.pad2(da)}`;
      return d;
    }
    return '';
  };

  const normTime = (v) => {
    if (!v) return '';
    let s = String(v).trim();
    /* 模型有时候把完整日期时间塞进 start/end（2026-12-12 09:00），直接按小时抓会抓成 20:00 */
    const dt = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}[ T](\d{1,2})[:：]?(\d{2})?/.exec(s);
    if (dt) s = dt[1] + ':' + (dt[2] || '00');
    else if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(s)) return '';
    const m = /^(\d{1,2})[:：]?(\d{2})?/.exec(s);
    if (!m) return '';
    const h = Number(m[1]), mi = Number(m[2] || 0);
    if (h > 23 || mi > 59) return '';
    return U.pad2(h) + ':' + U.pad2(mi);
  };

  /* 用「没有」也不报错的默认值把每条补全 */
  const normalize = (parsed, docName, rawText) => {
    const out = { summary: '', events: [], tasks: [], notes: [], constraints: [] };
    if (!parsed) return out;
    out.summary = String(parsed.summary || '').slice(0, 120);

    (parsed.events || []).forEach(e => {
      if (!e || !e.title) return;
      let date = normDate(e.date) || U.todayISO();
      let start = normTime(e.start) || '09:00';
      let end = normTime(e.end) || U.toTime(U.toMin(start) + 60);
      let cross = false, allDay = false;
      /* 跨天：结束早于开始（如 22:00–02:00），截到当天 23:59 并打标 */
      if (U.toMin(end) <= U.toMin(start)) {
        const raw = String(e.end || '');
        if (/^\d{1,2}[:：]\d{2}$/.test(raw.trim())) { cross = true; end = '23:59'; }
      }
      /* 全天：没有具体时间、或者给了 00:00–23:59 / 整日 */
      if (/全天|整日|all.?day/i.test(String(e.title || '') + String(e.note || '') + String(e.time || ''))) allDay = true;
      if (!normTime(e.start) && !normTime(e.end)) allDay = true;
      if (allDay) { start = '00:00'; end = '23:59'; cross = false; }
      /* 模型有时把一次性的复习/会议也标成每周；只有原文真的出现「每周 / 课程表 / 第几周」，
         或者它明确给了星期几、分类是课程，才当重复。图片没有文字时，只信「课程」分类和星期几。 */
      let weekly = !!e.weekly;
      if (weekly) {
        const recur = /每(?:周|星期)|每逢|课程表|课表|第[\d一二三四五六七八九十]+.*周/.test(String(rawText || ''));
        if (rawText) { if (!recur) weekly = false; }
        else if (e.weekday == null && e.category !== '课程') weekly = false;
      }
      /* weekly 且给的是星期几：把日期挪到最近的那个星期几 */
      if (weekly && e.weekday != null) {
        const want = Number(e.weekday);
        let d = U.todayISO();
        for (let i = 0; i < 8; i++) { if (U.weekday(U.addDays(d, i)) === want) { d = U.addDays(d, i); break; } }
        date = d;
      }
      const biweekly = !weekly && !!e.biweekly && (!rawText || /单周|双周|隔周|每\s*(?:两|2)\s*周/.test(String(rawText)));
      out.events.push({
        kind: 'event', title: String(e.title).slice(0, 60), date, start, end,
        place: String(e.place || '').slice(0, 40),
        category: /^(课程|会议|安排|其他)$/.test(e.category || '') ? e.category : '其他',
        weekly: weekly, biweekly: biweekly, until: (weekly || biweekly) ? (normDate(e.until) || '') : '', src: docName, cross, allDay
      });
    });

    (parsed.tasks || []).forEach(t => {
      if (!t || !t.title) return;
      let est = Number(t.est);
      if (!isFinite(est) || est <= 0) {
        /* 模型偶尔把时长写成「2 小时」「90 分钟」，别直接丢掉 */
        const raw = String(t.est == null ? '' : t.est);
        let m = raw.match(/(\d+(?:\.\d+)?)\s*(?:个?\s*小时|h|hr)/i);
        if (m) est = Number(m[1]) * 60;
        else {
          m = raw.match(/(\d+(?:\.\d+)?)\s*(?:分钟|min)/i);
          if (m) est = Number(m[1]);
        }
      }
      if (!isFinite(est) || est <= 0) est = guessEst(t.title);
      const nPri = Number(t.priority);
      const pri = Number.isFinite(nPri) ? Math.max(0, Math.min(2, Math.round(nPri))) : 1;
      const rep = /^(daily|weekdays|weekly|biweekly|monthly)$/.test(String(t.repeat || '')) ? String(t.repeat) : '';
      out.tasks.push({
        kind: 'task', title: String(t.title).slice(0, 80), course: String(t.course || '').slice(0, 20) || inferCourse(t.title) || '通用',
        est: Math.max(5, Math.min(2880, Math.round(est))), due: normDate(t.due),
        priority: pri, repeat: rep, repeatUntil: rep ? normDate(t.repeatUntil) : '', src: docName,
        desc: String(t.desc || '').slice(0, 500)
      });
    });

    (parsed.notes || []).forEach(n => {
      if (!n || (!n.title && !n.content)) return;
      out.notes.push({
        kind: 'note', title: String(n.title || n.content).slice(0, 60),
        content: String(n.content || '').slice(0, 1000), src: docName
      });
    });

    (parsed.constraints || []).forEach(c => {
      if (!c || c.start == null) return;
      const day = Number(c.day);
      const start = normTime(c.start), end = normTime(c.end);
      if (!isFinite(day) || day < 0 || day > 6 || !start || !end) return;
      out.constraints.push({ kind: 'constraint', label: String(c.label || '固定占用').slice(0, 20), day, start, end, src: docName });
    });
    return out;
  };

  /* 标题里出现了已有课程名就自动归到那门课 */
  const inferCourse = (title) => {
    const names = Array.from(new Set(DB.state.events
      .filter(e => e.type === '课程' || e.repeat)
      .map(e => String(e.title || '').replace(/[·・\-—（(].*$/, '').trim())
      .filter(n => n.length >= 2)));
    return names.find(n => String(title).indexOf(n) >= 0) || '';
  };

  const guessEst = (title) => {
    const t = String(title);
    if (/毕业论文|课程论文|大作业|调研报告/.test(t)) return 240;
    if (/论文|报告|综述|方案|开题/.test(t)) return 180;
    if (/实验报告/.test(t)) return 120;
    if (/习题|作业|题|练习|试卷|刷题/.test(t)) return 90;
    if (/复习|背诵|记忆|预习/.test(t)) return 60;
    if (/背单词|听力|口语|单词/.test(t)) return 30;
    if (/读|阅读|文献|看/.test(t)) return 60;
    if (/PPT|演示|汇报|讲稿|展示/.test(t)) return 120;
    if (/实验|代码|编程|实现|项目/.test(t)) return 150;
    return 60;
  };

  /* 去重：跟已有数据、跟本批内部的重复都记下来 */
  const dedupe = (items) => {
    /* 已经写成每周/每两周日程的时段，就别再重复成"固定占用" */
    items.constraints = items.constraints.filter(c => !items.events.some(e => (e.weekly || e.biweekly) && U.weekday(e.date) === c.day && e.start === c.start && e.end === c.end));
    /* 重复日程的首次日期会随导入时间往后挪（这周一 / 下周一），
       所以按「星期几 + 开始时间 + 结束时间」去重，不能拿具体日期当键。 */
    const evKey = (e, old) => {
      const rep = old
        ? (e.repeat && (e.repeat.weekly ? 'W' : e.repeat.biweekly ? 'B' : ''))
        : (e.weekly ? 'W' : e.biweekly ? 'B' : '');
      return [e.title.trim(), rep ? rep + U.weekday(e.date) : e.date, e.start, e.end].join('|');
    };
    const seenEv = new Set(DB.state.events.filter(e => !e.auto).map(e => evKey(e, true)));
    const oldEvs = DB.state.events.filter(e => !e.auto);
    const seenTk = new Set(DB.state.tasks.map(t => t.title.trim() + '|' + (t.due || '')));
    const seenNt = new Set(DB.state.notes.map(n => n.title.trim()));
    const seenCs = new Set((DB.state.profile.constraints || []).map(c => [Number(c.day), c.start, c.end].join('|')));
    let dup = 0, near = 0;
    items.events = items.events.filter(e => {
      const k = evKey(e, false);
      if (seenEv.has(k)) { dup++; return false; }
      /* 同名、同一天，但时间被改过：不是重复，却很像同一条。
         标出来让人在预览里自己决定，避免导一次多出一条“幽灵日程”。 */
      const sameDay = x => e.weekly ? U.weekday(x.date) === U.weekday(e.date) : x.date === e.date;
      const twin = oldEvs.find(x => x.title.trim() === e.title.trim() && sameDay(x));
      if (twin) near++;
      seenEv.add(k); return true;
    });
    items.tasks = items.tasks.filter(t => {
      const k = t.title.trim() + '|' + (t.due || '');
      if (seenTk.has(k)) { dup++; return false; }
      seenTk.add(k); return true;
    });
    items.notes = items.notes.filter(n => {
      const k = n.title.trim();
      if (seenNt.has(k)) { dup++; return false; }
      seenNt.add(k); return true;
    });
    items.constraints = items.constraints.filter(c => {
      const k = [Number(c.day), c.start, c.end].join('|');
      if (seenCs.has(k)) { dup++; return false; }
      seenCs.add(k); return true;
    });
    items.dup = dup;
    items.near = near;
    return items;
  };

  /* ---------------- 进度条 ---------------- */
  let statusEl = null, statusTimer = null;
  const status = (lines, done) => {
    if (!document.body) return;
    if (!statusEl) {
      statusEl = document.createElement('div');
      statusEl.className = 'ig-status';
      document.body.appendChild(statusEl);
    }
    statusEl.innerHTML = lines.map(l => `<div class="ig-s-row${l.err ? ' err' : ''}">${l.spin ? '<i class="ig-spin"></i>' : (l.err ? '<i class="ig-dot err"></i>' : '<i class="ig-dot ok"></i>')}<span>${U.esc(l.text)}</span></div>`).join('');
    statusEl.classList.add('on');
    clearTimeout(statusTimer);
    if (done) statusTimer = setTimeout(() => { statusEl.classList.remove('on'); }, 2600);
  };
  const hideStatus = () => { if (statusEl) { statusEl.classList.remove('on'); clearTimeout(statusTimer); } };

  /* 勾选清单：`- [ ] 写报告 明天 2小时` 这种格式不走模型，本地按行拆成任务/日程。
     只认明确的清单符号，普通正文里的短横线不会被误当成任务。 */
  const checklistParse = (doc) => {
    if (!doc || doc.kind !== 'text' || typeof Dock === 'undefined' || !Dock.localQuick) return null;
    const lines = String(doc.text || '').split(/\r?\n/);
    const picked = [];
    lines.forEach(line => {
      const m = line.match(/^\s*(?:[-*+]|\d+[.)]|□|☐)\s+(?:\[([ xX])\]\s*)?(.+)$/);
      if (!m) return;
      if (String(m[1] || '').toLowerCase() === 'x') return; /* 已经勾掉的，不再建一遍 */
      const body = String(m[2] || '').trim();
      if (body.length < 2) return;
      const asEvent = /(开会|会议|组会|上课|考试|面试|讲座|聚会|活动|看病|约见|面谈)/.test(body)
        && /(点|[:：]\s*\d|上午|下午|晚上|中午)/.test(body);
      const acts = Dock.localQuick((asEvent ? '新建日程 ' : '新建任务 ') + body) || [];
      const a = acts.find(x => x && x.type === (asEvent ? 'event' : 'task'));
      if (a) picked.push(a);
    });
    if (picked.length < 2) {
      /* CSV / TSV 作业表：表头能认出「任务 + 截止/时长」时本地直接拆，不消耗模型额度 */
      const firstAt = lines.findIndex(x => String(x || '').trim());
      if (firstAt >= 0) {
        const headLine = lines[firstAt];
        const delim = headLine.indexOf('\t') >= 0 ? '\t' : ',';
        const parseLine = (line) => {
          const out = [];
          let cur = '', q = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
              if (q && line[i + 1] === '"') { cur += '"'; i++; }
              else q = !q;
            } else if (ch === delim && !q) { out.push(cur); cur = ''; }
            else cur += ch;
          }
          out.push(cur);
          return out.map(x => String(x || '').trim());
        };
        const head = parseLine(headLine).map(x => x.toLowerCase());
        const findCol = (re) => head.findIndex(h => re.test(h));
        const ti = findCol(/(任务|作业|事项|标题|名称|内容)/);
        const di = findCol(/(截止|日期|到期|ddl|deadline)/);
        const ei = findCol(/(时长|预计|耗时|分钟|小时)/);
        const si = findCol(/(开始|起始|start)/);
        const eni = findCol(/(结束|end)/);
        const pi = findCol(/(地点|教室|场地|location|place|room)/);
        const parseDate = (raw) => {
          const v = String(raw || '').trim();
          if (!v) return '';
          return /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(v) ? Dock.normDate(v) : (Dock.parseRelDate(v) || Dock.normDate(v));
        };
        /* 日程表：日期 + 开始 + 结束 + 事项，本地先摊成日程 */
        if (ti >= 0 && di >= 0 && si >= 0) {
          const rows = [];
          for (let i = firstAt + 1; i < lines.length && rows.length < 60; i++) {
            if (!String(lines[i] || '').trim()) continue;
            const cells = parseLine(lines[i]);
            const title = String(cells[ti] || '').replace(/^["']|["']$/g, '').trim();
            const date = parseDate(cells[di]);
            const start = Dock.normTime(cells[si] || '');
            if (title.length < 2 || !date || !start) continue;
            let end = eni >= 0 ? Dock.normTime(cells[eni] || '') : '';
            if (!end || U.toMin(end) <= U.toMin(start)) end = U.toTime(U.toMin(start) + 60);
            rows.push({ title: title.slice(0, 60), date, start, end, place: pi >= 0 ? String(cells[pi] || '').slice(0, 40) : '', category: /课|考试|讲座/.test(title) ? '课程' : /会|讨论|面谈/.test(title) ? '会议' : '安排' });
          }
          if (rows.length >= 2) {
            return { summary: `从日程表读到 ${rows.length} 条`, events: rows, tasks: [], notes: [], constraints: [] };
          }
        }
        if (ti >= 0 && (di >= 0 || ei >= 0)) {
          const hourHead = ei >= 0 && /小时|hour|h\)/i.test(head[ei]);
          const rows = [];
          for (let i = firstAt + 1; i < lines.length && rows.length < 60; i++) {
            if (!String(lines[i] || '').trim()) continue;
            const cells = parseLine(lines[i]);
            const title = String(cells[ti] || '').replace(/^["']|["']$/g, '').trim();
            if (title.length < 2) continue;
            let due = '';
            if (di >= 0 && cells[di]) {
              const raw = String(cells[di]).trim();
              due = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(raw) ? Dock.normDate(raw) : (Dock.parseRelDate(raw) || Dock.normDate(raw));
            }
            let est = 60;
            if (ei >= 0 && cells[ei]) {
              const raw = String(cells[ei]).trim();
              const n = parseFloat(raw.replace(/[^\d.]/g, ''));
              if (isFinite(n) && n > 0) {
                const asHour = /小时|hour|h/i.test(raw) || hourHead;
                est = Math.max(5, Math.min(2880, Math.round(asHour ? n * 60 : n)));
              }
            }
            rows.push({ title: title.slice(0, 80), due: due || '', est: est, priority: 2 });
          }
          if (rows.length >= 2) {
            return { summary: `从表格读到 ${rows.length} 条`, events: [], tasks: rows, notes: [], constraints: [] };
          }
        }
      }
      /* 普通正文：没有勾选符号，但一行就是一件事时也本地先试一遍，不联网也能排上 */
      if (!picked.length) {
        const raw = [];
        lines.forEach(line => {
          const body = String(line || '').replace(/^[\s>*#\-–—]+/, '').trim();
          if (body.length < 4 || body.length > 120) return;
          if (/^[\|\-:\s]+$/.test(body) || /\t/.test(body)) return;
          const hasWhen = /(今天|明天|后天|大后天|周[一二三四五六日天]|下周|下个月|\d{1,2}月\d{1,2}[日号]?|\d{1,2}[:：]\d{2}|\d{1,2}\s*点)/.test(body);
          if (!hasWhen) return;
          const isEvent = /(开会|会议|组会|上课|考试|面试|讲座|聚会|活动|看病|约见|面谈)/.test(body)
            && /(点|[:：]\s*\d|上午|下午|晚上|中午)/.test(body);
          const isTask = /(交|做|写|准备|复习|预习|背|练|提交|完成|整理|看|读|买|取|还|报名|打卡)/.test(body);
          if (!isEvent && !isTask) return;
          const acts = Dock.localQuick((isEvent ? '新建日程 ' : '新建任务 ') + body, true) || [];
          const a = acts.find(x => x && x.type === (isEvent ? 'event' : 'task'));
          if (a) raw.push(a);
        });
        if (raw.length) {
          const parsed = { summary: `从正文读到 ${raw.length} 条`, events: [], tasks: [], notes: [], constraints: [] };
          raw.forEach(a => {
            if (a.type === 'event') parsed.events.push({
              title: a.title, date: a.date, start: a.start, end: a.end, place: a.place || '',
              category: a.category || '安排', weekly: !!a.repeatWeekly, biweekly: !!a.repeatBiweekly, until: ''
            });
            else parsed.tasks.push({
              title: a.title, course: '', est: a.est || 60, due: a.due || '', priority: a.priority == null ? 2 : a.priority,
              repeat: a.repeat || '', repeatUntil: a.repeatUntil || '', desc: ''
            });
          });
          return parsed;
        }
      }
      return null;
    }
    const parsed = { summary: `从清单读到 ${picked.length} 条`, events: [], tasks: [], notes: [], constraints: [] };
    picked.forEach(a => {
      if (a.type === 'task') {
        parsed.tasks.push({
          title: a.title, due: a.due, est: a.est, priority: a.priority,
          repeat: a.repeat || '', repeatUntil: a.repeatUntil || ''
        });
      } else {
        parsed.events.push({
          title: a.title, date: a.date, start: a.start, end: a.end,
          category: a.category || '其他', weekly: !!a.repeatWeekly, biweekly: !!a.repeatBiweekly
        });
      }
    });
    return parsed;
  };

  /* ---------------- 主流程 ---------------- */
  let running = false;

  const handleFiles = async (fileList, limit) => {
    const cap = Math.max(1, Math.min(Number(limit) || MAX_FILES, FOLDER_MAX));
    const files = Array.prototype.slice.call(fileList || []).slice(0, cap);
    if (!files.length) return;
    if (running) { U.toast('上一批还在处理，稍等一下', 'warn'); return; }
    running = true;

    const rows = files.map(f => ({ name: f.name, state: '等待', spin: false }));
    const paint = () => status(rows.map(r => ({ text: r.name + (r.state !== '完成' ? ' · ' + r.state : ''), spin: !!r.spin, err: !!r.err })));
    paint();

    const parsedAll = { summary: '', events: [], tasks: [], notes: [], constraints: [] };
    let by = '';
    const failed = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i], r = rows[i];
      r.spin = true; r.state = '准备'; paint();
      try {
        const doc = await readOne(f, (step) => { r.state = step; paint(); });
        if (!doc.text && !doc.images.length) throw new Error('没读到内容');
        if (doc.text.length > MAX_TEXT) r.state = '内容较长，只读前面一部分';
        paint();
        let one;
        const quickCheck = checklistParse(doc);
        if (quickCheck) {
          one = normalize(quickCheck, f.name, doc.text);
          by = '本地规则（勾选/正文/表格，未用模型）';
        }
        if (!one) try {
          const res = await aiParse(doc, (step) => { r.state = step; paint(); });
          by = res.by || by;
          one = normalize(res.parsed, f.name, doc.text);
        } catch (e) {
          /* 有文字就先用本地规则兜底：模型临时挂了、返回空、格式不对，也先把能读的读进来；
             纯图片/视频没有文字，本地兜底不了，才把错误交给用户。 */
          if (doc.text) {
            one = normalize(localParse(doc), f.name, doc.text);
            by = '本地规则（模型这次没用上）';
          } else throw e;
        }
        /* 日历文件里每条都是某一天的具体安排，别被理解成每周重复 */
        if (doc.ics) one.events.forEach(e => { e.weekly = false; });
        parsedAll.events = parsedAll.events.concat(one.events);
        parsedAll.tasks = parsedAll.tasks.concat(one.tasks);
        parsedAll.notes = parsedAll.notes.concat(one.notes);
        parsedAll.constraints = parsedAll.constraints.concat(one.constraints);
        if (one.summary) parsedAll.summary = parsedAll.summary ? parsedAll.summary + '；' + one.summary : one.summary;
        r.spin = false; r.state = `完成（日程 ${one.events.length} · 任务 ${one.tasks.length}${one.notes.length ? ' · 事项 ' + one.notes.length : ''}）`;
      } catch (e) {
        r.spin = false; r.err = true;
        r.state = String(e.message || e).slice(0, 80);
        failed.push({ name: f.name, why: String(e.message || e), file: f });
      }
      paint();
    }

    const merged = dedupe(parsedAll);
    const total = merged.events.length + merged.tasks.length + merged.notes.length + merged.constraints.length;
    status(rows.map(r => ({ text: r.name + ' · ' + r.state, err: !!r.err })), true);
    running = false;

    if (!total) {
      U.toast(failed.length ? '这批文件没读出安排，看下面的提示' : '没找到日程或任务，试试更清楚的表格或截图', 'warn');
      if (failed.length) showFail(failed);
      return;
    }
    showPreview(merged, { by: by || '本地规则', files: files.map(f => f.name), failed, dup: merged.dup || 0, near: merged.near || 0 });
  };

  const showFail = (failed) => {
    const files = failed.map(f => f.file).filter(Boolean);
    const hint = (why) => {
      const t = String(why || '');
      if (/大|超过|limit|size/i.test(t)) return '文件太大：拆成几个小文件，或先把图片压小再试。';
      if (/密码|加密|password|encrypt/i.test(t)) return '先去密码/解除保护，再重新拖进来。';
      if (/格式|不支持|unsupported|unknown/i.test(t)) return '换一种格式：另存为 PDF / DOCX / CSV，或直接截图。';
      if (/扫描|OCR|识别/i.test(t)) return '拍清楚一点、裁掉无关部分，或换一张更正的图。';
      if (/网络|超时|timeout|fetch|模型|API/i.test(t)) return '模型这会儿不通：等半分钟重试，或先存成 CSV / 图片再试。';
      return '点「重试这几个」；还不行就另存为 PDF / CSV，或截一张更清楚的图。';
    };
    U.modal({
      title: '这几个文件没读成',
      body: `<div class="ig-fail">${failed.map(f => `<div class="ig-fail-row"><b>${U.esc(f.name)}</b><span>${U.esc(f.why)}</span><em>${U.esc(hint(f.why))}</em></div>`).join('')}</div>
        <p class="muted" style="font-size:12.5px;margin-top:12px;line-height:1.8">能读的：txt / md / csv / tsv / json / html / ics / eml 邮件 / mhtml 网页存档 / docx / docm / xlsx / xlsb / xlsm / pptx / pptm / pdf / Apple pages numbers key（读预览 PDF）/ zip / rar / 7z / tar.gz 资料包 / 旧版 doc xls ppt / WPS wps et dps / LibreOffice odt ods odp / OFD 版式文档 / XMind 思维导图 / 图片（png jpg webp avif svg heic tif）/ 视频（mp4 mov webm，抽画面看）/ 音频（mp3 wav m4a m4b ogg opus，讯飞听写）。<br>
        旧版 .doc / .xls / .ppt 和 WPS 的 .wps / .et / .dps，只要这台电脑装了 Word / Excel / PowerPoint 或 WPS，也会自动读成文字。<br>
        读不了的：苹果 Numbers / Pages / Key、加密文件、超过 64 MB 的旧版 Office。截图、拍照、微信里存的图都可以直接丢。</p>`,
      footer: `${files.length ? '<button class="btn" data-retry-fails>重试这几个</button>' : ''}
               <button class="btn" data-fail-pick>换几个文件</button>
               <button class="btn btn-primary" data-modal-close>知道了</button>`,
      onMount: (mask, close) => {
        const retry = mask.querySelector('[data-retry-fails]');
        if (retry) retry.onclick = () => { close(); handleFiles(files, FOLDER_MAX); };
        const pickBtn = mask.querySelector('[data-fail-pick]');
        if (pickBtn) pickBtn.onclick = () => { close(); pick(); };
      }
    });
  };

  /* ---------------- 预览：让你先看一眼再决定 ---------------- */
  const showPreview = (data, meta) => {
    const rows = [];
    const pushRow = (it) => { rows.push(it); return rows.length - 1; };

    data.events.forEach(e => pushRow(e));
    data.tasks.forEach(t => pushRow(t));
    data.constraints.forEach(c => pushRow(c));
    data.notes.forEach(n => pushRow(n));

    const evCount = data.events.length, tkCount = data.tasks.length;
    const totalEst = data.tasks.reduce((s, t) => s + t.est, 0);
    const avail = availability(data.tasks.length ? Math.max(3, Math.min(14, DB.state.settings.planHorizon || 14)) : 7);

    const rowHTML = (it, i) => {
      const badge = `<i class="ig-k ${it.kind}">${KIND_NAME[it.kind]}</i>`;
      const from = it.src ? `<button type="button" class="ig-from" data-ig-src="${U.esc(it.src)}" title="只看来自「${U.esc(it.src)}」的内容" style="border:0;background:none;padding:0;cursor:pointer;font:inherit;font-size:11px;color:var(--muted);margin-left:8px;white-space:nowrap;text-decoration:underline dotted">${U.esc(String(it.src).slice(-30))}</button>` : '';
      if (it.kind === 'event') {
        return `<div class="ig-row" data-i="${i}" data-until="${U.esc(it.until || '')}" data-biweekly="${it.biweekly ? '1' : '0'}">
          <input type="checkbox" checked>
          ${badge}
          <button class="ig-del" type="button" data-del title="这条不要了">×</button>
          <div class="ig-b">
            <input class="ig-t" value="${U.esc(it.title)}">${from}
            <div class="ig-m">
              <input class="ig-d" type="date" value="${U.esc(it.date)}">
              <input class="ig-s" type="time" value="${U.esc(it.start)}">
              <span class="ig-dash">–</span>
              <input class="ig-e" type="time" value="${U.esc(it.end)}">
              <input class="ig-p" placeholder="地点" value="${U.esc(it.place)}">
              <label class="ig-wk"><input type="checkbox" class="ig-weekly" ${it.weekly ? 'checked' : ''}>每周</label>
              ${it.biweekly ? '<span class="ig-tag">每两周</span>' : ''}
              ${it.weekly && it.until ? `<span class="ig-tag">重复到 ${U.fmtShort(it.until)}</span>` : ''}
              ${it.cross ? `<span class="ig-tag">跨天 · 结束已截到 23:59</span>` : ''}${it.allDay ? `<span class="ig-tag">全天</span>` : ''}
              ${it._clash && it._clash.length ? `<span class="ig-clash">和「${U.esc(it._clash[0])}」时间重叠</span><button class="ig-shift" type="button" data-shift>错开到最近空档</button>` : ''}
            </div>
          </div>
        </div>`;
      }
      if (it.kind === 'task') {
        return `<div class="ig-row" data-i="${i}">
          <input type="checkbox" checked>
          ${badge}
          <button class="ig-del" type="button" data-del title="这条不要了">×</button>
          <div class="ig-b">
            <input class="ig-t" value="${U.esc(it.title)}">${from}
            <div class="ig-m">
              <input class="ig-est" type="number" min="5" step="5" value="${U.esc(it.est)}"><span class="ig-unit">分钟</span>
              <span class="ig-lab">截止</span><input class="ig-due" type="date" value="${U.esc(it.due || '')}">
              <select class="ig-pri">${[0, 1, 2].map(p => `<option value="${p}"${it.priority === p ? ' selected' : ''}>${['高', '中', '低'][p]}优先</option>`).join('')}</select>
              <input class="ig-course" placeholder="归类（课程）" value="${U.esc(it.course)}">
              ${it.repeat ? `<span class="ig-tag">${({ daily: '每天', weekdays: '工作日', weekly: '每周', biweekly: '每两周', monthly: '每月' }[it.repeat] || '')}重复${it.repeatUntil ? '到 ' + U.fmtShort(it.repeatUntil) : ''}</span>` : ''}
            </div>
          </div>
        </div>`;
      }
      if (it.kind === 'constraint') {
        return `<div class="ig-row" data-i="${i}">
          <input type="checkbox" checked>
          ${badge}
          <button class="ig-del" type="button" data-del title="这条不要了">×</button>
          <div class="ig-b">
            <input class="ig-t" value="${U.esc(it.label)}">${from}
            <div class="ig-m">
              <select class="ig-day">${U.WD.map((w, d) => `<option value="${d}"${it.day === d ? ' selected' : ''}>${w}</option>`).join('')}</select>
              <input class="ig-s" type="time" value="${U.esc(it.start)}"><span class="ig-dash">–</span><input class="ig-e" type="time" value="${U.esc(it.end)}">
              <span class="ig-lab">每周固定，排期会绕开</span>
            </div>
          </div>
        </div>`;
      }
      return `<div class="ig-row" data-i="${i}">
        <input type="checkbox" checked>
        ${badge}
        <button class="ig-del" type="button" data-del title="这条不要了">×</button>
        <div class="ig-b">
          <input class="ig-t" value="${U.esc(it.title)}">${from}
          <textarea class="ig-c" rows="2" placeholder="内容">${U.esc(it.content)}</textarea>
        </div>
      </div>`;
    };

    /* 和已有日程撞不撞（周重复的按星期几比） */
    data.events.forEach(ev => {
      ev._clash = DB.state.events.filter(e => !e.auto).filter(e => {
        const sameDay = ev.weekly ? (U.weekday(e.date) === U.weekday(ev.date)) : (e.date === ev.date);
        return sameDay && U.toMin(ev.start) < U.toMin(e.end) && U.toMin(e.start) < U.toMin(ev.end);
      }).map(e => e.title + ' ' + e.start);
    });
    const clashN0 = data.events.filter(e => e._clash.length).length;
    let clashN = clashN0;

    /* 投喂后自动入库：条目不多、没有撞车、没有读失败时直接进，省掉每次确认。
       设置里可以关掉；入库后仍可在提示条上撤销。 */
    const autoOn = (DB.state.settings.autoIngest !== false);
    /* 可选：撞车时先在当天找空档，全部能错开就直接入库；默认关，避免把课表硬挪走 */
    if (autoOn && DB.state.settings.autoShiftClash === true && clashN > 0) {
      const used = [];
      let ok = true;
      const trial = data.events.map(e => Object.assign({}, e));
      for (const ev of trial) {
        const dur = Math.max(10, U.toMin(ev.end) - U.toMin(ev.start));
        if (ev._clash && ev._clash.length) {
          const slot = freeSlot(ev.date, ev.start, dur, used);
          if (!slot) { ok = false; break; }
          ev.start = slot[0];
          ev.end = slot[1];
          ev._clash = [];
        }
        used.push([U.toMin(ev.start), U.toMin(ev.end)]);
      }
      if (ok) {
        trial.forEach((e, i) => {
          data.events[i].start = e.start;
          data.events[i].end = e.end;
          data.events[i]._clash = [];
        });
        clashN = 0;
      }
    }
    const autoSafe = autoOn && !clashN && !(meta.failed && meta.failed.length) && rows.length <= 40
      && data.events.every(e => e.title && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '') && e.start && e.end && U.toMin(e.end) - U.toMin(e.start) >= 10)
      && data.tasks.every(t => t.title && t.est > 0)
      && data.notes.every(n => n.title);
    if (autoSafe) {
      apply(rows.slice(), Object.assign({}, meta, { auto: true }));
      return null;
    }

    const FOLD = 8;
    const listHTML = [];
    let lastKind = '';
    rows.forEach((it, i) => {
      if (it.kind !== lastKind) {
        lastKind = it.kind;
        const cn = rows.filter(x => x.kind === it.kind).length;
        listHTML.push(`<div class="ig-group"><span>${KIND_NAME[it.kind]} · ${cn}</span></div>`);
      }
      const html = rowHTML(it, i);
      listHTML.push(i >= FOLD ? html.replace('class="ig-row"', 'class="ig-row ig-fold"') : html);
    });

    const head =
      `<div class="ig-top">
        <div class="ig-sum">${U.esc(data.summary || '读到的安排如下，确认一下再入库')}</div>
        <div class="ig-metrics">
          <span class="ig-chip">日程 <b>${evCount}</b></span>
          <span class="ig-chip">任务 <b>${tkCount}</b>${totalEst ? ' · 共 <b>' + U.fmtDur(totalEst) + '</b>' : ''}</span>
          ${data.notes.length ? `<span class="ig-chip">事项 <b>${data.notes.length}</b></span>` : ''}
          ${data.constraints.length ? `<span class="ig-chip">固定占用 <b>${data.constraints.length}</b></span>` : ''}
          ${meta.dup ? `<span class="ig-chip warn">已跳过 ${meta.dup} 条重复</span>` : ''}
          ${meta.near ? `<span class="ig-chip warn" title="同名、同一天但时间变了。确认是更新就取消勾选旧的那条，或导入后手动删掉旧日程">${meta.near} 条同名日程时间不同</span>` : ''}
          ${clashN ? `<span class="ig-chip warn">${clashN} 段和已有日程撞了</span>` : ''}
        </div>
        ${tkCount ? `<div class="ig-fit ${avail.free >= totalEst ? 'ok' : 'bad'}">
          ${avail.free >= totalEst
            ? `未来 ${avail.days} 天还有 <b>${U.fmtDur(avail.free)}</b> 空档，这批任务要 ${U.fmtDur(totalEst)}，排得下。`
            : `未来 ${avail.days} 天只有 <b>${U.fmtDur(avail.free)}</b> 空档，这批任务要 ${U.fmtDur(totalEst)}，差 ${U.fmtDur(totalEst - avail.free)}——加入后会自动挤进最近的空档，也可以先调大每日上限。<button class="ig-fit-btn" type="button" data-ig-cap>每日上限 +2 小时</button>`}
        </div>` : ''}
        <div class="ig-by">来源：${U.esc(meta.files.join('、'))} · 理解：${U.esc(meta.by)}</div>
      </div>`;

    const body = `<div class="ig-wrap">${head}
      <div class="ig-tools">
        <label class="ig-all"><input type="checkbox" data-ig-all checked>全选</label>
        ${meta.failed && meta.failed.length ? `<button class="btn btn-sm" type="button" data-ig-fails>${meta.failed.length} 个没读成，看看</button>` : ''}
        <span class="small muted" data-ig-srcbar></span>
        <span class="muted">不合的取消勾选，或者点右边 × 直接删掉这一行</span>
      </div>
      <div class="ig-list">${listHTML.join('')}</div>
      ${rows.length > FOLD ? `<button class="btn btn-sm ig-more" data-ig-more>展开其余 ${rows.length - FOLD} 条</button>` : ''}
    </div>`;
    const footer = `<div class="row-between" style="width:100%">
        <span class="muted" style="font-size:12px">取消勾选的不入库 · 标题和时间都能直接改</span>
        <span class="row">
          ${clashN ? `<button class="btn" data-ig-shiftall>${clashN} 段撞车，全部错开</button><button class="btn" data-ig-shiftapply>全部错开并加入</button>` : ''}
          <button class="btn" data-modal-close>取消</button>
          <button class="btn btn-primary" data-ig-apply>加入并重排</button>
        </span>
      </div>`;

    const m = U.modal({ title: '读到了这些，确认一下', body, footer, wide: true, onMount: (mask, close) => {
      let onlySrc = '';
      const all = mask.querySelector('[data-ig-all]');
      const bar = mask.querySelector('[data-ig-srcbar]');
      const visibleRows = () => U.$$('.ig-row', mask).filter(el => el.style.display !== 'none');
      /* 批量错开：给「全部错开」和「错开并加入」共用，避免两个按钮各算一套 used 区间 */
      const shiftAllClashes = () => {
        const used = [];
        let moved = 0, failed = 0;
        visibleRows().forEach(row => {
          const badge = row.querySelector('.ig-clash');
          if (!badge) return;
          const g = s => row.querySelector(s);
          const d = g('.ig-d').value || U.todayISO();
          const s0 = g('.ig-s').value || '09:00';
          const e0 = g('.ig-e').value || '10:00';
          const dur = Math.max(15, U.toMin(e0) - U.toMin(s0));
          const slot = freeSlot(d, s0, dur, used);
          if (!slot) { failed++; return; }
          g('.ig-s').value = slot[0];
          g('.ig-e').value = slot[1];
          used.push([U.toMin(slot[0]), U.toMin(slot[1])]);
          badge.remove();
          const btn = row.querySelector('[data-shift]');
          if (btn) btn.remove();
          moved++;
        });
        return { moved, failed };
      };
      const syncAll = () => {
        if (!all) return;
        const cbs = visibleRows().map(el => el.querySelector('input[type=checkbox]')).filter(Boolean);
        all.checked = cbs.length > 0 && cbs.every(cb => cb.checked);
        all.indeterminate = cbs.some(cb => cb.checked) && !all.checked;
      };
      const applyFilter = () => {
        if (onlySrc) {
          U.$$('.ig-fold', mask).forEach(el => el.classList.remove('ig-fold'));
          const more = mask.querySelector('[data-ig-more]');
          if (more) more.style.display = 'none';
        }
        U.$$('.ig-row', mask).forEach(el => {
          const b = el.querySelector('[data-ig-src]');
          const src = b ? b.dataset.igSrc : '';
          el.style.display = !onlySrc || src === onlySrc ? '' : 'none';
        });
        const n = visibleRows().length;
        if (bar) bar.innerHTML = onlySrc
          ? `只看：<b>${U.esc(onlySrc)}</b>（${n} 条，入库也只入这些） <button type="button" class="btn btn-sm" data-ig-src-clear>显示全部</button>`
          : '';
        syncAll();
      };
      all.onchange = () => {
        visibleRows().forEach(el => { const cb = el.querySelector('input[type=checkbox]'); if (cb) cb.checked = all.checked; });
      };
      mask.addEventListener('change', e => {
        if (e.target.matches('.ig-row input[type=checkbox]')) syncAll();
      });
      mask.addEventListener('click', e => {
        const srcBtn = e.target.closest('[data-ig-src]');
        if (srcBtn) {
          e.preventDefault(); e.stopPropagation();
          onlySrc = onlySrc === srcBtn.dataset.igSrc ? '' : srcBtn.dataset.igSrc;
          applyFilter();
          return;
        }
        if (e.target.closest('[data-ig-src-clear]')) {
          e.preventDefault(); e.stopPropagation();
          onlySrc = '';
          applyFilter();
          return;
        }
        if (e.target.closest('[data-ig-fails]')) {
          e.preventDefault(); e.stopPropagation();
          close();
          setTimeout(() => showFail(meta.failed || []), 30);
          return;
        }
        if (e.target.closest('[data-ig-shiftall]')) {
          e.preventDefault(); e.stopPropagation();
          const r = shiftAllClashes();
          U.toast(r.failed ? `挪了 ${r.moved} 段，还有 ${r.failed} 段这天没空档` : (r.moved ? `已把 ${r.moved} 段挪到空档，检查一下再入库` : '这天没有空档了，换个日期试试'), r.failed ? 'warn' : (r.moved ? 'ok' : 'warn'));
          return;
        }
        if (e.target.closest('[data-ig-shiftapply]')) {
          e.preventDefault(); e.stopPropagation();
          const r = shiftAllClashes();
          if (r.failed) {
            U.toast(`还有 ${r.failed} 段这天没空档，先手动改日期或时间`, 'warn', 4500);
            return;
          }
          if (!r.moved) {
            U.toast('没有需要错开的日程', 'warn');
            return;
          }
          const applyBtn = mask.querySelector('[data-ig-apply]');
          if (applyBtn) applyBtn.click();
          return;
        }
        if (e.target.closest('[data-shift]')) {
          e.preventDefault(); e.stopPropagation();
          const row = e.target.closest('.ig-row');
          if (!row) return;
          const g = s => row.querySelector(s);
          const d = g('.ig-d').value || U.todayISO();
          const s0 = g('.ig-s').value || '09:00';
          const e0 = g('.ig-e').value || '10:00';
          const dur = Math.max(15, U.toMin(e0) - U.toMin(s0));
          const slot = Ingest.freeSlot(d, s0, dur);
          if (!slot) { U.toast('这一天从早到晚都满了，换个日期试试', 'warn'); return; }
          g('.ig-s').value = slot[0];
          g('.ig-e').value = slot[1];
          const badge = row.querySelector('.ig-clash');
          const btn = row.querySelector('[data-shift]');
          if (badge) badge.remove();
          if (btn) btn.remove();
          U.toast(`挪到 ${slot[0]}–${slot[1]}，不撞了`, 'ok');
          return;
        }
        const del = e.target.closest('[data-del]');
        if (del) {
          e.preventDefault(); e.stopPropagation();
          const row = del.closest('.ig-row');
          if (row) row.remove();
          const left = U.$$('.ig-row', mask).length;
          const btn = mask.querySelector('[data-ig-apply]');
          if (btn) btn.disabled = !left;
          return;
        }
        if (e.target.closest('[data-ig-more]')) {
          U.$$('.ig-fold', mask).forEach(el => el.classList.remove('ig-fold'));
          e.target.closest('[data-ig-more]').remove();
        }
        if (e.target.closest('[data-ig-cap]')) {
          const cap = (DB.state.settings.dailyStudyMax || 240);
          DB.state.settings.dailyStudyMax = Math.min(720, cap + 120);
          DB.commit();
          const a2 = availability(avail.days);
          const bar = mask.querySelector('.ig-fit');
          if (bar) {
            bar.className = 'ig-fit ' + (a2.free >= totalEst ? 'ok' : 'bad');
            bar.innerHTML = a2.free >= totalEst
              ? `每日上限调到 ${DB.state.settings.dailyStudyMax} 分钟后，未来 ${a2.days} 天有 <b>${U.fmtDur(a2.free)}</b> 空档，这批任务要 ${U.fmtDur(totalEst)}，排得下。`
              : `每日上限已经到 ${DB.state.settings.dailyStudyMax} 分钟，未来 ${a2.days} 天共 <b>${U.fmtDur(a2.free)}</b>，还差 ${U.fmtDur(totalEst - a2.free)}。`;
          }
          U.toast('每日上限改为 ' + DB.state.settings.dailyStudyMax + ' 分钟', 'ok');
        }
      });
      mask.querySelector('[data-ig-apply]').onclick = () => {
        const picked = readPreview(mask, rows);
        close();
        apply(picked, meta);
      };
    } });
    return m;
  };

  const readPreview = (mask, rows) => {
    const picked = [];
    U.$$('.ig-row', mask).forEach(el => {
      if (el.style.display === 'none') return; /* 点了「只看某份文件」时，隐藏的行不参与本次入库 */
      const cb = el.querySelector('input[type=checkbox]');
      if (!cb || !cb.checked) return;
      const i = Number(el.dataset.i);
      const base = rows[i];
      const g = s => { const x = el.querySelector(s); return x ? x.value : ''; };
      if (base.kind === 'event') {
        picked.push(Object.assign({}, base, {
          title: g('.ig-t').slice(0, 60), date: g('.ig-d') || base.date,
          start: g('.ig-s') || base.start, end: g('.ig-e') || base.end,
          place: g('.ig-p'), weekly: !!el.querySelector('.ig-weekly').checked, biweekly: el.dataset.biweekly === '1' && !el.querySelector('.ig-weekly').checked, until: el.dataset.until || base.until || ''
        }));
      } else if (base.kind === 'task') {
        picked.push(Object.assign({}, base, {
          title: g('.ig-t').slice(0, 80), est: Math.max(5, Number(g('.ig-est')) || 60),
          due: g('.ig-due'), priority: Number(g('.ig-pri')) || 0, course: g('.ig-course') || '通用'
        }));
      } else if (base.kind === 'constraint') {
        picked.push(Object.assign({}, base, {
          label: g('.ig-t').slice(0, 20), day: Number(g('.ig-day')) || 0, start: g('.ig-s'), end: g('.ig-e')
        }));
      } else {
        picked.push(Object.assign({}, base, { title: g('.ig-t').slice(0, 60), content: g('.ig-c').slice(0, 900) }));
      }
    });
    return picked;
  };

  /* 未来 N 天共多少空档（分钟） */
  const availability = (days) => {
    const t = U.todayISO();
    let free = 0;
    for (let i = 0; i < days; i++) {
      try { Planner.freeSlots(U.addDays(t, i)).forEach(([a, b]) => { free += (b - a); }); } catch (e) { }
    }
    const cap = (DB.state.settings.dailyStudyMax || 240) * days;
    return { days, free: Math.min(free, cap) };
  };

  /* ---------------- 入库 ---------------- */
  const apply = (items, meta) => {
    const before = DB.snapshot();
    let nEv = 0, nTk = 0, nNt = 0, nCs = 0;

    items.forEach(it => {
      if (it.kind === 'event') {
        const until = normDate(it.until);
        const repeat = it.weekly
          ? { weekly: true, until: (until && until >= it.date) ? until : U.addDays(it.date, 180) }
          : it.biweekly
            ? { biweekly: true, until: (until && until >= it.date) ? until : U.addDays(it.date, 180) }
            : null;
        DB.addEvent({
          title: it.title, date: it.date, start: it.start, end: it.end,
          place: it.place || '', type: it.category || '其他',
          note: '来自 ' + it.src, repeat, src: it.src
        });
        nEv++;
      } else if (it.kind === 'task') {
        const repUntil = normDate(it.repeatUntil);
        const baseDay = it.due || U.todayISO();
        DB.addTask({
          title: it.title, course: it.course || '通用', est: Math.round(it.est),
          due: it.due || '', priority: it.priority, steps: [], src: it.src, desc: it.desc || '',
          repeat: it.repeat || '', repeatUntil: it.repeat ? ((repUntil && repUntil >= baseDay) ? repUntil : U.addDays(baseDay, 180)) : ''
        });
        nTk++;
      } else if (it.kind === 'constraint') {
        DB.state.profile.constraints = DB.state.profile.constraints || [];
        DB.state.profile.constraints.push({ id: U.uid('cs'), day: it.day, start: it.start, end: it.end, label: it.label });
        nCs++;
      } else if (it.kind === 'note') {
        DB.addNote({ title: it.title, content: it.content, tags: ['资料'], priority: 1, due: '', src: it.src });
        nNt++;
      }
    });
    DB.commit();

    /* 记一笔投喂历史，回顾页和搜索都能翻到 */
    try {
      const files = (meta && meta.files) ? (Array.isArray(meta.files) ? meta.files.join('、') : String(meta.files)) : '';
      DB.logIngest({
        files: String(files || '粘贴进来的内容').slice(0, 120),
        by: (meta && meta.by) || '',
        summary: [nEv ? nEv + ' 日程' : '', nTk ? nTk + ' 任务' : '', nNt ? nNt + ' 事项' : ''].filter(Boolean).join(' · ') || '没有读出条目',
        ev: nEv, tk: nTk
      });
    } catch (e) { }

    const plan = Engine.replan({ manual: true, quiet: true });

    const parts = [];
    if (nEv) parts.push(nEv + ' 段日程');
    if (nTk) parts.push(nTk + ' 个任务');
    if (nNt) parts.push(nNt + ' 条事项');
    if (nCs) parts.push(nCs + ' 个固定占用');

    if (typeof App !== 'undefined' && !(meta && meta.auto)) {
      App.goto(nTk && !nEv ? 'study' : nEv ? 'calendar' : nNt ? 'notes' : 'plan');
      if (nEv) {
        const d = items.filter(x => x.kind === 'event').map(x => x.date).sort()[0];
        if (d && typeof ViewCalendar !== 'undefined') {
          ViewCalendar._sel = d; ViewCalendar._y = U.fromISO(d).getFullYear(); ViewCalendar._m = U.fromISO(d).getMonth();
          App.render();
        }
      }
    }

    const tail = plan ? `，已排进 ${plan.plan.items.length} 个自动排的块` : '';
    /* 顺口告一句这周哪天最满，方便你心里有数 */
    let busiest = '';
    try {
      let best = null;
      for (let i = 0; i < 7; i++) {
        const d = U.addDays(U.todayISO(), i);
        const mins = DB.state.events.filter(e => e.date === d).reduce((s, e) => s + Math.max(0, U.toMin(e.end) - U.toMin(e.start)), 0);
        if (!best || mins > best.mins) best = { d, mins };
      }
      if (best && best.mins >= 240) busiest = `，${U.WD[U.weekday(best.d)]}最满（${U.fmtDur(best.mins)}）`;
    } catch (e) { }
    const doneText = `已${meta && meta.auto ? '自动' : ''}加入：${parts.join(' · ')}${tail}${busiest}`;
    U.toast(doneText, 'ok');
    if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, doneText);
  };

  /* 把一个日程挪到当天最近的空档：返回 [开始, 结束] 或 null */
  const freeSlot = (date, start, dur, extra) => {
    let busy = DB.eventsOn(date).map(x => x.ev)
      /* 自动排出来的块也算占位。之前只避开手放日程，点「错开」时会落到自动安排上，真的会重叠 */
      .filter(e => e.start && e.end)
      .map(e => [U.toMin(e.start), U.toMin(e.end)]);
    if (Array.isArray(extra)) busy = busy.concat(extra);
    busy.sort((a, b) => a[0] - b[0]);
    const dayEnd = 23 * 60;
    let cur = Math.max(7 * 60, U.toMin(start) || 9 * 60);
    const step = 15;
    const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    for (let guard = 0; guard < 400 && cur + dur <= dayEnd; guard++) {
      const hit = busy.find(b => cur < b[1] && (cur + dur) > b[0]);
      if (!hit) return [hm(cur), hm(cur + dur)];
      cur = Math.ceil(hit[1] / step) * step;
    }
    return null;
  };

  /* ---------------- 入口 ---------------- */
  const pick = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = true;
    inp.accept = '.txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.xml,.yaml,.yml,.log,.srt,.vtt,.ics,.eml,.msg,.mhtml,.mht,.epub,.ofd,.xmind,.rtf,.doc,.docx,.docm,.xls,.xlsx,.xlsb,.xlsm,.ppt,.pptx,.pptm,.odt,.ods,.odp,.ott,.ots,.otp,.pdf,.zip,.rar,.7z,.tar,.gz,.tgz,.bz2,.xz,.png,.jpg,.jpeg,.jfif,.webp,.avif,.svg,.bmp,.gif,.heic,.heif,.tif,.tiff,.mp4,.mov,.m4v,.webm,.avi,.mkv,.mp3,.wav,.m4a,.m4b,.aac,.flac,.ogg,.opus,.wma,.et,.wps,.dps,.numbers,.pages,.key';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = () => { handleFiles(inp.files); inp.remove(); };
    inp.click();
  };

  /* 日历页专用：只挑 .ics，选完直接走导入预览，不会误选别的文件 */
  const pickIcs = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = true;
    inp.accept = '.ics,text/calendar';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = () => {
      const files = Array.prototype.slice.call(inp.files || []).filter(f => f && /\.ics$/i.test(f.name));
      inp.remove();
      if (!files.length) { U.toast('没选到 .ics 文件', 'warn'); return; }
      handleFiles(files);
    };
    inp.click();
  };

  /* 选一个资料夹：把里面能读的文件挑出来，最多一次读 18 个 */
  const pickFolder = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = true;
    inp.webkitdirectory = true;
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = () => {
      const all = Array.prototype.slice.call(inp.files || []).filter(f => f && READABLE_RE.test(f.name) && !/(^|\/)(\.DS_Store|Thumbs\.db)$/i.test(f.name));
      inp.remove();
      if (!all.length) { U.toast('这个资料夹里没有能读的文件（文档 / 表格 / 图片 / 视频都行）', 'warn', 5000); return; }
      if (all.length > FOLDER_MAX) U.toast(`资料夹里有 ${all.length} 个能读的文件，这次先读前 ${FOLDER_MAX} 个`, 'warn', 5000);
      handleFiles(all, FOLDER_MAX);
    };
    inp.click();
  };

  /* 把一段文字当成文件投喂（比如从聊天窗口复制来的通知） */
  const handleText = (text, name) => {
    const blob = new Blob([String(text)], { type: 'text/plain' });
    const f = new File([blob], name || ('粘贴的文本 ' + U.fmtShort(U.todayISO()) + '.txt'), { type: 'text/plain' });
    handleFiles([f]);
  };

  /* 剪贴板里的截图 */
  const handlePaste = (e) => {
    const dt = e.clipboardData;
    if (!dt) return false;
    const items = Array.prototype.slice.call(dt.items || []);
    const files = items.filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
    if (files.length) { e.preventDefault(); handleFiles(files); return true; }
    return false;
  };

  /* 链接也能喂：抓回网页正文，当成一份 txt 走同一条解析流水线 */
  const htmlToText = (html) => {
    const grab = (re) => { const m = html.match(re); return m ? m[1].replace(/\s+/g, ' ').trim() : ''; };
    const title = grab(/<title[^>]*>([\s\S]*?)<\/title>/i) || grab(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i);
    const desc = grab(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)
      || grab(/<meta[^>]+property=["']og:description["'][^>]*content=["']([^"']*)["']/i);
    let t = String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ');
    t = t.replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
    t = t.replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&mdash;/g, '—').replace(/&hellip;/g, '…');
    t = t.split('\n').map(s => s.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
    return { title, desc, text: t.slice(0, 9000) };
  };

  const readLink = async (raw) => {
    let url = String(raw || '').trim();
    if (!url) throw new Error('先粘个链接');
    if (!/^https?:\/\//i.test(url)) {
      if (!/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(url)) throw new Error('这不太像网址');
      url = 'https://' + url;
    }
    const isDesk = !!window.ZXT_DESKTOP;
    const base = (typeof LLM !== 'undefined' && LLM.proxyBase) ? LLM.proxyBase() : '';
    const target = isDesk ? base + '/fetch?url=' + encodeURIComponent(url) : url;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    let html = '';
    try {
      let res = await fetch(target, { signal: ctl.signal, headers: { Accept: 'text/html,application/xhtml+xml' } });
      if (!res.ok && isDesk && res.status === 404) {
        /* 老版本的 exe 没有 /fetch，退回直连（能不能成看目标站点的跨域设置） */
        res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'text/html,application/xhtml+xml' } });
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      html = await res.text();
    } finally { clearTimeout(timer); }
    const o = htmlToText(html);
    const host = (() => { try { return new URL(url).host; } catch (e) { return '网页'; } })();
    const body = [o.title ? '标题：' + o.title : '', o.desc ? '摘要：' + o.desc : '', '链接：' + url, '', o.text].filter(Boolean).join('\n');
    if (body.replace(/\s/g, '').length < 40) throw new Error('这一页几乎没有可读文字');
    return { name: ('网页-' + (o.title || host)).replace(/[\\/:*?"<>|]/g, '').slice(0, 60) + '.txt', text: body, url };
  };

  /* 直接截屏识别：全局热键和投喂面板里的按钮共用同一条路径 */
  const shot = () => {
    if (!window.ZxtDesk || !ZxtDesk.captureScreen) { U.toast('这个环境不能截屏，请用桌面版', 'warn'); return false; }
    ZxtDesk.captureScreen((b64, err) => {
      if (!b64 || err) { U.toast('没截到屏幕：' + (err || '未知原因'), 'warn'); return; }
      try {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const f = new File([arr], '截屏-' + U.todayISO() + '-' + Date.now() + '.png', { type: 'image/png' });
        handleFiles([f]);
      } catch (e) { U.toast('截图转不过来：' + (e.message || e), 'err'); }
    });
    return true;
  };

  /* 直接读剪贴板：复制课表、通知、聊天记录后，按热键就能读，不用先开面板 */
  const clip = () => {
    const go = (r) => {
      r = r || {};
      const mkFile = (name, b64) => {
        const arr = b64Bytes(b64);
        if (!arr.length) return null;
        return new File([arr], String(name || '剪贴板文件').replace(/[\\/:*?"<>|]/g, '_'), { type: '' });
      };
      if (r.kind === 'folder') {
        U.toast('复制的是文件夹：直接把文件夹拖进窗口，会自动读出里面的文件', 'warn', 5200);
        return;
      }
      if (r.kind === 'files') {
        const files = (r.files || []).map(x => mkFile(x.name, x.b64)).filter(Boolean);
        if (!files.length) { U.toast('剪贴板里的文件读不出来', 'warn'); return; }
        handleFiles(files, Math.min(18, files.length));
        return;
      }
      if (r.kind === 'image') {
        const arr = b64Bytes(r.b64);
        if (!arr.length) { U.toast('剪贴板里的图片读不出来', 'warn'); return; }
        const f = new File([arr], '剪贴板截图-' + U.todayISO() + '-' + Date.now() + '.png', { type: 'image/png' });
        handleFiles([f]);
        return;
      }
      if (r.kind === 'file') {
        const f = mkFile(r.name, r.b64);
        if (!f) { U.toast('剪贴板里的文件读不出来', 'warn'); return; }
        handleFiles([f]);
        return;
      }
      const txt = String(r.text || '');
      if (!txt.trim()) { U.toast('剪贴板是空的，先复制文字、截图或文件', 'warn'); return; }
      const f = new File([txt], '剪贴板-' + U.todayISO() + '.txt', { type: 'text/plain' });
      handleFiles([f]);
    };
    if (window.ZxtDesk && ZxtDesk.readClipboard) ZxtDesk.readClipboard(go);
    else if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(t => go({ kind: 'text', text: t })).catch(() => U.toast('读不到剪贴板，桌面版才行', 'warn'));
    else U.toast('这个环境读不到剪贴板', 'warn');
    return true;
  };

  const open = () => {
    U.modal({
      title: '丢点东西进来',
      wide: true,
      body: `<div class="ig-open">
        <div class="ig-drop" data-ig-pick>
          <b>把文件或资料夹拖到这儿，或者点一下选文件</b>
          <span>课表、会议通知、作业要求、截图、录屏都行 · 一次最多 ${MAX_FILES} 个；拖资料夹最多 ${FOLDER_MAX} 个</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;margin:10px 0 2px">
          <button class="btn" data-ig-folder>选一个资料夹</button>
          <span class="muted" style="font-size:12.5px">整个文件夹一起读，最多 ${FOLDER_MAX} 个能读的文件</span>
        </div>
        <div class="ig-link">
          <input type="text" id="igUrl" placeholder="也可以粘一个链接：教务通知、活动页、公众号文章、作业页面">
          <button class="btn" data-ig-url>读链接</button>
        </div>
        <div class="ig-types">
          <div><b>表格 / 文档</b><span>docx · xlsx · xlsm · pptx · pdf · zip 资料包 · ics · txt · md · csv</span></div>
          <div><b>图片</b><span>png · jpg · webp · heic（HEIC 请先导出 JPG）</span></div>
          <div><b>视频</b><span>mp4 · mov · webm，自动抽 6 帧看画面</span></div>
        </div>
        <p class="muted ig-tip">读完之后会先给你看一张清单：日期、时长、地点都能改，勾掉的不会入库。加入后整张行程表立刻重排。</p>
      </div>`,
      footer: `<span class="muted" style="font-size:12px">也可以直接把文件拖到窗口任意位置</span>
               ${window.ZxtDesk && ZxtDesk.captureScreen ? '<button class="btn" data-ig-shot title="把屏幕上正在看的课表、通知、PPT 截下来直接读">截屏识别</button>' : ''}
               <button class="btn" data-ig-clip title="先复制文字、截图或一批文件，点这里直接读进来">读剪贴板</button>
               <button class="btn" data-modal-close>关掉</button>
               <button class="btn btn-primary" data-ig-pick2>选文件</button>`,
      onMount: (mask, close) => {
        mask.querySelector('[data-ig-pick]').onclick = () => { close(); pick(); };
        mask.querySelector('[data-ig-pick2]').onclick = () => { close(); pick(); };
        const folderBtn = mask.querySelector('[data-ig-folder]');
        if (folderBtn) folderBtn.onclick = () => { close(); pickFolder(); };
        const clipBtn = mask.querySelector('[data-ig-clip]');
        if (clipBtn) clipBtn.onclick = () => { close(); clip(); };
        const shotBtn = mask.querySelector('[data-ig-shot]');
        if (shotBtn) shotBtn.onclick = () => { close(); shot(); };
        const runUrl = async () => {
          const inp = mask.querySelector('#igUrl');
          const v = inp ? inp.value.trim() : '';
          if (!v) { U.toast('先粘一个链接', 'warn'); if (inp) inp.focus(); return; }
          close();
          U.toast('正在打开这个链接…', 'ok', 4000);
          try {
            const one = await readLink(v);
            const f = new File([one.text], one.name, { type: 'text/plain' });
            handleFiles([f]);
          } catch (e) {
            const why = /abort/i.test(String(e)) ? '等太久了，页面没打开' : String(e.message || e);
            U.toast('链接没读开：' + why + '，先给你记一条', 'warn', 6000);
            try {
              const host = (() => { try { return new URL(/^https?:/i.test(v) ? v : 'https://' + v).host; } catch (_) { return '链接'; } })();
              DB.addNote({ title: '待读：' + host, content: String(v), tags: ['链接'], priority: 2, pinned: false, due: '' });
              App.render();
            } catch (_) { }
          }
        };
        const ub = mask.querySelector('[data-ig-url]');
        if (ub) ub.onclick = runUrl;
        const ui = mask.querySelector('#igUrl');
        if (ui) ui.addEventListener('keydown', e => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') { e.preventDefault(); runUrl(); } });
      }
    });
  };

  /* 窗口级拖放 */
  let dragDepth = 0;
  const readDirEntries = (reader) => new Promise((resolve, reject) => {
    const all = [];
    const step = () => reader.readEntries(batch => {
      if (!batch || !batch.length) { resolve(all); return; }
      all.push.apply(all, batch);
      if (all.length > 240) { resolve(all); return; }
      step();
    }, reject);
    step();
  });
  const collectEntry = async (entry, out, cap) => {
    if (!entry || out.length >= cap) return;
    if (entry.isFile) {
      let f = null;
      try { f = await new Promise((res, rej) => entry.file(res, rej)); } catch (_) { return; }
      if (f && READABLE_RE.test(f.name) && !/(^|\/)(\.DS_Store|Thumbs\.db)$/i.test(f.name)) out.push(f);
      return;
    }
    if (!entry.isDirectory) return;
    let children = [];
    try { children = await readDirEntries(entry.createReader()); } catch (_) { return; }
    for (const child of children) {
      if (out.length >= cap) break;
      await collectEntry(child, out, cap);
    }
  };
  const attachDrop = () => {
    if (!document.body) return;
    const veil = document.createElement('div');
    veil.className = 'drop-veil ig-veil';
    veil.innerHTML = '<div class="dv-box"><strong>松手，我来读</strong><span>文件、资料夹、截图、视频、选中的文字、链接都能丢；.json 备份会当作恢复数据</span></div>';
    document.body.appendChild(veil);

    const hasFiles = e => e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0;
    const hasText = e => {
      const t = (e.dataTransfer && e.dataTransfer.types) || [];
      return Array.prototype.indexOf.call(t, 'text/plain') >= 0 || Array.prototype.indexOf.call(t, 'text/uri-list') >= 0;
    };
    const hasPayload = e => hasFiles(e) || hasText(e);
    window.addEventListener('dragenter', e => {
      if (!hasPayload(e)) return;
      e.preventDefault(); dragDepth++; veil.classList.add('on');
    });
    window.addEventListener('dragover', e => { if (hasPayload(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) veil.classList.remove('on'); });
    window.addEventListener('drop', async e => {
      if (!hasPayload(e)) return;
      e.preventDefault(); dragDepth = 0; veil.classList.remove('on');
      const files = Array.prototype.slice.call(e.dataTransfer.files || []);
      /* 拖进来的是文件夹：递归挑出能读的文件，最多 18 个 */
      const items = Array.prototype.slice.call(e.dataTransfer.items || []);
      const entries = items.map(it => { try { return it.webkitGetAsEntry ? it.webkitGetAsEntry() : null; } catch (_) { return null; } }).filter(Boolean);
      if (entries.some(en => en.isDirectory)) {
        U.toast('正在读这个资料夹…', 'ok', 2600);
        const out = [];
        for (const en of entries) {
          if (out.length >= FOLDER_MAX) break;
          await collectEntry(en, out, FOLDER_MAX);
        }
        if (out.length) {
          if (out.length >= FOLDER_MAX) U.toast(`资料夹较大，这次先读前 ${FOLDER_MAX} 个，剩下的可以再拖一次`, 'warn', 4200);
          handleFiles(out, FOLDER_MAX); return;
        }
        if (files.length) { handleFiles(files); return; }
        U.toast('这个资料夹里没有能读的文件', 'warn', 4000);
        return;
      }
      if (!files.length) {
        /* 从网页/聊天窗口直接拖一段文字或链接进来 */
        let txt = '';
        try { txt = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || ''; } catch (_) { }
        txt = String(txt || '').trim();
        if (!txt) return;
        const first = txt.split(/\r?\n/).map(x => x.trim()).filter(x => x && !/^#/.test(x))[0] || '';
        if (/^https?:\/\//i.test(first)) {
          U.toast('正在打开这个链接…', 'ok', 4000);
          try {
            const one = await readLink(first);
            handleFiles([new File([one.text], one.name, { type: 'text/plain' })]);
            return;
          } catch (_) { }
        }
        handleText(txt, '拖进来的文字.txt');
        return;
      }
      /* 单个 json 交给桌面版当备份恢复 */
      if (files.length === 1 && /\.json$/i.test(files[0].name)) {
        if (typeof window.__zxtRestoreJSON === 'function') { window.__zxtRestoreJSON(files[0]); return; }
      }
      handleFiles(files);
    });
    window.addEventListener('paste', e => {
      /* 输入框里粘文字照常走浏览器；粘截图/文件就转成投喂，不用先点回形针 */
      handlePaste(e);
    });
  };

  return { open, pick, pickIcs, shot, clip, handleFiles, handleText, attachDrop, status, availability, guessEst, freeSlot, _fromXlsx: fromXlsx, _icsToText: icsToText, _readOne: readOne, _collectEntry: collectEntry, _showPreview: showPreview, _localOcr: localOcr, _checklistParse: checklistParse };
})();

