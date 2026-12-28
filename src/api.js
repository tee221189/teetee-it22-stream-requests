import { errorText } from './locale.js';

const adminStorageKey = 'teetee.adminAccess';
export const accessKey = location.hash.slice(1) || (location.pathname === '/obs' ? '' : readAdminKey());

function readAdminKey() {
  try { return sessionStorage.getItem(adminStorageKey) ?? ''; } catch { return ''; }
}

export function rememberAdminKey() {
  try { sessionStorage.setItem(adminStorageKey, accessKey); } catch {}
}

export async function api(path, { body, auth = false, signal } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth) headers.Authorization = 'Bearer ' + accessKey;
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  }).catch(error => {
    if (signal?.aborted) throw error;
    throw new Error(errorText('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'));
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    throw Object.assign(new Error(errorText(result?.error || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้', response.status)), { status: response.status });
  }
  return result;
}
