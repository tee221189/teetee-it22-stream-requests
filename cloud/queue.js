import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { BlobPreconditionFailedError, get, put } from '@vercel/blob';

import {
  acceptingRequests, applyQueueFeatures, auditEvent, checkRequestLimit, clientIdentity, createRateLimiter,
  durationOf, finishTrack, makeBackup, normalizeFeatures, queueView, readCatalog, recordRequest,
  requesterKey, restoreSettings, voteForTrack,
} from '../streamFeatures.mjs';

const path = 'teetee/cloud-queue.json';
const responseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);
const SEARCH_RESULT_LIMIT = 8;

const defaults = () => ({
  ...normalizeFeatures(),
  accepting: true,
  paused: false,
  volume: 65,
  maxDurationSeconds: 300,
  playbackMode: 'iframe',
  bannedTracks: [],
  bannedRequesters: [],
  current: null,
  pending: [],
  tracks: [],
});
const limitApi = createRateLimiter(10_000, 90);
const limitWrites = createRateLimiter(10_000, 15);
const limitSearch = createRateLimiter(10_000, 6);

function reply(value, status = 200) {
  return Response.json(value, { status, headers: responseHeaders });
}

function problem(status, message) {
  throw Object.assign(new Error(message), { status });
}

function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, maxLength);
}

function isValidVideoId(videoId) {
  return typeof videoId === 'string' && VIDEO_ID_PATTERN.test(videoId);
}

function parseYouTubeUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let url;
  try { url = new URL(trimmed); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  let videoId = '';
  if (host === 'youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0] ?? '';
  } else if (url.pathname === '/watch') {
    videoId = url.searchParams.get('v') ?? '';
  } else {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0])) {
      videoId = parts[1];
    }
  }
  if (!isValidVideoId(videoId)) return null;
  return { videoId, canonicalUrl: `https://www.youtube.com/watch?v=${videoId}` };
}

