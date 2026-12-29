/* 知行台跨平台桌面壳（Linux / macOS / Windows 通用）主进程
 * 用 Electron 复用同一套 app/ 网页层；本机服务在 server.js（纯 Node，可单测）。
 * 协议与 Windows C# 外壳（shell/MainForm.cs）兼容：页面里 desktop.js 照常工作。
 */
'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage, Notification, clipboard, ClipboardItem, safeStorage, desktopCapturer, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { fileURLToPath } = require('url');
const { createZxtServer } = require('./server');
const { createPhoneServer } = require('./phone-server');
const updater = require('./updater');
const appIntegrity = require('./integrity');

const APP_NAME = 'Zhixingtai';
const DISPLAY_NAME = '知行台';
const VERSION = '5.97';
const REPO_OWNER = 'shiluoye-YAO';
const REPO_NAME = 'zhixingtai';
const APP_ROOT = path.resolve(__dirname, '..', 'app');

function resolveDataDir() {
  if (process.env.ZXT_DATA_DIR) return path.resolve(process.env.ZXT_DATA_DIR);
  const home = app.getPath('home');
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || app.getPath('appData'), APP_NAME);
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', APP_NAME);
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), APP_NAME);
}

let dataDir = '';
let mainWindow = null;
let tray = null;
let server = null;
let phoneServer = null;
let phoneUrl = '';
let config = null;
let quitting = false;
let miniState = null;
let tts = null;
let lastClipboardImage = '';
const logDir = () => path.join(dataDir, 'logs');

function ensureDir(p) { try { fs.mkdirSync(p, { recursive: true }); } catch (_) { } }
function writeLog(kind, text) {
  try {
    ensureDir(logDir());
    const day = new Date().toISOString().slice(0, 10);
    fs.appendFileSync(path.join(logDir(), kind + '-' + day + '.log'), new Date().toISOString() + ' ' + String(text || '').slice(0, 4000) + '\n', 'utf8');
    try {
      const files = fs.readdirSync(logDir()).filter(x => x.startsWith(kind + '-')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - 7))) { try { fs.unlinkSync(path.join(logDir(), f)); } catch (_) { } }
    } catch (_) { }
  } catch (_) { }
}

/* ---------- 配置（同步文件夹、窗口状态等） ---------- */
function cfgPath() { return path.join(dataDir, 'desktop-config.json'); }
function loadConfig() {
  try { return Object.assign({ syncDir: '' }, JSON.parse(fs.readFileSync(cfgPath(), 'utf8'))); } catch (_) { return { syncDir: '' }; }
}
function saveConfig() { try { ensureDir(dataDir); fs.writeFileSync(cfgPath(), JSON.stringify(config, null, 2), 'utf8'); } catch (_) { } }

/* ---------- 消息发送到页面 ---------- */
function post(msg) {
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('zxt-to-page', String(msg)); } catch (_) { }
}

