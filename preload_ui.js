(function () {
  function initCotTranslator() {
    if (typeof document === 'undefined' || !document.body) {
      if (typeof document !== 'undefined' && document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCotTranslator, { once: true });
      }
      return;
    }

    if (window.__agyCotZhInitialized) return;
    window.__agyCotZhInitialized = true;

    let ipcRenderer = null;
    try {
      ipcRenderer = require('electron').ipcRenderer;
    } catch {}
    if (!ipcRenderer && window.__agyCotZhMockIpc) {
      ipcRenderer = window.__agyCotZhMockIpc;
    }

    const CONFIG = {
      selectors: {
        conversationView: '[data-testid="conversation-view"]',
        thoughtTrigger: 'button[data-testid="thinking-collapsible-trigger"]',
        streamingInsideTrigger:
          '.animate-shimmer-text, .animate-spin, .animate-pulse, [class*="animate-shimmer"]',
        blockSelectors: 'p, li, h1, h2, h3, h4, h5, h6, blockquote',
      },
      debounceMs: 700,
      maxConcurrency: 3,
      sessionCacheKey: 'agy_cot_zh_cache_v1',
      memCacheLimit: 1000,
      sessionCacheLimit: 260,
      sessionCacheMaxChars: 180000,
    };

    const NO_TR_ATTRS = [
      ['translate', 'no'],
      ['data-no-translate', 'true'],
      ['data-ag-localization-skip', 'true'],
      ['data-agy-no-translate', 'true'],
      ['data-antigravity-zh-skip', '1'],
      ['data-ag-no-i18n', ''],
    ];

    function stampNoTranslate(el) {
      if (!el || typeof el.setAttribute !== 'function') return el;
      for (let i = 0; i < NO_TR_ATTRS.length; i++) {
        el.setAttribute(NO_TR_ATTRS[i][0], NO_TR_ATTRS[i][1]);
      }
      return el;
    }

    function fnv1aHash(str) {
      const s = String(str || '');
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36) + '_' + s.length;
    }

    function shouldSkipTranslation(rawText) {
      const s = String(rawText || '').trim();
      if (!s) return true;
      let asciiLetters = 0;
      let cjkChars = 0;
      let latinWords = 0;
      let run = 0;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
          asciiLetters++;
          if (++run === 3) latinWords++;
        } else {
          run = 0;
          if (c >= 0x4e00 && c <= 0x9fff) cjkChars++;
        }
      }
      if (asciiLetters < 4) return true;
      if (cjkChars >= 6 && cjkChars / Math.max(1, cjkChars + latinWords) >= 0.45) return true;
      return false;
    }

    function sanitizeHref(rawHref) {
      const s = String(rawHref || '').trim();
      if (!s || /[\u0000-\u001f\u007f"'<>`]/.test(s)) return '';
      if (!/^(file|https?):\/\//i.test(s)) return '';
      return s;
    }

    const TOKEN_PATTERN =
      /`[^`\n]+`|(?:https?|file):\/\/[^\s)>,;"']+|[A-Za-z]:\\[\w.\-\\/]+|(?:~|\.{1,2})?\/[\w.\-@/]+\.[a-zA-Z0-9]{1,10}|\b[\w.-]+(?:\/[\w.-]+){1,}\b|(?:^|(?<=[\s(]))--?[a-zA-Z][\w-]*(?:=[^\s,;)]+)?|\b[a-z]+[A-Z][a-zA-Z0-9]*\b|\b[A-Z][a-z0-9]+[A-Z][a-zA-Z0-9]*\b|\b[a-zA-Z][a-zA-Z0-9]*_[a-zA-Z0-9_]+\b|\b[a-zA-Z_$][\w$]*\.[a-zA-Z_$][\w$.]*\b/g;

    function protectPlainSegment(segment, tokens) {
      if (!segment) return '';
      return segment.replace(TOKEN_PATTERN, (match) => {
        if (match.startsWith('`') && match.endsWith('`') && match.length >= 2) {
          const id = tokens.length;
          tokens.push({ kind: 'code', text: match.slice(1, -1) });
          return `[[T${id}]]`;
        }
        if (/^(?:https?|file):\/\//i.test(match)) {
          const id = tokens.length;
          tokens.push({ kind: 'raw', text: match });
          return `[[T${id}]]`;
        }
        const isFilePathOrFlag =
          /^[A-Za-z]:\\/.test(match) ||
          match.startsWith('/') ||
          match.startsWith('./') ||
          match.startsWith('../') ||
          match.startsWith('~/') ||
          match.includes('/') ||
          match.startsWith('-');
        const id = tokens.length;
        tokens.push({ kind: isFilePathOrFlag ? 'code' : 'raw', text: match });
        return `[[T${id}]]`;
      });
    }

    function extractAndProtect(el) {
      const tokens = [];
      const parts = [];

      function walk(node) {
        if (!node) return;
        if (node.nodeType === 3) {
          parts.push(protectPlainSegment(node.nodeValue || node.textContent || '', tokens));
          return;
        }
        if (node.nodeType !== 1) return;
        const tag = String(node.tagName || '').toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON' || tag === 'SVG') return;
        if (node.getAttribute && (node.getAttribute('data-agy-cot-zh') === '1' || node.getAttribute('data-agy-cot-ui') === '1')) {
          return;
        }
        if (tag === 'CODE') {
          const codeText = (node.textContent || '').trim();
          if (codeText) {
            const id = tokens.length;
            tokens.push({ kind: 'code', text: codeText });
            parts.push(`[[T${id}]]`);
          }
          return;
        }
        if (tag === 'A') {
          const linkText = (node.textContent || '').trim();
          const href = sanitizeHref(node.getAttribute ? node.getAttribute('href') : '');
          if (linkText && (href || /[\\/.]/.test(linkText))) {
            const id = tokens.length;
            tokens.push(href ? { kind: 'link', text: linkText, href } : { kind: 'code', text: linkText });
            parts.push(`[[T${id}]]`);
            return;
          }
        }
        if (tag === 'BR') {
          parts.push('\n');
          return;
        }
        const children = node.childNodes;
        if (children && children.length) {
          for (let i = 0; i < children.length; i++) {
            walk(children[i]);
          }
        } else if (node.textContent) {
          parts.push(protectPlainSegment(node.textContent, tokens));
        }
      }

      walk(el);
      const masked = parts.join('').replace(/[ \t]+/g, ' ').trim();
      const rawText = String(el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
      return {
        masked,
        rawText,
        tokens,
        hash: fnv1aHash(masked),
      };
    }

    function restoreToFragment(translatedText, tokens, docInput) {
      const doc = docInput || document;
      const frag = doc.createDocumentFragment();
      const text = String(translatedText || '');
      const phRe = /[\[\【]{2}\s*T\s*(\d+)\s*[\]\】]{2}/gi;

      let lastIdx = 0;
      let m;
      while ((m = phRe.exec(text)) !== null) {
        if (m.index > lastIdx) {
          frag.appendChild(doc.createTextNode(text.slice(lastIdx, m.index)));
        }
        const idx = Number(m[1]);
        const tok = tokens && idx >= 0 && idx < tokens.length ? tokens[idx] : null;
        if (!tok) {
          frag.appendChild(doc.createTextNode(m[0]));
        } else if (tok.kind === 'code') {
          const codeEl = doc.createElement('code');
          codeEl.className = 'agy-cot-zh-code';
          codeEl.textContent = tok.text;
          frag.appendChild(codeEl);
        } else if (tok.kind === 'link' && tok.href) {
          const a = doc.createElement('a');
          a.className = 'agy-cot-zh-link';
          a.href = tok.href;
          a.textContent = tok.text;
          frag.appendChild(a);
        } else {
          const span = doc.createElement('span');
          span.className = 'agy-cot-zh-token';
          span.textContent = tok.text;
          frag.appendChild(span);
        }
        lastIdx = m.index + m[0].length;
      }
      if (lastIdx < text.length) {
        frag.appendChild(doc.createTextNode(text.slice(lastIdx)));
      }
      return frag;
    }

    // =========================================================================
    // Layer 1: CotTranslatorService (Dual-Layer Cache + Queue + Retry + Config)
    // =========================================================================
    class CotTranslatorService {
      constructor(ipc, opts = {}) {
        this.ipc = ipc;
        this.sessionKey = opts.sessionKey || CONFIG.sessionCacheKey;
        this.memLimit = opts.memLimit || CONFIG.memCacheLimit;
        this.sessionLimit = opts.sessionLimit || CONFIG.sessionCacheLimit;
        this.sessionMaxChars = opts.sessionMaxChars || CONFIG.sessionCacheMaxChars;
        this.maxConcurrency = opts.maxConcurrency || CONFIG.maxConcurrency;
        this.memCache = new Map();
        this.sessionMap = new Map();
        this.inflight = new Map();
        this.activeSlots = 0;
        this.waitQueue = [];
        this.config = {
          provider: 'free',
          targetLang: 'zh-CN',
          openaiBaseUrl: 'https://api.openai.com/v1',
          openaiApiKey: '',
          openaiModel: 'gpt-4o-mini',
          ollamaBaseUrl: 'http://127.0.0.1:11434',
          ollamaModel: 'qwen2.5:7b',
          timeoutMs: 15000,
          providerSig: 'default',
        };
        this._loadSessionCache();
      }

      _getStorage() {
        try {
          if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
          if (typeof sessionStorage !== 'undefined') return sessionStorage;
        } catch {}
        return null;
      }

      _loadSessionCache() {
        const ss = this._getStorage();
        if (!ss) return;
        try {
          const raw = ss.getItem(this.sessionKey);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === 'string' && v) {
                this.sessionMap.set(k, v);
                this._setMem(k, v);
              }
            }
          }
        } catch {}
      }

      _persistSessionCache() {
        const ss = this._getStorage();
        if (!ss) return;
        try {
          while (this.sessionMap.size > this.sessionLimit) {
            const oldest = this.sessionMap.keys().next().value;
            if (oldest === undefined) break;
            this.sessionMap.delete(oldest);
          }
          let entries = Array.from(this.sessionMap.entries());
          let json = JSON.stringify(Object.fromEntries(entries));
          while (json.length > this.sessionMaxChars && entries.length > 1) {
            const drop = entries.shift();
            if (drop) this.sessionMap.delete(drop[0]);
            json = JSON.stringify(Object.fromEntries(entries));
          }
          ss.setItem(this.sessionKey, json);
        } catch {}
      }

      _setMem(key, val) {
        if (this.memCache.has(key)) {
          this.memCache.delete(key);
        } else if (this.memCache.size >= this.memLimit) {
          const oldest = this.memCache.keys().next().value;
          if (oldest !== undefined) this.memCache.delete(oldest);
        }
        this.memCache.set(key, val);
      }

      makeCacheKey(maskedText) {
        const sig = (this.config && this.config.providerSig) || 'default';
        return `v1|${sig}|${fnv1aHash(maskedText)}`;
      }

      getCached(maskedText) {
        const key = this.makeCacheKey(maskedText);
        if (this.memCache.has(key)) {
          const val = this.memCache.get(key);
          this._setMem(key, val);
          return val;
        }
        if (this.sessionMap.has(key)) {
          const val = this.sessionMap.get(key);
          this.sessionMap.delete(key);
          this.sessionMap.set(key, val);
          this._setMem(key, val);
          return val;
        }
        return null;
      }

      setCached(maskedText, translated) {
        if (!maskedText || typeof translated !== 'string' || !translated.trim()) return;
        const key = this.makeCacheKey(maskedText);
        this._setMem(key, translated);
        if (this.sessionMap.has(key)) this.sessionMap.delete(key);
        this.sessionMap.set(key, translated);
        this._persistSessionCache();
      }

      clearCache() {
        this.memCache.clear();
        this.sessionMap.clear();
        const ss = this._getStorage();
        if (ss) {
          try { ss.removeItem(this.sessionKey); } catch {}
        }
      }

      async loadConfig() {
        if (!this.ipc || typeof this.ipc.invoke !== 'function') return this.config;
        try {
          const cfg = await this.ipc.invoke('agy-cot-zh:get-config');
          if (cfg && typeof cfg === 'object') {
            this.config = { ...this.config, ...cfg };
          }
        } catch {}
        return this.config;
      }

      async saveConfig(nextPartial) {
        if (!this.ipc || typeof this.ipc.invoke !== 'function') {
          this.config = { ...this.config, ...nextPartial };
          return this.config;
        }
        const cfg = await this.ipc.invoke('agy-cot-zh:set-config', nextPartial);
        if (cfg && typeof cfg === 'object') {
          this.config = { ...this.config, ...cfg };
        }
        return this.config;
      }

      async testConfig(draftPartial) {
        if (!this.ipc || typeof this.ipc.invoke !== 'function') {
          return { ok: false, error: 'IPC unavailable' };
        }
        return this.ipc.invoke('agy-cot-zh:test-config', draftPartial);
      }

      async _withQueueSlot(fn) {
        if (this.activeSlots >= this.maxConcurrency) {
          await new Promise((resolve) => this.waitQueue.push(resolve));
        }
        this.activeSlots++;
        try {
          return await fn();
        } finally {
          this.activeSlots--;
          if (this.waitQueue.length > 0) {
            const next = this.waitQueue.shift();
            if (next) next();
          }
        }
      }

      async _invokeTranslateWithRetry(maskedText) {
        if (!this.ipc || typeof this.ipc.invoke !== 'function') {
          throw new Error('Translation IPC unavailable');
        }
        let lastErr = null;
        const delays = [400, 1000];
        for (let attempt = 0; attempt <= delays.length; attempt++) {
          try {
            const res = await this.ipc.invoke('agy-cot-zh:translate', {
              text: maskedText,
              targetLang: this.config.targetLang || 'zh-CN',
            });
            if (res && res.ok && typeof res.translated === 'string' && res.translated.trim()) {
              return res.translated;
            }
            throw new Error((res && res.error) || 'Empty translation response');
          } catch (err) {
            lastErr = err;
            if (attempt < delays.length) {
              await new Promise((r) => setTimeout(r, delays[attempt]));
            }
          }
        }
        throw lastErr || new Error('Translation failed');
      }

      translate(maskedText) {
        const hit = this.getCached(maskedText);
        if (hit) return Promise.resolve(hit);

        const key = this.makeCacheKey(maskedText);
        if (this.inflight.has(key)) {
          return this.inflight.get(key);
        }

        const task = this._withQueueSlot(() => this._invokeTranslateWithRetry(maskedText))
          .then((translated) => {
            this.setCached(maskedText, translated);
            return translated;
          })
          .finally(() => {
            if (this.inflight.get(key) === task) {
              this.inflight.delete(key);
            }
          });

        this.inflight.set(key, task);
        return task;
      }
    }

    // =========================================================================
    // Layer 2: CotDomController (Non-Destructive Injection + DSH Toggle UX)
    // =========================================================================
    class CotDomController {
      constructor(translator) {
        this.translator = translator;
        this.panelModes = new WeakMap(); // panel -> 'zh' | 'raw'
        this.debounceTimers = new WeakMap(); // origEl -> { timer, hash }
        this.panelTimers = new WeakMap(); // panel -> Set<origEl>
        this.settingsPopover = null;
        this.scanScheduled = false;
        this.observer = null;
        this.disposed = false;
      }

      injectStyles() {
        if (document.getElementById('agy-cot-zh-style')) return;
        const style = document.createElement('style');
        style.id = 'agy-cot-zh-style';
        style.textContent = `
          [data-agy-cot-panel="1"][data-agy-cot-mode="zh"] [data-agy-cot-orig="ready"] {
            display: none !important;
          }
          [data-agy-cot-panel="1"][data-agy-cot-mode="raw"] .agy-cot-zh-block {
            display: none !important;
          }
          .agy-cot-zh-toolbar {
            display: flex;
            align-items: center;
            justify-content: flex-start;
            gap: 6px;
            margin: 2px 0 8px;
            user-select: none;
            font-family: inherit;
          }
          .agy-cot-zh-pill-btn {
            appearance: none;
            display: inline-flex;
            align-items: center;
            gap: 5px;
            height: 22px;
            padding: 0 9px;
            border-radius: 999px;
            font-size: 11px;
            line-height: 1;
            font-weight: 500;
            cursor: pointer;
            color: var(--muted-foreground, #a1a1aa);
            background: color-mix(in srgb, var(--foreground, #ffffff) 5%, transparent);
            border: 1px solid color-mix(in srgb, var(--foreground, #ffffff) 12%, transparent);
            transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
          }
          .agy-cot-zh-pill-btn:hover {
            color: var(--foreground, #f4f4f5);
            background: color-mix(in srgb, var(--foreground, #ffffff) 10%, transparent);
            border-color: color-mix(in srgb, var(--foreground, #ffffff) 22%, transparent);
          }
          .agy-cot-zh-settings-btn {
            padding: 0 6px;
          }
          .agy-cot-zh-status {
            display: none;
            align-items: center;
            gap: 5px;
            font-size: 11px;
            color: var(--muted-foreground, #9ca3af);
          }
          .agy-cot-zh-status[data-visible="1"] {
            display: inline-flex;
          }
          .agy-cot-zh-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #60a5fa;
            animation: agy-cot-zh-pulse 1.1s ease-in-out infinite;
          }
          @keyframes agy-cot-zh-pulse {
            0%, 100% { opacity: 0.35; transform: scale(0.85); }
            50% { opacity: 1; transform: scale(1.1); }
          }
          .agy-cot-zh-retry {
            appearance: none;
            display: none;
            align-items: center;
            gap: 4px;
            height: 22px;
            padding: 0 8px;
            border-radius: 999px;
            font-size: 11px;
            cursor: pointer;
            color: #fca5a5;
            background: rgba(239, 68, 68, 0.12);
            border: 1px solid rgba(239, 68, 68, 0.3);
          }
          .agy-cot-zh-retry[data-visible="1"] {
            display: inline-flex;
          }
          .agy-cot-zh-retry:hover {
            background: rgba(239, 68, 68, 0.22);
          }
          .agy-cot-zh-block {
            color: inherit;
            font: inherit;
            line-height: 1.62;
            margin: 0.38em 0;
            padding-left: 8px;
            border-left: 2px solid color-mix(in srgb, #60a5fa 42%, transparent);
            word-break: break-word;
          }
          li.agy-cot-zh-block {
            display: list-item;
            margin: 0.24em 0;
          }
          .agy-cot-zh-block.agy-cot-zh-h1,
          .agy-cot-zh-block.agy-cot-zh-h2,
          .agy-cot-zh-block.agy-cot-zh-h3,
          .agy-cot-zh-block.agy-cot-zh-h4 {
            font-weight: 600;
            margin-top: 0.65em;
            margin-bottom: 0.3em;
          }
          .agy-cot-zh-block.agy-cot-zh-blockquote {
            opacity: 0.92;
            border-left-color: color-mix(in srgb, #a78bfa 55%, transparent);
          }
          .agy-cot-zh-code {
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-size: 0.9em;
            padding: 1px 5px;
            margin: 0 2px;
            border-radius: 4px;
            background: color-mix(in srgb, var(--foreground, #ffffff) 8%, transparent);
            border: 1px solid color-mix(in srgb, var(--foreground, #ffffff) 10%, transparent);
          }
          .agy-cot-zh-token {
            font-variant-ligatures: none;
          }
          .agy-cot-zh-link {
            color: #93c5fd;
            text-decoration: underline;
            text-underline-offset: 2px;
          }
          #agy-cot-zh-settings-popover {
            position: fixed;
            z-index: 1000005;
            display: none;
            width: 318px;
            max-width: calc(100vw - 24px);
            padding: 13px 14px;
            border-radius: 12px;
            background: var(--card, #18181b);
            color: var(--foreground, #f4f4f5);
            border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
            box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
            backdrop-filter: blur(14px);
            font-size: 12px;
            line-height: 1.45;
            box-sizing: border-box;
          }
          .agy-cot-pop-hdr {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 10px;
            font-weight: 600;
            font-size: 12.5px;
          }
          .agy-cot-pop-close {
            appearance: none;
            background: transparent;
            border: none;
            color: var(--muted-foreground, #a1a1aa);
            cursor: pointer;
            font-size: 14px;
            padding: 2px 5px;
            border-radius: 4px;
          }
          .agy-cot-pop-close:hover {
            color: var(--foreground, #fff);
            background: color-mix(in srgb, var(--foreground, #fff) 8%, transparent);
          }
          .agy-cot-field {
            display: flex;
            flex-direction: column;
            gap: 4px;
            margin-bottom: 9px;
          }
          .agy-cot-field label {
            font-size: 11px;
            color: var(--muted-foreground, #a1a1aa);
          }
          .agy-cot-field input,
          .agy-cot-field select {
            width: 100%;
            box-sizing: border-box;
            padding: 5px 8px;
            border-radius: 6px;
            font-size: 12px;
            background: color-mix(in srgb, var(--foreground, #ffffff) 6%, transparent);
            color: var(--foreground, #f4f4f5);
            border: 1px solid color-mix(in srgb, var(--foreground, #ffffff) 14%, transparent);
            outline: none;
          }
          .agy-cot-field input:focus,
          .agy-cot-field select:focus {
            border-color: #60a5fa;
          }
          .agy-cot-pop-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-top: 10px;
          }
          .agy-cot-btn-primary,
          .agy-cot-btn-ghost {
            appearance: none;
            border-radius: 7px;
            padding: 5px 10px;
            font-size: 11.5px;
            cursor: pointer;
            font-weight: 500;
          }
          .agy-cot-btn-primary {
            background: #2563eb;
            color: #fff;
            border: 1px solid #3b82f6;
          }
          .agy-cot-btn-primary:hover {
            background: #1d4ed8;
          }
          .agy-cot-btn-ghost {
            background: color-mix(in srgb, var(--foreground, #fff) 6%, transparent);
            color: var(--foreground, #e4e4e7);
            border: 1px solid color-mix(in srgb, var(--foreground, #fff) 12%, transparent);
          }
          .agy-cot-btn-ghost:hover {
            background: color-mix(in srgb, var(--foreground, #fff) 12%, transparent);
          }
          .agy-cot-pop-msg {
            margin-top: 8px;
            font-size: 11px;
            min-height: 15px;
            color: var(--muted-foreground, #a1a1aa);
            word-break: break-word;
          }
        `;
        (document.head || document.documentElement).appendChild(style);
      }

      isTriggerStreaming(btn) {
        if (!btn) return false;
        try {
          if (btn.querySelector && btn.querySelector(CONFIG.selectors.streamingInsideTrigger)) {
            return true;
          }
        } catch {}
        const txt = String(btn.textContent || '').trim();
        if (!txt || /已思考|Thought\s+for|Thought\s+process/i.test(txt)) return false;
        return /thinking|正在思考|思考中|推演中/i.test(txt) && !/\d+\s*(s|sec|秒|m|min|分)/i.test(txt);
      }

      queryTriggers() {
        const root = document.querySelector(CONFIG.selectors.conversationView) || document;
        const list = root.querySelectorAll(CONFIG.selectors.thoughtTrigger);
        if (list && list.length) return list;
        return root !== document ? document.querySelectorAll(CONFIG.selectors.thoughtTrigger) : [];
      }

      isExpanded(btn) {
        return Boolean(btn && btn.getAttribute && btn.getAttribute('aria-expanded') === 'true');
      }

      getPanel(btn) {
        const panel = btn ? btn.nextElementSibling : null;
        if (!panel || String(panel.tagName || '').toUpperCase() !== 'DIV') return null;
        return panel;
      }

      getPanelMode(panel) {
        if (!this.panelModes.has(panel)) {
          this.panelModes.set(panel, 'zh');
        }
        return this.panelModes.get(panel);
      }

      setPanelMode(panel, mode) {
        const next = mode === 'raw' ? 'raw' : 'zh';
        this.panelModes.set(panel, next);
        panel.setAttribute('data-agy-cot-mode', next);
        const toolbar = this.findToolbar(panel);
        if (toolbar) {
          const btn = toolbar.querySelector('.agy-cot-zh-toggle');
          if (btn) btn.textContent = next === 'raw' ? '查看译文' : '查看原文';
        }
      }

      findToolbar(panel) {
        if (!panel || !panel.children) return null;
        for (let i = 0; i < panel.children.length; i++) {
          const ch = panel.children[i];
          if (ch && ch.classList && ch.classList.contains('agy-cot-zh-toolbar')) return ch;
        }
        return null;
      }

      ensureToolbar(panel) {
        let bar = this.findToolbar(panel);
        if (bar) return bar;

        bar = stampNoTranslate(document.createElement('div'));
        bar.className = 'agy-cot-zh-toolbar';
        bar.setAttribute('data-agy-cot-ui', '1');

        const toggleBtn = stampNoTranslate(document.createElement('button'));
        toggleBtn.type = 'button';
        toggleBtn.className = 'agy-cot-zh-pill-btn agy-cot-zh-toggle';
        toggleBtn.textContent = this.getPanelMode(panel) === 'raw' ? '查看译文' : '查看原文';
        toggleBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const cur = this.getPanelMode(panel);
          this.setPanelMode(panel, cur === 'raw' ? 'zh' : 'raw');
        });

        const settingsBtn = stampNoTranslate(document.createElement('button'));
        settingsBtn.type = 'button';
        settingsBtn.className = 'agy-cot-zh-pill-btn agy-cot-zh-settings-btn';
        settingsBtn.title = '思考翻译设置';
        settingsBtn.textContent = '⚙';
        settingsBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.openSettingsPopover(settingsBtn);
        });

        const retryBtn = stampNoTranslate(document.createElement('button'));
        retryBtn.type = 'button';
        retryBtn.className = 'agy-cot-zh-retry';
        retryBtn.textContent = '翻译失败 · 重试';
        retryBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.retryFailedInPanel(panel);
        });

        const status = stampNoTranslate(document.createElement('span'));
        status.className = 'agy-cot-zh-status';
        const dot = document.createElement('span');
        dot.className = 'agy-cot-zh-dot';
        const label = document.createElement('span');
        label.textContent = '思考翻译中…';
        status.appendChild(dot);
        status.appendChild(label);

        bar.appendChild(toggleBtn);
        bar.appendChild(settingsBtn);
        bar.appendChild(retryBtn);
        bar.appendChild(status);

        panel.insertBefore(bar, panel.firstChild);
        return bar;
      }

      updateToolbarState(panel) {
        const bar = this.findToolbar(panel);
        if (!bar) return;
        const hasPending = Boolean(panel.querySelector('[data-agy-cot-orig="pending"]'));
        const hasError = Boolean(panel.querySelector('[data-agy-cot-orig="error"]'));
        const status = bar.querySelector('.agy-cot-zh-status');
        const retryBtn = bar.querySelector('.agy-cot-zh-retry');
        if (status) status.setAttribute('data-visible', hasPending ? '1' : '0');
        if (retryBtn) retryBtn.setAttribute('data-visible', hasError ? '1' : '0');
      }

      retryFailedInPanel(panel) {
        const failed = panel.querySelectorAll('[data-agy-cot-orig="error"]');
        failed.forEach((el) => {
          el.removeAttribute('data-agy-cot-orig');
          el.removeAttribute('data-agy-cot-hash');
        });
        this.scanNow();
      }

      collectLeafBlocks(panel) {
        const semantic = Array.from(panel.querySelectorAll(CONFIG.selectors.blockSelectors));
        const filtered = semantic.filter((el) => {
          if (!el || el.getAttribute('data-agy-cot-zh') === '1' || el.getAttribute('data-agy-cot-ui') === '1') {
            return false;
          }
          if (el.closest('pre, [data-agy-cot-zh="1"], [data-agy-cot-ui="1"]')) return false;
          const tag = String(el.tagName || '').toUpperCase();
          if (tag === 'LI' || tag === 'BLOCKQUOTE') {
            // Never hide a parent <li> or <blockquote> that wraps nested lists/paragraphs
            if (el.querySelector('p, ul, ol, pre, blockquote')) return false;
          }
          return true;
        });
        if (filtered.length > 0) return filtered;

        // Fallback: leaf <div> blocks containing direct text nodes
        const divs = Array.from(panel.querySelectorAll('div'));
        return divs.filter((div) => {
          if (div.getAttribute('data-agy-cot-zh') === '1' || div.getAttribute('data-agy-cot-ui') === '1') return false;
          if (div.closest('pre, [data-agy-cot-zh="1"], [data-agy-cot-ui="1"]')) return false;
          if (div.querySelector('p, li, ul, ol, pre, h1, h2, h3, h4, h5, h6, blockquote')) return false;
          for (let i = 0; i < div.childNodes.length; i++) {
            const cn = div.childNodes[i];
            if (cn.nodeType === 3 && String(cn.nodeValue || '').trim()) return true;
          }
          return false;
        });
      }

      findSiblingTranslation(origEl) {
        const next = origEl ? origEl.nextElementSibling : null;
        if (next && next.getAttribute && next.getAttribute('data-agy-cot-zh') === '1') {
          return next;
        }
        return null;
      }

      renderTranslatedSibling(origEl, sourceHash, translatedText, tokens) {
        const origTag = String(origEl.tagName || '').toUpperCase();
        const tag = origTag === 'LI' ? 'li' : 'div';
        let zhEl = this.findSiblingTranslation(origEl);
        if (!zhEl || String(zhEl.tagName || '').toUpperCase() !== tag.toUpperCase()) {
          if (zhEl && zhEl.parentNode) zhEl.parentNode.removeChild(zhEl);
          zhEl = stampNoTranslate(document.createElement(tag));
          zhEl.setAttribute('data-agy-cot-zh', '1');
          origEl.insertAdjacentElement('afterend', zhEl);
        }

        const clsList = ['agy-cot-zh-block'];
        if (origTag === 'LI') clsList.push('agy-cot-zh-li');
        if (/^H[1-6]$/.test(origTag)) clsList.push(`agy-cot-zh-${origTag.toLowerCase()}`);
        if (origTag === 'BLOCKQUOTE') clsList.push('agy-cot-zh-blockquote');
        zhEl.className = clsList.join(' ');
        zhEl.setAttribute('data-agy-cot-zh-hash', sourceHash);

        while (zhEl.firstChild) zhEl.removeChild(zhEl.firstChild);
        zhEl.appendChild(restoreToFragment(translatedText, tokens, document));

        origEl.setAttribute('data-agy-cot-hash', sourceHash);
        origEl.setAttribute('data-agy-cot-orig', 'ready');
      }

      clearPanelTimers(panel) {
        const set = this.panelTimers.get(panel);
        if (!set) return;
        for (const origEl of set) {
          const rec = this.debounceTimers.get(origEl);
          if (rec && rec.timer) clearTimeout(rec.timer);
          this.debounceTimers.delete(origEl);
        }
        set.clear();
      }

      cancelDebounceFor(origEl, panel) {
        const rec = this.debounceTimers.get(origEl);
        if (rec && rec.timer) clearTimeout(rec.timer);
        this.debounceTimers.delete(origEl);
        const set = this.panelTimers.get(panel);
        if (set) set.delete(origEl);
      }

      async executeBlockTranslation(panel, origEl, info) {
        if (this.disposed || !panel.isConnected || !origEl.isConnected) return;
        origEl.setAttribute('data-agy-cot-hash', info.hash);
        origEl.setAttribute('data-agy-cot-orig', 'pending');
        this.updateToolbarState(panel);

        try {
          const translated = await this.translator.translate(info.masked);
          if (this.disposed || !panel.isConnected || !origEl.isConnected) return;
          const latest = extractAndProtect(origEl);
          if (latest.hash !== info.hash) {
            // Content updated while in flight; re-evaluate on next scan
            origEl.removeAttribute('data-agy-cot-orig');
            this.scheduleScan();
            return;
          }
          this.renderTranslatedSibling(origEl, info.hash, translated, info.tokens);
        } catch {
          if (panel.isConnected && origEl.isConnected) {
            origEl.setAttribute('data-agy-cot-orig', 'error');
          }
        } finally {
          if (panel.isConnected) {
            this.updateToolbarState(panel);
          }
        }
      }

      scheduleBlockTranslation(panel, origEl, info, useDebounce) {
        if (!useDebounce) {
          this.cancelDebounceFor(origEl, panel);
          this.executeBlockTranslation(panel, origEl, info);
          return;
        }

        const prev = this.debounceTimers.get(origEl);
        if (prev && prev.hash === info.hash) {
          return;
        }
        if (prev && prev.timer) clearTimeout(prev.timer);

        let set = this.panelTimers.get(panel);
        if (!set) {
          set = new Set();
          this.panelTimers.set(panel, set);
        }
        set.add(origEl);

        const timer = setTimeout(() => {
          this.debounceTimers.delete(origEl);
          set.delete(origEl);
          if (!panel.isConnected || !origEl.isConnected) return;
          const latest = extractAndProtect(origEl);
          this.executeBlockTranslation(panel, origEl, latest);
        }, CONFIG.debounceMs);
        if (typeof timer.unref === 'function') timer.unref();

        this.debounceTimers.set(origEl, { timer, hash: info.hash });
      }

      processExpandedPanel(trigger, panel) {
        panel.setAttribute('data-agy-cot-panel', '1');
        this.setPanelMode(panel, this.getPanelMode(panel));
        this.ensureToolbar(panel);

        const streaming = this.isTriggerStreaming(trigger);
        const blocks = this.collectLeafBlocks(panel);

        for (let i = 0; i < blocks.length; i++) {
          const origEl = blocks[i];
          const info = extractAndProtect(origEl);
          if (!info.masked || shouldSkipTranslation(info.rawText)) {
            this.cancelDebounceFor(origEl, panel);
            origEl.setAttribute('data-agy-cot-orig', 'skip');
            continue;
          }

          const prevHash = origEl.getAttribute('data-agy-cot-hash');
          const prevState = origEl.getAttribute('data-agy-cot-orig');
          const sib = this.findSiblingTranslation(origEl);

          if (prevHash === info.hash && prevState === 'ready' && sib && sib.getAttribute('data-agy-cot-zh-hash') === info.hash) {
            continue;
          }
          if (prevHash === info.hash && prevState === 'pending') {
            continue;
          }
          if (prevHash === info.hash && prevState === 'error') {
            continue;
          }

          const cached = this.translator.getCached(info.masked);
          if (cached) {
            this.cancelDebounceFor(origEl, panel);
            this.renderTranslatedSibling(origEl, info.hash, cached, info.tokens);
            continue;
          }

          // While streaming, only debounce the active trailing block; completed earlier paragraphs translate right away.
          const isTrailingStreamingBlock = streaming && i === blocks.length - 1;
          this.scheduleBlockTranslation(panel, origEl, info, isTrailingStreamingBlock);
        }

        this.updateToolbarState(panel);
      }

      scanNow() {
        if (this.disposed) return;
        this.injectStyles();
        const triggers = this.queryTriggers();
        for (let i = 0; i < triggers.length; i++) {
          const btn = triggers[i];
          const panel = this.getPanel(btn);
          if (!panel) continue;
          if (!this.isExpanded(btn)) {
            this.clearPanelTimers(panel);
            continue;
          }
          this.processExpandedPanel(btn, panel);
        }
      }

      scheduleScan() {
        if (this.disposed || this.scanScheduled) return;
        this.scanScheduled = true;
        const run = () => {
          this.scanScheduled = false;
          this.scanNow();
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(run);
        } else {
          setTimeout(run, 16);
        }
      }

      ensureSettingsPopover() {
        if (this.settingsPopover && this.settingsPopover.isConnected) return this.settingsPopover;
        const pop = stampNoTranslate(document.createElement('div'));
        pop.id = 'agy-cot-zh-settings-popover';
        pop.setAttribute('data-agy-cot-ui', '1');
        pop.innerHTML = `
          <div class="agy-cot-pop-hdr">
            <span>思考过程翻译设置</span>
            <button type="button" class="agy-cot-pop-close" aria-label="关闭">✕</button>
          </div>
          <div class="agy-cot-field">
            <label for="agy-cot-provider">翻译引擎</label>
            <select id="agy-cot-provider">
              <option value="free">免 Key 轻量接口（Google / Bing 自动降级）</option>
              <option value="openai">自定义 OpenAI 兼容接口</option>
              <option value="ollama">本地 Ollama 模型</option>
            </select>
          </div>
          <div id="agy-cot-openai-fields" style="display:none;">
            <div class="agy-cot-field">
              <label for="agy-cot-openai-url">Base URL</label>
              <input id="agy-cot-openai-url" type="text" placeholder="https://api.openai.com/v1" />
            </div>
            <div class="agy-cot-field">
              <label for="agy-cot-openai-key">API Key</label>
              <input id="agy-cot-openai-key" type="password" placeholder="sk-..." />
            </div>
            <div class="agy-cot-field">
              <label for="agy-cot-openai-model">模型名称</label>
              <input id="agy-cot-openai-model" type="text" placeholder="gpt-4o-mini" />
            </div>
          </div>
          <div id="agy-cot-ollama-fields" style="display:none;">
            <div class="agy-cot-field">
              <label for="agy-cot-ollama-url">Ollama 地址</label>
              <input id="agy-cot-ollama-url" type="text" placeholder="http://127.0.0.1:11434" />
            </div>
            <div class="agy-cot-field">
              <label for="agy-cot-ollama-model">模型名称</label>
              <input id="agy-cot-ollama-model" type="text" placeholder="qwen2.5:7b" />
            </div>
          </div>
          <div class="agy-cot-pop-actions">
            <button type="button" class="agy-cot-btn-primary" id="agy-cot-save-btn">保存并应用</button>
            <button type="button" class="agy-cot-btn-ghost" id="agy-cot-test-btn">测试连通</button>
            <button type="button" class="agy-cot-btn-ghost" id="agy-cot-clear-btn">清缓存</button>
          </div>
          <div class="agy-cot-pop-msg" id="agy-cot-pop-msg"></div>
        `;

        pop.addEventListener('click', (e) => e.stopPropagation());
        const closeBtn = pop.querySelector('.agy-cot-pop-close');
        const providerSel = pop.querySelector('#agy-cot-provider');
        const openaiFields = pop.querySelector('#agy-cot-openai-fields');
        const ollamaFields = pop.querySelector('#agy-cot-ollama-fields');
        const msgEl = pop.querySelector('#agy-cot-pop-msg');

        const syncSections = () => {
          const v = providerSel.value;
          openaiFields.style.display = v === 'openai' ? 'block' : 'none';
          ollamaFields.style.display = v === 'ollama' ? 'block' : 'none';
        };
        providerSel.addEventListener('change', syncSections);
        closeBtn.addEventListener('click', () => {
          pop.style.display = 'none';
        });

        const readForm = () => ({
          provider: providerSel.value,
          openaiBaseUrl: pop.querySelector('#agy-cot-openai-url').value.trim(),
          openaiApiKey: pop.querySelector('#agy-cot-openai-key').value.trim(),
          openaiModel: pop.querySelector('#agy-cot-openai-model').value.trim(),
          ollamaBaseUrl: pop.querySelector('#agy-cot-ollama-url').value.trim(),
          ollamaModel: pop.querySelector('#agy-cot-ollama-model').value.trim(),
        });

        pop.querySelector('#agy-cot-save-btn').addEventListener('click', async () => {
          msgEl.textContent = '正在保存…';
          try {
            await this.translator.saveConfig(readForm());
            this.translator.clearCache();
            document.querySelectorAll('[data-agy-cot-orig]').forEach((el) => {
              el.removeAttribute('data-agy-cot-orig');
              el.removeAttribute('data-agy-cot-hash');
            });
            msgEl.textContent = '✅ 已保存并清除了旧引擎缓存';
            this.scanNow();
          } catch (err) {
            msgEl.textContent = '❌ 保存失败: ' + (err && err.message ? err.message : String(err));
          }
        });

        pop.querySelector('#agy-cot-test-btn').addEventListener('click', async () => {
          msgEl.textContent = '测试连接中…';
          const res = await this.translator.testConfig(readForm());
          if (res && res.ok) {
            msgEl.textContent = `✅ 连通 (${res.engine}, ${res.latencyMs}ms): ${res.translated}`;
          } else {
            msgEl.textContent = `❌ 失败: ${(res && res.error) || '未知错误'}`;
          }
        });

        pop.querySelector('#agy-cot-clear-btn').addEventListener('click', () => {
          this.translator.clearCache();
          document.querySelectorAll('[data-agy-cot-orig]').forEach((el) => {
            el.removeAttribute('data-agy-cot-orig');
            el.removeAttribute('data-agy-cot-hash');
          });
          msgEl.textContent = '✅ 已清空会话译文缓存';
          this.scanNow();
        });

        document.body.appendChild(pop);
        this.settingsPopover = pop;
        return pop;
      }

      async openSettingsPopover(anchor) {
        const pop = this.ensureSettingsPopover();
        if (pop.style.display === 'block') {
          pop.style.display = 'none';
          return;
        }
        const cfg = await this.translator.loadConfig();
        pop.querySelector('#agy-cot-provider').value = cfg.provider || 'free';
        pop.querySelector('#agy-cot-openai-url').value = cfg.openaiBaseUrl || '';
        pop.querySelector('#agy-cot-openai-key').value = cfg.openaiApiKey || '';
        pop.querySelector('#agy-cot-openai-model').value = cfg.openaiModel || '';
        pop.querySelector('#agy-cot-ollama-url').value = cfg.ollamaBaseUrl || '';
        pop.querySelector('#agy-cot-ollama-model').value = cfg.ollamaModel || '';
        pop.querySelector('#agy-cot-openai-fields').style.display = cfg.provider === 'openai' ? 'block' : 'none';
        pop.querySelector('#agy-cot-ollama-fields').style.display = cfg.provider === 'ollama' ? 'block' : 'none';
        pop.querySelector('#agy-cot-pop-msg').textContent = '';

        pop.style.display = 'block';
        const rect = anchor.getBoundingClientRect();
        const popW = pop.offsetWidth || 318;
        const popH = pop.offsetHeight || 260;
        let left = rect.left;
        let top = rect.bottom + 6;
        if (left + popW > window.innerWidth - 12) left = window.innerWidth - popW - 12;
        if (top + popH > window.innerHeight - 12) top = Math.max(12, rect.top - popH - 6);
        pop.style.left = Math.max(12, left) + 'px';
        pop.style.top = Math.max(12, top) + 'px';
      }

      start() {
        this.injectStyles();
        this.translator.loadConfig().then(() => this.scanNow());

        document.addEventListener('click', (e) => {
          if (
            this.settingsPopover &&
            this.settingsPopover.style.display === 'block' &&
            !this.settingsPopover.contains(e.target) &&
            !(e.target && e.target.closest && e.target.closest('.agy-cot-zh-settings-btn'))
          ) {
            this.settingsPopover.style.display = 'none';
          }
          if (e.target && e.target.closest && e.target.closest(CONFIG.selectors.thoughtTrigger)) {
            setTimeout(() => this.scheduleScan(), 20);
          }
        });

        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && this.settingsPopover && this.settingsPopover.style.display === 'block') {
            this.settingsPopover.style.display = 'none';
          }
        });

        if (typeof MutationObserver === 'function') {
          this.observer = new MutationObserver((mutations) => {
            for (let i = 0; i < mutations.length; i++) {
              const t = mutations[i].target;
              if (
                t &&
                t.closest &&
                (t.closest('.agy-cot-zh-toolbar') ||
                  t.closest('.agy-cot-zh-block') ||
                  t.closest('#agy-cot-zh-settings-popover'))
              ) {
                continue;
              }
              this.scheduleScan();
              break;
            }
          });
          this.observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['aria-expanded', 'class'],
          });
        }
      }

      stop() {
        this.disposed = true;
        if (this.observer) {
          this.observer.disconnect();
          this.observer = null;
        }
      }
    }

    const translator = new CotTranslatorService(ipcRenderer);
    const controller = new CotDomController(translator);
    controller.start();

    window.__agyCotZhDebug = {
      CONFIG,
      translator,
      controller,
      extractAndProtect,
      restoreToFragment,
      shouldSkipTranslation,
      fnv1aHash,
      scanNow: () => controller.scanNow(),
      stop: () => controller.stop(),
    };
  }

  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCotTranslator, { once: true });
  } else {
    initCotTranslator();
  }
})();
