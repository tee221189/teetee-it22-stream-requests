import { onScopeDispose, ref } from 'vue';
import { accessKey, api } from '../api.js';
import { usePoll } from './usePoll.js';

export function useQueue() {
  const queue = ref(null);
  const connected = ref(false);
  const checked = ref(false);
  const adminAvailable = ref(false);
  let revision = 0;
  let events;
  let refresh;
  let queuedRefresh = false;
  const eventsController = new AbortController();

  function apply(snapshot) {
    revision++;
    queue.value = snapshot;
    if (typeof snapshot.adminAvailable === 'boolean') adminAvailable.value = snapshot.adminAvailable;
    connected.value = true;
  }

  async function update(path, options) {
    const snapshot = await api(path, options);
    apply(snapshot);
    return snapshot;
  }

  async function read(signal) {
    if (refresh) {
      queuedRefresh = true;
      return refresh;
    }
    const requestedRevision = revision;
    refresh = (async () => {
      try {
        const snapshot = await api('state', { signal, auth: Boolean(accessKey) });
        if (!signal.aborted && revision === requestedRevision) apply(snapshot);
      } catch {
        if (!signal.aborted && revision === requestedRevision) connected.value = false;
      } finally {
        if (!signal.aborted) checked.value = true;
      }
    })();
    try {
      await refresh;
    } finally {
      refresh = null;
      if (queuedRefresh && !eventsController.signal.aborted) {
        queuedRefresh = false;
        void read(eventsController.signal);
      }
    }
  }

  const startPolling = usePoll(read, import.meta.env.MODE === 'vercel' ? 1500 : 3000);
  function start() {
    startPolling();
    if (events || import.meta.env.MODE === 'vercel' || typeof EventSource === 'undefined') return;
    events = new EventSource('/api/events');
    events.onmessage = () => { void read(eventsController.signal); };
  }

  onScopeDispose(() => {
    events?.close();
    eventsController.abort();
  });

  return { queue, connected, checked, adminAvailable, start, update };
}
