<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  item: { type: Object, default: null },
  obsKey: { type: String, default: '' },
  paused: Boolean,
  volume: { type: Number, default: 65 },
  maxDurationSeconds: { type: Number, default: 300 },
  enabled: { type: Boolean, default: true },
  allowFallbackYtdlp: { type: Boolean, default: true },
  headless: Boolean,
});

const emit = defineEmits(['ended', 'tooLong', 'embedBlocked', 'playerError', 'playbackFailed', 'statusChange']);

const hostEl = ref(null);
const fallbackAudioEl = ref(null);
const playerErrorText = ref('');
const needsInteraction = ref(false);
const apiReady = ref(false);

const activeYouTubeItem = computed(() => (
  props.enabled && props.item?.track?.source === 'youtube' ? props.item : null
));
const useFallbackAudio = computed(() => Boolean(activeYouTubeItem.value?.fallbackYtdlp));
const fallbackAudioSrc = computed(() => {
  const item = activeYouTubeItem.value;
  if (!item || !item.fallbackYtdlp || item.audioStatus !== 'ready' || !props.obsKey) return '';
  return `/audio/${item.id}?key=${encodeURIComponent(props.obsKey)}`;
});

let player = null;
let loadedItemId = null;
let checkedDuration = false;
let autoplayTimer = null;
let errorSkipTimer = null;
let disposed = false;
let reportedPlaybackFailure = false;

function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (window.__teeteeYtApiPromise) return window.__teeteeYtApiPromise;
  window.__teeteeYtApiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => reject(new Error('โหลด YouTube IFrame API ไม่สำเร็จ'));
    document.head.appendChild(script);
  });
  return window.__teeteeYtApiPromise;
}

function clearAutoplayTimer() {
  if (autoplayTimer) {
    clearTimeout(autoplayTimer);
    autoplayTimer = null;
  }
}

function clearErrorSkipTimer() {
  if (errorSkipTimer) {
    clearTimeout(errorSkipTimer);
    errorSkipTimer = null;
  }
}

function scheduleErrorSkip(itemId) {
  clearErrorSkipTimer();
  errorSkipTimer = setTimeout(() => {
    errorSkipTimer = null;
    if (disposed || activeYouTubeItem.value?.id !== itemId) return;
    emit('playbackFailed', itemId);
  }, 1500);
}

function scheduleAutoplayCheck() {
  clearAutoplayTimer();
  if (props.paused || !activeYouTubeItem.value || useFallbackAudio.value) return;
  autoplayTimer = setTimeout(() => {
    if (!player || !activeYouTubeItem.value || props.paused || useFallbackAudio.value) return;
    const state = player.getPlayerState?.();
    const YTState = window.YT?.PlayerState;
    if (state !== YTState?.PLAYING && state !== YTState?.BUFFERING && state !== YTState?.ENDED) {
      needsInteraction.value = true;
      emit('statusChange', { state: 'blocked', message: 'กดเล่นเพื่อเปิดเสียง' });
    }
  }, 2800);
}

function syncFallbackAudio() {
  const audio = fallbackAudioEl.value;
  if (!audio) return;
  if (!fallbackAudioSrc.value) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    return;
  }
  const fullExpected = location.origin + fallbackAudioSrc.value;
  if (audio.src !== fullExpected) {
    audio.src = fallbackAudioSrc.value;
  }
  audio.volume = props.volume / 100;
  if (props.paused) {
    audio.pause();
  } else {
    audio.play().catch(err => {
      if (err.name === 'NotAllowedError') needsInteraction.value = true;
    });
  }
}

