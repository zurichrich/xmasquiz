import { call, esc, mediaKind, fmtDate, ApiError } from './api.js?v=202612281640';
import { snow, toast, modal, lightbox, loadMedia, audioPlayer, showHide, rankOf } from './ui.js?v=202612281640';

const app = document.getElementById('app');
const TOKEN_KEY = 'xmasquiz.token';

const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  data: null,        // response of the `quiz` action
  rounds: [],        // [{ name, questions: [...] }]
  index: 0,          // index into data.questions
  view: 'quiz',      // quiz | review
  saved: {},         // qid → last answer the server accepted
  drafts: {},        // qid → current answer in the UI
  saving: {},        // qid → Promise
  status: {},        // qid → 'saving' | 'ok' | 'err'
  savingSince: {},   // qid → when a save for it started (while in flight)
  savedAt: {},       // qid → when this device last finished saving it
  remote: {},        // qid → true when another device changed it since we last looked
  timers: {},
  syncing: null,     // Promise of the sync request in flight
};

const SYNC_MS = 15000;
let syncTimer;

snow();
document.title = window.QUIZ_CONFIG?.title || document.title;
start();

async function start() {
  if (!state.token) return renderLogin();
  try {
    await loadQuiz();
  } catch (err) {
    if (err instanceof ApiError && /sign in/i.test(err.message)) return signOut();
    renderFatal(err.message);
  }
}

async function loadQuiz() {
  const data = await call('quiz', { token: state.token });
  applyQuiz(data);
  route();
}

/** Take a fresh `quiz` response. Returns the ids of answers another device changed. */
function applyQuiz(data, sentAt = 0) {
  const changed = mergeAnswers(data.questions, sentAt);
  state.data = data;
  document.title = data.settings.title;
  state.rounds = [];
  for (const q of data.questions) {
    let r = state.rounds.find((x) => x.name === q.round);
    if (!r) state.rounds.push((r = { name: q.round, questions: [] }));
    r.questions.push(q);
  }
  // Keep question order grouped by round, as the tabs show them.
  data.questions = state.rounds.flatMap((r) => r.questions);
  return changed;
}

/**
 * Fold the server's answers into ours. An answer the family changed on another device replaces
 * ours unless this device has an unsaved edit to that question, in which case ours is kept and
 * will be saved over it.
 */
function mergeAnswers(questions, sentAt = 0) {
  const changed = [];
  for (const q of questions) {
    const server = q.myAnswer ?? '';
    const known = state.saved[q.id];
    // A reply can be older than this device's own save of the same question (the save landed while
    // the sync was on its way back). That is not another device's change, so don't undo it.
    if (sentAt && (q.id in state.savingSince || (state.savedAt[q.id] || 0) >= sentAt)) continue;
    if (known === undefined) {
      state.saved[q.id] = server;
      if (!(q.id in state.drafts)) state.drafts[q.id] = server;
      continue;
    }
    if (server === known) continue;
    const draft = state.drafts[q.id] ?? '';
    if (draft !== known) continue; // local edit in progress: it wins when it saves
    state.saved[q.id] = server;
    state.drafts[q.id] = server;
    state.remote[q.id] = true;
    changed.push(q.id);
  }
  return changed;
}

function route() {
  const d = state.data;
  const live = d.state === 'open' && !d.finished;
  if (live) scheduleSync(); else clearTimeout(syncTimer);
  if (d.state === 'notOpen') return renderNotOpen();
  if (d.finished || d.state === 'closed') return renderDone();
  if (state.view === 'review') return renderReview();
  return renderQuiz();
}

/* ------------------------------------------------------------------ */
/* Live sync between the family's devices                              */
/* ------------------------------------------------------------------ */

function scheduleSync(delay = SYNC_MS) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => (document.hidden ? scheduleSync() : syncNow()), delay);
}

