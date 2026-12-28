<script setup>
import { t } from '../locale.js';
import { computed, ref } from 'vue';
import SongLabels from './SongLabels.vue';

const props = defineProps({
  tracks: { type: Array, required: true },
  selected: { type: String, default: '' },
  loading: Boolean,
  unavailable: Boolean,
});
defineEmits(['select']);
const search = ref('');
const artist = ref('');
const order = ref('default');
const favoritesOnly = ref(false);
const durationFilter = ref('any');
const reverse = ref(false);
const favorites = ref([]);
try {
  const saved = JSON.parse(localStorage.getItem('teetee.libraryFavorites') || '[]');
  if (Array.isArray(saved)) favorites.value = saved.filter(id => typeof id === 'string').slice(0, 2000);
} catch {}
function toggleFavorite(id) {
  favorites.value = favorites.value.includes(id) ? favorites.value.filter(value => value !== id) : [...favorites.value, id].slice(-2000);
  try { localStorage.setItem('teetee.libraryFavorites', JSON.stringify(favorites.value)); } catch {}
}
const normalize = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase('th');
const favoriteIds = computed(() => new Set(favorites.value));
const collator = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });
const artists = computed(() => [...new Set(props.tracks.map(t => t.artist).filter(Boolean))].sort(collator.compare));
const matches = computed(() => {
  const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
  const result = props.tracks.filter(track => {
    if (favoritesOnly.value && !favoriteIds.value.has(track.id)) return false;
    if (artist.value && track.artist !== artist.value) return false;
    if (durationFilter.value === 'short' && !(track.duration > 0 && track.duration <= 180)) return false;
    if (durationFilter.value === 'long' && !(track.duration > 180)) return false;
    if (durationFilter.value === 'unknown' && track.duration) return false;
    const label = normalize(track.title) + ' ' + normalize(track.artist);
    return terms.every(term => label.includes(term));
  });
  if (order.value !== 'default') result.sort((a, b) => collator.compare(a[order.value] ?? '', b[order.value] ?? ''));
  if (reverse.value) result.reverse();
  return result;
});
</script>

<template>
  <label class="search">
    <span>{{ t('ค้นหาเพลง') }}</span>
    <input id="search" v-model="search" type="search" :placeholder="t('ชื่อเพลงหรือศิลปิน')">
  </label>
  <label class="search"><span>{{ t('ศิลปิน') }}</span><select v-model="artist" :aria-label="t('ศิลปิน')"><option value="">{{ t('ทั้งหมด') }}</option><option v-for="name in artists" :key="name" :value="name">{{ name }}</option></select></label>
  <label class="search"><span>{{ t('เรียงตาม') }}</span><select v-model="order" :aria-label="t('เรียงตาม')"><option value="default">{{ t('ค่าเริ่มต้น') }}</option><option value="title">{{ t('ชื่อเพลง') }}</option><option value="artist">{{ t('ศิลปิน') }}</option></select></label>
  <label class="search"><span>{{ t('กรองตามความยาว') }}</span><select v-model="durationFilter" :aria-label="t('กรองตามความยาว')">
    <option value="any">{{ t('ทั้งหมด') }}</option>
    <option value="short">{{ t('ไม่เกิน 3 นาที') }}</option>
    <option value="long">{{ t('เกิน 3 นาที') }}</option>
    <option value="unknown">{{ t('ไม่ระบุความยาว') }}</option>
  </select></label>
  <label class="library-toggle"><input type="checkbox" v-model="reverse">{{ t('กลับลำดับ') }}</label>
  <label class="library-toggle"><input type="checkbox" v-model="favoritesOnly"> {{ t('แสดงเฉพาะเพลงโปรด') }}</label>
  <p class="muted" aria-live="polite">{{ matches.length }} / {{ tracks.length }} {{ t('เพลง') }}</p>
  <p v-if="loading" class="muted" role="status">{{ t('กำลังโหลดคลังเพลง') }}</p>
  <p v-else-if="unavailable" class="muted" role="status">{{ t('เชื่อมต่อคลังเพลงไม่ได้') }}</p>
  <p v-else-if="!matches.length" class="muted" role="status">
    {{ tracks.length ? t('ไม่พบเพลงที่ค้นหา') : t('คลังเพลงยังว่าง') }}
  </p>
  <ul v-if="matches.length" id="library" class="library-list">
    <li v-for="track in matches" :key="track.id">
      <button type="button" class="song-row song-option" :aria-pressed="selected === track.id" @click="$emit('select', track.id)">
        <span class="note" aria-hidden="true">♪</span>
        <SongLabels :track="track" />
        <span class="select-icon" aria-hidden="true">+</span>
      </button>
      <button type="button" :aria-pressed="favoriteIds.has(track.id)" :aria-label="t(favoriteIds.has(track.id) ? 'นำออกจากเพลงโปรด {title}' : 'เพิ่มเพลงโปรด {title}', { title: track.title })" @click="toggleFavorite(track.id)">{{ favoriteIds.has(track.id) ? '★' : '☆' }}</button>
    </li>
  </ul>
</template>
