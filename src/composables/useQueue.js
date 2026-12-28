import { ref } from 'vue';
import { api } from '../api.js';
import { usePoll } from './usePoll.js';

export function useQueue() {
  const queue = ref(null);
  const connected = ref(false);
  const adminAvailable = ref(false);
  let revision = 0;

  function apply(snapshot) {
    revision++;
    queue.value = snapshot;
    if (typeof snapshot.adminAvailable === 'boolean') adminAvailable.value = snapshot.adminAvailable;
    connected.value = true;
  }

  async function update(path, options) {
    apply(await api(path, options));
  }

  const start = usePoll(async signal => {
    const requestedRevision = revision;
    try {
      const snapshot = await api('state', { signal });
      if (revision === requestedRevision) apply(snapshot);
    } catch {
      if (!signal.aborted && revision === requestedRevision) connected.value = false;
    }
  }, 1500);

  return { queue, connected, adminAvailable, start, update };
}
