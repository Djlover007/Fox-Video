'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const subs = {};
ipcRenderer.on('ev', (e, n, d) => (subs[n] || []).forEach(f => f(d)));
contextBridge.exposeInMainWorld('fox', {
  call: (m, a) => ipcRenderer.invoke('fox', m, a || {}).then(r => { if (r && r.__err) { const e = new Error(r.__err); e.stopped = r.stopped; throw new Error((r.stopped ? '§' : '') + r.__err); } return r; }),
  on: (n, f) => { (subs[n] = subs[n] || []).push(f); },
  pathOf: f => { try { return webUtils.getPathForFile(f); } catch (e) { return ''; } }
});
