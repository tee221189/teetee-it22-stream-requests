import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);
const ALLOWED_AUDIO_EXTENSIONS = ['.m4a', '.webm', '.opus', '.mp3', '.ogg', '.aac', '.flac', '.wav'];
const ALLOWED_COOKIE_BROWSERS = new Set(['edge', 'chrome', 'firefox', 'brave']);
const DEFAULT_MAX_DURATION_SECONDS = 5 * 60;
const SEARCH_RESULT_LIMIT = 8;

const inFlightDownloads = new Map();

function ytDlpBinary() {
  return process.env.YTDLP_PATH || 'yt-dlp';
}

export function isValidCookiesBrowser(browser) {
  return browser === '' || ALLOWED_COOKIE_BROWSERS.has(browser);
}

function ytDlpCookieArgs(cookiesBrowser = '') {
  const args = ['--js-runtimes', `node:${process.execPath}`];
  if (process.env.YTDLP_COOKIES) args.push('--cookies', process.env.YTDLP_COOKIES);
  const browser = ALLOWED_COOKIE_BROWSERS.has(cookiesBrowser)
    ? cookiesBrowser
    : (process.env.YTDLP_COOKIES_FROM_BROWSER || '');
  if (browser) {
    args.push('--cookies-from-browser', browser);
  }
  return args;
}

function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, maxLength);
}

export function parseYouTubeUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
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
  if (!VIDEO_ID_PATTERN.test(videoId)) return null;
  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function isValidVideoId(videoId) {
  return typeof videoId === 'string' && VIDEO_ID_PATTERN.test(videoId);
}

function mapYtDlpError(error, context = 'search') {
  if (error?.code === 'ENOENT') {
    return Object.assign(new Error('ไม่พบโปรแกรม yt-dlp บนเครื่อง กรุณาติดตั้ง yt-dlp ก่อนใช้งาน'), { status: 503 });
  }
  const detail = String(error?.stderr || error?.message || '');
  if (/Sign in to confirm|cookies/i.test(detail)) {
    return Object.assign(
      new Error('YouTube ขอให้ยืนยันตัวตน กรุณาเลือกเบราว์เซอร์สำหรับ Cookies ในหน้า Admin (เช่น Edge หรือ Chrome)'),
      { status: 502 },
    );
  }
  if (/Video unavailable|Private video|This video is not available|removed/i.test(detail)) {
    return Object.assign(new Error('ไม่พบวิดีโอนี้หรือวิดีโอไม่สามารถเล่นได้'), { status: 404 });
  }
  if (error?.killed || error?.signal === 'SIGTERM') {
    return Object.assign(
      new Error(context === 'download' ? 'ดึงเสียงจาก YouTube นานเกินกำหนด' : 'ค้นหา YouTube ใช้เวลานานเกินไป'),
      { status: 504 },
    );
  }
  return Object.assign(
    new Error(context === 'download' ? 'ดึงเสียงจาก YouTube ไม่สำเร็จ' : 'ค้นหาเพลงจาก YouTube ไม่สำเร็จ'),
    { status: 502 },
  );
}

function normalizeEntry(entry) {
  if (!entry || !isValidVideoId(entry.id)) return null;
  const title = sanitizeText(entry.title, 200);
  if (!title || title === '[Private video]' || title === '[Deleted video]') return null;
  const isLive = Boolean(entry.is_live) || entry.live_status === 'is_live';
  const duration = Number.isFinite(entry.duration) && entry.duration > 0 ? Math.round(entry.duration) : null;
  return {
    id: `yt:${entry.id}`,
    source: 'youtube',
    videoId: entry.id,
    url: `https://www.youtube.com/watch?v=${entry.id}`,
    title,
    artist: sanitizeText(entry.channel || entry.uploader || entry.artist || '', 120),
    duration,
    isLive,
  };
}

export async function checkYtDlp() {
  try {
    const { stdout } = await execFileAsync(ytDlpBinary(), ['--version'], {
      timeout: 5000,
      windowsHide: true,
    });
    return { available: true, version: sanitizeText(stdout, 40) };
  } catch (error) {
    return {
      available: false,
      error: error?.code === 'ENOENT' ? 'ไม่พบ yt-dlp' : 'เรียกใช้ yt-dlp ไม่ได้',
    };
  }
}

