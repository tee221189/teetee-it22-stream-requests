import { computed, ref, watch } from 'vue';

const historyKey = 'teetee.requestHistory';

export function useRequestNotices(queue) {
  const history = ref([]);
  const notice = ref(null);
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || '[]');
    if (Array.isArray(saved)) {
      history.value = saved.filter(item => item && typeof item.title === 'string' && Number.isFinite(item.at)).slice(0, 100);
    }
  } catch {}

  function save() {
    try { localStorage.setItem(historyKey, JSON.stringify(history.value)); } catch {}
  }

  function clearHistory() {
    history.value = [];
    notice.value = null;
    save();
  }

  function recordRequest(track, snapshot) {
    const item = [snapshot.current, ...snapshot.pending].find(entry => entry?.track.id === track.id);
    history.value = [{
      id: item?.id, title: track.title, artist: track.artist, at: Date.now(),
    }, ...history.value].slice(0, 100);
    save();
  }

  const desktopSupported = computed(() => typeof Notification !== 'undefined');
  const desktopEnabled = ref(desktopSupported.value && Notification.permission === 'granted');
  async function enableDesktop() {
    if (desktopSupported.value) desktopEnabled.value = await Notification.requestPermission() === 'granted';
  }

  watch([() => queue.value?.current?.id, history], ([id]) => {
    const entry = id && history.value.find(item => item.id === id && !item.notified);
    if (!entry) return;
    entry.notified = true;
    save();
    notice.value = entry.title;
    if (desktopEnabled.value) {
      try { new Notification(document.documentElement.lang === 'en' ? 'Your song is up' : 'ถึงคิวเพลงของคุณแล้ว', { body: entry.title, tag: 'queue-' + id }); } catch {}
    }
  }, { immediate: true });

  return { history, notice, clearHistory, recordRequest, desktopSupported, desktopEnabled, enableDesktop };
}
