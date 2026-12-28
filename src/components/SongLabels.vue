<script setup>
import { t } from '../locale.js';
import { computed } from 'vue';

const props = defineProps({
  track: { type: Object, required: true },
  requester: { type: String, default: '' },
  extra: { type: String, default: '' },
});

const durationText = computed(() => {
  const total = props.track.duration;
  if (!Number.isFinite(total) || total <= 0) return '';
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
});

const details = computed(() => [
  props.track.artist,
  durationText.value,
  props.requester && t('ขอโดย {name}', { name: props.requester }),
  props.extra,
].filter(Boolean).join(' · '));
</script>

<template>
  <span class="song-labels">
    <strong>{{ track.title }}</strong>
    <small v-if="details">{{ details }}</small>
  </span>
</template>
