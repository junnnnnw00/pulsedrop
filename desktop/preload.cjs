// Exposes a small, explicit API to the page (see src/platform.ts). No Node access leaks into the renderer.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('pulsedropNative', {
  platform: process.platform,
  pickAudio: () => ipcRenderer.invoke('pick-audio'),
  expandPaths: (paths) => ipcRenderer.invoke('expand-paths', paths),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  saveText: (name, text) => ipcRenderer.invoke('save-text', name, text),
  openText: () => ipcRenderer.invoke('open-text'),
  setCaptureMode: (mode) => ipcRenderer.invoke('set-capture-mode', mode),
  captureStatus: () => ipcRenderer.invoke('capture-status'),
  openPrivacySettings: (pane) => ipcRenderer.invoke('open-privacy', pane),
  nowPlaying: (withQueue) => ipcRenderer.invoke('now-playing', !!withQueue),
  control: (app, cmd) => ipcRenderer.invoke('control', app, cmd),
  playQueueItem: (app, index) => ipcRenderer.invoke('play-queue-item', app, index),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
});
