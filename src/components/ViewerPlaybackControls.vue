<script setup>
import { t } from '../locale.js';
defineProps({
  queue: { type: Object, required: true },
  disabled: Boolean,
  feedback: { type: String, default: '' },
});
defineEmits(['control']);
</script>

<template>
  <section class="panel" aria-labelledby="viewer-controls-title">
    <h2 id="viewer-controls-title">{{ t('ควบคุมเพลง') }}</h2>
    <div class="viewer-control-actions">
      <button type="button" :disabled="disabled" @click="$emit('control', queue.paused ? 'resume' : 'pause')">
        {{ queue.paused ? t('เล่นต่อ') : t('หยุดชั่วคราว') }}
      </button>
      <button type="button" :disabled="disabled || !queue.current" @click="$emit('control', 'skip')">{{ t('ข้ามเพลง') }}</button>
    </div>
    <p v-if="feedback" class="feedback" role="status">{{ t(feedback) }}</p>
  </section>
</template>
