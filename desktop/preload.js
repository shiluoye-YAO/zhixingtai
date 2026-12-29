/* 知行台跨平台桌面壳 —— 预加载脚本
 * 把主进程注入的只读配置暴露给页面，并模拟 Windows 外壳的 window.chrome.webview
 * （postMessage / message 事件）。另外暴露等价的 window.zxtNative 作为兜底。
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let init = {};
try { init = ipcRenderer.sendSync('zxt-init') || {}; } catch (_) { init = {}; }

const listeners = [];
function postMessage(msg) {
  try { ipcRenderer.send('zxt-from-page', String(msg == null ? '' : msg)); } catch (_) { }
}
function addEventListener(type, fn) {
  if (type === 'message' && typeof fn === 'function') listeners.push(fn);
}
function removeEventListener(type, fn) {
  if (type !== 'message') return;
  const i = listeners.indexOf(fn);
  if (i >= 0) listeners.splice(i, 1);
}
ipcRenderer.on('zxt-to-page', (_ev, data) => {
  for (const fn of listeners.slice()) {
    try { fn({ data: String(data == null ? '' : data) }); } catch (e) { try { console.error(e); } catch (_) { } }
  }
});

const bridgeApi = { postMessage, addEventListener, removeEventListener };
try { contextBridge.exposeInMainWorld('zxtNative', bridgeApi); } catch (_) { }
try { contextBridge.exposeInMainWorld('chrome', { webview: bridgeApi }); } catch (_) { }

/* 用 zxtInit 整体注入，而不是逐个 exposeInMainWorld('ZXT_*')：
   contextBridge 暴露的顶层属性在页面里是只读的，换令牌后就改不动 window.ZXT_MCP_URL 了。
   页面层 desktop.js 在启动时把 zxtInit 拷贝到可写的 window.ZXT_* 上。 */
const zxtInit = Object.freeze({
  version: String(init.version || '5.96'),
  mcpUrl: String(init.mcpUrl || ''),
  mcpAudit: String(init.mcpAudit || ''),
  mcpConfig: String(init.mcpConfig || ''),
  mcpStdio: String(init.mcpStdio || ''),
  pluginBridge: String(init.pluginBridge || ''),
  pluginToken: String(init.pluginToken || ''),
  phoneUrl: String(init.phoneUrl || ''),
  platform: String(init.platform || process.platform)
});
try { contextBridge.exposeInMainWorld('zxtInit', zxtInit); } catch (_) { }