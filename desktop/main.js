const { app, BrowserWindow, WebContentsView, Menu, ipcMain, session, dialog } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const { spawn } = require('child_process');
const { FilterSet, Engine } = require('adblock-rs');
const { FindraAIEngine } = require('./ai-engine');
const { FindraExtensionManager, parseChromeWebStoreId } = require('./extension-manager');

let aiEngine = null;
function getAIEngine() {
  if (!aiEngine) {
    aiEngine = new FindraAIEngine({ findraBaseUrl });
  }
  return aiEngine;
}

// ---------------- GLOBAL ERROR SHIELD ----------------
// Prevent uncaught exceptions (such as "Object has been destroyed" during window/tab close or async teardown)
// from ever popping fatal native error dialogs in Findra
process.on('uncaughtException', (err) => {
  const msg = err && err.message ? err.message : String(err);
  if (msg.includes('Object has been destroyed') || msg.includes('destroyed') || msg.includes('WebContents')) {
    // Teardown race condition safely swallowed
    return;
  }
  console.warn('[Findra Main Process] Safely handled uncaught exception:', msg);
});

process.on('unhandledRejection', (reason) => {
  console.warn('[Findra Main Process] Safely handled unhandled rejection:', reason);
});

// Disable Blink AutomationControlled feature so navigator.webdriver is false (fixes Google "This browser or app may not be secure")
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

// Enable native trackpad swipe history navigation gestures (macOS two-finger swipe)
app.commandLine.appendSwitch('enable-features', 'TouchpadOverscrollHistoryNavigation');
app.commandLine.appendSwitch('overscroll-history-navigation', '1');

// Findra Shield Native Brave adblock-rust Engine State
let adblockEngine = null;
let isShieldEnabled = true;
let totalBlockedAds = 0;

// Standard Chrome User Agent Generation (Matches Chromium engine version exactly to prevent Google blocking sign-in)
const CHROME_VERSION = process.versions.chrome || '130.0.6723.191';
const CHROME_MAJOR = CHROME_VERSION.split('.')[0] || '130';

function getCleanChromeUA() {
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;
  } else if (process.platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;
}

// Global User-Agent fallback across entire runtime (all windows, popups, webviews, workers, and background fetches)
app.userAgentFallback = getCleanChromeUA();

function getMainSession() {
  return session.fromPartition('persist:findra-main');
}

let cookieFlushDebounce = null;

function setupSessionPersistenceAndAuth() {
  const mainSes = getMainSession();
  const cleanUA = getCleanChromeUA();

  // Set the standard Chrome User Agent globally on both main and default sessions
  mainSes.setUserAgent(cleanUA);
  session.defaultSession.setUserAgent(cleanUA);

  // Set pristine Chrome Client Hints and Headers for Google Accounts
  const setupHeadersForSession = (ses) => {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const url = details.url || '';
      const headers = { ...details.requestHeaders };

      // Standard Chrome UA
      headers['User-Agent'] = cleanUA;

      // For Google authentication and OAuth domains
      if (url.includes('google.com') || url.includes('googleapis.com') || url.includes('gstatic.com') || url.includes('youtube.com')) {
        headers['Sec-CH-UA'] = `"Chromium";v="${CHROME_MAJOR}", "Google Chrome";v="${CHROME_MAJOR}", "Not?A_Brand";v="99"`;
        headers['Sec-CH-UA-Mobile'] = '?0';
        headers['Sec-CH-UA-Platform'] = process.platform === 'darwin' ? '"macOS"' : (process.platform === 'win32' ? '"Windows"' : '"Linux"');
      }

      callback({ requestHeaders: headers });
    });
  };

  setupHeadersForSession(mainSes);
  setupHeadersForSession(session.defaultSession);

  // Automatically flush cookies to SQLite disk storage when changed so logins are permanently remembered
  mainSes.cookies.on('changed', () => {
    clearTimeout(cookieFlushDebounce);
    cookieFlushDebounce = setTimeout(() => {
      mainSes.cookies.flushStore().catch(() => {});
    }, 1000);
  });
}

let mainWindow = null;
let sidePanelView = null;
let isSidePanelOpen = false;
let extensionsPopoverView = null;
let isExtensionsPopoverOpen = false;
let suggestionsPopoverView = null;
let isSuggestionsPopoverOpen = false;
let suggestionsPopoverReady = false;
let pendingSuggestionsPayload = null;
let extensionPopupWindow = null;
let extensionManager = null;

// ---------------- BROWSING HISTORY & AUTOCOMPLETE STORE ----------------
const MAX_HISTORY_ENTRIES = 2000;
let browsingHistory = [];
let historyLoaded = false;
let historySaveTimer = null;

function getHistoryFilePath() {
  return path.join(app.getPath('userData'), 'findra-history.json');
}

function loadHistory() {
  if (historyLoaded) return browsingHistory;
  historyLoaded = true;
  try {
    const filePath = getHistoryFilePath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) {
        browsingHistory = parsed.filter((e) => e && typeof e.url === 'string');
      }
    }
  } catch (e) {
    browsingHistory = [];
  }
  return browsingHistory;
}

function saveHistory() {
  clearTimeout(historySaveTimer);
  historySaveTimer = setTimeout(() => {
    try {
      fs.writeFile(getHistoryFilePath(), JSON.stringify(browsingHistory), 'utf8', () => {});
    } catch (e) {}
  }, 300);
}

function shouldRecordHistoryUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return rawUrl.startsWith('http://') || rawUrl.startsWith('https://');
}

function extractSearchQueryFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname === '/search' || parsed.pathname.endsWith('/search')) {
      const q = (parsed.searchParams.get('q') || '').trim();
      if (q) return q;
    }
  } catch (e) {}
  return '';
}

function recordHistoryVisit(rawUrl, rawTitle = '') {
  if (!shouldRecordHistoryUrl(rawUrl)) return;
  loadHistory();

  let cleanUrl = rawUrl.trim();
  let hostFallback = cleanUrl;
  try {
    const parsed = new URL(cleanUrl);
    hostFallback = parsed.hostname.replace(/^www\./, '');
  } catch (e) {}

  const searchQuery = extractSearchQueryFromUrl(cleanUrl);
  const entryType = searchQuery ? 'search' : 'site';
  const cleanTitle = (rawTitle || '').trim();
  const displayTitle = searchQuery || (cleanTitle && cleanTitle !== 'Untitled' ? cleanTitle : hostFallback);

  const existingIdx = browsingHistory.findIndex((item) => item.url === cleanUrl);
  const now = Date.now();
  if (existingIdx >= 0) {
    const existing = browsingHistory[existingIdx];
    existing.visitCount = (existing.visitCount || 1) + 1;
    existing.lastVisited = now;
    if (displayTitle && displayTitle !== hostFallback) {
      existing.title = displayTitle;
    } else if (!existing.title) {
      existing.title = displayTitle;
    }
    if (searchQuery) {
      existing.query = searchQuery;
      existing.type = 'search';
    }
    browsingHistory.splice(existingIdx, 1);
    browsingHistory.unshift(existing);
  } else {
    browsingHistory.unshift({
      url: cleanUrl,
      title: displayTitle,
      query: searchQuery || undefined,
      type: entryType,
      visitCount: 1,
      lastVisited: now
    });
  }

  if (browsingHistory.length > MAX_HISTORY_ENTRIES) {
    browsingHistory.length = MAX_HISTORY_ENTRIES;
  }
  saveHistory();
}

function updateHistoryTitle(rawUrl, rawTitle) {
  if (!shouldRecordHistoryUrl(rawUrl) || !rawTitle) return;
  const cleanTitle = rawTitle.trim();
  if (!cleanTitle || cleanTitle === 'Untitled') return;
  loadHistory();
  const entry = browsingHistory.find((item) => item.url === rawUrl);
  if (entry && entry.type !== 'search') {
    entry.title = cleanTitle;
    saveHistory();
  }
}

