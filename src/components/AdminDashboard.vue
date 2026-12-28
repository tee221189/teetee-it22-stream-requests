<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { usePoll } from '../composables/usePoll.js';
import { language, t } from '../locale.js';

const props = defineProps({
  queue: { type: Object, required: true },
  busy: Boolean,
  cloud: Boolean,
  action: { type: Function, required: true },
  update: { type: Function, required: true },
});
const limits = ref({ ...props.queue.requestRules });
const opensAt = ref('');
const closesAt = ref('');
const banName = ref('');
const health = ref(null);
const healthFailed = ref(false);
const dataType = ref('backup');
const selectedFile = ref(null);
const authorizedForPlayback = ref(false);
const replaceConfirmed = ref(false);
const transferring = ref(false);
const message = ref('');
const eventRows = computed(() => props.queue.audit ?? []);
const countLabels = {
  requested: 'คำขอที่รับแล้ว', played: 'เพลงที่เล่นจบ', skipped: 'เพลงที่ข้าม', votes: 'คะแนนโหวตสุทธิ',
};
const eventLabels = {
  request: 'ขอเพลง', ended: 'เล่นจบ', skip: 'ข้ามเพลง', pause: 'พักเพลง', resume: 'เล่นต่อ',
  toggle: 'เปลี่ยนสถานะรับคำขอ', remove: 'นำเพลงออก', volume: 'ปรับเสียง', rules: 'แก้กติกา YouTube',
  scan: 'สแกนคลังเพลง', addTrack: 'เพิ่มเพลง', banRequester: 'แบนผู้ขอ', unbanRequester: 'ปลดแบนผู้ขอ',
  banTrack: 'แบนเพลง', unbanTrack: 'ปลดแบนเพลง', reorder: 'จัดคิว', rankVotes: 'เรียงตามคะแนนโหวต',
  requestRules: 'เปลี่ยนข้อจำกัดคำขอ', requestWindow: 'เปลี่ยนเวลารับคำขอ',
  import: 'นำเข้าคลังเพลง', restore: 'กู้คืนข้อมูล', retryAudio: 'ลองเตรียมเสียงอีกครั้ง',
  fallbackAudio: 'สลับแหล่งเสียง',
};

