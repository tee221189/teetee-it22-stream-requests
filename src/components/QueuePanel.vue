<script setup>
import { computed, ref } from 'vue';
import SongLabels from './SongLabels.vue';
import { t } from '../locale.js';

const props = defineProps({
  items: { type: Array, required: true },
  current: Object,
  editable: Boolean,
  bannable: Boolean,
  votable: Boolean,
  paused: Boolean,
  busy: Boolean,
});
const emit = defineEmits(['remove', 'banTrack', 'banRequester', 'reorder', 'rankVotes', 'vote']);
const dragging = ref('');
const droppedOn = ref('');

const minutes = computed(() => {
  let seconds = props.current?.track.duration ?? (props.current ? 180 : 0);
  return props.items.map(({ track }) => {
    const estimate = Math.ceil(seconds / 60);
    seconds += track.duration ?? 180;
    return estimate;
  });
});

function move(id, targetId) {
  if (!props.busy && targetId && targetId !== id) emit('reorder', { id, targetId });
}

function beginDrag(event, id) {
  if (!props.editable || props.busy) return;
  dragging.value = id;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', id);
}

function dragOver(event, id) {
  if (!dragging.value || props.busy) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  droppedOn.value = id;
}

function clearDrag() {
  dragging.value = '';
  droppedOn.value = '';
}

function drop(event, id) {
  if (!dragging.value) return;
  event.preventDefault();
  move(dragging.value, id);
  clearDrag();
}
</script>

<template>
  <section class="panel" aria-labelledby="queue-title">
    <div class="section-heading">
      <h2 id="queue-title">{{ t('คิวถัดไป') }} <span id="count" class="count">{{ items.length }}</span></h2>
      <button v-if="editable && items.length > 1" type="button" :disabled="busy" @click="emit('rankVotes')">{{ t('เรียงตามคะแนนโหวต') }}</button>
    </div>
    <p v-if="!items.length" class="muted">{{ t('ยังไม่มีเพลงในคิว') }}</p>
    <ol v-else id="queue" class="queue-list">
      <li v-for="(item, index) in items" :key="item.id" class="song-row"
        :class="{ 'drop-target': droppedOn === item.id }" @dragover="dragOver($event, item.id)" @drop="drop($event, item.id)">
        <span class="position" aria-hidden="true" :draggable="editable && !busy" @dragstart="beginDrag($event, item.id)" @dragend="clearDrag">{{ index + 1 }}</span>
        <SongLabels :track="item.track" :requester="item.name"
          :extra="item.audioStatus === 'error' ? t('เตรียมเสียงไม่สำเร็จ') : (item.audioStatus === 'preparing' ? t('กำลังเตรียมเสียง') : '')" />
        <small v-if="votable">{{ paused ? t('คิวหยุดชั่วคราว') : t('ประมาณ {minutes} นาที', { minutes: minutes[index] }) }}</small>
        <button v-if="votable" type="button" :disabled="busy" :aria-pressed="item.voted"
          :aria-label="t(item.voted ? 'ถอนโหวต {title}' : 'โหวต {title}', { title: item.track.title })" @click="emit('vote', { id: item.id, selected: !item.voted })">
          ▲ {{ item.votes ?? 0 }}
        </button>
        <div v-if="editable" class="queue-item-actions">
          <small>{{ t('{count} โหวต', { count: item.votes ?? 0 }) }}</small>
          <button type="button" :disabled="busy || index === 0" :aria-label="t('เลื่อน {title} ขึ้น', { title: item.track.title })"
            @click="move(item.id, items[index - 1]?.id)">↑</button>
          <button type="button" :disabled="busy || index === items.length - 1" :aria-label="t('เลื่อน {title} ลง', { title: item.track.title })"
            @click="move(item.id, items[index + 1]?.id)">↓</button>
          <button type="button" :disabled="busy"
            :aria-label="t('นำ {title} ออกจากคิว', { title: item.track.title })" @click="emit('remove', item.id)">
            {{ t('นำออก') }}
          </button>
          <button v-if="bannable && item.track.source === 'youtube'" type="button" class="danger-btn" :disabled="busy"
            :aria-label="t('แบนเพลง {title}', { title: item.track.title })" @click="emit('banTrack', item)">
            {{ t('แบนเพลง') }}
          </button>
          <button v-if="bannable" type="button" class="danger-btn" :disabled="busy"
            :aria-label="t('แบนผู้ขอ {name}', { name: item.name })" @click="emit('banRequester', item.name)">
            {{ t('แบนผู้ขอ') }}
          </button>
        </div>
      </li>
    </ol>
    <p v-if="votable && items.length && !paused" class="muted queue-note">{{ t('เวลารอใช้ความยาวเต็มของเพลง และเผื่อ 3 นาทีสำหรับเพลงที่ไม่ระบุความยาว') }}</p>
  </section>
</template>
