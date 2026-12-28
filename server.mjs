import http from 'node:http';
import { createReadStream } from 'node:fs';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVirtualDjHistory } from './virtualDjHistory.mjs';
import {
  checkYtDlp,
  cleanupUnusedCache,
  downloadYouTubeAudio,
  findCachedAudio,
  isDownloadingVideo,
  isValidCookiesBrowser,
  isValidVideoId,
  normalizeYouTubeRequestTrack,
  parseYouTubeUrl,
  searchYouTube,
} from './youtube.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const pageFile = join(dist, 'index.html');
if (!existsSync(pageFile)) {
  console.error('กรุณารัน npm ci และ npm run build ก่อนเปิดเซิร์ฟเวอร์');
  process.exit(1);
}
const dataDirectory = resolve(process.env.DATA_DIR || join(root, '.stream-data'));
const cacheDirectory = join(dataDirectory, 'yt-cache');
const musicDirectory = resolve(process.env.MUSIC_DIR || join(root, 'music'));
const port = Number(process.env.PORT || 8787);
const requestPort = process.env.REQUEST_PORT ? Number(process.env.REQUEST_PORT) : null;
const requestHost = process.env.REQUEST_HOST || '127.0.0.1';
const types = new Map([
  ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'], ['.ogg', 'audio/ogg'],
  ['.opus', 'audio/ogg'], ['.m4a', 'audio/mp4'], ['.aac', 'audio/aac'],
  ['.flac', 'audio/flac'], ['.webm', 'audio/webm'],
]);
const pages = new Set(['/', '/admin', '/obs']);
const assetTypes = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.png', 'image/png'],
]);

