<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { accessKey } from '../api.js';
import ObsWidget from '../components/ObsWidget.vue';
import YouTubePlayer from '../components/YouTubePlayer.vue';
import { useQueue } from '../composables/useQueue.js';
import { usePlayback } from '../composables/usePlayback.js';
import { useMediaProgress } from '../composables/useMediaProgress.js';
import { t } from '../locale.js';
import { useVirtualDj } from '../composables/useVirtualDj.js';
import { readOverlaySettings } from '../overlaySettings.js';
import '../styles/obs.css';

const player = ref(null);
const ytPlayer = ref(null);
const ytState = ref({ state: 'loading', message: '' });
const settings = readOverlaySettings(location.search);
const usesVirtualDj = settings.source === 'virtualdj';
const usesQueue = !usesVirtualDj;
const { queue, connected, start, update } = useQueue();
const { status, playbackError, ended, fileError, retry } = usePlayback(player, queue, connected, update);
const { item: virtualDjItem, start: startVirtualDj } = useVirtualDj(() => settings.source !== 'queue');
const queueItem = computed(() => usesQueue ? queue.value?.current : null);
const item = computed(() => queueItem.value ?? virtualDjItem.value);
const progress = useMediaProgress(player, ytPlayer, queueItem);
const pendingEnd = ref('');
let reporting = false;
const usesYouTubeIframe = computed(() => (
  usesQueue && queueItem.value?.track?.source === 'youtube' && queue.value?.playbackMode !== 'ytdlp'
));

const widgetStatus = computed(() => {
  if (usesQueue && !connected.value) return 'กำลังเชื่อมต่อคิว';
  if (!queueItem.value) return 'VirtualDJ · เพลงล่าสุด';
  if (usesYouTubeIframe.value) {
    if (queue.value?.paused) return 'พักเพลง';
    if (!connected.value) return 'กำลังเชื่อมต่อคิว';
    if (ytState.value.state === 'playing') return 'กำลังเล่น';
    if (ytState.value.state === 'blocked' || ytState.value.state === 'error') {
      return ytState.value.message || 'กดเล่นเพื่อเปิดเสียง';
    }
    return 'กำลังโหลดเพลง';
  }
  return status.value;
});

const showRetryButton = computed(() => {
  if (!queueItem.value || queue.value?.paused) return false;
  if (usesYouTubeIframe.value) return ytState.value.state === 'blocked';
  return Boolean(playbackError.value);
});

watch(() => queueItem.value?.id, () => {
  ytState.value = { state: 'loading', message: '' };
});

async function reportYouTubeEnded() {
  const id = pendingEnd.value;
  if (reporting || !connected.value || !id) return;
  if (queueItem.value?.id !== id) {
    pendingEnd.value = '';
    return;
  }
  reporting = true;
  try {
    await update('ended', { auth: true, body: { id } });
    pendingEnd.value = '';
  } catch {
    connected.value = false;
  } finally {
    reporting = false;
  }
}

function handleYouTubeEnded(id) {
  if (!id || queueItem.value?.id !== id) return;
  pendingEnd.value = id;
  void reportYouTubeEnded();
}

watch(connected, value => { if (value) void reportYouTubeEnded(); });

function handleRetry() {
  if (usesYouTubeIframe.value) {
    ytPlayer.value?.forceStartPlayback?.();
    return;
  }
  retry();
}

onMounted(() => {
  if (!accessKey) return;
  if (usesQueue) start();
  if (settings.source !== 'queue') startVirtualDj();
});
</script>

<template>
  <main v-show="item" id="overlay">
    <ObsWidget v-if="item" :item="item" :status="widgetStatus"
      :settings="settings" :show-requester="Boolean(queueItem) && settings.showRequester"
      :next="usesQueue ? queue?.pending?.[0] : null" :progress="queueItem ? progress : null">
      <button v-if="showRetryButton" id="retry" type="button" @click="handleRetry">{{ t('เล่นเพลง') }}</button>
    </ObsWidget>
  </main>
  <YouTubePlayer
    v-if="usesYouTubeIframe && accessKey"
    :key="queueItem.id"
    ref="ytPlayer"
    headless
    :item="queueItem"
    :obs-key="accessKey"
    :paused="Boolean(queue?.paused)"
    :volume="queue?.volume ?? 65"
    :max-duration-seconds="queue?.maxDurationSeconds ?? 300"
    :enabled="true"
    :allow-fallback-ytdlp="false"
    @ended="handleYouTubeEnded"
    @playback-failed="handleYouTubeEnded"
    @too-long="handleYouTubeEnded($event.id)"
    @status-change="ytState = $event"
  />
  <audio v-if="!usesVirtualDj" id="player" ref="player" preload="auto" @ended="ended" @error="fileError"></audio>
</template>