/** Fetch the family's latest answers and show them without disturbing what this device is doing. */
function syncNow() {
  if (!state.token || !state.data) return Promise.resolve([]);
  if (state.syncing) return state.syncing; // share the request already in flight
  state.syncing = doSync();
  return state.syncing;
}

async function doSync() {
  try {
    const before = state.data;
    const sentAt = Date.now();
    const data = await call('quiz', { token: state.token });
    const current = before.questions[state.index]?.id;
    const changed = applyQuiz(data, sentAt); // also puts data.questions into round order, like before.questions
    const shape = (qs) => JSON.stringify(qs.map((q) => [q.id, q.round, q.question, q.media, q.options, q.points]));
    const sameQuestions = shape(data.questions) === shape(before.questions);
    const i = data.questions.findIndex((q) => q.id === current);
    if (i >= 0) state.index = i;

    if (data.finished || data.state !== 'open') {
      if (data.finished && !before.finished) toast('Your family has submitted the answers');
      route();
    } else if (!sameQuestions || (state.view === 'review' && changed.length)) {
      route();
    } else if (changed.length) {
      updateQuizInPlace(changed);
    }
    if (changed.length) {
      toast(changed.length === 1
        ? 'An answer was updated on another device'
        : `${changed.length} answers were updated on another device`);
    }
    return changed;
  } catch (err) {
    if (err instanceof ApiError && /sign in/i.test(err.message)) { signOut(); return []; }
    return []; // network blips: try again next round
  } finally {
    state.syncing = null;
    if (state.data && state.data.state === 'open' && !state.data.finished) scheduleSync();
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.data && state.data.state === 'open' && !state.data.finished) syncNow();
});

/** Apply remote changes to the question view without re-rendering (keeps music playing and focus). */
function updateQuizInPlace(changed) {
  const q = state.data.questions[state.index];
  if (!q || !document.getElementById('qcard')) return;
  if (changed.includes(q.id)) {
    const value = state.drafts[q.id] ?? '';
    app.querySelectorAll('[data-opt]').forEach((o) => {
      const on = o.dataset.opt === value;
      o.classList.toggle('selected', on);
      o.setAttribute('aria-checked', on);
    });
    const ta = document.getElementById('answer');
    if (ta) ta.value = value;
    renderSaveState(q.id);
  }
  refreshCounts();
}

/* ------------------------------------------------------------------ */
/* Login                                                               */
/* ------------------------------------------------------------------ */

function renderLogin(error = '') {
  const title = window.QUIZ_CONFIG?.title || 'Christmas Quiz';
  const words = title.split(' ');
  const lastWord = words.pop();
  app.innerHTML = `
    <section class="hero">
      <div class="brand-mark" style="margin:0 auto 18px;width:54px;height:54px;font-size:28px;border-radius:16px">🎄</div>
      <h1 class="display">${esc(words.join(' '))} <em>${esc(lastWord)}</em></h1>
      <p class="muted">Sign in with your family's team name and PIN. Answers save as you go, so you can come back any time before the quiz closes.</p>
    </section>
    <form class="card login-card" id="login" autocomplete="on">
      <div class="field">
        <label for="team">Team name</label>
        <input type="text" id="team" name="username" autocomplete="username" required placeholder="e.g. The Smiths">
      </div>
      <div class="field">
        <label for="pin">PIN</label>
        <div class="pw-wrap">
          <input type="password" id="pin" name="password" autocomplete="current-password" inputmode="numeric" required placeholder="••••">
          <button type="button" class="pw-toggle" aria-controls="pin" aria-pressed="false">Show</button>
        </div>
      </div>
      <button class="btn primary block" style="margin-top:20px" type="submit">Start the quiz</button>
      ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
    </form>`;
  const form = document.getElementById('login');
  showHide(form);
  form.team.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Signing in…';
    try {
      const res = await call('login', { team: form.team.value, pin: form.pin.value });
      state.token = res.token;
      localStorage.setItem(TOKEN_KEY, res.token);
      app.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
      await loadQuiz();
    } catch (err) {
      renderLogin(err.message);
      document.getElementById('team').value = form.team.value;
    }
  });
}