function parseDurationText(text) {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(':').map(part => Number(part));
  if (!parts.length || parts.some(n => !Number.isInteger(n) || n < 0)) return null;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

async function fetchYouTubeOEmbed(canonicalUrl, videoId) {
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const data = await response.json();
  const title = sanitizeText(data?.title, 200);
  if (!title) return null;
  return {
    id: `yt:${videoId}`,
    source: 'youtube',
    videoId,
    url: canonicalUrl,
    title,
    artist: sanitizeText(data?.author_name || '', 120),
    duration: null,
  };
}

async function searchYouTubeCloud(rawQuery, maxDurationSeconds = 300) {
  const query = sanitizeText(rawQuery, 200);
  if (!query) problem(400, 'กรุณาใส่ชื่อเพลง ศิลปิน หรือลิงก์ YouTube');

  const parsedUrl = parseYouTubeUrl(query);
  if (parsedUrl) {
    const item = await fetchYouTubeOEmbed(parsedUrl.canonicalUrl, parsedUrl.videoId);
    if (!item) problem(404, 'ไม่พบข้อมูลวิดีโอจากลิงก์นี้');
    return [item];
  }

  const searchUrl = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query);
  const response = await fetch(searchUrl, {
    headers: {
      'Accept-Language': 'th,en;q=0.9',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) problem(502, 'ค้นหา YouTube ไม่สำเร็จ กรุณาลองวางลิงก์โดยตรงแทน');
  const html = await response.text();
  const match = html.match(/var ytInitialData = (\{.+?\});<\/script>/s);
  if (!match) problem(502, 'อ่านผลค้นหาจาก YouTube ไม่ได้ กรุณาลองวางลิงก์โดยตรงแทน');

  let data;
  try { data = JSON.parse(match[1]); } catch {
    problem(502, 'อ่านผลค้นหาจาก YouTube ไม่ได้ กรุณาลองวางลิงก์โดยตรงแทน');
  }

  const sections = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  const results = [];
  for (const section of sections) {
    const contents = section.itemSectionRenderer?.contents || [];
    for (const entry of contents) {
      const video = entry.videoRenderer;
      if (!video || !isValidVideoId(video.videoId)) continue;
      const isLive = Boolean(
        video.badges?.some(badge => badge.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW'),
      );
      if (isLive) continue;
      const duration = parseDurationText(video.lengthText?.simpleText);
      if (duration && duration > maxDurationSeconds) continue;
      const title = sanitizeText(video.title?.runs?.map(r => r.text).join('') || '', 200);
      if (!title) continue;
      results.push({
        id: `yt:${video.videoId}`,
        source: 'youtube',
        videoId: video.videoId,
        url: `https://www.youtube.com/watch?v=${video.videoId}`,
        title,
        artist: sanitizeText(video.ownerText?.runs?.map(r => r.text).join('') || '', 120),
        duration,
      });
      if (results.length >= SEARCH_RESULT_LIMIT) return results;
    }
  }
  return results;
}

function normalizeYouTubeTrack(rawTrack, maxDurationSeconds = 300) {
  if (!rawTrack || typeof rawTrack !== 'object' || Array.isArray(rawTrack)) return null;
  const videoId = isValidVideoId(rawTrack.videoId)
    ? rawTrack.videoId
    : parseYouTubeUrl(rawTrack.url)?.videoId;
  if (!videoId) return null;
  const title = sanitizeText(rawTrack.title, 200);
  if (!title) return null;
  const duration = Number.isFinite(rawTrack.duration) && rawTrack.duration > 0
    ? Math.round(rawTrack.duration)
    : null;
  if (duration && duration > maxDurationSeconds) return null;
  return {
    id: `yt:${videoId}`,
    source: 'youtube',
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title,
    artist: sanitizeText(rawTrack.artist || '', 120),
    duration,
  };
}

function authorized(credential, role) {
  const key = process.env[role]?.trim();
  if (!key || key.length < 24 || !credential) return false;
  const expected = Buffer.from(key);
  const actual = Buffer.from(credential);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function trackInfo(track) {
  const { id, title, artist } = track;
  return { id, source: 'local', title, artist, duration: durationOf(track) };
}

function normalizeQueue(raw) {
  const base = defaults();
  return {
    ...base,
    ...raw,
    ...normalizeFeatures(raw),
    playbackMode: 'iframe',
    maxDurationSeconds: Number.isInteger(raw?.maxDurationSeconds)
      && raw.maxDurationSeconds >= 60 && raw.maxDurationSeconds <= 1800
      ? raw.maxDurationSeconds : 300,
    bannedTracks: Array.isArray(raw?.bannedTracks)
      ? raw.bannedTracks.filter(entry => entry && isValidVideoId(entry.videoId))
      : [],
    bannedRequesters: Array.isArray(raw?.bannedRequesters)
      ? [...new Set(raw.bannedRequesters.filter(name => typeof name === 'string' && name.trim()).map(requesterKey))]
      : [],
    pending: Array.isArray(raw?.pending) ? raw.pending : [],
    tracks: Array.isArray(raw?.tracks) ? raw.tracks : [],
  };
}

async function readQueue(storage) {
  const result = await storage.get(path, { access: 'private', useCache: false });
  if (!result) return { value: defaults(), etag: null };
  if (result.statusCode !== 200 || !result.blob.etag) throw new Error('Missing queue version');
  return { value: normalizeQueue(await new Response(result.stream).json()), etag: result.blob.etag };
}

async function writeQueue(storage, change, viewOptions) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { value, etag } = await readQueue(storage);
    if (change(value) === false) return queueView(value, viewOptions);
    try {
      await storage.put(path, JSON.stringify(value), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        allowOverwrite: Boolean(etag), ...(etag ? { ifMatch: etag } : {}),
      });
      return queueView(value, viewOptions);
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || (!etag && (await readQueue(storage)).etag)) continue;
      throw error;
    }
  }
  problem(409, 'คิวเปลี่ยนพร้อมกัน กรุณาลองใหม่');
}

async function readBody(request, limit = 4096) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    problem(415, 'กรุณาส่งข้อมูลคำขอเป็น JSON');
  }
  if (Number(request.headers.get('content-length')) > limit) problem(413, 'ข้อมูลใหญ่เกินกำหนด');
  if (request.body) {
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        problem(413, 'ข้อมูลใหญ่เกินกำหนด');
      }
      chunks.push(value);
    }
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {}
  }
  problem(400, 'ข้อมูลคำขอไม่ถูกต้อง');
}

