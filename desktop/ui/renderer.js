// DOM Elements
const tabStrip = document.getElementById('tab-strip');
const btnNewTab = document.getElementById('btn-new-tab');
const btnToolbarNewTab = document.getElementById('btn-toolbar-new-tab');
const btnBack = document.getElementById('btn-back');
const btnForward = document.getElementById('btn-forward');
const btnReload = document.getElementById('btn-reload');
const btnHome = document.getElementById('btn-home');
const omniboxInput = document.getElementById('omnibox-input');
const suggestionsMenu = document.getElementById('suggestions-menu');
const btnQuickGoogle = document.getElementById('btn-quick-google');
const btnQuickYt = document.getElementById('btn-quick-yt');
const btnSidepanel = document.getElementById('btn-sidepanel');

let currentSuggestions = [];
let selectedSuggestionIndex = -1;

// Platform-specific styling adjustments (Windows vs macOS)
if (window.findraBrowser && window.findraBrowser.platform !== 'darwin') {
  const spacer = document.getElementById('traffic-light-spacer');
  if (spacer) spacer.style.display = 'none';
  const tabContainer = document.getElementById('tab-bar-container');
  if (tabContainer) {
    tabContainer.style.paddingLeft = '12px';
    tabContainer.style.paddingRight = '140px'; // Space for Windows window control buttons
  }
}

// ---------------- TAB MANAGEMENT ----------------
function renderTabs(tabList, activeId) {
  // Remove existing tab elements while preserving the new tab button
  const existingTabs = tabStrip.querySelectorAll('.browser-tab');
  existingTabs.forEach(el => el.remove());

  tabList.forEach((tab) => {
    const tabEl = document.createElement('div');
    tabEl.className = `browser-tab ${tab.id === activeId ? 'active' : ''}`;
    tabEl.title = tab.title || tab.url;

    // Favicon or Findra Dolphin logo on New Tab / letter badge
    const isNewTabPage = (tab.url && tab.url.includes('newtab.html')) || (!tab.favicon && tab.title === 'New Tab');
    if (isNewTabPage) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.src = 'findra-logo.png';
      tabEl.appendChild(img);
    } else if (tab.favicon) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.src = tab.favicon;
      img.onerror = () => {
        img.replaceWith(createFallbackFavicon(tab.title));
      };
      tabEl.appendChild(img);
    } else {
      tabEl.appendChild(createFallbackFavicon(tab.title));
    }

    // Title
    const titleSpan = document.createElement('span');
    titleSpan.className = 'tab-title';
    titleSpan.textContent = tab.isLoading ? 'Loading...' : (tab.title || 'New Tab');
    tabEl.appendChild(titleSpan);

    // Audio icon if playing sound
    if (tab.isAudioPlaying) {
      const audioIcon = document.createElement('span');
      audioIcon.className = 'tab-audio-icon';
      audioIcon.textContent = '🔊';
      tabEl.appendChild(audioIcon);
    }

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.className = 'tab-close-btn';
    closeBtn.innerHTML = '×';
    closeBtn.title = 'Close Tab (Cmd+W)';
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      window.findraBrowser.closeTab(tab.id);
    };
    tabEl.appendChild(closeBtn);

    // Switch tab on click
    tabEl.onclick = () => {
      window.findraBrowser.switchTab(tab.id);
    };

    // Right-click context menu (New Tab, Reload, Duplicate, Close)
    tabEl.oncontextmenu = (e) => {
      e.preventDefault();
      window.findraBrowser.showTabContextMenu(tab.id);
    };

    // Place tab immediately before the new tab button
    if (btnNewTab && btnNewTab.parentNode === tabStrip) {
      tabStrip.insertBefore(tabEl, btnNewTab);
    } else {
      tabStrip.appendChild(tabEl);
    }

    if (tab.id === activeId) {
      setTimeout(() => {
        try {
          tabEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        } catch (e) {}
      }, 0);
    }
  });

  // Ensure btnNewTab is inside tabStrip directly adjacent to the last tab
  if (btnNewTab && btnNewTab.parentNode !== tabStrip) {
    tabStrip.appendChild(btnNewTab);
  }
}

function createFallbackFavicon(title) {
  const fallback = document.createElement('div');
  fallback.className = 'tab-favicon-fallback';
  fallback.textContent = (title || 'F').charAt(0).toUpperCase();
  return fallback;
}

