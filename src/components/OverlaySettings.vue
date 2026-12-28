<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { layouts, makeOverlayUrl, normalizeOverlaySettings } from '../overlaySettings.js';
import { useVirtualDj } from '../composables/useVirtualDj.js';
import ObsWidget from './ObsWidget.vue';
import '../styles/overlay-settings.css';

const props = defineProps({
  obsKey: { type: String, required: true },
  current: { type: Object, default: null },
  paused: Boolean,
});
const storageKey = 'teetee.overlaySettings';
const cloudMode = import.meta.env.MODE === 'vercel';
const example = { track: { title: 'เพลงตัวอย่าง', artist: 'TEETEE IT22' }, name: 'เพื่อนในแชต' };
const preferences = ref(loadSettings());
const copyFeedback = ref('');
const linkInput = ref(null);
const selectedLayout = computed(() => layouts.find(layout => layout.id === preferences.value.layout));
const link = computed(() => makeOverlayUrl(location.origin, props.obsKey, preferences.value));
const usesVirtualDj = computed(() => preferences.value.source !== 'queue');
const usesQueue = computed(() => preferences.value.source !== 'virtualdj');
const { item: virtualDjItem, message: virtualDjMessage, start: startVirtualDj } = useVirtualDj(() => usesVirtualDj.value);
const previewQueueItem = computed(() => usesQueue.value ? props.current : null);
const previewItem = computed(() => previewQueueItem.value ?? (usesVirtualDj.value ? virtualDjItem.value : null));
const previewStatus = computed(() => {
  if (previewQueueItem.value) return props.paused ? 'พักเพลง' : 'กำลังเล่น';
  return usesVirtualDj.value ? 'VirtualDJ · เพลงล่าสุด' : 'กำลังเล่น';
});

onMounted(startVirtualDj);

function loadSettings() {
  try {
    const settings = normalizeOverlaySettings(JSON.parse(localStorage.getItem(storageKey)));
    if (cloudMode) settings.source = 'queue';
    return settings;
  } catch {
    return normalizeOverlaySettings(cloudMode ? { source: 'queue' } : undefined);
  }
}

watch(preferences, value => {
  copyFeedback.value = '';
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // The settings can still be applied using the copied URL.
  }
}, { deep: true });

async function copyLink() {
  try {
    await navigator.clipboard.writeText(link.value);
    copyFeedback.value = 'คัดลอกลิงก์ OBS แล้ว';
  } catch {
    linkInput.value.focus();
    linkInput.value.select();
    copyFeedback.value = 'เลือกลิงก์แล้ว กด Ctrl+C เพื่อคัดลอก';
  }
}
</script>

<template>
  <section class="panel overlay-settings" aria-labelledby="overlay-settings-title">
    <h2 id="overlay-settings-title">ตั้งค่าวิดเจ็ต OBS</h2>
    <div class="overlay-settings-grid">
      <div class="overlay-options">
        <label v-if="!cloudMode" class="overlay-source">
          แหล่งชื่อเพลง
          <select id="overlay-source" v-model="preferences.source">
            <option value="auto">อัตโนมัติ · คิวเพลง + VirtualDJ</option>
            <option value="queue">คิวเพลงของเว็บ</option>
            <option value="virtualdj">VirtualDJ · ประวัติการเล่น</option>
          </select>
        </label>
        <fieldset>
          <legend>เลย์เอาต์</legend>
          <label v-for="layout in layouts" :key="layout.id" class="layout-option">
            <input v-model="preferences.layout" name="overlay-layout" type="radio" :value="layout.id">
            {{ layout.label }}
          </label>
        </fieldset>
        <label v-if="usesQueue" class="requester-option">
          <input id="overlay-requester" v-model="preferences.showRequester" type="checkbox">
          แสดงชื่อผู้ขอเพลง
        </label>
      </div>
      <div class="overlay-preview-panel">
        <div class="overlay-preview-heading">
          <h3>พรีวิววิดเจ็ต</h3>
          <span class="muted">{{ previewItem ? (previewQueueItem ? 'เพลงปัจจุบัน' : 'เพลงล่าสุด') : 'เพลงตัวอย่าง' }}</span>
        </div>
        <div id="overlay-preview" class="overlay-preview">
          <ObsWidget :item="previewItem ?? example" :status="previewStatus"
            :layout="preferences.layout" :show-requester="usesQueue && preferences.showRequester" />
        </div>
        <p v-if="usesVirtualDj" class="overlay-source-status muted" role="status">{{ virtualDjMessage }}</p>
      </div>
    </div>
    <div class="overlay-link">
      <label for="obs-link">ลิงก์ Browser Source</label>
      <div class="overlay-link-row">
        <input id="obs-link" ref="linkInput" type="text" readonly :value="link" spellcheck="false">
        <button id="copy-obs-link" type="button" @click="copyLink">คัดลอกลิงก์</button>
      </div>
      <p class="muted">ขนาดแนะนำ {{ selectedLayout.width }} × {{ selectedLayout.height }} px</p>
      <p v-if="copyFeedback" id="obs-copy-feedback" class="feedback" role="status">{{ copyFeedback }}</p>
    </div>
  </section>
</template>
