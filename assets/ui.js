import { call, esc } from './api.js';

export function snow(count = 36) {
  const el = document.querySelector('.snow');
  if (!el) return;
  for (let i = 0; i < count; i++) {
    const f = document.createElement('i');
    const size = 2 + Math.random() * 5;
    f.style.left = `${Math.random() * 100}%`;
    f.style.width = f.style.height = `${size}px`;
    f.style.opacity = (0.25 + Math.random() * 0.55).toFixed(2);
    f.style.animationDuration = `${10 + Math.random() * 18}s`;
    f.style.animationDelay = `${-Math.random() * 28}s`;
    f.style.setProperty('--drift', `${-40 + Math.random() * 80}px`);
    el.appendChild(f);
  }
}

let toastTimer;
export function toast(message) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = message;
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 4000);
}

/** In-page confirm dialog. Resolves true on confirm, false on cancel. */
export function modal({ title, body = '', html = '', confirm = 'OK', cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    const o = document.createElement('div');
    o.className = 'overlay';
    o.innerHTML = `
      <div class="card modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <h3>${esc(title)}</h3>
        ${body ? `<p class="muted" style="margin:0">${esc(body)}</p>` : ''}
        ${html ? `<div style="margin-top:14px;max-height:60vh;overflow:auto">${html}</div>` : ''}
        <div class="actions">
          ${cancel ? `<button class="btn ghost" data-r="0">${esc(cancel)}</button>` : ''}
          <button class="btn primary" data-r="1">${esc(confirm)}</button>
        </div>
      </div>`;
    const close = (r) => { o.remove(); document.removeEventListener('keydown', onKey); resolve(r); };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    o.addEventListener('click', (e) => {
      if (e.target === o) return close(false);
      const b = e.target.closest('[data-r]');
      if (b) close(b.dataset.r === '1');
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(o);
    o.querySelector('[data-r="1"]').focus();
  });
}

export function lightbox(src) {
  const o = document.createElement('div');
  o.className = 'overlay lightbox';
  o.innerHTML = `<img alt="" src="${src}">`;
  o.addEventListener('click', () => o.remove());
  document.body.appendChild(o);
}

const mediaCache = new Map();

/** Resolve a question's media to a URL: https links pass through, Drive file names are fetched via the API. */
export function loadMedia(name, auth) {
  if (/^https?:\/\//i.test(name)) return Promise.resolve(name);
  if (!mediaCache.has(name)) {
    const p = call('media', { ...auth, name }).then(({ mime, data }) => {
      const bin = atob(data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    });
    p.catch(() => mediaCache.delete(name));
    mediaCache.set(name, p);
  }
  return mediaCache.get(name);
}

const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

function fmt(t) {
  if (!isFinite(t)) return '0:00';
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

/** A styled audio player with a waveform-style progress bar. */
export function audioPlayer(src) {
  const wrap = document.createElement('div');
  wrap.className = 'audio-player';
  const BARS = 48;
  const heights = Array.from({ length: BARS }, (_, i) => 25 + Math.abs(Math.sin(i * 1.7) * 55) + ((i * 37) % 20));
  wrap.innerHTML = `
    <button class="play" aria-label="Play">${PLAY}</button>
    <div class="track">
      <div class="bars" role="slider" aria-label="Seek" tabindex="0">${heights.map((h) => `<i style="height:${Math.min(100, h)}%"></i>`).join('')}</div>
      <div class="time"><span class="cur">0:00</span><span class="dur">0:00</span></div>
    </div>
    <audio preload="auto" src="${src}"></audio>`;
  const audio = wrap.querySelector('audio');
  const btn = wrap.querySelector('.play');
  const bars = [...wrap.querySelectorAll('.bars i')];
  const update = () => {
    const pct = audio.duration ? audio.currentTime / audio.duration : 0;
    bars.forEach((b, i) => b.classList.toggle('on', i / BARS < pct));
    wrap.querySelector('.cur').textContent = fmt(audio.currentTime);
  };
  audio.addEventListener('loadedmetadata', () => { wrap.querySelector('.dur').textContent = fmt(audio.duration); });
  audio.addEventListener('timeupdate', update);
  audio.addEventListener('play', () => { wrap.classList.add('playing'); btn.innerHTML = PAUSE; btn.setAttribute('aria-label', 'Pause'); });
  audio.addEventListener('pause', () => { wrap.classList.remove('playing'); btn.innerHTML = PLAY; btn.setAttribute('aria-label', 'Play'); });
  audio.addEventListener('ended', () => { audio.currentTime = 0; update(); });
  btn.addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  wrap.querySelector('.bars').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (audio.duration) audio.currentTime = ((e.clientX - r.left) / r.width) * audio.duration;
  });
  wrap.querySelector('.bars').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
    if (e.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
  });
  return wrap;
}