mkdirSync(dataDirectory, { recursive: true });
function load(name, fallback) {
  try {
    return JSON.parse(readFileSync(join(dataDirectory, name), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fallback;
  }
}
function save(name, value) {
  const target = join(dataDirectory, name);
  writeFileSync(target + '.tmp', JSON.stringify(value, null, 2));
  renameSync(target + '.tmp', target);
}
const keys = load('keys.json', {
  admin: randomBytes(24).toString('hex'),
  obs: randomBytes(24).toString('hex'),
});
save('keys.json', keys);
const defaultState = {
  accepting: true,
  paused: false,
  volume: 65,
  maxDurationSeconds: 300,
  playbackMode: 'ytdlp',
  cookiesBrowser: '',
  bannedTracks: [],
  bannedRequesters: [],
  current: null,
  pending: [],
};
let state = normalizeState(load('queue.json', defaultState));

function normalizeState(raw) {
  const maxDurationSeconds = Number.isInteger(raw?.maxDurationSeconds)
    && raw.maxDurationSeconds >= 60 && raw.maxDurationSeconds <= 1800
    ? raw.maxDurationSeconds : 300;
  const playbackMode = raw?.playbackMode === 'iframe' ? 'iframe' : 'ytdlp';
  const cookiesBrowser = isValidCookiesBrowser(raw?.cookiesBrowser) ? raw.cookiesBrowser : '';
  const bannedTracks = Array.isArray(raw?.bannedTracks)
    ? raw.bannedTracks.filter(entry => entry && isValidVideoId(entry.videoId))
    : [];
  const bannedRequesters = Array.isArray(raw?.bannedRequesters)
    ? [...new Set(raw.bannedRequesters.filter(name => typeof name === 'string' && name.trim()).map(n => n.trim().toLocaleLowerCase('th')))]
    : [];
  return {
    accepting: raw?.accepting !== false,
    paused: Boolean(raw?.paused),
    volume: Number.isInteger(raw?.volume) && raw.volume >= 0 && raw.volume <= 100 ? raw.volume : 65,
    maxDurationSeconds,
    playbackMode,
    cookiesBrowser,
    bannedTracks,
    bannedRequesters,
    current: raw?.current ?? null,
    pending: Array.isArray(raw?.pending) ? raw.pending : [],
  };
}

function scanMusic() {
  const base = realpathSync(musicDirectory);
  const tracks = new Map();
  for (const file of readdirSync(base, { recursive: true, withFileTypes: true })) {
    const type = types.get(extname(file.name).toLowerCase());
    if (!file.isFile() || !type) continue;
    const path = join(file.parentPath, file.name);
    const id = createHash('sha256').update(relative(base, path)).digest('hex').slice(0, 24);
    const label = file.name.slice(0, -extname(file.name).length);
    const split = label.indexOf(' - ');
    const [title, artist] = split < 0 ? [label, ''] : [label.slice(split + 3), label.slice(0, split)];
    tracks.set(id, { id, title, artist, path, type });
  }
  return tracks;
}
if (!process.env.MUSIC_DIR) mkdirSync(musicDirectory, { recursive: true });
mkdirSync(cacheDirectory, { recursive: true });
let library = scanMusic();
let ytDlpStatus = { available: false, error: 'กำลังตรวจสอบ yt-dlp' };
void checkYtDlp().then(status => {
  ytDlpStatus = status;
  console.log(status.available ? `yt-dlp: ${status.version}` : `yt-dlp: ${status.error}`);
});

function advance(next) {
  do {
    next.current = next.pending.shift() ?? null;
  } while (next.current?.audioStatus === 'error');
}
function saveState(next, syncDownloads = true) {
  save('queue.json', next);
  state = next;
  if (syncDownloads) scheduleYouTubeSync();
}
function publicTrack(track) {
  if (track.source === 'youtube') {
    const { id, videoId, url, title, artist, duration } = track;
    return { id, source: 'youtube', videoId, url, title, artist, duration: duration ?? null };
  }
  const { id, title, artist } = track;
  return { id, source: 'local', title, artist };
}
function isValidQueueItem(item, tracks) {
  if (!item?.track) return false;
  if (item.track.source === 'youtube') return isValidVideoId(item.track.videoId);
  return tracks.has(item.track.id);
}
function needsYtDlpDownload(item, mode = state.playbackMode) {
  return item?.track?.source === 'youtube' && (mode === 'ytdlp' || Boolean(item.fallbackYtdlp));
}
function refreshQueueItem(item, tracks, mode = state.playbackMode) {
  if (item.track.source === 'youtube') {
    item.track = publicTrack(item.track);
    if (!needsYtDlpDownload(item, mode)) {
      item.audioStatus = 'ready';
      delete item.audioError;
      return;
    }
    const cached = findCachedAudio(cacheDirectory, item.track.videoId, types);
    item.audioStatus = cached ? 'ready' : 'preparing';
    delete item.audioError;
    return;
  }
  item.track = publicTrack(tracks.get(item.track.id));
  item.audioStatus = 'ready';
}
function reconcile(next, tracks) {
  const bannedIds = new Set(next.bannedTracks.map(entry => entry.videoId));
  const bannedNames = new Set(next.bannedRequesters);
  next.pending = next.pending.filter(item => {
    if (!isValidQueueItem(item, tracks)) return false;
    if (item.track.source === 'youtube' && bannedIds.has(item.track.videoId)) return false;
    if (bannedNames.has((item.name || '').trim().toLocaleLowerCase('th'))) return false;
    return true;
  });
  const currentBanned = next.current && (
    (next.current.track?.source === 'youtube' && bannedIds.has(next.current.track.videoId))
    || bannedNames.has((next.current.name || '').trim().toLocaleLowerCase('th'))
  );
  if (!isValidQueueItem(next.current, tracks) || currentBanned) advance(next);
  for (const item of [next.current, ...next.pending].filter(Boolean)) {
    refreshQueueItem(item, tracks, next.playbackMode);
  }
}
let syncScheduled = false;
function scheduleYouTubeSync() {
  if (syncScheduled) return;
  syncScheduled = true;
  queueMicrotask(() => {
    syncScheduled = false;
    syncYouTubeQueue();
  });
}
function syncYouTubeQueue() {
  const items = [state.current, ...state.pending].filter(Boolean);
  const activeVideoIds = new Set(
    items.filter(item => needsYtDlpDownload(item, state.playbackMode)).map(item => item.track.videoId),
  );
  cleanupUnusedCache(cacheDirectory, activeVideoIds);

  const candidates = [state.current, state.pending[0]].filter(Boolean);
  for (const item of candidates) {
    if (!needsYtDlpDownload(item, state.playbackMode) || item.audioStatus === 'ready' || item.audioStatus === 'error') continue;
    const { videoId } = item.track;
    if (findCachedAudio(cacheDirectory, videoId, types)) {
      const next = structuredClone(state);
      let changed = false;
      for (const entry of [next.current, ...next.pending].filter(Boolean)) {
        if (entry.track.source === 'youtube' && entry.track.videoId === videoId && entry.audioStatus !== 'ready') {
          entry.audioStatus = 'ready';
          delete entry.audioError;
          changed = true;
        }
      }
      if (changed) saveState(next, false);
      continue;
    }
    if (isDownloadingVideo(videoId)) continue;
    void downloadYouTubeAudio(videoId, cacheDirectory, types, state.cookiesBrowser)
      .then(() => {
        const next = structuredClone(state);
        let changed = false;
        for (const entry of [next.current, ...next.pending].filter(Boolean)) {
          if (entry.track.source === 'youtube' && entry.track.videoId === videoId && entry.audioStatus !== 'ready') {
            entry.audioStatus = 'ready';
            delete entry.audioError;
            changed = true;
          }
        }
        if (changed) saveState(next);
      })
      .catch(error => {
        console.error('[yt-dlp]', videoId, error.message);
        const next = structuredClone(state);
        let changed = false;
        if (next.current?.track?.source === 'youtube' && next.current.track.videoId === videoId) {
          if (error.status === 404) {
            advance(next);
          } else {
            next.current.audioStatus = 'error';
            next.current.audioError = error.message;
          }
          changed = true;
        }
        for (const entry of next.pending) {
          if (entry.track.source === 'youtube' && entry.track.videoId === videoId) {
            entry.audioStatus = 'error';
            entry.audioError = error.message;
            changed = true;
          }
        }
        if (changed) saveState(next);
      });
  }
}
const initial = structuredClone(state);
reconcile(initial, library);
saveState(initial);

function authorized(candidate, role) {
  const received = Buffer.from(candidate || '');
  const expected = Buffer.from(keys[role]);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
function hasRole(request, role) {
  return authorized(request.headers.authorization?.replace(/^Bearer /, ''), role);
}
function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
async function readBody(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'ต้องส่งข้อมูลแบบ JSON');
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes <= 4096) chunks.push(chunk);
  }
  if (bytes > 4096) fail(413, 'ข้อมูลใหญ่เกินกำหนด');
  let body;
  try { body = JSON.parse(Buffer.concat(chunks)); } catch { fail(400, 'ข้อมูล JSON ไม่ถูกต้อง'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'ข้อมูลไม่ถูกต้อง');
  return body;
}

const cooldowns = new Map();
const searchCooldowns = new Map();
const searchCache = new Map();

function clientIp(request) {
  const address = request.socket.remoteAddress;
  const forwarded = request.headers['x-forwarded-for'];
  return process.env.TRUST_REQUEST_PROXY === '1' && request.socket.localPort === requestPort
    && (address === '127.0.0.1' || address === '::1') && typeof forwarded === 'string'
    ? forwarded.split(',').at(-1).trim() || address : address;
}

function purgeExpired(map, now) {
  for (const [key, expires] of map) {
    if (expires <= now) map.delete(key);
  }
}

async function handleYouTubeSearch(request, url) {
  const query = (url.searchParams.get('q') || '').trim();
  if (!query) fail(400, 'กรุณาใส่ชื่อเพลง ศิลปิน หรือลิงก์ YouTube');
  const maxDurationSeconds = state.maxDurationSeconds;
  const parsedUrl = parseYouTubeUrl(query);
  const bannedIds = new Set(state.bannedTracks.map(entry => entry.videoId));
  if (parsedUrl && bannedIds.has(parsedUrl.videoId)) {
    fail(403, 'เพลงนี้ถูกแบนจากการขอเพลง');
  }

  const cacheKey = `${maxDurationSeconds}:${state.cookiesBrowser}:${query.toLocaleLowerCase('th')}`;
  const now = Date.now();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expires > now) {
    return cached.results.map(item => ({ ...item, banned: bannedIds.has(item.videoId) }));
  }

  const ip = clientIp(request);
  purgeExpired(searchCooldowns, now);
  if (searchCooldowns.has(ip)) fail(429, 'รอสักครู่ก่อนค้นหา YouTube อีกครั้ง');
  searchCooldowns.set(ip, now + 1500);

  const results = await searchYouTube(query, { maxDurationSeconds, cookiesBrowser: state.cookiesBrowser });
  if (searchCache.size >= 50) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, { results, expires: Date.now() + 30_000 });
  return results.map(item => ({ ...item, banned: bannedIds.has(item.videoId) }));
}

