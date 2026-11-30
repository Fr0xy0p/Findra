// =============================================================================
// FINDRA AI ENGINE
// High-performance AI assistant engine with real-time internet search,
// page comprehension, multi-provider LLM support, and SSE streaming.
// =============================================================================

const fs = require('fs');
const path = require('path');

const PROVIDERS = {
  'findra-core': {
    name: 'Findra Core (Free & Fast)',
    baseUrl: 'https://text.pollinations.ai/openai/chat/completions',
    defaultModel: 'openai',
    requiresKey: false,
    description: 'High-speed zero-config model with internet grounding'
  },
  'groq': {
    name: 'Groq (Llama 3.3 70B)',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    description: 'Ultra-fast inference (300+ tokens/sec)'
  },
  'gemini': {
    name: 'Google Gemini (Flash 2.0)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.0-flash',
    requiresKey: true,
    description: 'Advanced reasoning by Google DeepMind'
  },
  'openai': {
    name: 'OpenAI (GPT-4o mini)',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    description: 'Accurate & balanced reasoning'
  },
  'ollama': {
    name: 'Local Ollama',
    baseUrl: 'http://localhost:11434/v1/chat/completions',
    defaultModel: 'llama3.2',
    requiresKey: false,
    description: 'Completely offline and private on your machine'
  }
};

class FindraAIEngine {
  constructor(options = {}) {
    this.findraBaseUrl = options.findraBaseUrl || 'http://127.0.0.1:8080';
    this.activeControllers = new Map();
  }