function signOut() {
  clearTimeout(syncTimer);
  localStorage.removeItem(TOKEN_KEY);
  Object.assign(state, { token: '', data: null, saved: {}, drafts: {}, status: {}, remote: {}, savingSince: {}, savedAt: {}, index: 0, view: 'quiz' });
  renderLogin();
}

function renderFatal(message) {
  app.innerHTML = `
    <div class="card center-state">
      <div class="big">🧊</div>
      <h2 class="display">Couldn't reach the quiz</h2>
      <p class="muted">${esc(message)}</p>
      <div style="margin-top:20px;display:flex;gap:10px;justify-content:center">
        <button class="btn primary" id="retry">Try again</button>
        <button class="btn ghost" id="out">Sign out</button>
      </div>
    </div>`;
  document.getElementById('retry').onclick = start;
  document.getElementById('out').onclick = signOut;
}

/* ------------------------------------------------------------------ */
/* Shared chrome                                                       */
/* ------------------------------------------------------------------ */

function topbar() {
  const d = state.data;
  return `
    <header class="topbar">
      <div class="brand"><div class="brand-mark">🎄</div><span class="display" style="font-size:1.05rem">${esc(d.settings.title)}</span></div>
      <div class="spacer"></div>
      ${d.settings.showLeaderboard ? '<button class="btn ghost sm" data-act="leaderboard">🏆 Scores</button>' : ''}
      <span class="team-pill"><span class="dot"></span>${esc(d.team)}</span>
      <button class="btn ghost sm" data-act="signout" title="Sign out">Sign out</button>
    </header>`;
}

function bindTopbar() {
  app.querySelector('[data-act=signout]')?.addEventListener('click', async () => {
    await flushAll();
    signOut();
  });
  app.querySelector('[data-act=leaderboard]')?.addEventListener('click', showLeaderboard);
}

function answeredCount() {
  return state.data.questions.filter((q) => String(state.drafts[q.id] ?? '').trim()).length;
}