// ---------------- NAVIGATION & CONTROLS ----------------
if (btnNewTab) btnNewTab.onclick = () => window.findraBrowser.newTab();
if (btnToolbarNewTab) {
  btnToolbarNewTab.onclick = () => window.findraBrowser.newTab();
}
if (btnBack) btnBack.onclick = () => window.findraBrowser.goBack();
if (btnForward) btnForward.onclick = () => window.findraBrowser.goForward();
if (btnReload) btnReload.onclick = () => window.findraBrowser.reload();
if (btnHome) btnHome.onclick = () => window.findraBrowser.goHome();

// Bookmark Star Button
const btnBookmark = document.getElementById('btn-bookmark');
if (btnBookmark) {
  btnBookmark.onclick = () => {
    btnBookmark.classList.toggle('active');
    const isBookmarked = btnBookmark.classList.contains('active');
    btnBookmark.style.color = isBookmarked ? '#f59e0b' : '#94a3b8';
    btnBookmark.style.fill = isBookmarked ? '#f59e0b' : 'none';
  };
}

// Right Action Toolbar
const btnExtensions = document.getElementById('btn-extensions');
const extBadge = document.getElementById('ext-badge');
const btnAddCwsExt = document.getElementById('btn-add-cws-ext');
let currentStoreContext = null;

if (btnExtensions) {
  btnExtensions.onclick = (e) => {
    e.stopPropagation();
    if (shieldPopover) shieldPopover.classList.add('hidden');
    if (window.findraBrowser && window.findraBrowser.toggleExtensionsPopover) {
      window.findraBrowser.toggleExtensionsPopover();
    } else {
      window.findraBrowser.navigate('findra://extensions');
    }
  };
}

document.addEventListener('click', (e) => {
  if (btnExtensions && !btnExtensions.contains(e.target) && (!btnAddCwsExt || !btnAddCwsExt.contains(e.target))) {
    if (window.findraBrowser && window.findraBrowser.closeExtensionsPopover) {
      window.findraBrowser.closeExtensionsPopover();
    }
  }
});

function updateExtensionsBadge(list) {
  if (!extBadge) return;
  const activeCount = Array.isArray(list) ? list.filter((e) => e.enabled).length : 0;
  if (activeCount > 0) {
    extBadge.textContent = activeCount > 9 ? '9+' : String(activeCount);
    extBadge.classList.remove('hidden');
  } else {
    extBadge.classList.add('hidden');
  }
}

function updateStoreInstallPill(info) {
  currentStoreContext = info;
  if (!btnAddCwsExt) return;
  if (info && info.isStorePage) {
    btnAddCwsExt.classList.remove('hidden');
    if (info.installed) {
      btnAddCwsExt.textContent = 'Installed ✓';
      btnAddCwsExt.classList.add('installed');
      btnAddCwsExt.disabled = true;
    } else {
      btnAddCwsExt.textContent = '+ Add to Findra';
      btnAddCwsExt.classList.remove('installed');
      btnAddCwsExt.disabled = false;
    }
  } else {
    btnAddCwsExt.classList.add('hidden');
  }
}

if (btnAddCwsExt) {
  btnAddCwsExt.onclick = async (e) => {
    e.stopPropagation();
    if (!currentStoreContext?.url || !window.findraBrowser?.installStoreExtension) return;
    btnAddCwsExt.disabled = true;
    btnAddCwsExt.textContent = 'Installing...';
    try {
      const res = await window.findraBrowser.installStoreExtension(currentStoreContext.url);
      if (res && res.ok) {
        updateExtensionsBadge(res.extensions);
        updateStoreInstallPill({ ...currentStoreContext, installed: true });
      } else {
        btnAddCwsExt.textContent = res?.error ? 'Install Failed' : '+ Add to Findra';
        btnAddCwsExt.disabled = false;
        setTimeout(() => updateStoreInstallPill(currentStoreContext), 2500);
      }
    } catch (err) {
      btnAddCwsExt.textContent = '+ Add to Findra';
      btnAddCwsExt.disabled = false;
    }
  };
}

if (window.findraBrowser) {
  if (window.findraBrowser.getExtensionsSummary) {
    window.findraBrowser.getExtensionsSummary().then((summary) => {
      if (summary) {
        updateExtensionsBadge(summary.extensions);
        updateStoreInstallPill(summary.storeContext);
      }
    }).catch(() => {});
  }
  if (window.findraBrowser.onExtensionsUpdated) {
    window.findraBrowser.onExtensionsUpdated(updateExtensionsBadge);
  }
  if (window.findraBrowser.onExtensionStoreContext) {
    window.findraBrowser.onExtensionStoreContext(updateStoreInstallPill);
  }
}

