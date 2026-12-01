'use strict';

// Ensure Node inside Electron (ELECTRON_RUN_AS_NODE=1) treats .asar as a normal binary file.
process.noAsar = true;

const fs = require('fs');
const crypto = require('crypto');

const BLOCK_SIZE = 4194304; // 4 MiB, matching @electron/asar integrity blockSize
const MAIN_REL = 'dist/main.js';
const PRELOAD_REL = 'dist/preload.js';
const MAIN_BEGIN = '/* === BEGIN AGY_COT_ZH_MAIN === */';
const MAIN_END = '/* === END AGY_COT_ZH_MAIN === */';
const PRELOAD_BEGIN = '/* === BEGIN AGY_COT_ZH_PRELOAD === */';
const PRELOAD_END = '/* === END AGY_COT_ZH_PRELOAD === */';
const MEME_MARKER = '/* AGY Meme Composer Injector */';
const CONV_STATS_MARKER = '/* === BEGIN AGY_CONV_STATS_PRELOAD === */';
const SIBLING_MARKER = '/* === BEGIN AGY_';

function readAsar(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const hdr = Buffer.alloc(16);
    if (fs.readSync(fd, hdr, 0, 16, 0) !== 16 || hdr.readUInt32LE(0) !== 4) {
      throw new Error('无效的 ASAR 文件头: ' + asarPath);
    }
    const p1 = hdr.readUInt32LE(4);
    const jsonLen = hdr.readUInt32LE(12);
    const dataStart = 8 + p1;
    const rawJson = Buffer.alloc(jsonLen);
    if (fs.readSync(fd, rawJson, 0, jsonLen, 16) !== jsonLen) {
      throw new Error('ASAR 元数据头不完整: ' + asarPath);
    }
    const header = JSON.parse(rawJson.toString('utf8'));
    return { header, dataStart };
  } finally {
    fs.closeSync(fd);
  }
}

function getEntry(header, relPath) {
  const parts = relPath.split('/').filter(Boolean);
  let cur = header;
  for (const part of parts) {
    if (!cur || !cur.files || !Object.prototype.hasOwnProperty.call(cur.files, part)) {
      return null;
    }
    cur = cur.files[part];
  }
  return cur;
}

function readEntryBuffer(asarPath, parsed, relPath) {
  const entry = getEntry(parsed.header, relPath);
  if (!entry || entry.files || entry.unpacked || entry.offset === undefined) {
    return null;
  }
  const buf = Buffer.alloc(entry.size);
  const fd = fs.openSync(asarPath, 'r');
  try {
    const n = fs.readSync(fd, buf, 0, entry.size, parsed.dataStart + Number(entry.offset));
    if (n !== entry.size) {
      throw new Error('读取 ASAR 内部文件不完整: ' + relPath);
    }
  } finally {
    fs.closeSync(fd);
  }
  return buf;
}

function computeIntegrity(buf) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(hash);
  } else {
    for (let off = 0; off < buf.length; off += BLOCK_SIZE) {
      const end = Math.min(buf.length, off + BLOCK_SIZE);
      blocks.push(crypto.createHash('sha256').update(buf.subarray(off, end)).digest('hex'));
    }
  }
  return { algorithm: 'SHA256', hash, blockSize: BLOCK_SIZE, blocks };
}

function getAsarAppVersion(asarPath, parsed) {
  try {
    const pkgBuf = readEntryBuffer(asarPath, parsed, 'package.json');
    if (!pkgBuf) return null;
    return JSON.parse(pkgBuf.toString('utf8')).version || null;
  } catch {
    return null;
  }
}

function removeBlock(text, beginMarker, endMarker) {
  const bIdx = text.indexOf(beginMarker);
  if (bIdx === -1) return text;
  const eIdx = text.indexOf(endMarker, bIdx);
  if (eIdx === -1) return text;

  let start = bIdx;
  if (start >= 4 && text.slice(start - 4, start) === '\r\n\r\n') start -= 4;
  else if (start >= 2 && text.slice(start - 2, start) === '\n\n') start -= 2;
  else if (start >= 2 && text.slice(start - 2, start) === '\r\n') start -= 2;
  else if (start >= 1 && text[start - 1] === '\n') start -= 1;

  const end = eIdx + endMarker.length;
  const before = text.slice(0, start);
  const after = text.slice(end);

  if (before.length && after.length && !before.endsWith('\n') && !after.startsWith('\r') && !after.startsWith('\n')) {
    return before + '\r\n' + after;
  }
  if (before.endsWith('\n') && after.startsWith('\r\n') && (after === '\r\n' || !after.startsWith('\r\n\r\n'))) {
    return before + after.slice(2);
  }
  if (before.endsWith('\n') && after.startsWith('\n') && (after === '\n' || !after.startsWith('\n\n'))) {
    return before + after.slice(1);
  }
  return before + after;
}

