// =============================================================================
// FINDRA AI SIDEBAR CONTROLLER
// Client logic for Brave Leo-level AI copilot with web grounding and page context
// =============================================================================

(() => {
  // DOM References
  const chatMessages = document.getElementById('chat-messages');
  const chatInput = document.getElementById('chat-input');
  const btnSend = document.getElementById('btn-send');
  const btnStop = document.getElementById('btn-stop');
  const btnNewChat = document.getElementById('btn-new-chat');
  const btnSettings = document.getElementById('btn-settings');
  const btnCloseSettings = document.getElementById('btn-close-settings');
  const btnClosePanel = document.getElementById('btn-close-panel');
  const settingsDrawer = document.getElementById('settings-drawer');
  const btnSaveSettings = document.getElementById('btn-save-settings');

  // Model Selector
  const btnModelSelect = document.getElementById('btn-model-select');
  const modelDropdown = document.getElementById('model-dropdown');
  const currentModelLabel = document.getElementById('current-model-label');

  // Page Context Elements
  const contextTitle = document.getElementById('context-title');
  const chkPageContext = document.getElementById('chk-page-context');
  const btnSummarizePage = document.getElementById('btn-summarize-page');
  const btnKeyTakeaways = document.getElementById('btn-key-takeaways');
  const btnExplainPage = document.getElementById('btn-explain-page');
  const btnSummarizeVideo = document.getElementById('btn-summarize-video');

  // Toggles
  const toggleWebSearch = document.getElementById('toggle-web-search');
  const statusIndicator = document.getElementById('status-indicator');

  // Settings form elements
  const settingProvider = document.getElementById('setting-provider');
  const settingApiKey = document.getElementById('setting-api-key');
  const settingOllamaUrl = document.getElementById('setting-ollama-url');
  const settingCustomModel = document.getElementById('setting-custom-model');
  const settingWebSearch = document.getElementById('setting-web-search');
  const groupApiKey = document.getElementById('group-api-key');
  const groupOllamaUrl = document.getElementById('group-ollama-url');

  // State
  let conversationHistory = []; // { role: 'user' | 'assistant', content: string }
  let activePageContext = null;
  let isGenerating = false;
  let activeChatId = null;
  let currentSources = [];
  let userSettings = {
    provider: 'findra-core',
    apiKey: '',
    ollamaUrl: 'http://localhost:11434',
    customModel: '',
    webSearchDefault: true
  };

  const MODEL_LABELS = {
    'findra-core': 'Findra Core',
    'groq': 'Groq Llama 3.3',
    'gemini': 'Google Gemini',
    'openai': 'GPT-4o mini',
    'ollama': 'Local Ollama'
  };

  // ---------------- INITIALIZATION ----------------
  async function init() {
    loadSettings();
    updatePageContext();

    // Setup IPC listeners
    if (window.findraAI) {
      window.findraAI.onActiveTabUpdated(() => {
        updatePageContext();
      });

      window.findraAI.onSetPrompt((prompt) => {
        if (prompt) {
          chatInput.value = prompt;
          autoResizeTextarea();
          sendMessage();
        }
      });

      // Stream events
      window.findraAI.onStreamSources((sources) => {
        currentSources = sources || [];
        renderActiveSources(currentSources);
      });

      window.findraAI.onStreamChunk((chunk) => {
        appendAssistantChunk(chunk);
      });

      window.findraAI.onStreamDone((fullText, sources) => {
        finishAssistantGeneration(fullText, sources);
      });

      window.findraAI.onStreamError((err) => {
        handleGenerationError(err);
      });
    }

    setupEventHandlers();
  }

  // ---------------- PAGE CONTEXT MANAGEMENT ----------------
  async function updatePageContext() {
    if (!window.findraAI || !window.findraAI.getActivePageContext) return;
    try {
      const ctx = await window.findraAI.getActivePageContext();
      if (!ctx) return;
      activePageContext = ctx;

      const title = ctx.title || ctx.domain || 'New Tab';
      contextTitle.textContent = title;
      contextTitle.title = ctx.url || '';

      // Toggle YouTube video pill
      if (ctx.isYouTube && ctx.url.includes('/watch')) {
        btnSummarizeVideo.style.display = 'flex';
      } else {
        btnSummarizeVideo.style.display = 'none';
      }
    } catch (e) {
      console.warn('Could not retrieve active page context', e);
    }
  }

  // ---------------- SETTINGS MANAGEMENT ----------------
  async function loadSettings() {
    if (window.findraAI && window.findraAI.getSettings) {
      try {
        const saved = await window.findraAI.getSettings();
        if (saved) {
          userSettings = { ...userSettings, ...saved };
        }
      } catch (e) {}
    }

    currentModelLabel.textContent = MODEL_LABELS[userSettings.provider] || 'Findra Core';
    updateDropdownActiveItem(userSettings.provider);

    if (userSettings.webSearchDefault !== undefined) {
      setWebSearchActive(userSettings.webSearchDefault);
    }
  }

  function setWebSearchActive(active) {
    if (active) {
      toggleWebSearch.classList.add('active');
      toggleWebSearch.querySelector('.chip-text').textContent = 'Internet Access: ON';
    } else {
      toggleWebSearch.classList.remove('active');
      toggleWebSearch.querySelector('.chip-text').textContent = 'Internet Access: OFF';
    }
  }

  function updateDropdownActiveItem(provider) {
    document.querySelectorAll('.dropdown-item').forEach(item => {
      item.classList.toggle('active', item.getAttribute('data-model') === provider);
    });
  }

  // ---------------- EVENT HANDLERS ----------------
  function setupEventHandlers() {
    // Model selector
    btnModelSelect.onclick = (e) => {
      e.stopPropagation();
      modelDropdown.classList.toggle('open');
    };

    document.querySelectorAll('.dropdown-item').forEach(item => {
      item.onclick = (e) => {
        e.stopPropagation();
        const model = item.getAttribute('data-model');
        userSettings.provider = model;
        currentModelLabel.textContent = MODEL_LABELS[model] || 'Findra Core';
        updateDropdownActiveItem(model);
        modelDropdown.classList.remove('open');
        saveSettingsToStorage();
      };
    });

    document.addEventListener('click', () => {
      modelDropdown.classList.remove('open');
    });

    // Close panel
    if (btnClosePanel) {
      btnClosePanel.onclick = () => {
        if (window.findraAI) window.findraAI.closeSidePanel();
      };
    }

    // New chat
    btnNewChat.onclick = () => {
      if (isGenerating) stopGeneration();
      conversationHistory = [];
      chatMessages.innerHTML = getWelcomeHTML();
      bindPromptSuggestions();
      statusIndicator.textContent = 'Ready';
      chatInput.focus();
    };

    // Web Search toggle
    toggleWebSearch.onclick = () => {
      const isNowActive = !toggleWebSearch.classList.contains('active');
      setWebSearchActive(isNowActive);
    };

    // Settings drawer
    btnSettings.onclick = () => {
      settingProvider.value = userSettings.provider;
      settingApiKey.value = userSettings.apiKey || '';
      settingOllamaUrl.value = userSettings.ollamaUrl || 'http://localhost:11434';
      settingCustomModel.value = userSettings.customModel || '';
      settingWebSearch.checked = userSettings.webSearchDefault !== false;
      toggleSettingsVisibility();
      settingsDrawer.classList.add('open');
    };

    btnCloseSettings.onclick = () => {
      settingsDrawer.classList.remove('open');
    };

    settingProvider.onchange = () => {
      toggleSettingsVisibility();
    };

    btnSaveSettings.onclick = async () => {
      userSettings.provider = settingProvider.value;
      userSettings.apiKey = settingApiKey.value.trim();
      userSettings.ollamaUrl = settingOllamaUrl.value.trim();
      userSettings.customModel = settingCustomModel.value.trim();
      userSettings.webSearchDefault = settingWebSearch.checked;

      currentModelLabel.textContent = MODEL_LABELS[userSettings.provider] || 'Findra Core';
      updateDropdownActiveItem(userSettings.provider);
      setWebSearchActive(userSettings.webSearchDefault);

      await saveSettingsToStorage();
      settingsDrawer.classList.remove('open');
    };

    function toggleSettingsVisibility() {
      const val = settingProvider.value;
      if (val === 'ollama') {
        groupOllamaUrl.style.display = 'flex';
        groupApiKey.style.display = 'none';
      } else if (val === 'findra-core') {
        groupOllamaUrl.style.display = 'none';
        groupApiKey.style.display = 'none';
      } else {
        groupOllamaUrl.style.display = 'none';
        groupApiKey.style.display = 'flex';
      }
    }

    // Input area
    chatInput.addEventListener('input', autoResizeTextarea);
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    btnSend.onclick = () => sendMessage();
    btnStop.onclick = () => stopGeneration();

    // Quick action pills
    btnSummarizePage.onclick = () => {
      sendQuickAction('Please provide a structured executive summary of this page, highlighting core themes, key points, and critical details.');
    };

    btnKeyTakeaways.onclick = () => {
      sendQuickAction('Extract the 5-7 most important bullet point takeaways and insights from this webpage.');
    };

    btnExplainPage.onclick = () => {
      sendQuickAction('Explain the concepts and ideas on this page in simple, crystal-clear terms.');
    };

    btnSummarizeVideo.onclick = () => {
      sendQuickAction('Summarize this YouTube video: main topics discussed, key insights, and overview of the content.');
    };

    bindPromptSuggestions();
  }

  function bindPromptSuggestions() {
    document.querySelectorAll('.suggestion-card').forEach(card => {
      card.onclick = () => {
        const prompt = card.getAttribute('data-prompt');
        if (prompt) {
          chatInput.value = prompt;
          sendMessage();
        }
      };
    });
  }

  function autoResizeTextarea() {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
  }

  async function saveSettingsToStorage() {
    if (window.findraAI && window.findraAI.saveSettings) {
      try {
        await window.findraAI.saveSettings(userSettings);
      } catch (e) {}
    }
  }

  // ---------------- CHAT EXECUTION ----------------
  function sendQuickAction(prompt) {
    if (isGenerating) stopGeneration();
    chatInput.value = prompt;
    sendMessage();
  }

  function sendMessage() {
    const text = chatInput.value.trim();
    if (!text || isGenerating) return;

    // Remove welcome state if present
    const welcome = document.getElementById('welcome-state');
    if (welcome) welcome.remove();

    // Append user message bubble
    appendMessageBubble('user', text);
    conversationHistory.push({ role: 'user', content: text });

    chatInput.value = '';
    autoResizeTextarea();

    // Prepare assistant message bubble
    activeChatId = 'chat_' + Date.now();
    isGenerating = true;
    currentSources = [];
    btnSend.style.display = 'none';
    btnStop.style.display = 'flex';
    statusIndicator.textContent = toggleWebSearch.classList.contains('active') ? 'Searching web & reasoning...' : 'Generating response...';

    const assistantBubble = createAssistantMessageBubble(activeChatId);
    chatMessages.appendChild(assistantBubble);
    scrollToBottom();

    // Build payload
    const webSearch = toggleWebSearch.classList.contains('active');
    const includePage = chkPageContext.checked;

    const payload = {
      chatId: activeChatId,
      messages: conversationHistory,
      model: userSettings.provider,
      apiKey: userSettings.apiKey,
      customModel: userSettings.customModel,
      webSearch: webSearch,
      pageContext: includePage ? activePageContext : null
    };

    if (window.findraAI && window.findraAI.startChatStream) {
      window.findraAI.startChatStream(payload);
    } else {
      handleGenerationError('Findra AI bridge is not connected.');
    }
  }

  function stopGeneration() {
    if (!isGenerating) return;
    if (window.findraAI && window.findraAI.cancelChatStream && activeChatId) {
      window.findraAI.cancelChatStream(activeChatId);
    }
    isGenerating = false;
    btnSend.style.display = 'flex';
    btnStop.style.display = 'none';
    statusIndicator.textContent = 'Stopped';
  }

  // ---------------- DOM MANIPULATION & STREAM RENDERING ----------------
  function appendMessageBubble(role, content) {
    const row = document.createElement('div');
    row.className = `chat-row ${role}-row`;

    if (role === 'user') {
      const bubble = document.createElement('div');
      bubble.className = 'user-bubble';
      bubble.textContent = content;
      row.appendChild(bubble);
    }

    chatMessages.appendChild(row);
    scrollToBottom();
  }

  function createAssistantMessageBubble(chatId) {
    const row = document.createElement('div');
    row.className = 'chat-row assistant-row';
    row.id = `row-${chatId}`;

    const bubble = document.createElement('div');
    bubble.className = 'assistant-bubble';
    bubble.id = `bubble-${chatId}`;

    // Thinking indicator
    bubble.innerHTML = `
      <div class="thinking-indicator" id="thinking-${chatId}">
        <div class="dot"></div>
        <div class="dot"></div>
        <div class="dot"></div>
      </div>
      <div class="msg-content" id="content-${chatId}"></div>
    `;

    row.appendChild(bubble);
    return row;
  }

  function renderActiveSources(sources) {
    if (!activeChatId || !sources || sources.length === 0) return;
    const bubble = document.getElementById(`bubble-${activeChatId}`);
    if (!bubble) return;

    let sourcesContainer = bubble.querySelector('.sources-container');
    if (!sourcesContainer) {
      sourcesContainer = document.createElement('div');
      sourcesContainer.className = 'sources-container';
      bubble.insertBefore(sourcesContainer, bubble.firstChild);
    }

    sourcesContainer.innerHTML = `
      <div class="sources-header">
        <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"/></svg>
        <span>Live Sources (${sources.length})</span>
      </div>
      <div class="sources-cards-row">
        ${sources.map(s => `
          <div class="source-card" data-url="${escapeHtml(s.url)}" title="${escapeHtml(s.title)}\n${escapeHtml(s.url)}">
            <span class="source-card-domain">
              <span style="color:#38bdf8;">[${s.id}]</span> ${escapeHtml(s.domain)}
            </span>
            <span class="source-card-title">${escapeHtml(s.title)}</span>
          </div>
        `).join('')}
      </div>
    `;

    // Bind source card clicks to open in browser tabs
    sourcesContainer.querySelectorAll('.source-card').forEach(card => {
      card.onclick = () => {
        const url = card.getAttribute('data-url');
        if (url && window.findraAI && window.findraAI.openTab) {
          window.findraAI.openTab(url);
        }
      };
    });

    scrollToBottom();
  }

  let accumulatedResponse = '';

  function appendAssistantChunk(chunk) {
    if (!activeChatId) return;

    // Remove thinking indicator on first token
    const thinking = document.getElementById(`thinking-${activeChatId}`);
    if (thinking) thinking.remove();

    accumulatedResponse += chunk;

    const contentDiv = document.getElementById(`content-${activeChatId}`);
    if (contentDiv) {
      contentDiv.innerHTML = formatMarkdown(accumulatedResponse, currentSources);
      bindCodeCopyButtons(contentDiv);
      bindCitationClicks(contentDiv, currentSources);
    }

    scrollToBottom();
  }

  function finishAssistantGeneration(fullText, sources) {
    isGenerating = false;
    btnSend.style.display = 'flex';
    btnStop.style.display = 'none';
    statusIndicator.textContent = 'Ready';

    const text = fullText || accumulatedResponse;
    conversationHistory.push({ role: 'assistant', content: text });

    if (activeChatId) {
      const thinking = document.getElementById(`thinking-${activeChatId}`);
      if (thinking) thinking.remove();

      const bubble = document.getElementById(`bubble-${activeChatId}`);
      if (bubble) {
        // Add message actions (Copy text)
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'msg-actions';
        actionsDiv.innerHTML = `
          <button class="msg-action-btn btn-copy-msg" title="Copy answer">
            <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
            <span>Copy</span>
          </button>
        `;
        actionsDiv.querySelector('.btn-copy-msg').onclick = () => {
          navigator.clipboard.writeText(text);
          const span = actionsDiv.querySelector('.btn-copy-msg span');
          span.textContent = 'Copied!';
          setTimeout(() => { span.textContent = 'Copy'; }, 1500);
        };
        bubble.appendChild(actionsDiv);
      }
    }

    accumulatedResponse = '';
    activeChatId = null;
    scrollToBottom();
  }

  function handleGenerationError(err) {
    isGenerating = false;
    btnSend.style.display = 'flex';
    btnStop.style.display = 'none';
    statusIndicator.textContent = 'Error';

    if (activeChatId) {
      const thinking = document.getElementById(`thinking-${activeChatId}`);
      if (thinking) thinking.remove();

      const contentDiv = document.getElementById(`content-${activeChatId}`);
      if (contentDiv) {
        contentDiv.innerHTML = `<span style="color:#ef4444; font-weight:500;">⚠️ ${escapeHtml(err)}</span>`;
      }
    }

    accumulatedResponse = '';
    activeChatId = null;
  }

  function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  // ---------------- MARKDOWN & CITATION FORMATTER ----------------
  function formatMarkdown(text, sources = []) {
    if (!text) return '';

    let out = escapeHtml(text);

    // Fenced Code blocks
    out = out.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_match, lang, code) => {
      const language = lang || 'text';
      return `
        <div class="code-block-wrap">
          <div class="code-header">
            <span>${language}</span>
            <button class="btn-copy-code" data-code="${escapeHtml(code)}">
              <svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2" fill="none"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
              Copy
            </button>
          </div>
          <pre><code>${code}</code></pre>
        </div>
      `;
    });

    // Inline code
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Headings
    out = out.replace(/^### (.*$)/gim, '<h3>$1</h3>');
    out = out.replace(/^## (.*$)/gim, '<h2>$1</h2>');
    out = out.replace(/^# (.*$)/gim, '<h1>$1</h1>');

    // Blockquotes
    out = out.replace(/^\> (.*$)/gim, '<blockquote>$1</blockquote>');

    // Bold & Italic
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    // Bullet lists
    out = out.replace(/^\s*[-*]\s+(.*$)/gim, '<li>$1</li>');
    out = out.replace(/(<li>.*<\/li>)/gims, '<ul>$1</ul>');
    out = out.replace(/<\/ul>\s*<ul>/g, '');

    // Paragraph breaks
    out = out.replace(/\n\n+/g, '</p><p>');
    out = `<p>${out}</p>`;
    out = out.replace(/<p><\/p>/g, '');
    out = out.replace(/<p>(<div class="code-block-wrap">[\s\S]*?<\/div>)<\/p>/g, '$1');

    // Inline Citations [1], [2], etc.
    if (sources && sources.length > 0) {
      out = out.replace(/\[(\d+)\]/g, (_m, numStr) => {
        const id = parseInt(numStr, 10);
        const src = sources.find(s => s.id === id);
        if (src) {
          return `<a class="citation-pill" data-url="${escapeHtml(src.url)}" title="${escapeHtml(src.title)} (${escapeHtml(src.domain)})">[${id}]</a>`;
        }
        return `[${numStr}]`;
      });
    }

    return out;
  }

  function bindCodeCopyButtons(container) {
    container.querySelectorAll('.btn-copy-code').forEach(btn => {
      btn.onclick = () => {
        const code = btn.getAttribute('data-code');
        if (code) {
          navigator.clipboard.writeText(code);
          btn.innerHTML = 'Copied!';
          setTimeout(() => {
            btn.innerHTML = `
              <svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2" fill="none"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
              Copy
            `;
          }, 1500);
        }
      };
    });
  }

  function bindCitationClicks(container, sources) {
    container.querySelectorAll('.citation-pill').forEach(pill => {
      pill.onclick = (e) => {
        e.preventDefault();
        const url = pill.getAttribute('data-url');
        if (url && window.findraAI && window.findraAI.openTab) {
          window.findraAI.openTab(url);
        }
      };
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function getWelcomeHTML() {
    return `
      <div id="welcome-state" class="welcome-container">
        <div class="welcome-orb">
          <div class="orb-glow"></div>
          <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 2l2.2 6.5a2 2 0 001.3 1.3L22 12l-6.5 2.2a2 2 0 00-1.3 1.3L12 22l-2.2-6.5a2 2 0 00-1.3-1.3L2 12l6.5-2.2a2 2 0 001.3-1.3L12 2z"/>
          </svg>
        </div>
        <h2 class="welcome-title">Ask Findra AI</h2>
        <p class="welcome-subtitle">Your intelligent copilot with live internet access & page comprehension.</p>

        <div class="prompt-suggestions">
          <div class="suggestion-card" data-prompt="Summarize the active webpage in 3 clear bullet points">
            <div class="sugg-icon">📄</div>
            <div class="sugg-text">Summarize this page in 3 clear bullet points</div>
          </div>
          <div class="suggestion-card" data-prompt="What are the latest tech breakthroughs and news this week?">
            <div class="sugg-icon">🌐</div>
            <div class="sugg-text">What are the latest tech news highlights this week?</div>
          </div>
          <div class="suggestion-card" data-prompt="Explain quantum computing like I am 12 years old">
            <div class="sugg-icon">💡</div>
            <div class="sugg-text">Explain quantum computing in simple terms</div>
          </div>
          <div class="suggestion-card" data-prompt="Write a modern TypeScript function to fetch and cache API data">
            <div class="sugg-icon">⚡</div>
            <div class="sugg-text">Write a TypeScript function to fetch & cache data</div>
          </div>
        </div>
      </div>
    `;
  }

  // Run on page load
  document.addEventListener('DOMContentLoaded', init);
})();