const btnMedia = document.getElementById('btn-media');
if (btnMedia) {
  btnMedia.onclick = async () => {
    if (window.findraBrowser && window.findraBrowser.toggleMediaPlayback) {
      await window.findraBrowser.toggleMediaPlayback();
    }
  };
}

const btnDownloads = document.getElementById('btn-downloads');
if (btnDownloads) {
  btnDownloads.onclick = () => {
    window.findraBrowser.navigate('chrome://downloads');
  };
}

const btnMenu = document.getElementById('btn-menu');
if (btnMenu) {
  btnMenu.onclick = () => openCloudModal();
}

const omniboxShieldBadge = document.getElementById('omnibox-shield-badge');
if (omniboxShieldBadge) {
  omniboxShieldBadge.onclick = (e) => {
    e.stopPropagation();
    if (shieldPopover) shieldPopover.classList.toggle('hidden');
  };
}

// Navigate in the SAME tab!
if (btnQuickGoogle) {
  btnQuickGoogle.onclick = () => window.findraBrowser.navigate('https://accounts.google.com/');
}
if (btnQuickYt) {
  btnQuickYt.onclick = () => window.findraBrowser.navigate('https://www.youtube.com');
}
if (btnSidepanel) {
  btnSidepanel.onclick = () => window.findraBrowser.toggleSidePanel();
}

// Cloud Settings Modal
const btnCloudConfig = document.getElementById('btn-cloud-config');
const cloudModal = document.getElementById('cloud-modal');
const btnCloseCloudModal = document.getElementById('btn-close-cloud-modal');
const cloudUrlInput = document.getElementById('cloud-url-input');
const btnSaveCloudUrl = document.getElementById('btn-save-cloud-url');
const btnResetCloudUrl = document.getElementById('btn-reset-cloud-url');

async function openCloudModal(url) {
  if (cloudModal && cloudUrlInput) {
    const current = url || await window.findraBrowser.getCloudUrl();
    cloudUrlInput.value = current || '';
    cloudModal.classList.remove('hidden');
    cloudUrlInput.focus();
  }
}

function closeCloudModal() {
  if (cloudModal) cloudModal.classList.add('hidden');
}

if (btnCloudConfig) {
  btnCloudConfig.onclick = () => openCloudModal();
}
if (btnCloseCloudModal) {
  btnCloseCloudModal.onclick = closeCloudModal;
}
if (cloudModal) {
  cloudModal.onclick = (e) => {
    if (e.target === cloudModal) closeCloudModal();
  };
}
if (btnResetCloudUrl) {
  btnResetCloudUrl.onclick = async () => {
    const def = 'https://findra-q4pt.onrender.com';
    cloudUrlInput.value = def;
    await window.findraBrowser.setCloudUrl(def);
    closeCloudModal();
  };
}
if (btnSaveCloudUrl) {
  btnSaveCloudUrl.onclick = async () => {
    const val = (cloudUrlInput.value || '').trim();
    if (val) {
      await window.findraBrowser.setCloudUrl(val);
      closeCloudModal();
    }
  };
}

if (window.findraBrowser.onShowCloudConfig) {
  window.findraBrowser.onShowCloudConfig((url) => {
    openCloudModal(url);
  });
}

// Global Shortcuts: Cmd+T (New tab), Cmd+, (Cloud settings)
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 't') {
    e.preventDefault();
    window.findraBrowser.newTab();
  } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
    e.preventDefault();
    openCloudModal();
  }
});

// ---------------- OMNIBOX & SUGGESTIONS ----------------
let isUserEditingOmnibox = false;

omniboxInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    isUserEditingOmnibox = false;
    if (selectedSuggestionIndex >= 0 && currentSuggestions[selectedSuggestionIndex]) {
      const chosen = currentSuggestions[selectedSuggestionIndex];
      submitNavigation(chosen.url || chosen.value || chosen);
    } else {
      submitNavigation(omniboxInput.value);
    }
    omniboxInput.blur();
    hideSuggestions();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    moveSuggestionHighlight(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    moveSuggestionHighlight(-1);
  } else if (e.key === 'Escape') {
    isUserEditingOmnibox = false;
    hideSuggestions();
  }
});

let suggestDebounce = null;
omniboxInput.addEventListener('input', () => {
  isUserEditingOmnibox = true;
  clearTimeout(suggestDebounce);
  const q = omniboxInput.value.trim();
  if (!q) {
    hideSuggestions();
    return;
  }

  suggestDebounce = setTimeout(async () => {
    try {
      const suggestions = await window.findraBrowser.fetchSuggestions(q);
      if (omniboxInput.value.trim() === q && document.activeElement === omniboxInput) {
        showSuggestions(suggestions);
      }
    } catch (err) {
      hideSuggestions();
    }
  }, 60);
});