function getHistorySuggestions(rawQuery, limit = 6) {
  loadHistory();
  const q = (rawQuery || '').trim().toLowerCase();
  if (!q) return [];
  const qNoProto = q.replace(/^https?:\/\/(www\.)?/, '');

  const scored = [];
  for (const entry of browsingHistory) {
    const urlStr = entry.url || '';
    const cleanUrl = urlStr.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    const lowerUrl = cleanUrl.toLowerCase();
    const lowerTitle = (entry.title || '').toLowerCase();
    const lowerQuery = (entry.query || '').toLowerCase();

    if (!lowerUrl.includes(qNoProto) && !lowerTitle.includes(q) && !lowerQuery.includes(q)) {
      continue;
    }

    let score = 0;
    if (lowerUrl.startsWith(qNoProto) || lowerQuery.startsWith(q)) score += 120;
    else if (lowerTitle.startsWith(q)) score += 90;
    else if (lowerUrl.includes('.' + qNoProto) || lowerTitle.includes(' ' + q)) score += 55;
    else score += 25;

    const ageHours = Math.max(0, (Date.now() - (entry.lastVisited || 0)) / 3600000);
    score += Math.max(0, 30 - Math.min(30, ageHours * 0.5));
    score += Math.min(20, (entry.visitCount || 1) * 2);

    scored.push({
      score,
      item: {
        type: entry.type === 'search' ? 'history-search' : 'history',
        title: entry.title || cleanUrl,
        url: urlStr,
        displayUrl: entry.type === 'search' ? '' : cleanUrl,
        value: entry.type === 'search' && entry.query ? entry.query : urlStr
      }
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

function closeSuggestionsPopover() {
  if (!isSuggestionsPopoverOpen) return;
  isSuggestionsPopoverOpen = false;
  pendingSuggestionsPayload = null;
  if (suggestionsPopoverView && !suggestionsPopoverView.isDestroyed?.()) {
    try {
      suggestionsPopoverView.setVisible(false);
      suggestionsPopoverView.setBounds({ x: -9999, y: -9999, width: 0, height: 0 });
      if (isWindowAlive(mainWindow) && mainWindow.contentView) {
        mainWindow.contentView.removeChildView(suggestionsPopoverView);
      }
    } catch (e) {}
  }
}

function showSuggestionsPopover(payload) {
  if (!isWindowAlive(mainWindow) || isHtmlFullScreen) return;
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const anchor = payload?.anchor;
  if (items.length === 0 || !anchor) {
    closeSuggestionsPopover();
    return;
  }

  let bounds;
  try {
    bounds = mainWindow.getContentBounds();
  } catch (e) {
    return;
  }

  const rowHeight = 42;
  const height = Math.min(items.length * rowHeight + 14, Math.max(bounds.height - 96, 120));
  const width = Math.max(280, Math.min(Math.round(anchor.width), bounds.width - 24));
  const x = Math.max(8, Math.min(Math.round(anchor.left), bounds.width - width - 8));
  const y = Math.max(TOOLBAR_HEIGHT - 2, Math.round(anchor.bottom + 4));

  pendingSuggestionsPayload = { items, activeIndex: -1 };
  isSuggestionsPopoverOpen = true;

  try {
    if (!suggestionsPopoverView || suggestionsPopoverView.isDestroyed?.() || !suggestionsPopoverView.webContents || suggestionsPopoverView.webContents.isDestroyed()) {
      suggestionsPopoverReady = false;
      suggestionsPopoverView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          preload: path.join(__dirname, 'suggestions-preload.js')
        }
      });
      try {
        suggestionsPopoverView.setBackgroundColor('#181920');
        suggestionsPopoverView.setBorderRadius(12);
      } catch (e) {}
      mainWindow.contentView.addChildView(suggestionsPopoverView);
      suggestionsPopoverView.webContents.loadFile(path.join(__dirname, 'ui', 'suggestions-popover.html'));
      suggestionsPopoverView.webContents.once('did-finish-load', () => {
        suggestionsPopoverReady = true;
        if (isSuggestionsPopoverOpen && pendingSuggestionsPayload) {
          try {
            suggestionsPopoverView.webContents.send('suggestions:data', pendingSuggestionsPayload);
          } catch (e) {}
        }
      });
    } else {
      mainWindow.contentView.addChildView(suggestionsPopoverView);
      if (suggestionsPopoverReady) {
        suggestionsPopoverView.webContents.send('suggestions:data', pendingSuggestionsPayload);
      }
    }

    suggestionsPopoverView.setBounds({ x, y, width, height });
    suggestionsPopoverView.setVisible(true);
  } catch (e) {
    isSuggestionsPopoverOpen = false;
  }
}

// HTML5 Fullscreen state (YouTube video fullscreen, etc.)
let isHtmlFullScreen = false;
let fullScreenTabId = null;

function setHtmlFullScreen(enabled, tabId = null) {
  if (isHtmlFullScreen === enabled) return;
  isHtmlFullScreen = enabled;
  fullScreenTabId = enabled ? (tabId || activeTabId) : null;

  updateLayout();

  if (isWindowAlive(mainWindow)) {
    try {
      mainWindow.webContents.send('fullscreen:changed', isHtmlFullScreen);
    } catch (e) {}
  }
}

let tabs = new Map();
let activeTabId = null;
let nextTabId = 1;

// Toolbar height: Tab Bar (38px) + Navigation Toolbar (40px) + Bookmarks Bar (32px) = 110px
const TOOLBAR_HEIGHT = 78;
const SIDE_PANEL_WIDTH = 440;

const DEFAULT_CLOUD_URL = 'https://findra-q4pt.onrender.com';
let configPath = '';

function getNewTabUrl() {
  const localNewTab = path.join(__dirname, 'ui', 'newtab.html');
  if (fs.existsSync(localNewTab)) {
    return `file://${localNewTab}`;
  }
  return findraBaseUrl;
}

// Safe liveness check helpers
function isWindowAlive(win) {
  try {
    return Boolean(win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed());
  } catch (e) {
    return false;
  }
}

function isTabAlive(tab) {
  try {
    return Boolean(
      tab &&
      tab.view &&
      (typeof tab.view.isDestroyed === 'function' ? !tab.view.isDestroyed() : true) &&
      tab.view.webContents &&
      !tab.view.webContents.isDestroyed()
    );
  } catch (e) {
    return false;
  }
}

function getConfigPath() {
  if (!configPath) {
    try {
      configPath = path.join(app.getPath('userData'), 'findra-config.json');
    } catch (e) {
      configPath = path.join(__dirname, 'findra-config.json');
    }
  }
  return configPath;
}

function loadConfig() {
  try {
    const cp = getConfigPath();
    if (fs.existsSync(cp)) {
      return JSON.parse(fs.readFileSync(cp, 'utf8'));
    }
  } catch (e) {}
  return {};
}

function saveConfig(cfg) {
  try {
    const cp = getConfigPath();
    fs.writeFileSync(cp, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (e) {}
}

let userConfig = {};
let findraBaseUrl = DEFAULT_CLOUD_URL;

// Initialize Findra endpoint directly from Cloud URL (no localhost required!)
function getExtensionsHtmlUrl() {
  const url = `file://${path.join(__dirname, 'ui', 'extensions.html')}`;
  return url;
}

function getExtensionManager() {
  if (!extensionManager) {
    extensionManager = new FindraExtensionManager({
      app,
      getSession: getMainSession,
      userConfig,
      saveConfig,
      chromeVersion: CHROME_VERSION,
      cleanUA: getCleanChromeUA(),
      onChange: (list) => {
        broadcastExtensionsState(list);
      }
    });
  }
  return extensionManager;
}

function getExtensionsStoreContextForActiveTab() {
  const activeTab = tabs.get(activeTabId);
  if (!isTabAlive(activeTab)) {
    return { isStorePage: false, cwsId: null, url: '', title: '', installed: false };
  }
  const url = activeTab.url || '';
  const cwsId = parseChromeWebStoreId(url);
  if (!cwsId) {
    return { isStorePage: false, cwsId: null, url, title: activeTab.title || '', installed: false };
  }
  const installed = getExtensionManager()
    .listExtensions()
    .some((ext) => ext.cwsId === cwsId);
  return {
    isStorePage: true,
    cwsId,
    url,
    title: (activeTab.title || 'Chrome Extension').replace(/\s*-\s*Chrome Web Store$/i, '').trim(),
    installed
  };
}

function broadcastExtensionsState(list = null) {
  const extensions = list || getExtensionManager().listExtensions();
  const storeCtx = getExtensionsStoreContextForActiveTab();
  if (isWindowAlive(mainWindow)) {
    try {
      mainWindow.webContents.send('extensions:updated', extensions);
      mainWindow.webContents.send('extensions:store-context', storeCtx);
    } catch (e) {}
  }
  if (extensionsPopoverView && !extensionsPopoverView.isDestroyed?.() && extensionsPopoverView.webContents && !extensionsPopoverView.webContents.isDestroyed()) {
    try {
      extensionsPopoverView.webContents.send('extensions:updated', extensions);
      extensionsPopoverView.webContents.send('extensions:store-context', storeCtx);
    } catch (e) {}
  }
  for (const [, tab] of tabs.entries()) {
    if (!isTabAlive(tab)) continue;
    if ((tab.url || '').endsWith('/ui/extensions.html')) {
      try {
        tab.view.webContents.send('extensions:updated', extensions);
      } catch (e) {}
    }
  }
}

function getBoundsForExtensionsPopover() {
  if (!isWindowAlive(mainWindow)) return { x: -9999, y: -9999, width: 0, height: 0 };
  let bounds;
  try {
    bounds = mainWindow.getContentBounds();
  } catch (e) {
    return { x: -9999, y: -9999, width: 0, height: 0 };
  }
  const width = Math.min(368, Math.max(bounds.width - 24, 280));
  const height = Math.min(480, Math.max(bounds.height - 96, 260));
  const x = Math.max(bounds.width - width - 16, 8);
  const y = 76;
  return { x, y, width, height };
}

function closeExtensionsPopover() {
  if (!isExtensionsPopoverOpen) return;
  isExtensionsPopoverOpen = false;
  if (extensionsPopoverView && !extensionsPopoverView.isDestroyed?.()) {
    try {
      extensionsPopoverView.setVisible(false);
      extensionsPopoverView.setBounds({ x: -9999, y: -9999, width: 0, height: 0 });
      if (isWindowAlive(mainWindow) && mainWindow.contentView) {
        mainWindow.contentView.removeChildView(extensionsPopoverView);
      }
    } catch (e) {}
  }
}

function toggleExtensionsPopover() {
  if (!isWindowAlive(mainWindow)) return;
  if (isExtensionsPopoverOpen) {
    closeExtensionsPopover();
    return;
  }

  isExtensionsPopoverOpen = true;
  try {
    if (!extensionsPopoverView || extensionsPopoverView.isDestroyed?.() || !extensionsPopoverView.webContents || extensionsPopoverView.webContents.isDestroyed()) {
      extensionsPopoverView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          preload: path.join(__dirname, 'ext-preload.js')
        }
      });
      try {
        extensionsPopoverView.setBackgroundColor('#14141d');
        extensionsPopoverView.setBorderRadius(14);
      } catch (e) {}
      mainWindow.contentView.addChildView(extensionsPopoverView);
      extensionsPopoverView.webContents.loadFile(path.join(__dirname, 'ui', 'extensions-popover.html'));
      extensionsPopoverView.webContents.once('did-finish-load', () => {
        broadcastExtensionsState();
      });
    } else {
      mainWindow.contentView.addChildView(extensionsPopoverView);
      broadcastExtensionsState();
    }
    extensionsPopoverView.setBounds(getBoundsForExtensionsPopover());
    extensionsPopoverView.setVisible(true);
  } catch (e) {
    isExtensionsPopoverOpen = false;
  }
}

