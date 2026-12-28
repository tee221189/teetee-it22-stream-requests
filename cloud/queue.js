import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { BlobPreconditionFailedError, get, put } from '@vercel/blob';

const path = 'teetee/cloud-queue.json';
const responseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const defaults = () => ({ accepting: true, paused: false, volume: 65, maxDurationSeconds: 300, playbackMode: 'cloud', current: null, pending: [], tracks: [] });
const { tracks: _tracks, ...emptyState } = defaults();

function reply(value, status = 200) {
  return Response.json(value, { status, headers: responseHeaders });
}

function problem(status, message) {
  throw Object.assign(new Error(message), { status });
}

function authorized(credential, role) {
  const key = process.env[role]?.trim();
  if (!key || key.length < 24 || !credential) return false;
  const expected = Buffer.from(key);
  const actual = Buffer.from(credential);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function trackInfo({ id, title, artist }) {
  return { id, title, artist };
}

function stateView(state) {
  const { tracks, ...queue } = state;
  return { ...emptyState, ...queue, adminAvailable: true };
}

async function readQueue() {
  const result = await get(path, { access: 'private', useCache: false });
  if (!result) return { value: defaults(), etag: null };
  if (result.statusCode !== 200 || !result.blob.etag) throw new Error('Missing queue version');
  return { value: await new Response(result.stream).json(), etag: result.blob.etag };
}

async function writeQueue(change) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { value, etag } = await readQueue();
    change(value);
    try {
      await put(path, JSON.stringify(value), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        allowOverwrite: Boolean(etag), ...(etag ? { ifMatch: etag } : {}),
      });
      return stateView(value);
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || (!etag && (await readQueue()).etag)) continue;
      throw error;
    }
  }
  problem(409, 'คิวเปลี่ยนพร้อมกัน กรุณาลองใหม่');
}

async function readBody(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    problem(415, 'กรุณาส่งข้อมูลคำขอเป็น JSON');
  }
  try {
    const value = await request.json();
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  problem(400, 'ข้อมูลคำขอไม่ถูกต้อง');
}

function enqueue(state, { id, name }) {
  if (!state.accepting) problem(409, 'ตอนนี้ปิดรับคำขอเพลง');
  const track = state.tracks.find(item => item.id === id);
  const requester = typeof name === 'string' ? name.trim() : '';
  if (!track || !requester || [...requester].length > 32) problem(400, 'กรุณาเลือกเพลงและใส่ชื่อผู้ขอ');
  if (state.pending.length >= 30) problem(409, 'คิวเต็มแล้ว');
  if ([state.current, ...state.pending].some(item => item?.track.id === id)) problem(409, 'เพลงนี้อยู่ในคิวแล้ว');
  const item = { id: randomUUID(), track: trackInfo(track), name: requester, audioStatus: 'ready' };
  if (!state.current) state.current = item;
  else state.pending.push(item);
}

function advance(state, id) {
  if (state.current?.id !== id || !id) problem(409, 'เพลงในคิวเปลี่ยนแล้ว');
  state.current = state.pending.shift() ?? null;
}

function addTrack(state, { title, artist, url, authorizedForPlayback }) {
  const audioUrl = typeof url === 'string' && url.length <= 2000 ? URL.parse(url.trim()) : null;
  if (!authorizedForPlayback || audioUrl?.protocol !== 'https:' || audioUrl.username || audioUrl.password
      || !/\.(mp3|wav|ogg|opus|m4a|aac|flac|webm)$/i.test(audioUrl.pathname)
      || typeof title !== 'string' || !title.trim() || title.trim().length > 160) {
    problem(400, 'ระบุชื่อเพลง ลิงก์ HTTPS ของไฟล์เสียงโดยตรง และยืนยันสิทธิ์การใช้งาน');
  }
  const id = createHash('sha256').update(audioUrl.href).digest('hex').slice(0, 24);
  if (state.tracks.some(track => track.id === id)) problem(409, 'ไฟล์เสียงนี้อยู่ในคลังแล้ว');
  if (state.tracks.length >= 200) problem(409, 'คลังเพลงเต็มแล้ว');
  state.tracks.push({ id, title: title.trim(), artist: typeof artist === 'string' ? artist.trim().slice(0, 120) : '', url: audioUrl.href });
}

function adminAction(state, body) {
  switch (body.action) {
    case 'pause': state.paused = true; break;
    case 'resume': state.paused = false; break;
    case 'toggle': state.accepting = !state.accepting; break;
    case 'skip': advance(state, body.id); break;
    case 'remove': state.pending = state.pending.filter(item => item.id !== body.id); break;
    case 'volume':
      if (!Number.isInteger(body.value) || body.value < 0 || body.value > 100) problem(400, 'ระดับเสียงต้องอยู่ระหว่าง 0 ถึง 100');
      state.volume = body.value;
      break;
    case 'addTrack': addTrack(state, body); break;
    default: problem(400, 'ไม่พบคำสั่ง');
  }
}

export async function cloudApi(request) {
  const url = new URL(request.url);
  const endpoint = url.searchParams.get('endpoint');
  const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '');
  try {
    switch (endpoint) {
      case 'library':
        if (request.method === 'GET') return reply((await readQueue()).value.tracks.map(trackInfo));
        break;
      case 'state':
        if (request.method === 'GET') return reply(stateView((await readQueue()).value));
        break;
      case 'request':
        if (request.method === 'POST') {
          const body = await readBody(request);
          return reply(await writeQueue(state => enqueue(state, body)), 201);
        }
        break;
      case 'admin':
        if (!authorized(bearer, 'CLOUD_ADMIN_KEY')) return reply({ error: 'กุญแจผู้ดูแลไม่ถูกต้อง' }, 401);
        if (request.method === 'GET') {
          const obsKey = process.env.CLOUD_OBS_KEY?.trim();
          if (!obsKey || obsKey.length < 24) problem(503, 'ยังไม่ได้ตั้งค่ากุญแจ OBS');
          return reply({ obsKey, tracks: (await readQueue()).value.tracks.length });
        }
        if (request.method === 'POST') {
          const body = await readBody(request);
          return reply(await writeQueue(state => adminAction(state, body)));
        }
        break;
      case 'ended':
        if (request.method === 'POST') {
          if (!authorized(bearer, 'CLOUD_OBS_KEY')) return reply({ error: 'กุญแจ OBS ไม่ถูกต้อง' }, 401);
          const { id } = await readBody(request);
          return reply(await writeQueue(state => {
            if (state.current?.id === id && id) advance(state, id);
          }));
        }
        break;
      case 'audio':
        if (request.method === 'GET' || request.method === 'HEAD') {
          if (!authorized(url.searchParams.get('key'), 'CLOUD_OBS_KEY')) return reply({ error: 'กุญแจ OBS ไม่ถูกต้อง' }, 401);
          const { value } = await readQueue();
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
