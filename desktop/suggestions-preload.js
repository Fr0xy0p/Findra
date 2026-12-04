const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('findraSuggestions', {
  onUpdate: (callback) => {
    ipcRenderer.on('suggestions:data', (_event, payload) => callback(payload));
  },
  onActiveIndex: (callback) => {
    ipcRenderer.on('suggestions:activeIndex', (_event, index) => callback(index));
  },
  select: (item) => ipcRenderer.send('suggestions:select', item),
  close: () => ipcRenderer.send('suggestions:hide')
});
