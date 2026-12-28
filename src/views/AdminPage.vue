<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api, rememberAdminKey } from '../api.js';
import SiteHeader from '../components/SiteHeader.vue';
import CurrentTrack from '../components/CurrentTrack.vue';
import OverlaySettings from '../components/OverlaySettings.vue';
import QueuePanel from '../components/QueuePanel.vue';
import YouTubePlayer from '../components/YouTubePlayer.vue';
import { useQueue } from '../composables/useQueue.js';
import '../styles/admin.css';

const durationPresets = [
  { seconds: 180, label: 'ไม่เกิน 3 นาที' },
  { seconds: 300, label: 'ไม่เกิน 5 นาที (แนะนำ)' },
  { seconds: 600, label: 'ไม่เกิน 10 นาที' },
  { seconds: 900, label: 'ไม่เกิน 15 นาที' },
  { seconds: 1800, label: 'ไม่เกิน 30 นาที' },
];

const cookieBrowsers = [
  { value: '', label: 'ไม่ใช้ (ค่าเริ่มต้น)' },
  { value: 'edge', label: 'Microsoft Edge' },
  { value: 'chrome', label: 'Google Chrome' },
  { value: 'firefox', label: 'Mozilla Firefox' },
  { value: 'brave', label: 'Brave' },
];

const { queue, connected, start, update } = useQueue();
const cloudMode = import.meta.env.MODE === 'vercel';
const newCloudTrack = ref({ title: '', artist: '', url: '', authorizedForPlayback: false });
const access = ref('กำลังตรวจสอบสิทธิ์');
const obsKey = ref('');
const feedback = ref('');
const busy = ref(false);
const volume = ref(65);
const adjusting = ref(false);
const maxDurationSeconds = ref(300);
const playbackMode = ref('ytdlp');
const cookiesBrowser = ref('');
const ytDlpAvailable = ref(false);
const previewAdminAudio = ref(false);
const previewAdminYouTube = ref(false);
const previewAudioEl = ref(null);

const bannedTracks = computed(() => queue.value?.bannedTracks ?? []);
const bannedRequesters = computed(() => queue.value?.bannedRequesters ?? []);
const ytdlpAudioSrc = computed(() => {
  const current = queue.value?.current;
  if (!previewAdminAudio.value || !obsKey.value || !current || current.audioStatus !== 'ready') return '';
  if (queue.value?.playbackMode !== 'ytdlp' && current.track?.source === 'youtube') return '';
  return `/audio/${current.id}?key=${encodeURIComponent(obsKey.value)}`;
});

watch(() => queue.value?.volume, value => {
  if (value !== undefined && !adjusting.value) volume.value = value;
});
watch(() => queue.value?.maxDurationSeconds, value => {
  if (value !== undefined) maxDurationSeconds.value = value;
});
watch(() => queue.value?.playbackMode, value => {
  if (value !== undefined) playbackMode.value = value;
});
watch(() => queue.value?.cookiesBrowser, value => {
  if (value !== undefined) cookiesBrowser.value = value;
});

watch([previewAudioEl, ytdlpAudioSrc, () => queue.value?.paused, volume], ([audio, src, paused, vol]) => {
  if (!audio) return;
  if (!src) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    return;
  }
  const fullSrc = location.origin + src;
  if (audio.src !== fullSrc) audio.src = src;
  audio.volume = vol / 100;
  if (paused) audio.pause();
  else audio.play().catch(() => {});
}, { flush: 'post' });

async function loadAdminSettings() {
  const result = await api('admin', { auth: true });
  ytDlpAvailable.value = Boolean(result.ytDlp?.available);
  const ytText = result.ytDlp?.available
    ? `yt-dlp (${result.ytDlp.version}) พร้อมใช้งาน`
    : (result.ytDlp?.error || 'ไม่พบ yt-dlp');
  access.value = `คลังเพลง ${result.tracks} เพลง · ${cloudMode ? 'YouTube IFrame + คิวบนคลาวด์' : ytText}`;
  obsKey.value = result.obsKey;
}

async function act(action, extra = {}) {
  if (busy.value || !connected.value) return;
  busy.value = true;
  try {
    await update('admin', { auth: true, body: { action, ...extra } });
    if (action === 'scan' || action === 'addTrack') await loadAdminSettings();
    feedback.value = action === 'scan' ? 'อัปเดตคลังเพลงแล้ว' : 'บันทึกแล้ว';
    return true;
  } catch (error) {
    feedback.value = error.message;
  } finally {
    busy.value = false;
  }
}

async function addCloudTrack() {
  if (await act('addTrack', newCloudTrack.value)) {
    newCloudTrack.value = { title: '', artist: '', url: '', authorizedForPlayback: false };
  }
}

async function saveVolume() {
  adjusting.value = false;
  await act('volume', { value: volume.value });
  if (!adjusting.value) volume.value = queue.value.volume;
}