async function fetchYouTubeOEmbed(canonicalUrl, videoId) {
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
  let response;
  try {
    response = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let data;
  try {
    data = await response.json();
  } catch {
    return null;
  }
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

export async function searchYouTube(rawQuery, { maxResults = SEARCH_RESULT_LIMIT, maxDurationSeconds = DEFAULT_MAX_DURATION_SECONDS, cookiesBrowser = '' } = {}) {
  const query = sanitizeText(rawQuery, 200);
  if (!query) {
    throw Object.assign(new Error('กรุณาใส่ชื่อเพลง ศิลปิน หรือลิงก์ YouTube'), { status: 400 });
  }

  const parsedUrl = parseYouTubeUrl(query);
  if (parsedUrl) {
    let stdout;
    let ytDlpFailure = null;
    try {
      ({ stdout } = await execFileAsync(
        ytDlpBinary(),
        [...ytDlpCookieArgs(cookiesBrowser), '--dump-single-json', '--no-playlist', '--no-warnings', '--skip-download', '--', parsedUrl.canonicalUrl],
        { timeout: 25_000, maxBuffer: 6 * 1024 * 1024, windowsHide: true },
      ));
    } catch (error) {
      ytDlpFailure = error;
    }

    if (stdout) {
      let rawEntry;
      try {
        rawEntry = JSON.parse(stdout);
      } catch {
        throw Object.assign(new Error('อ่านข้อมูลวิดีโอจาก YouTube ไม่ได้'), { status: 502 });
      }
      const item = normalizeEntry(rawEntry);
      if (!item) {
        throw Object.assign(new Error('ไม่พบข้อมูลวิดีโอจากลิงก์นี้'), { status: 404 });
      }
      if (item.isLive) {
        throw Object.assign(new Error('ไม่รองรับไลฟ์สดจาก YouTube'), { status: 400 });
      }
      if (item.duration && item.duration > maxDurationSeconds) {
        throw Object.assign(new Error(`เพลงยาวเกินกำหนด (สูงสุด ${Math.floor(maxDurationSeconds / 60)} นาที)`), { status: 400 });
      }
      const { isLive: _, ...publicItem } = item;
      return [publicItem];
    }

    const oembedItem = await fetchYouTubeOEmbed(parsedUrl.canonicalUrl, parsedUrl.videoId);
    if (oembedItem) return [oembedItem];
    throw mapYtDlpError(ytDlpFailure, 'search');
  }

  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      ytDlpBinary(),
      [...ytDlpCookieArgs(cookiesBrowser), '--dump-json', '--flat-playlist', '--no-warnings', '--skip-download', '--', `ytsearch20:${query}`],
      { timeout: 25_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
    ));
  } catch (error) {
    throw mapYtDlpError(error, 'search');
  }

  const results = [];
  for (const line of stdout.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const item = normalizeEntry(parsed);
    if (!item || item.isLive) continue;
    if (item.duration && item.duration > maxDurationSeconds) continue;
    const { isLive: _, ...publicItem } = item;
    results.push(publicItem);
    if (results.length >= maxResults) break;
  }
  return results;
}

export function findCachedAudio(cacheDir, videoId, mimeTypes) {
  if (!isValidVideoId(videoId) || !existsSync(cacheDir)) return null;
  for (const ext of ALLOWED_AUDIO_EXTENSIONS) {
    const filePath = join(cacheDir, videoId + ext);
    if (!existsSync(filePath)) continue;
    try {
      const info = statSync(filePath);
      if (info.isFile() && info.size > 0) {
        const type = mimeTypes?.get(ext) || 'application/octet-stream';
        return { path: filePath, type, ext };
      }
    } catch {
      // Ignore transient stat failure.
    }
  }
  return null;
}

export function downloadYouTubeAudio(videoId, cacheDir, mimeTypes, cookiesBrowser = '') {
  if (!isValidVideoId(videoId)) {
    return Promise.reject(Object.assign(new Error('รหัสวิดีโอ YouTube ไม่ถูกต้อง'), { status: 400 }));
  }
  mkdirSync(cacheDir, { recursive: true });
  const existing = findCachedAudio(cacheDir, videoId, mimeTypes);
  if (existing) return Promise.resolve(existing);

  const active = inFlightDownloads.get(videoId);
  if (active) return active;

  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const outputTemplate = join(cacheDir, `${videoId}.%(ext)s`);
  const task = execFileAsync(
    ytDlpBinary(),
    [
      ...ytDlpCookieArgs(cookiesBrowser),
      '--no-playlist',
      '--no-warnings',
      '--max-filesize',
      '60M',
      '-f',
      'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio[ext=opus]/bestaudio[ext=mp3]/bestaudio',
      '-o',
      outputTemplate,
      '--',
      url,
    ],
    { timeout: 120_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  )
    .then(() => {
      const downloaded = findCachedAudio(cacheDir, videoId, mimeTypes);
      if (!downloaded) {
        throw Object.assign(new Error('ไม่พบไฟล์เสียงที่รองรับหลังดาวน์โหลด'), { status: 502 });
      }
      return downloaded;
    })
    .catch(error => {
      if (error?.status) throw error;
      throw mapYtDlpError(error, 'download');
    })
    .finally(() => {
      inFlightDownloads.delete(videoId);
    });

  inFlightDownloads.set(videoId, task);
  return task;
}

export function isDownloadingVideo(videoId) {
  return inFlightDownloads.has(videoId);
}

export function cleanupUnusedCache(cacheDir, activeVideoIds) {
  if (!existsSync(cacheDir)) return;
  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = extname(entry.name).toLowerCase();
    const base = entry.name.slice(0, entry.name.length - ext.length);
    const videoId = base.endsWith('.part') ? base.slice(0, -5) : base;
    if (isValidVideoId(videoId) && (activeVideoIds.has(videoId) || inFlightDownloads.has(videoId))) continue;
    if (entry.name.endsWith('.part') || entry.name.endsWith('.ytdl')) {
      if (inFlightDownloads.has(videoId)) continue;
    }
    try {
      unlinkSync(join(cacheDir, entry.name));
    } catch {
      // Ignore file removal errors while another process holds the file.
    }
  }
}

export function normalizeYouTubeRequestTrack(rawTrack, maxDurationSeconds = DEFAULT_MAX_DURATION_SECONDS) {
  if (!rawTrack || typeof rawTrack !== 'object' || Array.isArray(rawTrack)) return null;
  const videoId = isValidVideoId(rawTrack.videoId)
    ? rawTrack.videoId
    : parseYouTubeUrl(rawTrack.url)?.videoId;
  if (!videoId) return null;
  const title = sanitizeText(rawTrack.title, 200);
  if (!title) return null;
  const artist = sanitizeText(rawTrack.artist || '', 120);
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
    artist,
    duration,
  };
}
