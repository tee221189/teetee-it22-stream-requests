import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const tailSize = 64 * 1024;
// VirtualDJ prefixes the tracklist entry with a local time and a colon.
const entryPattern = /^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*:\s*(.+?)\s*$/u;
const watchedFrom = Date.now();
let cached;

function historyPaths() {
  if (process.env.VIRTUALDJ_TRACKLIST) return [resolve(process.env.VIRTUALDJ_TRACKLIST)];
  const roots = [
    process.env.LOCALAPPDATA,
    join(homedir(), 'Documents'),
    process.env.OneDrive && join(process.env.OneDrive, 'Documents'),
  ];
  return [...new Set(roots.filter(Boolean).map(root => join(root, 'VirtualDJ', 'History', 'tracklist.txt')))];
}

async function readRecentText(path) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(2);
    await file.read(header, 0, header.length, 0);
    const encoding = header[0] === 0xff && header[1] === 0xfe ? 'utf-16le'
      : header[0] === 0xfe && header[1] === 0xff ? 'utf-16be' : 'utf-8';
    const alignment = encoding === 'utf-8' ? 1 : 2;
    const offset = Math.ceil(Math.max(0, size - tailSize) / alignment) * alignment;
    const bytes = Buffer.alloc(size - offset);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
    const lines = new TextDecoder(encoding).decode(bytes.subarray(0, bytesRead)).split(/\r?\n/u);
    if (offset) lines.shift();
    return lines;
  } finally {
    await file.close();
  }
}

function parseHistory(lines) {
  const history = [];
  for (const line of lines.reverse()) {
    const match = entryPattern.exec(line);
    if (!match) continue;
    const [, time, entry] = match;
    const separator = entry.indexOf(' - ');
    const artist = separator === -1 ? '' : entry.slice(0, separator).trim();
    const title = separator === -1 ? entry : entry.slice(separator + 3).trim();
    if (title) history.push({ title: title.slice(0, 200), artist: artist.slice(0, 120), time });
    if (history.length >= 30) break;
  }
  return history;
}

export async function readVirtualDjHistory() {
  let latest;
  let inaccessible = false;
  for (const path of historyPaths()) {
    try {
      const info = await stat(path);
      if (info.isFile() && (!latest || info.mtimeMs > latest.modifiedAt)) {
        latest = { path, modifiedAt: info.mtimeMs, size: info.size, file: info.ino, changedAt: info.ctimeMs };
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') inaccessible = true;
    }
  }
  if (!latest) {
    cached = undefined;
    return { status: inaccessible ? 'unreadable' : 'missing', track: null, history: [] };
  }
  const version = JSON.stringify(latest);
  try {
    if (cached?.version === version) return cached.result;
    const history = parseHistory(await readRecentText(latest.path));
    const track = latest.modifiedAt >= watchedFrom ? history[0] ?? null : null;
    const result = { status: track ? 'ready' : 'waiting', track, history, updatedAt: latest.modifiedAt };
    cached = { version, result };
    return result;
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'missing' : 'unreadable', track: null, history: [] };
  }
}
