
import { createHmac } from 'node:crypto';

const defaultRules = { queueLimit: 30, perRequester: 30, cooldownSeconds: 10 };
const historyLimit = 200;
const maxTracks = 200;
const idPattern = /^[a-zA-Z0-9:_-]{1,100}$/;

export function problem(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function requesterKey(name) {
  return typeof name === 'string' ? name.normalize('NFKC').trim().toLocaleLowerCase('th') : '';
}

export function clientIdentity(address, secret) {
  return createHmac('sha256', secret).update(address).digest('hex').slice(0, 32);
}

export function durationOf(track) {
  return Number.isInteger(track.duration) && track.duration >= 1 && track.duration <= 86400 ? track.duration : null;
}

function validRules(rules) {
  return Number.isInteger(rules.queueLimit) && rules.queueLimit >= 1 && rules.queueLimit <= 100
    && Number.isInteger(rules.perRequester) && rules.perRequester >= 1 && rules.perRequester <= 100
    && Number.isInteger(rules.cooldownSeconds) && rules.cooldownSeconds >= 0 && rules.cooldownSeconds <= 600;
}

function validWindow(window) {
  return Number.isSafeInteger(window?.opensAt) && Number.isSafeInteger(window?.closesAt)
    && window.opensAt >= 0 && window.opensAt < window.closesAt && window.closesAt <= 253402300799999;
}

export function normalizeFeatures(raw) {
  const rules = { ...defaultRules, ...raw?.requestRules };
  return {
    requestRules: validRules(rules) ? rules : { ...defaultRules },
    requestWindow: validWindow(raw?.requestWindow) ? raw.requestWindow : null,
    requestTimes: raw?.requestTimes ?? {},
    libraryMetadata: raw?.libraryMetadata ?? {},
    audit: Array.isArray(raw?.audit) ? raw.audit.slice(0, historyLimit) : [],
    stats: raw?.stats ?? { requested: 0, played: 0, skipped: 0, votes: 0 },
  };
}

export function acceptingRequests(state, now = Date.now()) {
  const window = state.requestWindow;
  return window ? now >= window.opensAt && now < window.closesAt : state.accepting;
}

export function checkRequestLimit(state, name, identity, now = Date.now()) {
  const { queueLimit, perRequester, cooldownSeconds } = state.requestRules;
  if (state.pending.length >= queueLimit) problem(409, 'คิวเต็มแล้ว ลองอีกครั้งภายหลัง');
  const active = [state.current, ...state.pending].filter(item => requesterKey(item?.name) === requesterKey(name));
  if (active.length >= perRequester) problem(409, 'ผู้ขอมีเพลงในคิวถึงจำนวนที่กำหนดแล้ว');
  const latest = state.requestTimes[identity];
  if (latest && latest + cooldownSeconds * 1000 > now) {
    problem(429, 'กรุณารอก่อนส่งคำขอเพลงถัดไป');
  }
}

export function auditEvent(state, action, detail = '') {
  state.audit = [{ action, detail: String(detail).slice(0, 200), at: Date.now() }, ...state.audit].slice(0, historyLimit);
}

export function recordRequest(state, item, identity, now = Date.now()) {
  const recent = Object.entries(state.requestTimes).filter(([, at]) => at > now - 600_000);
  state.requestTimes = Object.fromEntries([...recent.filter(([key]) => key !== identity).slice(-999), [identity, now]]);
  state.stats.requested++;
  auditEvent(state, 'request', item.track.title);
}

export function finishTrack(state, action) {
  if (!state.current) return;
  state.stats[action === 'ended' ? 'played' : 'skipped']++;
  auditEvent(state, action, state.current.track.title);
}

export function voteForTrack(state, id, identity, selected) {
  if (typeof selected !== 'boolean') problem(400, 'ข้อมูลคำขอไม่ถูกต้อง');
  const item = state.pending.find(entry => entry.id === id);
  if (!item) problem(409, 'เพลงนี้ออกจากคิวรอแล้ว');
  const voters = item.voters ?? [];
  const previous = voters.includes(identity);
  if (previous === selected) return false;
  if (selected && voters.length >= 500) problem(409, 'เพลงนี้มีคะแนนโหวตเต็มแล้ว');
  item.voters = selected ? [...voters, identity] : voters.filter(key => key !== identity);
  state.stats.votes += selected ? 1 : -1;
  return true;
}

export function queueView(state, { admin = false, identity, adminAvailable = true } = {}) {
  const { requestTimes, audit, stats, libraryMetadata, tracks, bannedRequesters, bannedTracks, cookiesBrowser, ...queue } = state;
  const itemView = item => {
    if (!item) return null;
    const { voters = [], ...publicItem } = item;
    return { ...publicItem, votes: voters.length, voted: voters.includes(identity) };
  };
  return {
    ...queue,
    accepting: acceptingRequests(state),
    current: itemView(state.current),
    pending: state.pending.map(itemView),
    adminAvailable,
    bannedVideoIds: bannedTracks.map(entry => entry.videoId),
    ...(admin ? { audit, stats, bannedRequesters, bannedTracks, cookiesBrowser, manualAccepting: state.accepting } : {}),
  };
}

export function applyQueueFeatures(state, body) {
  switch (body.action) {
    case 'reorder': {
      const from = state.pending.findIndex(item => item.id === body.id);
      const to = state.pending.findIndex(item => item.id === body.targetId);
      if (from < 0 || to < 0) problem(409, 'คิวเปลี่ยนแล้ว กรุณาลองอีกครั้ง');
      if (from !== to) state.pending.splice(to, 0, state.pending.splice(from, 1)[0]);
      return true;
    }
    case 'rankVotes':
      state.pending.sort((a, b) => (b.voters?.length ?? 0) - (a.voters?.length ?? 0));
      return true;
    case 'requestRules': {
      const { queueLimit, perRequester, cooldownSeconds } = body;
      const rules = { queueLimit, perRequester, cooldownSeconds };
      if (!validRules(rules)) problem(400, 'ค่าข้อจำกัดคำขออยู่นอกช่วงที่กำหนด');
      state.requestRules = rules;
      return true;
    }
    case 'requestWindow': {
      if (body.window !== null && !validWindow(body.window)) problem(400, 'เวลาเปิดต้องอยู่ก่อนเวลาปิด');
      state.requestWindow = body.window === null ? null : { opensAt: body.window.opensAt, closesAt: body.window.closesAt };
      return true;
    }
    default: return false;
  }
}

export function readCatalog(raw, mode) {
  if (raw?.version !== 1 || raw.mode !== mode || !Array.isArray(raw.tracks)
    || raw.tracks.length > (mode === 'cloud' ? maxTracks : 5000)) problem(400, 'รูปแบบคลังเพลงไม่ถูกต้อง');
  const ids = new Set();
  return raw.tracks.map(row => {
    if (!row || typeof row.id !== 'string' || !idPattern.test(row.id) || ids.has(row.id)
      || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 200
      || typeof row.artist !== 'string' || row.artist.length > 120
      || (row.duration !== undefined && row.duration !== null && !durationOf(row))) {
      problem(400, 'รายการข้อมูลเพลงไม่ถูกต้องหรือมีรหัสซ้ำ');
    }
    ids.add(row.id);
    return { id: row.id, title: row.title.trim(), artist: row.artist.trim(), duration: durationOf(row), ...(mode === 'cloud' ? { url: row.url } : {}) };
  });
}

export function makeBackup(state, catalog) {
  const { accepting, paused, volume, maxDurationSeconds, requestRules, requestWindow, bannedTracks, bannedRequesters } = state;
  return {
    version: 1, catalog, settings: { accepting, paused, volume, maxDurationSeconds, requestRules, requestWindow, bannedTracks, bannedRequesters },
  };
}

export function restoreSettings(state, raw) {
  const settings = raw?.settings;
  if (raw?.version !== 1 || typeof settings?.accepting !== 'boolean' || typeof settings.paused !== 'boolean'
    || !Number.isInteger(settings.volume) || settings.volume < 0 || settings.volume > 100
    || !Number.isInteger(settings.maxDurationSeconds) || settings.maxDurationSeconds < 60 || settings.maxDurationSeconds > 1800
    || !settings.requestRules || !validRules(settings.requestRules)
    || (settings.requestWindow !== null && !validWindow(settings.requestWindow))
    || !Array.isArray(settings.bannedTracks) || settings.bannedTracks.length > 10000
    || !Array.isArray(settings.bannedRequesters) || settings.bannedRequesters.length > 10000) problem(400, 'ไฟล์สำรองไม่ถูกต้อง');
  const { accepting, paused, volume, maxDurationSeconds, requestRules, requestWindow, bannedTracks, bannedRequesters } = settings;
  const checked = {};
  applyQueueFeatures(checked, { action: 'requestRules', ...requestRules });
  applyQueueFeatures(checked, { action: 'requestWindow', window: requestWindow });
  Object.assign(state, {
    ...checked, accepting, paused, volume, maxDurationSeconds,
    bannedTracks: bannedTracks.map(entry => {
      if (!entry || typeof entry.videoId !== 'string' || !/^[\w-]{11}$/.test(entry.videoId)) problem(400, 'ข้อมูลเพลงที่ถูกแบนไม่ถูกต้อง');
      return { videoId: entry.videoId, title: String(entry.title ?? '').slice(0, 200), artist: String(entry.artist ?? '').slice(0, 120) };
    }),
    bannedRequesters: bannedRequesters.map(name => {
      if (!requesterKey(name) || [...name].length > 32) problem(400, 'ข้อมูลผู้ขอที่ถูกแบนไม่ถูกต้อง');
      return requesterKey(name);
    }),
  });
}

export function createRateLimiter(windowMs, limit) {
  const clients = new Map();
  return (identity, now = Date.now()) => {
    const record = clients.get(identity);
    if (record?.expires > now) {
      if (record.count >= limit) problem(429, 'ส่งคำขอถี่เกินไป กรุณาลองอีกครั้ง');
      record.count++;
      return;
    }
    if (clients.size >= 4096) {
      for (const [key, value] of clients) if (value.expires <= now) clients.delete(key);
      if (clients.size >= 4096) problem(429, 'ระบบมีคำขอจำนวนมาก กรุณาลองอีกครั้ง');
    }
    clients.set(identity, { count: 1, expires: now + windowMs });
  };
}
