const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('findraBrowser', {
  platform: process.platform,

  // Navigation actions
  navigate: (url) => ipcRenderer.send('browser:navigate', url),
  goBack: () => ipcRenderer.send('browser:goBack'),
  goForward: () => ipcRenderer.send('browser:goForward'),
  reload: () => ipcRenderer.send('browser:reload'),
  goHome: () => ipcRenderer.send('browser:goHome'),

  // Tab management
  newTab: (url) => ipcRenderer.send('browser:newTab', url),
  switchTab: (id) => ipcRenderer.send('browser:switchTab', id),
  closeTab: (id) => ipcRenderer.send('browser:closeTab', id),
  duplicateTab: (id) => ipcRenderer.send('browser:duplicateTab', id),
  closeOtherTabs: (id) => ipcRenderer.send('browser:closeOtherTabs', id),
  showTabContextMenu: (tabId) => ipcRenderer.send('browser:showTabContextMenu', { tabId }),

  // Features
  toggleSidePanel: () => ipcRenderer.send('browser:toggleSidePanel'),
  openSidePanelWithPrompt: (prompt) => ipcRenderer.send('browser:openSidePanelWithPrompt', prompt),
  toggleMediaPlayback: () => ipcRenderer.invoke('media:togglePlayback'),
  fetchSuggestions: (query) => ipcRenderer.invoke('browser:fetchSuggestions', query),
  showSuggestionsPopover: (payload) => ipcRenderer.send('suggestions:show', payload),
  hideSuggestionsPopover: () => ipcRenderer.send('suggestions:hide'),
  setSuggestionHighlight: (index) => ipcRenderer.send('suggestions:highlight', index),

  // Extensions Toolbar & Chrome Web Store Integration
  toggleExtensionsPopover: () => ipcRenderer.send('extensions:togglePopover'),
  closeExtensionsPopover: () => ipcRenderer.send('extensions:closePopover'),
  installStoreExtension: (urlOrId) => ipcRenderer.invoke('extensions:installFromStoreUrl', urlOrId),
  getExtensionsSummary: () => ipcRenderer.invoke('extensions:getSummary'),
  onExtensionsUpdated: (callback) => {
    ipcRenderer.on('extensions:updated', (_event, list) => callback(list));
  },
  onExtensionStoreContext: (callback) => {
    ipcRenderer.on('extensions:store-context', (_event, info) => callback(info));
  },

  // Findra Shield (Ad & Tracker Blocker)
  getShieldStatus: () => ipcRenderer.invoke('shield:getStatus'),
  toggleShield: (enabled) => ipcRenderer.invoke('shield:toggle', enabled),
  onShieldStats: (callback) => {
    ipcRenderer.on('shield:stats', (_event, data) => callback(data));
  },

  // Cloud URL Configuration (No localhost required!)
  getCloudUrl: () => ipcRenderer.invoke('browser:getCloudUrl'),
  setCloudUrl: (url) => ipcRenderer.invoke('browser:setCloudUrl', url),
  onShowCloudConfig: (callback) => {
    ipcRenderer.on('show:cloudConfig', (_event, url) => callback(url));
  },

  // Event listeners from Main process
  onTabsUpdated: (callback) => {
    ipcRenderer.on('tabs:updated', (_event, data) => callback(data));
  },
  onNavigationState: (callback) => {
    ipcRenderer.on('navigation:state', (_event, data) => callback(data));
  },
  onFocusOmnibox: (callback) => {
    ipcRenderer.on('shortcut:focusOmnibox', () => callback());
  },

  // HTML5 Fullscreen state notification
  onFullscreenChange: (callback) => {
    ipcRenderer.on('fullscreen:changed', (_event, isFullScreen) => callback(isFullScreen));
  },

  // Window management & controls (macOS fullscreen traffic lights / cut / close)
  closeWindow: () => ipcRenderer.send('window:close'),
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  toggleFullScreen: () => ipcRenderer.send('window:toggleFullScreen'),
  isFullScreen: () => ipcRenderer.invoke('window:isFullScreen'),
  onWindowFullscreenChange: (callback) => {
    ipcRenderer.on('window:fullscreen-changed', (_event, isFullScreen) => callback(isFullScreen));
  }
});

