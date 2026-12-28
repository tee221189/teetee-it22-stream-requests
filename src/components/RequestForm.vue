<script setup>
import { t } from '../locale.js';
import { ref } from 'vue';

defineProps({
  track: { type: Object, default: null },
  enabled: Boolean,
  busy: Boolean,
  feedback: { type: String, default: '' },
});
defineEmits(['send']);
const requester = ref('');
</script>

<template>
  <form id="request-form" @submit.prevent="$emit('send', requester)">
    <p class="selection">{{ track ? t('เพลงที่เลือก · {title}', { title: track.title }) : t('เลือกเพลงจากรายการด้านบน') }}</p>
    <div class="form-row">
      <label>
        <span>{{ t('ชื่อที่จะแสดงในไลฟ์') }}</span>
        <input id="requester" v-model="requester" maxlength="64" :placeholder="t('ชื่อเล่นของคุณ')" required>
      </label>
      <button class="primary" type="submit" :disabled="!track || !enabled || busy">{{ t('ส่งคำขอเพลง') }}</button>
    </div>
    <p id="feedback" class="feedback" role="status">{{ t(feedback) }}</p>
  </form>
</template>
