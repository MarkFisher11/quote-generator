const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quoteDesktop', {
  exportPdf: (payload) => ipcRenderer.invoke('desktop:export-pdf', payload),
});