function progress() {
  const total = state.data.questions.length;
  const done = answeredCount();
  const closes = state.data.settings.closesAt;
  return `
    <div class="progress-wrap">
      <div class="progress-meta"><span>${done} of ${total} answered</span><span>${closes ? `Closes ${esc(fmtDate(closes))}` : ''}</span></div>
      <div class="progress"><span style="width:${total ? (done / total) * 100 : 0}%"></span></div>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Question view                                                       */
/* ------------------------------------------------------------------ */

function renderQuiz() {
  const d = state.data;
  if (!d.questions.length) {
    app.innerHTML = topbar() + `<div class="card center-state"><div class="big">📝</div><h2 class="display">No questions yet</h2><p class="muted">The quizmaster hasn't added any questions. Check back soon.</p></div>`;
    return bindTopbar();
  }
  const q = d.questions[state.index];
  const round = state.rounds.find((r) => r.name === q.round);
  const posInRound = round.questions.indexOf(q);
  const value = state.drafts[q.id] ?? '';
  const last = state.index === d.questions.length - 1;

  app.innerHTML = `
    ${topbar()}
    ${progress()}
    <nav class="rounds" aria-label="Rounds">
      ${state.rounds.map((r) => {
        const done = r.questions.filter((x) => String(state.drafts[x.id] ?? '').trim()).length;
        return `<button class="chip ${r === round ? 'active' : ''}" data-round="${esc(r.name)}">${esc(r.name)}<span class="count">${done}/${r.questions.length}</span></button>`;
      }).join('')}
    </nav>
    <article class="card ${q.past ? 'has-ribbon' : ''}" id="qcard">
      ${q.past ? `<div class="ribbon" title="This question first appeared in an old family quiz"><span>From ${esc(q.past)} quiz</span></div>` : ''}
      <div class="q-head">
        <span class="q-num">Question ${posInRound + 1} of ${round.questions.length}</span>
        <span class="badge gold">${q.points} ${q.points === 1 ? 'point' : 'points'}</span>
        ${q.type === 'mc' ? '<span class="badge">Multiple choice</span>' : ''}
      </div>
      <div id="media"></div>
      <h2 class="q-text ${q.question.length > 120 ? 'long' : ''}">${esc(q.question)}</h2>
      ${q.type === 'mc'
        ? `<div class="options" role="radiogroup">${q.options.map((o, i) => `
            <button class="option ${o === value ? 'selected' : ''}" role="radio" aria-checked="${o === value}" data-opt="${esc(o)}">
              <span class="key">${String.fromCharCode(65 + i)}</span><span>${esc(o)}</span>
            </button>`).join('')}</div>`
        : `<textarea id="answer" rows="2" maxlength="500" placeholder="Type your answer…">${esc(value)}</textarea>`}
      <div class="q-foot">
        <button class="btn" data-nav="-1" ${state.index === 0 ? 'disabled' : ''}>← Back</button>
        <span class="save-state" id="save-state"></span>
        <div class="spacer"></div>
        ${last
          ? '<button class="btn primary" data-act="review">Review &amp; submit</button>'
          : '<button class="btn primary" data-nav="1">Next →</button>'}
      </div>
      <div class="dots">
        ${round.questions.map((x, i) => `<button class="${String(state.drafts[x.id] ?? '').trim() ? 'answered' : ''} ${x === q ? 'current' : ''}" data-goto="${d.questions.indexOf(x)}" aria-label="Question ${i + 1}">${i + 1}</button>`).join('')}
      </div>
    </article>
    <div style="text-align:center;margin-top:18px">
      <button class="btn ghost sm review-link" data-act="review">Check all your answers &amp; submit</button>
    </div>`;

  bindTopbar();
  renderSaveState(q.id);
  mountMedia(q, document.getElementById('media'));

  app.querySelectorAll('[data-round]').forEach((b) => b.addEventListener('click', () => {
    const r = state.rounds.find((x) => x.name === b.dataset.round);
    goTo(state.data.questions.indexOf(r.questions[0]));
  }));
  app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => goTo(state.index + Number(b.dataset.nav))));
  app.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goTo(Number(b.dataset.goto))));
  app.querySelectorAll('[data-act=review]').forEach((b) => b.addEventListener('click', () => { flush(q.id); state.view = 'review'; route(); window.scrollTo(0, 0); }));

  app.querySelectorAll('[data-opt]').forEach((b) => b.addEventListener('click', () => {
    state.drafts[q.id] = b.dataset.opt;
    delete state.remote[q.id];
    app.querySelectorAll('[data-opt]').forEach((o) => {
      const on = o === b;
      o.classList.toggle('selected', on);
      o.setAttribute('aria-checked', on);
    });
    refreshCounts();
    save(q.id);
  }));

  const ta = document.getElementById('answer');
  if (ta) {
    ta.addEventListener('input', () => {
      state.drafts[q.id] = ta.value;
      delete state.remote[q.id];
      refreshCounts();
      clearTimeout(state.timers[q.id]);
      state.timers[q.id] = setTimeout(() => save(q.id), 900);
    });
    ta.addEventListener('blur', () => flush(q.id));
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!last) goTo(state.index + 1); else flush(q.id);
      }
    });
  }
}

/** Update progress, round counts and question dots without re-rendering (keeps focus and audio). */
function refreshCounts() {
  const total = state.data.questions.length;
  const done = answeredCount();
  const bar = app.querySelector('.progress > span');
  if (bar) bar.style.width = `${(done / total) * 100}%`;
  const meta = app.querySelector('.progress-meta span');
  if (meta) meta.textContent = `${done} of ${total} answered`;
  const has = (x) => !!String(state.drafts[x.id] ?? '').trim();
  app.querySelectorAll('[data-round]').forEach((chip) => {
    const r = state.rounds.find((x) => x.name === chip.dataset.round);
    if (r) chip.querySelector('.count').textContent = `${r.questions.filter(has).length}/${r.questions.length}`;
  });
  app.querySelectorAll('.dots [data-goto]').forEach((dot) => {
    const x = state.data.questions[Number(dot.dataset.goto)];
    if (x) dot.classList.toggle('answered', has(x));
  });
}