async function saveRules() {
  if (cloudMode) {
    await act('rules', { maxDurationSeconds: Number(maxDurationSeconds.value) });
    return;
  }
  await act('rules', {
    maxDurationSeconds: Number(maxDurationSeconds.value),
    playbackMode: playbackMode.value,
    cookiesBrowser: cookiesBrowser.value,
  });
}

async function autoAdvance(id, reason = '') {
  if (!id || queue.value?.current?.id !== id) return;
  try {
    await update('admin', { auth: true, body: { action: 'skip', id } });
    if (reason) feedback.value = reason;
  } catch (error) {
    feedback.value = error.message;
  }
}

async function handleEmbedBlocked(id) {
  if (!id || queue.value?.current?.id !== id) return;
  try {
    await update('admin', { auth: true, body: { action: 'fallbackAudio', id } });
    feedback.value = 'คลิปปิดการฝัง — สลับไปดึงเสียงด้วย yt-dlp แทนแล้ว';
  } catch (error) {
    feedback.value = error.message;
  }
}

onMounted(async () => {
  try {
    await loadAdminSettings();
    rememberAdminKey();
    start();
  } catch {
    access.value = 'เปิดลิงก์ Admin ที่แสดงในหน้าต่างเซิร์ฟเวอร์';
  }
});
</script>

