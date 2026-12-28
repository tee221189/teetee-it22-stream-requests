import { ref } from 'vue';
import english from './en.json';

const params = new URLSearchParams(location.search);
function preference(key, fallback) {
  try { return localStorage.getItem('teetee.' + key) || fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem('teetee.' + key, value); } catch {}
}

export const language = (params.get('lang') || preference('language', 'th')) === 'en' ? 'en' : 'th';
document.documentElement.lang = language;

export function t(key, variables = {}) {
  const label = language === 'en' && Object.hasOwn(english, key) ? english[key] : String(key ?? '');
  return label.replace(/\{(\w+)\}/g, (token, name) => variables[name] ?? token);
}

export function errorText(message, status) {
  const template = String(message).match(/^(ข้อมูลเพลง(?: YouTube)?ไม่ถูกต้อง หรือยาวเกินกำหนด) \((\d+) นาที\)$/);
  if (template) return t(template[1] + ' ({minutes} นาที)', { minutes: template[2] });
  if (language === 'th' || Object.hasOwn(english, message) || !/[ก-๙]/.test(message)) return t(message);
  return status ? 'The request failed (HTTP ' + status + ').' : 'Could not connect to the server.';
}

export function changeLanguage(value) {
  save('language', value);
  const url = new URL(location.href);
  url.searchParams.set('lang', value);
  location.assign(url);
}

export const theme = ref(preference('theme', 'dark') === 'light' ? 'light' : 'dark');
document.documentElement.dataset.theme = theme.value;

export function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme.value;
  save('theme', theme.value);
}
