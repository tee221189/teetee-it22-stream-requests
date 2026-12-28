<script setup>
import { t } from '../locale.js';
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
    props.item.name ? t('ขอโดย {name}', { name: props.item.name }) : '',
    t(statusLabel),
  ].filter(Boolean).join(' · ');
});
</script>

<template>
  <div class="current-track">
    <strong id="track-title">{{ item?.track.title ?? t('ยังไม่มีเพลง') }}</strong>
    <p v-if="item" id="track-meta" class="muted">{{ metadata }}</p>
  </div>
</template>