<template>
  <SiteHeader><a class="status" href="/">หน้าขอเพลง</a></SiteHeader>
  <main class="shell">
    <div class="page-heading">
      <h1>ควบคุมเพลงในสตรีม</h1>
      <p id="access" role="status">{{ access }}</p>
    </div>
    <template v-if="queue">
      <YouTubePlayer
        v-if="previewAdminYouTube && (cloudMode || queue.playbackMode === 'iframe')"
        :key="queue.current?.id ?? 'empty'"
        :item="queue.current"
        :obs-key="obsKey"
        :paused="queue.paused"
        :volume="volume"
        :max-duration-seconds="queue.maxDurationSeconds"
        :enabled="true"
        :allow-fallback-ytdlp="!cloudMode"
        @ended="autoAdvance($event)"
        @playback-failed="autoAdvance($event, 'ข้ามรายการอัตโนมัติ: ตัวเล่น YouTube หยุดทำงาน (รหัส 5)')"
        @too-long="autoAdvance($event.id, 'ข้ามเพลงอัตโนมัติ: คลิปยาวเกิน ' + Math.floor(queue.maxDurationSeconds / 60) + ' นาที')"
        @embed-blocked="handleEmbedBlocked($event)"
        @player-error="feedback = $event.message"
      />
      <div id="controls" class="columns">
        <section class="panel">
          <h2>เพลงบนสตรีม</h2>
          <CurrentTrack :item="queue.current" />
          <div class="actions">
            <button id="pause" type="button" :disabled="busy || !connected" @click="act(queue.paused ? 'resume' : 'pause')">
              {{ queue.paused ? 'เล่นต่อ' : 'หยุดชั่วคราว' }}
            </button>
            <button id="skip" type="button" :disabled="busy || !connected || !queue.current"
              @click="act('skip', { id: queue.current.id })">
              ข้ามเพลง
            </button>
            <button v-if="queue.current?.audioStatus === 'error'" id="retry-audio" type="button"
              :disabled="busy || !connected" @click="act('retryAudio', { id: queue.current.id })">
              ลองดึงเสียงใหม่
            </button>
            <button v-if="queue.current?.track?.source === 'youtube'" id="ban-current" type="button"
              class="danger-btn" :disabled="busy || !connected"
              @click="act('banTrack', { id: queue.current.id })">
              แบนเพลงนี้
            </button>
            <button v-if="queue.current?.name" id="ban-current-requester" type="button"
              class="danger-btn" :disabled="busy || !connected"
              @click="act('banRequester', { name: queue.current.name })">
              แบนผู้ขอ
            </button>
          </div>
          <label class="volume">
            <span>ระดับเสียง <output id="volume-label" for="volume">{{ volume }}%</output></span>
            <input id="volume" v-model.number="volume" type="range" min="0" max="100"
              :disabled="busy || !connected" @input="adjusting = true" @change="saveVolume">
          </label>
          <div class="actions">
            <button id="accept" type="button" :disabled="busy || !connected" @click="act('toggle')">
              {{ queue.accepting ? 'ปิดรับคำขอ' : 'เปิดรับคำขอ' }}
            </button>
            <button v-if="!cloudMode" id="scan" type="button" :disabled="busy || !connected" @click="act('scan')">สแกนคลังเพลง</button>
          </div>
          <div v-if="cloudMode || queue.playbackMode === 'iframe'" class="admin-preview-audio">
            <label class="preview-toggle">
              <input v-model="previewAdminYouTube" type="checkbox">
              เปิดเล่น YouTube ในหน้า Admin ด้วย (ปิดไว้เมื่อใช้เสียงจาก Browser Source /obs เพื่อกันเสียงซ้อน)
            </label>
          </div>
          <div v-if="(cloudMode && queue.current?.track?.source !== 'youtube') || queue.playbackMode === 'ytdlp'" class="admin-preview-audio">
            <label class="preview-toggle">
              <input v-model="previewAdminAudio" type="checkbox">
              ฟังเสียงตัวอย่างในหน้า Admin ด้วย (ปิดไว้เมื่อเปิด OBS เพื่อกันเสียงซ้อน)
            </label>
            <audio v-show="ytdlpAudioSrc" ref="previewAudioEl" controls class="yt-fallback-audio"
              @ended="cloudMode && ytdlpAudioSrc && autoAdvance(queue.current?.id)"></audio>
          </div>
          <p id="feedback" class="feedback" role="status">{{ connected ? feedback : 'กำลังเชื่อมต่อใหม่' }}</p>
        </section>
        <QueuePanel :items="queue.pending" editable bannable :busy="busy || !connected"
          @remove="act('remove', { id: $event })"
          @ban-track="act('banTrack', { id: $event.id })"
          @ban-requester="act('banRequester', { name: $event })" />
      </div>

      <section v-if="cloudMode" class="panel rules-panel" aria-labelledby="cloud-library-title">
        <h2 id="cloud-library-title">เพิ่มเพลงเข้าคลัง (ลิงก์ไฟล์เสียง HTTPS โดยตรง)</h2>
        <form @submit.prevent="addCloudTrack">
          <div class="rules-grid">
            <label class="rule-field">ชื่อเพลง<input v-model.trim="newCloudTrack.title" required maxlength="160"></label>
            <label class="rule-field">ศิลปิน<input v-model.trim="newCloudTrack.artist" maxlength="120"></label>
            <label class="rule-field">ลิงก์ HTTPS ของไฟล์เสียง<input v-model.trim="newCloudTrack.url" type="url" required maxlength="2000"></label>
          </div>
          <label class="preview-toggle"><input v-model="newCloudTrack.authorizedForPlayback" type="checkbox" required>ฉันมีสิทธิ์ใช้เสียงนี้ในการสตรีม</label>
          <button type="submit" :disabled="busy || !connected">เพิ่มเพลง</button>
        </form>
      </section>
      <section class="panel rules-panel" aria-labelledby="rules-title">
        <h2 id="rules-title">{{ cloudMode ? 'กติกาการขอเพลง' : 'กติกาการขอเพลงและโหมดเล่น YouTube' }}</h2>
        <div class="rules-grid">
          <label class="rule-field">
            <span>ความยาวเพลงสูงสุด (Max Video Length)</span>
            <select id="max-duration" v-model.number="maxDurationSeconds" :disabled="busy || !connected" @change="saveRules">
              <option v-for="preset in durationPresets" :key="preset.seconds" :value="preset.seconds">
                {{ preset.label }}
              </option>
            </select>
          </label>
          <label v-if="!cloudMode" class="rule-field">
            <span>ตัวเล่นเพลง YouTube</span>
            <select id="playback-mode" v-model="playbackMode" :disabled="busy || !connected" @change="saveRules">
              <option value="ytdlp" :disabled="!ytDlpAvailable">
                ดึงเสียงด้วย yt-dlp โดยตรง (ไม่สนข้อจำกัด Embed · แนะนำ){{ ytDlpAvailable ? '' : ' · ไม่พบ yt-dlp' }}
              </option>
              <option value="iframe">ฝังตัวเล่น YouTube บนหน้า Admin (สลับไป yt-dlp อัตโนมัติถ้าคลิปห้ามฝัง)</option>
            </select>
          </label>
          <label v-if="!cloudMode" class="rule-field">
            <span>Cookies เบราว์เซอร์สำหรับ yt-dlp (กรณี YouTube ถามยืนยันตัวตน)</span>
            <select id="cookies-browser" v-model="cookiesBrowser" :disabled="busy || !connected" @change="saveRules">
              <option v-for="browser in cookieBrowsers" :key="browser.value" :value="browser.value">
                {{ browser.label }}
              </option>
            </select>
          </label>
        </div>

        <div v-if="bannedTracks.length || bannedRequesters.length" class="ban-lists">
          <div v-if="bannedTracks.length">
            <h3>เพลงที่ถูกแบน ({{ bannedTracks.length }})</h3>
            <ul class="ban-list">
              <li v-for="entry in bannedTracks" :key="entry.videoId">
                <span>{{ entry.title }} <small v-if="entry.artist">· {{ entry.artist }}</small></span>
                <button type="button" :disabled="busy || !connected"
                  @click="act('unbanTrack', { videoId: entry.videoId })">ปลดแบน</button>
              </li>
            </ul>
          </div>
          <div v-if="bannedRequesters.length">
            <h3>ผู้ขอที่ถูกแบน ({{ bannedRequesters.length }})</h3>
            <ul class="ban-list">
              <li v-for="name in bannedRequesters" :key="name">
                <span>{{ name }}</span>
                <button type="button" :disabled="busy || !connected"
                  @click="act('unbanRequester', { name })">ปลดแบน</button>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </template>
    <OverlaySettings v-if="obsKey" :obs-key="obsKey" :current="queue?.current" :paused="queue?.paused" />
  </main>
</template>