function openExtensionPopupWindow(popupUrl) {
  if (!popupUrl || !popupUrl.startsWith('chrome-extension://') || !isWindowAlive(mainWindow)) return;
  closeExtensionsPopover();

  if (extensionPopupWindow && !extensionPopupWindow.isDestroyed()) {
    try { extensionPopupWindow.close(); } catch (e) {}
  }

  const parentBounds = mainWindow.getBounds();
  const winW = 390;
  const winH = 540;
  const x = Math.round(parentBounds.x + parentBounds.width - winW - 24);
  const y = Math.round(parentBounds.y + 84);

  extensionPopupWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x,
    y,
    parent: mainWindow,
    frame: false,
    resizable: true,
    backgroundColor: '#14141d',
    webPreferences: {
      partition: 'persist:findra-main',
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  extensionPopupWindow.loadURL(popupUrl);
  extensionPopupWindow.on('blur', () => {
    if (extensionPopupWindow && !extensionPopupWindow.isDestroyed()) {
      try { extensionPopupWindow.close(); } catch (e) {}
    }
  });
  extensionPopupWindow.on('closed', () => {
    extensionPopupWindow = null;
  });
}

function isTrustedExtensionsCaller(event) {
  const wc = event.sender;
  if (!wc || wc.isDestroyed?.()) return false;
  if (isWindowAlive(mainWindow) && wc === mainWindow.webContents) return true;
  if (extensionsPopoverView && !extensionsPopoverView.isDestroyed?.() && wc === extensionsPopoverView.webContents) return true;
  const senderUrl = event.senderFrame?.url || wc.getURL() || '';
  return senderUrl.startsWith('file://') && senderUrl.endsWith('/ui/extensions.html');
}

function initFindraEndpoint() {
  userConfig = loadConfig();
  if (userConfig.cloudUrl && typeof userConfig.cloudUrl === 'string' && userConfig.cloudUrl.trim()) {
    findraBaseUrl = userConfig.cloudUrl.trim();
  } else {
    findraBaseUrl = DEFAULT_CLOUD_URL;
  }
}

function getBoundsForView(isSidePanel = false) {
  if (!isWindowAlive(mainWindow)) return { x: 0, y: 0, width: 0, height: 0 };
  let bounds;
  try {
    bounds = mainWindow.getContentBounds();
  } catch (e) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  // When active tab is in HTML fullscreen (e.g. YouTube video full screen),
  // expand view to fill 100% of the window/screen from (0, 0), completely hiding the tab bar
  if (isHtmlFullScreen) {
    if (isSidePanel) {
      return { x: -9999, y: -9999, width: 0, height: 0 };
    }
    return {
      x: 0,
      y: 0,
      width: bounds.width,
      height: bounds.height
    };
  }

  const contentHeight = Math.max(bounds.height - TOOLBAR_HEIGHT, 100);

  if (isSidePanel) {
    return {
      x: Math.max(bounds.width - SIDE_PANEL_WIDTH, 0),
      y: TOOLBAR_HEIGHT,
      width: SIDE_PANEL_WIDTH,
      height: contentHeight
    };
  }

  const mainWidth = isSidePanelOpen ? Math.max(bounds.width - SIDE_PANEL_WIDTH, 200) : bounds.width;
  return {
    x: 0,
    y: TOOLBAR_HEIGHT,
    width: mainWidth,
    height: contentHeight
  };
}

function updateLayout() {
  if (!isWindowAlive(mainWindow)) return;

  // Resize side panel if open
  if (sidePanelView && !sidePanelView.isDestroyed?.() && sidePanelView.webContents && !sidePanelView.webContents.isDestroyed()) {
    try {
      if (isSidePanelOpen && !isHtmlFullScreen) {
        sidePanelView.setBounds(getBoundsForView(true));
        sidePanelView.setVisible(true);
      } else {
        sidePanelView.setVisible(false);
        sidePanelView.setBounds({ x: -9999, y: -9999, width: 0, height: 0 });
      }
    } catch (e) {}
  }

  // Resize all tabs
  const mainBounds = getBoundsForView(false);
  for (const [id, tab] of tabs.entries()) {
    if (!isTabAlive(tab)) continue;
    try {
      if (id === activeTabId) {
        tab.view.setBounds(mainBounds);
        tab.view.setVisible(true);
      } else {
        tab.view.setVisible(false);
        tab.view.setBounds({ x: -9999, y: -9999, width: 0, height: 0 });
      }
    } catch (e) {}
  }

  // Resize extensions popover if open
  if (extensionsPopoverView && !extensionsPopoverView.isDestroyed?.() && extensionsPopoverView.webContents && !extensionsPopoverView.webContents.isDestroyed()) {
    try {
      if (isExtensionsPopoverOpen && !isHtmlFullScreen) {
        extensionsPopoverView.setBounds(getBoundsForExtensionsPopover());
        extensionsPopoverView.setVisible(true);
      } else {
        extensionsPopoverView.setVisible(false);
        extensionsPopoverView.setBounds({ x: -9999, y: -9999, width: 0, height: 0 });
      }
    } catch (e) {}
  }

  // Hide suggestions popover on layout change
  closeSuggestionsPopover();

  // Keep renderer in sync with window fullscreen state
  try {
    mainWindow.webContents.send('window:fullscreen-changed', mainWindow.isFullScreen());
  } catch (e) {}
}

function broadcastTabState() {
  if (!isWindowAlive(mainWindow)) return;

  const tabList = [];
  for (const [id, tab] of tabs.entries()) {
    if (!isTabAlive(tab)) continue;
    tabList.push({
      id,
      title: tab.title || 'Untitled',
      url: tab.url || '',
      favicon: tab.favicon,
      isLoading: Boolean(tab.isLoading),
      isAudioPlaying: Boolean(tab.isAudioPlaying),
      hasMedia: Boolean(tab.hasMedia),
      isActive: id === activeTabId
    });
  }

  try {
    if (isWindowAlive(mainWindow)) {
      mainWindow.webContents.send('tabs:updated', {
        tabs: tabList,
        activeTabId,
        isSidePanelOpen
      });
    }
  } catch (e) {
    return;
  }

  const activeTab = tabs.get(activeTabId);
  if (isTabAlive(activeTab)) {
    const wc = activeTab.view.webContents;
    let canBack = false;
    let canFwd = false;
    try {
      canBack = wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack();
      canFwd = wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward();
    } catch (e) {}

    try {
      if (isWindowAlive(mainWindow)) {
        let displayUrl = activeTab.url || '';
        if (displayUrl.startsWith('file://') && displayUrl.endsWith('/ui/extensions.html')) {
          displayUrl = 'findra://extensions';
        }
        mainWindow.webContents.send('navigation:state', {
          url: displayUrl,
          title: activeTab.title || 'Untitled',
          canGoBack: canBack,
          canGoForward: canFwd,
          isLoading: Boolean(activeTab.isLoading)
        });
        mainWindow.webContents.send('extensions:store-context', getExtensionsStoreContextForActiveTab());
        mainWindow.webContents.send('shield:stats', {
          totalBlocked: activeTab.blockedCount || 0,
          sessionTotalBlocked: totalBlockedAds,
          enabled: isShieldEnabled
        });
      }
    } catch (e) {}
  }
}

function createTab(initialUrl = null) {
  if (!isWindowAlive(mainWindow)) return null;

  let urlToLoad = initialUrl || getNewTabUrl();
  if (urlToLoad === 'chrome://extensions' || urlToLoad === 'findra://extensions') {
    urlToLoad = getExtensionsHtmlUrl();
  }
  const id = `tab-${nextTabId++}`;

  const view = new WebContentsView({
    webPreferences: {
      partition: 'persist:findra-main',
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true,
      webSecurity: true,
      scrollBounce: true,
      preload: path.join(__dirname, 'tab-preload.js')
    }
  });

  // Use clean standard Google Chrome User-Agent to ensure seamless Google Account login
  view.webContents.setUserAgent(getCleanChromeUA());

  try {
    mainWindow.contentView.addChildView(view);
  } catch (e) {}

  const tab = {
    id,
    view,
    title: 'New Tab',
    url: urlToLoad,
    favicon: null,
    isLoading: true,
    isAudioPlaying: false,
    hasMedia: false,
    blockedCount: 0
  };

  tabs.set(id, tab);

  const wc = view.webContents;

  // Reset per-tab blocked counter & media state when a new top-level document navigation starts
  wc.on('did-start-navigation', (_e, _navUrl, isInPlace, isMainFrame) => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    if (isMainFrame && !isInPlace) {
      tab.blockedCount = 0;
      tab.hasMedia = false;
      tab.isAudioPlaying = false;
      if (id === activeTabId) {
        try {
          mainWindow.webContents.send('shield:stats', {
            totalBlocked: 0,
            sessionTotalBlocked: totalBlockedAds,
            enabled: isShieldEnabled
          });
        } catch (e) {}
      }
    }
  });

  // Hook tab webContents events safely
  wc.on('did-start-loading', () => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.isLoading = true;
    broadcastTabState();
  });

  wc.on('did-stop-loading', () => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.isLoading = false;
    try {
      tab.url = wc.getURL();
      tab.title = wc.getTitle() || 'Untitled';
    } catch (e) {}
    broadcastTabState();
  });

  wc.on('did-navigate', (_e, navUrl) => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.url = navUrl;
    recordHistoryVisit(navUrl, tab.title);
    broadcastTabState();
    broadcastExtensionsState();
  });

  wc.on('did-navigate-in-page', (_e, navUrl) => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.url = navUrl;
    recordHistoryVisit(navUrl, tab.title);
    broadcastTabState();
    broadcastExtensionsState();
  });

  wc.on('focus', () => {
    closeExtensionsPopover();
    closeSuggestionsPopover();
  });

  wc.on('page-title-updated', (_e, title) => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.title = title || 'Untitled';
    updateHistoryTitle(tab.url, tab.title);
    broadcastTabState();
  });

  wc.on('page-favicon-updated', (_e, favicons) => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    if (favicons && favicons.length > 0) {
      tab.favicon = favicons[0];
      broadcastTabState();
    }
  });

  wc.on('media-started-playing', () => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.isAudioPlaying = true;
    tab.hasMedia = true;
    broadcastTabState();
  });

  wc.on('media-paused', () => {
    if (!isTabAlive(tab) || !isWindowAlive(mainWindow)) return;
    tab.isAudioPlaying = false;
    broadcastTabState();
  });

  // Handle HTML5 Fullscreen (YouTube full screen video mode)
  wc.on('enter-html-full-screen', () => {
    if (!isTabAlive(tab)) return;
    setHtmlFullScreen(true, tab.id);
  });

  wc.on('leave-html-full-screen', () => {
    setHtmlFullScreen(false);
  });

  // Handle popup windows and OAuth sign-in flows (Google, Apple, Microsoft, GitHub, etc.)
  wc.setWindowOpenHandler(({ url, disposition, features }) => {
    const isAuth = url.includes('accounts.google.com') ||
                   url.includes('/oauth') ||
                   url.includes('/auth') ||
                   url.includes('login.live.com') ||
                   url.includes('appleid.apple.com') ||
                   url.includes('github.com/login') ||
                   url.includes('facebook.com/v') ||
                   url.includes('signin') ||
                   (features && (features.includes('width=') || features.includes('height=')));

    // Allow dedicated popup window for OAuth authentication so window.opener and tokens work!
    if (isAuth || disposition === 'new-window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          center: true,
          title: 'Sign In',
          autoHideMenuBar: true,
          userAgent: getCleanChromeUA(),
          webPreferences: {
            partition: 'persist:findra-main',
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
            preload: path.join(__dirname, 'tab-preload.js')
          }
        }
      };
    }

    // Normal link target="_blank" navigates in the current tab
    try {
      if (!wc.isDestroyed()) {
        wc.loadURL(url);
      }
    } catch (e) {}
    return { action: 'deny' };
  });

  // Ensure any newly spawned popup or OAuth window gets clean standard Chrome User-Agent immediately
  wc.on('did-create-window', (childWindow) => {
    try {
      if (childWindow && !childWindow.isDestroyed() && childWindow.webContents) {
        childWindow.webContents.setUserAgent(getCleanChromeUA());
      }
    } catch (e) {}
  });

  // Load URL
  try {
    wc.loadURL(urlToLoad);
  } catch (e) {}

  // Switch to this new tab
  switchTab(id);
  return id;
}

