<script setup>
import SongLabels from './SongLabels.vue';

defineProps({
  items: { type: Array, required: true },
  editable: Boolean,
  bannable: Boolean,
  busy: Boolean,
});
defineEmits(['remove', 'banTrack', 'banRequester']);
</script>

<template>
  <section class="panel" aria-labelledby="queue-title">
    <h2 id="queue-title">คิวถัดไป <span id="count" class="count">{{ items.length }}</span></h2>
    <p v-if="!items.length" class="muted">ยังไม่มีเพลงในคิว</p>
    <ol v-else id="queue" class="queue-list">
      <li v-for="(item, index) in items" :key="item.id" class="song-row">
        <span class="position" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
        <SongLabels :track="item.track" :requester="item.name"
          :extra="item.audioStatus === 'error' ? 'เตรียมเสียงไม่สำเร็จ' : (item.audioStatus === 'preparing' ? 'กำลังเตรียมเสียง' : '')" />
        <div v-if="editable" class="queue-item-actions">
          <button type="button" :disabled="busy"
            :aria-label="'นำ ' + item.track.title + ' ออกจากคิว'" @click="$emit('remove', item.id)">
            นำออก
          </button>
          <button v-if="bannable && item.track.source === 'youtube'" type="button" class="danger-btn" :disabled="busy"
            :aria-label="'แบนเพลง ' + item.track.title" @click="$emit('banTrack', item)">
            แบนเพลง
          </button>
          <button v-if="bannable" type="button" class="danger-btn" :disabled="busy"
            :aria-label="'แบนผู้ขอ ' + item.name" @click="$emit('banRequester', item.name)">
            แบนผู้ขอ
          </button>
        </div>
      </li>
    </ol>
  </section>
</template>
