<script setup>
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
    <p class="selection">{{ track ? 'เพลงที่เลือก · ' + track.title : 'เลือกเพลงจากรายการด้านบน' }}</p>
    <div class="form-row">
      <label>
        <span>ชื่อที่จะแสดงในไลฟ์</span>
        <input id="requester" v-model="requester" maxlength="64" placeholder="ชื่อเล่นของคุณ" required>
      </label>
      <button class="primary" type="submit" :disabled="!track || !enabled || busy">ส่งคำขอเพลง</button>
    </div>
    <p id="feedback" class="feedback" role="status">{{ feedback }}</p>
  </form>
</template>
