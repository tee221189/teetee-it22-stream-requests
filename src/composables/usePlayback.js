import { computed, ref, watch } from 'vue';
import { accessKey } from '../api.js';

export function usePlayback(player, queue, connected, update) {
  const loadedId = ref(null);
  const playing = ref(false);
  const playbackError = ref('');
  const finishedId = ref(null);
  let playAttempt;
  let reporting = false;

  const status = computed(() => {
    const current = queue.value?.current;
    if (queue.value?.paused) return 'พักเพลง';
    if (current?.track?.source === 'youtube' && queue.value?.playbackMode === 'iframe') {
      return connected.value ? 'กำลังเล่น' : 'กำลังเชื่อมต่อคิว';
    }
    if (current?.audioStatus === 'error') return current.audioError || 'เตรียมเสียงไม่สำเร็จ';
    if (current?.audioStatus === 'preparing') return 'กำลังเตรียมเสียง';
    if (playbackError.value) return playbackError.value;
    if (!connected.value) return 'กำลังเชื่อมต่อคิว';
    if (finishedId.value === loadedId.value) return 'กำลังเปลี่ยนเพลง';
    return playing.value ? 'กำลังเล่น' : 'กำลังโหลดเพลง';
  });

  function play() {
    const audio = player.value;
    if (!audio || !loadedId.value || !audio.paused || playAttempt || playbackError.value
      || queue.value.paused || loadedId.value === finishedId.value) return;
    const id = loadedId.value;
    playAttempt = audio.play().then(() => {
      if (loadedId.value === id && !queue.value.paused) playing.value = true;
    }).catch(error => {
      if (loadedId.value !== id || queue.value.paused || error.name === 'AbortError') return;
      playbackError.value = error.name === 'NotAllowedError' ? 'กดเล่นเพื่อเปิดเสียง' : 'เล่นไฟล์เพลงไม่ได้';
    }).finally(() => { playAttempt = null; });
  }

  async function reportEnd() {
    if (reporting || !finishedId.value || loadedId.value !== finishedId.value) return;
    reporting = true;
    try {
      await update('ended', { auth: true, body: { id: finishedId.value } });
    } catch {
      connected.value = false;
    } finally {
      reporting = false;
    }
  }

  function ended() {
    if (!loadedId.value) return;
    playing.value = false;
    finishedId.value = loadedId.value;
    void reportEnd();
  }

  function fileError() {
    if (loadedId.value && player.value?.error) playbackError.value = 'เล่นไฟล์เพลงไม่ได้';
  }

  function retry() {
    playbackError.value = '';
    if (player.value.error) player.value.load();
    play();
  }

  watch([player, queue], ([audio, snapshot]) => {
    if (!audio || !snapshot || !accessKey) return;
    const current = snapshot.current;
    const handledByIframe = current?.track?.source === 'youtube' && snapshot.playbackMode === 'iframe';
    const id = current && !handledByIframe && current.audioStatus === 'ready' ? current.id : null;
    if (id !== loadedId.value) {
      playing.value = false;
      playbackError.value = '';
      loadedId.value = id;
      if (id) audio.src = '/audio/' + id + '?key=' + encodeURIComponent(accessKey);
      else {
        audio.removeAttribute('src');
        audio.load();
      }
    }
    if (!id) return;
    audio.volume = snapshot.volume / 100;
    if (snapshot.paused) {
      audio.pause();
      playing.value = false;
    } else {
      play();
    }
    void reportEnd();
  }, { flush: 'post' });

  return { status, playbackError, ended, fileError, retry };
}
