<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { layouts, makeOverlayUrl, normalizeOverlaySettings } from '../overlaySettings.js';
import { useMediaProgress } from '../composables/useMediaProgress.js';
import { language, t } from '../locale.js';
import { useVirtualDj } from '../composables/useVirtualDj.js';
import ObsWidget from './ObsWidget.vue';
import YouTubePlayer from './YouTubePlayer.vue';
import '../styles/overlay-settings.css';

const props = defineProps({
  obsKey: { type: String, required: true },
  current: { type: Object, default: null },
  next: Object,
  paused: Boolean,
  volume: { type: Number, default: 65 },
  maxDurationSeconds: { type: Number, default: 300 },
  playbackMode: { type: String, default: 'iframe' },
});
const emit = defineEmits(['ended', 'tooLong', 'embedBlocked', 'playerError']);

const storageKey = 'teetee.overlaySettings';
const autoplayStorageKey = 'teetee.overlayAutoplay';
const cloudMode = import.meta.env.MODE === 'vercel';
const example = { track: { title: t('เพลงตัวอย่าง'), artist: 'TEETEE IT22' }, name: t('เพื่อนในแชต') };
const preferences = ref(loadSettings());
const autoPlay = ref(loadAutoplay());
const copyFeedback = ref('');
const linkInput = ref(null);
const previewAudioEl = ref(null);
const ytPlayer = ref(null);
const ytState = ref({ state: 'loading', message: '' });
const audioBlocked = ref(false);

const selectedLayout = computed(() => layouts.find(layout => layout.id === preferences.value.layout));
const link = computed(() => makeOverlayUrl(location.origin, props.obsKey, { ...preferences.value, language }));
const usesVirtualDj = computed(() => preferences.value.source !== 'queue');
const usesQueue = computed(() => preferences.value.source !== 'virtualdj');
const { item: virtualDjItem, history: virtualDjHistory, message: virtualDjMessage, start: startVirtualDj } = useVirtualDj(() => usesVirtualDj.value);
const previewQueueItem = computed(() => usesQueue.value ? props.current : null);
const progress = useMediaProgress(previewAudioEl, ytPlayer, previewQueueItem);
const previewItem = computed(() => previewQueueItem.value ?? (usesVirtualDj.value ? virtualDjItem.value : null));

const isYouTubeIframe = computed(() => (
  Boolean(previewQueueItem.value)
  && previewQueueItem.value.track?.source === 'youtube'
  && (cloudMode || props.playbackMode === 'iframe')
));
const directAudioSrc = computed(() => {
  const item = previewQueueItem.value;
  if (!autoPlay.value || !item || isYouTubeIframe.value || item.audioStatus !== 'ready' || !props.obsKey) return '';
  return `/audio/${item.id}?key=${encodeURIComponent(props.obsKey)}`;
});

const previewStatus = computed(() => {
  if (previewQueueItem.value) {
    if (props.paused) return 'พักเพลง';
    if (autoPlay.value && isYouTubeIframe.value) {
      if (ytState.value.state === 'playing') return 'กำลังเล่น';
      if (ytState.value.state === 'blocked' || ytState.value.state === 'error') {
        return ytState.value.message || 'กดเล่นเพื่อเปิดเสียง';
      }
      return 'กำลังโหลดเพลง';
    }
    if (autoPlay.value && audioBlocked.value) return 'กดเล่นเพื่อเปิดเสียง';
    return 'กำลังเล่น';
  }
  return usesVirtualDj.value ? 'VirtualDJ · เพลงล่าสุด' : 'กำลังเล่น';
});

const needsStartClick = computed(() => (
  autoPlay.value
  && Boolean(previewQueueItem.value)
  && !props.paused
  && ((isYouTubeIframe.value && ytState.value.state === 'blocked') || (!isYouTubeIframe.value && audioBlocked.value))
));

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