function switchTab(id) {
  if (!tabs.has(id)) return;
  if (!isWindowAlive(mainWindow)) return;

  // If switching tabs while in HTML fullscreen, exit fullscreen cleanly
  if (isHtmlFullScreen && fullScreenTabId && fullScreenTabId !== id) {
    const prevTab = tabs.get(fullScreenTabId);
    if (isTabAlive(prevTab)) {
      try {
        prevTab.view.webContents.executeJavaScript('if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});');
      } catch (e) {}
    }
    setHtmlFullScreen(false);
  }

  closeExtensionsPopover();
  closeSuggestionsPopover();
  activeTabId = id;
  const activeTab = tabs.get(id);
  if (!isTabAlive(activeTab)) return;

  try {
    mainWindow.contentView.addChildView(activeTab.view);
  } catch (e) {}

  // Bring side panel to front if open
  if (isSidePanelOpen && sidePanelView && !sidePanelView.isDestroyed?.()) {
    try {
      mainWindow.contentView.addChildView(sidePanelView);
    } catch (e) {}
  }

  updateLayout();
  broadcastTabState();
  notifySidePanelTabUpdated();
}

function closeTab(id) {
  if (!tabs.has(id)) return;
  if (fullScreenTabId === id || isHtmlFullScreen) {
    setHtmlFullScreen(false);
  }
  const tab = tabs.get(id);
  tabs.delete(id);

  if (tab && tab.view) {
    try {
      if (isWindowAlive(mainWindow) && mainWindow.contentView) {
        mainWindow.contentView.removeChildView(tab.view);
      }
    } catch (e) {}

    try {
      if (tab.view.webContents && !tab.view.webContents.isDestroyed()) {
        tab.view.webContents.removeAllListeners();
        tab.view.webContents.close();
      }
    } catch (e) {}
  }

  if (activeTabId === id) {
    const remainingIds = Array.from(tabs.keys());
    if (remainingIds.length > 0) {
      switchTab(remainingIds[remainingIds.length - 1]);
    } else {
      if (isWindowAlive(mainWindow)) {
        createTab(getNewTabUrl());
      }
    }
  } else {
    broadcastTabState();
  }
}

function navigateActiveTab(input) {
  const activeTab = tabs.get(activeTabId);
  if (!isTabAlive(activeTab)) return;

  let target = (input || '').trim();
  if (!target) return;

  if (target === 'findra://newtab' || target === 'about:blank' || target === 'newtab' || target === 'home') {
    target = getNewTabUrl();
  } else if (target === 'chrome://extensions' || target === 'findra://extensions') {
    target = getExtensionsHtmlUrl();
  } else if (target.startsWith('http://') || target.startsWith('https://') || target.startsWith('file://')) {
    // Valid absolute URL
  } else if (target.includes('.') && !target.includes(' ')) {
    target = 'https://' + target;
  } else {
    // Execute query in Findra
    const rawQuery = target;
    target = `${findraBaseUrl}/search?q=${encodeURIComponent(rawQuery)}`;
    recordHistoryVisit(target, rawQuery);
  }

  closeSuggestionsPopover();
  activeTab.url = target;
  broadcastTabState();
  try {
    activeTab.view.webContents.loadURL(target);
    if (!target.includes('newtab.html')) {
      activeTab.view.webContents.focus();
    }
  } catch (e) {}
}