/* ---------- 状态镜像 / 备份 / 加密 Key ---------- */
function safeName(name) { return String(name || 'file').replace(/[\\/:*?"<>|\0\r\n]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file'; }

function mirrorState(json) {
  try {
    ensureDir(dataDir);
    const p = path.join(dataDir, 'state.json');
    if (fs.existsSync(p)) {
      try {
        const prev = fs.readFileSync(p);
        if (prev.length > 2) fs.writeFileSync(path.join(dataDir, 'state.prev.json'), prev);
      } catch (_) { }
    }
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, String(json), 'utf8');
    fs.renameSync(tmp, p);
  } catch (e) { writeLog('error', 'state.json 写入失败：' + (e && e.message || e)); }
}

function writeDailyBackup(json) {
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(dataDir, 'backups');
  ensureDir(dir);
  const body = String(json);
  fs.writeFileSync(path.join(dir, 'state-' + day + '.json'), body, 'utf8');
  try {
    const rows = fs.readdirSync(dir).filter(x => /^state-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort();
    for (const f of rows.slice(0, Math.max(0, rows.length - 14))) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) { } }
  } catch (_) { }
  mirrorState(body);
  if (config && config.syncDir) {
    try {
      ensureDir(config.syncDir);
      fs.writeFileSync(path.join(config.syncDir, 'zhixingtai-state-' + day + '.json'), body, 'utf8');
      try {
        const srows = fs.readdirSync(config.syncDir).filter(x => /^zhixingtai-state-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort();
        for (const f of srows.slice(0, Math.max(0, srows.length - 30))) { try { fs.unlinkSync(path.join(config.syncDir, f)); } catch (_) { } }
      } catch (_) { }
    } catch (e) { writeLog('error', '同步文件夹写入失败：' + (e && e.message || e)); }
  }
  return day;
}

function vaultWrite(json) {
  ensureDir(dataDir);
  const p = path.join(dataDir, 'keys.dat');
  let buf;
  let mode = 'ZXTV1';
  if (safeStorage.isEncryptionAvailable()) {
    buf = safeStorage.encryptString(String(json));
  } else {
    mode = 'ZXTV0';
    buf = Buffer.from(String(json), 'utf8');
  }
  const out = Buffer.concat([Buffer.from(mode, 'ascii'), buf]);
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, out, { mode: 0o600 });
  fs.renameSync(tmp, p);
  try { fs.chmodSync(p, 0o600); } catch (_) { }
}
function vaultRead() {
  const p = path.join(dataDir, 'keys.dat');
  if (!fs.existsSync(p)) return '';
  const raw = fs.readFileSync(p);
  const mode = raw.subarray(0, 5).toString('ascii');
  const body = raw.subarray(5);
  if (mode === 'ZXTV1') {
    if (!safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(body);
  }
  if (mode === 'ZXTV0') return body.toString('utf8');
  return '';
}
function vaultClear() {
  for (const f of ['keys.dat', 'keys.dat.tmp']) { try { fs.unlinkSync(path.join(dataDir, f)); } catch (_) { } }
}

/* ---------- 开机自启 ---------- */
function autoStartEnabled() {
  try {
    if (process.platform === 'linux') return fs.existsSync(path.join(os.homedir(), '.config', 'autostart', 'zhixingtai.desktop'));
    return !!app.getLoginItemSettings().openAtLogin;
  } catch (_) { return false; }
}
function setAutoStart(on) {
  try {
    if (process.platform === 'linux') {
      const p = path.join(os.homedir(), '.config', 'autostart', 'zhixingtai.desktop');
      if (on) {
        ensureDir(path.dirname(p));
        const exe = process.env.APPIMAGE || process.execPath;
        const args = app.isPackaged ? '' : ' "' + APP_ROOT + '"';
        fs.writeFileSync(p, '[Desktop Entry]\nType=Application\nName=知行台\nComment=知行台桌面版\nExec="' + exe.replace(/"/g, '\\"') + '"' + args + '\nX-GNOME-Autostart-enabled=true\nTerminal=false\n', 'utf8');
      } else if (fs.existsSync(p)) fs.unlinkSync(p);
    } else {
      app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: false, path: process.execPath, args: app.isPackaged ? [] : [APP_ROOT] });
    }
  } catch (e) { writeLog('error', '设置开机自启失败：' + (e && e.message || e)); }
}

/* ---------- 系统朗读 ---------- */
function stopTts() {
  if (tts && tts.child) { try { tts.child.kill(); } catch (_) { } }
  tts = null;
}
function startTts(text, rate, voice, volume) {
  stopTts();
  const t = String(text || '').trim();
  if (!t) { post('speakdone'); return; }
  let cmd = null, args = [];
  const r = Math.max(0.5, Math.min(2, Number(rate) || 1));
  if (process.platform === 'darwin') {
    cmd = '/usr/bin/say';
    args = ['-r', String(Math.round(190 * r))];
    if (voice) args.push('-v', String(voice));
    args.push(t);
  } else if (process.platform === 'win32') {
    cmd = 'powershell.exe';
    const rateInt = Math.max(-10, Math.min(10, Math.round((r - 1) * 10)));
    const volInt = Math.max(0, Math.min(100, Math.round(Number(volume) || 80)));
    const script = 'Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate=' + rateInt + '; $s.Volume=' + volInt + '; $s.Speak([Console]::In.ReadToEnd())';
    args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script];
  } else {
    for (const cand of ['spd-say', 'espeak-ng', 'espeak']) {
      try { require('child_process').execFileSync('which', [cand], { stdio: 'ignore' }); cmd = cand; break; } catch (_) { }
    }
    if (!cmd) { post('speakdone'); return; }
    if (cmd === 'spd-say') args = ['-r', String(Math.round((r - 1) * 50)), t];
    else args = ['-s', String(Math.round(160 * r)), t];
  }
  try {
    const child = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'] });
    tts = { child };
    if (process.platform === 'win32') { try { child.stdin.write(t); child.stdin.end(); } catch (_) { } }
    child.on('exit', () => { if (tts && tts.child === child) tts = null; post('speakdone'); });
    child.on('error', () => { if (tts && tts.child === child) tts = null; post('speakdone'); });
  } catch (_) { post('speakdone'); }
}
function pauseTts() { if (tts && tts.child && process.platform !== 'win32') { try { tts.child.kill('SIGSTOP'); } catch (_) { } } }
function resumeTts() { if (tts && tts.child && process.platform !== 'win32') { try { tts.child.kill('SIGCONT'); } catch (_) { } } }

/* ---------- 更新检查（Linux AppImage / Linux tar.gz 解压版 / macOS .app / Windows nsis 与便携版可自动覆盖升级；其它形态只打开发布页） ---------- */
function updateMode() {
  return updater.detectUpdateMode(process.platform, process.env, app.isPackaged);
}
function linuxAppDir() {
  if (process.platform !== 'linux') return '';
  try {
    const exe = app.getPath('exe');
    const dir = updater.resolveLinuxDir(exe);
    if (!dir) return '';
    if (!fs.existsSync(path.join(dir, 'resources', 'app.asar'))) return '';
    if (!fs.existsSync(path.join(dir, path.basename(exe)))) return '';
    return dir;
  } catch (_) { return ''; }
}
function macAppBundle() {
  if (process.platform !== 'darwin') return '';
  try { return updater.resolveMacAppBundle(app.getPath('exe')); } catch (_) { return ''; }
}
function githubToken() {
  if (process.env.ZHIXINGTAI_GITHUB_TOKEN) return process.env.ZHIXINGTAI_GITHUB_TOKEN.trim();
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try { const p = path.join(dataDir, 'github-token.txt'); if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim(); } catch (_) { }
  return '';
}
async function checkUpdate() {
  const base = process.env.ZHIXINGTAI_UPDATE_API || ('https://api.github.com/repos/' + REPO_OWNER + '/' + REPO_NAME);
  const token = githubToken();
  const headers = { 'User-Agent': 'Zhixingtai-Updater/' + VERSION, 'Accept': process.env.ZHIXINGTAI_UPDATE_API ? 'application/json' : 'application/vnd.github+json' };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  try {
    const r = await fetch(base.replace(/\/+$/, '') + '/releases/latest', { headers });
    if (r.status === 404) return { ok: false, current: VERSION, latest: '', hasUpdate: false, error: '没找到 Release（返回 404）。如果刚发布请稍后再试，或检查网络连接。' };
    if (r.status === 401 || r.status === 403) return { ok: false, current: VERSION, latest: '', hasUpdate: false, error: 'GitHub 拒绝访问（HTTP ' + r.status + '），token 可能过期或没有读取权限' };
    if (!r.ok) return { ok: false, current: VERSION, latest: '', hasUpdate: false, error: '更新服务返回 HTTP ' + r.status };
    const j = await r.json();
    const latest = updater.parseVer(j.tag_name || j.name || '');
    if (!latest) return { ok: false, current: VERSION, latest: '', hasUpdate: false, error: 'Release 里没有可识别的版本号' };
    const mode = updateMode();
    const picked = updater.pickAsset(j.assets || [], { platform: process.platform, arch: process.arch, mode, latest });
    let autoApply = !!(picked && mode !== 'unsupported');
    if (mode === 'macos') {
      const bundle = macAppBundle();
      autoApply = !!(picked && bundle && updater.isWritableDir(path.dirname(bundle)));
    } else if (mode === 'linuxdir') {
      const dir = linuxAppDir();
      autoApply = !!(picked && dir && updater.isWritableDir(path.dirname(dir)));
    }
    return {
      ok: true, current: VERSION, latest, hasUpdate: updater.cmpVer(latest, VERSION) > 0, name: j.name || '', notes: j.body || '', publishedAt: j.published_at || '', htmlUrl: j.html_url || '',
      assetName: picked ? String(picked.name || '') : '',
      assetSize: picked ? Number(picked.size || 0) : 0,
      assetUrl: picked ? String(picked.browser_download_url || '') : '',
      assetApiUrl: picked ? String(picked.url || '') : '',
      assetDigest: picked ? String(picked.digest || '') : '',
      assetMode: mode,
      autoApply,
      error: ''
    };
  } catch (e) {
    return { ok: false, current: VERSION, latest: '', hasUpdate: false, error: '连不上更新服务：' + String(e && e.message || e) };
  }
}

/* ---------- 系统剪贴板（兼容 Electron 45 的异步 Clipboard API 与旧版同步 API） ---------- */
function filesFromUriList(uri) {
  const out = [];
  for (const line of String(uri || '').split(/\r?\n/)) {
    const x = line.trim();
    if (!x || !x.startsWith('file://')) continue;
    try {
      const p = fileURLToPath(x);
      const st = fs.statSync(p);
      if (st.isFile() && st.size <= 20 * 1024 * 1024) out.push(p);
    } catch (_) { }
  }
  return out;
}
function postClipFiles(files) {
  if (!files.length) return false;
  try {
    if (files.length === 1) {
      const p = files[0];
      post('clipfile|' + safeName(path.basename(p)) + '|' + fs.readFileSync(p).toString('base64'));
      return true;
    }
    post('clipbegin|' + files.length);
    for (const p of files) post('clipfile|' + safeName(path.basename(p)) + '|' + fs.readFileSync(p).toString('base64'));
    post('clipend');
    return true;
  } catch (_) { return false; }
}
async function clipboardRead() {
  let t = '';
  try {
    const r = clipboard.readText();
    t = (r && typeof r.then === 'function') ? await r : r;
  } catch (_) { }
  if (String(t || '').trim()) { post('clip|' + t); return; }
  /* 旧版同步 API */
  try {
    if (typeof clipboard.readImage === 'function') {
      const img = clipboard.readImage();
      if (img && !img.isEmpty()) { lastClipboardImage = img.toPNG().toString('base64'); post('clipimg|' + lastClipboardImage); return; }
    }
  } catch (_) { }
  let legacyUri = '';
  try {
    if (typeof clipboard.read === 'function') {
      const r = clipboard.read();
      if (r && typeof r.then === 'function') {
        const items = await r;
        for (const it of (Array.isArray(items) ? items : [])) {
          const types = Array.isArray(it && it.types) ? it.types : [];
          const imgType = types.find(x => /^image\//i.test(x));
          if (!imgType) continue;
          try {
            const blob = await it.getType(imgType);
            const ab = blob && typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : null;
            if (ab && ab.byteLength) { lastClipboardImage = Buffer.from(ab).toString('base64'); post('clipimg|' + lastClipboardImage); return; }
          } catch (_) { }
        }
        for (const it of (Array.isArray(items) ? items : [])) {
          const types = Array.isArray(it && it.types) ? it.types : [];
          if (types.indexOf('text/uri-list') < 0) continue;
          try {
            const blob = await it.getType('text/uri-list');
            const uri = await blob.text();
            if (postClipFiles(filesFromUriList(uri))) return;
          } catch (_) { }
        }
        for (const it of (Array.isArray(items) ? items : [])) {
          const types = Array.isArray(it && it.types) ? it.types : [];
          if (types.indexOf('text/plain') < 0) continue;
          try {
            const blob = await it.getType('text/plain');
            const txt = await blob.text();
            if (String(txt || '').trim()) { post('clip|' + txt); return; }
          } catch (_) { }
        }
      } else if (typeof r === 'string') legacyUri = r;
    }
  } catch (_) { }
  try {
    if (!legacyUri && typeof clipboard.read === 'function' && clipboard.read.length >= 1) legacyUri = clipboard.read('text/uri-list') || '';
  } catch (_) { }
  if (legacyUri) { if (postClipFiles(filesFromUriList(legacyUri))) return; }
  post('clip|');
}
async function clipboardWriteImage(dataUrl) {
  const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('图片格式不对');
  const mime = m[1] || 'image/png';
  const buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'latin1');
  if (!buf.length) throw new Error('图片为空');
  if (typeof clipboard.write === 'function' && typeof ClipboardItem === 'function') {
    const blob = new Blob([buf], { type: mime });
    await clipboard.write([new ClipboardItem({ [mime]: blob })]);
    return;
  }
  if (typeof clipboard.writeImage === 'function') {
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) throw new Error('图片为空');
    clipboard.writeImage(img);
    return;
  }
  throw new Error('当前 Electron 版本不支持写图片到剪贴板');
}

