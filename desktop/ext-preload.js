// =============================================================================
// FINDRA EXTENSIONS POPOVER PRELOAD
// Exposed exclusively to Findra's trusted extensions UI (popover & manager)
// =============================================================================

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('findraExtensions', {
  list: () => ipcRenderer.invoke('extensions:list'),
  installFromStore: (urlOrId) => ipcRenderer.invoke('extensions:installFromStoreUrl', urlOrId),
  loadUnpacked: () => ipcRenderer.invoke('extensions:loadUnpacked'),
  toggle: (id, enabled) => ipcRenderer.invoke('extensions:toggle', { id, enabled }),
  remove: (id) => ipcRenderer.invoke('extensions:remove', id),
  openPopup: (popupUrl) => ipcRenderer.send('extensions:openPopup', popupUrl),
  openOptions: (optionsUrl) => ipcRenderer.send('extensions:openOptions', optionsUrl),
  openExtensionsPage: () => ipcRenderer.send('extensions:openManagerTab'),
  openStore: () => ipcRenderer.send('extensions:openStoreTab'),
  closePopover: () => ipcRenderer.send('extensions:closePopover'),
  getStoreContext: () => ipcRenderer.invoke('extensions:getStoreContext'),
  onExtensionsUpdated: (callback) => {
    const handler = (_event, list) => callback(list);
    ipcRenderer.on('extensions:updated', handler);
    return () => ipcRenderer.removeListener('extensions:updated', handler);
  },
  onStoreContext: (callback) => {
    const handler = (_event, info) => callback(info);
    ipcRenderer.on('extensions:store-context', handler);
    return () => ipcRenderer.removeListener('extensions:store-context', handler);
  }
});