function publicQueueSnapshot(viewerOnly) {
  if (!viewerOnly) return { ...state, adminAvailable: true };
  const { bannedTracks, bannedRequesters: _, cookiesBrowser: __, ...rest } = state;
  return {
    ...rest,
    bannedVideoIds: bannedTracks.map(entry => entry.videoId),
    adminAvailable: false,
  };
}

function enqueue(request, body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!state.accepting) fail(409, 'ตอนนี้ปิดรับคำขอเพลง');
  if (!name || [...name].length > 32 || /[\u0000-\u001f\u007f]/u.test(name)) {
    fail(400, 'กรุณาเลือกเพลงและใส่ชื่อผู้ขอ 1–32 ตัวอักษร');
  }
  if (state.bannedRequesters.includes(name.toLocaleLowerCase('th'))) {
    fail(403, 'ชื่อผู้ขอนี้ถูกระงับสิทธิ์การขอเพลง');
  }

  let track = null;
  let audioStatus = 'ready';
  if (body.youtube) {
    if (state.playbackMode === 'ytdlp' && !ytDlpStatus.available) {
      fail(503, ytDlpStatus.error || 'ระบบ YouTube ยังไม่พร้อมใช้งาน');
    }
    track = normalizeYouTubeRequestTrack(body.youtube, state.maxDurationSeconds);
    if (!track) {
      fail(400, `ข้อมูลเพลงไม่ถูกต้อง หรือยาวเกินกำหนด (${Math.floor(state.maxDurationSeconds / 60)} นาที)`);
    }
    if (state.bannedTracks.some(entry => entry.videoId === track.videoId)) {
      fail(403, 'เพลงนี้ถูกแบนจากการขอเพลง');
    }
    if (state.playbackMode === 'ytdlp') {
      const cached = findCachedAudio(cacheDirectory, track.videoId, types);
      audioStatus = cached ? 'ready' : 'preparing';
    }
  } else {
    const localTrack = library.get(body.id);
    if (!localTrack) fail(400, 'กรุณาเลือกเพลงและใส่ชื่อผู้ขอ 1–32 ตัวอักษร');
    track = publicTrack(localTrack);
  }

  if (state.pending.length >= 30) fail(409, 'คิวเต็มแล้ว ลองอีกครั้งภายหลัง');
  if ([state.current, ...state.pending].some(item => item?.track.id === track.id)) fail(409, 'เพลงนี้อยู่ในคิวแล้ว');
  const ip = clientIp(request);
  const now = Date.now();
  purgeExpired(cooldowns, now);
  if (cooldowns.has(ip)) fail(429, 'รอ 10 วินาทีก่อนขอเพลงถัดไป');
  const next = structuredClone(state);
  next.pending.push({ id: randomUUID(), track, name, audioStatus });
  if (!next.current) advance(next);
  saveState(next);
  cooldowns.set(ip, now + 10_000);
}
function adminAction(body) {
  const next = structuredClone(state);
  let tracks = library;
  switch (body.action) {
    case 'pause': next.paused = true; break;
    case 'resume': next.paused = false; break;
    case 'skip':
      if (!next.current || next.current.id !== body.id) fail(409, 'เพลงเปลี่ยนแล้ว กรุณาลองอีกครั้ง');
      advance(next);
      break;
    case 'remove': next.pending = next.pending.filter(item => item.id !== body.id); break;
    case 'toggle': next.accepting = !next.accepting; break;
    case 'volume':
      if (!Number.isInteger(body.value) || body.value < 0 || body.value > 100) fail(400, 'ระดับเสียงต้องอยู่ระหว่าง 0 ถึง 100');
      next.volume = body.value;
      break;
    case 'rules': {
      if (body.maxDurationSeconds !== undefined) {
        if (!Number.isInteger(body.maxDurationSeconds) || body.maxDurationSeconds < 60 || body.maxDurationSeconds > 1800) {
          fail(400, 'ความยาวเพลงสูงสุดต้องอยู่ระหว่าง 1 ถึง 30 นาที');
        }
        next.maxDurationSeconds = body.maxDurationSeconds;
      }
      if (body.playbackMode !== undefined) {
        if (body.playbackMode !== 'iframe' && body.playbackMode !== 'ytdlp') {
          fail(400, 'โหมดเล่นเพลงไม่ถูกต้อง');
        }
        if (body.playbackMode === 'ytdlp' && !ytDlpStatus.available) {
          fail(503, ytDlpStatus.error || 'ไม่พบ yt-dlp สำหรับโหมดดึงเสียงเข้า OBS');
        }
        next.playbackMode = body.playbackMode;
      }
      if (body.cookiesBrowser !== undefined) {
        if (!isValidCookiesBrowser(body.cookiesBrowser)) {
          fail(400, 'เบราว์เซอร์สำหรับ Cookies ไม่ถูกต้อง');
        }
        next.cookiesBrowser = body.cookiesBrowser;
      }
      reconcile(next, tracks);
      break;
    }
    case 'fallbackAudio': {
      if (!next.current || next.current.id !== body.id || next.current.track?.source !== 'youtube') {
        fail(409, 'เพลงเปลี่ยนแล้ว กรุณาลองอีกครั้ง');
      }
      if (!ytDlpStatus.available) {
        fail(503, ytDlpStatus.error || 'ไม่พบ yt-dlp สำหรับดึงเสียงสำรอง');
      }
      next.current.fallbackYtdlp = true;
      refreshQueueItem(next.current, tracks, next.playbackMode);
      break;
    }
    case 'retryAudio': {
      for (const item of [next.current, ...next.pending].filter(Boolean)) {
        if ((!body.id || item.id === body.id) && item.track?.source === 'youtube') {
          refreshQueueItem(item, tracks, next.playbackMode);
        }
      }
      break;
    }
    case 'banTrack': {
      const targetItem = [next.current, ...next.pending].find(item => item && (item.id === body.id || item.track?.videoId === body.videoId));
      const videoId = targetItem?.track?.videoId || body.videoId;
      if (!isValidVideoId(videoId)) fail(400, 'ไม่พบรหัสวิดีโอที่จะแบน');
      if (!next.bannedTracks.some(entry => entry.videoId === videoId)) {
        next.bannedTracks.push({
          videoId,
          title: String(targetItem?.track?.title || body.title || videoId).slice(0, 200),
          artist: String(targetItem?.track?.artist || body.artist || '').slice(0, 120),
        });
      }
      reconcile(next, tracks);
      break;
    }
    case 'unbanTrack':
      if (!isValidVideoId(body.videoId)) fail(400, 'รหัสวิดีโอไม่ถูกต้อง');
      next.bannedTracks = next.bannedTracks.filter(entry => entry.videoId !== body.videoId);
      break;
    case 'banRequester': {
      const name = typeof body.name === 'string' ? body.name.trim().toLocaleLowerCase('th') : '';
      if (!name) fail(400, 'กรุณาระบุชื่อผู้ขอที่จะแบน');
      if (!next.bannedRequesters.includes(name)) next.bannedRequesters.push(name);
      reconcile(next, tracks);
      break;
    }
    case 'unbanRequester': {
      const name = typeof body.name === 'string' ? body.name.trim().toLocaleLowerCase('th') : '';
      next.bannedRequesters = next.bannedRequesters.filter(entry => entry !== name);
      break;
    }
    case 'scan':
      try { tracks = scanMusic(); } catch { fail(400, 'อ่านโฟลเดอร์เพลงไม่ได้'); }
      reconcile(next, tracks);
      break;
    default: fail(400, 'ไม่พบคำสั่ง');
  }
  saveState(next);
  library = tracks;
}