function dateInput(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

watch(() => JSON.stringify(props.queue.requestWindow), () => {
  opensAt.value = dateInput(props.queue.requestWindow?.opensAt);
  closesAt.value = dateInput(props.queue.requestWindow?.closesAt);
}, { immediate: true });

watch(() => JSON.stringify(props.queue.requestRules), () => { limits.value = { ...props.queue.requestRules }; });

async function setWindow() {
  await props.action('requestWindow', { window: { opensAt: new Date(opensAt.value).getTime(), closesAt: new Date(closesAt.value).getTime() } });
}

async function ban() {
  if (await props.action('banRequester', { name: banName.value })) banName.value = '';
}

const pollHealth = usePoll(async signal => {
  try {
    health.value = await api('health', { auth: true, signal });
    healthFailed.value = false;
  } catch {
    if (!signal.aborted) healthFailed.value = true;
  }
}, 15_000);
onMounted(pollHealth);

function download(filename, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportData() {
  transferring.value = true;
  message.value = '';
  try {
    const data = await api('maintenance?type=' + dataType.value, { auth: true });
    download('stream-' + dataType.value + '.json', data);
    message.value = 'สร้างไฟล์ส่งออกแล้ว';
  } catch (error) {
    message.value = error.message;
  } finally {
    transferring.value = false;
  }
}

async function importData(event) {
  if (!selectedFile.value || !replaceConfirmed.value) return;
  const form = event.target;
  transferring.value = true;
  message.value = '';
  try {
    if (selectedFile.value.size > 1_990_000) throw new Error('ข้อมูลใหญ่เกินกำหนด');
    const data = JSON.parse(await selectedFile.value.text());
    await props.update('maintenance', { auth: true, body: { type: dataType.value, data, authorizedForPlayback: authorizedForPlayback.value } });
    message.value = 'นำเข้าข้อมูลแล้ว';
    selectedFile.value = null;
    replaceConfirmed.value = false;
    authorizedForPlayback.value = false;
    form.querySelector('input[type=file]').value = '';
  } catch (error) {
    message.value = error instanceof SyntaxError ? 'ข้อมูล JSON ไม่ถูกต้อง' : error.message;
  } finally {
    transferring.value = false;
  }
}
</script>

<template>
  <div class="dashboard-grid">
    <section class="panel">
      <h2>{{ t('นโยบายรับคำขอ') }}</h2>
      <form class="dashboard-form" @submit.prevent="action('requestRules', limits)">
        <label>{{ t('จำนวนเพลงสูงสุดในคิวรอ') }}<input v-model.number="limits.queueLimit" type="number" min="1" max="100" required></label>
        <label>{{ t('จำนวนเพลงพร้อมกันต่อชื่อผู้ขอ') }}<input v-model.number="limits.perRequester" type="number" min="1" max="100" required></label>
        <label>{{ t('เวลารอก่อนขอเพลงอีกครั้ง (วินาที)') }}<input v-model.number="limits.cooldownSeconds" type="number" min="0" max="600" required></label>
        <button type="submit" :disabled="busy">{{ t('บันทึกข้อจำกัด') }}</button>
      </form>
      <form class="dashboard-form" @submit.prevent="setWindow">
        <label>{{ t('เปิดรับเวลา') }}<input v-model="opensAt" type="datetime-local" required></label>
        <label>{{ t('ปิดรับเวลา') }}<input v-model="closesAt" type="datetime-local" required></label>
        <div class="actions">
          <button type="submit" :disabled="busy">{{ t('บันทึกเวลา') }}</button>
          <button v-if="queue.requestWindow" type="button" :disabled="busy" @click="action('requestWindow', { window: null })">{{ t('ยกเลิกตารางเวลา') }}</button>
        </div>
      </form>
      <p v-if="queue.requestWindow" class="muted">{{ new Date(queue.requestWindow.opensAt).toLocaleString(language) }} – {{ new Date(queue.requestWindow.closesAt).toLocaleString(language) }}</p>
      <form class="dashboard-form" @submit.prevent="ban">
        <label>{{ t('ชื่อผู้ขอที่ต้องการแบน') }}<input v-model.trim="banName" required maxlength="32"></label>
        <button type="submit" :disabled="busy">{{ t('แบนผู้ขอ') }}</button>
      </form>
    </section>
    <section class="panel">
      <div class="section-heading">
        <h2>{{ t('สถานะและสถิติ') }}</h2>
        <span class="status" :class="{ open: health && !healthFailed }">{{ t(healthFailed ? 'เซิร์ฟเวอร์ไม่พร้อมใช้งาน' : health ? 'เซิร์ฟเวอร์พร้อมใช้งาน' : 'กำลังตรวจสอบสถานะ') }}</span>
      </div>
      <p v-if="health" class="muted">{{ cloud ? 'Vercel Blob' : 'Local Node.js' }} · {{ t('{count} เพลง', { count: health.tracks ?? 0 }) }} · {{ new Date(health.at).toLocaleTimeString(language) }}</p>
      <dl class="stats-list">
        <div v-for="(label, key) in countLabels" :key="key"><dt>{{ t(label) }}</dt><dd>{{ queue.stats?.[key] ?? 0 }}</dd></div>
      </dl>
      <button type="button" @click="download('stream-report.json', { exportedAt: new Date().toISOString(), stats: queue.stats, events: eventRows })">{{ t('ส่งออกรายงาน') }}</button>
      <h3>{{ t('บันทึกเหตุการณ์') }}</h3>
      <p v-if="!eventRows.length" class="muted">{{ t('ยังไม่มีเหตุการณ์') }}</p>
      <ol v-else class="audit-list">
        <li v-for="(entry, index) in eventRows" :key="entry.at + '-' + index">
          <time :datetime="new Date(entry.at).toISOString()">{{ new Date(entry.at).toLocaleString(language) }}</time>
          <span>{{ t(eventLabels[entry.action] ?? entry.action) }}<span v-if="entry.detail"> · {{ entry.detail }}</span></span>
        </li>
      </ol>
    </section>
    <section class="panel data-panel">
      <h2>{{ t('สำรองและย้ายข้อมูล') }}</h2>
      <form class="dashboard-form" @submit.prevent="importData">
        <label>{{ t('ประเภทข้อมูล') }}
          <select v-model="dataType">
            <option value="backup">{{ t('ไฟล์สำรองการตั้งค่าและคลังเพลง') }}</option>
            <option value="catalog">{{ t('คลังเพลง JSON') }}</option>
          </select>
        </label>
        <button type="button" :disabled="busy || transferring" @click="exportData">{{ t('ดาวน์โหลด JSON') }}</button>
        <label>{{ t('เลือกไฟล์สำหรับนำเข้า') }}<input type="file" accept=".json,application/json" required @change="selectedFile = $event.target.files[0] ?? null; replaceConfirmed = false"></label>
        <label class="check-field"><input v-model="replaceConfirmed" type="checkbox" required>{{ t('ยืนยันการแทนที่ข้อมูลจากไฟล์') }}</label>
        <label v-if="cloud" class="check-field"><input v-model="authorizedForPlayback" type="checkbox" required>{{ t('ฉันมีสิทธิ์ใช้เสียงนี้ในการสตรีม') }}</label>
        <button type="submit" :disabled="busy || transferring || !selectedFile || !replaceConfirmed">{{ t('นำเข้าข้อมูล') }}</button>
      </form>
      <p class="feedback" role="status">{{ t(message) }}</p>
    </section>
  </div>
</template>