function loadAutoplay() {
  try {
    const saved = localStorage.getItem(autoplayStorageKey);
    return saved === null ? true : saved === '1';
  } catch {
    return true;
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

watch(autoPlay, value => {
  audioBlocked.value = false;
  ytState.value = { state: 'loading', message: '' };
  try {
    localStorage.setItem(autoplayStorageKey, value ? '1' : '0');
  } catch {}
});

watch(() => previewQueueItem.value?.id, () => {
  audioBlocked.value = false;
  ytState.value = { state: 'loading', message: '' };
});

watch([previewAudioEl, directAudioSrc, () => props.paused, () => props.volume], ([audio, src, paused, vol]) => {
  if (!audio) return;
  if (!src) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    return;
  }
  const fullSrc = location.origin + src;
  if (audio.src !== fullSrc) audio.src = src;
  audio.volume = vol / 100;
  if (paused) {
    audio.pause();
    audioBlocked.value = false;
  } else {
    audio.play()
      .then(() => { audioBlocked.value = false; })
      .catch(error => {
        if (error?.name === 'NotAllowedError') audioBlocked.value = true;
      });
  }
}, { flush: 'post' });

function startPlaybackNow() {
  if (isYouTubeIframe.value) {
    ytPlayer.value?.forceStartPlayback?.();
    return;
  }
  const audio = previewAudioEl.value;
  if (!audio) return;
  audioBlocked.value = false;
  audio.volume = props.volume / 100;
  audio.play().catch(() => {});
}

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
    <div class="overlay-settings-heading">
      <h2 id="overlay-settings-title">{{ t('ตั้งค่าวิดเจ็ต OBS') }}</h2>
      <label v-if="usesQueue" class="autoplay-toggle">
        <input id="overlay-autoplay" v-model="autoPlay" type="checkbox">
        {{ t('เล่นเพลงอัตโนมัติและต่อเพลงถัดไป') }}
      </label>
    </div>
    <div class="overlay-settings-grid">
      <div class="overlay-options">
        <label v-if="!cloudMode" class="overlay-source">
          {{ t('แหล่งชื่อเพลง') }}
          <select id="overlay-source" v-model="preferences.source">
            <option value="auto">{{ t('อัตโนมัติ · คิวเพลง + VirtualDJ') }}</option>
            <option value="queue">{{ t('คิวเพลงของเว็บ') }}</option>
            <option value="virtualdj">{{ t('VirtualDJ · ประวัติการเล่น') }}</option>
          </select>
        </label>
        <fieldset>
          <legend>{{ t('เลย์เอาต์') }}</legend>
          <label v-for="layout in layouts" :key="layout.id" class="layout-option">
            <input v-model="preferences.layout" name="overlay-layout" type="radio" :value="layout.id">
            {{ t(layout.label) }}
          </label>
        </fieldset>
        <label v-if="usesQueue" class="requester-option">
          <input id="overlay-requester" v-model="preferences.showRequester" type="checkbox">
          {{ t('แสดงชื่อผู้ขอเพลง') }}
        </label>
        <label v-if="usesQueue" class="requester-option"><input v-model="preferences.showProgress" type="checkbox">{{ t('แสดงความคืบหน้า') }}</label>
        <label v-if="usesQueue" class="requester-option"><input v-model="preferences.showNext" type="checkbox">{{ t('แสดงเพลงถัดไป') }}</label>
        <label class="appearance-field">{{ t('สีเน้น') }}<input v-model="preferences.accent" type="color"></label>
        <label class="appearance-field">{{ t('สีพื้นหลัง') }}<input v-model="preferences.background" type="color"></label>
        <label class="appearance-field">{{ t('แบบอักษร') }}<select v-model="preferences.font">
          <option value="system">{{ t('มาตรฐาน') }}</option><option value="serif">Serif</option><option value="mono">Mono</option>
        </select></label>
        <label class="appearance-field">{{ t('แอนิเมชัน') }}<select v-model="preferences.animation">
          <option value="none">{{ t('ไม่มี') }}</option><option value="fade">{{ t('ค่อย ๆ ปรากฏ') }}</option><option value="slide">{{ t('เลื่อนขึ้น') }}</option>
        </select></label>
      </div>
      <div class="overlay-preview-panel">
        <div class="overlay-preview-heading">
          <h3>{{ t('พรีวิววิดเจ็ต') }}</h3>
          <span class="muted">{{ previewItem ? (previewQueueItem ? t('เพลงปัจจุบัน') : t('เพลงล่าสุด')) : t('เพลงตัวอย่าง') }}</span>
        </div>
        <div id="overlay-preview" class="overlay-preview">
          <ObsWidget :item="previewItem ?? example" :status="previewStatus"
            :settings="preferences" :show-requester="usesQueue && preferences.showRequester"
            :next="usesQueue ? next : null" :progress="progress">
            <button v-if="needsStartClick" id="overlay-play-now" type="button" @click="startPlaybackNow">
              {{ t('เล่นเพลง') }}
            </button>
          </ObsWidget>
        </div>
        <YouTubePlayer
          v-if="autoPlay && isYouTubeIframe && previewQueueItem"
          :key="previewQueueItem.id"
          ref="ytPlayer"
          headless
          :item="previewQueueItem"
          :obs-key="obsKey"
          :paused="paused"
          :volume="volume"
          :max-duration-seconds="maxDurationSeconds"
          :enabled="true"
          :allow-fallback-ytdlp="!cloudMode"
          @ended="emit('ended', $event)"
          @playback-failed="emit('ended', $event)"
          @too-long="emit('tooLong', $event)"
          @embed-blocked="emit('embedBlocked', $event)"
          @player-error="emit('playerError', $event)"
          @status-change="ytState = $event"
        />
        <audio v-show="false" ref="previewAudioEl" preload="auto"
          @ended="previewQueueItem && emit('ended', previewQueueItem.id)"></audio>
        <p v-if="autoPlay && usesQueue" class="overlay-source-status muted" role="status">
          {{ t('เมื่อเปิดหน้านี้ไว้ เพลงในคิวจะเล่นและต่อเพลงถัดไปอัตโนมัติ (ปิดช่องด้านบนได้หากใช้เสียงจาก Browser Source /obs เพื่อกันเสียงซ้อน)') }}
        </p>
        <p v-if="usesVirtualDj" class="overlay-source-status muted" role="status">{{ t(virtualDjMessage) }}</p>
        <details v-if="usesVirtualDj && virtualDjHistory.length">
          <summary>{{ t('ประวัติ VirtualDJ') }}</summary>
          <ol class="audit-list"><li v-for="(entry, index) in virtualDjHistory" :key="index"><span>{{ entry.time }}</span> {{ entry.title }} · {{ entry.artist }}</li></ol>
        </details>
      </div>
    </div>
    <div class="overlay-link">
      <label for="obs-link">{{ t('ลิงก์ Browser Source') }}</label>
      <div class="overlay-link-row">
        <input id="obs-link" ref="linkInput" type="text" readonly :value="link" spellcheck="false">
        <button id="copy-obs-link" type="button" @click="copyLink">{{ t('คัดลอกลิงก์') }}</button>
      </div>
      <p class="muted">{{ t('ขนาดแนะนำ') }} {{ selectedLayout.width }} × {{ selectedLayout.height }} px</p>
      <p v-if="copyFeedback" id="obs-copy-feedback" class="feedback" role="status">{{ t(copyFeedback) }}</p>
    </div>
  </section>
</template>