function upsertBlock(sourceText, beginMarker, endMarker, bodyText, insertBeforeMarker) {
  const clean = removeBlock(sourceText, beginMarker, endMarker);
  const block = `${beginMarker}\r\n${bodyText.trimEnd()}\r\n${endMarker}`;

  if (insertBeforeMarker) {
    const markerIdx = clean.indexOf(insertBeforeMarker);
    if (markerIdx !== -1) {
      let sepStart = markerIdx;
      if (markerIdx >= 4 && clean.slice(markerIdx - 4, markerIdx) === '\r\n\r\n') {
        sepStart = markerIdx - 4;
      } else if (markerIdx >= 2 && clean.slice(markerIdx - 2, markerIdx) === '\n\n') {
        sepStart = markerIdx - 2;
      } else if (markerIdx >= 2 && clean.slice(markerIdx - 2, markerIdx) === '\r\n') {
        sepStart = markerIdx - 2;
      }
      const prefix = clean.slice(0, sepStart);
      const suffix = clean.slice(markerIdx);
      return `${prefix}\r\n\r\n${block}\r\n\r\n${suffix}`;
    }
  }

  return `${clean}\r\n\r\n${block}\r\n`;
}

function collectPackedEntries(node, prefix, out) {
  if (!node) return;
  if (node.files) {
    for (const [k, v] of Object.entries(node.files)) {
      collectPackedEntries(v, prefix ? prefix + '/' + k : k, out);
    }
  } else if (!node.unpacked && node.offset !== undefined) {
    out.push({ path: prefix, node, oldOffset: Number(node.offset), oldSize: node.size });
  }
}

function repackAsarMulti(srcAsarPath, parsed, replacements, outPath) {
  const newHeader = JSON.parse(JSON.stringify(parsed.header));
  const packed = [];
  collectPackedEntries(newHeader, '', packed);
  packed.sort((a, b) => a.oldOffset - b.oldOffset);

  const matched = new Set();
  let cursor = 0;
  for (const item of packed) {
    if (Object.prototype.hasOwnProperty.call(replacements, item.path)) {
      const newBuf = replacements[item.path];
      matched.add(item.path);
      item.node.size = newBuf.length;
      item.node.offset = String(cursor);
      item.node.integrity = computeIntegrity(newBuf);
      cursor += newBuf.length;
    } else {
      item.node.offset = String(cursor);
      cursor += item.oldSize;
    }
  }

  for (const reqPath of Object.keys(replacements)) {
    if (!matched.has(reqPath)) {
      throw new Error('ASAR 中未找到目标文件: ' + reqPath);
    }
  }

  const jsonBuf = Buffer.from(JSON.stringify(newHeader), 'utf8');
  const padLen = (4 - (jsonBuf.length % 4)) % 4;
  const alignedLen = jsonBuf.length + padLen;
  const hdrBuf = Buffer.alloc(16);
  hdrBuf.writeUInt32LE(4, 0);
  hdrBuf.writeUInt32LE(alignedLen + 8, 4);
  hdrBuf.writeUInt32LE(alignedLen + 4, 8);
  hdrBuf.writeUInt32LE(jsonBuf.length, 12);
  const padBuf = Buffer.alloc(padLen, 0);

  const srcFd = fs.openSync(srcAsarPath, 'r');
  const dstFd = fs.openSync(outPath, 'w');
  try {
    fs.writeSync(dstFd, hdrBuf);
    fs.writeSync(dstFd, jsonBuf);
    if (padLen > 0) fs.writeSync(dstFd, padBuf);

    const copyBuf = Buffer.allocUnsafe(1048576);
    for (const item of packed) {
      if (Object.prototype.hasOwnProperty.call(replacements, item.path)) {
        fs.writeSync(dstFd, replacements[item.path]);
      } else {
        let remaining = item.oldSize;
        let readPos = parsed.dataStart + item.oldOffset;
        while (remaining > 0) {
          const chunk = Math.min(remaining, copyBuf.length);
          const n = fs.readSync(srcFd, copyBuf, 0, chunk, readPos);
          if (n !== chunk) throw new Error('复制 ASAR 文件失败: ' + item.path);
          fs.writeSync(dstFd, copyBuf, 0, n);
          readPos += n;
          remaining -= n;
        }
      }
    }
  } finally {
    fs.closeSync(srcFd);
    fs.closeSync(dstFd);
  }
  return { expectedTotalSize: 16 + alignedLen + cursor, packedCount: packed.length };
}