function syncPlayerState() {
  if (!apiReady.value || !hostEl.value) return;
  const current = activeYouTubeItem.value;
  if (current && current.id !== loadedItemId) {
    reportedPlaybackFailure = false;
    clearErrorSkipTimer();
  }
  if (reportedPlaybackFailure) return;
  if (!current || useFallbackAudio.value) {
    clearAutoplayTimer();
    clearErrorSkipTimer();
    loadedItemId = null;
    playerErrorText.value = '';
    if (!useFallbackAudio.value) needsInteraction.value = false;
    if (player?.stopVideo) {
      try { player.stopVideo(); } catch {}
    }
    syncFallbackAudio();
    return;
  }

  const videoId = current.track.videoId;
  if (!player) {
    loadedItemId = current.id;
    checkedDuration = false;
    playerErrorText.value = '';
    needsInteraction.value = false;
    player = new window.YT.Player(hostEl.value, {
      videoId,
      host: 'https://www.youtube.com',
      playerVars: {
        autoplay: props.paused ? 0 : 1,
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
      },
      events: {
        onReady(event) {
          if (disposed || reportedPlaybackFailure) return;
          event.target.setVolume(props.volume);
          const active = activeYouTubeItem.value;
          if (!active || useFallbackAudio.value) {
            event.target.stopVideo();
            return;
          }
          if (loadedItemId !== active.id) {
            loadedItemId = active.id;
            checkedDuration = false;
            if (props.paused) event.target.cueVideoById(active.track.videoId);
            else {
              event.target.loadVideoById(active.track.videoId);
              scheduleAutoplayCheck();
            }
            return;
          }
          if (props.paused) event.target.pauseVideo();
          else {
            event.target.playVideo();
            scheduleAutoplayCheck();
          }
        },
        onStateChange(event) {
          const YTState = window.YT?.PlayerState;
          if (disposed || reportedPlaybackFailure || !YTState || !activeYouTubeItem.value || useFallbackAudio.value) return;
          if (event.data === YTState.PLAYING) {
            clearAutoplayTimer();
            clearErrorSkipTimer();
            needsInteraction.value = false;
            playerErrorText.value = '';
            emit('statusChange', { state: 'playing', message: '' });
            event.target.setVolume(props.volume);
            const duration = event.target.getDuration?.() ?? 0;
            if (!checkedDuration && duration > 0) {
              checkedDuration = true;
              if (props.maxDurationSeconds && duration > props.maxDurationSeconds) {
                event.target.stopVideo();
                emit('tooLong', { id: activeYouTubeItem.value.id, duration: Math.round(duration) });
              }
            }
          } else if (event.data === YTState.BUFFERING) {
            clearErrorSkipTimer();
            emit('statusChange', { state: 'loading', message: '' });
          } else if (event.data === YTState.ENDED) {
            clearAutoplayTimer();
            clearErrorSkipTimer();
            emit('ended', activeYouTubeItem.value.id);
          }
        },
        onError(event) {
          clearAutoplayTimer();
          if (disposed || reportedPlaybackFailure || !activeYouTubeItem.value || useFallbackAudio.value) return;
          const code = event.data;
          const failedId = activeYouTubeItem.value.id;
          if (code === 5) {
            reportedPlaybackFailure = true;
            needsInteraction.value = false;
            playerErrorText.value = 'ตัวเล่น YouTube หยุดทำงาน (รหัส 5) กำลังข้ามรายการนี้';
            emit('playbackFailed', failedId);
            return;
          }
          if (code === 101 || code === 150 || code === 153) {
            if (!props.allowFallbackYtdlp) {
              playerErrorText.value = 'คลิปนี้ปิดการฝัง (Embed) กำลังข้ามไปเพลงถัดไปอัตโนมัติ...';
              emit('statusChange', { state: 'error', message: 'ข้ามอัตโนมัติ (ปิดการฝัง)' });
              emit('playerError', { id: failedId, message: playerErrorText.value });
              scheduleErrorSkip(failedId);
              return;
            }
            playerErrorText.value = 'คลิปนี้ปิดการฝัง — กำลังสลับไปเล่นเสียงด้วย yt-dlp แทน...';
            emit('embedBlocked', failedId);
            return;
          }
          const message = 'เล่นคลิป YouTube นี้ไม่ได้ (รหัส ' + code + ') กำลังข้ามไปเพลงถัดไป...';
          playerErrorText.value = message;
          emit('statusChange', { state: 'error', message: 'ข้ามอัตโนมัติ (รหัส ' + code + ')' });
          emit('playerError', { id: failedId, message });
          scheduleErrorSkip(failedId);
        },
      },
    });
    return;
  }

  if (loadedItemId !== current.id) {
    loadedItemId = current.id;
    checkedDuration = false;
    playerErrorText.value = '';
    needsInteraction.value = false;
    player.setVolume?.(props.volume);
    if (props.paused) {
      player.cueVideoById?.(videoId);
    } else {
      player.loadVideoById?.(videoId);
      scheduleAutoplayCheck();
    }
    return;
  }

  player.setVolume?.(props.volume);
  const state = player.getPlayerState?.();
  const YTState = window.YT?.PlayerState;
  if (props.paused) {
    clearAutoplayTimer();
    if (state === YTState?.PLAYING || state === YTState?.BUFFERING) player.pauseVideo?.();
  } else if (state !== YTState?.PLAYING && state !== YTState?.BUFFERING) {
    player.playVideo?.();
    scheduleAutoplayCheck();
  }
}

