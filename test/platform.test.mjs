import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BlobPreconditionFailedError } from '@vercel/blob';
import { cloudApi } from '../cloud/queue.js';
import { acceptingRequests, createRateLimiter, normalizeFeatures } from '../streamFeatures.mjs';
import { makeOverlayUrl, normalizeOverlaySettings, readOverlaySettings } from '../src/overlaySettings.js';

const admin = 'test-admin-fixture-credential';
const obs = 'test-obs-fixture-credential';

function options(key, body, headers = {}) {
  if (key) headers.Authorization = 'Bearer ' + key;
  if (body === undefined) return { headers };
  return { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function json(response, status = 200) {
  const res = await response;
  const data = await res.json();
  assert.equal(res.status, status, JSON.stringify(data));
  return data;
}

async function localApi(t) {
  const directory = await mkdtemp(join(tmpdir(), 'stream-queue-test-'));
  const music = join(directory, 'music');
  const data = join(directory, 'state');
  const history = join(directory, 'tracklist.txt');
  await mkdir(music);
  await mkdir(data);
  await writeFile(join(data, 'keys.json'), JSON.stringify({ admin, obs }));
  await writeFile(join(data, 'queue.json'), JSON.stringify({ playbackMode: 'iframe' }));
  for (const title of ['Quartz', 'Moon', 'Night']) {
    await writeFile(join(music, 'Test artist - ' + title + '.wav'), Buffer.alloc(128));
  }
  const server = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: '0', REQUEST_PORT: '0', REQUEST_HOST: '127.0.0.1', MUSIC_DIR: music, DATA_DIR: data, VIRTUALDJ_TRACKLIST: history },
  });
  t.after(async () => {
    if (server.exitCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
    await rm(directory, { force: true, recursive: true });
  });
  const [local, viewer] = await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error('Local API startup timed out')), 10_000);
    server.stdout.on('data', chunk => {
      output += chunk;
      const internal = /Viewer: (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      const external = /Viewer-only listener: (127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (internal && external) {
        clearTimeout(timeout);
        resolve([internal, 'http://' + external]);
      }
    });
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => { clearTimeout(timeout); reject(new Error('Local API exited (' + code + ')')); });
  });
  return { local, viewer, history };
}

test('schedule boundary, rate limit and overlay URL round trip', () => {
  const state = { accepting: false, ...normalizeFeatures(), requestWindow: { opensAt: 100, closesAt: 200 } };
  assert.equal(acceptingRequests(state, 99), false);
  assert.equal(acceptingRequests(state, 100), true);
  assert.equal(acceptingRequests(state, 200), false);
  const limit = createRateLimiter(1000, 2);
  limit('test-ip', 100);
  limit('test-ip', 200);
  assert.throws(() => limit('test-ip', 300), { status: 429 });
  limit('test-ip', 1100);
  const settings = normalizeOverlaySettings({ layout: 'minimal', font: 'mono', accent: '#aacc00', background: 'url(bad)', animation: 'slide', showNext: false });
  const url = new URL(makeOverlayUrl('https://example.test', obs, { ...settings, language: 'en' }));
  assert.deepEqual(readOverlaySettings(url.search), settings);
  assert.equal(url.searchParams.get('lang'), 'en');
  assert.equal(url.hash, '#' + obs);
});

