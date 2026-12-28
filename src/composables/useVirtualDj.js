import { computed, ref } from 'vue';
import { api } from '../api.js';
import { usePoll } from './usePoll.js';

const statusLabels = {
  connecting: 'กำลังตรวจสอบประวัติ VirtualDJ',
  missing: 'ยังไม่พบไฟล์ tracklist.txt ของ VirtualDJ',
  waiting: 'รอรายการใหม่จากประวัติ VirtualDJ',
  ready: 'อ่านประวัติ VirtualDJ ได้แล้ว',
  unreadable: 'อ่านไฟล์ประวัติ VirtualDJ ไม่ได้',
  disconnected: 'เชื่อมต่อเซิร์ฟเวอร์เว็บไม่ได้',
};

export function useVirtualDj(enabled) {
  const result = ref({ status: 'connecting', track: null });
  const item = computed(() => result.value.track ? { track: result.value.track } : null);
  const message = computed(() => statusLabels[result.value.status]);
  const history = computed(() => result.value.history ?? []);

  const start = usePoll(async signal => {
    if (!enabled()) return;
    try {
      const snapshot = await api('virtualdj', { auth: true, signal });
      if (enabled() && !signal.aborted) result.value = snapshot;
    } catch {
      if (!signal.aborted) result.value = { status: 'disconnected', track: null };
    }
  }, 1000);

  return { item, history, message, start };
}