omniboxInput.addEventListener('blur', () => {
  isUserEditingOmnibox = false;
  setTimeout(() => {
    if (document.activeElement !== omniboxInput) {
      hideSuggestions();
    }
  }, 160);
});

function submitNavigation(val) {
  const target = (val || '').trim();
  if (!target) return;
  isUserEditingOmnibox = false;
  window.findraBrowser.navigate(target);
}

function showSuggestions(suggestions) {
  if (!suggestions || suggestions.length === 0) {
    hideSuggestions();
    return;
  }

  currentSuggestions = suggestions.slice(0, 8);
  selectedSuggestionIndex = -1;
  suggestionsMenu.classList.add('hidden');

  const omniboxBox = document.getElementById('omnibox-box') || document.getElementById('omnibox-wrapper');
  const rect = omniboxBox.getBoundingClientRect();
  window.findraBrowser.showSuggestionsPopover({
    items: currentSuggestions,
    anchor: {
      left: rect.left,
      bottom: rect.bottom,
      width: rect.width
    }
  });
}

function hideSuggestions() {
  suggestionsMenu.classList.add('hidden');
  currentSuggestions = [];
  selectedSuggestionIndex = -1;
  if (window.findraBrowser && window.findraBrowser.hideSuggestionsPopover) {
    window.findraBrowser.hideSuggestionsPopover();
  }
}

function moveSuggestionHighlight(step) {
  if (currentSuggestions.length === 0) return;
  selectedSuggestionIndex = (selectedSuggestionIndex + step + currentSuggestions.length) % currentSuggestions.length;
  const chosen = currentSuggestions[selectedSuggestionIndex];
  if (chosen) {
    omniboxInput.value = chosen.url || chosen.value || chosen;
  }
  if (window.findraBrowser && window.findraBrowser.setSuggestionHighlight) {
    window.findraBrowser.setSuggestionHighlight(selectedSuggestionIndex);
  }
}

// Close suggestions on outside click
document.addEventListener('click', (e) => {
  if (!document.getElementById('omnibox-wrapper').contains(e.target)) {
    hideSuggestions();
  }
});

// ---------------- IPC LISTENERS FROM MAIN PROCESS ----------------
window.findraBrowser.onTabsUpdated(({ tabs, activeTabId, isSidePanelOpen }) => {
  renderTabs(tabs, activeTabId);
  btnSidepanel.classList.toggle('active', isSidePanelOpen);

  if (btnMedia && Array.isArray(tabs)) {
    const playingTab = tabs.find((t) => t.isAudioPlaying);
    const pausedMediaTab = !playingTab && tabs.find((t) => t.hasMedia);
    btnMedia.classList.toggle('media-playing', Boolean(playingTab));
    btnMedia.classList.toggle('media-paused', Boolean(pausedMediaTab));
    if (playingTab) {
      btnMedia.title = `Pause media (${playingTab.title || 'Playing'})`;
    } else if (pausedMediaTab) {
      btnMedia.title = `Play media (${pausedMediaTab.title || 'Paused'})`;
    } else {
      btnMedia.title = 'Media Controls';
    }
  }
});

window.findraBrowser.onNavigationState(({ url, canGoBack, canGoForward, isLoading }) => {
  // Only skip updating omnibox while user is actively typing a new query
  if (!isUserEditingOmnibox) {
    if (url && (url.includes('newtab.html') || (url.startsWith('file://') && url.includes('newtab')))) {
      omniboxInput.value = '';
    } else {
      omniboxInput.value = url || '';
    }
  }

  btnBack.disabled = !canGoBack;
  btnForward.disabled = !canGoForward;

  btnReload.innerHTML = isLoading
    ? '<svg viewBox="0 0 24 24" width="16" height="16" stroke="#3b82f6" stroke-width="2" fill="none" style="animation: spin 0.8s linear infinite;"><circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></svg>';
});

window.findraBrowser.onFocusOmnibox(() => {
  omniboxInput.focus();
  omniboxInput.select();
});

// Hide/show browser chrome when web content enters/leaves HTML fullscreen (e.g. YouTube video full screen)
if (window.findraBrowser && window.findraBrowser.onFullscreenChange) {
  window.findraBrowser.onFullscreenChange((isFullScreen) => {
    document.body.classList.toggle('html-fullscreen', Boolean(isFullScreen));
  });
}

