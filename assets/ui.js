import { call, esc } from './api.js?v=202612281640';

const HOLLY = `<svg viewBox="0 0 40 32" aria-hidden="true">
  <path d="M20 17C15 9 7 9 2 13c3 1 3 4 1 6 4 1 6 4 5 7 5-2 9-5 12-9z" fill="#2f8f4e"/>
  <path d="M20 17c5-8 13-8 18-4-3 1-3 4-1 6-4 1-6 4-5 7-5-2-9-5-12-9z" fill="#3aa45c"/>
  <circle cx="17" cy="18" r="3.4" fill="#d6283b"/><circle cx="23" cy="18" r="3.4" fill="#e23a4b"/><circle cx="20" cy="13.5" r="3.4" fill="#c81f33"/>
</svg>`;
const FLAKES = ['❄', '❅', '❆'];

/** Background: falling snow that piles up at the bottom, the odd sprig of holly, and twinkling stars. */
export function snow() {
  const el = document.querySelector('.snow');
  if (!el) return;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pile = snowPile(el);
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'clear-snow';
  clearBtn.textContent = 'Clear snow';
  clearBtn.addEventListener('click', () => pile.clear());
  document.body.appendChild(clearBtn);
  const fall = (node, min, max, drift, settles = 0) => {
    const left = rnd(0, 100);
    const dx = rnd(-drift, drift);
    node.style.left = `${left}%`;
    node.style.animationDuration = `${rnd(min, max)}s`;
    node.style.animationDelay = `${-rnd(0, max)}s`;
    node.style.setProperty('--drift', `${dx}px`);
    node.style.setProperty('--spin', `${rnd(-360, 360)}deg`);
    // Each time a flake reaches the bottom it adds to the drift where it landed.
    if (settles) node.addEventListener('animationiteration', () => pile.add((left / 100) * window.innerWidth + dx, settles));
    el.appendChild(node);
  };
  for (let i = 0; i < 26; i++) { // soft dots
    const d = document.createElement('i');
    d.className = 'dot';
    d.style.width = d.style.height = `${rnd(2, 6)}px`;
    d.style.opacity = rnd(0.25, 0.7).toFixed(2);
    fall(d, 10, 28, 40, 1);
  }
  for (let i = 0; i < 16; i++) { // snowflakes
    const f = document.createElement('i');
    f.className = 'flake';
    f.textContent = FLAKES[i % FLAKES.length];
    f.style.fontSize = `${rnd(14, 30)}px`;
    f.style.opacity = rnd(0.35, 0.8).toFixed(2);
    fall(f, 14, 30, 60, 2);
    f.addEventListener('click', () => {
      if (f.classList.contains('opened')) return;
      launchFlake(f);
      f.classList.add('opened'); // hidden until it falls again from the top
      f.addEventListener('animationiteration', () => f.classList.remove('opened'), { once: true });
    });
  }
  // Holly falls in its own layer in front of the page so every sprig can be clicked. Where there's
  // room it keeps to the clear space either side of the quiz, so it doesn't drift over the questions.
  const front = document.createElement('div');
  front.className = 'snow snow-front';
  document.body.appendChild(front);
  const hollyLane = (h, w) => {
    const W = window.innerWidth;
    const shell = document.querySelector('.shell');
    const s = shell ? shell.getBoundingClientRect() : null;
    const pad = 24; // room for the gentle sideways drift
    const lanes = [];
    if (s && s.width) {
      if (s.left - w - pad * 2 > 0) lanes.push([pad, s.left - w - pad]);
      if (W - s.right - w - pad * 2 > 0) lanes.push([s.right + pad, W - w - pad]);
    }
    const total = lanes.reduce((n, [a, b]) => n + (b - a), 0);
    let x = rnd(0, Math.max(0, W - w));
    if (total > 0) {
      let r = Math.random() * total;
      for (const [a, b] of lanes) { if (r <= b - a) { x = a + r; break; } r -= b - a; }
    }
    h.style.left = `${x}px`;
    h.style.setProperty('--drift', `${rnd(-pad, pad)}px`);
  };
  for (let i = 0; i < 6; i++) { // holly
    const h = document.createElement('i');
    h.className = 'holly';
    h.innerHTML = HOLLY;
    const w = rnd(40, 60);
    h.style.width = `${w}px`;
    fall(h, 24, 40, 80);
    front.appendChild(h);
    hollyLane(h, w);
    h.addEventListener('animationiteration', () => hollyLane(h, w)); // new lane each time it falls
    h.style.setProperty('--spin', `${rnd(-40, 40)}deg`); // holly tumbles gently
    h.title = 'Click me';
    h.addEventListener('click', () => {
      if (h.classList.contains('opened')) return;
      christmasCard(h.getBoundingClientRect(), pile);
      h.classList.add('opened'); // hidden until it falls again from the top
      h.addEventListener('animationiteration', () => h.classList.remove('opened'), { once: true });
    });
  }
  const stars = [];
  for (let i = 0; i < 22; i++) { // five-pointed stars that twinkle; click one and it zooms off and bursts
    const st = document.createElement('i');
    st.className = 'star';
    st.textContent = '★';
    st.style.fontSize = `${rnd(14, 30)}px`; // same range as the snowflakes
    st.style.animationDuration = `${rnd(1.6, 4.5)}s`;
    st.style.animationDelay = `${-rnd(0, 4.5)}s`;
    st.addEventListener('click', () => {
      if (st.classList.contains('opened')) return;
      launchFlake(st, { star: true });
      st.classList.add('opened');
      setTimeout(() => { st.classList.remove('opened'); placeStar(st); }, 4000 + Math.random() * 4000);
    });
    el.appendChild(st);
    stars.push(st);
  }
  // Stars hidden behind the quiz can't be clicked, so keep every star where nothing covers it.
  const placeAll = () => stars.forEach((st) => { if (!st.classList.contains('opened')) placeStar(st); });
  requestAnimationFrame(placeAll);
  setInterval(() => stars.forEach((st) => {
    if (st.classList.contains('opened')) return;
    if (st.classList.contains('tucked') || !isClickable(st)) placeStar(st);
  }), 2500);
  window.addEventListener('resize', placeAll);
  const starBtn = document.createElement('button');
  starBtn.type = 'button';
  starBtn.className = 'replace-stars';
  starBtn.textContent = 'Replace stars';
  starBtn.addEventListener('click', () => stars.forEach((st) => { st.classList.remove('opened'); placeStar(st); }));
  document.body.appendChild(starBtn);
}