function goTo(i) {
  const q = state.data.questions[state.index];
  if (q) flush(q.id);
  state.index = Math.max(0, Math.min(state.data.questions.length - 1, i));
  renderQuiz();
  document.getElementById('qcard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function mountMedia(q, el) {
  if (!q.media || !el) return;
  const kind = mediaKind(q.media);
  el.className = 'media';
  el.innerHTML = `<div class="audio-player"><span class="spinner"></span><span class="muted small">Loading ${kind === 'audio' ? 'music' : kind}…</span></div>`;
  try {
    const src = await loadMedia(q.media, { token: state.token });
    if (!el.isConnected) return;
    if (kind === 'audio') {
      el.innerHTML = '';
      el.appendChild(audioPlayer(src));
    } else if (kind === 'video') {
      el.innerHTML = `<video controls playsinline preload="metadata" src="${src}"></video>`;
    } else {
      el.innerHTML = `<img alt="Picture for this question" src="${src}">`;
      el.querySelector('img').addEventListener('click', () => lightbox(src));
    }
  } catch (err) {
    if (el.isConnected) el.innerHTML = `<div class="audio-player"><span class="muted small">⚠️ ${esc(err.message)}</span></div>`;
  }
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

function flush(qid) {
  clearTimeout(state.timers[qid]);
  return save(qid);
}

async function flushAll() {
  await Promise.all(state.data ? state.data.questions.map((q) => flush(q.id)) : []);
}

async function save(qid) {
  // Chain saves per question so a slow request never overwrites a newer one.
  const prev = state.saving[qid] || Promise.resolve();
  const p = prev.then(async () => {
    const value = state.drafts[qid] ?? '';
    if (value === (state.saved[qid] ?? '')) return;
    setStatus(qid, 'saving');
    state.savingSince[qid] = Date.now();
    try {
      await call('save', { token: state.token, qid, answer: value });
      state.saved[qid] = value;
      state.savedAt[qid] = Date.now();
      setStatus(qid, (state.drafts[qid] ?? '') === value ? 'ok' : 'saving');
    } catch (err) {
      setStatus(qid, 'err', err.message);
      if (/not open|already submitted/i.test(err.message)) {
        toast(err.message);
        await loadQuiz();
      }
    } finally {
      delete state.savingSince[qid];
    }
  });
  state.saving[qid] = p.catch(() => {});
  return p;
}

function setStatus(qid, s, msg = '') {
  state.status[qid] = { s, msg };
  renderSaveState(qid);
  // A save can fail after the family has moved on, where the inline "Not saved" message can't be
  // seen, so warn wherever they are and offer a way back.
  const i = state.data ? state.data.questions.findIndex((q) => q.id === qid) : -1;
  if (s === 'err' && i >= 0 && (state.view !== 'quiz' || i !== state.index)) {
    toast(`Your answer to question ${qid} didn't save: ${msg}`, {
      error: true,
      ms: 0,
      action: { label: 'Go to it', onClick: () => { state.view = 'quiz'; goTo(i); save(qid); } },
    });
  }
}

function renderSaveState(qid) {
  const el = document.getElementById('save-state');
  const q = state.data?.questions[state.index];
  if (!el || !q || q.id !== qid) return;
  const st = state.status[qid];
  el.className = 'save-state';
  if (state.remote[qid] && (!st || st.s === 'ok')) {
    el.classList.add('remote');
    el.textContent = '↻ Updated on another device';
    return;
  }
  if (!st) { el.textContent = ''; return; }
  if (st.s === 'saving') el.innerHTML = '<span class="spinner"></span> Saving…';
  if (st.s === 'ok') { el.classList.add('ok'); el.textContent = '✓ Saved'; }
  if (st.s === 'err') {
    el.classList.add('err');
    el.innerHTML = `Not saved: ${esc(st.msg)} <button class="btn ghost sm" id="retry-save">Retry</button>`;
    document.getElementById('retry-save').onclick = () => save(qid);
  }
}

window.addEventListener('beforeunload', (e) => {
  if (!state.data) return;
  const unsaved = state.data.questions.some((q) => (state.drafts[q.id] ?? '') !== (state.saved[q.id] ?? ''));
  if (unsaved) { flushAll(); e.preventDefault(); e.returnValue = ''; }
});

/* ------------------------------------------------------------------ */
/* Review & submit                                                     */
/* ------------------------------------------------------------------ */

function renderReview() {
  const d = state.data;
  const missing = d.questions.length - answeredCount();
  app.innerHTML = `
    ${topbar()}
    ${progress()}
    <section class="card">
      <button class="btn ghost sm" id="back-top" style="margin-bottom:14px">← Back to the questions</button>
      <h2 class="display" style="font-size:1.7rem">Review your answers</h2>
      <p class="muted" style="margin:8px 0 0">Tap any question to change it. When your family is happy, submit — after that your answers are locked in.</p>
      ${state.rounds.map((r) => `
        <div class="section-title">${esc(r.name)}</div>
        <div class="list">
          ${r.questions.map((q) => {
            const a = String(state.drafts[q.id] ?? '').trim();
            return `<button class="row" data-goto="${d.questions.indexOf(q)}">
              <div class="grow"><div class="title">${esc(q.question)}</div><div class="sub ${a ? '' : 'empty'}">${a ? esc(a) : 'Not answered yet'}</div></div>
              <span class="muted">›</span></button>`;
          }).join('')}
        </div>`).join('')}
      <div class="q-foot" style="margin-top:26px">
        <button class="btn" id="back">← Keep answering</button>
        <div class="spacer"></div>
        <button class="btn primary" id="submit">Submit answers</button>
      </div>
      ${missing ? `<p class="muted small" style="text-align:right;margin:10px 0 0">${missing} question${missing === 1 ? '' : 's'} still unanswered — you can submit anyway.</p>` : ''}
    </section>`;
  bindTopbar();
  const back = () => { state.view = 'quiz'; route(); window.scrollTo(0, 0); };
  document.getElementById('back').onclick = back;
  document.getElementById('back-top').onclick = back;
  app.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => {
    state.view = 'quiz';
    goTo(Number(b.dataset.goto));
  }));
  document.getElementById('submit').onclick = async () => {
    const ok = await modal({
      title: 'Submit your answers?',
      body: missing
        ? `You still have ${missing} unanswered question${missing === 1 ? '' : 's'}. Once submitted, your family can't change anything.`
        : "Once submitted, your family can't change anything.",
      confirm: 'Submit',
    });
    if (!ok) return;
    const btn = document.getElementById('submit');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Submitting…';
    try {
      await flushAll();
      const changed = await syncNow();
      if (state.data.finished) return;
      if (changed.length) {
        renderReview();
        toast('Your family changed some answers on another device — check them, then submit again');
        return;
      }
      const failed = state.data.questions.filter((q) => (state.drafts[q.id] ?? '') !== (state.saved[q.id] ?? ''));
      if (failed.length) throw new ApiError(`${failed.length} answer(s) couldn't be saved. Check your connection and try again.`);
      await call('finish', { token: state.token });
      await loadQuiz();
      window.scrollTo(0, 0);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.textContent = 'Submit answers';
    }
  };
}

