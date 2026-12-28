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
const matches = computed(() => {
  const query = search.value.trim().toLocaleLowerCase('th');
  return props.tracks.filter(track => (track.title + ' ' + track.artist).toLocaleLowerCase('th').includes(query));
});
</script>

<template>
  <label class="search">
    <span>ค้นหาเพลง</span>
    <input id="search" v-model="search" type="search" placeholder="ชื่อเพลงหรือศิลปิน">
  </label>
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
    </li>
  </ul>
</template>