/**
 * Snow that piles up along the bottom of the screen. Heights live in 4px columns; each landing adds
 * a soft bump, and a little smoothing each frame turns the bumps into rolling drifts. The pile is
 * kept for the browser session so it survives page reloads.
 */
function snowPile(container) {
  const KEY = 'xmasquiz.snowpile';
  const STEP = 4;
  const canvas = document.createElement('canvas');
  canvas.className = 'pile';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, cols = [], dirty = true;
  let saved = [];
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { saved = []; }

  const maxH = () => Math.min(110, Math.max(50, window.innerHeight * 0.12));
  function resize() {
    const old = cols.length ? cols : saved;
    w = window.innerWidth;
    h = Math.ceil(maxH()) + 20;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr; canvas.height = h * dpr;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.ceil(w / STEP) + 2;
    cols = Array.from({ length: n }, (_, i) => (old.length ? old[Math.floor((i / n) * old.length)] || 0 : 0));
    dirty = true;
  }

  function add(x, amount) {
    const sigma = 34, peak = 4 * amount, cap = maxH();
    const c = Math.round(x / STEP);
    const span = Math.ceil((3 * sigma) / STEP);
    for (let i = c - span; i <= c + span; i++) {
      if (i < 0 || i >= cols.length) continue;
      const d = (i - c) * STEP;
      // Grows more slowly as it gets deep, so it never quite reaches the cap.
      cols[i] = Math.min(cap, cols[i] + peak * Math.exp(-(d * d) / (2 * sigma * sigma)) * (1 - cols[i] / cap));
    }
    dirty = true;
  }

  function draw() {
    if (dirty) {
      for (let i = 1; i < cols.length - 1; i++) cols[i] = cols[i] * 0.9 + (cols[i - 1] + cols[i + 1]) * 0.05;
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createLinearGradient(0, h - maxH(), 0, h);
      g.addColorStop(0, 'rgba(240, 247, 255, 0.95)');
      g.addColorStop(1, 'rgba(200, 220, 245, 0.9)');
      ctx.fillStyle = g;
      ctx.shadowColor = 'rgba(190, 215, 255, 0.55)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, h);
      cols.forEach((v, i) => ctx.lineTo(i * STEP, h - v));
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      dirty = false;
    }
    requestAnimationFrame(draw);
  }

  resize();
  window.addEventListener('resize', resize);
  setInterval(() => { try { sessionStorage.setItem(KEY, JSON.stringify(cols.map((v) => Math.round(v)))); } catch {} }, 5000);
  requestAnimationFrame(draw);
  const clear = () => {
    cols = cols.map(() => 0);
    dirty = true;
    try { sessionStorage.removeItem(KEY); } catch {}
  };
  const heightAt = (x) => cols[Math.max(0, Math.min(cols.length - 1, Math.round(x / STEP)))] || 0;
  return { add, heightAt, clear };
}

