const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('via', {
  call: (method, args) => ipcRenderer.invoke('via', method, args),
  onEvent: (fn) => ipcRenderer.on('via-event', (_e, value) => fn(value)),
  pathForFile: (file) => webUtils.getPathForFile(file),
});