function reconcileBans(state) {
  const bannedIds = new Set(state.bannedTracks.map(entry => entry.videoId));
  const bannedNames = new Set(state.bannedRequesters);
  const isBanned = item => !item || (
    (item.track?.source === 'youtube' && bannedIds.has(item.track.videoId))
    || bannedNames.has(requesterKey(item.name))
  );
  state.pending = state.pending.filter(item => !isBanned(item));
  if (state.current && isBanned(state.current)) {
    advance(state, state.current.id, 'skip');
  }
}

function enqueue(state, { id, youtube, name }, identity) {
  if (!acceptingRequests(state)) problem(409, 'ตอนนี้ปิดรับคำขอเพลง');
  const requester = typeof name === 'string' ? name.trim() : '';
  if (!requester || [...requester].length > 32 || /[\u0000-\u001f\u007f]/u.test(requester)) {
    problem(400, 'กรุณาเลือกเพลงและใส่ชื่อผู้ขอ 1–32 ตัวอักษร');
  }
  if (state.bannedRequesters.includes(requesterKey(requester))) {
    problem(403, 'ชื่อผู้ขอนี้ถูกระงับสิทธิ์การขอเพลง');
  }

  let track = null;
  if (youtube) {
    track = normalizeYouTubeTrack(youtube, state.maxDurationSeconds);
    if (!track) {
      problem(400, `ข้อมูลเพลง YouTube ไม่ถูกต้อง หรือยาวเกินกำหนด (${Math.floor(state.maxDurationSeconds / 60)} นาที)`);
    }
    if (state.bannedTracks.some(entry => entry.videoId === track.videoId)) {
      problem(403, 'เพลงนี้ถูกแบนจากการขอเพลง');
    }
  } else {
    const localTrack = state.tracks.find(item => item.id === id);
    if (!localTrack) problem(400, 'กรุณาเลือกเพลงและใส่ชื่อผู้ขอ');
    track = trackInfo(localTrack);
  }

  checkRequestLimit(state, requester, identity);
  if ([state.current, ...state.pending].some(item => item?.track.id === track.id)) problem(409, 'เพลงนี้อยู่ในคิวแล้ว');
  const item = { id: randomUUID(), track, name: requester, audioStatus: 'ready' };
  if (!state.current) state.current = item;
  else state.pending.push(item);
  recordRequest(state, item, identity);
}

function advance(state, id, outcome) {
  if (state.current?.id !== id || !id) problem(409, 'เพลงในคิวเปลี่ยนแล้ว');
  finishTrack(state, outcome);
  state.current = state.pending.shift() ?? null;
}

function addTrack(state, { title, artist, url, authorizedForPlayback, duration }) {
  const audioUrl = typeof url === 'string' && url.length <= 2000 ? URL.parse(url.trim()) : null;
  if (!authorizedForPlayback || audioUrl?.protocol !== 'https:' || audioUrl.username || audioUrl.password
      || !/\.(mp3|wav|ogg|opus|m4a|aac|flac|webm)$/i.test(audioUrl.pathname)
      || typeof title !== 'string' || !title.trim() || title.trim().length > 160) {
    problem(400, 'ระบุชื่อเพลง ลิงก์ HTTPS ของไฟล์เสียงโดยตรง และยืนยันสิทธิ์การใช้งาน');
  }
  const id = createHash('sha256').update(audioUrl.href).digest('hex').slice(0, 24);
  if (state.tracks.some(track => track.id === id)) problem(409, 'ไฟล์เสียงนี้อยู่ในคลังแล้ว');
  if (state.tracks.length >= 200) problem(409, 'คลังเพลงเต็มแล้ว');
  state.tracks.push({ id, title: title.trim(), artist: typeof artist === 'string' ? artist.trim().slice(0, 120) : '', url: audioUrl.href, duration: durationOf({ duration }) });
}

