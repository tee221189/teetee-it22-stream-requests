<script setup>
import { computed, onMounted, ref } from 'vue';
import { accessKey } from '../api.js';
import ObsWidget from '../components/ObsWidget.vue';
import { useQueue } from '../composables/useQueue.js';
import { usePlayback } from '../composables/usePlayback.js';
import { useVirtualDj } from '../composables/useVirtualDj.js';
import { readOverlaySettings } from '../overlaySettings.js';
import '../styles/obs.css';

const player = ref(null);
const settings = readOverlaySettings(location.search);
const usesVirtualDj = settings.source === 'virtualdj';
const usesQueue = !usesVirtualDj;
const { queue, connected, start, update } = useQueue();
const { status, playbackError, ended, fileError, retry } = usePlayback(player, queue, connected, update);
const { item: virtualDjItem, start: startVirtualDj } = useVirtualDj(() => settings.source !== 'queue');
const queueItem = computed(() => usesQueue ? queue.value?.current : null);
const item = computed(() => queueItem.value ?? virtualDjItem.value);
onMounted(() => {
  if (!accessKey) return;
  if (usesQueue) start();
  if (settings.source !== 'queue') startVirtualDj();
});
</script>

<template>
  <main v-show="item" id="overlay">
    <ObsWidget v-if="item" :item="item" :status="queueItem ? status : 'VirtualDJ · เพลงล่าสุด'"
      :layout="settings.layout" :show-requester="Boolean(queueItem) && settings.showRequester">
      <button v-if="queueItem && playbackError && !queue?.paused" id="retry" type="button" @click="retry">เล่นเพลง</button>
    </ObsWidget>
  </main>
  <audio v-if="!usesVirtualDj" id="player" ref="player" preload="auto" @ended="ended" @error="fileError"></audio>
</template>
