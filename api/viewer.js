const methods = new Map([['library', 'GET'], ['state', 'GET'], ['request', 'POST']]);
const headers = { 'Cache-Control': 'no-store' };

function reply(body, status = 200) {
  return Response.json(body, { status, headers });
}

function viewerTrack({ id, title, artist }) {
  return { id, title, artist };
}

function viewerItem(item) {
  return { id: item.id, name: item.name, track: viewerTrack(item.track) };
}

function viewerState({ accepting, paused, current, pending }) {
  return {
    accepting,
    paused,
    current: current ? viewerItem(current) : null,
    pending: pending.map(viewerItem),
    adminAvailable: false,
  };
}

export default {
  async fetch(request) {
    const endpoint = new URL(request.url).searchParams.get('endpoint');
    const method = methods.get(endpoint);
    if (!method) return reply({ error: 'ไม่พบหน้านี้' }, 404);
    if (request.method !== method) {
      return Response.json({ error: 'ไม่รองรับคำสั่งนี้' }, { status: 405, headers: { ...headers, Allow: method } });
    }

    const upstream = URL.parse(process.env.VIEWER_BACKEND_URL ?? '');
    if (upstream?.protocol !== 'https:' || upstream.username || upstream.password) {
      return reply({ error: 'ยังไม่ได้เชื่อมเว็บกับเซิร์ฟเวอร์คิว' }, 503);
    }

    const options = { method, redirect: 'error', signal: AbortSignal.timeout(8000) };
    if (method === 'POST') {
      if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return reply({ error: 'กรุณาส่งข้อมูลคำขอเพลงเป็น JSON' }, 415);
      }
      let data;
      try {
        data = await request.json();
      } catch {
        return reply({ error: 'กรุณาส่งข้อมูลคำขอเพลงเป็น JSON' }, 400);
      }
      const name = typeof data?.name === 'string' ? data.name.trim() : '';
      if (typeof data?.id !== 'string' || !/^[a-f0-9]{24}$/.test(data.id) || !name || [...name].length > 32) {
        return reply({ error: 'กรุณาเลือกเพลงจากคลังและใส่ชื่อผู้ขอ' }, 400);
      }
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify({ id: data.id, name });
    }

    try {
      const response = await fetch(new URL('/api/' + endpoint, upstream), options);
      const data = await response.json();
      if (!response.ok) return reply({ error: data.error ?? 'ส่งคำขอไปยังเว็บสตรีมไม่สำเร็จ' }, response.status);
      return reply(endpoint === 'library' ? data.map(viewerTrack) : viewerState(data), response.status);
    } catch {
      return reply({ error: 'เชื่อมต่อเซิร์ฟเวอร์คิวบนเครื่องสตรีมไม่ได้' }, 502);
    }
  },
};