// ---------------- FINDRA SHIELD (ADBLOCK) CONTROLS ----------------
const btnShield = document.getElementById('btn-shield');
const shieldPopover = document.getElementById('shield-popover');
const shieldBadge = document.getElementById('shield-badge');
const shieldToggleInput = document.getElementById('shield-toggle-input');
const shieldStatusText = document.getElementById('shield-status-text');
const shieldIconBadge = document.getElementById('shield-icon-badge');
const shieldStatBlocked = document.getElementById('shield-stat-blocked');

let shieldBlockedCount = 0;
let isShieldActive = true;

// Initialize Shield Status from main process
if (window.findraBrowser && window.findraBrowser.getShieldStatus) {
  window.findraBrowser.getShieldStatus().then((status) => {
    if (status) {
      updateShieldUI(status.enabled, status.blockedCount);
    }
  });

  window.findraBrowser.onShieldStats((stats) => {
    if (stats) {
      updateShieldUI(stats.enabled, stats.totalBlocked);
    }
  });
}

function updateShieldUI(enabled, count) {
  isShieldActive = !!enabled;
  shieldBlockedCount = count || 0;

  if (shieldBadge) shieldBadge.textContent = shieldBlockedCount;
  if (shieldStatBlocked) shieldStatBlocked.textContent = shieldBlockedCount;
  if (shieldToggleInput) shieldToggleInput.checked = isShieldActive;

  if (btnShield) {
    btnShield.classList.toggle('shield-disabled', !isShieldActive);
  }
  if (shieldIconBadge) {
    shieldIconBadge.classList.toggle('disabled', !isShieldActive);
  }
  if (shieldStatusText) {
    shieldStatusText.textContent = isShieldActive
      ? 'Ad & Tracker Blocking Active'
      : 'Findra Shield is Paused';
    shieldStatusText.classList.toggle('disabled', !isShieldActive);
  }
}

if (btnShield && shieldPopover) {
  btnShield.addEventListener('click', (e) => {
    e.stopPropagation();
    shieldPopover.classList.toggle('hidden');
  });

  shieldToggleInput.addEventListener('change', async (e) => {
    const newState = e.target.checked;
    if (window.findraBrowser && window.findraBrowser.toggleShield) {
      const updated = await window.findraBrowser.toggleShield(newState);
      updateShieldUI(updated.enabled, updated.blockedCount);
    }
  });

  // Close popover on outside click
  document.addEventListener('click', (e) => {
    if (!shieldPopover.contains(e.target) && !btnShield.contains(e.target)) {
      shieldPopover.classList.add('hidden');
    }
  });
}

// ---------------- FULLSCREEN MACOS WINDOW CONTROLS (TRAFFIC LIGHTS) ----------------
const tlClose = document.getElementById('tl-close');
const tlMinimize = document.getElementById('tl-minimize');
const tlFullscreen = document.getElementById('tl-fullscreen');

if (tlClose) {
  tlClose.onclick = (e) => {
    e.stopPropagation();
    if (window.findraBrowser && window.findraBrowser.closeWindow) {
      window.findraBrowser.closeWindow();
    }
  };
}

if (tlMinimize) {
  tlMinimize.onclick = (e) => {
    e.stopPropagation();
    if (window.findraBrowser && window.findraBrowser.minimizeWindow) {
      window.findraBrowser.minimizeWindow();
    }
  };
}

if (tlFullscreen) {
  tlFullscreen.onclick = (e) => {
    e.stopPropagation();
    if (window.findraBrowser && window.findraBrowser.toggleFullScreen) {
      window.findraBrowser.toggleFullScreen();
    }
  };
}

function updateFullscreenUI(isFS) {
  if (isFS) {
    document.body.classList.add('is-fullscreen');
  } else {
    document.body.classList.remove('is-fullscreen');
  }
}

if (window.findraBrowser && window.findraBrowser.onWindowFullscreenChange) {
  window.findraBrowser.onWindowFullscreenChange(updateFullscreenUI);
}

// Initial state check
if (window.findraBrowser && window.findraBrowser.isFullScreen) {
  window.findraBrowser.isFullScreen().then(updateFullscreenUI).catch(() => {});
}

// Chromium display-mode fullscreen listener
try {
  const mql = window.matchMedia('(display-mode: fullscreen)');
  if (mql) {
    if (mql.matches) updateFullscreenUI(true);
    mql.addEventListener('change', (e) => updateFullscreenUI(e.matches));
  }
} catch (e) {}

// Fallback resize check
window.addEventListener('resize', () => {
  if (window.findraBrowser && window.findraBrowser.isFullScreen) {
    window.findraBrowser.isFullScreen().then(updateFullscreenUI).catch(() => {});
  }
});



