<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { accessKey } from '../api.js';
import ObsWidget from '../components/ObsWidget.vue';
import YouTubePlayer from '../components/YouTubePlayer.vue';
import { useQueue } from '../composables/useQueue.js';
import { usePlayback } from '../composables/usePlayback.js';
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
const usesYouTubeIframe = computed(() => (
  usesQueue && queueItem.value?.track?.source === 'youtube' && queue.value?.playbackMode !== 'ytdlp'
));

const widgetStatus = computed(() => {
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

async function handleYouTubeEnded(id) {
  if (!id || queueItem.value?.id !== id) return;
  try {
    await update('ended', { auth: true, body: { id } });
  } catch {
    connected.value = false;
  }
}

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
      :layout="settings.layout" :show-requester="Boolean(queueItem) && settings.showRequester">
      <button v-if="showRetryButton" id="retry" type="button" @click="handleRetry">เล่นเพลง</button>
    </ObsWidget>
  </main>
  <YouTubePlayer
    v-if="usesQueue && accessKey && queue?.playbackMode !== 'ytdlp'"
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