function verifyAsarArchive(asarPath, expectPatched) {
  const parsed = readAsar(asarPath);
  const packed = [];
  collectPackedEntries(parsed.header, '', packed);
  packed.sort((a, b) => a.oldOffset - b.oldOffset);

  let cursor = 0;
  for (const item of packed) {
    if (item.oldOffset !== cursor) {
      throw new Error(`ASAR 偏移连续性校验失败 (${item.path}: expected ${cursor}, got ${item.oldOffset})`);
    }
    cursor += item.oldSize;
  }

  const stat = fs.statSync(asarPath);
  if (stat.size !== parsed.dataStart + cursor) {
    throw new Error(`ASAR 文件总长度校验失败 (expected ${parsed.dataStart + cursor}, got ${stat.size})`);
  }

  let hasMain = false;
  let hasPreload = false;
  let memePreserved = false;
  let convStatsPreserved = false;

  for (const checkPath of ['package.json', MAIN_REL, PRELOAD_REL]) {
    const entry = getEntry(parsed.header, checkPath);
    if (!entry) continue;
    const buf = readEntryBuffer(asarPath, parsed, checkPath);
    if (entry.integrity && entry.integrity.hash) {
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      if (actual !== entry.integrity.hash) {
        throw new Error(`ASAR SHA-256 校验失败: ${checkPath}`);
      }
    }
    const txt = buf.toString('utf8');
    if (checkPath === MAIN_REL) {
      hasMain = txt.includes(MAIN_BEGIN) && txt.includes(MAIN_END);
      if (expectPatched !== null && Boolean(expectPatched) !== hasMain) {
        throw new Error(`dist/main.js 注入状态校验失败 (expected=${expectPatched}, actual=${hasMain})`);
      }
    } else if (checkPath === PRELOAD_REL) {
      hasPreload = txt.includes(PRELOAD_BEGIN) && txt.includes(PRELOAD_END);
      memePreserved = txt.includes(MEME_MARKER);
      convStatsPreserved = txt.includes(CONV_STATS_MARKER);
      if (expectPatched !== null && Boolean(expectPatched) !== hasPreload) {
        throw new Error(`dist/preload.js 注入状态校验失败 (expected=${expectPatched}, actual=${hasPreload})`);
      }
    }
  }

  return {
    packedCount: packed.length,
    totalBytes: stat.size,
    version: getAsarAppVersion(asarPath, parsed) || 'unknown',
    patched: hasMain && hasPreload,
    memePreserved,
    convStatsPreserved,
  };
}

function atomicReplace(tmpPath, targetPath) {
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
      throw new Error(`无法替换 ${targetPath} (${err.code})，可能被正在运行的 Antigravity 或安全软件占用。请先完全退出 Antigravity 后重试。`);
    }
    throw err;
  }
}

