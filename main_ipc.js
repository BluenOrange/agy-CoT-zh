(function () {
  if (global.__agyCotZhMainRegistered) return;
  global.__agyCotZhMainRegistered = true;

  const electron = require('electron');
  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const crypto = require('crypto');

  const CONFIG_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-cot-zh');
  const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

  const GTX_BASE = 'https://translate.googleapis.com/translate_a/single';
  const BING_PAGE = 'https://www.bing.com/translator';
  const BING_TR = 'https://www.bing.com/ttranslatev3';
  const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  const DEFAULT_CONFIG = Object.freeze({
    provider: 'free', // 'free' | 'openai' | 'ollama'
    targetLang: 'zh-CN',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiApiKey: '',
    openaiModel: 'gpt-4o-mini',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'qwen2.5:7b',
    timeoutMs: 15000,
  });

  const routeCooldowns = new Map();
  let bingTokenCache = null;
  let bingTokenInflight = null;

  function clampTimeout(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n)) return DEFAULT_CONFIG.timeoutMs;
    return Math.min(45000, Math.max(3000, Math.round(n)));
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const provider = src.provider === 'openai' || src.provider === 'ollama' ? src.provider : 'free';
    const targetLang = src.targetLang === 'zh-TW' ? 'zh-TW' : 'zh-CN';
    return {
      provider,
      targetLang,
      openaiBaseUrl: String(src.openaiBaseUrl || DEFAULT_CONFIG.openaiBaseUrl).trim(),
      openaiApiKey: String(src.openaiApiKey || '').trim(),
      openaiModel: String(src.openaiModel || DEFAULT_CONFIG.openaiModel).trim(),
      ollamaBaseUrl: String(src.ollamaBaseUrl || DEFAULT_CONFIG.ollamaBaseUrl).trim(),
      ollamaModel: String(src.ollamaModel || DEFAULT_CONFIG.ollamaModel).trim(),
      timeoutMs: clampTimeout(src.timeoutMs),
    };
  }

  function computeProviderSig(cfg) {
    const c = sanitizeConfig(cfg);
    const sigPayload = [
      c.provider,
      c.targetLang,
      c.provider === 'openai' ? `${c.openaiBaseUrl}|${c.openaiModel}` : '',
      c.provider === 'ollama' ? `${c.ollamaBaseUrl}|${c.ollamaModel}` : '',
    ].join('|');
    return crypto.createHash('sha1').update(sigPayload).digest('hex').slice(0, 12);
  }

  function loadConfig(customPath) {
    const targetPath = customPath || CONFIG_PATH;
    try {
      if (fs.existsSync(targetPath)) {
        const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
        const clean = sanitizeConfig(parsed);
        return { ...clean, providerSig: computeProviderSig(clean) };
      }
    } catch {}
    const def = sanitizeConfig(DEFAULT_CONFIG);
    return { ...def, providerSig: computeProviderSig(def) };
  }

  function saveConfig(nextPartial, customPath) {
    const targetPath = customPath || CONFIG_PATH;
    const prev = loadConfig(targetPath);
    const merged = sanitizeConfig({ ...prev, ...(nextPartial && typeof nextPartial === 'object' ? nextPartial : {}) });
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${targetPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, targetPath);
    return { ...merged, providerSig: computeProviderSig(merged) };
  }

  function isLoopbackUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const h = u.hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
    } catch {
      return false;
    }
  }

  async function safeFetch(url, init = {}, timeoutMs = DEFAULT_CONFIG.timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      ctl.abort(Object.assign(new Error(`Request timeout (${timeoutMs}ms)`), { name: 'TimeoutError' }));
    }, clampTimeout(timeoutMs));
    if (typeof timer.unref === 'function') timer.unref();

    const useGlobalFetch = isLoopbackUrl(url);
    const fetchImpl =
      !useGlobalFetch && electron && electron.net && typeof electron.net.fetch === 'function'
        ? electron.net.fetch.bind(electron.net)
        : globalThis.fetch;

    if (typeof fetchImpl !== 'function') {
      clearTimeout(timer);
      throw new Error('No fetch transport available in main process');
    }

    try {
      return await fetchImpl(url, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function splitTextChunks(text, maxChars = 1400) {
    const s = String(text || '');
    if (s.length <= maxChars) return [s];
    const chunks = [];
    let i = 0;
    while (i < s.length) {
      let end = Math.min(s.length, i + maxChars);
      if (end < s.length) {
        const minCut = i + Math.floor(maxChars * 0.55);
        const nl = s.lastIndexOf('\n', end - 1);
        const period = s.lastIndexOf('. ', end - 1);
        const sp = s.lastIndexOf(' ', end - 1);
        if (nl >= minCut) end = nl + 1;
        else if (period >= minCut) end = period + 2;
        else if (sp >= minCut) end = sp + 1;
      }
      chunks.push(s.slice(i, end));
      i = end;
    }
    return chunks;
  }

  function isCoolingDown(routeId) {
    const until = routeCooldowns.get(routeId);
    if (!until) return false;
    if (Date.now() >= until) {
      routeCooldowns.delete(routeId);
      return false;
    }
    return true;
  }

  function markRouteFailure(routeId, status) {
    const ttl = status === 429 || status === 403 ? 60000 : 15000;
    routeCooldowns.set(routeId, Date.now() + ttl);
  }

  async function translateViaGoogleChunk(chunk, targetLang, timeoutMs) {
    const tl = targetLang === 'zh-TW' ? 'zh-TW' : 'zh-CN';
    const url = `${GTX_BASE}?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(chunk)}`;
    const res = await safeFetch(
      url,
      {
        method: 'GET',
        headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      },
      timeoutMs
    );
    if (!res.ok) {
      const err = new Error(`Google GTX HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    const out = (Array.isArray(json && json[0]) ? json[0] : [])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('');
    if (!out.trim()) {
      throw new Error('Google GTX returned empty translation');
    }
    return out;
  }

  function parseBingTokens(html) {
    const s = String(html || '');
    const igMatch = s.match(/IG\s*:\s*"([^"]+)"/);
    const iidMatch = s.match(/data-iid="([^"]+)"/);
    const helperMatch = s.match(/params_AbusePreventionHelper\s*=\s*\[(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)\]/);
    if (!igMatch || !helperMatch) return null;
    const ttlMs = Math.max(30000, Math.min(Number(helperMatch[3]) || 3600000, 3600000));
    return {
      ig: igMatch[1],
      iid: (iidMatch && iidMatch[1]) || 'translator.5023',
      key: helperMatch[1],
      token: helperMatch[2],
      count: 0,
      expiresAt: Date.now() + Math.max(5000, ttlMs - 60000),
    };
  }

  async function getBingToken(timeoutMs, force = false) {
    if (!force && bingTokenCache && Date.now() < bingTokenCache.expiresAt) {
      return bingTokenCache;
    }
    if (!force && bingTokenInflight) {
      return bingTokenInflight;
    }
    bingTokenInflight = (async () => {
      const res = await safeFetch(BING_PAGE, { method: 'GET', headers: { 'User-Agent': BROWSER_UA } }, timeoutMs);
      if (!res.ok) {
        const err = new Error(`Bing page HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const html = await res.text();
      const parsed = parseBingTokens(html);
      if (!parsed) throw new Error('Failed to parse Bing translator token');
      bingTokenCache = parsed;
      return parsed;
    })();
    try {
      return await bingTokenInflight;
    } finally {
      bingTokenInflight = null;
    }
  }

  async function translateViaBingChunk(chunk, targetLang, timeoutMs) {
    const to = targetLang === 'zh-TW' ? 'zh-Hant' : 'zh-Hans';
    for (let retried = false; ; retried = true) {
      const tok = await getBingToken(timeoutMs, retried);
      tok.count += 1;
      const url = `${BING_TR}?isVertical=1&IG=${encodeURIComponent(tok.ig)}&IID=${encodeURIComponent(`${tok.iid}.${tok.count}`)}`;
      const body = new URLSearchParams({
        fromLang: 'auto-detect',
        text: chunk,
        to,
        token: tok.token,
        key: tok.key,
      }).toString();
      const res = await safeFetch(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            Referer: BING_PAGE,
            'User-Agent': BROWSER_UA,
          },
          body,
        },
        timeoutMs
      );
      if ((res.status === 401 || res.status === 403) && !retried) {
        bingTokenCache = null;
        continue;
      }
      if (!res.ok) {
        const err = new Error(`Bing HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const data = await res.json();
      if (!Array.isArray(data)) {
        const sc = Number(data && data.statusCode) || 0;
        if ((sc === 205 || sc === 401 || sc === 403) && !retried) {
          bingTokenCache = null;
          continue;
        }
        const err = new Error((data && data.errorMessage) || 'Unexpected Bing response');
        err.status = sc || 502;
        throw err;
      }
      const out = data[0] && data[0].translations && data[0].translations[0] && data[0].translations[0].text;
      if (typeof out !== 'string' || !out.trim()) {
        throw new Error('Bing returned empty translation');
      }
      return out;
    }
  }

  async function translateViaFree(text, cfg) {
    const chunks = splitTextChunks(text, 1400);
    const routes = [
      { id: 'google', fn: (c) => translateViaGoogleChunk(c, cfg.targetLang, cfg.timeoutMs) },
      { id: 'bing', fn: (c) => translateViaBingChunk(c, cfg.targetLang, cfg.timeoutMs) },
    ];
    const ordered = routes.filter((r) => !isCoolingDown(r.id));
    const candidates = ordered.length ? ordered : routes;

    let lastErr = null;
    for (const route of candidates) {
      try {
        const translatedParts = [];
        for (const chunk of chunks) {
          if (!chunk.trim()) {
            translatedParts.push(chunk);
            continue;
          }
          translatedParts.push(await route.fn(chunk));
        }
        routeCooldowns.delete(route.id);
        return { translated: translatedParts.join(''), engine: `free:${route.id}` };
      } catch (err) {
        markRouteFailure(route.id, Number(err && err.status) || 0);
        lastErr = err;
      }
    }
    throw lastErr || new Error('All free translation routes failed');
  }

  function buildLlmSystemPrompt(targetLang) {
    const langLabel = targetLang === 'zh-TW' ? 'Traditional Chinese (繁體中文)' : 'Simplified Chinese (简体中文)';
    return (
      `You are a technical translator. Translate the user's LLM reasoning / chain-of-thought text accurately and concisely into ${langLabel}. ` +
      'Strictly preserve all placeholder tokens formatted like [[T0]], [[T1]], [[T2]] verbatim in place without altering their brackets, spacing, or numbers. ' +
      'Return ONLY the translated text without explanations, prefixes, or extra markdown fences.'
    );
  }

  async function translateViaOpenAI(text, cfg, endpointOverride) {
    const rawBase = String(endpointOverride || cfg.openaiBaseUrl || DEFAULT_CONFIG.openaiBaseUrl).trim().replace(/\/+$/, '');
    if (!rawBase) throw new Error('OpenAI Base URL 未配置');
    const url = /\/chat\/completions$/i.test(rawBase) ? rawBase : `${rawBase}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.openaiApiKey) headers.Authorization = `Bearer ${cfg.openaiApiKey}`;

    const res = await safeFetch(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: cfg.openaiModel || DEFAULT_CONFIG.openaiModel,
          temperature: 0.1,
          messages: [
            { role: 'system', content: buildLlmSystemPrompt(cfg.targetLang) },
            { role: 'user', content: String(text || '') },
          ],
        }),
      },
      cfg.timeoutMs
    );
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch {}
      throw new Error(`OpenAI HTTP ${res.status}${detail ? ': ' + detail : ''}`);
    }
    const json = await res.json();
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('OpenAI compatible endpoint returned empty content');
    }
    return { translated: content.trim(), engine: `openai:${cfg.openaiModel}` };
  }

  async function translateViaOllama(text, cfg) {
    const rawBase = String(cfg.ollamaBaseUrl || DEFAULT_CONFIG.ollamaBaseUrl).trim().replace(/\/+$/, '');
    if (!rawBase) throw new Error('Ollama 地址未配置');
    if (/\/v1(?:\/chat\/completions)?$/i.test(rawBase)) {
      const openaiCompat = { ...cfg, openaiModel: cfg.ollamaModel || DEFAULT_CONFIG.ollamaModel, openaiApiKey: '' };
      const out = await translateViaOpenAI(text, openaiCompat, rawBase);
      return { translated: out.translated, engine: `ollama:${openaiCompat.openaiModel}` };
    }
    const url = /\/api\/chat$/i.test(rawBase) ? rawBase : `${rawBase}/api/chat`;
    const model = cfg.ollamaModel || DEFAULT_CONFIG.ollamaModel;
    const res = await safeFetch(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          options: { temperature: 0.1 },
          messages: [
            { role: 'system', content: buildLlmSystemPrompt(cfg.targetLang) },
            { role: 'user', content: String(text || '') },
          ],
        }),
      },
      cfg.timeoutMs
    );
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch {}
      throw new Error(`Ollama HTTP ${res.status}${detail ? ': ' + detail : ''}`);
    }
    const json = await res.json();
    const content = json && json.message && json.message.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('Ollama returned empty content');
    }
    return { translated: content.trim(), engine: `ollama:${model}` };
  }

  async function translateWithConfig(text, cfgInput) {
    const cfg = sanitizeConfig(cfgInput || loadConfig());
    const source = String(text || '');
    if (!source.trim()) return { translated: '', engine: cfg.provider };

    if (cfg.provider === 'openai') {
      return translateViaOpenAI(source, cfg);
    }
    if (cfg.provider === 'ollama') {
      return translateViaOllama(source, cfg);
    }
    return translateViaFree(source, cfg);
  }

  async function translateWithRetry(text, cfgInput) {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await translateWithConfig(text, cfgInput);
      } catch (err) {
        lastErr = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 320));
        }
      }
    }
    throw lastErr || new Error('Translation failed');
  }

  function registerIpc() {
    if (!electron || !electron.ipcMain || typeof electron.ipcMain.handle !== 'function') return;

    const channels = [
      'agy-cot-zh:get-config',
      'agy-cot-zh:set-config',
      'agy-cot-zh:translate',
      'agy-cot-zh:test-config',
    ];
    for (const ch of channels) {
      try {
        if (typeof electron.ipcMain.removeHandler === 'function') {
          electron.ipcMain.removeHandler(ch);
        }
      } catch {}
    }

    electron.ipcMain.handle('agy-cot-zh:get-config', () => {
      return loadConfig();
    });

    electron.ipcMain.handle('agy-cot-zh:set-config', (_event, nextCfg) => {
      return saveConfig(nextCfg);
    });

    electron.ipcMain.handle('agy-cot-zh:translate', async (_event, payload) => {
      try {
        const req = payload && typeof payload === 'object' ? payload : {};
        const cfg = loadConfig();
        if (req.targetLang === 'zh-CN' || req.targetLang === 'zh-TW') {
          cfg.targetLang = req.targetLang;
        }
        const res = await translateWithRetry(req.text || '', cfg);
        return { ok: true, translated: res.translated, engine: res.engine };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    });

    electron.ipcMain.handle('agy-cot-zh:test-config', async (_event, draftCfg) => {
      const t0 = Date.now();
      try {
        const base = loadConfig();
        const cfg = sanitizeConfig(draftCfg && typeof draftCfg === 'object' ? { ...base, ...draftCfg } : base);
        const sample = "Let's check [[T0]] before updating the DOM.";
        const res = await translateWithConfig(sample, cfg);
        return {
          ok: true,
          translated: res.translated,
          engine: res.engine,
          latencyMs: Date.now() - t0,
        };
      } catch (err) {
        return {
          ok: false,
          error: err && err.message ? err.message : String(err),
          latencyMs: Date.now() - t0,
        };
      }
    });
  }

  registerIpc();

  if (typeof module !== 'undefined' && module.exports) {
    global.__agyCotZhMainTest = {
      DEFAULT_CONFIG,
      sanitizeConfig,
      computeProviderSig,
      loadConfig,
      saveConfig,
      splitTextChunks,
      translateWithConfig,
      buildLlmSystemPrompt,
    };
  }
})();