async function serveAudio(request, response, url) {
  if (!authorized(url.searchParams.get('key'), 'obs')) fail(401, 'กุญแจ OBS ไม่ถูกต้อง');
  if (!state.current || url.pathname !== '/audio/' + state.current.id) fail(404, 'เพลงนี้ออกจากคิวแล้ว');

  let filePath;
  let contentType;
  if (state.current.track.source === 'youtube') {
    let cached = findCachedAudio(cacheDirectory, state.current.track.videoId, types);
    if (!cached && isDownloadingVideo(state.current.track.videoId)) {
      try {
        cached = await downloadYouTubeAudio(state.current.track.videoId, cacheDirectory, types, state.cookiesBrowser);
      } catch {
        fail(404, 'เตรียมไฟล์เสียง YouTube ไม่สำเร็จ');
      }
    }
    if (!cached) fail(404, 'กำลังเตรียมไฟล์เสียง YouTube');
    filePath = cached.path;
    contentType = cached.type;
  } else {
    const track = library.get(state.current.track.id);
    if (!track) fail(404, 'ไม่พบเพลง');
    try {
      if (realpathSync(track.path) !== track.path) fail(404, 'ไม่พบไฟล์เพลง');
    } catch { fail(404, 'ไม่พบไฟล์เพลง'); }
    filePath = track.path;
    contentType = track.type;
  }

  let size;
  try {
    const info = statSync(filePath);
    if (!info.isFile()) fail(404, 'ไม่พบไฟล์เพลง');
    size = info.size;
  } catch { fail(404, 'ไม่พบไฟล์เพลง'); }
  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  let start = 0;
  let end = size - 1;
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      end = match[1] && match[2] ? Math.min(end, Number(match[2])) : end;
    }
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start >= size || end < start) {
      response.writeHead(416, { 'Content-Range': 'bytes */' + size });
      return response.end();
    }
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }
  headers['Content-Length'] = end - start + 1;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === 'HEAD' || !size) return response.end();
  const stream = createReadStream(filePath, { start, end });
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

