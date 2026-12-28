<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { accessKey, api } from '../api.js';
import { usePoll } from '../composables/usePoll.js';
import { useQueue } from '../composables/useQueue.js';
import SiteHeader from '../components/SiteHeader.vue';
import CurrentTrack from '../components/CurrentTrack.vue';
import QueuePanel from '../components/QueuePanel.vue';
import SongLibrary from '../components/SongLibrary.vue';
import YouTubeSearch from '../components/YouTubeSearch.vue';
import RequestForm from '../components/RequestForm.vue';
import ViewerPlaybackControls from '../components/ViewerPlaybackControls.vue';
import '../styles/viewer.css';

const { queue, connected, adminAvailable, start: startQueue, update } = useQueue();
const hostedViewer = import.meta.env.MODE === 'vercel';
const tracks = ref([]);
const sourceTab = ref(hostedViewer ? 'local' : 'youtube');
const selectedTrack = ref(null);
const loading = ref(true);
const unavailable = ref(false);
const busy = ref(false);
const feedback = ref('');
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
  if (!queue.value) return 'กำลังเชื่อมต่อ';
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
    const body = selectedTrack.value.source === 'youtube'
      ? { youtube: selectedTrack.value, name }
      : { id: selectedTrack.value.id, name };
    await update('request', { body });
    selectedTrack.value = null;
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
      <a v-if="adminAvailable" href="/admin" class="status">{{ canControl ? 'ตั้งค่า OBS และคิว' : 'ควบคุมเพลง' }}</a>
      <span id="status" class="status" :class="{ open: accepting }">{{ status }}</span>
    </div>
  </SiteHeader>
  <main class="shell">
    <img class="banner" src="/assets/banner.png" alt="TEETEE IT22 กับแมวส้มหูฟังในห้องสตรีม" width="1865" height="544">
    <div class="page-heading">
      <h1>ขอเพลงระหว่างสตรีม<span aria-hidden="true"> ♪</span></h1>
      <p v-if="hostedViewer">เลือกเพลงจากคลัง แล้วส่งเข้าคิวให้เปิดในไลฟ์</p>
      <p v-else>ค้นหาเพลงจาก YouTube หรือเลือกจากคลัง แล้วส่งเข้าคิวให้เปิดในไลฟ์</p>
    </div>
    <div class="columns">
      <section class="panel" aria-labelledby="library-title">
        <div class="library-header">
          <h2 id="library-title">เลือกเพลง</h2>
          <div v-if="!hostedViewer" class="source-tabs" role="tablist" aria-label="แหล่งเพลง">
            <button type="button" role="tab" class="source-tab" :aria-selected="sourceTab === 'youtube'"
              @click="sourceTab = 'youtube'">
              YouTube
            </button>
            <button type="button" role="tab" class="source-tab" :aria-selected="sourceTab === 'local'"
              @click="sourceTab = 'local'">
              คลังเพลง <span class="count">{{ tracks.length }}</span>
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
            <h2 id="now-title">เพลงบนสตรีม</h2>
            <CurrentTrack :item="queue?.current" />
          </div>
        </section>
        <ViewerPlaybackControls v-if="canControl && queue" :queue="queue" :disabled="controlling || !connected"
          :feedback="controlFeedback" @control="control" />
        <QueuePanel :items="queue?.pending ?? []" />
      </aside>
    </div>
  </main>
</template>
