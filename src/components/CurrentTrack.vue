<script setup>
import { computed } from 'vue';

const props = defineProps({
  item: { type: Object, default: null },
});

const metadata = computed(() => {
  if (!props.item) return '';
  const statusLabel = props.item.audioStatus === 'error'
    ? (props.item.audioError || 'เตรียมเสียงไม่สำเร็จ')
    : (props.item.audioStatus === 'preparing' ? 'กำลังเตรียมเสียง' : '');
  return [
    props.item.track.artist,
    'ขอโดย ' + props.item.name,
    statusLabel,
  ].filter(Boolean).join(' · ');
});
</script>

<template>
  <div class="current-track">
    <strong id="track-title">{{ item?.track.title ?? 'ยังไม่มีเพลง' }}</strong>
    <p v-if="item" id="track-meta" class="muted">{{ metadata }}</p>
  </div>
</template>
