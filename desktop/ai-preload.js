// =============================================================================
// FINDRA AI PRELOAD BRIDGE
// Secure IPC context bridge connecting Findra AI sidebar to Electron main process
// =============================================================================

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('findraAI', {
  // Fetch metadata and cleaned readable content of currently active browser tab
  getActivePageContext: () => ipcRenderer.invoke('ai:getPageContext'),

  // Direct internet search grounding
  searchInternet: (query) => ipcRenderer.invoke('ai:searchInternet', query),

  // Chat streaming
  startChatStream: (params) => {
    ipcRenderer.send('ai:chat-start', params);
  },

  cancelChatStream: (chatId) => {
    ipcRenderer.send('ai:chat-cancel', chatId);
  },

  // Stream event listeners
  onStreamSources: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('ai:stream-sources', handler);
    return () => ipcRenderer.removeListener('ai:stream-sources', handler);
  },

  onStreamChunk: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('ai:stream-chunk', handler);
    return () => ipcRenderer.removeListener('ai:stream-chunk', handler);
  },

  onStreamDone: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('ai:stream-done', handler);
    return () => ipcRenderer.removeListener('ai:stream-done', handler);
  },

  onStreamError: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('ai:stream-error', handler);
    return () => ipcRenderer.removeListener('ai:stream-error', handler);
  },

  // Tab & browser interaction
  openTab: (url) => ipcRenderer.send('ai:openTab', url),
  closeSidePanel: () => ipcRenderer.send('browser:toggleSidePanel'),

  // Listeners for active tab navigation
  onActiveTabUpdated: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('ai:active-tab-updated', handler);
    return () => ipcRenderer.removeListener('ai:active-tab-updated', handler);
  },

  // Listen for prompt pre-fills (from New Tab AI sparkle or Omnibox)
  onSetPrompt: (callback) => {
    const handler = (_event, prompt) => callback(prompt);
    ipcRenderer.on('ai:set-prompt', handler);
    return () => ipcRenderer.removeListener('ai:set-prompt', handler);
  },

  // Settings persistence
  getSettings: () => ipcRenderer.invoke('ai:getSettings'),
  saveSettings: (settings) => ipcRenderer.invoke('ai:saveSettings', settings)
});