function toggleSidePanel() {
  if (!isWindowAlive(mainWindow)) return;
  isSidePanelOpen = !isSidePanelOpen;

  try {
    if (isSidePanelOpen) {
      if (!sidePanelView || sidePanelView.isDestroyed?.() || !sidePanelView.webContents || sidePanelView.webContents.isDestroyed()) {
        sidePanelView = new WebContentsView({
          webPreferences: {
            partition: 'persist:findra-sidepanel',
            contextIsolation: true,
            preload: path.join(__dirname, 'ai-preload.js')
          }
        });
        mainWindow.contentView.addChildView(sidePanelView);
        sidePanelView.webContents.loadFile(path.join(__dirname, 'ui', 'findra-ai.html'));
      } else {
        mainWindow.contentView.addChildView(sidePanelView);
      }
    } else if (sidePanelView && !sidePanelView.isDestroyed?.()) {
      mainWindow.contentView.removeChildView(sidePanelView);
    }
  } catch (e) {}

  updateLayout();
  broadcastTabState();
  notifySidePanelTabUpdated();
}

function notifySidePanelTabUpdated() {
  if (isSidePanelOpen && sidePanelView && !sidePanelView.isDestroyed?.() && sidePanelView.webContents && !sidePanelView.webContents.isDestroyed()) {
    try {
      sidePanelView.webContents.send('ai:active-tab-updated');
    } catch (e) {}
  }
}

async function getActiveTabContext() {
  const activeTab = tabs.get(activeTabId);
  if (!isTabAlive(activeTab)) {
    return { title: 'New Tab', url: '', domain: '', content: '', isYouTube: false };
  }

  const tabUrl = activeTab.url || '';
  const tabTitle = activeTab.title || 'Untitled';
  let domain = '';
  try {
    domain = new URL(tabUrl).hostname;
  } catch (e) {}

  const isYouTube = domain.includes('youtube.com');

  let content = '';
  try {
    content = await activeTab.view.webContents.executeJavaScript(`
      (() => {
        try {
          if (location.hostname.includes('youtube.com') && location.pathname.includes('/watch')) {
            const vTitle = document.querySelector('h1.ytd-watch-metadata, #title h1')?.innerText || document.title;
            const channel = document.querySelector('#channel-name, ytd-channel-name')?.innerText || '';
            const desc = document.querySelector('#description-inline-expander, #description')?.innerText || '';
            return "YouTube Video: " + vTitle + "\\nChannel: " + channel + "\\nDescription: " + desc.slice(0, 3000);
          }

          const article = document.querySelector('article') || document.querySelector('main') || document.querySelector('#content');
          const root = article || document.body;
          if (!root) return document.title || '';

          const clone = root.cloneNode(true);
          const removeSelectors = ['script', 'style', 'nav', 'footer', 'header', 'noscript', 'iframe', 'svg', '.advertisement', '.ad-container'];
          removeSelectors.forEach(sel => {
            clone.querySelectorAll(sel).forEach(el => el.remove());
          });

          const text = clone.innerText || clone.textContent || '';
          return text.replace(/\\s+/g, ' ').trim().slice(0, 10000);
        } catch (err) {
          return document.title || '';
        }
      })()
    `, true);
  } catch (e) {
    content = tabTitle;
  }

  return {
    title: tabTitle,
    url: tabUrl,
    domain: domain.replace(/^www\\./, ''),
    content: content || tabTitle,
    isYouTube
  };
}