/* ---------- 窗口 ---------- */
function toggleMax() {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize();
  post('state|' + (mainWindow.isMaximized() ? 'max' : 'normal'));
}
function togglePin() {
  if (!mainWindow) return;
  const on = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(on);
  post('pin|' + (on ? '1' : '0'));
}
function toggleMini() {
  if (!mainWindow) return;
  if (miniState) {
    try { mainWindow.setAlwaysOnTop(miniState.pin); mainWindow.setResizable(true); mainWindow.setBounds(miniState.bounds); } catch (_) { }
    miniState = null;
    post('mini|0');
  } else {
    miniState = { bounds: mainWindow.getBounds(), pin: mainWindow.isAlwaysOnTop() };
    const area = screen.getPrimaryDisplay().workArea;
    const w = 420, h = 260;
    mainWindow.setResizable(false);
    mainWindow.setBounds({ x: area.x + area.width - w - 16, y: area.y + area.height - h - 16, width: w, height: h });
    mainWindow.setAlwaysOnTop(true);
    post('mini|1');
  }
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, '..', 'app.ico');
    let img = nativeImage.createFromPath(iconPath);
    if (img.isEmpty()) return;
    img = img.resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip(DISPLAY_NAME);
    const menu = Menu.buildFromTemplate([
      { label: '显示知行台', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
      { label: '开始专注（25 分钟）', click: () => { if (mainWindow) mainWindow.show(); post('focus|25'); } },
      { label: '暂停提醒 60 分钟', click: () => post('mute|60') },
      { type: 'separator' },
      { label: '退出', click: () => { quitting = true; app.quit(); } }
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => { if (mainWindow) { if (mainWindow.isVisible()) mainWindow.hide(); else { mainWindow.show(); mainWindow.focus(); } } });
    tray.on('double-click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
  } catch (e) { writeLog('error', '托盘不可用：' + (e && e.message || e)); }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 840, minWidth: 900, minHeight: 600, frame: false, show: false,
    backgroundColor: '#111418', title: DISPLAY_NAME,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false,
      sandbox: false, webSecurity: true, spellcheck: false
    }
  });
  mainWindow.on('maximize', () => post('state|max'));
  mainWindow.on('unmaximize', () => post('state|normal'));
  mainWindow.on('close', (e) => {
    if (!quitting && tray) { e.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    try { const u = new URL(url); if (u.hostname !== '127.0.0.1' || String(u.port) !== String(server.port)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } } catch (_) { e.preventDefault(); }
  });
  const base = 'http://127.0.0.1:' + server.port;
  mainWindow.loadURL(base + '/index.html?desktop=1&px=' + encodeURIComponent(base));
}

