<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { accessKey, api } from '../api.js';
import { t, language } from '../locale.js';
import { usePoll } from '../composables/usePoll.js';
import { useQueue } from '../composables/useQueue.js';
import { useRequestNotices } from '../composables/useRequestNotices.js';
import SiteHeader from '../components/SiteHeader.vue';
import CurrentTrack from '../components/CurrentTrack.vue';
import QueuePanel from '../components/QueuePanel.vue';
import SongLibrary from '../components/SongLibrary.vue';
import YouTubeSearch from '../components/YouTubeSearch.vue';
import RequestForm from '../components/RequestForm.vue';
import ViewerPlaybackControls from '../components/ViewerPlaybackControls.vue';
import '../styles/viewer.css';

const { queue, connected, checked, adminAvailable, start: startQueue, update } = useQueue();
const tracks = ref([]);
const sourceTab = ref('youtube');
const selectedTrack = ref(null);
const loading = ref(true);
const unavailable = ref(false);
const busy = ref(false);
const feedback = ref('');
const { history, notice, clearHistory, recordRequest, desktopSupported, desktopEnabled, enableDesktop } = useRequestNotices(queue);
const voting = ref(false);

async function vote({ id, selected }) {
  if (voting.value || !connected.value) return;
  voting.value = true;
  try {
    await update('vote', { auth: Boolean(accessKey), body: { id, selected } });
  } catch (error) {
    feedback.value = error.message;
  } finally {
    voting.value = false;
  }
}
const canControl = ref(false);
const controlling = ref(false);
const controlFeedback = ref('');
const selectedId = computed(() => selectedTrack.value?.id ?? '');
const bannedVideoIds = computed(() => {
  if (Array.isArray(queue.value?.bannedVideoIds)) return queue.value.bannedVideoIds;
  return (queue.value?.bannedTracks ?? []).map(entry => entry.videoId);
});
const maxDurationSeconds = computed(() => queue.value?.maxDurationSeconds ?? 300);
const accepting = computed(() => connected.value && Boolean(queue.value?.accepting));
const status = computed(() => {
  if (!queue.value && !checked.value) return 'กำลังเชื่อมต่อ';
  if (!connected.value) return 'กำลังเชื่อมต่อใหม่';
  return accepting.value ? 'เปิดรับคำขอ' : 'ปิดรับคำขอ';
});

function selectLocalTrack(id) {
  selectedTrack.value = tracks.value.find(track => track.id === id) ?? null;
}

function selectYouTubeTrack(track) {
  selectedTrack.value = track ?? null;
}