function setupApplicationMenu() {
  const template = [
    {
      label: 'Findra Browser',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Findra Cloud Settings...',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            if (isWindowAlive(mainWindow)) {
              mainWindow.webContents.send('show:cloudConfig', findraBaseUrl);
            }
          }
        },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'New Tab',
          accelerator: 'CmdOrCtrl+T',
          click: () => createTab(getNewTabUrl())
        },
        {
          label: 'Close Tab',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            if (activeTabId) closeTab(activeTabId);
          }
        },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Focus Address Bar',
          accelerator: 'CmdOrCtrl+L',
          click: () => {
            if (isWindowAlive(mainWindow)) {
              mainWindow.webContents.send('shortcut:focusOmnibox');
            }
          }
        },
        {
          label: 'Toggle Findra AI Panel',
          accelerator: 'CmdOrCtrl+B',
          click: toggleSidePanel
        },
        {
          label: 'Reload Page',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            const tab = tabs.get(activeTabId);
            if (isTabAlive(tab)) {
              try { tab.view.webContents.reload(); } catch (e) {}
            }
          }
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'History',
      submenu: [
        {
          label: 'Back',
          accelerator: 'CmdOrCtrl+[',
          click: () => {
            const tab = tabs.get(activeTabId);
            if (!isTabAlive(tab)) return;
            const wc = tab.view.webContents;
            try {
              if (wc.navigationHistory && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
              else if (wc.canGoBack()) wc.goBack();
            } catch (e) {}
          }
        },
        {
          label: 'Forward',
          accelerator: 'CmdOrCtrl+]',
          click: () => {
            const tab = tabs.get(activeTabId);
            if (!isTabAlive(tab)) return;
            const wc = tab.view.webContents;
            try {
              if (wc.navigationHistory && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
              else if (wc.canGoForward()) wc.goForward();
            } catch (e) {}
          }
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

let ipcHandlersInitialized = false;

function setupIpcHandlers() {
  if (ipcHandlersInitialized) return;
  ipcHandlersInitialized = true;

  // Trackpad two-finger horizontal swipe from tab content
  ipcMain.on('tab:gesture-back', (event) => {
    for (const [, tab] of tabs.entries()) {
      if (isTabAlive(tab) && tab.view.webContents === event.sender) {
        try {
          const history = tab.view.webContents.navigationHistory;
          if (history && history.canGoBack()) history.goBack();
          else if (tab.view.webContents.canGoBack()) tab.view.webContents.goBack();
        } catch (e) {}
        return;
      }
    }
  });

  ipcMain.on('tab:gesture-forward', (event) => {
    for (const [, tab] of tabs.entries()) {
      if (isTabAlive(tab) && tab.view.webContents === event.sender) {
        try {
          const history = tab.view.webContents.navigationHistory;
          if (history && history.canGoForward()) history.goForward();
          else if (tab.view.webContents.canGoForward()) tab.view.webContents.goForward();
        } catch (e) {}
        return;
      }
    }
  });

  // HTML5 Fullscreen synchronization from tab DOM (e.g. YouTube video full screen)
  ipcMain.on('tab:fullscreen-change', (event, isFs) => {
    for (const [id, tab] of tabs.entries()) {
      if (isTabAlive(tab) && tab.view.webContents === event.sender) {
        setHtmlFullScreen(Boolean(isFs), id);
        return;
      }
    }
  });

  // Setup IPC Handlers
  ipcMain.on('browser:newTab', (_e, url) => createTab(url || getNewTabUrl()));
  ipcMain.on('browser:switchTab', (_e, id) => switchTab(id));
  ipcMain.on('browser:closeTab', (_e, id) => closeTab(id));
  ipcMain.on('browser:duplicateTab', (_e, id) => {
    const tab = tabs.get(id);
    if (tab) createTab(tab.url);
  });
  ipcMain.on('browser:closeOtherTabs', (_e, id) => {
    for (const [tabId] of tabs.entries()) {
      if (tabId !== id) closeTab(tabId);
    }
  });
  ipcMain.on('browser:showTabContextMenu', (_e, { tabId }) => {
    if (!isWindowAlive(mainWindow)) return;
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'New Tab',
        accelerator: 'CmdOrCtrl+T',
        click: () => createTab(getNewTabUrl())
      },
      {
        label: 'Reload',
        accelerator: 'CmdOrCtrl+R',
        click: () => {
          const tab = tabs.get(tabId);
          if (isTabAlive(tab)) {
            try { tab.view.webContents.reload(); } catch (e) {}
          }
        }
      },
      {
        label: 'Duplicate Tab',
        click: () => {
          const tab = tabs.get(tabId);
          if (tab) createTab(tab.url);
        }
      },
      { type: 'separator' },
      {
        label: 'Close Tab',
        accelerator: 'CmdOrCtrl+W',
        click: () => closeTab(tabId)
      },
      {
        label: 'Close Other Tabs',
        click: () => {
          for (const [id] of tabs.entries()) {
            if (id !== tabId) closeTab(id);
          }
        }
      }
    ]);
    try {
      contextMenu.popup({ window: mainWindow });
    } catch (e) {}
  });
  ipcMain.on('browser:navigate', (_e, url) => navigateActiveTab(url));
  ipcMain.on('browser:goBack', () => {
    const tab = tabs.get(activeTabId);
    if (!isTabAlive(tab)) return;
    const wc = tab.view.webContents;
    try {
      if (wc.navigationHistory && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (wc.canGoBack()) wc.goBack();
    } catch (e) {}
  });
  ipcMain.on('browser:goForward', () => {
    const tab = tabs.get(activeTabId);
    if (!isTabAlive(tab)) return;
    const wc = tab.view.webContents;
    try {
      if (wc.navigationHistory && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (wc.canGoForward()) wc.goForward();
    } catch (e) {}
  });
  ipcMain.on('browser:reload', () => {
    const tab = tabs.get(activeTabId);
    if (isTabAlive(tab)) {
      try { tab.view.webContents.reload(); } catch (e) {}
    }
  });
  ipcMain.on('browser:goHome', () => navigateActiveTab(getNewTabUrl()));
  ipcMain.on('browser:toggleSidePanel', toggleSidePanel);
  ipcMain.on('browser:openSidePanelWithPrompt', (_e, prompt) => {
    if (!isSidePanelOpen) toggleSidePanel();
    if (sidePanelView && !sidePanelView.isDestroyed?.() && sidePanelView.webContents && !sidePanelView.webContents.isDestroyed()) {
      sidePanelView.webContents.send('ai:set-prompt', prompt);
    }
  });

  // ---------------- FINDRA AI IPC HANDLERS ----------------
  ipcMain.handle('ai:getPageContext', async () => {
    const activeTab = tabs.get(activeTabId);
    if (!isTabAlive(activeTab)) {
      return { title: 'New Tab', url: '', domain: '', content: '', isYouTube: false };
    }
    const tabUrl = activeTab.url || '';
    const tabTitle = activeTab.title || 'Untitled';
    let domain = '';
    try { domain = new URL(tabUrl).hostname; } catch (e) {}

    const isYouTube = domain.includes('youtube.com');
    let content = '';

    try {
      content = await activeTab.view.webContents.executeJavaScript(`
        (() => {
          try {
            if (location.hostname.includes('youtube.com') && location.pathname.includes('/watch')) {
              const videoTitle = document.querySelector('h1.ytd-watch-metadata, #title h1')?.innerText || document.title;
              const channel = document.querySelector('#channel-name, ytd-channel-name')?.innerText || '';
              const description = document.querySelector('#description-inline-expander, #description')?.innerText || '';
              return "YouTube Video: " + videoTitle + "\\nChannel: " + channel + "\\nDescription: " + description.slice(0, 4000);
            }
            const article = document.querySelector('article') || document.querySelector('main') || document.querySelector('#content') || document.body;
            if (!article) return document.title || '';
            const clone = article.cloneNode(true);
            const removeSelectors = ['script', 'style', 'nav', 'footer', 'header', 'noscript', 'iframe', 'svg', '.advertisement', '.ad-container'];
            removeSelectors.forEach(sel => {
              clone.querySelectorAll(sel).forEach(el => el.remove());
            });
            const text = clone.innerText || clone.textContent || '';
            return text.replace(/\\s+/g, ' ').trim().slice(0, 10000);
          } catch(err) {
            return document.title || '';
          }
        })()
      `, true);
    } catch (e) {
      content = tabTitle;
    }

    return {
      title: tabTitle,
      url: tabUrl,
      domain: domain.replace(/^www\./, ''),
      content: content || tabTitle,
      isYouTube
    };
  });

  ipcMain.handle('ai:searchInternet', async (_e, query) => {
    return await getAIEngine().searchInternet(query);
  });

  ipcMain.on('ai:chat-start', (event, params) => {
    const engine = getAIEngine();
    engine.streamChat({
      ...params,
      onSources: (sources) => {
        try { event.sender.send('ai:stream-sources', sources); } catch (e) {}
      },
      onChunk: (chunk) => {
        try { event.sender.send('ai:stream-chunk', chunk); } catch (e) {}
      },
      onDone: (fullText, sources) => {
        try { event.sender.send('ai:stream-done', fullText, sources); } catch (e) {}
      },
      onError: (err) => {
        try { event.sender.send('ai:stream-error', err); } catch (e) {}
      }
    });
  });

  ipcMain.on('ai:chat-cancel', (_e, chatId) => {
    getAIEngine().cancelStream(chatId);
  });

  ipcMain.on('ai:openTab', (_e, url) => {
    if (url) createTab(url);
  });

  ipcMain.handle('ai:getSettings', () => {
    return userConfig.aiSettings || null;
  });

  ipcMain.handle('ai:saveSettings', (_e, settings) => {
    userConfig.aiSettings = settings;
    saveConfig(userConfig);
    return true;
  });

  // Window controls (close/cut, minimize, toggle fullscreen for macOS fullscreen mode)
  ipcMain.on('window:close', () => {
    if (isWindowAlive(mainWindow)) mainWindow.close();
  });
  ipcMain.on('window:minimize', () => {
    if (isWindowAlive(mainWindow)) mainWindow.minimize();
  });
  ipcMain.on('window:toggleFullScreen', () => {
    if (isWindowAlive(mainWindow)) mainWindow.setFullScreen(!mainWindow.isFullScreen());
  });
  ipcMain.handle('window:isFullScreen', () => {
    return isWindowAlive(mainWindow) ? mainWindow.isFullScreen() : false;
  });

  // Real-time suggestions: local visited history + Findra search API
  ipcMain.handle('browser:fetchSuggestions', async (_e, query) => {
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) return [];

    const historyMatches = getHistorySuggestions(cleanQuery, 5);
    let apiSuggestions = [];

    if (cleanQuery.length >= 2 && !cleanQuery.startsWith('http://') && !cleanQuery.startsWith('https://')) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 500);
        const res = await fetch(`${findraBaseUrl}/api/suggest?q=${encodeURIComponent(cleanQuery)}`, {
          signal: controller.signal
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.suggestions)) {
            const seenValues = new Set(historyMatches.map((h) => (h.value || '').toLowerCase()));
            apiSuggestions = data.suggestions
              .filter((s) => typeof s === 'string' && s.trim() && !seenValues.has(s.trim().toLowerCase()))
              .slice(0, 5)
              .map((s) => ({
                type: 'search',
                title: s.trim(),
                url: '',
                displayUrl: '',
                value: s.trim()
              }));
          }
        }
      } catch (e) {}
    }

    return [...historyMatches, ...apiSuggestions].slice(0, 8);
  });

  ipcMain.on('suggestions:show', (_e, payload) => {
    showSuggestionsPopover(payload);
  });

  ipcMain.on('suggestions:hide', () => {
    closeSuggestionsPopover();
  });

  ipcMain.on('suggestions:highlight', (_e, activeIndex) => {
    if (suggestionsPopoverView && !suggestionsPopoverView.isDestroyed?.() && suggestionsPopoverView.webContents && !suggestionsPopoverView.webContents.isDestroyed()) {
      try {
        suggestionsPopoverView.webContents.send('suggestions:activeIndex', activeIndex);
      } catch (e) {}
    }
  });

  ipcMain.on('suggestions:select', (_e, item) => {
    closeSuggestionsPopover();
    const target = item && (item.url || item.value);
    if (target) {
      navigateActiveTab(target);
    }
  });

  // Global Media Play/Pause Control for Toolbar Music Icon
  ipcMain.handle('media:togglePlayback', async () => {
    const activeTab = tabs.get(activeTabId);
    let targetTab = null;

    // 1. Prefer currently playing tab (active tab first if it's playing)
    if (isTabAlive(activeTab) && activeTab.isAudioPlaying) {
      targetTab = activeTab;
    } else {
      for (const [, t] of tabs.entries()) {
        if (isTabAlive(t) && t.isAudioPlaying) {
          targetTab = t;
          break;
        }
      }
    }

    // 2. Otherwise prefer active tab if it has paused media, or any tab with paused media
    if (!targetTab) {
      if (isTabAlive(activeTab) && activeTab.hasMedia) {
        targetTab = activeTab;
      } else {
        for (const [, t] of tabs.entries()) {
          if (isTabAlive(t) && t.hasMedia) {
            targetTab = t;
            break;
          }
        }
      }
    }

    // 3. Fallback to active tab
    if (!targetTab && isTabAlive(activeTab)) {
      targetTab = activeTab;
    }
    if (!targetTab) return { state: 'none' };

    const toggleScript = `
      (function() {
        const mediaEls = Array.from(document.querySelectorAll('video, audio'));
        const playing = mediaEls.filter(el => !el.paused && !el.ended && el.readyState > 0);
        if (playing.length > 0) {
          playing.forEach(el => { try { el.pause(); } catch (e) {} });
          return { state: 'paused', count: playing.length };
        }
        const candidate = mediaEls.find(el => el.readyState > 0 || el.currentSrc || el.src) || mediaEls[0];
        if (candidate) {
          try {
            const p = candidate.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
            return { state: 'playing', count: 1 };
          } catch (e) {}
        }
        const ytBtn = document.querySelector('.ytp-play-button');
        if (ytBtn) {
          ytBtn.click();
          return { state: 'toggled', count: 1 };
        }
        return { state: 'none', count: 0 };
      })();
    `;

    try {
      const wc = targetTab.view.webContents;
      let result = await wc.executeJavaScript(toggleScript, true);

      // If nothing found in top frame, check subframes (embedded players)
      if ((!result || result.state === 'none') && wc.mainFrame && Array.isArray(wc.mainFrame.framesInSubtree)) {
        for (const frame of wc.mainFrame.framesInSubtree) {
          if (frame === wc.mainFrame) continue;
          try {
            const subRes = await frame.executeJavaScript(toggleScript, true);
            if (subRes && subRes.state !== 'none') {
              result = subRes;
              break;
            }
          } catch (e) {}
        }
      }

      if (result && result.state === 'paused') {
        targetTab.isAudioPlaying = false;
        broadcastTabState();
      } else if (result && result.state === 'playing') {
        targetTab.isAudioPlaying = true;
        targetTab.hasMedia = true;
        broadcastTabState();
      }

      return result || { state: 'none' };
    } catch (e) {
      return { state: 'error' };
    }
  });

  // Cloud URL configuration
  ipcMain.handle('browser:getCloudUrl', () => {
    return findraBaseUrl;
  });

  ipcMain.handle('browser:setCloudUrl', (_e, newUrl) => {
    let clean = (newUrl || '').trim();
    if (clean && !clean.startsWith('http://') && !clean.startsWith('https://')) {
      clean = 'https://' + clean;
    }
    if (!clean) clean = DEFAULT_CLOUD_URL;
    findraBaseUrl = clean;
    userConfig.cloudUrl = clean;
    saveConfig(userConfig);

    // Update active tab or navigate home
    const activeTab = tabs.get(activeTabId);
    if (activeTab) {
      navigateActiveTab(findraBaseUrl);
    }
    return findraBaseUrl;
  });

  // Shield (AdBlock) IPC handlers
  ipcMain.handle('shield:getStatus', () => {
    const activeTab = tabs.get(activeTabId);
    const tabBlocked = isTabAlive(activeTab) ? (activeTab.blockedCount || 0) : 0;
    return {
      enabled: isShieldEnabled,
      blockedCount: tabBlocked,
      sessionTotalBlocked: totalBlockedAds
    };
  });

  // Native Brave adblock-rust cosmetic filter retrieval (Solution 3)
  ipcMain.handle('shield:getCosmeticResources', (_e, url) => {
    if (!isShieldEnabled || !adblockEngine || !url) return null;
    try {
      return adblockEngine.urlCosmeticResources(url);
    } catch (e) {
      return null;
    }
  });

  ipcMain.handle('shield:toggle', (_e, enabled) => {
    isShieldEnabled = !!enabled;
    userConfig.shieldEnabled = isShieldEnabled;
    saveConfig(userConfig);

    console.log(`🛡️ [Findra Shield] Native adblock-rust filtering: ${isShieldEnabled ? 'ON' : 'OFF'}`);

    const activeTab = tabs.get(activeTabId);
    const tabBlocked = isTabAlive(activeTab) ? (activeTab.blockedCount || 0) : 0;

    if (isWindowAlive(mainWindow)) {
      try {
        mainWindow.webContents.send('shield:stats', {
          totalBlocked: tabBlocked,
          sessionTotalBlocked: totalBlockedAds,
          enabled: isShieldEnabled,
        });
      } catch (e) {}
    }

    return {
      enabled: isShieldEnabled,
      blockedCount: tabBlocked,
      sessionTotalBlocked: totalBlockedAds,
    };
  });

  // ---------------- EXTENSIONS MANAGER IPC HANDLERS ----------------
  ipcMain.on('extensions:togglePopover', toggleExtensionsPopover);
  ipcMain.on('extensions:closePopover', closeExtensionsPopover);

  ipcMain.handle('extensions:getSummary', () => {
    const list = getExtensionManager().listExtensions();
    return {
      extensions: list,
      storeContext: getExtensionsStoreContextForActiveTab()
    };
  });

  ipcMain.handle('extensions:getStoreContext', () => {
    return getExtensionsStoreContextForActiveTab();
  });

  ipcMain.handle('extensions:list', (event) => {
    if (!isTrustedExtensionsCaller(event)) return [];
    return getExtensionManager().listExtensions();
  });

  ipcMain.handle('extensions:installFromStoreUrl', async (event, urlOrId) => {
    const senderUrl = event.senderFrame?.url || event.sender?.getURL?.() || '';
    const isStoreOrigin =
      senderUrl.startsWith('https://chromewebstore.google.com/') ||
      senderUrl.startsWith('https://chrome.google.com/webstore/');

    if (!isTrustedExtensionsCaller(event) && !isStoreOrigin) {
      return { ok: false, error: 'Unauthorized extension installation caller.' };
    }

    try {
      const ext = await getExtensionManager().installFromChromeWebStore(urlOrId);
      return { ok: true, extension: ext, extensions: getExtensionManager().listExtensions() };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to install Chrome Web Store extension.' };
    }
  });

  ipcMain.handle('extensions:loadUnpacked', async (event) => {
    if (!isTrustedExtensionsCaller(event)) {
      return { ok: false, error: 'Unauthorized caller.' };
    }
    if (!isWindowAlive(mainWindow)) {
      return { ok: false, error: 'Main window unavailable.' };
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Unpacked Chrome Extension Folder',
      properties: ['openDirectory']
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    try {
      const ext = await getExtensionManager().installUnpacked(result.filePaths[0]);
      return { ok: true, extension: ext, extensions: getExtensionManager().listExtensions() };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to load unpacked extension.' };
    }
  });

  ipcMain.handle('extensions:toggle', async (event, { id, enabled }) => {
    if (!isTrustedExtensionsCaller(event)) {
      return { ok: false, error: 'Unauthorized caller.' };
    }
    try {
      const extensions = await getExtensionManager().toggleExtension(id, enabled);
      return { ok: true, extensions };
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not update extension state.' };
    }
  });

  ipcMain.handle('extensions:remove', async (event, id) => {
    if (!isTrustedExtensionsCaller(event)) {
      return { ok: false, error: 'Unauthorized caller.' };
    }
    try {
      const extensions = await getExtensionManager().removeExtension(id);
      return { ok: true, extensions };
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not remove extension.' };
    }
  });

  ipcMain.on('extensions:openPopup', (event, popupUrl) => {
    if (!isTrustedExtensionsCaller(event)) return;
    openExtensionPopupWindow(popupUrl);
  });

  ipcMain.on('extensions:openOptions', (event, optionsUrl) => {
    if (!isTrustedExtensionsCaller(event) || !optionsUrl) return;
    if (optionsUrl.startsWith('chrome-extension://')) {
      closeExtensionsPopover();
      createTab(optionsUrl);
    }
  });

  ipcMain.on('extensions:openManagerTab', (event) => {
    if (!isTrustedExtensionsCaller(event)) return;
    closeExtensionsPopover();
    createTab(getExtensionsHtmlUrl());
  });

  ipcMain.on('extensions:openStoreTab', (event) => {
    if (!isTrustedExtensionsCaller(event)) return;
    closeExtensionsPopover();
    createTab('https://chromewebstore.google.com/');
  });
}