test('Local queue changes notify the viewer and enforce policy, roles and backup validation', async t => {
  const { local, viewer, history } = await localApi(t);
  const call = (path, key, body, origin = local) => fetch(origin + '/api/' + path, { ...options(key, body), signal: AbortSignal.timeout(5000) });
  const action = (action, extra = {}) => call('admin', admin, { action, ...extra });
  assert.equal((await call('maintenance')).status, 401);
  assert.equal((await call('maintenance', admin, undefined, viewer)).status, 404);
  const catalog = await json(call('maintenance?type=catalog', admin));
  for (const track of catalog.tracks) track.duration = 120;
  await json(call('maintenance', admin, { type: 'catalog', data: catalog }));
  const library = await json(call('library', null, undefined, viewer));
  assert.equal(library.length, 3);
  assert.ok(library.every(track => track.duration === 120 && !Object.hasOwn(track, 'path')));
  await json(action('requestRules', { queueLimit: 2, perRequester: 1, cooldownSeconds: 0 }));
  await json(action('requestWindow', { window: { opensAt: Date.now() + 20_000, closesAt: Date.now() + 60_000 } }));
  const request = (track, name) => call('request', null, { id: track.id, name }, viewer);
  assert.equal((await request(library[0], 'One')).status, 409);
  await json(action('toggle'));
  const events = await fetch(viewer + '/api/events', { signal: AbortSignal.timeout(5000) });
  assert.match(events.headers.get('content-type'), /text\/event-stream/);
  const reader = events.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /data: queue/);
  const first = await json(request(library[0], 'One'), 201);
  assert.match(Buffer.from((await reader.read()).value).toString(), /data: queue/);
  await reader.cancel();
  assert.equal((await request(library[1], 'Ｏｎｅ')).status, 409);
  await json(request(library[1], 'Two'), 201);
  const { pending: [one, two] } = await json(request(library[2], 'Three'), 201);
  const voted = await json(call('vote', null, { id: two.id, selected: true }, viewer));
  assert.equal(voted.pending[1].votes, 1);
  assert.equal(voted.pending[1].voted, true);
  assert.equal(Object.hasOwn(voted.pending[1], 'voters'), false);
  for (const key of ['bannedRequesters', 'audit', 'stats', 'requestTimes', 'libraryMetadata']) assert.equal(Object.hasOwn(voted, key), false);
  assert.equal((await json(action('rankVotes'))).pending[0].id, two.id);
  assert.equal((await json(action('reorder', { id: two.id, targetId: one.id }))).pending[0].id, one.id);
  assert.equal((await action('reorder', { id: 'stale', targetId: one.id })).status, 409);
  const audio = await fetch(local + '/audio/' + first.current.id + '?key=' + obs, { headers: { Range: 'bytes=0-15' } });
  assert.equal(audio.status, 206);
  assert.equal((await audio.arrayBuffer()).byteLength, 16);
  await json(call('ended', obs, { id: first.current.id }));
  await json(call('ended', obs, { id: first.current.id }));
  await json(action('banRequester', { name: 'Ｔｈｒｅｅ' }));
  assert.equal((await request(library[2], 'Three')).status, 403);
  const state = await json(call('state', admin));
  assert.deepEqual(state.stats, { requested: 3, played: 1, skipped: 0, votes: 1 });
  assert.ok(state.audit.some(entry => entry.action === 'banRequester'));
  const backup = await json(call('maintenance', admin));
  assert.doesNotMatch(JSON.stringify(backup), /fixture-credential|requestTimes|yt-cache/);
  await json(action('volume', { value: 15 }));
  const restored = await json(call('maintenance', admin, { type: 'backup', data: backup }));
  assert.equal(restored.volume, state.volume);
  assert.equal(restored.current.id, state.current.id);
  assert.equal((await action('volume', { value: 15, pad: 'x'.repeat(5000) })).status, 413);
  assert.equal((await json(call('health'))).mode, 'local');

  assert.equal((await json(call('virtualdj', obs))).status, 'missing');
  await writeFile(history, Buffer.from('\ufeff12:30 : Test - Quartz\r\n12:31:02 : Test - Moon\r\n', 'utf16le'));
  const result = await json(call('virtualdj', obs));
  assert.equal(result.track.title, 'Moon');
  assert.deepEqual(result.history.map(track => track.title), ['Moon', 'Quartz']);
  await writeFile(history, '12:35 : Test - Night\n');
  assert.equal((await json(call('virtualdj', obs))).track.title, 'Night');
});
function mockBlob() {
  let data = null;
  let version = 0;
  return {
    async get() {
      if (!data) return null;
      return { statusCode: 200, blob: { etag: String(version) }, stream: new Response(data).body };
    },
    async put(path, next, options) {
      assert.equal(path, 'teetee/cloud-queue.json');
      assert.equal(options.access, 'private');
      if (data && options.ifMatch !== String(version)) throw new BlobPreconditionFailedError();
      data = next;
      version++;
    },
    get version() { return version; },
  };
}

test('Cloud queue retries concurrent writes and persists policy without exposing private data', async t => {
  const original = [process.env.CLOUD_ADMIN_KEY, process.env.CLOUD_OBS_KEY];
  process.env.CLOUD_ADMIN_KEY = admin;
  process.env.CLOUD_OBS_KEY = obs;
  t.after(() => {
    for (const [index, key] of ['CLOUD_ADMIN_KEY', 'CLOUD_OBS_KEY'].entries()) {
      if (original[index] === undefined) delete process.env[key];
      else process.env[key] = original[index];
    }
  });
  const storage = mockBlob();
  const call = (endpoint, key, body, ip = '192.0.2.18') => cloudApi(
    new Request('https://example.test/api/viewer?endpoint=' + endpoint, options(key, body, { 'x-vercel-forwarded-for': ip })), storage,
  );
  const action = (action, extra = {}) => call('admin', admin, { action, ...extra });
  await json(action('requestRules', { queueLimit: 10, perRequester: 2, cooldownSeconds: 10 }));
  await Promise.all(['Amber', 'Quartz', 'Jade'].map(title => json(action('addTrack', {
    title, artist: 'Test', url: 'https://audio.example.test/' + title + '.wav', authorizedForPlayback: true, duration: 90,
  }))));
  const tracks = await json(call('library'));
  assert.equal(tracks.length, 3);
  assert.ok(tracks.every(track => track.duration === 90 && !Object.hasOwn(track, 'url')));
  await json(call('request', null, { id: tracks[0].id, name: 'One' }), 201);
  assert.equal((await call('request', null, { id: tracks[1].id, name: 'Two' })).status, 429);
  await json(call('request', null, { id: tracks[1].id, name: 'Two' }, '192.0.2.19'), 201);
  const queue = await json(call('request', null, { id: tracks[2].id, name: 'Three' }, '192.0.2.20'), 201);
  await json(call('vote', null, { id: queue.pending[1].id, selected: true }));
  await json(call('vote', null, { id: queue.pending[1].id, selected: true }, '192.0.2.19'));
  const versionAfterVote = storage.version;
  await json(call('vote', null, { id: queue.pending[1].id, selected: true }, '192.0.2.19'));
  assert.equal(storage.version, versionAfterVote);
  const ranked = await json(action('rankVotes'));
  assert.equal(ranked.pending[0].votes, 2);
  assert.equal(ranked.pending[0].id, queue.pending[1].id);
  assert.equal((await call('maintenance', obs)).status, 401);
  const backup = await json(call('maintenance', admin));
  assert.equal(backup.catalog.tracks.length, 3);
  assert.equal((await call('maintenance', admin, { type: 'backup', data: backup })).status, 400);
  await json(call('maintenance', admin, { type: 'backup', data: backup, authorizedForPlayback: true }));
  const before = storage.version;
  await json(call('ended', obs, { id: 'stale' }));
  assert.equal(storage.version, before);
  await json(call('ended', obs, { id: ranked.current.id }));
  assert.equal((await json(call('health'))).mode, 'cloud');
  assert.equal((await json(call('state', admin))).stats.played, 1);
  assert.equal(Object.hasOwn(await json(call('state')), 'stats'), false);
});