const startLibrary = usePoll(async signal => {
  try {
    tracks.value = await api('library', { signal });
    unavailable.value = false;
  } catch {
    if (!signal.aborted) unavailable.value = true;
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}, 5000);

watch(adminAvailable, async available => {
  if (!available || !accessKey) return;
  try {
    await api('admin', { auth: true });
    canControl.value = true;
  } catch {
    canControl.value = false;
  }
});

async function control(action) {
  if (!canControl.value || !connected.value || controlling.value) return;
  const currentId = queue.value?.current?.id;
  if (action === 'skip' && !currentId) return;
  controlling.value = true;
  controlFeedback.value = '';
  try {
    await update('admin', { auth: true, body: { action, id: currentId } });
  } catch (error) {
    controlFeedback.value = error.message;
  } finally {
    controlling.value = false;
  }
}

async function send(name) {
  if (busy.value || !selectedTrack.value || !accepting.value) return;
  busy.value = true;
  feedback.value = '';
  try {
    const requestedTrack = selectedTrack.value;
    const body = requestedTrack.source === 'youtube'
      ? { youtube: requestedTrack, name }
      : { id: requestedTrack.id, name };
    const snapshot = await update('request', { auth: Boolean(accessKey), body });
    recordRequest(requestedTrack, snapshot);
    if (selectedTrack.value === requestedTrack) selectedTrack.value = null;
    feedback.value = 'ส่งเพลงเข้าคิวแล้ว';
  } catch (error) {
    feedback.value = error.message;
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  startQueue();
  startLibrary();
});
</script>

<template>
  <SiteHeader>
    <div class="viewer-header-actions">
      <a v-if="adminAvailable" href="/admin" class="status">{{ canControl ? t('ตั้งค่า OBS และคิว') : t('ควบคุมเพลง') }}</a>
      <span id="status" class="status" :class="{ open: accepting }">{{ t(status) }}</span>
    </div>
  </SiteHeader>
  <main class="shell">
    <img class="banner" src="/assets/banner.png" :alt="t('TEETEE IT22 กับแมวส้มหูฟังในห้องสตรีม')" width="1865" height="544">
    <div class="page-heading">
      <h1>{{ t('ขอเพลงระหว่างสตรีม') }}<span aria-hidden="true"> ♪</span></h1>
      <p>{{ t('ค้นหาเพลงจาก YouTube หรือเลือกจากคลัง แล้วส่งเข้าคิวให้เปิดในไลฟ์') }}</p>
    </div>
    <div class="columns">
      <section class="panel" aria-labelledby="library-title">
        <div class="library-header">
          <h2 id="library-title">{{ t('เลือกเพลง') }}</h2>
          <div class="source-tabs" role="tablist" :aria-label="t('แหล่งเพลง')">
            <button type="button" role="tab" class="source-tab" :aria-selected="sourceTab === 'youtube'"
              @click="sourceTab = 'youtube'">
              YouTube
            </button>
            <button type="button" role="tab" class="source-tab" :aria-selected="sourceTab === 'local'"
              @click="sourceTab = 'local'">
              {{ t('คลังเพลง') }} <span class="count">{{ tracks.length }}</span>
            </button>
          </div>
        </div>
        <YouTubeSearch v-if="sourceTab === 'youtube'"
          :selected="selectedId"
          :max-duration-seconds="maxDurationSeconds"
          :banned-video-ids="bannedVideoIds"
          @select="selectYouTubeTrack" />
        <SongLibrary v-else :tracks="tracks" :selected="selectedId" :loading="loading" :unavailable="unavailable"
          @select="selectLocalTrack" />
        <RequestForm :track="selectedTrack" :enabled="accepting" :busy="busy" :feedback="feedback" @send="send" />
      </section>
      <aside class="queue-column">
        <section class="panel now" aria-labelledby="now-title">
          <div class="disc" aria-hidden="true">♫</div>
          <div>
            <h2 id="now-title">{{ t('เพลงบนสตรีม') }}</h2>
            <CurrentTrack :item="queue?.current" />
          </div>
        </section>
        <ViewerPlaybackControls v-if="canControl && queue" :queue="queue" :disabled="controlling || !connected"
          :feedback="controlFeedback" @control="control" />
        <p v-if="notice" class="turn-notice panel" role="alert">{{ t('ถึงคิวเพลงของคุณแล้ว') }} · {{ notice }}</p>
        <QueuePanel :items="queue?.pending ?? []" :current="queue?.current" :paused="queue?.paused" votable
          :busy="voting || !connected" @vote="vote" />
        <section class="panel" :aria-label="t('ประวัติการขอเพลง')">
          <h2>{{ t('ประวัติการขอเพลงของคุณ') }}</h2>
          <button v-if="desktopSupported && !desktopEnabled" type="button" @click="enableDesktop">{{ t('เปิดการแจ้งเตือนบนเดสก์ท็อป') }}</button>
          <p v-if="!history.length" class="muted">{{ t('ยังไม่มีประวัติ') }}</p>
          <template v-else>
            <button type="button" @click="clearHistory">{{ t('ล้างประวัติ') }}</button>
            <ol class="request-history">
              <li v-for="(entry, index) in history" :key="entry.at + '-' + index">
                <div><strong>{{ entry.title }}</strong><small v-if="entry.artist">{{ entry.artist }}</small></div>
                <time :datetime="new Date(entry.at).toISOString()">{{ new Date(entry.at).toLocaleString(language) }}</time>
              </li>
            </ol>
          </template>
        </section>
      </aside>
    </div>
  </main>
</template>
