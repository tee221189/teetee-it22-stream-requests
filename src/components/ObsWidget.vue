<script setup>
import { computed } from 'vue';
import '../styles/obs-widget.css';

const props = defineProps({
  item: { type: Object, required: true },
  status: { type: String, required: true },
  layout: { type: String, required: true },
  showRequester: Boolean,
});

const metadata = computed(() => [
  props.item.track.artist,
  props.showRequester && props.item.name ? 'ขอโดย ' + props.item.name : '',
].filter(Boolean).join(' · '));
</script>

<template>
  <div class="obs-widget" :class="'obs-widget--' + layout">
    <img class="obs-widget-art" src="/assets/cat.png" width="76" height="76" alt="">
    <div class="obs-widget-copy">
      <p class="obs-widget-status">{{ status }}</p>
      <p class="obs-widget-title">{{ item.track.title }}</p>
      <p v-if="metadata" class="obs-widget-meta">{{ metadata }}</p>
    </div>
    <slot />
  </div>
</template>