function forceStartPlayback() {
  if (reportedPlaybackFailure) return;
  needsInteraction.value = false;
  if (useFallbackAudio.value && fallbackAudioEl.value) {
    fallbackAudioEl.value.volume = props.volume / 100;
    fallbackAudioEl.value.play().catch(() => {});
    return;
  }
  if (!player) return;
  player.unMute?.();
  player.setVolume?.(props.volume);
  player.playVideo?.();
  emit('statusChange', { state: 'loading', message: '' });
}

defineExpose({ forceStartPlayback });

watch(
  [activeYouTubeItem, () => props.paused, () => props.volume, apiReady, fallbackAudioSrc],
  syncPlayerState,
  { flush: 'post' },
);

onMounted(async () => {
  try {
    await loadYouTubeIframeApi();
    if (disposed) return;
    apiReady.value = true;
    syncPlayerState();
  } catch (error) {
    playerErrorText.value = error.message;
  }
});

onBeforeUnmount(() => {
  disposed = true;
  clearAutoplayTimer();
  clearErrorSkipTimer();
  if (player?.destroy) {
    try { player.destroy(); } catch {}
  }
  player = null;
});
</script>

<template>
  <div v-if="headless && enabled" v-show="activeYouTubeItem" class="obs-yt-hidden" aria-hidden="true">
    <div id="obs-youtube-iframe-host" ref="hostEl"></div>
  </div>
  <section v-else-if="!headless && enabled" class="panel yt-player-panel" aria-labelledby="yt-player-title">
    <div class="yt-player-header">
      <h2 id="yt-player-title">ตัวเล่น YouTube (Dashboard)</h2>
      <span v-if="activeYouTubeItem" class="muted">{{ activeYouTubeItem.track.title }}</span>
    </div>
    <div v-show="activeYouTubeItem && !useFallbackAudio" class="yt-frame-wrap">
      <div id="youtube-iframe-host" ref="hostEl"></div>
    </div>
    <div v-if="useFallbackAudio" class="yt-fallback-box">
      <p v-if="activeYouTubeItem.audioStatus === 'preparing'" class="muted">
        คลิปนี้ปิดการฝัง — กำลังดึงเสียงด้วย yt-dlp แทน...
      </p>
      <p v-else-if="activeYouTubeItem.audioStatus === 'error'" class="feedback">
        {{ activeYouTubeItem.audioError || 'ดึงเสียงไม่สำเร็จ' }}
      </p>
      <audio v-show="fallbackAudioSrc" ref="fallbackAudioEl" controls class="yt-fallback-audio"
        @ended="activeYouTubeItem && emit('ended', activeYouTubeItem.id)"></audio>
    </div>
    <p v-if="!activeYouTubeItem" class="muted">รอเพลงจาก YouTube ในคิว — เมื่อมีคำขอ คลิปจะขึ้นเล่นอัตโนมัติที่นี่</p>
    <div v-if="activeYouTubeItem && needsInteraction" class="actions">
      <button id="yt-force-play" type="button" class="primary-btn" @click="forceStartPlayback">
        คลิกเพื่อเริ่มเล่นเสียง YouTube
      </button>
    </div>
    <p v-if="playerErrorText && !useFallbackAudio" class="feedback" role="status">{{ playerErrorText }}</p>
    <p class="muted" style="margin-top: 10px; font-size: .85rem;">
      เสียงเพลง YouTube จะเล่นออกจากลิงก์ <strong>Browser Source (/obs)</strong> ในส่วนตั้งค่าวิดเจ็ต OBS โดยตรง — ใน OBS ให้ติ๊ก <strong>Control audio via OBS</strong> เพื่อให้เสียงเข้า Audio Mixer ทันที
    </p>
  </section>
</template>
