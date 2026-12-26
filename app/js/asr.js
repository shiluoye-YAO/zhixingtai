/* ============ 讯飞语音听写：把音频/视频里的声音转成文字 ============ */
const ASR = (() => {
  const SEG = 55 * 16000 * 2;   // 每段最多 55 秒，避开单连接过长
  const MAX = 45 * 60 * 1000;   // 一次最多处理 45 分钟，长录音/课堂视频也能整段转
  let lastTruncated = false;    // 超过 45 分钟时只转前 45 分钟，并告诉用户

  const cfg = () => {
    const w = window.ZXT_VOICE || {};
    const s = (DB.state.settings.voice || {});
    return {
      appid: String(s.appid || w.appid || '').trim(),
      key: String(s.key || w.key || '').trim(),
      secret: String(s.secret || w.secret || '').trim()
    };
  };
  const available = () => {
    const c = cfg();
    return !!(c.appid && c.key && c.secret);
  };

  const b64bytes = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  };

  /* 解成单声道 16k PCM；视频文件也先试着解里面的声音 */
  const to16k = async (file) => {
    const ab = await file.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('这台机器的内核不支持音频解码');
    /* 直接在 16k 上下文里解码：45 分钟的录音也不会先按 48k 展开成超大内存 */
    let ac;
    try { ac = new AC({ sampleRate: 16000 }); } catch (_) { ac = new AC(); }
    let buf;
    try { buf = await ac.decodeAudioData(ab.slice(0)); }
    finally { try { await ac.close(); } catch (_) { } }
    if (!buf || !buf.duration) throw new Error('这个文件里没有可解码的声音');
    lastTruncated = buf.duration * 1000 > MAX;
    const useSec = Math.min(buf.duration, MAX / 1000);
    const n = Math.max(1, Math.ceil(useSec * 16000));
    const off = new OfflineAudioContext(1, n, 16000);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    const out = await off.startRendering();
    const f = out.getChannelData(0);
    const pcm = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const v = Math.max(-1, Math.min(1, f[i]));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return new Uint8Array(pcm.buffer);
  };

  const signUrl = async (c) => {
    const host = 'iat-api.xfyun.cn';
    const path = '/v2/iat';
    const date = new Date().toUTCString();
    const origin = 'host: ' + host + '\ndate: ' + date + '\nGET ' + path + ' HTTP/1.1';
    const enc = new TextEncoder();
    const ck = await crypto.subtle.importKey('raw', enc.encode(c.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = b64bytes(new Uint8Array(await crypto.subtle.sign('HMAC', ck, enc.encode(origin))));
    const auth = 'api_key="' + c.key + '", algorithm="hmac-sha256", headers="host date request-line", signature="' + sig + '"';
    return 'wss://' + host + path + '?authorization=' + encodeURIComponent(btoa(auth)) + '&date=' + encodeURIComponent(date) + '&host=' + host;
  };

  const oneSegment = (pcm, c, onStep, idx, total) => new Promise(async (resolve, reject) => {
    let ws;
    try { ws = new WebSocket(await signUrl(c)); }
    catch (e) { reject(e); return; }
    let out = '', done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { ws.close(); } catch (_) { }
      reject(new Error('语音识别超时'));
    }, 45000);
    const finish = (err, text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) { }
      err ? reject(err) : resolve(text);
    };
    ws.onopen = () => {
      if (onStep) onStep(total > 1 ? `听声音 ${idx + 1}/${total}` : '听声音');
      let i = 0;
      const step = 12800;
      const tick = () => {
        if (done) return;
        if (i >= pcm.length) {
          ws.send(JSON.stringify({
            common: { app_id: c.appid },
            business: { language: 'zh_cn', domain: 'iat', accent: 'mandarin', vad_eos: 10000 },
            data: { status: 2, format: 'audio/L16;rate=16000', encoding: 'raw', audio: '' }
          }));
          return;
        }
        const part = pcm.slice(i, i + step);
        i += step;
        ws.send(JSON.stringify({
          common: { app_id: c.appid },
          business: { language: 'zh_cn', domain: 'iat', accent: 'mandarin', vad_eos: 10000 },
          data: { status: i === part.length ? 0 : 1, format: 'audio/L16;rate=16000', encoding: 'raw', audio: b64bytes(part) }
        }));
        setTimeout(tick, 30);
      };
      tick();
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.code) { finish(new Error('讯飞返回 ' + m.code + '：' + (m.message || '识别失败'))); return; }
      const r = m.data && m.data.result;
      if (r && r.ws) r.ws.forEach(w => { if (w.cw && w.cw[0]) out += w.cw[0].w; });
      if (m.data && m.data.status === 2) finish(null, out.trim());
    };
    ws.onerror = () => finish(new Error('语音识别连接失败，检查网络或凭证'));
    ws.onclose = () => { if (!done) finish(new Error('语音识别连接被关闭')); };
  });

  const transcribe = async (file, onStep) => {
    const c = cfg();
    if (!available()) throw new Error('还没有配置讯飞语音凭证：在「模型」页填 AppID、APIKey、APISecret');
    if (onStep) onStep('解音频');
    const pcm = await to16k(file);
    const total = Math.ceil(pcm.length / SEG);
    const parts = [];
    for (let i = 0; i < total; i++) {
      const seg = pcm.slice(i * SEG, Math.min(pcm.length, (i + 1) * SEG));
      const t = await oneSegment(seg, c, onStep, i, total);
      if (t) parts.push(t);
    }
    const text = parts.join('\n').trim();
    return text + (lastTruncated ? '\n（音频较长，只转了前 45 分钟）' : '');
  };

  return { available, transcribe, cfg };
})();