/** True if a click at the middle of this element would reach it (nothing on top). */
function isClickable(node) {
  const r = node.getBoundingClientRect();
  if (!r.width) return false;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit === node;
}

/** Puts a star somewhere in the upper sky that isn't covered by the quiz; hides it if there's no room. */
function placeStar(st) {
  st.classList.remove('tucked');
  for (let tries = 0; tries < 30; tries++) {
    st.style.left = `${2 + Math.random() * 94}%`;
    st.style.top = `${2 + Math.random() * 68}%`;
    if (isClickable(st)) return;
  }
  st.classList.add('tucked');
}

/** A clicked snowflake (or star) rockets up the screen leaving a sparkling vapour trail; stars burst at the top. */
function launchFlake(flake, { star = false } = {}) {
  const r = flake.getBoundingClientRect();
  const size = parseFloat(flake.style.fontSize) || 20;
  const rocket = document.createElement('div');
  rocket.className = star ? 'rocket-flake rocket-star' : 'rocket-flake';
  rocket.textContent = flake.textContent;
  rocket.style.fontSize = `${size * 1.15}px`;
  document.body.appendChild(rocket);

  const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
  const wobble = (Math.random() - 0.5) * 120; // drifts a little sideways on the way up
  const y1 = star ? Math.min(60, y0 * 0.15) : -80; // stars burst just below the top edge
  const duration = 700 + Math.max(0, y0) * 0.6;
  const start = performance.now();
  let lastSpark = 0;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const e = t * t * (2.2 - 1.2 * t); // slow start, then whoosh
    const x = x0 + wobble * Math.sin(t * Math.PI * 0.9);
    const y = y0 + (y1 - y0) * e;
    rocket.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${t * 720}deg)`;
    if (now - lastSpark > 16) { sparkle(x, y + size * 0.4, size, star ? STAR_COLOURS : SPARK_COLOURS); lastSpark = now; }
    if (t < 1) requestAnimationFrame(step);
    else {
      rocket.remove();
      if (star) explodeStar(x, y, size);
    }
  };
  requestAnimationFrame(step);
}

const SPARK_COLOURS = ['#ffffff', '#dff0ff', '#ffe9a8', '#bfe0ff'];
const STAR_COLOURS = ['#fff6d6', '#ffe9a8', '#ffd36b', '#ffb84d', '#ffffff'];

/** A clicked star bursts into a ring of golden sparks with a bright flash. */
function explodeStar(x, y, size) {
  const flash = document.createElement('i');
  flash.className = 'star-flash';
  flash.style.left = `${x}px`;
  flash.style.top = `${y}px`;
  flash.style.width = flash.style.height = `${size * 2.2}px`;
  document.body.appendChild(flash);
  flash.animate([
    { transform: 'translate(-50%, -50%) scale(0.3)', opacity: 1 },
    { transform: 'translate(-50%, -50%) scale(1.8)', opacity: 0 },
  ], { duration: 450, easing: 'ease-out', fill: 'forwards' }).finished.then(() => flash.remove());

  const n = 22;
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    p.className = 'spark';
    const s = 2 + Math.random() * (size / 6);
    p.style.width = p.style.height = `${s}px`;
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.background = STAR_COLOURS[(Math.random() * STAR_COLOURS.length) | 0];
    document.body.appendChild(p);
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.3;
    const d = size * (2 + Math.random() * 2.5);
    const dx = Math.cos(a) * d, dy = Math.sin(a) * d;
    p.animate([
      { transform: 'translate(-50%, -50%)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px))`, opacity: 1, offset: 0.6 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 25}px)) scale(0.3)`, opacity: 0 },
    ], { duration: 900 + Math.random() * 600, easing: 'cubic-bezier(.15,.7,.35,1)', fill: 'forwards' }).finished.then(() => p.remove());
  }
}
function sparkle(x, y, size, colours = SPARK_COLOURS) {
  for (let i = 0; i < 2; i++) {
    const p = document.createElement('i');
    p.className = 'spark';
    const s = 2 + Math.random() * (size / 7);
    p.style.width = p.style.height = `${s}px`;
    p.style.left = `${x + (Math.random() - 0.5) * size * 0.5}px`;
    p.style.top = `${y + (Math.random() - 0.5) * size * 0.3}px`;
    p.style.background = colours[(Math.random() * colours.length) | 0];
    document.body.appendChild(p);
    const dx = (Math.random() - 0.5) * 30, dy = 10 + Math.random() * 40;
    p.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.2)`, opacity: 0 },
    ], { duration: 600 + Math.random() * 700, easing: 'ease-out', fill: 'forwards' }).finished.then(() => p.remove());
  }
}