/* ---------- 页面消息处理 ---------- */
async function onPageMessage(raw) {
  const text = String(raw == null ? '' : raw);
  const cut = (prefix, n) => text.slice(prefix.length);
  try {
    if (text === 'ready') { post('pin|' + (mainWindow && mainWindow.isAlwaysOnTop() ? '1' : '0')); return; }
    if (text === 'drag') return; /* 标题栏拖动由 preload 注入的 -webkit-app-region 处理 */
    if (text === 'max') return toggleMax();
    if (text === 'min') { if (mainWindow) mainWindow.minimize(); return; }
    if (text === 'close') { if (tray && mainWindow) mainWindow.hide(); else { quitting = true; app.quit(); } return; }
    if (text === 'pin') return togglePin();
    if (text === 'pin?') { post('pin|' + (mainWindow && mainWindow.isAlwaysOnTop() ? '1' : '0')); return; }
    if (text === 'mini') return toggleMini();
    if (text.startsWith('title|')) { if (mainWindow) mainWindow.setTitle(text.slice(6) || DISPLAY_NAME); return; }
    if (text.startsWith('tray|')) { if (tray) { try { tray.setToolTip(text.slice(5).slice(0, 120)); } catch (_) { } } return; }
    if (text.startsWith('notify|')) {
      const p = text.split('|'); const title = p[1] || DISPLAY_NAME; const body = p.slice(2).join('|');
      try { if (Notification.isSupported()) { const n = new Notification({ title, body, silent: false }); n.on('click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } }); n.show(); } } catch (_) { }
      return;
    }
    if (text === 'autostart?') { post('autostart|' + (autoStartEnabled() ? '1' : '0')); return; }
    if (text.startsWith('autostart|')) { setAutoStart(text.slice(10) === '1'); post('autostart|' + (autoStartEnabled() ? '1' : '0')); return; }
    if (text === 'syncfolder?') { post('syncfolder|' + (config.syncDir || '')); return; }
    if (text === 'syncpick') {
      const r = await dialog.showOpenDialog(mainWindow, { title: '选择额外备份文件夹（OneDrive / 坚果云同步目录）', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths || !r.filePaths.length) { post('syncfolder|' + (config.syncDir || '')); return; }
      config.syncDir = r.filePaths[0]; saveConfig(); post('syncfolder|' + config.syncDir); return;
    }
    if (text.startsWith('syncfolderset|')) { config.syncDir = text.slice(14).trim(); saveConfig(); post('syncfolder|' + config.syncDir); return; }
    if (text.startsWith('statejson|')) { mirrorState(text.slice(10)); return; }
    if (text === 'statejson?') {
      let raw = '';
      try { const p = path.join(dataDir, 'state.json'); if (fs.existsSync(p)) raw = fs.readFileSync(p, 'utf8'); } catch (_) { }
      post('statejson|' + raw); return;
    }
    if (text.startsWith('keyvault|')) {
      try {
        const s = Buffer.from(text.slice(9), 'base64').toString('utf8');
        JSON.parse(s); /* 必须是 JSON 才写，避免坏数据覆盖 */
        vaultWrite(s);
      } catch (e) { writeLog('error', 'keyvault 写入失败：' + (e && e.message || e)); }
      return;
    }
    if (text === 'keyvault?') {
      let s = '';
      try { s = vaultRead(); } catch (e) { writeLog('error', 'keyvault 读取失败：' + (e && e.message || e)); }
      post('keyvault|' + s); return;
    }
    if (text === 'keyvaultclear') { vaultClear(); return; }
    if (text.startsWith('speak|')) {
      const p = text.split('|'); startTts(p.slice(4).join('|'), parseFloat(p[1]) || 1, p[2] || '', parseInt(p[3], 10) || 80); return;
    }
    if (text === 'speakpause') return pauseTts();
    if (text === 'speakresume') return resumeTts();
    if (text === 'speakstop') { stopTts(); post('speakdone'); return; }
    if (text === 'winh') { writeLog('info', '语音听写热键仅在 Windows 讯飞听写可用'); return; }
    if (text === 'mcprotate') {
      if (!server) { post('mcprotated|!本地服务未启动'); return; }
      server.rotateToken();
      post('mcprotated|' + server.mcpUrl + '|' + server.mcpAuditUrl + '|' + server.mcpConfigUrl);
      return;
    }
    if (text === 'updatecheck') {
      const info = await checkUpdate();
      if (!info.ok) post('update-status|!' + info.error);
      post('update-result|' + JSON.stringify(info));
      return;
    }
    if (text === 'updatedownload') {
      const info = await checkUpdate();
      if (!info.ok) { post('update-status|!' + info.error); return; }
      if (!info.hasUpdate) { post('update-result|' + JSON.stringify(info)); post('update-unsupported|' + (info.htmlUrl || '')); return; }
      if (!info.autoApply || !info.assetName) {
        if (info.htmlUrl) { try { shell.openExternal(info.htmlUrl); } catch (_) { } }
        post('update-unsupported|' + (info.htmlUrl || ''));
        return;
      }
      let dest = '';
      try {
        const mode = info.assetMode;
        let bundle = '';
        let linuxDir = '';
        if (mode === 'macos') {
          bundle = macAppBundle();
          if (!bundle) throw new Error('找不到 macOS 应用包路径，已取消自动升级');
          if (!updater.isWritableDir(path.dirname(bundle))) throw new Error('应用所在目录不可写，已取消自动升级');
        } else if (mode === 'linuxdir') {
          linuxDir = linuxAppDir();
          if (!linuxDir) throw new Error('找不到 Linux 应用目录，已取消自动升级');
          if (!updater.isWritableDir(path.dirname(linuxDir))) throw new Error('应用所在目录不可写，已取消自动升级');
        }
        const asset = { name: info.assetName, url: info.assetUrl, apiUrl: info.assetApiUrl, size: info.assetSize, digest: info.assetDigest };
        if (mode === 'appimage') dest = updater.appImageUpdatePath(process.env.APPIMAGE);
        else dest = path.join(updater.updateStagingDir(os.tmpdir(), info.latest), updater.safeUpdateFilename(info.assetName));
        post('update-status|正在下载 ' + info.assetName);
        await updater.downloadUpdateAsset(asset, {
          dest, token: githubToken(), version: VERSION,
          onProgress: (pct, msg) => post('update-progress|' + pct + '|' + String(msg || '').replace(/\|/g, ' '))
        });
        let helper;
        if (mode === 'appimage') {
          helper = updater.spawnAppImageSwap({ target: process.env.APPIMAGE, newFile: dest, pid: process.pid, args: process.argv.slice(1) });
        } else if (mode === 'macos') {
          const day = new Date().toISOString().slice(0, 10);
          helper = updater.spawnMacSwap({ targetApp: bundle, zipFile: dest, pid: process.pid, logFile: path.join(logDir(), 'mac-update-' + day + '.log') });
        } else if (mode === 'linuxdir') {
          const day = new Date().toISOString().slice(0, 10);
          helper = updater.spawnLinuxDirSwap({ targetDir: linuxDir, tarFile: dest, pid: process.pid, args: process.argv.slice(1), logFile: path.join(logDir(), 'linux-update-' + day + '.log') });
        } else if (mode === 'portable') {
          const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
          helper = updater.spawnWindowsSwap({ kind: 'portable', target, newFile: dest, pid: process.pid });
        } else {
          helper = updater.spawnWindowsSwap({ kind: 'nsis', installer: dest, pid: process.pid });
        }
        if (helper && helper.readyFile) {
          const started = await updater.waitForHelperReady(helper, 12000);
          if (!started) throw new Error('更新助手启动超时，已取消本次升级');
        }
        writeLog('info', '自动更新已就绪 v' + info.latest + ' mode=' + mode + ' helper=' + (helper && helper.script));
        post('update-applying|' + info.latest);
        setTimeout(() => { try { quitting = true; app.quit(); } catch (_) { } }, 350);
      } catch (e) {
        if (dest) {
          try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (_) { }
          try { const p = dest + '.part'; if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) { }
        }
        writeLog('error', '自动更新失败：' + String(e && e.stack || e));
        post('update-status|!' + String(e && e.message || e).replace(/\|/g, ' '));
      }
      return;
    }
    if (text.startsWith('backup|')) {
      try { const day = writeDailyBackup(text.slice(7)); post('backup|ok|' + day); }
      catch (e) { post('backup|err|' + String(e && e.message || e).replace(/\|/g, '/')); }
      return;
    }
    if (text === 'backuplist') {
      const dir = path.join(dataDir, 'backups'); let rows = [];
      try {
        rows = fs.readdirSync(dir).filter(x => x.endsWith('.json')).map(x => {
          const st = fs.statSync(path.join(dir, x));
          return { name: x, kb: Math.max(1, Math.round(st.size / 1024)), at: st.mtime.toISOString().slice(0, 16).replace('T', ' ') };
        }).sort((a, b) => b.name.localeCompare(a.name));
      } catch (_) { }
      post('backuplist|' + rows.map(r => r.name + '|' + r.kb + '|' + r.at).join('\n')); return;
    }
    if (text.startsWith('backupread|')) {
      const name = path.basename(text.slice(11));
      let body = ''; let outName = name;
      try { const p = path.join(dataDir, 'backups', name); if (fs.existsSync(p) && fs.statSync(p).isFile()) body = fs.readFileSync(p, 'utf8'); } catch (_) { }
      post('backupdata|' + outName + '|' + body); return;
    }
    if (text === 'opendata') { ensureDir(dataDir); shell.openPath(dataDir); return; }
    if (text === 'openbackups') { ensureDir(path.join(dataDir, 'backups')); shell.openPath(path.join(dataDir, 'backups')); return; }
    if (text === 'openapp') { shell.openPath(path.resolve(__dirname, '..')); return; }
    if (text === 'openlogs') { ensureDir(logDir()); shell.openPath(logDir()); return; }
    if (text === 'opensetup') {
      await dialog.showMessageBox(mainWindow, { type: 'info', title: '修复 / 卸载', message: '知行台跨平台桌面版', detail: '卸载：Linux 请删除安装包/AppImage；macOS 把 知行台.app 移到废纸篓；Windows 请在「应用和功能」里卸载。\n你的数据在：' + dataDir + '\n重新安装不会删除数据。', buttons: ['好'] });
      return;
    }
    if (text === 'clipread') { await clipboardRead(); return; }
    if (text.startsWith('clipset|')) {
      try { await clipboardWriteImage(text.slice(8)); post('clipset|ok|'); }
      catch (e) { post('clipset|err|' + String(e && e.message || e).replace(/\|/g, '/')); }
      return;
    }
    if (text === 'shot') {
      try {
        const disp = screen.getPrimaryDisplay(); const size = disp.size;
        const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: size.width, height: size.height } });
        const src = srcs[0];
        if (!src) throw new Error('没有可截屏的显示器');
        const b64 = src.thumbnail.toPNG().toString('base64');
        if (!b64) throw new Error('截屏为空（macOS 需在系统设置里授予「屏幕录制」权限）');
        post('shot|' + b64 + '|');
      } catch (e) { post('shot||' + String(e && e.message || e).replace(/\|/g, '/')); }
      return;
    }
    if (text.startsWith('savetext|')) {
      const rest = text.slice(9); const i = rest.indexOf('|');
      const name = safeName(i < 0 ? rest : rest.slice(0, i)); const body = i < 0 ? '' : rest.slice(i + 1);
      try {
        const dir = path.join(dataDir, 'exports'); ensureDir(dir);
        const out = path.join(dir, name);
        fs.writeFileSync(out, body, 'utf8');
        post('savetext|ok|' + out);
      } catch (e) { post('savetext|err|' + String(e && e.message || e).replace(/\|/g, '/')); }
      return;
    }
    if (text.startsWith('log|')) { writeLog('app', text.slice(4)); return; }
  } catch (e) {
    writeLog('error', '消息处理失败 [' + text.slice(0, 60) + ']：' + (e && e.stack || e));
  }
}

/* ---------- 全局快捷键 ---------- */
function registerShortcuts() {
  const bind = (accel, fn) => { try { globalShortcut.register(accel, fn); } catch (_) { } };
  const show = () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } };
  bind('CommandOrControl+Alt+Z', show);
  bind('CommandOrControl+Alt+N', () => { show(); post('newtask'); });
  bind('CommandOrControl+Alt+F', () => { show(); post('ingest'); });
  bind('CommandOrControl+Alt+X', () => { show(); post('shot'); });
  bind('CommandOrControl+Alt+C', () => { show(); post('clip'); });
  bind('CommandOrControl+Alt+V', () => { show(); post('voice'); });
  bind('CommandOrControl+Alt+R', () => { show(); post('rest|5'); });
}

