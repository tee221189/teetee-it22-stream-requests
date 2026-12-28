<script setup>
import { t } from '../locale.js';
import { computed, onScopeDispose, ref } from 'vue';
import { api } from '../api.js';
import SongLabels from './SongLabels.vue';

const props = defineProps({
  selected: { type: String, default: '' },
  maxDurationSeconds: { type: Number, default: 300 },
  bannedVideoIds: { type: Array, default: () => [] },
});
const emit = defineEmits(['select']);

const query = ref('');
const results = ref([]);
const loading = ref(false);
const error = ref('');
const searched = ref(false);
let activeController = null;

const maxMinutes = computed(() => Math.max(1, Math.floor(props.maxDurationSeconds / 60)));

function isBanned(track) {
  return Boolean(track.banned) || props.bannedVideoIds.includes(track.videoId);
}

async function runSearch() {
  const trimmed = query.value.trim();
  if (!trimmed) {
    error.value = 'กรุณาใส่ชื่อเพลง ศิลปิน หรือลิงก์ YouTube';
    return;
  }
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  loading.value = true;
  error.value = '';
  searched.value = true;
  try {
    results.value = await api('youtube/search?q=' + encodeURIComponent(trimmed), { signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) return;
    results.value = [];
    error.value = err.message || 'ค้นหาจาก YouTube ไม่สำเร็จ';
  } finally {
    if (activeController === controller) {
      activeController = null;
      loading.value = false;
    }
  }
}

onScopeDispose(() => activeController?.abort());
</script>

<template>
  <div class="youtube-search">
    <label class="search" for="youtube-search">
      <span>{{ t('ค้นหาจาก YouTube (ความยาวสูงสุด {minutes} นาที)', { minutes: maxMinutes }) }}</span>
      <div class="yt-search-row">
        <input id="youtube-search" v-model="query" type="search"
          :placeholder="t('ชื่อเพลง ศิลปิน หรือวางลิงก์ YouTube')"
          @keydown.enter.prevent="runSearch">
        <button id="youtube-search-btn" type="button" :disabled="loading" @click="runSearch">
          {{ loading ? t('กำลังค้นหา...') : t('ค้นหา') }}
        </button>
      </div>
    </label>
    <p v-if="loading" class="muted" role="status">{{ t('กำลังค้นหาเพลงจาก YouTube...') }}</p>
    <p v-else-if="error" class="muted" role="status">{{ t(error) }}</p>
    <p v-else-if="searched && !results.length" class="muted" role="status">{{ t('ไม่พบเพลงที่ตรงกับคำค้นหา (หรือยาวเกิน {minutes} นาที)', { minutes: maxMinutes }) }}</p>
    <ul v-if="results.length && !loading" id="youtube-results" class="library-list">
      <li v-for="track in results" :key="track.id">
        <button type="button" class="song-row song-option"
          :disabled="isBanned(track)"
          :aria-pressed="selected === track.id"
          @click="!isBanned(track) && emit('select', track)">
          <span class="note" aria-hidden="true">▶</span>
          <SongLabels :track="track" :extra="isBanned(track) ? t('ถูกแบน') : ''" />
          <span class="select-icon" aria-hidden="true">{{ isBanned(track) ? '×' : '+' }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
