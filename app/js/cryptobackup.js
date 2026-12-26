/* ============ 加密备份（AES-GCM + PBKDF2，本地 Web Crypto） ============ */
const CryptoBackup = (() => {
  const FORMAT = 'zxt-encrypted';
  const ITER = 310000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const b64 = (bytes) => {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(s);
  };

  const unb64 = (str) => {
    const bin = atob(String(str || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  const derive = async (password, salt, iterations) => {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  };

  const isEncrypted = (text) => {
    try {
      const o = JSON.parse(String(text || ''));
      return !!(o && o.format === FORMAT && o.data && o.salt && o.iv);
    } catch (_) { return false; }
  };

  const encrypt = async (obj, password) => {
    if (!window.crypto || !crypto.subtle) throw new Error('这台电脑不支持加密（Web Crypto 不可用）');
    const pass = String(password || '');
    if (pass.length < 8) throw new Error('密码至少 8 位');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await derive(pass, salt, ITER);
    const plain = enc.encode(JSON.stringify(obj));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    return JSON.stringify({
      app: 'zhixingtai',
      format: FORMAT,
      version: 1,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITER },
      salt: b64(salt),
      iv: b64(iv),
      data: b64(new Uint8Array(cipher))
    });
  };

  const decrypt = async (text, password) => {
    if (!window.crypto || !crypto.subtle) throw new Error('这台电脑不支持解密（Web Crypto 不可用）');
    const o = JSON.parse(String(text || ''));
    if (!o || o.format !== FORMAT) throw new Error('这不是知行台的加密备份');
    const iterations = Number((o.kdf || {}).iterations) || ITER;
    const salt = unb64(o.salt);
    const iv = unb64(o.iv);
    const key = await derive(String(password || ''), salt, iterations);
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, unb64(o.data));
    } catch (_) {
      throw new Error('密码不对，或者文件被改过');
    }
    const json = dec.decode(plain);
    const obj = JSON.parse(json);
    if (!obj || typeof obj !== 'object') throw new Error('解密后不是有效备份');
    return obj;
  };

  return { encrypt, decrypt, isEncrypted, FORMAT };
})();