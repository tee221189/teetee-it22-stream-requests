<script setup>
import { computed } from 'vue';
import { t } from '../locale.js';
import { overlayFonts } from '../overlaySettings.js';
import '../styles/obs-widget.css';

const props = defineProps({
  item: { type: Object, required: true },
  status: { type: String, required: true },
  settings: { type: Object, required: true },
  showRequester: Boolean,
  next: Object,
  progress: Object,
});

const metadata = computed(() => [
  props.item.track.artist,
  props.showRequester && props.item.name ? t('ขอโดย {name}', { name: props.item.name }) : '',
].filter(Boolean).join(' · '));

const appearance = computed(() => ({
  '--overlay-accent': props.settings.accent,
  '--overlay-background': props.settings.background,
  fontFamily: overlayFonts[props.settings.font],
}));
</script>

<template>
  <div class="obs-widget" :class="'obs-widget--' + settings.layout" :style="appearance">
    <img v-if="settings.layout !== 'minimal'" class="obs-widget-art" src="/assets/cat.png" width="76" height="76" alt="">
    <div :key="item.id ?? item.track.title" class="obs-widget-copy" :class="'motion-' + settings.animation">
      <p class="obs-widget-status">{{ t(status) }}</p>
      <p class="obs-widget-title">{{ item.track.title }}</p>
      <p v-if="metadata" class="obs-widget-meta">{{ metadata }}</p>
      <progress v-if="settings.showProgress && progress" class="obs-progress" :aria-label="t('ความคืบหน้าเพลง')"
        :value="progress.currentTime" :max="progress.duration"></progress>
      <p v-if="settings.showNext && next" class="obs-widget-meta obs-next">{{ t('เพลงถัดไป') }} · {{ next.track.title }}</p>
    </div>
    <slot />
  </div>
</template>
