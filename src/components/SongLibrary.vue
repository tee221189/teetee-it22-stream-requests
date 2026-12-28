<script setup>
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
const artists = computed(() => [...new Set(props.tracks.map(t => t.artist).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'th')));
const matches = computed(() => {
  const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
  const result = props.tracks.filter(track => (!favoritesOnly.value || favorites.value.includes(track.id)) && (!artist.value || track.artist === artist.value) && terms.every(term => normalize(`${track.title ?? ''} ${track.artist ?? ''}`).includes(term)));
  if (order.value !== 'default') result.sort((a,b) => String(a[order.value] ?? '').localeCompare(String(b[order.value] ?? ''), 'th'));
  return result;
});
</script>

<template>
  <label class="search">
    <span>ค้นหาเพลง</span>
    <input id="search" v-model="search" type="search" placeholder="ชื่อเพลงหรือศิลปิน">
  </label>
  <label class="search"><span>ศิลปิน</span><select v-model="artist"><option value="">ทั้งหมด</option><option v-for="name in artists" :key="name" :value="name">{{ name }}</option></select></label>
  <label class="search"><span>เรียงตาม</span><select v-model="order"><option value="default">ค่าเริ่มต้น</option><option value="title">ชื่อเพลง</option><option value="artist">ศิลปิน</option></select></label>
  <label><input type="checkbox" v-model="favoritesOnly"> แสดงเฉพาะเพลงโปรด</label>
  <p class="muted" aria-live="polite">{{ matches.length }} / {{ tracks.length }} เพลง</p>
  <p v-if="loading" class="muted" role="status">กำลังโหลดคลังเพลง</p>
  <p v-else-if="unavailable" class="muted" role="status">เชื่อมต่อคลังเพลงไม่ได้</p>
  <p v-else-if="!matches.length" class="muted" role="status">
    {{ tracks.length ? 'ไม่พบเพลงที่ค้นหา' : 'คลังเพลงยังว่าง' }}
  </p>
  <ul v-if="matches.length" id="library" class="library-list">
    <li v-for="track in matches" :key="track.id">
      <button type="button" class="song-row song-option" :aria-pressed="selected === track.id" @click="$emit('select', track.id)">
        <span class="note" aria-hidden="true">♪</span>
        <SongLabels :track="track" />
        <span class="select-icon" aria-hidden="true">+</span>
      </button>
      <button type="button" :aria-pressed="favorites.includes(track.id)" :aria-label="(favorites.includes(track.id) ? 'นำออกจากเพลงโปรด ' : 'เพิ่มเพลงโปรด ') + track.title" @click="toggleFavorite(track.id)">{{ favorites.includes(track.id) ? '★' : '☆' }}</button>
    </li>
  </ul>
</template>