function adminAction(state, body) {
  if (!applyQueueFeatures(state, body)) switch (body.action) {
    case 'pause': state.paused = true; break;
    case 'resume': state.paused = false; break;
    case 'toggle': state.accepting = !acceptingRequests(state); state.requestWindow = null; break;
    case 'skip': advance(state, body.id, 'skip'); return;
    case 'remove': state.pending = state.pending.filter(item => item.id !== body.id); break;
    case 'volume':
      if (!Number.isInteger(body.value) || body.value < 0 || body.value > 100) problem(400, 'ระดับเสียงต้องอยู่ระหว่าง 0 ถึง 100');
      state.volume = body.value;
      break;
    case 'rules':
      if (body.maxDurationSeconds !== undefined) {
        if (!Number.isInteger(body.maxDurationSeconds) || body.maxDurationSeconds < 60 || body.maxDurationSeconds > 1800) {
          problem(400, 'ความยาวเพลงสูงสุดต้องอยู่ระหว่าง 1 ถึง 30 นาที');
        }
        state.maxDurationSeconds = body.maxDurationSeconds;
      }
      break;
    case 'banTrack': {
      const targetItem = [state.current, ...state.pending].find(item => item && (item.id === body.id || item.track?.videoId === body.videoId));
      const videoId = targetItem?.track?.videoId || body.videoId;
      if (!isValidVideoId(videoId)) problem(400, 'ไม่พบรหัสวิดีโอที่จะแบน');
      if (!state.bannedTracks.some(entry => entry.videoId === videoId)) {
        state.bannedTracks.push({
          videoId,
          title: sanitizeText(targetItem?.track?.title || body.title || videoId, 200),
          artist: sanitizeText(targetItem?.track?.artist || body.artist || '', 120),
        });
      }
      reconcileBans(state);
      break;
    }
    case 'unbanTrack':
      if (!isValidVideoId(body.videoId)) problem(400, 'รหัสวิดีโอไม่ถูกต้อง');
      state.bannedTracks = state.bannedTracks.filter(entry => entry.videoId !== body.videoId);
      break;
    case 'banRequester': {
      const name = requesterKey(body.name);
      if (!name || [...name].length > 32) problem(400, 'กรุณาระบุชื่อผู้ขอที่จะแบน');
      if (!state.bannedRequesters.includes(name)) state.bannedRequesters.push(name);
      reconcileBans(state);
      break;
    }
    case 'unbanRequester': {
      const name = requesterKey(body.name);
      state.bannedRequesters = state.bannedRequesters.filter(entry => entry !== name);
      break;
    }
    case 'addTrack': addTrack(state, body); break;
    default: problem(400, 'ไม่พบคำสั่ง');
  }
  auditEvent(state, body.action);
}

function catalogOf(state) {
  return { version: 1, mode: 'cloud', tracks: state.tracks };
}

function importCatalog(state, data, authorizedForPlayback) {
  state.tracks = [];
  for (const row of readCatalog(data, 'cloud')) addTrack(state, { ...row, authorizedForPlayback });
  const tracks = new Map(state.tracks.map(track => [track.id, track]));
  const refresh = item => {
    if (!item || item.track.source === 'youtube') return item;
    const track = tracks.get(item.track.id);
    return track ? { ...item, track: trackInfo(track) } : null;
  };
  state.pending = state.pending.map(refresh).filter(Boolean);
  const current = refresh(state.current);
  if (!current) finishTrack(state, 'skip');
  state.current = current ?? state.pending.shift() ?? null;
}