/* ------------------------------------------------------------------ */
/* Finished / closed / not open                                        */
/* ------------------------------------------------------------------ */

function renderDone() {
  const d = state.data;
  const closed = d.state === 'closed';
  let scoreHtml = '';
  if (d.reveal) {
    const got = d.questions.reduce((s, q) => s + (q.myPoints || 0), 0);
    const max = d.questions.reduce((s, q) => s + q.points, 0);
    const pending = d.questions.filter((q) => q.myStatus === 'pending').length;
    scoreHtml = `<div class="score-big">${got}<span class="muted" style="font-size:1.4rem"> / ${max}</span></div>
      ${pending ? `<p class="muted small">${pending} answer${pending === 1 ? '' : 's'} still being marked</p>` : ''}`;
  }
  app.innerHTML = `
    ${topbar()}
    <section class="card center-state">
      <div class="big">${closed && !d.finished ? '🔔' : '🎁'}</div>
      <h2 class="display">${d.finished ? 'Answers submitted!' : 'The quiz has closed'}</h2>
      <p class="muted">${d.reveal
        ? 'Here is how your family did.'
        : d.finished
          ? 'Thanks for playing. Results will appear here once the quizmaster reveals them.'
          : "Answers can no longer be changed. Results will appear here once they're revealed."}</p>
      ${scoreHtml}
      <div style="margin-top:22px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
        <button class="btn" id="refresh">↻ Check for results</button>
        ${d.settings.showLeaderboard ? '<button class="btn primary" data-act="leaderboard2">🏆 Leaderboard</button>' : ''}
      </div>
    </section>
    ${d.reveal ? `<section class="card">
      ${state.rounds.map((r) => `
        <div class="section-title" style="margin-top:0">${esc(r.name)}</div>
        <div class="list" style="margin-bottom:18px">
          ${r.questions.map((q) => {
            const badge = q.myStatus === 'pending'
              ? '<span class="badge blue">Marking</span>'
              : `<span class="badge ${q.myPoints > 0 ? 'green' : 'red'}">${q.myPoints}/${q.points}</span>`;
            return `<div class="row"><div class="grow">
                <div class="title">${esc(q.question)}</div>
                <div class="sub">You: ${q.myAnswer ? esc(q.myAnswer) : '—'} · Answer: <span style="color:var(--green)">${esc(q.correct)}</span></div>
              </div>${badge}</div>`;
          }).join('')}
        </div>`).join('')}
    </section>` : ''}`;
  bindTopbar();
  document.getElementById('refresh').onclick = async (e) => {
    e.target.disabled = true;
    try { await loadQuiz(); } catch (err) { toast(err.message); e.target.disabled = false; }
  };
  app.querySelector('[data-act=leaderboard2]')?.addEventListener('click', showLeaderboard);
}

function renderNotOpen() {
  const d = state.data;
  app.innerHTML = `
    ${topbar()}
    <section class="card center-state">
      <div class="big">⏳</div>
      <h2 class="display">Not open yet</h2>
      <p class="muted">The quiz opens <strong>${esc(fmtDate(d.settings.opensAt))}</strong>. Come back then!</p>
      <button class="btn" style="margin-top:20px" id="refresh">↻ Refresh</button>
    </section>`;
  bindTopbar();
  document.getElementById('refresh').onclick = () => loadQuiz().catch((err) => toast(err.message));
}

async function showLeaderboard() {
  try {
    const { leaderboard } = await call('leaderboard', { token: state.token });
    modal({
      title: '🏆 Leaderboard',
      html: leaderboard.map((t, i) => `
        <div class="leader r${rankOf(leaderboard, i)}"><span class="rank">${rankOf(leaderboard, i)}</span><span class="name">${esc(t.team)}${t.team === state.data.team ? ' <span class="badge gold">You</span>' : ''}</span>
        <span class="pts">${t.points}</span></div>`).join('') || '<p class="muted">No scores yet.</p>',
      confirm: 'Close',
      cancel: false,
    });
  } catch (err) {
    toast(err.message);
  }
}