function runPatch(asarPath, backupPath, mainIpcPath, preloadUiPath) {
  const currentParsed = readAsar(asarPath);
  const currentMainBuf = readEntryBuffer(asarPath, currentParsed, MAIN_REL);
  const currentPreloadBuf = readEntryBuffer(asarPath, currentParsed, PRELOAD_REL);
  if (!currentMainBuf || !currentPreloadBuf) {
    throw new Error('app.asar 中缺少 dist/main.js 或 dist/preload.js');
  }

  const currentMainText = currentMainBuf.toString('utf8');
  const currentPreloadText = currentPreloadBuf.toString('utf8');
  const currentVer = getAsarAppVersion(asarPath, currentParsed);

  const mainIpcText = fs.readFileSync(mainIpcPath, 'utf8');
  const preloadUiText = fs.readFileSync(preloadUiPath, 'utf8');

  const hasSibling =
    currentMainText.includes(SIBLING_MARKER) ||
    currentPreloadText.includes(SIBLING_MARKER) ||
    currentPreloadText.includes(MEME_MARKER);

  let backupAction = '保留已有备份/跳过覆盖';
  if (!hasSibling && backupPath) {
    fs.copyFileSync(asarPath, backupPath);
    backupAction = '已创建/刷新原版备份';
  } else if (hasSibling) {
    backupAction = '检测到其他插件补丁，保留共存并跳过整包覆盖备份';
  }

  const nextMainText = upsertBlock(currentMainText, MAIN_BEGIN, MAIN_END, mainIpcText, null);
  const nextPreloadText = upsertBlock(currentPreloadText, PRELOAD_BEGIN, PRELOAD_END, preloadUiText, MEME_MARKER);

  const nextMainBuf = Buffer.from(nextMainText, 'utf8');
  const nextPreloadBuf = Buffer.from(nextPreloadText, 'utf8');

  const tmpPath = asarPath + '.agycotzh_tmp.' + process.pid;
  repackAsarMulti(asarPath, currentParsed, {
    [MAIN_REL]: nextMainBuf,
    [PRELOAD_REL]: nextPreloadBuf,
  }, tmpPath);

  const verified = verifyAsarArchive(tmpPath, true);
  atomicReplace(tmpPath, asarPath);

  console.log(JSON.stringify({
    action: 'patch',
    version: currentVer || 'unknown',
    backupAction,
    memePreserved: verified.memePreserved,
    convStatsPreserved: verified.convStatsPreserved,
    mainBytes: { before: currentMainBuf.length, after: nextMainBuf.length },
    preloadBytes: { before: currentPreloadBuf.length, after: nextPreloadBuf.length },
    packedCount: verified.packedCount,
    asarTotalBytes: verified.totalBytes,
  }));
}

function runUnpatch(asarPath) {
  const currentParsed = readAsar(asarPath);
  const currentMainBuf = readEntryBuffer(asarPath, currentParsed, MAIN_REL);
  const currentPreloadBuf = readEntryBuffer(asarPath, currentParsed, PRELOAD_REL);
  if (!currentMainBuf || !currentPreloadBuf) {
    throw new Error('app.asar 中缺少 dist/main.js 或 dist/preload.js');
  }

  const currentMainText = currentMainBuf.toString('utf8');
  const currentPreloadText = currentPreloadBuf.toString('utf8');
  const currentVer = getAsarAppVersion(asarPath, currentParsed);

  const hasCotMain = currentMainText.includes(MAIN_BEGIN);
  const hasCotPreload = currentPreloadText.includes(PRELOAD_BEGIN);
  if (!hasCotMain && !hasCotPreload) {
    console.log(JSON.stringify({
      action: 'unpatch',
      status: 'already_clean',
      version: currentVer || 'unknown',
      memePreserved: currentPreloadText.includes(MEME_MARKER),
      convStatsPreserved: currentPreloadText.includes(CONV_STATS_MARKER),
    }));
    return;
  }

  const cleanMainText = removeBlock(currentMainText, MAIN_BEGIN, MAIN_END);
  const cleanPreloadText = removeBlock(currentPreloadText, PRELOAD_BEGIN, PRELOAD_END);

  const tmpPath = asarPath + '.agycotzh_tmp.' + process.pid;
  repackAsarMulti(asarPath, currentParsed, {
    [MAIN_REL]: Buffer.from(cleanMainText, 'utf8'),
    [PRELOAD_REL]: Buffer.from(cleanPreloadText, 'utf8'),
  }, tmpPath);

  const verified = verifyAsarArchive(tmpPath, false);
  atomicReplace(tmpPath, asarPath);

  console.log(JSON.stringify({
    action: 'unpatch',
    status: 'surgical_removed',
    version: currentVer || 'unknown',
    memePreserved: verified.memePreserved,
    convStatsPreserved: verified.convStatsPreserved,
  }));
}

function main() {
  const mode = process.env.AGYCOT_MODE || process.argv[2];
  const asarPath = process.env.AGYCOT_ASAR || process.argv[3];
  const backupPath = process.env.AGYCOT_BACKUP || process.argv[4];
  const mainIpcPath = process.env.AGYCOT_MAIN_IPC || process.argv[5];
  const preloadUiPath = process.env.AGYCOT_PRELOAD_UI || process.argv[6];

  if (mode === 'patch') {
    runPatch(asarPath, backupPath, mainIpcPath, preloadUiPath);
  } else if (mode === 'unpatch') {
    runUnpatch(asarPath);
  } else if (mode === 'verify') {
    const expect = process.env.AGYCOT_EXPECT === '1' ? true : process.env.AGYCOT_EXPECT === '0' ? false : null;
    console.log(JSON.stringify(verifyAsarArchive(asarPath, expect)));
  } else {
    throw new Error('未知操作模式: ' + mode);
  }
}

try {
  main();
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
}