/**
 * A little Christmas card that springs out of a clicked sprig of holly, opens to say
 * "Happy Christmas", and keeps falling until it settles on the snow, then fades away.
 */
function christmasCard(from, pile) {
  const W = 132, H = 92;
  const card = document.createElement('div');
  card.className = 'xcard';
  card.setAttribute('role', 'img');
  card.setAttribute('aria-label', 'A Christmas card saying Happy Christmas');
  card.innerHTML = `<div class="xcard-inside"><span>Happy<br>Christmas</span></div><div class="xcard-cover">${HOLLY}</div>`;
  const x0 = Math.max(4, Math.min(window.innerWidth - W - 4, from.left + from.width / 2 - W / 2));
  const y0 = Math.max(4, from.top + from.height / 2 - H / 2);
  card.style.left = `${x0}px`;
  card.style.top = `${y0}px`;
  document.body.appendChild(card);

  const sway = (Math.random() < 0.5 ? -1 : 1) * (30 + Math.random() * 40);
  const restY = window.innerHeight - H - Math.max(0, pile.heightAt(x0 + W / 2 + sway) - 18);
  const drop = Math.max(0, restY - y0);
  const duration = 1500 + drop * 9; // about 110 px a second, like a card fluttering down
  const tilt = (Math.random() - 0.5) * 24;
  card.animate([
    { transform: 'translate(0, 0) rotate(0deg)' },
    { transform: `translate(${sway * 0.6}px, ${drop * 0.25}px) rotate(${-tilt}deg)`, offset: 0.25 },
    { transform: `translate(${-sway * 0.3}px, ${drop * 0.5}px) rotate(${tilt}deg)`, offset: 0.5 },
    { transform: `translate(${sway * 0.8}px, ${drop * 0.75}px) rotate(${-tilt / 2}deg)`, offset: 0.75 },
    { transform: `translate(${sway}px, ${drop}px) rotate(${tilt / 3}deg)` },
  ], { duration, easing: 'ease-in-out', fill: 'forwards' }).finished.then(() => {
    setTimeout(() => {
      card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1200, fill: 'forwards' }).finished.then(() => card.remove());
    }, 4000);
  });
}

/** Wires up every Show/Hide button inside `root` to reveal or hide its password field. */
export function showHide(root) {
  root.querySelectorAll('.pw-toggle').forEach((btn) => {
    const input = document.getElementById(btn.getAttribute('aria-controls'));
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-pressed', String(show));
      input.focus();
    });
  });
}

let toastTimer;
/**
 * Small message at the bottom of the screen. Options: `action` ({ label, onClick }) adds a button,
 * `error` styles it as a warning, and `ms` sets how long it stays (0 = until dismissed).
 */
export function toast(message, { action = null, error = false, ms = 4000 } = {}) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = error ? 'toast toast-error' : 'toast';
  t.setAttribute('role', error ? 'alert' : 'status');
  const text = document.createElement('span');
  text.textContent = message;
  t.appendChild(text);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm';
    b.textContent = action.label;
    b.addEventListener('click', () => { t.remove(); action.onClick(); });
    t.appendChild(b);
  }
  if (error) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'toast-close';
    x.setAttribute('aria-label', 'Dismiss');
    x.textContent = '×';
    x.addEventListener('click', () => t.remove());
    t.appendChild(x);
  }
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => t.remove(), ms);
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

/* Leaderboard place: teams on equal points share a place (1, 1, 3). */
export function rankOf(list, i) {
  return list.findIndex((t) => t.points === list[i].points) + 1;
}
