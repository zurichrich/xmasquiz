export class ApiError extends Error {}

function apiUrl() {
  // On localhost (dev/server.mjs) use the mock backend unless ?live is in the address.
  if (location.hostname === 'localhost' && !/[?&]live\b/.test(location.search)) return '/api';
  return (window.QUIZ_CONFIG && window.QUIZ_CONFIG.apiUrl) || '/api';
}

/** POST an action to the Apps Script backend. text/plain avoids a CORS preflight. */
export async function call(action, data = {}) {
  let res;
  try {
    res = await fetch(apiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...data }),
      redirect: 'follow',
    });
  } catch {
    throw new ApiError('Network problem: check your connection and try again');
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new ApiError('The quiz server sent an unexpected reply');
  }
  if (!json.ok) throw new ApiError(json.error || 'Something went wrong');
  return json;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function mediaKind(src) {
  if (!src) return '';
  const path = src.split('?')[0].toLowerCase();
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(path)) return 'audio';
  if (/\.(mp4|webm|mov)$/.test(path)) return 'video';
  return 'image';
}

export function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