const viewerPaths = new Set(['/', '/api/library', '/api/state', '/api/request', '/api/youtube/search']);
const defaultCsp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const adminCsp = "default-src 'none'; script-src 'self' https://www.youtube.com https://s.ytimg.com; style-src 'self' 'unsafe-inline'; img-src 'self' https://i.ytimg.com; media-src 'self'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
async function handle(request, response, viewerOnly = false) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname;
    const isYouTubePage = !viewerOnly && (path === '/admin' || path === '/obs');
    response.setHeader('Referrer-Policy', isYouTubePage ? 'strict-origin-when-cross-origin' : 'no-referrer');
    response.setHeader('Content-Security-Policy', isYouTubePage ? adminCsp : defaultCsp);
    const assetType = /^\/assets\/[a-zA-Z0-9_-]+\.(js|css|png)$/.test(path) && assetTypes.get(extname(path));
    if (viewerOnly && !assetType && !viewerPaths.has(path)) fail(404, 'ไม่พบหน้านี้');
    if (['GET', 'HEAD'].includes(request.method) && (pages.has(path) || assetType)) {
      const file = assetType ? join(dist, path.slice(1)) : pageFile;
      const type = assetType || 'text/html; charset=utf-8';
      if (!existsSync(file)) fail(404, 'ไม่พบหน้านี้');
      const content = readFileSync(file);
      response.writeHead(200, { 'Content-Type': type, 'Content-Length': content.length, 'Cache-Control': 'no-cache' });
      return response.end(request.method === 'HEAD' ? undefined : content);
    }
    if (['GET', 'HEAD'].includes(request.method) && path.startsWith('/audio/')) return await serveAudio(request, response, url);
    if (request.method === 'GET' && path === '/api/state') {
      return json(response, 200, publicQueueSnapshot(viewerOnly));
    }
    if (request.method === 'GET' && path === '/api/youtube/search') {
      return json(response, 200, await handleYouTubeSearch(request, url));
    }
    if (request.method === 'GET' && path === '/api/virtualdj') {
      if (!hasRole(request, 'admin') && !hasRole(request, 'obs')) fail(401, 'กุญแจเข้าใช้งานไม่ถูกต้อง');
      return json(response, 200, await readVirtualDjHistory());
    }
    if (request.method === 'GET' && path === '/api/library') {
      const tracks = [...library.values()].map(publicTrack).sort((a, b) => a.title.localeCompare(b.title, 'th'));
      return json(response, 200, tracks);
    }
    if (request.method === 'GET' && path === '/api/admin') {
      if (!hasRole(request, 'admin')) fail(401, 'กุญแจผู้ดูแลไม่ถูกต้อง');
      if (!ytDlpStatus.available) ytDlpStatus = await checkYtDlp();
      return json(response, 200, { tracks: library.size, obsKey: keys.obs, ytDlp: ytDlpStatus });
    }
    if (request.method === 'POST' && path === '/api/request') {
      enqueue(request, await readBody(request));
      return json(response, 201, publicQueueSnapshot(viewerOnly));
    }
    if (request.method === 'POST' && path === '/api/admin') {
      if (!hasRole(request, 'admin')) fail(401, 'กุญแจผู้ดูแลไม่ถูกต้อง');
      adminAction(await readBody(request));
      return json(response, 200, state);
    }
    if (request.method === 'POST' && path === '/api/ended') {
      if (!hasRole(request, 'obs')) fail(401, 'กุญแจ OBS ไม่ถูกต้อง');
      const body = await readBody(request);
      if (state.current?.id === body.id) {
        const next = structuredClone(state);
        advance(next);
        saveState(next);
      }
      return json(response, 200, state);
    }
    fail(404, 'ไม่พบหน้านี้');
  } catch (error) {
    if (!error.status) console.error(error);
    if (!response.headersSent) json(response, error.status || 500, { error: error.status ? error.message : 'เซิร์ฟเวอร์ทำงานผิดพลาด' });
    else response.destroy();
  }
}
const server = http.createServer((request, response) => handle(request, response));
server.listen(port, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + server.address().port;
  console.log('Viewer: ' + base + '/');
  console.log('Admin:  ' + base + '/admin#' + keys.admin);
  console.log('OBS:    ' + base + '/obs#' + keys.obs);
  console.log('Music:  ' + musicDirectory + ' (' + library.size + ' tracks)');
});
if (requestPort !== null) {
  const viewer = http.createServer((request, response) => handle(request, response, true));
  viewer.listen(requestPort, requestHost, () => {
    console.log('Viewer-only listener: ' + requestHost + ':' + viewer.address().port);
  });
}