  // ---------------- INTERNET SEARCH GROUNDING ----------------
  async searchInternet(query) {
    const trimmed = (query || '').trim();
    if (!trimmed) return [];

    const sources = [];
    const seenUrls = new Set();

    // 1. Query local Findra Search Engine (Rust Indexer + Live Search Gateway)
    try {
      const res = await fetch(`${this.findraBaseUrl}/api/search?q=${encodeURIComponent(trimmed)}&limit=6`, {
        signal: AbortSignal.timeout(2800)
      });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.results)) {
          for (const item of data.results) {
            if (!item.url || seenUrls.has(item.url)) continue;
            seenUrls.add(item.url);
            let domain = item.domain;
            if (!domain) {
              try { domain = new URL(item.url).hostname; } catch (e) { domain = ''; }
            }
            sources.push({
              id: sources.length + 1,
              title: item.title || domain,
              url: item.url,
              domain: domain.replace(/^www\./, ''),
              snippet: (item.snippet || '').slice(0, 300)
            });
            if (sources.length >= 5) break;
          }
        }
      }
    } catch (e) {
      // Findra local search offline or timeout
    }

    // 2. Query Wikipedia Knowledge API for factual encyclopedic context
    if (sources.length < 5) {
      try {
        const wikiRes = await fetch(`https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(trimmed)}&limit=2&format=json`, {
          signal: AbortSignal.timeout(2000)
        });
        if (wikiRes.ok) {
          const wikiData = await wikiRes.json();
          const titles = wikiData[1] || [];
          const snippets = wikiData[2] || [];
          const urls = wikiData[3] || [];
          for (let i = 0; i < titles.length; i++) {
            const u = urls[i];
            if (u && !seenUrls.has(u)) {
              seenUrls.add(u);
              sources.push({
                id: sources.length + 1,
                title: titles[i],
                url: u,
                domain: 'wikipedia.org',
                snippet: snippets[i] || `Wikipedia article about ${titles[i]}`
              });
            }
          }
        }
      } catch (e) {}
    }

    // 3. DuckDuckGo Instant Answer API for quick definitions / summaries
    if (sources.length < 5) {
      try {
        const ddgRes = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(trimmed)}&format=json`, {
          signal: AbortSignal.timeout(2000)
        });
        if (ddgRes.ok) {
          const ddgData = await ddgRes.json();
          if (ddgData.Abstract && ddgData.AbstractURL && !seenUrls.has(ddgData.AbstractURL)) {
            seenUrls.add(ddgData.AbstractURL);
            let domain = 'duckduckgo.com';
            try { domain = new URL(ddgData.AbstractURL).hostname; } catch (e) {}
            sources.push({
              id: sources.length + 1,
              title: ddgData.Heading || trimmed,
              url: ddgData.AbstractURL,
              domain: domain.replace(/^www\./, ''),
              snippet: ddgData.Abstract.slice(0, 300)
            });
          }
        }
      } catch (e) {}
    }

    return sources;
  }

  // ---------------- STREAM CHAT COMPLETION ----------------
  async streamChat({
    chatId,
    messages = [],
    model = 'findra-core',
    apiKey = '',
    customModel = '',
    webSearch = true,
    pageContext = null,
    onSources = () => {},
    onChunk = () => {},
    onDone = () => {},
    onError = () => {}
  }) {
    const controller = new AbortController();
    this.activeControllers.set(chatId, controller);

    try {
      // 1. Determine provider configuration
      const providerKey = PROVIDERS[model] ? model : 'findra-core';
      const provider = PROVIDERS[providerKey];
      const modelName = customModel || provider.defaultModel;

      // Extract the last user message to assess intent
      const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
      const userPrompt = lastUserMsg ? lastUserMsg.content : '';

      // 2. Fetch live internet sources if web search is enabled
      let sources = [];
      if (webSearch && userPrompt) {
        sources = await this.searchInternet(userPrompt);
        if (sources.length > 0) {
          onSources(sources);
        }
      }

      // 3. Construct intelligent system prompt with current context
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });

      let systemPrompt = `You are Findra AI, the integrated smart AI assistant in Findra Browser (powered by Chromium and Findra Search).
Today is ${dateStr}.

Your goals:
- Provide fast, accurate, insightful, and helpful answers.
- Always use clear GitHub-flavored Markdown: bold highlights, bullet points, headers (## / ###), tables, and fenced code blocks with language identifiers.
- Be concise by default; expand thoroughly when explaining complex topics or writing code.`;

      // Inject Active Webpage Context if available
      if (pageContext && pageContext.content) {
        systemPrompt += `\n\n--- ACTIVE WEBPAGE CONTEXT ---
Title: ${pageContext.title || 'Untitled'}
URL: ${pageContext.url || 'Unknown'}
Domain: ${pageContext.domain || ''}
Page Content / Transcript:
${pageContext.content.slice(0, 8000)}
---
If the user asks about the page or requests a summary, analyze and reference the page content above.`;
      }

      // Inject Live Internet Sources if available
      if (sources.length > 0) {
        systemPrompt += `\n\n--- REAL-TIME INTERNET SEARCH RESULTS ---
${sources.map(s => `[${s.id}] "${s.title}" (${s.domain})\nURL: ${s.url}\nSummary: ${s.snippet}`).join('\n\n')}
---
CRITICAL GROUNDING INSTRUCTION:
Use the real-time internet search results above to answer factual, news, current events, or web-related questions.
When using information from a source, cite it inline using [1], [2], etc., corresponding to the source number.`;
      }

      // Prepare conversation payload
      const payloadMessages = [
        { role: 'system', content: systemPrompt },
        ...messages
      ];

      // Prepare headers
      const headers = {
        'Content-Type': 'application/json'
      };

      if (provider.requiresKey && apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      } else if (providerKey === 'gemini' && apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const body = {
        model: modelName,
        messages: payloadMessages,
        stream: true,
        temperature: 0.7
      };

      const res = await fetch(provider.baseUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!res.ok) {
        let errText = '';
        try { errText = await res.text(); } catch (e) {}
        throw new Error(`AI Provider HTTP ${res.status}: ${errText.slice(0, 200) || res.statusText}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let fullResponse = '';
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || ''; // Keep incomplete trailing line

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed === 'data: [DONE]') continue;
          if (trimmed.startsWith('data:')) {
            const jsonStr = trimmed.slice(5).trim();
            try {
              const parsed = JSON.parse(jsonStr);
              const delta = parsed.choices?.[0]?.delta;
              if (delta) {
                const chunk = delta.content || delta.reasoning || '';
                if (chunk) {
                  fullResponse += chunk;
                  onChunk(chunk);
                }
              }
            } catch (err) {
              // Ignore partial JSON chunks
            }
          }
        }
      }

      // Flush remaining buffer
      if (buffer.trim().startsWith('data:')) {
        const jsonStr = buffer.trim().slice(5).trim();
        try {
          const parsed = JSON.parse(jsonStr);
          const chunk = parsed.choices?.[0]?.delta?.content || '';
          if (chunk) {
            fullResponse += chunk;
            onChunk(chunk);
          }
        } catch (e) {}
      }

      onDone(fullResponse, sources);
    } catch (err) {
      if (err.name === 'AbortError') {
        onDone('', []);
      } else {
        onError(err.message || 'Error communicating with AI service');
      }
    } finally {
      this.activeControllers.delete(chatId);
    }
  }

  cancelStream(chatId) {
    const controller = this.activeControllers.get(chatId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(chatId);
    }
  }
}

module.exports = {
  FindraAIEngine,
  PROVIDERS
};
