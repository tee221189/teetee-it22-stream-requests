import { onScopeDispose } from 'vue';

export function usePoll(task, interval) {
  let active = false;
  let timer;
  let controller;

  async function poll() {
    if (!active) return;
    controller = new AbortController();
    try {
      await task(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) console.warn('Polling failed; retrying', error);
    } finally {
      if (active) timer = setTimeout(poll, interval);
    }
  }

  function start() {
    if (active) return;
    active = true;
    void poll();
  }

  onScopeDispose(() => {
    active = false;
    clearTimeout(timer);
    controller?.abort();
  });

  return start;
}
