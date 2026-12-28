import { onMounted, onScopeDispose, ref, watch } from 'vue';

export function useMediaProgress(audio, youtube, item) {
  const progress = ref(null);
  let timer;

  watch(() => item.value?.id, () => { progress.value = null; }, { flush: 'sync' });

  function sample() {
    if (!item.value) return;
    const sample = youtube.value?.readProgress() ?? audio.value;
    if (sample && Number.isFinite(sample.duration) && sample.duration > 0 && Number.isFinite(sample.currentTime)) {
      progress.value = { currentTime: Math.min(sample.currentTime, sample.duration), duration: sample.duration };
    }
  }

  onMounted(() => { timer = setInterval(sample, 500); });
  onScopeDispose(() => clearInterval(timer));
  return progress;
}
