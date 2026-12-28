<script setup>
defineProps({
  queue: { type: Object, required: true },
  disabled: Boolean,
  feedback: { type: String, default: '' },
});
defineEmits(['control']);
</script>

<template>
  <section class="panel" aria-labelledby="viewer-controls-title">
    <h2 id="viewer-controls-title">ควบคุมเพลง</h2>
    <div class="viewer-control-actions">
      <button type="button" :disabled="disabled" @click="$emit('control', queue.paused ? 'resume' : 'pause')">
        {{ queue.paused ? 'เล่นต่อ' : 'หยุดชั่วคราว' }}
      </button>
      <button type="button" :disabled="disabled || !queue.current" @click="$emit('control', 'skip')">ข้ามเพลง</button>
    </div>
    <p v-if="feedback" class="feedback" role="status">{{ feedback }}</p>
  </section>
</template>