/* ---------- 启动 ---------- */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    /* v5.97：打包态启动前校验 app/ 完整性（清单随 app.asar 打包，被改 / 缺失 / 多文件都拒绝启动；开发态 npm start 跳过） */
    if (app.isPackaged) {
      let chk;
      try {
        const manifestPath = path.join(__dirname, 'app-integrity.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        chk = appIntegrity.verifyAppDir(APP_ROOT, manifest);
      } catch (e) { chk = { ok: false, reason: '读取完整性清单失败：' + String(e && e.message || e) }; }
      if (!chk.ok) {
        try { writeLog('error', '完整性校验失败：' + chk.reason); } catch (_) { }
        try { dialog.showErrorBox('知行台：程序文件校验失败', chk.reason + '。\\n程序文件可能被修改或损坏，已拒绝启动；请重新安装官方版本。'); } catch (_) { }
        app.quit();
        return;
      }
    }
    dataDir = resolveDataDir();
    ensureDir(dataDir);
    config = loadConfig();
    writeLog('info', '启动 跨平台桌面版 v' + VERSION + ' ' + process.platform + '/' + process.arch + ' data=' + dataDir);
    server = createZxtServer({
      appRoot: APP_ROOT, dataDir, version: VERSION, log: (m) => writeLog('server', m),
      bridge: async (tool, argsObj) => {
        if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: '主窗口还没准备好' };
        if (tool === '__tools') return await mainWindow.webContents.executeJavaScript('window.ZxtApi ? window.ZxtApi.tools : null', true);
        const jsonArgs = JSON.stringify(argsObj || {});
        const code = tool === '__plugin'
          ? '(function(){try{return (typeof UserPlugins!=="undefined"&&UserPlugins.bridge)?UserPlugins.bridge(' + jsonArgs + '):{ok:false,error:"插件沙箱未加载"};}catch(e){return {ok:false,error:String(e&&e.message||e)};}})()'
          : '(function(){try{return window.ZxtApi?window.ZxtApi.callSync(' + JSON.stringify(tool) + ',' + jsonArgs + '):{ok:false,error:"本地 API 未加载"};}catch(e){return {ok:false,error:String(e&&e.message||e)};}})()';
        return await mainWindow.webContents.executeJavaScript(code, true);
      }
    });
    await server.start(8787);
    /* 手机传文件：只监听局域网，令牌随机；成功启动后把地址注入页面，设置页/命令面板就会出现入口 */
    try {
      phoneServer = createPhoneServer({
        inboxDir: path.join(dataDir, 'inbox'),
        onFile: (saved, name, token) => post('phonefile|' + String(name).replace(/\|/g, '_') + '|' + saved + '|' + token)
      });
      phoneUrl = await phoneServer.start();
      writeLog('info', '手机传文件已启动：' + phoneUrl.replace(/t=[0-9a-f]+/, 't=***'));
    } catch (e) {
      phoneServer = null; phoneUrl = '';
      writeLog('warn', '手机传文件启动失败：' + String(e && e.message || e));
    }
    ipcMain.on('zxt-init', (e) => {
      e.returnValue = {
        version: VERSION, mcpUrl: server.mcpUrl, mcpAudit: server.mcpAuditUrl, mcpConfig: server.mcpConfigUrl,
        mcpStdio: path.join(__dirname, 'mcp-stdio.js'),
        pluginBridge: server.pluginBridgeUrl(), pluginToken: server.pluginToken, platform: process.platform,
        phoneUrl: phoneUrl
      };
    });
    ipcMain.on('zxt-from-page', (e, msg) => { onPageMessage(msg); });
    createWindow();
    if (process.env.ZXT_NO_TRAY !== '1') createTray();
    if (process.env.ZXT_NO_SHORTCUTS !== '1') registerShortcuts();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); else if (mainWindow) mainWindow.show(); });
    try {
      const { session } = require('electron');
      session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
        const allow = ['notifications', 'clipboard-read', 'clipboard-sanitized-write', 'media', 'fullscreen'].includes(permission);
        cb(allow);
      });
    } catch (_) { }
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (_) { } stopTts(); if (phoneServer) { try { phoneServer.stop(); } catch (_) { } } if (server) { try { server.close(); } catch (_) { } } });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' || !tray) { quitting = true; app.quit(); } });
}