export async function cloudApi(request, storage = { get, put }) {
  const url = new URL(request.url);
  const endpoint = url.searchParams.get('endpoint');
  const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '');
  const isAdmin = authorized(bearer, 'CLOUD_ADMIN_KEY');
  const obs = authorized(bearer, 'CLOUD_OBS_KEY');
  const identity = clientIdentity(request.headers.get('x-vercel-forwarded-for') || 'unknown', process.env.CLOUD_OBS_KEY || '');
  const viewOptions = { admin: isAdmin, identity };
  try {
    if (!isAdmin && !obs && endpoint !== 'audio') {
      limitApi(identity);
      if (request.method === 'POST') limitWrites(identity);
    }
    switch (endpoint) {
      case 'library':
        if (request.method === 'GET') return reply((await readQueue(storage)).value.tracks.map(trackInfo));
        break;
      case 'state':
        if (request.method === 'GET') return reply(queueView((await readQueue(storage)).value, viewOptions));
        break;
      case 'youtube-search':
        if (request.method === 'GET') {
          limitSearch(identity);
          const query = (url.searchParams.get('q') || '').trim();
          const { value } = await readQueue(storage);
          const bannedIds = new Set(value.bannedTracks.map(entry => entry.videoId));
          const parsedUrl = parseYouTubeUrl(query);
          if (parsedUrl && bannedIds.has(parsedUrl.videoId)) problem(403, 'เพลงนี้ถูกแบนจากการขอเพลง');
          const results = await searchYouTubeCloud(query, value.maxDurationSeconds);
          return reply(results.map(item => ({ ...item, banned: bannedIds.has(item.videoId) })));
        }
        break;
      case 'request':
        if (request.method === 'POST') {
          const body = await readBody(request);
          return reply(await writeQueue(storage, state => enqueue(state, body, identity), viewOptions), 201);
        }
        break;
      case 'admin':
        if (!isAdmin) return reply({ error: 'กุญแจผู้ดูแลไม่ถูกต้อง' }, 401);
        if (request.method === 'GET') {
          const obsKey = process.env.CLOUD_OBS_KEY?.trim();
          if (!obsKey || obsKey.length < 24) problem(503, 'ยังไม่ได้ตั้งค่ากุญแจ OBS');
          const { value } = await readQueue(storage);
          return reply({ obsKey, tracks: value.tracks.length, mode: 'cloud' });
        }
        if (request.method === 'POST') {
          const body = await readBody(request);
          return reply(await writeQueue(storage, state => adminAction(state, body), viewOptions));
        }
        break;
      case 'vote':
        if (request.method === 'POST') {
          const { id, selected } = await readBody(request);
          return reply(await writeQueue(storage, state => voteForTrack(state, id, identity, selected), viewOptions));
        }
        break;
      case 'health':
        if (request.method === 'GET') {
          const { value } = await readQueue(storage);
          return reply({ status: 'ok', mode: 'cloud', at: Date.now(), ...(isAdmin ? { tracks: value.tracks.length } : {}) });
        }
        break;
      case 'maintenance':
        if (!isAdmin) return reply({ error: 'กุญแจผู้ดูแลไม่ถูกต้อง' }, 401);
        if (request.method === 'GET') {
          const { value } = await readQueue(storage);
          const catalog = catalogOf(value);
          return reply(url.searchParams.get('type') === 'catalog' ? catalog : makeBackup(value, catalog));
        }
        if (request.method === 'POST') {
          const body = await readBody(request, 2_000_000);
          return reply(await writeQueue(storage, state => {
            if (body.type === 'backup') restoreSettings(state, body.data);
            else if (body.type !== 'catalog') problem(400, 'ประเภทไฟล์ไม่ถูกต้อง');
            const catalog = body.type === 'backup' ? body.data.catalog : body.data;
            importCatalog(state, catalog, body.authorizedForPlayback === true);
            reconcileBans(state);
            auditEvent(state, body.type === 'backup' ? 'restore' : 'import');
          }, viewOptions));
        }
        break;
      case 'ended':
        if (request.method === 'POST') {
          if (!obs) return reply({ error: 'กุญแจ OBS ไม่ถูกต้อง' }, 401);
          const { id } = await readBody(request);
          return reply(await writeQueue(storage, state => {
            if (!id || state.current?.id !== id) return false;
            advance(state, id, 'ended');
          }, viewOptions));
        }
        break;
      case 'audio':
        if (request.method === 'GET' || request.method === 'HEAD') {
          if (!authorized(url.searchParams.get('key'), 'CLOUD_OBS_KEY')) return reply({ error: 'กุญแจ OBS ไม่ถูกต้อง' }, 401);
          const { value } = await readQueue(storage);
          const track = value.current?.id === url.searchParams.get('item') && value.tracks.find(track => track.id === value.current.track.id);
          if (!track) problem(404, 'ไม่พบเพลงในคิว');
          return new Response(null, { status: 302, headers: { ...responseHeaders, Location: track.url } });
        }
        break;
      default: return reply({ error: 'ไม่พบหน้านี้' }, 404);
    }
    return reply({ error: 'ไม่รองรับคำสั่งนี้' }, 405);
  } catch (error) {
    if (error.status) return reply({ error: error.message }, error.status);
    console.error('Could not access cloud queue', error.name);
    return reply({ error: 'ยังไม่สามารถอ่านหรือบันทึกคิวบนคลาวด์ได้' }, 503);
  }
}