function createWindow() {
  initFindraEndpoint();

  const isMac = process.platform === 'darwin';

  const windowOptions = {
    width: 1360,
    height: 880,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#121216',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  };

  if (isMac) {
    windowOptions.titleBarStyle = 'hiddenInset';
    windowOptions.trafficLightPosition = { x: 14, y: 14 };
  } else {
    // Windows & Linux: native titleBarOverlay with dark controls matching tab row
    windowOptions.titleBarStyle = 'hidden';
    windowOptions.titleBarOverlay = {
      color: '#111116',
      symbolColor: '#cbd5e1',
      height: 42
    };
  }

  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));

  mainWindow.on('resize', updateLayout);

  // Synchronize HTML fullscreen with main window chrome
  mainWindow.on('enter-html-full-screen', () => {
    setHtmlFullScreen(true);
  });

  mainWindow.on('leave-html-full-screen', () => {
    setHtmlFullScreen(false);
  });

  // Synchronize window fullscreen state (for macOS fullscreen traffic lights)
  mainWindow.on('enter-full-screen', () => {
    if (isWindowAlive(mainWindow)) {
      mainWindow.webContents.send('window:fullscreen-changed', true);
    }
  });

  mainWindow.on('leave-full-screen', () => {
    if (isWindowAlive(mainWindow)) {
      mainWindow.webContents.send('window:fullscreen-changed', false);
    }
    if (isHtmlFullScreen) {
      setHtmlFullScreen(false);
      const activeTab = tabs.get(activeTabId);
      if (isTabAlive(activeTab)) {
        try {
          activeTab.view.webContents.executeJavaScript('if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});');
        } catch (e) {}
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    for (const [, tab] of tabs.entries()) {
      try {
        if (tab && tab.view && tab.view.webContents && !tab.view.webContents.isDestroyed()) {
          tab.view.webContents.removeAllListeners();
          tab.view.webContents.close();
        }
      } catch (e) {}
    }
    tabs.clear();
    activeTabId = null;
    sidePanelView = null;
    extensionsPopoverView = null;
    if (extensionPopupWindow && !extensionPopupWindow.isDestroyed()) {
      try { extensionPopupWindow.close(); } catch (e) {}
    }
    extensionPopupWindow = null;
  });

  // Handle macOS native 3-finger swipe gesture
  mainWindow.on('swipe', (_event, direction) => {
    const tab = tabs.get(activeTabId);
    if (!isTabAlive(tab)) return;
    const wc = tab.view.webContents;
    try {
      const history = wc.navigationHistory;
      if (direction === 'right') { // Swipe right -> Back
        if (history && history.canGoBack()) history.goBack();
        else if (wc.canGoBack()) wc.goBack();
      } else if (direction === 'left') { // Swipe left -> Forward
        if (history && history.canGoForward()) history.goForward();
        else if (wc.canGoForward()) wc.goForward();
      }
    } catch (e) {}
  });

  // Handle hardware mouse/trackpad back & forward commands
  mainWindow.on('app-command', (_event, cmd) => {
    const tab = tabs.get(activeTabId);
    if (!isTabAlive(tab)) return;
    const wc = tab.view.webContents;
    try {
      const history = wc.navigationHistory;
      if (cmd === 'browser-backward') {
        if (history && history.canGoBack()) history.goBack();
        else if (wc.canGoBack()) wc.goBack();
      } else if (cmd === 'browser-forward') {
        if (history && history.canGoForward()) history.goForward();
        else if (wc.canGoForward()) wc.goForward();
      }
    } catch (e) {}
  });

  // Create initial tab once UI finishes loading
  mainWindow.webContents.once('did-finish-load', () => {
    createTab(getNewTabUrl());
    if (isWindowAlive(mainWindow)) {
      mainWindow.webContents.send('window:fullscreen-changed', mainWindow.isFullScreen());
    }
  });

  setupApplicationMenu();
}

function isAuthOrIdentityRequest(url, referrer) {
  const u = (url || '').toLowerCase();
  const r = (referrer || '').toLowerCase();

  // If request originates from an authentication, signup, or account management flow
  if (r.includes('accounts.google.com') ||
      r.includes('accounts.youtube.com') ||
      r.includes('myaccount.google.com') ||
      r.includes('mail.google.com') ||
      r.includes('login.live.com') ||
      r.includes('appleid.apple.com') ||
      r.includes('github.com/login')) {
    return true;
  }

  // Target authentication, account management, identity, token, telemetry verification, and captcha endpoints
  if (u.includes('accounts.google.com') ||
      u.includes('accounts.youtube.com') ||
      u.includes('myaccount.google.com') ||
      u.includes('ssl.gstatic.com') ||
      u.includes('www.gstatic.com') ||
      u.includes('gstatic.com/recaptcha') ||
      u.includes('google.com/recaptcha') ||
      u.includes('recaptcha.net') ||
      u.includes('apis.google.com') ||
      u.includes('oauth2.googleapis.com') ||
      u.includes('identitytoolkit.googleapis.com') ||
      u.includes('play.google.com/log') ||
      u.includes('googleusercontent.com') ||
      u.includes('login.live.com') ||
      u.includes('appleid.apple.com') ||
      u.includes('github.com/session')) {
    return true;
  }

  return false;
}

function setupAdblockInSession(ses) {
  if (!ses || !ses.webRequest) return;

  const filter = { urls: ['*://*/*'] };

  ses.webRequest.onBeforeRequest(filter, (details, callback) => {
    if (!isShieldEnabled || !adblockEngine) {
      return callback({});
    }

    const url = details.url || '';

    // Never block internal app, file, devtools or blob schemes
    if (url.startsWith('file:') || url.startsWith('data:') || url.startsWith('devtools:') || url.startsWith('chrome-extension:') || url.startsWith('blob:')) {
      return callback({});
    }

    // Never block Google, YouTube, Gmail or other account sign-up, login, or authentication endpoints
    if (isAuthOrIdentityRequest(url, details.referrer)) {
      return callback({});
    }

    // Map resource type to adblock-rs format
    let resType = 'other';
    switch (details.resourceType) {
      case 'mainFrame': resType = 'main_frame'; break;
      case 'subFrame': resType = 'sub_frame'; break;
      case 'stylesheet': resType = 'stylesheet'; break;
      case 'script': resType = 'script'; break;
      case 'image': resType = 'image'; break;
      case 'font': resType = 'font'; break;
      case 'object': resType = 'object'; break;
      case 'xmlhttprequest': resType = 'xmlhttprequest'; break;
      case 'ping': resType = 'ping'; break;
      case 'cspReport': resType = 'csp_report'; break;
      case 'media': resType = 'media'; break;
      case 'websocket': resType = 'websocket'; break;
      default: resType = 'other'; break;
    }

    const sourceUrl = details.referrer || url;
    const method = details.method ? details.method.toLowerCase() : 'get';

    try {
      const match = adblockEngine.check(url, sourceUrl, resType, method, true);
      if (match && match.should_block) {
        totalBlockedAds++;

        let matchedTabId = null;
        let matchedTab = null;
        if (typeof details.webContentsId === 'number') {
          for (const [tid, t] of tabs.entries()) {
            if (isTabAlive(t) && t.view.webContents.id === details.webContentsId) {
              matchedTabId = tid;
              matchedTab = t;
              break;
            }
          }
        }
        if (matchedTab) {
          matchedTab.blockedCount = (matchedTab.blockedCount || 0) + 1;
        }

        if (isWindowAlive(mainWindow) && matchedTabId === activeTabId) {
          try {
            mainWindow.webContents.send('shield:stats', {
              totalBlocked: matchedTab.blockedCount,
              sessionTotalBlocked: totalBlockedAds,
              enabled: isShieldEnabled,
              url: url,
            });
          } catch (e) {}
        }

        if (match.redirect) {
          return callback({ redirectURL: match.redirect });
        }
        return callback({ cancel: true });
      }
    } catch (e) {}

    return callback({});
  });
}

async function setupAdBlocker() {
  try {
    userConfig = loadConfig();
    if (typeof userConfig.shieldEnabled === 'boolean') {
      isShieldEnabled = userConfig.shieldEnabled;
    }

    console.log('🛡️ [Findra Shield] Initializing native Brave adblock-rust engine...');

    let cachePath = path.join(__dirname, 'findra-adblock-rust-cache.bin');
    if (!fs.existsSync(cachePath)) {
      try {
        const userCache = path.join(app.getPath('userData'), 'findra-adblock-rust-cache.bin');
        if (fs.existsSync(userCache)) cachePath = userCache;
      } catch (e) {}
    }

    if (fs.existsSync(cachePath)) {
      const t0 = Date.now();
      const buf = fs.readFileSync(cachePath);
      const arrayBuf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      adblockEngine = new Engine(new FilterSet());
      adblockEngine.deserialize(arrayBuf);
      console.log(`🛡️ [Findra Shield] Native adblock-rust engine loaded in ${Date.now() - t0}ms!`);
    } else {
      console.log('🛡️ [Findra Shield] Compiling native adblock-rust filter set...');
      const filterSet = new FilterSet(true);
      filterSet.addFilters([
        '||doubleclick.net^',
        '||googleads.g.doubleclick.net^',
        '||adservice.google.com^',
        '||pagead2.googlesyndication.com^',
        '||static.doubleclick.net^',
        '||taboola.com^',
        '||outbrain.com^',
        '||criteo.com^',
        '||adnxs.com^',
        '@@||youtube.com/api/stats/',
        '@@||youtube.com/pagead/',
        '@@||youtube.com/ptracking',
        '@@||youtube.com/youtubei/v1/player/ad_break',
        '@@||googlevideo.com/videoplayback'
      ].join('\n'));
      adblockEngine = new Engine(filterSet);
    }

    setupAdblockInSession(getMainSession());
    setupAdblockInSession(session.defaultSession);
    console.log('🛡️ [Findra Shield] Native adblock-rust filtering active on all browser sessions!');
  } catch (err) {
    console.error('[-] Error setting up Findra Shield (adblock-rust):', err);
  }
}

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && app.dock) {
    try {
      const dockIconCandidates = [
        path.join(__dirname, 'icon_1024.png'),
        path.join(__dirname, '..', 'build_assets', 'icon_1024.png')
      ];
      const dockIcon = dockIconCandidates.find((p) => fs.existsSync(p));
      if (dockIcon) app.dock.setIcon(dockIcon);
    } catch (e) {}
  }
  setupSessionPersistenceAndAuth();
  await setupAdBlocker();
  await getExtensionManager().loadSavedExtensionsOnStartup();
  setupIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', async () => {
  try {
    await getMainSession().cookies.flushStore();
    console.log('🔒 [Findra Session] Cookies successfully flushed to disk.');
  } catch (e) {}
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
