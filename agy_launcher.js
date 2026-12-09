'use strict';

// Ensure Node inside Electron (ELECTRON_RUN_AS_NODE=1) reads app.asar as a raw binary archive.
process.noAsar = true;

const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const MAX_LOG_BYTES = 65536;
const MAIN_REL = 'dist/main.js';
const PRELOAD_REL = 'dist/preload.js';

function stripBom(str) {
  return str && str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

function appendLog(logPath, line) {
  if (!logPath) return;
  try {
    const dir = path.dirname(logPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    let existing = '';
    if (fs.existsSync(logPath)) {
      const stat = fs.statSync(logPath);
      if (stat.size > MAX_LOG_BYTES) {
        const buf = fs.readFileSync(logPath);
        existing = buf.subarray(Math.max(0, buf.length - Math.floor(MAX_LOG_BYTES / 2))).toString('utf8');
      } else {
        existing = fs.readFileSync(logPath, 'utf8');
      }
    }
    fs.writeFileSync(logPath, `${existing}[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {
    // Logging must never block guard or launch
  }
}

function parseCliArgs(argv) {
  const sepIdx = argv.indexOf('--');
  const launcherArgs = sepIdx === -1 ? argv : argv.slice(0, sepIdx);
  const extraArgs = sepIdx === -1 ? [] : argv.slice(sepIdx + 1);
  let shortcutId = '';
  let manifestPath = '';
  let dryRunOut = '';
  let healOnly = false;

  for (let i = 0; i < launcherArgs.length; i++) {
    const a = launcherArgs[i];
    if (a === '--heal-only') {
      healOnly = true;
    } else if (a.startsWith('--shortcut-id=')) {
      shortcutId = a.slice('--shortcut-id='.length);
    } else if (a === '--shortcut-id' && i + 1 < launcherArgs.length) {
      shortcutId = launcherArgs[++i];
    } else if (a.startsWith('--manifest=')) {
      manifestPath = a.slice('--manifest='.length);
    } else if (a === '--manifest' && i + 1 < launcherArgs.length) {
      manifestPath = launcherArgs[++i];
    } else if (a.startsWith('--dry-run-launch-out=')) {
      dryRunOut = a.slice('--dry-run-launch-out='.length);
    } else if (a === '--dry-run-launch-out' && i + 1 < launcherArgs.length) {
      dryRunOut = launcherArgs[++i];
    }
  }

  return { shortcutId, manifestPath, dryRunOut, healOnly, extraArgs };
}

function parseCommandLineArgs(argStr) {
  const out = [];
  if (!argStr || typeof argStr !== 'string') return out;
  let i = 0;
  const n = argStr.length;

  while (i < n) {
    while (i < n && (argStr[i] === ' ' || argStr[i] === '\t')) i++;
    if (i >= n) break;

    let current = '';
    let inQuotes = false;
    while (i < n) {
      const ch = argStr[i];
      if (!inQuotes && (ch === ' ' || ch === '\t')) break;

      if (ch === '\\') {
        let bsCount = 0;
        while (i < n && argStr[i] === '\\') {
          bsCount++;
          i++;
        }
        if (i < n && argStr[i] === '"') {
          current += '\\'.repeat(Math.floor(bsCount / 2));
          if (bsCount % 2 === 1) {
            current += '"';
          } else {
            inQuotes = !inQuotes;
          }
          i++;
        } else {
          current += '\\'.repeat(bsCount);
        }
      } else if (ch === '"') {
        if (inQuotes && i + 1 < n && argStr[i + 1] === '"') {
          current += '"';
          i += 2;
        } else {
          inQuotes = !inQuotes;
          i++;
        }
      } else {
        current += ch;
        i++;
      }
    }
    out.push(current);
  }
  return out;
}

function isWscriptPath(p) {
  return typeof p === 'string' && /wscript(?:\.exe)?$/i.test(p.trim());
}

function resolveExePath(scEntry, manifest) {
  const candidates = [];
  if (scEntry && scEntry.targetPath && !isWscriptPath(scEntry.targetPath)) {
    candidates.push(scEntry.targetPath);
  }
  if (manifest && manifest.appDir) {
    candidates.push(path.join(manifest.appDir, 'Antigravity.exe'));
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe'));
  }
  if (process.env.ProgramFiles) {
    candidates.push(path.join(process.env.ProgramFiles, 'Antigravity', 'Antigravity.exe'));
  }
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  return candidates[0] || '';
}

function readAsarEntriesText(asarPath, relPaths) {
  const result = {};
  for (const r of relPaths) result[r] = null;
  if (!asarPath || !fs.existsSync(asarPath)) return result;

  const fd = fs.openSync(asarPath, 'r');
  try {
    const hdr = Buffer.alloc(16);
    if (fs.readSync(fd, hdr, 0, 16, 0) !== 16 || hdr.readUInt32LE(0) !== 4) {
      return result;
    }
    const p1 = hdr.readUInt32LE(4);
    const jsonLen = hdr.readUInt32LE(12);
    const dataStart = 8 + p1;
    const rawJson = Buffer.alloc(jsonLen);
    if (fs.readSync(fd, rawJson, 0, jsonLen, 16) !== jsonLen) {
      return result;
    }
    const header = JSON.parse(rawJson.toString('utf8'));

    for (const rel of relPaths) {
      let cur = header;
      for (const part of rel.split('/').filter(Boolean)) {
        if (!cur || !cur.files || !Object.prototype.hasOwnProperty.call(cur.files, part)) {
          cur = null;
          break;
        }
        cur = cur.files[part];
      }
      if (!cur || cur.files || cur.unpacked || cur.offset === undefined || !cur.size) continue;
      const buf = Buffer.allocUnsafe(cur.size);
      const n = fs.readSync(fd, buf, 0, cur.size, dataStart + Number(cur.offset));
      if (n === cur.size) {
        result[rel] = buf.toString('utf8');
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return result;
}

function expandEnvTemplates(rawEnv, vars) {
  const out = {};
  if (!rawEnv || typeof rawEnv !== 'object') return out;
  for (const [k, v] of Object.entries(rawEnv)) {
    let val = String(v ?? '');
    val = val
      .replace(/\{\{ASAR\}\}/g, vars.asarPath)
      .replace(/\{\{RESOURCES\}\}/g, vars.resourcesDir)
      .replace(/\{\{APP_DIR\}\}/g, vars.appDir)
      .replace(/\{\{PLUGIN_DIR\}\}/g, vars.pluginDir);
    out[k] = val;
  }
  return out;
}

function buildCleanLaunchEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toUpperCase() === 'ELECTRON_RUN_AS_NODE') continue;
    env[k] = v;
  }
  return env;
}

function buildNodePatchEnv(extraEnv) {
  const env = buildCleanLaunchEnv();
  env.ELECTRON_RUN_AS_NODE = '1';
  for (const [k, v] of Object.entries(extraEnv || {})) {
    env[k] = v;
  }
  return env;
}

function main() {
  const t0 = Date.now();
  const { shortcutId, manifestPath: manifestOverride, dryRunOut, healOnly, extraArgs } = parseCliArgs(process.argv.slice(2));
  const manifestPath = manifestOverride || path.join(__dirname, 'manifest.json');
  const logPath = path.join(path.dirname(manifestPath), 'launcher.log');

  let manifest = {};
  try {
    if (fs.existsSync(manifestPath)) {
      manifest = JSON.parse(stripBom(fs.readFileSync(manifestPath, 'utf8'))) || {};
    }
  } catch (err) {
    appendLog(logPath, `WARN failed to parse manifest.json: ${err && err.message ? err.message : String(err)}`);
  }

  const scEntry = (manifest.shortcuts && shortcutId && manifest.shortcuts[shortcutId]) || null;
  const exePath = resolveExePath(scEntry, manifest);
  if (!exePath || !fs.existsSync(exePath)) {
    const msg = `ERROR Antigravity.exe not found (resolved="${exePath}")`;
    appendLog(logPath, msg);
    if (dryRunOut) {
      fs.writeFileSync(dryRunOut, JSON.stringify({ error: msg, elapsedMs: Date.now() - t0 }, null, 2), 'utf8');
    }
    process.exit(1);
  }

  const appDir = path.dirname(exePath);
  const resourcesDir = path.join(appDir, 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');

  const pluginEntries = Object.entries(manifest.plugins || {})
    .map(([id, cfg]) => ({ id, ...(cfg || {}) }))
    .filter((p) => p && p.enabled !== false && p.patcher && fs.existsSync(p.patcher))
    .sort((a, b) => (Number(a.order) || 100) - (Number(b.order) || 100));

  const healedPlugins = [];
  const errors = [];

  if (pluginEntries.length > 0 && fs.existsSync(asarPath)) {
    let entries = {};
    try {
      entries = readAsarEntriesText(asarPath, [MAIN_REL, PRELOAD_REL]);
    } catch (err) {
      const errMsg = err && err.message ? err.message : String(err);
      errors.push({ id: 'asar_read', error: errMsg });
      appendLog(logPath, `WARN readAsar failed: ${errMsg}`);
    }

    const mainText = entries[MAIN_REL];
    const preText = entries[PRELOAD_REL];

    if (typeof mainText === 'string' && typeof preText === 'string') {
      const missing = pluginEntries.filter((p) => {
        const mainMarkers = Array.isArray(p.markers && p.markers.main) ? p.markers.main : [];
        const preMarkers = Array.isArray(p.markers && p.markers.preload) ? p.markers.preload : [];
        return mainMarkers.some((m) => !mainText.includes(m)) || preMarkers.some((m) => !preText.includes(m));
      });

      if (missing.length > 0) {
        appendLog(logPath, `Detected missing patches in ${asarPath}: ${missing.map((m) => m.id).join(', ')}`);
        for (const plugin of missing) {
          try {
            const expandedEnv = expandEnvTemplates(plugin.env, {
              asarPath,
              resourcesDir,
              appDir,
              pluginDir: plugin.pluginDir || path.dirname(plugin.patcher),
            });
            execFileSync(exePath, [plugin.patcher], {
              env: buildNodePatchEnv(expandedEnv),
              timeout: 25000,
              stdio: 'pipe',
              windowsHide: true,
            });
            healedPlugins.push(plugin.id);
            appendLog(logPath, `HEALED ${plugin.id}`);
          } catch (err) {
            const errMsg = (err && err.stderr ? Buffer.from(err.stderr).toString('utf8').trim() : '') ||
              (err && err.message ? err.message : String(err));
            errors.push({ id: plugin.id, error: errMsg });
            appendLog(logPath, `FAILED ${plugin.id}: ${errMsg}`);
          }
        }
      }
    }
  }

  const savedArgs = parseCommandLineArgs(scEntry ? scEntry.arguments : '');
  const finalArgs = [...savedArgs, ...extraArgs];
  const launchEnv = buildCleanLaunchEnv();
  const workDir = (scEntry && scEntry.workingDirectory && fs.existsSync(scEntry.workingDirectory))
    ? scEntry.workingDirectory
    : appDir;

  if (dryRunOut) {
    const payload = {
      healOnly,
      exePath,
      finalArgs,
      workDir,
      envHasRunAsNode: Object.keys(launchEnv).some((k) => k.toUpperCase() === 'ELECTRON_RUN_AS_NODE'),
      checkedPlugins: pluginEntries.map((p) => p.id),
      healedPlugins,
      errors,
      elapsedMs: Date.now() - t0,
    };
    fs.writeFileSync(dryRunOut, JSON.stringify(payload, null, 2), 'utf8');
    if (healOnly) process.exit(errors.length > 0 ? 2 : 0);
    return;
  }

  if (healOnly) {
    process.exit(errors.length > 0 ? 2 : 0);
  }

  const child = spawn(exePath, finalArgs, {
    cwd: workDir,
    env: launchEnv,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
}

main();
